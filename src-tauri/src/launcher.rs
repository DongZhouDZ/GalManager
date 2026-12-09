use crate::db::Database;
use crate::models::{Game, RunningGameInfo, SessionEndedPayload};
use chrono::Utc;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};
use sysinfo::{Pid, ProcessesToUpdate, System};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone)]
pub struct TrackedGame {
    pub info: RunningGameInfo,
    pub work_dir_lower: String,
    pub initial_pid: Option<u32>,
    launched_at: u64,
    uses_locale_emulator: bool,
    pub observed: Arc<Mutex<HashMap<u32, u64>>>,
    steam: Option<SteamMonitor>,
}

pub type RunningMap = Arc<Mutex<HashMap<String, TrackedGame>>>;

pub enum ScreenshotOwner {
    NoRunningGame,
    UnrelatedForeground,
    Game { id: String, title: String },
}

pub fn most_recent_running_game(running: &HashMap<String, TrackedGame>) -> Option<&TrackedGame> {
    running
        .values()
        .filter(|game| game.has_started())
        .max_by(|a, b| a.info.started_at.cmp(&b.info.started_at))
}

pub fn screenshot_owner(
    running: &RunningMap,
    foreground_pid: Option<u32>,
    is_magpie: bool,
) -> ScreenshotOwner {
    let Ok(running) = running.lock() else {
        return ScreenshotOwner::NoRunningGame;
    };
    if running.is_empty() {
        return ScreenshotOwner::NoRunningGame;
    }
    let game = foreground_pid
        .and_then(|pid| find_running_game_by_pid(&running, pid))
        .or_else(|| {
            if is_magpie {
                most_recent_running_game(&running)
            } else {
                None
            }
        });
    match game {
        Some(game) => ScreenshotOwner::Game {
            id: game.info.game_id.clone(),
            title: game.info.title.clone(),
        },
        None => ScreenshotOwner::UnrelatedForeground,
    }
}

fn find_running_game_by_pid(
    running: &HashMap<String, TrackedGame>,
    foreground_pid: u32,
) -> Option<&TrackedGame> {
    if foreground_pid == 0 || foreground_pid == std::process::id() {
        return None;
    }
    if let Some(game) = running
        .values()
        .find(|game| game.initial_pid == Some(foreground_pid))
    {
        return Some(game);
    }
    let mut sys = System::new();
    sys.refresh_processes(ProcessesToUpdate::All, true);
    sys.process(Pid::from_u32(foreground_pid))?;
    let mut matches = running
        .values()
        .filter(|game| game.has_started())
        .filter(|game| find_related_game_pids(&sys, game, running).contains(&foreground_pid));
    let game = matches.next()?;
    // 进程树与目录规则可能指向不同游戏，归属不唯一时拒绝。
    matches.next().is_none().then_some(game)
}

fn normalize_dir_lower(path: &Path) -> String {
    let raw = path.to_string_lossy().replace('/', "\\");
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    stripped.trim_end_matches('\\').to_lowercase()
}

fn is_path_inside_dir(exe_path: &Path, work_dir_lower: &str) -> bool {
    if work_dir_lower.is_empty() || !exe_path.is_absolute() {
        return false;
    }
    let exe_lower = normalize_dir_lower(exe_path);
    if exe_lower.len() <= work_dir_lower.len() {
        return false;
    }
    exe_lower.starts_with(work_dir_lower)
        && exe_lower.as_bytes().get(work_dir_lower.len()) == Some(&b'\\')
}

// Windows 在 Child 句柄关闭前不会复用初始 PID。其他进程同时核对 PID 和启动时间。
fn find_game_process_tree(
    sys: &System,
    tracked: &TrackedGame,
    others: &[&TrackedGame],
) -> HashSet<u32> {
    let Some(initial_pid) = tracked.initial_pid else {
        // Steam 的目录匹配不是确定的进程树根，不能借此认领目录外的系统辅助进程。
        return HashSet::new();
    };
    let mut observed = tracked.observed.lock().unwrap().clone();
    observed.retain(|&pid, start| {
        sys.process(Pid::from_u32(pid))
            .is_none_or(|process| process.start_time() == *start)
    });
    let self_pid = std::process::id();
    let initial_start = sys
        .process(Pid::from_u32(initial_pid))
        .map(|p| p.start_time())
        .unwrap_or(tracked.launched_at);
    let mut matched = HashSet::new();
    loop {
        let before = matched.len();
        for (pid, process) in sys.processes() {
            let id = pid.as_u32();
            if id == 0
                || id == self_pid
                || matched.contains(&id)
                || others.iter().any(|other| other.initial_pid == Some(id))
            {
                continue;
            }
            let child = process.parent().is_some_and(|p| {
                (p.as_u32() == initial_pid && process.start_time() >= initial_start)
                    || observed
                        .get(&p.as_u32())
                        .is_some_and(|start| *start <= process.start_time())
            });
            if id == initial_pid || observed.contains_key(&id) || child {
                matched.insert(id);
                if child && process.start_time() != 0 {
                    observed.insert(id, process.start_time());
                }
            }
        }
        if matched.len() == before {
            break;
        }
    }
    matched
}

