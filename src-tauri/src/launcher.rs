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
    pub exe_name_lower: String,
    pub work_dir_lower: String,
    pub pid: Option<u32>,
}

pub type RunningMap = Arc<Mutex<HashMap<String, TrackedGame>>>;

fn normalize_dir_lower(path: &Path) -> String {
    let raw = path.to_string_lossy().replace('/', "\\");
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    stripped.trim_end_matches('\\').to_lowercase()
}

fn is_path_inside_dir(exe_path: &Path, work_dir_lower: &str) -> bool {
    if work_dir_lower.is_empty() {
        return false;
    }
    let exe_lower = normalize_dir_lower(exe_path);
    if exe_lower.len() <= work_dir_lower.len() {
        return false;
    }
    exe_lower.starts_with(work_dir_lower)
        && exe_lower.as_bytes().get(work_dir_lower.len()) == Some(&b'\\')
}

/// 收集所有属于当前游戏的活跃进程 PID：
/// 1. 与启动 exe 同名的进程
/// 2. 可执行文件位于游戏目录 work_dir 下的进程（兼容汉化注入壳/协议弹窗拉起同目录真身 exe）
/// 3. 已知关联 PID 的直接或间接子进程（兼容跨目录启动器/弹窗）
fn find_related_game_pids(
    sys: &System,
    exe_name_lower: &str,
    work_dir_lower: &str,
    known_pids: &mut HashSet<u32>,
    self_pid: u32,
) -> Vec<u32> {
    let mut matched: HashSet<u32> = HashSet::new();

    // 第一轮：按 exe 名称或所在游戏目录匹配
    for (pid, proc) in sys.processes() {
        let pid_u32 = pid.as_u32();
        if pid_u32 == self_pid {
            continue;
        }
        let name_match = !exe_name_lower.is_empty()
            && proc.name().to_string_lossy().to_lowercase() == exe_name_lower;
        let dir_match = proc
            .exe()
            .map(|p| is_path_inside_dir(p, work_dir_lower))
            .unwrap_or(false);
        let parent_match = proc
            .parent()
            .map(|ppid| known_pids.contains(&ppid.as_u32()))
            .unwrap_or(false);

        if name_match || dir_match || parent_match {
            matched.insert(pid_u32);
            known_pids.insert(pid_u32);
        }
    }

    // 第二轮：向上/向下扩散子进程树，确保多层启动器（壳 -> 协议窗 -> 游戏本体）都能被接力追踪
    let mut changed = true;
    while changed {
        changed = false;
        for (pid, proc) in sys.processes() {
            let pid_u32 = pid.as_u32();
            if pid_u32 == self_pid || matched.contains(&pid_u32) {
                continue;
            }
            if let Some(ppid) = proc.parent() {
                if matched.contains(&ppid.as_u32()) {
                    matched.insert(pid_u32);
                    known_pids.insert(pid_u32);
                    changed = true;
                }
            }
        }
    }

    matched.into_iter().collect()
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

pub fn stop_running_game(running: RunningMap, game_id: &str) -> Result<(), String> {
    let tracked = {
        let guard = running.lock().unwrap();
        guard
            .get(game_id)
            .cloned()
            .ok_or_else(|| "该游戏当前未在运行中".to_string())?
    };

    let mut sys = System::new();
    sys.refresh_processes(ProcessesToUpdate::All, true);
    let self_pid = std::process::id();

    let mut known_pids = HashSet::new();
    if let Some(pid) = tracked.pid {
        known_pids.insert(pid);
    }
    let related_pids = find_related_game_pids(
        &sys,
        &tracked.exe_name_lower,
        &tracked.work_dir_lower,
        &mut known_pids,
        self_pid,
    );

    let mut killed_any = false;
    for pid in related_pids {
        if let Some(proc) = sys.process(Pid::from_u32(pid)) {
            if proc.kill() {
                killed_any = true;
            }
        }
    }
    if let Some(pid) = tracked.pid {
        if let Some(proc) = sys.process(Pid::from_u32(pid)) {
            if proc.kill() {
                killed_any = true;
            }
        }
    }

    if !killed_any {
        // 若进程已经不存在，直接清理状态
        let mut guard = running.lock().unwrap();
        guard.remove(game_id);
    }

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

    if game.use_magpie || settings.default_magpie {
        ensure_magpie_running(&settings.magpie_path);
    }

    if game.launch_type == "steam" {
        if game.steam_app_id.trim().is_empty() {
            return Err("Steam 启动模式未配置 Steam App ID".to_string());
        }
        let uri = format!("steam://rungameid/{}", game.steam_app_id.trim());
        Command::new("cmd")
            .args(["/C", "start", "", &uri])
            .spawn()
            .map_err(|e| format!("通过 Steam 启动失败: {}", e))?;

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
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| Path::new(".").to_path_buf());
    let work_dir_lower = normalize_dir_lower(&work_dir);

    let exe_name_lower = exe_path
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();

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

    {
        let mut guard = running.lock().unwrap();
        guard.insert(
            game.id.clone(),
            TrackedGame {
                info: info.clone(),
                exe_name_lower: exe_name_lower.clone(),
                work_dir_lower: work_dir_lower.clone(),
                pid: Some(child_pid),
            },
        );
    }

    let use_le = game.use_locale_emulator;
    let tracked_game_id = game.id.clone();

    std::thread::spawn(move || {
        let start_instant = Instant::now();
        let self_pid = std::process::id();
        let mut known_pids = HashSet::new();
        known_pids.insert(child_pid);

        // 等待初始拉起的进程结束（可能是游戏本体，也可能是 LEProc 或汉化启动壳）
        let _ = child.wait();

        // 启动接力宽限期：汉化注入壳 / 协议弹窗 / LEProc 退出后，真正游戏本体可能需要数秒才完成拉起
        let mut sys = System::new();
        let grace_checks = if use_le { 10 } else { 8 }; // 最多等待 4~5 秒接力
        let mut handoff_found = false;

        for _ in 0..grace_checks {
            std::thread::sleep(Duration::from_millis(500));
            sys.refresh_processes(ProcessesToUpdate::All, true);
            let active = find_related_game_pids(
                &sys,
                &exe_name_lower,
                &work_dir_lower,
                &mut known_pids,
                self_pid,
            );
            if !active.is_empty() {
                handoff_found = true;
                break;
            }
        }

        // 若接力追踪到同目录或子进程树中的真实游戏进程，持续监控直至全部退出
        if handoff_found {
            let mut consecutive_empty = 0u8;
            loop {
                std::thread::sleep(Duration::from_secs(2));
                sys.refresh_processes(ProcessesToUpdate::All, true);
                let active = find_related_game_pids(
                    &sys,
                    &exe_name_lower,
                    &work_dir_lower,
                    &mut known_pids,
                    self_pid,
                );
                if active.is_empty() {
                    // 连续两次（共 4 秒）均无关联进程再结束计时，兼容启动器点「确定」后短暂重启切换真身的空窗期
                    consecutive_empty += 1;
                    if consecutive_empty >= 2 {
                        break;
                    }
                } else {
                    consecutive_empty = 0;
                }
            }
        }

        let duration_seconds = start_instant.elapsed().as_secs() as i64;
        let ended_at = Utc::now().to_rfc3339();

        {
            let mut guard = running.lock().unwrap();
            guard.remove(&tracked_game_id);
        }

        let total = if duration_seconds >= 1 {
            db.record_play_session(&tracked_game_id, &started_at, &ended_at, duration_seconds)
                .unwrap_or(0)
        } else {
            db.get_game(&tracked_game_id)
                .ok()
                .flatten()
                .map(|g| g.play_time_seconds)
                .unwrap_or(0)
        };

        let _ = app.emit(
            "game-session-ended",
            SessionEndedPayload {
                game_id: tracked_game_id,
                duration_seconds,
                total_play_time_seconds: total,
            },
        );
    });

    Ok(info)
}
