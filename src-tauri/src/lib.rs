mod backup;
mod capture;
mod db;
mod hotkeys;
mod launcher;
mod models;
mod scanner;
mod scraper;
mod updater;

use db::Database;
use launcher::RunningMap;
use models::{
    default_silent_screenshot_mode, AppSettings, BatchImportItem, BatchImportSummary, Collection,
    CoverSyncSummary, CoverUpdatedPayload, DailyPlayStat, EnrichMetadataSummary, Game, GameInput,
    JournalEntry, JournalEntryInput, JournalImageInput, MetadataUpdatedPayload, PendingScreenshot,
    PlaySession, RunningGameInfo, ScannedGameCandidate, ScraperResult, TitleSyncSummary,
};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindowBuilder, WindowEvent,
};

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct WindowState {
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    maximized: bool,
}

fn load_window_state(path: &Path) -> Option<WindowState> {
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_window_state(path: &Path, state: &WindowState) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(state) {
        let _ = std::fs::write(path, json);
    }
}

fn is_position_on_any_monitor(window: &tauri::WebviewWindow, x: i32, y: i32, w: u32, h: u32) -> bool {
    let monitors = match window.available_monitors() {
        Ok(m) if !m.is_empty() => m,
        _ => return false,
    };
    let win_right = x.saturating_add(w as i32);
    let win_bottom = y.saturating_add(h as i32);

    monitors.iter().any(|m| {
        let pos = m.position();
        let size = m.size();
        let m_left = pos.x;
        let m_top = pos.y;
        let m_right = pos.x.saturating_add(size.width as i32);
        let m_bottom = pos.y.saturating_add(size.height as i32);

        // 窗口至少有 120x80 的区域落在某个显示器内
        let overlap_x = win_right.min(m_right) - x.max(m_left);
        let overlap_y = win_bottom.min(m_bottom) - y.max(m_top);
        overlap_x >= 120 && overlap_y >= 80
    })
}

fn restore_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn setup_system_tray(app: &tauri::App) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出 GalManager", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("GalManager")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => restore_main_window(app),
            "quit" => {
                let has_running = app
                    .try_state::<AppState>()
                    .map(|st| !st.running.lock().unwrap().is_empty())
                    .unwrap_or(false);
                if has_running {
                    restore_main_window(app);
                    let _ = app.emit("app-close-requested", "tray-quit");
                } else {
                    app.exit(0);
                }
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                restore_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

fn is_size_fullscreen_like(window: &tauri::WebviewWindow, w: u32, h: u32) -> bool {
    if let Ok(Some(mon)) = window.current_monitor() {
        let ms = mon.size();
        // 若宽高已接近整个显示器工作区（常见于 Windows 最大化过渡态误记的脏尺寸），视为铺满全屏
        return w.saturating_add(24) >= ms.width && h.saturating_add(96) >= ms.height;
    }
    false
}

fn setup_window_state_persistence(window: tauri::WebviewWindow, state_path: PathBuf) {
    let cached = Arc::new(Mutex::new(load_window_state(&state_path)));

    if let Some(mut saved) = cached.lock().unwrap().clone() {
        let mut w = saved.width.clamp(960, 7680);
        let mut h = saved.height.clamp(640, 4320);
        // 自动自愈：若之前误把最大化全屏尺寸存成了普通窗口尺寸，则恢复为合理的默认还原尺寸
        if is_size_fullscreen_like(&window, w, h) {
            let scale = window.scale_factor().unwrap_or(1.0);
            w = (1200.0 * scale).round() as u32;
            h = (760.0 * scale).round() as u32;
            saved.width = w;
            saved.height = h;
            let _ = window.set_size(PhysicalSize::new(w, h));
            let _ = window.center();
            if let Ok(pos) = window.outer_position() {
                saved.x = pos.x;
                saved.y = pos.y;
            }
            save_window_state(&state_path, &saved);
            *cached.lock().unwrap() = Some(saved.clone());
        } else {
            let _ = window.set_size(PhysicalSize::new(w, h));
            if is_position_on_any_monitor(&window, saved.x, saved.y, w, h) {
                let _ = window.set_position(PhysicalPosition::new(saved.x, saved.y));
            } else {
                let _ = window.center();
            }
        }
        if saved.maximized {
            let _ = window.maximize();
        }
    }

    let win_for_event = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            // 拦截窗口关闭，交由前端根据关闭偏好与运行中游戏状态决定最小化到托盘或确认退出
            api.prevent_close();
            let _ = win_for_event.app_handle().emit("app-close-requested", "window-close");
        }
        match event {
            WindowEvent::Resized(_) | WindowEvent::Moved(_) | WindowEvent::CloseRequested { .. } => {
                if win_for_event.is_minimized().unwrap_or(false) {
                    return;
                }
                let maximized = win_for_event.is_maximized().unwrap_or(false);
                let mut guard = cached.lock().unwrap();

                if maximized {
                    if let Some(prev) = guard.as_mut() {
                        prev.maximized = true;
                        save_window_state(&state_path, prev);
                    } else {
                        let scale = win_for_event.scale_factor().unwrap_or(1.0);
                        let next = WindowState {
                            width: (1200.0 * scale).round() as u32,
                            height: (760.0 * scale).round() as u32,
                            x: 100,
                            y: 100,
                            maximized: true,
                        };
                        save_window_state(&state_path, &next);
                        *guard = Some(next);
                    }
                } else if let (Ok(size), Ok(pos)) =
                    (win_for_event.inner_size(), win_for_event.outer_position())
                {
                    if size.width >= 960
                        && size.height >= 640
                        && pos.x > -10000
                        && pos.y > -10000
                        && !is_size_fullscreen_like(&win_for_event, size.width, size.height)
                    {
                        let next = WindowState {
                            width: size.width,
                            height: size.height,
                            x: pos.x,
                            y: pos.y,
                            maximized: false,
                        };
                        save_window_state(&state_path, &next);
                        *guard = Some(next);
                    }
                }
            }
            _ => {}
        }
    });
}

#[cfg(not(debug_assertions))]
fn is_dir_writable(dir: &Path) -> bool {
    let probe = dir.join(format!(".galmanager_write_test_{}", std::process::id()));
    if std::fs::write(&probe, b"").is_ok() {
        let _ = std::fs::remove_file(&probe);
        true
    } else {
        false
    }
}

#[cfg(not(debug_assertions))]
fn should_use_appdata_dir(exe_dir: &Path) -> bool {
    // 若同级已存在 data/ 文件夹，优先沿用绿色便携数据（兼容已有便携用户）
    if exe_dir.join("data").is_dir() {
        return false;
    }

    // 安装版目录通常包含 uninstall.exe，数据统一存放到 %APPDATA% 避免卸载误删
    if exe_dir.join("uninstall.exe").exists() {
        return true;
    }

    // 直接放在桌面、下载、Program Files 或 AppData\Local 时，避免污染目录或无写权限
    let normalized = exe_dir.to_string_lossy().to_lowercase().replace('/', "\\");
    if normalized.ends_with("\\desktop")
        || normalized.ends_with("\\downloads")
        || normalized.contains("\\program files")
        || normalized.contains("\\appdata\\local\\")
    {
        return true;
    }

    !is_dir_writable(exe_dir)
}

fn default_portable_data_dir() -> PathBuf {
    #[cfg(debug_assertions)]
    {
        // 开发模式下保存在项目根目录的 data/ 文件夹中
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        manifest_dir
            .parent()
            .unwrap_or(&manifest_dir)
            .join("data")
    }
    #[cfg(not(debug_assertions))]
    {
        let exe_dir = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.to_path_buf()));

        if let Some(dir) = exe_dir {
            if should_use_appdata_dir(&dir) {
                if let Some(appdata) = std::env::var_os("APPDATA") {
                    return PathBuf::from(appdata).join("GalManager").join("data");
                }
            }
            return dir.join("data");
        }

        PathBuf::from("data")
    }
}

fn data_dir_pointer_file() -> PathBuf {
    let default_dir = default_portable_data_dir();
    let parent = default_dir
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."));
    let _ = std::fs::create_dir_all(&parent);
    parent.join("data-dir.txt")
}

fn resolve_portable_data_dir() -> PathBuf {
    let pointer = data_dir_pointer_file();
    if let Ok(raw) = std::fs::read_to_string(&pointer) {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.exists() || std::fs::create_dir_all(&p).is_ok() {
                return p;
            }
        }
    }
    default_portable_data_dir()
}

/// 同目录临时文件，失败时自动清理；关闭所有句柄后可直接 rename 提交。
struct TempFile(PathBuf);

impl TempFile {
    fn new(dir: &Path) -> std::io::Result<Self> {
        let path = dir.join(format!(".galmanager-{}.tmp", uuid::Uuid::new_v4()));
        std::fs::File::create_new(&path)?;
        Ok(Self(path))
    }
}

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

// 修复旧版直接拷贝留下的截断文件，同时保留目标库已有的独立图片。
fn is_partial_copy(source: &Path, target: &Path) -> std::io::Result<bool> {
    use std::io::Read;
    let mut source = std::fs::File::open(source)?;
    let mut target = std::fs::File::open(target)?;
    if target.metadata()?.len() >= source.metadata()?.len() {
        return Ok(false);
    }
    let mut a = [0; 8192];
    let mut b = [0; 8192];
    loop {
        let n = target.read(&mut b)?;
        if n == 0 {
            return Ok(true);
        }
        source.read_exact(&mut a[..n])?;
        if a[..n] != b[..n] {
            return Ok(false);
        }
    }
}