fn find_related_game_pids(
    sys: &System,
    tracked: &TrackedGame,
    running: &HashMap<String, TrackedGame>,
) -> Vec<u32> {
    let others: Vec<_> = running
        .values()
        .filter(|other| other.info.game_id != tracked.info.game_id)
        .collect();
    let mut claimed = HashSet::new();
    for other in &others {
        let other_games: Vec<_> = running
            .values()
            .filter(|game| game.info.game_id != other.info.game_id)
            .collect();
        claimed.extend(find_game_process_tree(sys, other, &other_games));
    }
    let mut matched = find_game_process_tree(sys, tracked, &others);
    matched.retain(|pid| !claimed.contains(pid));
    let mut observed = tracked.observed.lock().unwrap();
    let allow_directory_match = tracked.uses_locale_emulator
        || tracked
            .initial_pid
            .is_none_or(|pid| sys.process(Pid::from_u32(pid)).is_none());
    let directory_matches = if allow_directory_match && !tracked.work_dir_lower.is_empty() {
        let earliest = tracked.launched_at.saturating_sub(2);
        sys.processes()
            .values()
            .filter_map(|process| {
                let pid = process.pid().as_u32();
                (pid != 0
                    && pid != std::process::id()
                    && process.start_time() != 0
                    && process.start_time() >= earliest
                    && !claimed.contains(&pid)
                    && !others.iter().any(|other| other.initial_pid == Some(pid))
                    && process.exe().is_some_and(|path| {
                        !(tracked.steam.is_some() && is_steam_client_process(path))
                            && is_path_inside_dir(path, &tracked.work_dir_lower)
                            && !others.iter().any(|other| {
                                other.work_dir_lower.len() >= tracked.work_dir_lower.len()
                                    && is_path_inside_dir(path, &other.work_dir_lower)
                            })
                    }))
                .then_some(pid)
            })
            .collect::<HashSet<_>>()
    } else {
        HashSet::new()
    };
    let observed_pids = if tracked.steam.is_some() {
        &directory_matches
    } else {
        &matched
    };
    *observed = observed_pids
        .iter()
        .filter(|&&pid| Some(pid) != tracked.initial_pid)
        .filter_map(|&pid| {
            let start = sys.process(Pid::from_u32(pid))?.start_time();
            (start != 0).then_some((pid, start))
        })
        .collect();
    matched.extend(directory_matches);
    matched.into_iter().collect()
}

fn normalize_steam_app_id(id: &str) -> Result<String, String> {
    let id = id.trim();
    if id.is_empty() || !id.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("Steam App ID 必须是非空的 ASCII 数字串（0-9）".into());
    }
    let parsed: u64 = id
        .parse()
        .map_err(|_| "Steam App ID 必须是有效的正整数".to_string())?;
    if parsed == 0 {
        return Err("Steam App ID 必须是有效的正整数".into());
    }
    Ok(parsed.to_string())
}

fn steam_uri(id: &str) -> Result<String, String> {
    let normalized = normalize_steam_app_id(id)?;
    Ok(format!("steam://rungameid/{}", normalized))
}

#[cfg(windows)]
fn open_steam(uri: &str) -> Result<(), String> {
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            hwnd: isize,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show: i32,
        ) -> isize;
    }
    let uri: Vec<_> = uri.encode_utf16().chain(Some(0)).collect();
    let null = std::ptr::null();
    let result = unsafe { ShellExecuteW(0, null, uri.as_ptr(), null, null, 1) };
    if result <= 32 {
        return Err(format!("通过 Steam 启动失败，系统返回码 {}", result));
    }
    Ok(())
}

#[cfg(not(windows))]
fn open_steam(uri: &str) -> Result<(), String> {
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    Command::new(opener)
        .arg(uri)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("通过 Steam 启动失败: {}", e))
}

fn is_steam_client_dir(dir: &Path) -> bool {
    dir.join("steam.exe").is_file() || dir.join("steamapps").is_dir()
}

fn is_steam_client_process(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    matches!(
        name.to_ascii_lowercase().as_str(),
        "steam.exe"
            | "steamwebhelper.exe"
            | "steamservice.exe"
            | "gameoverlayui.exe"
            | "gameoverlayui64.exe"
            | "steamerrorreporter.exe"
            | "steamerrorreporter64.exe"
            | "streaming_client.exe"
            | "fossilize_replay.exe"
    )
}

fn steam_work_dir_lower(
    exe_path: &str,
    find_install_dir: impl FnOnce() -> Option<PathBuf>,
) -> String {
    // 优先使用 Steam appmanifest 解析出的官方安装目录，避免旧配置或共享父目录误匹配其他游戏。
    let installed = find_install_dir()
        .filter(|dir| dir.is_dir() && !is_steam_client_dir(dir))
        .and_then(|dir| dir.canonicalize().ok());
    let configured = || {
        let exe = Path::new(exe_path.trim());
        exe.is_file()
            .then(|| exe.parent())
            .flatten()
            .filter(|dir| dir.is_dir() && !is_steam_client_dir(dir))
            .and_then(|dir| dir.canonicalize().ok())
    };
    installed
        .or_else(configured)
        .map(|dir| normalize_dir_lower(&dir))
        .unwrap_or_default()
}

#[derive(Default)]
struct SteamRegistryState {
    running: bool,
    updating: bool,
}

#[cfg(windows)]
fn read_steam_registry(appid: &str) -> SteamRegistryState {
    use std::ffi::c_void;

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegGetValueW(
            key: isize,
            subkey: *const u16,
            value_name: *const u16,
            flags: u32,
            value_type: *mut u32,
            data: *mut c_void,
            data_size: *mut u32,
        ) -> i32;
    }

    const HKEY_CURRENT_USER: isize = 0x8000_0001_u32 as i32 as isize;
    const RRF_RT_REG_DWORD: u32 = 0x0000_0010;
    let subkey: Vec<_> = format!(r"Software\Valve\Steam\Apps\{appid}")
        .encode_utf16()
        .chain(Some(0))
        .collect();
    let read_flag = |name: &str| {
        let name: Vec<_> = name.encode_utf16().chain(Some(0)).collect();
        let mut value = 0u32;
        let mut size = size_of::<u32>() as u32;
        // 字符串以 NUL 结尾，输出缓冲区与 DWORD 类型一致。
        let result = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                name.as_ptr(),
                RRF_RT_REG_DWORD,
                std::ptr::null_mut(),
                (&mut value as *mut u32).cast(),
                &mut size,
            )
        };
        result == 0 && value != 0
    };
    SteamRegistryState {
        running: read_flag("Running"),
        updating: read_flag("Updating"),
    }
}

