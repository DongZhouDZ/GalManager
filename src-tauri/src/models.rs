use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub id: String,
    pub title: String,
    pub original_title: String,
    pub developer: String,
    pub release_date: String,
    pub description: String,
    pub cover_path: String,
    pub background_path: String,
    pub exe_path: String,
    pub save_dir: String,
    pub status: String, // unplayed | playing | completed | shelved
    pub rating: i32,    // 0 - 10
    pub tags: Vec<String>,
    pub play_time_seconds: i64,
    pub last_played_at: Option<String>,
    pub use_locale_emulator: bool,
    pub le_profile: String,
    pub use_magpie: bool,
    pub launch_type: String, // local | steam
    pub steam_app_id: String,
    pub vndb_id: String,
    pub bangumi_id: String,
    pub nsfw: bool,
    pub notes: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameInput {
    pub id: Option<String>,
    pub title: String,
    pub original_title: String,
    pub developer: String,
    pub release_date: String,
    pub description: String,
    pub cover_path: String,
    pub background_path: String,
    pub exe_path: String,
    pub save_dir: String,
    pub status: String,
    pub rating: i32,
    pub tags: Vec<String>,
    pub use_locale_emulator: bool,
    pub le_profile: String,
    pub use_magpie: bool,
    pub launch_type: String,
    pub steam_app_id: String,
    pub vndb_id: String,
    pub bangumi_id: String,
    pub nsfw: bool,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaySession {
    pub id: i64,
    pub game_id: String,
    pub started_at: String,
    pub ended_at: String,
    pub duration_seconds: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyPlayStat {
    pub date: String,
    pub duration_seconds: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub game_ids: Vec<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub le_path: String,
    pub magpie_path: String,
    pub default_magpie: bool,
    pub nsfw_blur: bool,
    pub auto_fetch_covers: bool,
    pub preferred_source: String, // vndb | bangumi
    pub title_language: String,   // zh | ja
    pub theme: String,            // system | slate | sakura | forest | midnight
    pub startup_page: String,     // home | all
    pub close_action: String,     // ask | tray | exit
    pub data_dir: String,
    #[serde(default = "default_hotkey_enabled")]
    pub hotkey_enabled: bool,
    #[serde(default = "default_screenshot_hotkey")]
    pub screenshot_hotkey: String,
    #[serde(default = "default_quick_note_hotkey")]
    pub quick_note_hotkey: String,
    #[serde(default = "default_capture_mode")]
    pub capture_mode: String, // auto | window | screen
    #[serde(default = "default_capture_format")]
    pub capture_format: String, // jpg | png
    #[serde(default = "default_silent_screenshot_mode")]
    pub silent_screenshot_mode: String, // inbox | instant
    #[serde(default = "default_post_session_journal_prompt")]
    pub post_session_journal_prompt: bool,
}

fn default_hotkey_enabled() -> bool {
    true
}

fn default_capture_format() -> String {
    "jpg".to_string()
}

pub(crate) fn default_silent_screenshot_mode() -> String {
    "inbox".to_string()
}

fn default_post_session_journal_prompt() -> bool {
    true
}

fn default_screenshot_hotkey() -> String {
    "Ctrl+Alt+S".to_string()
}

fn default_quick_note_hotkey() -> String {
    "Ctrl+Alt+D".to_string()
}

fn default_capture_mode() -> String {
    "auto".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingScreenshot {
    pub id: String,
    pub game_id: String,
    pub image_path: String,
    pub width: i32,
    pub height: i32,
    pub used_magpie: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverSyncSummary {
    pub missing: usize,
    pub updated: usize,
    pub failed: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverUpdatedPayload {
    pub game_id: String,
    pub cover_path: String,
    pub current: usize,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScraperResult {
    pub source: String, // "vndb" | "bangumi"
    pub source_id: String,
    pub title: String,
    pub original_title: String,
    #[serde(default)]
    pub title_zh: String,
    #[serde(default)]
    pub title_ja: String,
    pub developer: String,
    pub release_date: String,
    pub description: String,
    pub cover_url: String,
    pub rating: f64,
    pub tags: Vec<String>,
    pub nsfw: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningGameInfo {
    pub game_id: String,
    pub title: String,
    pub started_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionEndedPayload {
    pub game_id: String,
    pub duration_seconds: i64,
    pub total_play_time_seconds: i64,
    #[serde(default = "default_saved_true")]
    pub saved: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

fn default_saved_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedGameCandidate {
    pub title: String,
    pub folder_name: String,
    pub folder_path: String,
    pub exe_path: String,
    pub exe_candidates: Vec<String>,
    pub launch_type: String, // "local" | "steam"
    pub steam_app_id: String,
    pub already_imported: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchImportItem {
    pub title: String,
    #[serde(default)]
    pub original_title: String,
    #[serde(default)]
    pub developer: String,
    #[serde(default)]
    pub release_date: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub cover_url: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub vndb_id: String,
    #[serde(default)]
    pub bangumi_id: String,
    #[serde(default)]
    pub nsfw: bool,
    pub exe_path: String,
    pub launch_type: String,
    pub steam_app_id: String,
    pub status: String,
    pub use_locale_emulator: bool,
    pub use_magpie: bool,
    #[serde(default)]
    pub allow_duplicate: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchImportSummary {
    pub imported: Vec<Game>,
    pub skipped: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataUpdatedPayload {
    pub game: Game,
    pub current: usize,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnrichMetadataSummary {
    pub total: usize,
    pub matched: usize,
    pub failed: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TitleSyncSummary {
    pub total: usize,
    pub updated: usize,
    pub skipped: usize,
    pub failed: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalImage {
    pub id: String,
    pub entry_id: String,
    pub image_path: String,
    #[serde(default)]
    pub thumb_path: String,
    pub caption: String,
    pub spoiler: bool,
    pub sort_order: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalImageInput {
    pub id: Option<String>,
    pub image_path: String,
    #[serde(default)]
    pub caption: String,
    #[serde(default)]
    pub spoiler: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalEntry {
    pub id: String,
    pub game_id: String,
    pub entry_type: String,
    #[serde(default)]
    pub route: String,
    pub title: String,
    pub content: String,
    pub tags: Vec<String>,
    pub spoiler: bool,
    pub session_duration_seconds: i64,
    pub created_at: String,
    pub updated_at: String,
    pub images: Vec<JournalImage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalEntryInput {
    pub id: Option<String>,
    pub game_id: String,
    #[serde(default)]
    pub entry_type: String,
    #[serde(default)]
    pub route: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub spoiler: bool,
    #[serde(default)]
    pub session_duration_seconds: i64,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub images: Vec<JournalImageInput>,
}