fn copy_media_tree(src: &Path, dst: &Path, replace_existing: bool) -> std::io::Result<()> {
    for dir in [src, dst] {
        backup::reject_link(dir).map_err(std::io::Error::other)?;
    }
    std::fs::create_dir_all(dst)?;
    if !src.try_exists()? {
        return Ok(());
    }
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        backup::reject_link(&from).map_err(std::io::Error::other)?;
        backup::reject_link(&to).map_err(std::io::Error::other)?;
        if entry.file_type()?.is_dir() {
            copy_media_tree(&from, &to, replace_existing)?;
        } else if to.is_dir() {
            return Err(std::io::Error::other(format!(
                "目标文件是目录: {}",
                to.display()
            )));
        } else if replace_existing || !to.try_exists()? || is_partial_copy(&from, &to)? {
            let tmp = TempFile::new(dst)?;
            std::fs::copy(&from, &tmp.0)?;
            std::fs::rename(&tmp.0, &to)?;
        }
    }
    Ok(())
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickNotePayload {
    pub image_path: String,
    pub game_id: String,
    pub width: u32,
    pub height: u32,
    pub used_magpie: bool,
    pub theme: String,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureToastPayload {
    pub title: String,
    pub subtitle: String,
    pub theme: String,
}

pub struct AppState {
    pub db: Arc<Database>,
    pub running: RunningMap,
    updating: Mutex<bool>,
    pub cover_syncing: Arc<AtomicBool>,
    pub hotkeys: Arc<hotkeys::HotkeyManager>,
    pub capture_busy: Arc<AtomicBool>,
    pub toast_seq: Arc<AtomicU64>,
    pub quick_note_visible: Arc<AtomicBool>,
    pub pending_quick_note: Arc<Mutex<Option<QuickNotePayload>>>,
    pub pending_toast: Arc<Mutex<Option<CaptureToastPayload>>>,
}

fn is_cover_missing_locally(cover_path: &str) -> bool {
    let trimmed = cover_path.trim();
    if trimmed.is_empty() {
        return true;
    }
    // 在线 URL 也视为尚未缓存到本地，需要自动拉取缓存
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return true;
    }
    !Path::new(trimmed).exists()
}

#[tauri::command]
fn list_games(state: State<'_, AppState>) -> Result<Vec<Game>, String> {
    state.db.list_games().map_err(|e| e.to_string())
}

#[tauri::command]
fn save_game(app: AppHandle, state: State<'_, AppState>, input: GameInput) -> Result<Game, String> {
    let before = state.db.count_journal_entries().unwrap_or(0);
    let saved = state.db.save_game(input).map_err(|e| e.to_string())?;
    let after = state.db.count_journal_entries().unwrap_or(before);
    if after > before {
        let _ = app.emit("journal-updated", ());
    }
    Ok(saved)
}

#[tauri::command]
fn delete_game(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_game(&id).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_collections(state: State<'_, AppState>) -> Result<Vec<Collection>, String> {
    state.db.list_collections().map_err(|e| e.to_string())
}

#[tauri::command]
fn create_collection(state: State<'_, AppState>, name: String) -> Result<Collection, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("收藏夹名称不能为空".to_string());
    }
    state.db.create_collection(trimmed).map_err(|e| e.to_string())
}