#[cfg(not(windows))]
fn read_steam_registry(_: &str) -> SteamRegistryState {
    SteamRegistryState::default()
}

#[derive(Debug, Clone)]
struct SteamMonitor {
    app_id: String,
    phase: SteamPhase,
    wake: Arc<Condvar>,
}

fn has_running_steam_app_id(running: &HashMap<String, TrackedGame>, app_id: &str) -> bool {
    !app_id.is_empty()
        && running
            .values()
            .any(|tracked| tracked.steam.as_ref().is_some_and(|s| s.app_id == app_id))
}

#[derive(Debug, Clone)]
enum SteamPhase {
    Waiting {
        requested_at: Instant,
        last_probe: Instant,
        non_updating: Duration,
        updating: bool,
    },
    Playing {
        play_start: Instant,
        empty_checks: u8,
    },
    Cancelled,
}

#[derive(Debug, PartialEq, Eq)]
enum SteamPoll {
    Waiting,
    Started,
    Playing,
    Cancelled,
    TimedOut,
    WaitLimitReached,
    Ended(i64),
}

impl SteamPhase {
    fn waiting(now: Instant) -> Self {
        Self::Waiting {
            requested_at: now,
            last_probe: now,
            non_updating: Duration::ZERO,
            updating: false,
        }
    }

    fn poll(&mut self, now: Instant, registry: SteamRegistryState, has_process: bool) -> SteamPoll {
        let active = registry.running || has_process;
        match self {
            Self::Cancelled => SteamPoll::Cancelled,
            Self::Waiting {
                requested_at,
                last_probe,
                non_updating,
                updating,
            } => {
                if active {
                    *self = Self::Playing {
                        play_start: now,
                        empty_checks: 0,
                    };
                    return SteamPoll::Started;
                }
                if !*updating {
                    *non_updating += now.duration_since(*last_probe);
                }
                *last_probe = now;
                *updating = registry.updating;
                if now.duration_since(*requested_at) >= Duration::from_secs(30 * 60) {
                    SteamPoll::WaitLimitReached
                } else if !registry.updating && *non_updating >= Duration::from_secs(90) {
                    SteamPoll::TimedOut
                } else {
                    SteamPoll::Waiting
                }
            }
            Self::Playing {
                play_start,
                empty_checks,
            } => {
                if active {
                    *empty_checks = 0;
                } else {
                    *empty_checks += 1;
                }
                if *empty_checks >= 3 {
                    SteamPoll::Ended(now.duration_since(*play_start).as_secs() as i64)
                } else {
                    SteamPoll::Playing
                }
            }
        }
    }
}

impl TrackedGame {
    fn has_started(&self) -> bool {
        self.steam
            .as_ref()
            .is_none_or(|steam| matches!(steam.phase, SteamPhase::Playing { .. }))
    }
}

fn ensure_magpie_running(magpie_path: &str) {
    let p = Path::new(magpie_path.trim());
    if magpie_path.trim().is_empty() || !p.exists() {
        return;
    }
    let exe_name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_else(|| "magpie.exe".to_string());

    let mut sys = System::new();
    sys.refresh_processes(ProcessesToUpdate::All, true);
    let already_running = sys
        .processes()
        .values()
        .any(|proc| proc.name().to_string_lossy().to_lowercase() == exe_name);

    if !already_running {
        let work_dir = p.parent().unwrap_or_else(|| Path::new("."));
        let _ = Command::new(p).current_dir(work_dir).spawn();
    }
}

fn resolve_le_executable(raw_le_path: &str) -> Option<std::path::PathBuf> {
    let p = Path::new(raw_le_path.trim());
    if raw_le_path.trim().is_empty() || !p.exists() {
        return None;
    }
    if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
        if name.eq_ignore_ascii_case("LEGUI.exe") {
            if let Some(parent) = p.parent() {
                let proc_exe = parent.join("LEProc.exe");
                if proc_exe.exists() {
                    return Some(proc_exe);
                }
            }
        }
    }
    Some(p.to_path_buf())
}

#[cfg(windows)]
fn stop_process(process: &sysinfo::Process) -> Result<(), String> {
    use std::ffi::c_void;
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut c_void;
        fn GetProcessTimes(
            handle: *mut c_void,
            created: *mut u64,
            exited: *mut u64,
            kernel: *mut u64,
            user: *mut u64,
        ) -> i32;
        fn TerminateProcess(handle: *mut c_void, code: u32) -> i32;
    }
    let pid = process.pid().as_u32();
    // PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE。校验与停止使用同一句柄。
    let raw = unsafe { OpenProcess(0x1000 | 0x0001, 0, pid) };
    if raw.is_null() {
        let err = std::io::Error::last_os_error();
        if err.raw_os_error() == Some(87) {
            return Ok(());
        } // 进程已经退出
        return Err(format!("无法打开游戏进程 {}: {}", pid, err));
    }
    let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
    let (mut created, mut exited, mut kernel, mut user) = (0, 0, 0, 0);
    if unsafe {
        GetProcessTimes(
            handle.as_raw_handle(),
            &mut created,
            &mut exited,
            &mut kernel,
            &mut user,
        )
    } == 0
    {
        return Err(format!(
            "无法核对游戏进程 {}: {}",
            pid,
            std::io::Error::last_os_error()
        ));
    }
    let started_at = (created / 10_000_000).saturating_sub(11_644_473_600);
    if started_at != process.start_time() || exited != 0 {
        return Ok(());
    }
    if unsafe { TerminateProcess(handle.as_raw_handle(), 1) } == 0 {
        return Err(format!(
            "无法停止游戏进程 {}: {}",
            pid,
            std::io::Error::last_os_error()
        ));
    }
    Ok(())
}

