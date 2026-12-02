use crate::db::Database;
use crate::models::{RunningGameInfo, SessionEndedPayload};
use chrono::Utc;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sysinfo::{Pid, ProcessesToUpdate, System};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone)]
pub struct TrackedGame {
    pub info: RunningGameInfo,
    pub work_dir_lower: String,
    pub initial_pid: u32,
    launched_at: u64,
    uses_locale_emulator: bool,
    pub observed: Arc<Mutex<HashMap<u32, u64>>>,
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
        .find(|game| game.initial_pid == foreground_pid)
    {
        return Some(game);
    }
    let mut sys = System::new();
    sys.refresh_processes(ProcessesToUpdate::All, true);
    sys.process(Pid::from_u32(foreground_pid))?;
    let mut matches = running
        .values()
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
fn find_related_game_pids(
    sys: &System,
    tracked: &TrackedGame,
    running: &HashMap<String, TrackedGame>,
) -> Vec<u32> {
    let others: Vec<_> = running
        .values()
        .filter(|other| other.initial_pid != tracked.initial_pid)
        .collect();
    let mut observed = tracked.observed.lock().unwrap();
    observed.retain(|&pid, start| {
        sys.process(Pid::from_u32(pid))
            .is_none_or(|p| p.start_time() == *start)
    });
    let self_pid = std::process::id();
    let initial_process = sys.process(Pid::from_u32(tracked.initial_pid));
    let allow_directory_match = tracked.uses_locale_emulator || initial_process.is_none();
    let initial_start = initial_process
        .map(|p| p.start_time())
        .unwrap_or(tracked.launched_at);
    let mut matched = HashSet::new();
    loop {
        let before = matched.len();
        for (pid, process) in sys.processes() {
            let id = pid.as_u32();
            if id == self_pid
                || matched.contains(&id)
                || others.iter().any(|other| other.initial_pid == id)
            {
                continue;
            }
            let child = process.parent().is_some_and(|p| {
                (p.as_u32() == tracked.initial_pid && process.start_time() >= initial_start)
                    || observed
                        .get(&p.as_u32())
                        .is_some_and(|start| *start <= process.start_time())
            });
            if id == tracked.initial_pid
                || observed.contains_key(&id)
                || child
            {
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
    observed.retain(|pid, _| matched.contains(pid));
    if allow_directory_match {
        let earliest = tracked.launched_at.saturating_sub(2);
        matched.extend(sys.processes().values().filter_map(|process| {
            let pid = process.pid().as_u32();
            (pid != self_pid
                && process.start_time() != 0
                && process.start_time() >= earliest
                && !others.iter().any(|other| other.initial_pid == pid)
                && process.exe().is_some_and(|path| {
                    is_path_inside_dir(path, &tracked.work_dir_lower)
                        && !others.iter().any(|other| {
                            other.work_dir_lower.len() >= tracked.work_dir_lower.len()
                                && is_path_inside_dir(path, &other.work_dir_lower)
                        })
                }))
            .then_some(pid)
        }));
    }
    matched.into_iter().collect()
}

fn steam_uri(id: &str) -> Result<String, String> {
    let id = id.trim();
    if id.is_empty() || !id.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("Steam App ID 必须是非空的 ASCII 数字串（0-9）".into());
    }
    Ok(format!("steam://rungameid/{}", id))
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
    let guard = running.lock().unwrap();
    let tracked = guard.get(game_id).ok_or("该游戏当前未在运行中")?;
    let mut sys = System::new();
    sys.refresh_processes(ProcessesToUpdate::All, true);
    for pid in find_related_game_pids(&sys, tracked, &guard) {
        if let Some(proc) = sys.process(Pid::from_u32(pid)) {
            stop_process(proc)?;
        }
    }
    // 监控线程在结算完成后统一移除运行记录。
    Ok(())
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
        open_steam(&uri)?;

        let started_at = Utc::now().to_rfc3339();
        return Ok(RunningGameInfo {
            game_id: game.id,
            title: game.title,
            started_at,
        });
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
        initial_pid: child_pid,
        launched_at,
        uses_locale_emulator: game.use_locale_emulator,
        observed: Arc::new(Mutex::new(HashMap::new())),
    };
    running
        .lock()
        .unwrap()
        .insert(game.id.clone(), tracked.clone());

    let tracked_game_id = game.id.clone();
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

        let duration_seconds = start_instant.elapsed().as_secs() as i64;
        let ended_at = Utc::now().to_rfc3339();

        let settlement =
            db.record_play_session(&tracked_game_id, &started_at, &ended_at, duration_seconds);
        let (total, error) = match settlement {
            Ok(total) => (total, None),
            Err(err) => (
                game.play_time_seconds,
                Some(format!("保存游玩时长失败: {}", err)),
            ),
        };
        running.lock().unwrap().remove(&tracked_game_id);

        let _ = app.emit(
            "game-session-ended",
            SessionEndedPayload {
                game_id: tracked_game_id,
                duration_seconds,
                total_play_time_seconds: total,
                saved: error.is_none(),
                error,
            },
        );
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
            initial_pid: pid,
            launched_at: 0,
            uses_locale_emulator: false,
            observed: Arc::new(Mutex::new(HashMap::new())),
        };
        Arc::new(Mutex::new(HashMap::from([
            ("first".into(), game("first", "2026-01-01", FIRST_GAME_PID)),
            ("second".into(), game("second", "2026-01-02", SECOND_GAME_PID)),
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
    fn assert_stop_preserves_independent_process(same_directory: bool) {
        use std::os::windows::process::CommandExt;
        use std::process::{Child, Stdio};

        struct TestProcess(Child);
        impl Drop for TestProcess {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }

        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let start = |dir: &Path| {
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
        };
        let dir = root.join("first");
        {
            let other_dir = if same_directory {
                dir.clone()
            } else {
                root.join("second")
            };
            let mut unrelated = start(&other_dir);
            if same_directory {
                std::thread::sleep(Duration::from_secs(3));
            }
            let launched_at = Utc::now().timestamp() as u64;
            let mut owned = start(&dir);
            let mut handoff = same_directory.then(|| start(&dir));
            let tracked = TrackedGame {
                info: RunningGameInfo {
                    game_id: "id".into(),
                    title: "game".into(),
                    started_at: String::new(),
                },
                work_dir_lower: normalize_dir_lower(&dir),
                initial_pid: owned.0.id(),
                launched_at,
                uses_locale_emulator: same_directory,
                observed: Arc::new(Mutex::new(HashMap::new())),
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