#[tauri::command]
fn rename_collection(
    state: State<'_, AppState>,
    id: String,
    name: String,
) -> Result<Collection, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("收藏夹名称不能为空".to_string());
    }
    state
        .db
        .rename_collection(&id, trimmed)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_collection(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_collection(&id).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_games_in_collection(
    state: State<'_, AppState>,
    collection_id: String,
    game_ids: Vec<String>,
    include: bool,
) -> Result<Collection, String> {
    state
        .db
        .set_games_in_collection(&collection_id, &game_ids, include)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn reorder_collection_games(
    state: State<'_, AppState>,
    collection_id: String,
    ordered_game_ids: Vec<String>,
) -> Result<Collection, String> {
    state
        .db
        .reorder_collection_games(&collection_id, &ordered_game_ids)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn update_game_quick(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    status: Option<String>,
    rating: Option<i32>,
    notes: Option<String>,
    use_locale_emulator: Option<bool>,
    use_magpie: Option<bool>,
    nsfw: Option<bool>,
) -> Result<Game, String> {
    let before = state.db.count_journal_entries().unwrap_or(0);
    let updated = state
        .db
        .update_quick_fields(
            &id,
            status,
            rating,
            notes,
            use_locale_emulator,
            use_magpie,
            nsfw,
        )
        .map_err(|e| e.to_string())?;
    let after = state.db.count_journal_entries().unwrap_or(before);
    if after > before {
        let _ = app.emit("journal-updated", ());
    }
    Ok(updated)
}

#[tauri::command]
fn batch_update_games(
    app: AppHandle,
    state: State<'_, AppState>,
    ids: Vec<String>,
    status: Option<String>,
    use_locale_emulator: Option<bool>,
    use_magpie: Option<bool>,
    nsfw: Option<bool>,
) -> Result<usize, String> {
    let before = state.db.count_journal_entries().unwrap_or(0);
    let count = state
        .db
        .batch_update_games(&ids, status, use_locale_emulator, use_magpie, nsfw)
        .map_err(|e| e.to_string())?;
    let after = state.db.count_journal_entries().unwrap_or(before);
    if after > before {
        let _ = app.emit("journal-updated", ());
    }
    Ok(count)
}

#[tauri::command]
fn set_local_cover(
    state: State<'_, AppState>,
    game_id: String,
    source_path: String,
) -> Result<Game, String> {
    let src = Path::new(&source_path);
    if !src.exists() {
        return Err("所选图片文件不存在".to_string());
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .filter(|e| matches!(e.to_lowercase().as_str(), "jpg" | "jpeg" | "png" | "webp" | "gif"))
        .unwrap_or("jpg");
    let covers_dir = state.db.covers_dir();
    std::fs::create_dir_all(&covers_dir).map_err(|e| format!("创建封面目录失败: {}", e))?;
    let dst = covers_dir.join(format!("{}.{}", uuid::Uuid::new_v4(), ext));
    std::fs::copy(src, &dst).map_err(|e| format!("复制封面图片失败: {}", e))?;
    let dst_str = dst.to_string_lossy().to_string();
    state
        .db
        .update_cover_path(&game_id, &dst_str, None)
        .map_err(|e| e.to_string())?;
    state
        .db
        .get_game(&game_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "未找到该游戏".to_string())
}

#[tauri::command]
async fn refetch_game_cover(
    state: State<'_, AppState>,
    game_id: String,
) -> Result<Game, String> {
    let game = state
        .db
        .get_game(&game_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "未找到该游戏".to_string())?;

    let preferred_source = state
        .db
        .get_settings()
        .map(|s| s.preferred_source)
        .unwrap_or_else(|_| "vndb".to_string());

    let (url, vid) = scraper::resolve_best_cover_url(
        &game.vndb_id,
        &game.bangumi_id,
        &game.title,
        &game.original_title,
        &preferred_source,
    )
    .await
    .ok_or_else(|| "未在 VNDB / Bangumi 找到匹配的封面".to_string())?;

    let local_path = scraper::download_cover(&url, state.db.covers_dir()).await?;
    state
        .db
        .update_cover_path(&game_id, &local_path, vid.as_deref())
        .map_err(|e| e.to_string())?;
    state
        .db
        .get_game(&game_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "未找到该游戏".to_string())
}

#[tauri::command]
fn list_play_sessions(
    state: State<'_, AppState>,
    game_id: String,
) -> Result<Vec<PlaySession>, String> {
    state
        .db
        .list_play_sessions(&game_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_all_play_sessions(state: State<'_, AppState>) -> Result<Vec<PlaySession>, String> {
    state.db.list_all_play_sessions().map_err(|e| e.to_string())
}

#[tauri::command]
fn add_manual_play_session(
    state: State<'_, AppState>,
    game_id: String,
    started_at: String,
    ended_at: String,
    duration_seconds: i64,
) -> Result<Game, String> {
    if duration_seconds <= 0 {
        return Err("游玩时长必须大于 0".to_string());
    }
    state
        .db
        .add_manual_play_session(&game_id, &started_at, &ended_at, duration_seconds)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_play_session(state: State<'_, AppState>, session_id: i64) -> Result<Game, String> {
    state
        .db
        .delete_play_session(session_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_daily_play_stats(state: State<'_, AppState>) -> Result<Vec<DailyPlayStat>, String> {
    state.db.list_daily_play_stats().map_err(|e| e.to_string())
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.db.get_settings().map_err(|e| e.to_string())
}

#[tauri::command]
fn save_settings(
    state: State<'_, AppState>,
    le_path: String,
    magpie_path: String,
    default_magpie: bool,
    nsfw_blur: bool,
    auto_fetch_covers: bool,
    preferred_source: Option<String>,
    title_language: Option<String>,
    theme: String,
    startup_page: String,
    close_action: Option<String>,
    hotkey_enabled: Option<bool>,
    screenshot_hotkey: Option<String>,
    quick_note_hotkey: Option<String>,
    capture_mode: Option<String>,
    capture_format: Option<String>,
    silent_screenshot_mode: Option<String>,
    post_session_journal_prompt: Option<bool>,
) -> Result<AppSettings, String> {
    let existing = state.db.get_settings().ok();
    let source = preferred_source
        .or_else(|| existing.as_ref().map(|s| s.preferred_source.clone()))
        .unwrap_or_else(|| "vndb".to_string());
    let lang = title_language
        .or_else(|| existing.as_ref().map(|s| s.title_language.clone()))
        .unwrap_or_else(|| "zh".to_string());
    let resolved_close = close_action
        .or_else(|| existing.as_ref().map(|s| s.close_action.clone()))
        .unwrap_or_else(|| "ask".to_string());
    let resolved_hk_enabled = hotkey_enabled
        .or_else(|| existing.as_ref().map(|s| s.hotkey_enabled))
        .unwrap_or(true);
    let resolved_ss_hk = screenshot_hotkey
        .or_else(|| existing.as_ref().map(|s| s.screenshot_hotkey.clone()))
        .unwrap_or_else(|| "Ctrl+Alt+S".to_string());
    let resolved_qn_hk = quick_note_hotkey
        .or_else(|| existing.as_ref().map(|s| s.quick_note_hotkey.clone()))
        .unwrap_or_else(|| "Ctrl+Alt+D".to_string());
    let resolved_capture_mode = capture_mode
        .or_else(|| existing.as_ref().map(|s| s.capture_mode.clone()))
        .unwrap_or_else(|| "auto".to_string());
    let resolved_capture_format = capture_format
        .or_else(|| existing.as_ref().map(|s| s.capture_format.clone()))
        .unwrap_or_else(|| "jpg".to_string());
    let resolved_silent_screenshot_mode = silent_screenshot_mode
        .or_else(|| existing.as_ref().map(|s| s.silent_screenshot_mode.clone()))
        .unwrap_or_else(default_silent_screenshot_mode);
    let resolved_post_session_prompt = post_session_journal_prompt
        .or_else(|| existing.as_ref().map(|s| s.post_session_journal_prompt))
        .unwrap_or(true);
    let saved = state
        .db
        .save_settings(
            &le_path,
            &magpie_path,
            default_magpie,
            nsfw_blur,
            auto_fetch_covers,
            &source,
            &lang,
            &theme,
            &startup_page,
            &resolved_close,
            resolved_hk_enabled,
            &resolved_ss_hk,
            &resolved_qn_hk,
            &resolved_capture_mode,
            &resolved_capture_format,
            &resolved_silent_screenshot_mode,
            resolved_post_session_prompt,
        )
        .map_err(|e| e.to_string())?;

    reload_hotkeys(&state.hotkeys, &saved);
    Ok(saved)
}

fn reload_hotkeys(hotkeys: &hotkeys::HotkeyManager, settings: &AppSettings) {
    hotkeys.reload(hotkeys::HotkeyConfig {
        enabled: settings.hotkey_enabled,
        screenshot_hotkey: settings.screenshot_hotkey.clone(),
        quick_note_hotkey: settings.quick_note_hotkey.clone(),
    });
}

#[tauri::command]
fn hide_to_tray(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn exit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
async fn sync_missing_covers(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CoverSyncSummary, String> {
    if state
        .cover_syncing
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("正在后台补全封面中，请稍候".to_string());
    }

    struct ResetGuard(Arc<AtomicBool>);
    impl Drop for ResetGuard {
        fn drop(&mut self) {
            self.0.store(false, Ordering::SeqCst);
        }
    }
    let _guard = ResetGuard(state.cover_syncing.clone());

    let games = state.db.list_games().map_err(|e| e.to_string())?;
    let missing_games: Vec<Game> = games
        .into_iter()
        .filter(|g| is_cover_missing_locally(&g.cover_path))
        .collect();

    let total = missing_games.len();
    let mut updated = 0usize;
    let mut failed = 0usize;
    let covers_dir = state.db.covers_dir();

    let preferred_source = state
        .db
        .get_settings()
        .map(|s| s.preferred_source)
        .unwrap_or_else(|_| "vndb".to_string());

    for (idx, game) in missing_games.into_iter().enumerate() {
        let mut downloaded_local: Option<String> = None;
        let mut matched_vndb_id: Option<String> = None;

        // 若 cover_path 本身已是有效在线链接，优先直接下载缓存
        if game.cover_path.starts_with("http://") || game.cover_path.starts_with("https://") {
            if let Ok(local) = scraper::download_cover(&game.cover_path, covers_dir.clone()).await {
                downloaded_local = Some(local);
            }
        }

        // 否则按用户优先数据源自动刮削封面
        if downloaded_local.is_none() {
            if let Some((url, vid)) = scraper::resolve_best_cover_url(
                &game.vndb_id,
                &game.bangumi_id,
                &game.title,
                &game.original_title,
                &preferred_source,
            )
            .await
            {
                if let Ok(local) = scraper::download_cover(&url, covers_dir.clone()).await {
                    downloaded_local = Some(local);
                    matched_vndb_id = vid;
                }
            }
        }

        if let Some(local_path) = downloaded_local {
            if state
                .db
                .update_cover_path(&game.id, &local_path, matched_vndb_id.as_deref())
                .is_ok()
            {
                updated += 1;
                let _ = app.emit(
                    "cover-updated",
                    CoverUpdatedPayload {
                        game_id: game.id,
                        cover_path: local_path,
                        current: idx + 1,
                        total,
                    },
                );
            } else {
                failed += 1;
            }
        } else {
            failed += 1;
        }

        // 礼貌限速，避免触发 VNDB API 频率限制
        tokio::time::sleep(Duration::from_millis(350)).await;
    }

    Ok(CoverSyncSummary {
        missing: total,
        updated,
        failed,
    })
}

#[tauri::command]
fn get_running_games(state: State<'_, AppState>) -> Vec<RunningGameInfo> {
    state
        .running
        .lock()
        .unwrap()
        .values()
        .map(|t| t.info.clone())
        .collect()
}

#[tauri::command]
fn launch_game(
    app: AppHandle,
    state: State<'_, AppState>,
    game_id: String,
) -> Result<RunningGameInfo, String> {
    let updating = state.updating.lock().map_err(|_| "无法检查更新状态")?;
    if *updating {
        return Err("更新进行中，请等待更新完成再启动游戏".into());
    }
    let _operation = state.db.directory_operation.lock().map_err(|_| "数据目录正忙")?;
    launcher::launch_and_track(app, state.db.clone(), state.running.clone(), game_id)
}

#[tauri::command]
fn stop_game(state: State<'_, AppState>, game_id: String) -> Result<(), String> {
    launcher::stop_running_game(state.running.clone(), &game_id)
}

#[tauri::command]
async fn scrape_metadata(
    state: State<'_, AppState>,
    source: String,
    query: String,
    title_language: Option<String>,
) -> Result<Vec<ScraperResult>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Err("请输入要搜索的游戏名称".to_string());
    }
    let lang = title_language
        .or_else(|| state.db.get_settings().ok().map(|s| s.title_language))
        .unwrap_or_else(|| "zh".to_string());
    match source.as_str() {
        "vndb" => scraper::search_vndb(trimmed, &lang).await,
        "bangumi" => scraper::search_bangumi(trimmed, &lang).await,
        _ => Err(format!("不支持的数据源: {}", source)),
    }
}

#[tauri::command]
async fn download_cover_image(state: State<'_, AppState>, url: String) -> Result<String, String> {
    scraper::download_cover(&url, state.db.covers_dir()).await
}

#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    let target = if p.is_file() {
        p.parent().unwrap_or(p)
    } else {
        p
    };
    if !target.exists() {
        return Err(format!("路径不存在: {}", target.display()));
    }
    Command::new("explorer")
        .arg(target)
        .spawn()
        .map_err(|e| format!("打开文件夹失败: {}", e))?;
    Ok(())
}

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("文件不存在: {}", p.display()));
    }
    if p.is_file() {
        let normalized = p.to_string_lossy().replace('/', "\\");
        Command::new("explorer")
            .arg(format!("/select,{}", normalized))
            .spawn()
            .map_err(|e| format!("定位文件失败: {}", e))?;
    } else {
        Command::new("explorer")
            .arg(p)
            .spawn()
            .map_err(|e| format!("打开目录失败: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
fn save_file_copy(source_path: String, dest_path: String) -> Result<(), String> {
    let src = Path::new(&source_path);
    if !src.is_file() {
        return Err("源文件不存在".to_string());
    }
    let dst = Path::new(&dest_path);
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败: {}", e))?;
    }
    std::fs::copy(src, dst).map_err(|e| format!("另存为失败: {}", e))?;
    Ok(())
}

fn ensure_no_database_sidecars(dir: &Path) -> Result<(), String> {
    for suffix in ["-wal", "-shm", "-journal"] {
        if dir
            .join(format!("galmanager.db{}", suffix))
            .try_exists()
            .map_err(|e| format!("检查数据库日志失败: {}", e))?
        {
            return Err("目标数据库仍有活动日志，请关闭占用数据库的程序后重试".into());
        }
    }
    Ok(())
}

#[tauri::command]
fn change_data_dir(state: State<'_, AppState>, new_dir: String) -> Result<AppSettings, String> {
    let default_dir = default_portable_data_dir();
    let target_dir = if new_dir.trim().is_empty() {
        default_dir.clone()
    } else {
        PathBuf::from(new_dir.trim())
    };

    let settings = migrate_data_dir(
        &state.db,
        &state.running,
        target_dir,
        &default_dir,
        data_dir_pointer_file,
    )?;
    reload_hotkeys(&state.hotkeys, &settings);
    Ok(settings)
}

fn migrate_data_dir(
    db: &Database,
    running: &launcher::RunningMap,
    target_dir: PathBuf,
    default_dir: &Path,
    pointer_path: impl FnOnce() -> PathBuf,
) -> Result<AppSettings, String> {
    let _operation = db.directory_operation.lock().map_err(|_| "数据目录正忙")?;
    if !running
        .lock()
        .map_err(|_| "无法检查游戏运行状态")?
        .is_empty()
    {
        return Err("请先结束正在运行的游戏再切换数据目录".into());
    }
    let current_dir = db.current_data_dir();
    let norm = |p: &Path| {
        p.to_string_lossy()
            .trim_end_matches(|c| c == '\\' || c == '/')
            .replace('/', "\\")
            .to_lowercase()
    };

    let cur_norm = norm(&current_dir);
    let tgt_norm = norm(&target_dir);
    if cur_norm == tgt_norm {
        return Err("所选目录与当前数据目录相同".to_string());
    }
    if tgt_norm.starts_with(&format!("{}\\", cur_norm)) {
        return Err("不能将新数据目录设在当前数据目录内部".to_string());
    }

    std::fs::create_dir_all(&target_dir).map_err(|e| format!("无法创建目标目录: {}", e))?;

    let source = current_dir
        .canonicalize()
        .map_err(|e| format!("无法解析当前目录: {}", e))?;
    let target = target_dir
        .canonicalize()
        .map_err(|e| format!("无法解析目标目录: {}", e))?;
    if target.starts_with(&source)
        || ["covers", "journal"]
            .iter()
            .any(|n| source.starts_with(target.join(n)))
    {
        return Err("数据目录不能与迁移中的目录重叠".into());
    }

    let target_db = target_dir.join("galmanager.db");
    backup::reject_link(&target_db)?;
    let needs_snapshot = !target_db
        .try_exists()
        .map_err(|e| format!("检查目标数据库失败: {}", e))?;
    if !needs_snapshot {
        Database::validate_file(&target_db).map_err(|e| {
            format!("目标目录已有损坏的数据库文件，请更换空目录或手动处理: {}", e)
        })?;
    }
    for name in ["covers", "journal"] {
        copy_media_tree(
            &current_dir.join(name),
            &target_dir.join(name),
            needs_snapshot,
        )
        .map_err(|e| format!("迁移 {} 目录失败: {}", name, e))?;
    }
    let current_win = current_dir.join("window-state.json");
    let target_win = target_dir.join("window-state.json");
    if current_win.is_file() && !target_win.exists() {
        std::fs::copy(&current_win, &target_win).map_err(|e| format!("迁移窗口配置失败: {}", e))?;
    }
    if needs_snapshot {
        let tmp = TempFile::new(&target_dir).map_err(|e| format!("创建临时数据库失败: {}", e))?;
        db.snapshot(&tmp.0)?;
        ensure_no_database_sidecars(&target_dir)?;
        std::fs::rename(&tmp.0, &target_db).map_err(|e| format!("迁移数据库失败: {}", e))?;
    }
    Database::validate_file(&target_db)?;
    let prepared =
        Database::new(target_dir.clone()).map_err(|e| format!("初始化目标数据库失败: {}", e))?;
    prepared
        .list_games()
        .map_err(|e| format!("读取目标游戏库失败: {}", e))?;
    let settings = prepared
        .get_settings()
        .map_err(|e| format!("读取目标配置失败: {}", e))?;

    let pointer = pointer_path();
    if norm(&target_dir) == norm(default_dir) {
        match std::fs::remove_file(&pointer) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                return Err(format!("清除目录配置失败: {}", e));
            }
            _ => {}
        }
    } else {
        let parent = pointer.parent().ok_or("目录配置路径无效")?;
        let tmp = TempFile::new(parent).map_err(|e| format!("创建临时目录配置失败: {}", e))?;
        std::fs::write(&tmp.0, target_dir.to_string_lossy().as_bytes())
            .and_then(|_| {
                std::fs::File::options()
                    .write(true)
                    .open(&tmp.0)?
                    .sync_all()
            })
            .and_then(|_| std::fs::rename(&tmp.0, &pointer))
            .map_err(|e| format!("保存目录配置失败: {}", e))?;
    }
    db.switch_data_dir(target_dir);
    Ok(settings)
}

#[cfg(test)]
mod migration_tests {
    use super::*;

    #[test]
    fn migration_preserves_existing_corrupt_target_database() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let source = root.join("source");
        let target = root.join("target");
        let pointer = root.join("data-dir.txt");
        let db = Database::new(source.clone()).unwrap();
        let running = launcher::RunningMap::default();
        std::fs::create_dir(&target).unwrap();
        let corrupt = target.join("galmanager.db");
        std::fs::write(&corrupt, b"damaged database to preserve").unwrap();
        std::fs::write(&pointer, b"original data pointer").unwrap();
        std::fs::write(db.covers_dir().join("image.png"), b"cover").unwrap();

        let error = migrate_data_dir(&db, &running, target.clone(), &source, || pointer.clone())
            .unwrap_err();
        assert!(error.contains("目标目录已有损坏的数据库文件，请更换空目录或手动处理"));
        assert_eq!(
            std::fs::read(corrupt).unwrap(),
            b"damaged database to preserve"
        );
        assert_eq!(std::fs::read(pointer).unwrap(), b"original data pointer");
        assert_eq!(db.current_data_dir(), source);
        assert!(!target.join("covers").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn interrupted_migration_repairs_media_before_switching() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let source = root.join("source");
        let target = root.join("target");
        let pointer = root.join("data-dir.txt");
        let db = Database::new(source.clone()).unwrap();
        let running = launcher::RunningMap::default();
        let target_db = Database::new(target.clone()).unwrap();
        target_db
            .connect()
            .unwrap()
            .execute("INSERT INTO settings VALUES ('marker','target')", [])
            .unwrap();
        std::fs::write(&pointer, source.to_str().unwrap()).unwrap();
        std::fs::write(source.join("covers/image"), b"complete").unwrap();
        std::fs::write(target.join("covers/image"), b"com").unwrap();
        std::fs::write(source.join("journal/image"), b"journal").unwrap();
        std::fs::create_dir(target.join("journal/image")).unwrap();
        assert!(
            migrate_data_dir(&db, &running, target.clone(), &source, || pointer.clone()).is_err()
        );
        assert_eq!(db.current_data_dir(), source);
        assert_eq!(
            std::fs::read_to_string(&pointer).unwrap(),
            source.to_str().unwrap()
        );
        std::fs::remove_dir(target.join("journal/image")).unwrap();
        migrate_data_dir(&db, &running, target.clone(), &source, || pointer.clone()).unwrap();
        assert_eq!(db.current_data_dir(), target);
        assert_eq!(
            std::fs::read_to_string(&pointer).unwrap(),
            target.to_str().unwrap()
        );
        assert_eq!(
            std::fs::read(target.join("covers/image")).unwrap(),
            b"complete"
        );
        assert_eq!(
            std::fs::read(target.join("journal/image")).unwrap(),
            b"journal"
        );
        assert_eq!(
            db.connect()
                .unwrap()
                .query_row("SELECT value FROM settings WHERE key='marker'", [], |r| {
                    r.get::<_, String>(0)
                })
                .unwrap(),
            "target"
        );
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[tauri::command]
fn scan_local_folder(
    state: State<'_, AppState>,
    root_dir: String,
) -> Result<Vec<ScannedGameCandidate>, String> {
    let existing = state.db.list_games().map_err(|e| e.to_string())?;
    scanner::scan_local_folder(&root_dir, &existing)
}

#[tauri::command]
fn scan_steam_games(state: State<'_, AppState>) -> Result<Vec<ScannedGameCandidate>, String> {
    let existing = state.db.list_games().map_err(|e| e.to_string())?;
    scanner::scan_steam_games(&existing)
}

#[tauri::command]
async fn batch_import_games(
    app: AppHandle,
    state: State<'_, AppState>,
    items: Vec<BatchImportItem>,
) -> Result<BatchImportSummary, String> {
    let existing = state.db.list_games().map_err(|e| e.to_string())?;
    let mut existing_exes: std::collections::HashSet<String> = existing
        .iter()
        .filter(|g| !g.exe_path.trim().is_empty())
        .map(|g| g.exe_path.trim().replace('/', "\\").to_lowercase())
        .collect();
    let mut existing_steams: std::collections::HashSet<String> = existing
        .iter()
        .filter(|g| !g.steam_app_id.trim().is_empty())
        .map(|g| g.steam_app_id.trim().to_string())
        .collect();

    let mut imported = Vec::new();
    let mut pending_covers: Vec<(String, String, String)> = Vec::new();
    let mut skipped = 0usize;

    for item in items {
        let title = item.title.trim().to_string();
        if title.is_empty() {
            skipped += 1;
            continue;
        }
        let exe_key = item.exe_path.trim().replace('/', "\\").to_lowercase();
        let steam_key = item.steam_app_id.trim().to_string();

        if !item.allow_duplicate
            && ((!steam_key.is_empty() && existing_steams.contains(&steam_key))
                || (steam_key.is_empty()
                    && !exe_key.is_empty()
                    && existing_exes.contains(&exe_key)))
        {
            skipped += 1;
            continue;
        }

        // 秒入库：先直接保存封面链接（前端立刻显示），后台再并行缓存到本地
        let mut initial_cover = item.cover_url.trim().to_string();
        if initial_cover.is_empty() && !steam_key.is_empty() {
            initial_cover = format!(
                "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{}/library_600x900_2x.jpg",
                steam_key
            );
        }

        let input = GameInput {
            id: None,
            title,
            original_title: item.original_title.trim().to_string(),
            developer: item.developer.trim().to_string(),
            release_date: item.release_date.trim().to_string(),
            description: item.description.trim().to_string(),
            cover_path: initial_cover.clone(),
            background_path: String::new(),
            exe_path: item.exe_path.trim().to_string(),
            save_dir: String::new(),
            status: if item.status.trim().is_empty() {
                "none".to_string()
            } else {
                item.status.trim().to_string()
            },
            rating: 0,
            tags: item.tags,
            use_locale_emulator: item.launch_type != "steam" && item.use_locale_emulator,
            le_profile: String::new(),
            use_magpie: item.use_magpie,
            launch_type: if item.launch_type == "steam" {
                "steam".to_string()
            } else {
                "local".to_string()
            },
            steam_app_id: steam_key.clone(),
            vndb_id: item.vndb_id.trim().to_string(),
            bangumi_id: item.bangumi_id.trim().to_string(),
            nsfw: item.nsfw,
            notes: String::new(),
        };

        match state.db.save_game(input) {
            Ok(saved) => {
                if !exe_key.is_empty() {
                    existing_exes.insert(exe_key);
                }
                if !steam_key.is_empty() {
                    existing_steams.insert(steam_key.clone());
                }
                if initial_cover.starts_with("http://") || initial_cover.starts_with("https://") {
                    pending_covers.push((saved.id.clone(), initial_cover, steam_key));
                }
                imported.push(saved);
            }
            Err(_) => {
                skipped += 1;
            }
        }
    }

    // 后台 4 路并行静默缓存封面到本地（含 Steam 多级兜底），不阻塞导入弹窗
    if !pending_covers.is_empty() {
        let db = state.db.clone();
        let covers_dir = state.db.covers_dir();
        let total = pending_covers.len();
        tauri::async_runtime::spawn(async move {
            let sem = Arc::new(tokio::sync::Semaphore::new(4));
            let mut handles = Vec::with_capacity(total);
            for (idx, (game_id, url, steam_id)) in pending_covers.into_iter().enumerate() {
                let permit = match sem.clone().acquire_owned().await {
                    Ok(p) => p,
                    Err(_) => break,
                };
                let db_c = db.clone();
                let dir_c = covers_dir.clone();
                let app_c = app.clone();
                handles.push(tauri::async_runtime::spawn(async move {
                    let _permit = permit;
                    let mut candidate_urls = vec![url];
                    if !steam_id.is_empty() {
                        candidate_urls.push(format!(
                            "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{}/library_600x900.jpg",
                            steam_id
                        ));
                        candidate_urls.push(format!(
                            "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{}/header.jpg",
                            steam_id
                        ));
                    }

                    let mut downloaded: Option<String> = None;
                    for u in candidate_urls {
                        if let Ok(local_path) = scraper::download_cover(&u, dir_c.clone()).await {
                            downloaded = Some(local_path);
                            break;
                        }
                    }

                    if let Some(local_path) = downloaded {
                        if db_c.update_cover_path(&game_id, &local_path, None).is_ok() {
                            let _ = app_c.emit(
                                "cover-updated",
                                CoverUpdatedPayload {
                                    game_id,
                                    cover_path: local_path,
                                    current: idx + 1,
                                    total,
                                },
                            );
                        }
                    }
                }));
            }
            for h in handles {
                let _ = h.await;
            }
        });
    }

    Ok(BatchImportSummary { imported, skipped })
}

#[tauri::command]
async fn enrich_games_metadata(
    app: AppHandle,
    state: State<'_, AppState>,
    game_ids: Vec<String>,
    preferred_source: String,
) -> Result<EnrichMetadataSummary, String> {
    let total = game_ids.len();
    let mut matched = 0usize;
    let mut failed = 0usize;
    let covers_dir = state.db.covers_dir();

    let sources: [&str; 2] = if preferred_source == "bangumi" {
        ["bangumi", "vndb"]
    } else {
        ["vndb", "bangumi"]
    };

    for (idx, game_id) in game_ids.into_iter().enumerate() {
        let game = match state.db.get_game(&game_id) {
            Ok(Some(g)) => g,
            _ => {
                failed += 1;
                continue;
            }
        };

        let query = scanner::clean_folder_title(&game.title);
        let mut best: Option<ScraperResult> = None;

        let lang = state
            .db
            .get_settings()
            .map(|s| s.title_language)
            .unwrap_or_else(|_| "zh".to_string());

        if !query.is_empty() {
            for src in sources {
                let res = match src {
                    "bangumi" => scraper::search_bangumi(&query, &lang).await,
                    _ => scraper::search_vndb(&query, &lang).await,
                };
                if let Ok(list) = res {
                    if let Some(first) = list.into_iter().next() {
                        best = Some(first);
                        break;
                    }
                }
            }
        }

        let mut next_cover = game.cover_path.clone();
        let mut changed = false;

        if let Some(item) = best {
            if !item.cover_url.is_empty() {
                if let Ok(local) = scraper::download_cover(&item.cover_url, covers_dir.clone()).await
                {
                    next_cover = local;
                }
            }
            // Steam 游戏若刮削结果无封面，尝试拉取 Steam 官方竖版高清封面兜底
            if next_cover.is_empty() && !game.steam_app_id.trim().is_empty() {
                let steam_cover_url = format!(
                    "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{}/library_600x900_2x.jpg",
                    game.steam_app_id.trim()
                );
                if let Ok(local) =
                    scraper::download_cover(&steam_cover_url, covers_dir.clone()).await
                {
                    next_cover = local;
                }
            }

            let next_title = if !item.title.trim().is_empty() {
                item.title.trim().to_string()
            } else {
                game.title.clone()
            };

            let input = GameInput {
                id: Some(game.id.clone()),
                title: next_title,
                original_title: if !item.original_title.trim().is_empty() {
                    item.original_title.trim().to_string()
                } else {
                    game.original_title.clone()
                },
                developer: if !item.developer.trim().is_empty() {
                    item.developer.trim().to_string()
                } else {
                    game.developer.clone()
                },
                release_date: if !item.release_date.trim().is_empty() {
                    item.release_date.trim().to_string()
                } else {
                    game.release_date.clone()
                },
                description: if !item.description.trim().is_empty() {
                    item.description.trim().to_string()
                } else {
                    game.description.clone()
                },
                cover_path: next_cover,
                background_path: game.background_path.clone(),
                exe_path: game.exe_path.clone(),
                save_dir: game.save_dir.clone(),
                status: game.status.clone(),
                rating: game.rating,
                tags: if !item.tags.is_empty() {
                    item.tags
                } else {
                    game.tags.clone()
                },
                use_locale_emulator: game.use_locale_emulator,
                le_profile: game.le_profile.clone(),
                use_magpie: game.use_magpie,
                launch_type: game.launch_type.clone(),
                steam_app_id: game.steam_app_id.clone(),
                vndb_id: if item.source == "vndb" && !item.source_id.is_empty() {
                    item.source_id.clone()
                } else {
                    game.vndb_id.clone()
                },
                bangumi_id: if item.source == "bangumi" && !item.source_id.is_empty() {
                    item.source_id.clone()
                } else {
                    game.bangumi_id.clone()
                },
                nsfw: item.nsfw || game.nsfw,
                notes: game.notes.clone(),
            };

            if let Ok(updated) = state.db.save_game(input) {
                changed = true;
                matched += 1;
                let _ = app.emit(
                    "game-metadata-updated",
                    MetadataUpdatedPayload {
                        game: updated,
                        current: idx + 1,
                        total,
                    },
                );
            }
        } else if next_cover.is_empty() && !game.steam_app_id.trim().is_empty() {
            // 未命中 VNDB/Bangumi 但属于 Steam 游戏，仍自动拉取 Steam 官方竖版封面
            let steam_cover_url = format!(
                "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{}/library_600x900_2x.jpg",
                game.steam_app_id.trim()
            );
            if let Ok(local) = scraper::download_cover(&steam_cover_url, covers_dir.clone()).await {
                if state.db.update_cover_path(&game.id, &local, None).is_ok() {
                    if let Ok(Some(updated)) = state.db.get_game(&game.id) {
                        changed = true;
                        matched += 1;
                        let _ = app.emit(
                            "game-metadata-updated",
                            MetadataUpdatedPayload {
                                game: updated,
                                current: idx + 1,
                                total,
                            },
                        );
                    }
                }
            }
        }

        if !changed {
            failed += 1;
        }

        tokio::time::sleep(Duration::from_millis(350)).await;
    }

    Ok(EnrichMetadataSummary {
        total,
        matched,
        failed,
    })
}

fn normalize_title_key(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| {
            !c.is_whitespace()
                && !matches!(
                    c,
                    '-' | '_'
                        | '·'
                        | '・'
                        | '＊'
                        | '*'
                        | ':'
                        | '：'
                        | '!'
                        | '！'
                        | '?'
                        | '？'
                        | '~'
                        | '～'
                        | '「'
                        | '」'
                        | '『'
                        | '』'
                        | '('
                        | ')'
                        | '（'
                        | '）'
                        | '['
                        | ']'
                        | '【'
                        | '】'
                        | ','
                        | '.'
                        | '，'
                        | '。'
                )
        })
        .collect()
}

/// 按所选标题语言偏好（zh / ja）一键批量同步已绑定 VNDB / Bangumi ID 的存量游戏标题
#[tauri::command]
async fn sync_game_titles(
    app: AppHandle,
    state: State<'_, AppState>,
    title_language: Option<String>,
) -> Result<TitleSyncSummary, String> {
    let lang = title_language
        .or_else(|| state.db.get_settings().ok().map(|s| s.title_language))
        .unwrap_or_else(|| "zh".to_string());

    let games = state.db.list_games().map_err(|e| e.to_string())?;
    let candidates: Vec<Game> = games
        .into_iter()
        .filter(|g| !g.vndb_id.trim().is_empty() || !g.bangumi_id.trim().is_empty())
        .collect();

    let total = candidates.len();
    let mut updated_count = 0usize;
    let mut skipped = 0usize;
    let mut failed = 0usize;

    for (idx, game) in candidates.into_iter().enumerate() {
        let mut zh = String::new();
        let mut ja = String::new();
        let mut fallback = String::new();

        if !game.vndb_id.trim().is_empty() {
            if let Ok(Some((v_zh, v_ja, v_fb))) =
                scraper::fetch_vndb_titles_by_id(game.vndb_id.trim()).await
            {
                zh = v_zh;
                ja = v_ja;
                fallback = v_fb;
            }
        }

        if !game.bangumi_id.trim().is_empty() && (zh.is_empty() || ja.is_empty()) {
            if let Ok(Some((b_zh, b_ja))) =
                scraper::fetch_bangumi_titles_by_id(game.bangumi_id.trim()).await
            {
                if zh.is_empty() {
                    zh = b_zh;
                }
                if ja.is_empty() {
                    ja = b_ja;
                }
            }
        }

        // 若选择中文优先且 VNDB 未收录中文名，尝试去 Bangumi 补中文名，但严格要求日文原名归一化完全一致以防张冠李戴
        if lang == "zh" && zh.is_empty() && game.bangumi_id.trim().is_empty() {
            let query = if !ja.is_empty() {
                ja.clone()
            } else if !game.original_title.trim().is_empty() {
                game.original_title.trim().to_string()
            } else {
                game.title.trim().to_string()
            };
            let target_key = normalize_title_key(&query);
            if !query.is_empty() && !target_key.is_empty() {
                if let Ok(list) = scraper::search_bangumi(&query, "zh").await {
                    if let Some(hit) = list.into_iter().find(|r| {
                        !r.title_zh.is_empty() && normalize_title_key(&r.title_ja) == target_key
                    }) {
                        zh = hit.title_zh;
                        if ja.is_empty() && !hit.title_ja.is_empty() {
                            ja = hit.title_ja;
                        }
                    }
                }
            }
        }

        if zh.is_empty() && ja.is_empty() && fallback.is_empty() {
            failed += 1;
            tokio::time::sleep(Duration::from_millis(250)).await;
            continue;
        }

        let (next_title, next_original) =
            scraper::resolve_display_titles(&zh, &ja, &fallback, &lang);
        if next_title.is_empty()
            || (next_title == game.title && next_original == game.original_title)
        {
            skipped += 1;
        } else {
            match state
                .db
                .update_game_titles(&game.id, &next_title, &next_original)
            {
                Ok(Some(game)) => {
                    updated_count += 1;
                    let _ = app.emit(
                        "game-metadata-updated",
                        MetadataUpdatedPayload {
                            game,
                            current: idx + 1,
                            total,
                        },
                    );
                }
                Ok(None) => skipped += 1,
                Err(_) => failed += 1,
            }
        }

        tokio::time::sleep(Duration::from_millis(300)).await;
    }

    Ok(TitleSyncSummary {
        total,
        updated: updated_count,
        skipped,
        failed,
    })
}

#[tauri::command]
fn list_journal_entries(
    state: State<'_, AppState>,
    game_id: Option<String>,
) -> Result<Vec<JournalEntry>, String> {
    state
        .db
        .list_journal_entries(game_id.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn save_journal_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    input: JournalEntryInput,
) -> Result<JournalEntry, String> {
    let saved = state
        .db
        .save_journal_entry(input)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("journal-updated", ());
    Ok(saved)
}

#[tauri::command]
fn delete_journal_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    state
        .db
        .delete_journal_entry(&id)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("journal-updated", ());
    Ok(())
}

#[tauri::command]
fn list_pending_screenshots(
    state: State<'_, AppState>,
    game_id: Option<String>,
) -> Result<Vec<PendingScreenshot>, String> {
    state.db.list_pending_screenshots(game_id.as_deref())
}

#[tauri::command]
fn delete_pending_screenshots(
    app: AppHandle,
    state: State<'_, AppState>,
    ids: Vec<String>,
    delete_files: Option<bool>,
) -> Result<usize, String> {
    let deleted = state
        .db
        .delete_pending_screenshots(&ids, delete_files.unwrap_or(true))?;
    let _ = app.emit("pending-screenshots-updated", ());
    Ok(deleted)
}

#[tauri::command]
fn import_journal_image_file(
    state: State<'_, AppState>,
    source_path: String,
) -> Result<String, String> {
    let src = Path::new(&source_path);
    if !src.is_file() {
        return Err("所选截图文件不存在".to_string());
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .filter(|e| matches!(e.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp"))
        .unwrap_or_else(|| "png".to_string());
    let journal_dir = state.db.journal_dir();
    std::fs::create_dir_all(&journal_dir).map_err(|e| format!("创建履历图片目录失败: {}", e))?;
    let dst = journal_dir.join(format!("{}.{}", uuid::Uuid::new_v4(), ext));
    std::fs::copy(src, &dst).map_err(|e| format!("复制履历截图失败: {}", e))?;
    Ok(dst.to_string_lossy().to_string())
}

#[tauri::command]
fn save_journal_image_bytes(
    state: State<'_, AppState>,
    bytes: Vec<u8>,
    ext: String,
) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("图片数据为空".to_string());
    }
    if bytes.len() > 25 * 1024 * 1024 {
        return Err("单张截图大小不能超过 25 MB".to_string());
    }
    let lower_ext = ext.trim().trim_start_matches('.').to_lowercase();
    let safe_ext = if matches!(
        lower_ext.as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp"
    ) {
        lower_ext
    } else {
        "png".to_string()
    };
    let journal_dir = state.db.journal_dir();
    std::fs::create_dir_all(&journal_dir).map_err(|e| format!("创建履历图片目录失败: {}", e))?;
    let dst = journal_dir.join(format!("{}.{}", uuid::Uuid::new_v4(), safe_ext));
    std::fs::write(&dst, &bytes).map_err(|e| format!("写入履历截图失败: {}", e))?;
    Ok(dst.to_string_lossy().to_string())
}

#[tauri::command]
fn cleanup_unused_journal_images(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<(), String> {
    for path in paths {
        let _ = state.db.cleanup_unused_journal_image(&path);
    }
    Ok(())
}

#[tauri::command]
fn save_journal_thumbnail(
    state: State<'_, AppState>,
    original_path: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    if bytes.is_empty() || bytes.len() > 2 * 1024 * 1024 {
        return Err("缩略图数据无效".to_string());
    }
    let Some(thumb_path) = state.db.journal_thumb_file_for(&original_path) else {
        return Err("仅支持为本地履历截图生成缩略图缓存".to_string());
    };
    if let Some(parent) = thumb_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建缩略图目录失败: {}", e))?;
    }
    std::fs::write(&thumb_path, &bytes).map_err(|e| format!("写入缩略图失败: {}", e))?;
    Ok(thumb_path.to_string_lossy().to_string())
}

#[tauri::command]
async fn export_backup_bundle(
    state: State<'_, AppState>,
    dest_path: String,
    include_covers: Option<bool>,
    include_saves: Option<bool>,
    include_journal_images: Option<bool>,
) -> Result<backup::ExportBackupSummary, String> {
    let db = state.db.clone();
    let dest = PathBuf::from(dest_path);
    let covers = include_covers.unwrap_or(false);
    let saves = include_saves.unwrap_or(true);
    let journal_images = include_journal_images.unwrap_or(true);
    tokio::task::spawn_blocking(move || {
        backup::export_backup(&db, &dest, covers, saves, journal_images)
    })
    .await
    .map_err(|e| format!("导出任务异常: {}", e))?
}

#[tauri::command]
async fn inspect_backup_bundle(
    state: State<'_, AppState>,
    zip_path: String,
) -> Result<backup::BackupManifest, String> {
    let path = PathBuf::from(zip_path);
    let data_dir = state.db.current_data_dir();
    tokio::task::spawn_blocking(move || backup::inspect_backup(&path, &data_dir))
        .await
        .map_err(|e| format!("解析备份任务异常: {}", e))?
}

#[tauri::command]
async fn import_backup_bundle(
    state: State<'_, AppState>,
    zip_path: String,
    restore_db: bool,
    restore_saves: bool,
) -> Result<backup::ImportBackupSummary, String> {
    if restore_db {
        let has_running = !state
            .running
            .lock()
            .map_err(|_| "无法检查游戏运行状态")?
            .is_empty();
        if has_running {
            return Err("请先结束正在运行的游戏，再恢复数据库备份".to_string());
        }
    }
    let db = state.db.clone();
    let path = PathBuf::from(zip_path);
    let summary = tokio::task::spawn_blocking(move || {
        backup::import_backup(&db, &path, restore_db, restore_saves)
    })
    .await
    .map_err(|e| format!("导入任务异常: {}", e))??;
    if summary.db_restored {
        let settings = state.db.get_settings().map_err(|e| e.to_string())?;
        reload_hotkeys(&state.hotkeys, &settings);
    }
    Ok(summary)
}

#[tauri::command]
fn get_app_version() -> (String, String) {
    (
        updater::current_version(),
        updater::detect_install_mode().to_string(),
    )
}

#[tauri::command]
async fn check_for_updates() -> Result<updater::UpdateInfo, String> {
    updater::check_for_updates().await
}

#[tauri::command]
async fn download_and_install_update(
    app: AppHandle,
    download_url: String,
    asset_name: String,
    install_mode: String,
) -> Result<(), String> {
    let state = app.state::<AppState>();
    {
        let mut updating = state.updating.lock().map_err(|_| "无法检查更新状态")?;
        if !state
            .running
            .lock()
            .map_err(|_| "无法检查游戏运行状态")?
            .is_empty()
        {
            return Err("请先结束正在运行的游戏，再更新 GalManager".into());
        }
        if *updating {
            return Err("更新已在进行中".into());
        }
        *updating = true;
    }
    // 旧版前端仍传入这两个参数。安装分支完全使用后端检测结果。
    let _ = (asset_name, install_mode);
    let result = updater::download_and_install_update(app.clone(), download_url).await;
    if result.is_err() {
        *state.updating.lock().map_err(|_| "无法重置更新状态")? = false;
    }
    result
}

fn ensure_quick_note_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    if let Some(win) = app.get_webview_window("quick-note") {
        return Some(win);
    }
    let win = WebviewWindowBuilder::new(
        app,
        "quick-note",
        WebviewUrl::App("index.html".into()),
    )
    .title("GalManager 悬浮速记")
    .decorations(false)
    .transparent(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .visible(false)
    .shadow(true)
    .inner_size(560.0, 560.0)
    .build()
    .ok()?;

    let w_clone = win.clone();
    let app_for_close = app.clone();
    win.on_window_event(move |ev| {
        if let WindowEvent::CloseRequested { api, .. } = ev {
            api.prevent_close();
            if let Some(st) = app_for_close.try_state::<AppState>() {
                st.quick_note_visible.store(false, Ordering::SeqCst);
            }
            let _ = w_clone.hide();
        }
    });

    Some(win)
}

fn show_capture_toast(app: &AppHandle, title: String, subtitle: String) {
    let light = app
        .try_state::<AppState>()
        .and_then(|st| st.db.get_settings().ok())
        .map(|s| s.theme == "sakura")
        .unwrap_or(false);
    capture::show_native_toast(title, subtitle, light);
}

fn pick_active_running_game(running: &RunningMap) -> Option<(String, String)> {
    let map = running.lock().ok()?;
    launcher::most_recent_running_game(&map)
        .map(|g| (g.info.game_id.clone(), g.info.title.clone()))
}

#[derive(Debug, PartialEq, Eq)]
enum QuickNoteHotkeyAction {
    Hide,
    Resume,
    Capture,
}

fn quick_note_hotkey_action(
    visible: &AtomicBool,
    pending: &Mutex<Option<QuickNotePayload>>,
) -> Option<QuickNoteHotkeyAction> {
    if visible.swap(false, Ordering::SeqCst) {
        return Some(QuickNoteHotkeyAction::Hide);
    }
    let pending = pending.lock().ok()?;
    if pending.is_some() {
        Some(QuickNoteHotkeyAction::Resume)
    } else {
        Some(QuickNoteHotkeyAction::Capture)
    }
}

#[cfg(test)]
mod quick_note_tests {
    use super::*;

    #[test]
    fn quick_note_hotkey_resumes_draft_until_explicit_close() {
        let visible = AtomicBool::new(false);
        let pending = Mutex::new(None);
        assert_eq!(
            quick_note_hotkey_action(&visible, &pending),
            Some(QuickNoteHotkeyAction::Capture)
        );
        *pending.lock().unwrap() = Some(QuickNotePayload {
            image_path: "draft.jpg".into(),
            game_id: "game".into(),
            width: 640,
            height: 480,
            used_magpie: false,
            theme: String::new(),
        });
        visible.store(true, Ordering::SeqCst);

        assert_eq!(
            quick_note_hotkey_action(&visible, &pending),
            Some(QuickNoteHotkeyAction::Hide)
        );
        assert!(!visible.load(Ordering::SeqCst));
        assert_eq!(
            quick_note_hotkey_action(&visible, &pending),
            Some(QuickNoteHotkeyAction::Resume)
        );
        visible.store(true, Ordering::SeqCst);
        assert_eq!(
            pending.lock().unwrap().as_ref().unwrap().image_path,
            "draft.jpg"
        );

        // hide_quick_note_window 在用户保存或取消后显式清空草稿。
        visible.store(false, Ordering::SeqCst);
        *pending.lock().unwrap() = None;
        assert_eq!(
            quick_note_hotkey_action(&visible, &pending),
            Some(QuickNoteHotkeyAction::Capture)
        );
    }
}

struct CaptureBusyReset(Arc<AtomicBool>);

impl Drop for CaptureBusyReset {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn handle_hotkey_trigger(app: AppHandle, action: hotkeys::HotkeyAction) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    if state
        .capture_busy
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }

    let db = state.db.clone();
    let running = state.running.clone();
    let busy_guard = CaptureBusyReset(state.capture_busy.clone());
    let pending_qn = state.pending_quick_note.clone();
    let qn_visible = state.quick_note_visible.clone();

    std::thread::spawn(move || {
        let _guard = busy_guard;

        let settings = match db.get_settings() {
            Ok(s) => s,
            Err(_) => return,
        };
        if !settings.hotkey_enabled {
            return;
        }

        let cap_ext = if settings.capture_format == "png" {
            "png"
        } else {
            "jpg"
        };

        match action {
            hotkeys::HotkeyAction::SilentScreenshot => {
                let (hwnd, foreground_pid, is_magpie) = capture::foreground_window_owner();
                let (game_id, game_title) =
                    match launcher::screenshot_owner(&running, foreground_pid, is_magpie) {
                        launcher::ScreenshotOwner::NoRunningGame => return,
                        launcher::ScreenshotOwner::UnrelatedForeground => {
                            show_capture_toast(
                                &app,
                                "当前前台不是运行中的游戏".to_string(),
                                "请切回游戏窗口后再按截图热键".to_string(),
                            );
                            return;
                        }
                        launcher::ScreenshotOwner::Game { id, title } => (id, title),
                    };
                let Some(foreground_pid) = foreground_pid else {
                    return;
                };
                let dest = db
                    .journal_dir()
                    .join(format!("shot_{}.{}", uuid::Uuid::new_v4(), cap_ext));
                match capture::capture_window_to_file(
                    &dest,
                    hwnd,
                    foreground_pid,
                    is_magpie,
                    &settings.capture_mode,
                    &settings.capture_format,
                ) {
                    Ok(cap) => {
                        let magpie = if cap.used_magpie { " · Magpie" } else { "" };
                        if settings.silent_screenshot_mode != "instant" {
                            match db.add_pending_screenshot(
                                &game_id,
                                &dest.to_string_lossy(),
                                cap.width as i32,
                                cap.height as i32,
                                cap.used_magpie,
                            ) {
                                Ok(_) => {
                                    let _ = app.emit("pending-screenshots-updated", ());
                                    let count = db.count_pending_screenshots_for_game(&game_id);
                                    show_capture_toast(
                                        &app,
                                        format!("已暂存《{}》截图", game_title),
                                        format!(
                                            "{}x{}{magpie} · 待整理 {count} 张",
                                            cap.width, cap.height
                                        ),
                                    );
                                }
                                Err(err) => {
                                    let _ = std::fs::remove_file(&dest);
                                    show_capture_toast(&app, "暂存截图失败".to_string(), err);
                                }
                            }
                            return;
                        }

                        let input = JournalEntryInput {
                            id: None,
                            game_id,
                            entry_type: "note".to_string(),
                            route: String::new(),
                            title: String::new(),
                            content: String::new(),
                            tags: Vec::new(),
                            spoiler: false,
                            session_duration_seconds: 0,
                            created_at: None,
                            images: vec![JournalImageInput {
                                id: None,
                                image_path: dest.to_string_lossy().to_string(),
                                caption: String::new(),
                                spoiler: false,
                            }],
                        };
                        if db.save_journal_entry(input).is_ok() {
                            let _ = app.emit("journal-updated", ());
                            show_capture_toast(
                                &app,
                                format!("已截图保存到《{}》", game_title),
                                format!("{}×{}{magpie}", cap.width, cap.height),
                            );
                        } else {
                            let _ = std::fs::remove_file(&dest);
                        }
                    }
                    Err(err) => {
                        show_capture_toast(&app, "截图失败".to_string(), err);
                    }
                }
            }
            hotkeys::HotkeyAction::QuickNote => {
                match quick_note_hotkey_action(&qn_visible, &pending_qn) {
                    Some(QuickNoteHotkeyAction::Hide) => {
                        if let Some(w) = app.get_webview_window("quick-note") {
                            #[cfg(target_os = "windows")]
                            if let Ok(hwnd) = w.hwnd() {
                                capture::hide_window_native(hwnd.0 as isize);
                            }
                            let _ = w.hide();
                        }
                        return;
                    }
                    Some(QuickNoteHotkeyAction::Resume) => {
                        if let Some(win) = ensure_quick_note_window(&app) {
                            qn_visible.store(true, Ordering::SeqCst);
                            let _ = win.show();
                            let _ = win.set_focus();
                            let _ = win.emit("quick-note-resume", ());
                        }
                        return;
                    }
                    Some(QuickNoteHotkeyAction::Capture) => {}
                    None => return,
                }

                // 先静默截屏，再弹出悬浮速记窗（确保速记窗不会被拍进截图）
                let dest = db
                    .journal_dir()
                    .join(format!("shot_{}.{}", uuid::Uuid::new_v4(), cap_ext));
                let cap_res = capture::capture_screen_to_file(
                    &dest,
                    &settings.capture_mode,
                    &settings.capture_format,
                );
                let (image_path, width, height, used_magpie) = match cap_res {
                    Ok(c) => (
                        dest.to_string_lossy().to_string(),
                        c.width,
                        c.height,
                        c.used_magpie,
                    ),
                    Err(_) => (String::new(), 0, 0, false),
                };

                // 优先选中正在运行的游戏，否则默认最近游玩的一款
                let default_game_id = if let Some((gid, _)) = pick_active_running_game(&running) {
                    gid
                } else {
                    db.list_games()
                        .ok()
                        .and_then(|mut gs| {
                            gs.sort_by(|a, b| b.last_played_at.cmp(&a.last_played_at));
                            gs.first().map(|g| g.id.clone())
                        })
                        .unwrap_or_default()
                };

                let payload = QuickNotePayload {
                    image_path,
                    game_id: default_game_id,
                    width,
                    height,
                    used_magpie,
                    theme: settings.theme.clone(),
                };
                *pending_qn.lock().unwrap() = Some(payload.clone());

                // 当前已在独立后台线程，直接创建并显示窗口（严禁套 run_on_main_thread 防止 WebView2 死锁）
                if let Some(win) = ensure_quick_note_window(&app) {
                    qn_visible.store(true, Ordering::SeqCst);
                    let _ = win.center();
                    let _ = win.show();
                    let _ = win.set_focus();
                    let _ = win.emit("quick-note-open", &payload);
                }
            }
        }
    });
}

#[tauri::command]
fn get_route_colors(state: State<'_, AppState>) -> Result<HashMap<String, String>, String> {
    state.db.get_route_colors().map_err(|e| e.to_string())
}

#[tauri::command]
fn set_route_color(
    app: AppHandle,
    state: State<'_, AppState>,
    game_id: String,
    route: String,
    color: String,
) -> Result<HashMap<String, String>, String> {
    let map = state
        .db
        .set_route_color(&game_id, &route, &color)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("route-colors-updated", &map);
    Ok(map)
}

#[tauri::command]
fn set_window_theme(app: AppHandle, theme: String) {
    if let Some(main_win) = app.get_webview_window("main") {
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = main_win.hwnd() {
            capture::apply_window_titlebar_theme(hwnd.0 as isize, &theme);
        }
    }
    let _ = app.emit("theme-updated", &theme);
}

#[tauri::command]
fn get_hotkey_warnings(state: State<'_, AppState>) -> Vec<String> {
    state.hotkeys.warnings()
}

#[tauri::command]
fn get_pending_quick_note(state: State<'_, AppState>) -> Option<QuickNotePayload> {
    state.pending_quick_note.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
fn get_pending_capture_toast(state: State<'_, AppState>) -> Option<CaptureToastPayload> {
    state.pending_toast.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
async fn capture_quick_note_extra_shot(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<PendingScreenshot, String> {
    if state
        .capture_busy
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("截图正在进行，请稍后重试".to_string());
    }
    let busy_guard = CaptureBusyReset(state.capture_busy.clone());
    let db = state.db.clone();

    tokio::task::spawn_blocking(move || {
        let _guard = busy_guard;
        let settings = db.get_settings().map_err(|e| e.to_string())?;
        let win = app
            .get_webview_window("quick-note")
            .ok_or_else(|| "速记窗口不存在".to_string())?;
        let id = uuid::Uuid::new_v4().to_string();
        let dest = db
            .journal_dir()
            .join(format!("shot_{id}.{}", settings.capture_format));

        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = win.hwnd() {
            capture::hide_window_native(hwnd.0 as isize);
        }
        let capture_result = win
            .hide()
            .map_err(|e| format!("隐藏速记窗口失败: {e}"))
            .and_then(|()| {
                std::thread::sleep(Duration::from_millis(180));
                capture::capture_screen_to_file(
                    &dest,
                    &settings.capture_mode,
                    &settings.capture_format,
                )
            });
        let _ = win.show();
        let _ = win.set_focus();

        let cap = capture_result.inspect_err(|_| {
            let _ = std::fs::remove_file(&dest);
        })?;
        Ok(PendingScreenshot {
            id,
            game_id: String::new(),
            image_path: dest.to_string_lossy().to_string(),
            width: cap.width as i32,
            height: cap.height as i32,
            used_magpie: cap.used_magpie,
            created_at: chrono::Utc::now().to_rfc3339(),
        })
    })
    .await
    .map_err(|e| format!("速记截图任务失败: {e}"))?
}

#[tauri::command]
fn stash_quick_note_window(app: AppHandle, state: State<'_, AppState>) {
    state.quick_note_visible.store(false, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window("quick-note") {
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = win.hwnd() {
            capture::hide_window_native(hwnd.0 as isize);
        }
        let _ = win.hide();
    }
}

#[tauri::command]
fn hide_quick_note_window(
    app: AppHandle,
    state: State<'_, AppState>,
    cleanup_image_path: Option<String>,
    cleanup_image_paths: Option<Vec<String>>,
) {
    state.quick_note_visible.store(false, Ordering::SeqCst);
    if let Ok(mut guard) = state.pending_quick_note.lock() {
        *guard = None;
    }
    let paths: HashSet<_> = cleanup_image_paths
        .unwrap_or_default()
        .into_iter()
        .chain(cleanup_image_path)
        .collect();
    for path in paths {
        if !path.trim().is_empty() {
            let _ = state.db.cleanup_unused_journal_image(&path);
        }
    }
    if let Some(win) = app.get_webview_window("quick-note") {
        let _ = win.hide();
    }
}

#[tauri::command]
async fn test_capture_toast(app: AppHandle) {
    show_capture_toast(
        &app,
        "已截图保存到《示例作品》".to_string(),
        "无焦点轻提示 · 不会打断游戏与 Magpie".to_string(),
    );
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            restore_main_window(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = resolve_portable_data_dir();
            let window_state_path = data_dir.join("window-state.json");
            let db = Arc::new(Database::new(data_dir).expect("Failed to initialize SQLite DB"));
            let running = Arc::new(Mutex::new(HashMap::new()));
            let cover_syncing = Arc::new(AtomicBool::new(false));
            let initial_settings = db.get_settings().ok();
            let hk_config = hotkeys::HotkeyConfig {
                enabled: initial_settings
                    .as_ref()
                    .map(|s| s.hotkey_enabled)
                    .unwrap_or(true),
                screenshot_hotkey: initial_settings
                    .as_ref()
                    .map(|s| s.screenshot_hotkey.clone())
                    .unwrap_or_else(|| "Ctrl+Alt+S".to_string()),
                quick_note_hotkey: initial_settings
                    .as_ref()
                    .map(|s| s.quick_note_hotkey.clone())
                    .unwrap_or_else(|| "Ctrl+Alt+D".to_string()),
            };
            let app_handle_for_hk = app.handle().clone();
            let hotkey_manager = Arc::new(hotkeys::HotkeyManager::start(hk_config, move |action| {
                handle_hotkey_trigger(app_handle_for_hk.clone(), action);
            }));
            app.manage(AppState {
                db,
                running,
                updating: Mutex::new(false),
                cover_syncing,
                hotkeys: hotkey_manager,
                capture_busy: Arc::new(AtomicBool::new(false)),
                toast_seq: Arc::new(AtomicU64::new(0)),
                quick_note_visible: Arc::new(AtomicBool::new(false)),
                pending_quick_note: Arc::new(Mutex::new(None)),
                pending_toast: Arc::new(Mutex::new(None)),
            });
            if let Some(main_win) = app.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                if let Ok(hwnd) = main_win.hwnd() {
                    let boot_theme = initial_settings
                        .as_ref()
                        .map(|s| s.theme.as_str())
                        .unwrap_or("slate");
                    if boot_theme != "system" {
                        capture::apply_window_titlebar_theme(hwnd.0 as isize, boot_theme);
                    }
                }
                setup_window_state_persistence(main_win, window_state_path);
            }
            setup_system_tray(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_games,
            save_game,
            delete_game,
            list_collections,
            create_collection,
            rename_collection,
            delete_collection,
            set_games_in_collection,
            reorder_collection_games,
            update_game_quick,
            batch_update_games,
            set_local_cover,
            refetch_game_cover,
            list_play_sessions,
            list_all_play_sessions,
            add_manual_play_session,
            delete_play_session,
            list_daily_play_stats,
            get_settings,
            save_settings,
            hide_to_tray,
            exit_app,
            sync_missing_covers,
            get_running_games,
            launch_game,
            stop_game,
            scrape_metadata,
            download_cover_image,
            open_folder,
            reveal_in_explorer,
            save_file_copy,
            change_data_dir,
            scan_local_folder,
            scan_steam_games,
            batch_import_games,
            enrich_games_metadata,
            sync_game_titles,
            get_app_version,
            check_for_updates,
            download_and_install_update,
            export_backup_bundle,
            inspect_backup_bundle,
            import_backup_bundle,
            list_journal_entries,
            save_journal_entry,
            delete_journal_entry,
            list_pending_screenshots,
            delete_pending_screenshots,
            import_journal_image_file,
            save_journal_image_bytes,
            cleanup_unused_journal_images,
            save_journal_thumbnail,
            set_window_theme,
            get_hotkey_warnings,
            get_route_colors,
            set_route_color,
            get_pending_quick_note,
            get_pending_capture_toast,
            stash_quick_note_window,
            hide_quick_note_window,
            capture_quick_note_extra_shot,
            test_capture_toast,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