#[cfg(not(windows))]
fn stop_process(process: &sysinfo::Process) -> Result<(), String> {
    if process.kill() {
        Ok(())
    } else {
        Err(format!("无法停止游戏进程 {}", process.pid()))
    }
}

pub fn stop_running_game(running: RunningMap, game_id: &str) -> Result<(), String> {
    let mut guard = running.lock().unwrap();
    let tracked = guard.get_mut(game_id).ok_or("该游戏当前未在运行中")?;
    if let Some(steam) = &mut tracked.steam {
        if !matches!(steam.phase, SteamPhase::Playing { .. }) {
            steam.phase = SteamPhase::Cancelled;
            steam.wake.notify_one();
            return Ok(());
        }
    }
    let tracked = &guard[game_id];
    let mut sys = System::new();
    sys.refresh_processes(ProcessesToUpdate::All, true);
    let pids = find_related_game_pids(&sys, tracked, &guard);
    if tracked.steam.is_some() && pids.is_empty() {
        return Err("未能定位该 Steam 游戏进程，请在游戏内或 Steam 客户端中手动关闭".to_string());
    }
    for process in pids
        .into_iter()
        .filter_map(|pid| sys.process(Pid::from_u32(pid)))
    {
        stop_process(process)?;
    }
    // 监控线程在结算完成后统一移除运行记录。
    Ok(())
}

enum PlaySession {
    Completed {
        started_at: String,
        duration_seconds: i64,
    },
    NeverStarted {
        error: Option<String>,
    },
}

fn session_ended_payload(db: &Database, game: &Game, session: PlaySession) -> SessionEndedPayload {
    let mut payload = SessionEndedPayload {
        game_id: game.id.clone(),
        duration_seconds: 0,
        total_play_time_seconds: game.play_time_seconds,
        saved: true,
        error: None,
    };
    match session {
        PlaySession::Completed {
            started_at,
            duration_seconds,
        } => {
            let ended_at = Utc::now().to_rfc3339();
            payload.duration_seconds = duration_seconds;
            match db.record_play_session(&game.id, &started_at, &ended_at, duration_seconds) {
                Ok(total) => payload.total_play_time_seconds = total,
                Err(err) => {
                    payload.saved = false;
                    payload.error = Some(format!("保存游玩时长失败: {}", err));
                }
            }
        }
        PlaySession::NeverStarted { error } => payload.error = error,
    }
    payload
}

fn finish_session(
    app: &AppHandle,
    db: &Database,
    running: &RunningMap,
    game: &Game,
    session: PlaySession,
) {
    let payload = session_ended_payload(db, game, session);
    running.lock().unwrap().remove(&game.id);
    let _ = app.emit("game-session-ended", payload);
}

fn monitor_steam(running: &RunningMap, game: &Game) -> PlaySession {
    let mut sys = System::new();
    let mut guard = running.lock().unwrap();
    loop {
        let tracked = &guard[&game.id];
        if matches!(tracked.steam.as_ref().unwrap().phase, SteamPhase::Cancelled) {
            return PlaySession::NeverStarted { error: None };
        }
        let has_work_dir = !tracked.work_dir_lower.is_empty();
        let app_id = tracked.steam.as_ref().unwrap().app_id.clone();
        drop(guard);

        if has_work_dir {
            sys.refresh_processes(ProcessesToUpdate::All, true);
        }
        let registry = read_steam_registry(&app_id);
        guard = running.lock().unwrap();
        let has_process =
            has_work_dir && !find_related_game_pids(&sys, &guard[&game.id], &guard).is_empty();
        let tracked = guard.get_mut(&game.id).unwrap();
        let steam = tracked.steam.as_mut().unwrap();
        let interval = match steam.phase.poll(Instant::now(), registry, has_process) {
            SteamPoll::Waiting => Duration::from_millis(500),
            SteamPoll::Started => {
                tracked.info.started_at = Utc::now().to_rfc3339();
                Duration::from_secs(1)
            }
            SteamPoll::Playing => Duration::from_secs(1),
            SteamPoll::Cancelled => return PlaySession::NeverStarted { error: None },
            SteamPoll::TimedOut => {
                return PlaySession::NeverStarted {
                    error: Some(
                        "累计 90 秒内未检测到 Steam 启动该游戏，已自动取消时长监控".to_string(),
                    ),
                };
            }
            SteamPoll::WaitLimitReached => {
                return PlaySession::NeverStarted {
                    error: Some(
                        "等待 Steam 更新与启动已超过 30 分钟，已自动取消时长监控".to_string(),
                    ),
                };
            }
            SteamPoll::Ended(duration_seconds) => {
                return PlaySession::Completed {
                    started_at: tracked.info.started_at.clone(),
                    duration_seconds,
                };
            }
        };
        let wake = steam.wake.clone();
        (guard, _) = wake
            .wait_timeout_while(guard, interval, |map| {
                !matches!(
                    map[&game.id].steam.as_ref().unwrap().phase,
                    SteamPhase::Cancelled
                )
            })
            .unwrap();
    }
}

