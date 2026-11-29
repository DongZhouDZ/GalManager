use crate::db::Database;
use crate::models::{RunningGameInfo, SessionEndedPayload};
use chrono::Utc;
use std::collections::HashMap;
use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sysinfo::{Pid, ProcessesToUpdate, System};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone)]
pub struct TrackedGame {
    pub info: RunningGameInfo,
    pub exe_name_lower: String,
    pub pid: Option<u32>,
}

pub type RunningMap = Arc<Mutex<HashMap<String, TrackedGame>>>;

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

    let mut killed_any = false;
    if let Some(pid) = tracked.pid {
        if let Some(proc) = sys.process(Pid::from_u32(pid)) {
            if proc.kill() {
                killed_any = true;
            }
        }
    }

    if !tracked.exe_name_lower.is_empty() {
        for proc in sys.processes().values() {
            if proc.name().to_string_lossy().to_lowercase() == tracked.exe_name_lower {
                if proc.kill() {
                    killed_any = true;
                }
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

    let work_dir = exe_path
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| Path::new(".").to_path_buf());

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
                pid: Some(child_pid),
            },
        );
    }

    let use_le = game.use_locale_emulator;
    let tracked_game_id = game.id.clone();

    std::thread::spawn(move || {
        let start_instant = Instant::now();

        if !use_le {
            let _ = child.wait();
        } else {
            let _ = child.wait();
            std::thread::sleep(Duration::from_secs(3));
        }

        if !exe_name_lower.is_empty() {
            let mut sys = System::new();
            loop {
                sys.refresh_processes(ProcessesToUpdate::All, true);
                let still_running = sys.processes().values().any(|p| {
                    p.name().to_string_lossy().to_lowercase() == exe_name_lower
                });
                if !still_running {
                    break;
                }
                std::thread::sleep(Duration::from_secs(2));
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