pub fn launch_and_track(
    app: AppHandle,
    db: Arc<Database>,
    running: RunningMap,
    game_id: String,
) -> Result<RunningGameInfo, String> {
    let game = db
        .get_game(&game_id)
        .map_err(|e| format!("读取游戏信息失败: {}", e))?
        .ok_or_else(|| "未找到该游戏".to_string())?;

    {
        let guard = running.lock().unwrap();
        if guard.contains_key(&game_id) {
            return Err("该游戏正在运行中".to_string());
        }
    }

    let settings = db
        .get_settings()
        .map_err(|e| format!("读取设置失败: {}", e))?;

    let uri = (game.launch_type == "steam")
        .then(|| steam_uri(&game.steam_app_id))
        .transpose()?;
    if game.use_magpie || settings.default_magpie {
        ensure_magpie_running(&settings.magpie_path);
    }

    if let Some(uri) = uri {
        let app_id = normalize_steam_app_id(&game.steam_app_id)?;
        let work_dir_lower = steam_work_dir_lower(&game.exe_path, || {
            crate::scanner::find_steam_game_dir(&app_id)
        });
        let mut guard = running.lock().unwrap();
        if guard.contains_key(&game_id) || has_running_steam_app_id(&guard, &app_id) {
            return Err("该 Steam 游戏已在运行或等待启动中".to_string());
        }
        let launched_at = Utc::now().timestamp() as u64;
        open_steam(&uri)?;

        let info = RunningGameInfo {
            game_id: game.id.clone(),
            title: game.title.clone(),
            started_at: Utc::now().to_rfc3339(),
        };
        guard.insert(
            game.id.clone(),
            TrackedGame {
                info: info.clone(),
                work_dir_lower,
                initial_pid: None,
                launched_at,
                uses_locale_emulator: false,
                observed: Arc::new(Mutex::new(HashMap::new())),
                steam: Some(SteamMonitor {
                    app_id,
                    phase: SteamPhase::waiting(Instant::now()),
                    wake: Arc::new(Condvar::new()),
                }),
            },
        );
        drop(guard);
        std::thread::spawn(move || {
            let session = monitor_steam(&running, &game);
            finish_session(&app, &db, &running, &game, session);
        });
        return Ok(info);
    }

    if game.exe_path.trim().is_empty() {
        return Err("尚未配置游戏可执行文件 (.exe) 路径".to_string());
    }

    let exe_path = Path::new(&game.exe_path);
    if !exe_path.exists() {
        return Err(format!("找不到游戏文件: {}", game.exe_path));
    }

    let work_dir: PathBuf = exe_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| Path::new(".").to_path_buf());
    let work_dir = work_dir
        .canonicalize()
        .map_err(|e| format!("无法解析游戏目录: {}", e))?;
    let work_dir_lower = if work_dir.parent().is_some() {
        normalize_dir_lower(&work_dir)
    } else {
        String::new()
    };

    let mut guard = running.lock().unwrap();
    if guard.contains_key(&game_id) {
        return Err("该游戏正在运行中".to_string());
    }
    let launched_at = Utc::now().timestamp() as u64;
    let mut child = if game.use_locale_emulator {
        let le_exe = resolve_le_executable(&settings.le_path).ok_or_else(|| {
            "已启用转区启动，但未配置有效的 Locale Emulator (LEProc.exe) 路径，请前往设置页配置。"
                .to_string()
        })?;

        let mut cmd = Command::new(&le_exe);
        cmd.current_dir(&work_dir);
        if !game.le_profile.trim().is_empty() {
            cmd.arg("-runas").arg(&game.le_profile).arg(&game.exe_path);
        } else {
            cmd.arg("-run").arg(&game.exe_path);
        }
        cmd.spawn()
            .map_err(|e| format!("通过 Locale Emulator 启动失败: {}", e))?
    } else {
        Command::new(&game.exe_path)
            .current_dir(&work_dir)
            .spawn()
            .map_err(|e| format!("启动游戏失败: {}", e))?
    };

    let child_pid = child.id();
    let started_at = Utc::now().to_rfc3339();
    let info = RunningGameInfo {
        game_id: game.id.clone(),
        title: game.title.clone(),
        started_at: started_at.clone(),
    };

    let tracked = TrackedGame {
        info: info.clone(),
        work_dir_lower,
        initial_pid: Some(child_pid),
        launched_at,
        uses_locale_emulator: game.use_locale_emulator,
        observed: Arc::new(Mutex::new(HashMap::new())),
        steam: None,
    };
    guard.insert(game.id.clone(), tracked.clone());
    drop(guard);

    std::thread::spawn(move || {
        let start_instant = Instant::now();
        let mut sys = System::new();
        let mut empty = 0;
        let mut handoff = false;
        loop {
            sys.refresh_processes(ProcessesToUpdate::All, true);
            let active = find_related_game_pids(&sys, &tracked, &running.lock().unwrap());
            let initial_done = match child.try_wait() {
                Ok(status) => status.is_some(),
                Err(_) => !active.contains(&child_pid),
            };
            if initial_done && active.is_empty() {
                empty += 1;
                let grace_checks = if handoff {
                    2
                } else if game.use_locale_emulator {
                    10
                } else {
                    8
                };
                if empty >= grace_checks {
                    break;
                }
            } else {
                empty = 0;
                handoff |= initial_done && !active.is_empty();
            }
            std::thread::sleep(if handoff {
                Duration::from_secs(2)
            } else {
                Duration::from_millis(500)
            });
        }

        let session = PlaySession::Completed {
            started_at,
            duration_seconds: start_instant.elapsed().as_secs() as i64,
        };
        finish_session(&app, &db, &running, &game, session);
    });

    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIRST_GAME_PID: u32 = u32::MAX - 1;
    const SECOND_GAME_PID: u32 = u32::MAX - 2;

    fn screenshot_running_games() -> RunningMap {
        let game = |id: &str, started_at: &str, pid| TrackedGame {
            info: RunningGameInfo {
                game_id: id.into(),
                title: id.into(),
                started_at: started_at.into(),
            },
            work_dir_lower: String::new(),
            initial_pid: Some(pid),
            launched_at: 0,
            uses_locale_emulator: false,
            observed: Arc::new(Mutex::new(HashMap::new())),
            steam: None,
        };
        Arc::new(Mutex::new(HashMap::from([
            ("first".into(), game("first", "2026-01-01", FIRST_GAME_PID)),
            (
                "second".into(),
                game("second", "2026-01-02", SECOND_GAME_PID),
            ),
        ])))
    }

    #[test]
    fn screenshot_rejects_unrelated_foreground_pid() {
        let running = screenshot_running_games();
        assert!(matches!(
            screenshot_owner(&running, Some(u32::MAX), false),
            ScreenshotOwner::UnrelatedForeground
        ));
    }

    #[test]
    fn screenshot_matches_foreground_game_pid() {
        let running = screenshot_running_games();
        assert!(matches!(
            screenshot_owner(&running, Some(FIRST_GAME_PID), false),
            ScreenshotOwner::Game { id, .. } if id == "first"
        ));
    }

    #[test]
    fn screenshot_magpie_falls_back_to_latest_game() {
        let running = screenshot_running_games();
        assert!(matches!(
            screenshot_owner(&running, Some(u32::MAX), true),
            ScreenshotOwner::Game { id, .. } if id == "second"
        ));
        running.lock().unwrap().clear();
        assert!(matches!(
            screenshot_owner(&running, Some(u32::MAX), true),
            ScreenshotOwner::NoRunningGame
        ));
    }

    #[test]
    fn steam_app_id_requires_ascii_digits() {
        for id in ["", " ", "-42", "12 34", "１２３", "42&echo", "1/2"] {
            assert!(steam_uri(id).is_err());
        }
        assert_eq!(steam_uri(" 42 ").unwrap(), "steam://rungameid/42");
    }

    #[test]
    fn steam_starts_from_registry_or_process_and_waits_for_three_empty_checks() {
        let now = Instant::now();
        for registry_running in [false, true] {
            let mut phase = SteamPhase::waiting(now);
            assert_eq!(
                phase.poll(now, SteamRegistryState::default(), false),
                SteamPoll::Waiting
            );
            let started = now + Duration::from_secs(20);
            let registry = SteamRegistryState {
                running: registry_running,
                updating: false,
            };
            assert_eq!(
                phase.poll(started, registry, !registry_running),
                SteamPoll::Started
            );
            let mut poll = |seconds, running, has_process| {
                phase.poll(
                    started + Duration::from_secs(seconds),
                    SteamRegistryState {
                        running,
                        updating: false,
                    },
                    has_process,
                )
            };
            assert_eq!(poll(1, false, false), SteamPoll::Playing);
            assert_eq!(poll(2, false, false), SteamPoll::Playing);
            assert_eq!(poll(3, false, true), SteamPoll::Playing); // 启动器交接到主程序
            assert_eq!(poll(4, false, false), SteamPoll::Playing);
            assert_eq!(poll(5, true, false), SteamPoll::Playing);
            assert_eq!(poll(6, false, false), SteamPoll::Playing);
            assert_eq!(poll(7, false, false), SteamPoll::Playing);
            assert_eq!(poll(8, false, false), SteamPoll::Ended(8));
        }
    }

    #[test]
    fn steam_update_pauses_the_ninety_second_wait_budget() {
        let now = Instant::now();
        let mut phase = SteamPhase::waiting(now);
        let mut poll = |seconds, updating| {
            phase.poll(
                now + Duration::from_secs(seconds),
                SteamRegistryState {
                    running: false,
                    updating,
                },
                false,
            )
        };
        assert_eq!(poll(30, true), SteamPoll::Waiting);
        assert_eq!(poll(130, true), SteamPoll::Waiting);
        assert_eq!(poll(150, false), SteamPoll::Waiting);
        assert_eq!(poll(209, false), SteamPoll::Waiting);
        assert_eq!(poll(210, false), SteamPoll::TimedOut);
    }

    #[test]
    fn steam_update_has_a_total_wait_limit() {
        let now = Instant::now();
        let mut phase = SteamPhase::waiting(now);
        let mut poll = |seconds| {
            phase.poll(
                now + Duration::from_secs(seconds),
                SteamRegistryState {
                    running: false,
                    updating: true,
                },
                false,
            )
        };
        assert_eq!(poll(0), SteamPoll::Waiting);
        assert_eq!(poll(1799), SteamPoll::Waiting);
        assert_eq!(poll(1800), SteamPoll::WaitLimitReached);
    }

    #[test]
    fn steam_directory_skips_steam_client_root() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let steam_root = root.join("Steam");
        let installed = steam_root.join("steamapps").join("common").join("VisualNovel");
        std::fs::create_dir_all(&installed).unwrap();
        let steam_exe = steam_root.join("steam.exe");
        std::fs::write(&steam_exe, b"").unwrap();
        assert_eq!(
            steam_work_dir_lower(&steam_exe.to_string_lossy(), || Some(installed.clone())),
            normalize_dir_lower(&installed.canonicalize().unwrap())
        );
        assert!(is_steam_client_process(&steam_exe));
        assert!(!is_steam_client_process(&installed.join("Game.exe")));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn duplicate_steam_app_id_is_rejected_while_running() {
        assert_eq!(normalize_steam_app_id("01234560").unwrap(), "1234560");
        assert!(normalize_steam_app_id("000").is_err());
        let running = RunningMap::default();
        running.lock().unwrap().insert(
            "entry-1".into(),
            steam_game("1234560", String::new(), SteamPhase::waiting(Instant::now())),
        );
        let guard = running.lock().unwrap();
        let normalized_dup = normalize_steam_app_id("01234560").unwrap();
        assert!(has_running_steam_app_id(&guard, &normalized_dup));
        assert!(!has_running_steam_app_id(&guard, "999999"));
    }

    #[test]
    fn steam_directory_prefers_library_and_requires_existing_configured_exe() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let configured = root.join("Configured");
        let installed = root.join("Installed");
        std::fs::create_dir_all(&configured).unwrap();
        std::fs::create_dir_all(&installed).unwrap();
        let existing_exe = configured.join("Game.exe");
        std::fs::write(&existing_exe, b"").unwrap();
        let deleted_exe = configured.join("Deleted.exe");

        // 有 Steam 官方安装目录时优先使用官方目录
        assert_eq!(
            steam_work_dir_lower(&existing_exe.to_string_lossy(), || Some(installed.clone())),
            normalize_dir_lower(&installed.canonicalize().unwrap())
        );
        // 无官方目录时，仅当配置的 exe 真实存在才回退到其父目录
        assert_eq!(
            steam_work_dir_lower(&existing_exe.to_string_lossy(), || None),
            normalize_dir_lower(&configured.canonicalize().unwrap())
        );
        assert!(steam_work_dir_lower(&deleted_exe.to_string_lossy(), || None).is_empty());
        assert!(steam_work_dir_lower("", || None).is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }

    fn steam_game(id: &str, dir: String, phase: SteamPhase) -> TrackedGame {
        TrackedGame {
            info: RunningGameInfo {
                game_id: id.into(),
                title: id.into(),
                started_at: "2026-02-01".into(),
            },
            work_dir_lower: dir,
            initial_pid: None,
            launched_at: Utc::now().timestamp() as u64,
            uses_locale_emulator: false,
            observed: Arc::new(Mutex::new(HashMap::new())),
            steam: Some(SteamMonitor {
                app_id: id.into(),
                phase,
                wake: Arc::new(Condvar::new()),
            }),
        }
    }

    #[test]
    fn stop_cancels_waiting_steam_but_reports_unmatched_playing_steam() {
        let running = screenshot_running_games();
        let now = Instant::now();
        running.lock().unwrap().insert(
            "steam".into(),
            steam_game("steam", String::new(), SteamPhase::waiting(now)),
        );
        assert!(
            matches!(screenshot_owner(&running, None, true), ScreenshotOwner::Game { id, .. } if id == "second")
        );
        stop_running_game(running.clone(), "steam").unwrap();
        let mut guard = running.lock().unwrap();
        let phase = &mut guard
            .get_mut("steam")
            .unwrap()
            .steam
            .as_mut()
            .unwrap()
            .phase;
        assert_eq!(
            phase.poll(
                now,
                SteamRegistryState {
                    running: true,
                    updating: false
                },
                true
            ),
            SteamPoll::Cancelled
        );
        *phase = SteamPhase::Playing {
            play_start: now,
            empty_checks: 0,
        };
        drop(guard);
        assert_eq!(
            stop_running_game(running, "steam").unwrap_err(),
            "未能定位该 Steam 游戏进程，请在游戏内或 Steam 客户端中手动关闭"
        );
    }

    #[test]
    fn steam_settlement_only_records_started_sessions() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let db = Database::new(dir.clone()).unwrap();
        let game = db
            .save_game(crate::models::GameInput {
                id: None,
                title: "Steam game".into(),
                original_title: String::new(),
                developer: String::new(),
                release_date: String::new(),
                description: String::new(),
                cover_path: String::new(),
                background_path: String::new(),
                exe_path: String::new(),
                save_dir: String::new(),
                status: "unplayed".into(),
                rating: 0,
                tags: Vec::new(),
                use_locale_emulator: false,
                le_profile: String::new(),
                use_magpie: false,
                launch_type: "steam".into(),
                steam_app_id: "42".into(),
                vndb_id: String::new(),
                bangumi_id: String::new(),
                nsfw: false,
                notes: String::new(),
            })
            .unwrap();
        assert_eq!(
            db.record_play_session(&game.id, "earlier", "earlier", 25)
                .unwrap(),
            25
        );
        let game = db.get_game(&game.id).unwrap().unwrap();
        for error in [None, Some("timeout".to_string())] {
            let payload = session_ended_payload(
                &db,
                &game,
                PlaySession::NeverStarted {
                    error: error.clone(),
                },
            );
            assert_eq!(payload.game_id, game.id);
            assert_eq!(payload.duration_seconds, 0);
            assert_eq!(payload.total_play_time_seconds, 25);
            assert!(payload.saved);
            assert_eq!(payload.error, error);
        }
        assert_eq!(db.list_play_sessions(&game.id).unwrap().len(), 1);
        let started_at = "2026-01-01T00:00:00+00:00".to_string();
        let payload = session_ended_payload(
            &db,
            &game,
            PlaySession::Completed {
                started_at: started_at.clone(),
                duration_seconds: 8,
            },
        );
        assert_eq!(payload.duration_seconds, 8);
        assert_eq!(payload.total_play_time_seconds, 33);
        assert!(payload.saved);
        assert!(payload.error.is_none());
        let sessions = db.list_play_sessions(&game.id).unwrap();
        assert_eq!(sessions.len(), 2);
        assert!(
            sessions
                .iter()
                .any(|session| session.started_at == started_at && session.duration_seconds == 8)
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn running_game_blocks_data_directory_switch() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let source = root.join("source");
        let target = root.join("target");
        let pointer = root.join("data-dir.txt");
        let db = Database::new(source.clone()).unwrap();
        let running = screenshot_running_games();
        std::fs::write(&pointer, b"original data pointer").unwrap();

        let error = crate::migrate_data_dir(&db, &running, target.clone(), &source, || {
            panic!("运行中不得解析数据目录配置文件路径");
        })
        .unwrap_err();
        assert!(error.contains("请先结束正在运行的游戏再切换数据目录"));
        assert_eq!(db.current_data_dir(), source);
        assert!(!target.exists());
        assert_eq!(std::fs::read(pointer).unwrap(), b"original data pointer");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn stop_only_terminates_owned_game_process() {
        assert_stop_preserves_independent_process(false);
    }

    #[cfg(windows)]
    #[test]
    fn stop_spares_older_independent_process_in_game_directory() {
        assert_stop_preserves_independent_process(true);
    }

    #[cfg(windows)]
    struct TestProcess(std::process::Child);

    #[cfg(windows)]
    impl Drop for TestProcess {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    #[cfg(windows)]
    fn start_test_process(dir: &Path) -> TestProcess {
        use std::os::windows::process::CommandExt;
        use std::process::Stdio;

        std::fs::create_dir_all(dir).unwrap();
        let exe = dir.join("Game.exe");
        if !exe.exists() {
            let system = std::env::var_os("SystemRoot").unwrap();
            std::fs::copy(Path::new(&system).join("System32/findstr.exe"), &exe).unwrap();
        }
        // findstr 等待父进程持有的标准输入管道，测试无需启动游戏或访问网络。
        TestProcess(
            Command::new(exe)
                .arg("test")
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .creation_flags(0x08000000)
                .spawn()
                .unwrap(),
        )
    }

    #[cfg(windows)]
    fn assert_stop_preserves_independent_process(same_directory: bool) {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let dir = root.join("first");
        {
            let other_dir = if same_directory {
                dir.clone()
            } else {
                root.join("second")
            };
            let mut unrelated = start_test_process(&other_dir);
            if same_directory {
                std::thread::sleep(Duration::from_secs(3));
            }
            let launched_at = Utc::now().timestamp() as u64;
            let mut owned = start_test_process(&dir);
            let mut handoff = same_directory.then(|| start_test_process(&dir));
            let tracked = TrackedGame {
                info: RunningGameInfo {
                    game_id: "id".into(),
                    title: "game".into(),
                    started_at: String::new(),
                },
                work_dir_lower: normalize_dir_lower(&dir),
                initial_pid: Some(owned.0.id()),
                launched_at,
                uses_locale_emulator: same_directory,
                observed: Arc::new(Mutex::new(HashMap::new())),
                steam: None,
            };
            let running = Arc::new(Mutex::new(HashMap::from([("id".into(), tracked)])));
            assert!(owned.0.try_wait().unwrap().is_none());
            assert!(unrelated.0.try_wait().unwrap().is_none());
            assert!(matches!(
                screenshot_owner(&running, Some(unrelated.0.id()), false),
                ScreenshotOwner::UnrelatedForeground
            ));
            stop_running_game(running, "id").unwrap();
            let deadline = Instant::now() + Duration::from_secs(3);
            while Instant::now() < deadline && owned.0.try_wait().unwrap().is_none() {
                std::thread::sleep(Duration::from_millis(25));
            }
            assert!(owned.0.try_wait().unwrap().is_some());
            assert!(unrelated.0.try_wait().unwrap().is_none());
            if let Some(handoff) = &mut handoff {
                while Instant::now() < deadline && handoff.0.try_wait().unwrap().is_none() {
                    std::thread::sleep(Duration::from_millis(25));
                }
                assert!(handoff.0.try_wait().unwrap().is_some());
            }
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn concurrent_steam_and_local_games_keep_screenshot_and_stop_ownership() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let outer = root.join("Steam A");
        let inner = outer.join("Steam B");
        let local_dir = inner.join("Local");
        {
            let mut first = start_test_process(&outer);
            let mut second = start_test_process(&inner);
            let mut local = start_test_process(&local_dir);
            let now = Instant::now();
            let playing = || SteamPhase::Playing {
                play_start: now,
                empty_checks: 0,
            };
            let steam_a = steam_game("steam_a", normalize_dir_lower(&outer), playing());
            let steam_b = steam_game("steam_b", normalize_dir_lower(&inner), playing());
            let mut local_game = steam_game("local", normalize_dir_lower(&local_dir), playing());
            local_game.initial_pid = Some(local.0.id());
            local_game.steam = None;
            let running = Arc::new(Mutex::new(HashMap::from([
                ("steam_a".into(), steam_a),
                ("steam_b".into(), steam_b),
                ("local".into(), local_game),
            ])));
            for (expected, pid) in [
                ("steam_a", first.0.id()),
                ("steam_b", second.0.id()),
                ("local", local.0.id()),
            ] {
                assert!(
                    matches!(screenshot_owner(&running, Some(pid), false), ScreenshotOwner::Game { id, .. } if id == expected)
                );
            }
            assert!(
                running.lock().unwrap()["steam_b"]
                    .observed
                    .lock()
                    .unwrap()
                    .contains_key(&second.0.id())
            );
            assert!(matches!(
                screenshot_owner(&running, Some(0), false),
                ScreenshotOwner::UnrelatedForeground
            ));

            stop_running_game(running.clone(), "steam_b").unwrap();
            let deadline = Instant::now() + Duration::from_secs(3);
            while Instant::now() < deadline && second.0.try_wait().unwrap().is_none() {
                std::thread::sleep(Duration::from_millis(25));
            }
            assert!(second.0.try_wait().unwrap().is_some());
            assert!(
                matches!(screenshot_owner(&running, Some(first.0.id()), false), ScreenshotOwner::Game { id, .. } if id == "steam_a")
            );
            assert!(first.0.try_wait().unwrap().is_none());
            assert!(local.0.try_wait().unwrap().is_none());

            // 另一个 Steam 条目指向相同目录时，旧的观察记录也不能用来误停进程。
            running.lock().unwrap().insert(
                "alias".into(),
                steam_game("alias", normalize_dir_lower(&outer), playing()),
            );
            assert!(matches!(
                screenshot_owner(&running, Some(first.0.id()), false),
                ScreenshotOwner::UnrelatedForeground
            ));
            assert!(stop_running_game(running, "steam_a").is_err());
            assert!(first.0.try_wait().unwrap().is_none());
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn same_named_executable_in_another_directory_is_excluded() {
        let root = std::env::temp_dir();
        let dir = normalize_dir_lower(&root.join("GameA"));
        assert!(is_path_inside_dir(
            &root.join("GameA").join("Game.exe"),
            &dir
        ));
        assert!(!is_path_inside_dir(
            &root.join("GameAB").join("Game.exe"),
            &dir
        ));
    }
}
