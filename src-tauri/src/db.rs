use crate::models::{
    default_silent_screenshot_mode, AppSettings, Collection, DailyPlayStat, Game, GameInput,
    JournalEntry, JournalEntryInput, JournalImage, PendingScreenshot, PlaySession,
};
use chrono::{DateTime, Duration, Local, TimeZone, Utc};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Result};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, RwLock};
use uuid::Uuid;

pub struct Database {
    data_dir: RwLock<PathBuf>,
    pub directory_operation: Mutex<()>,
}

impl Database {
    pub fn new(data_dir: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(&data_dir).ok();
        std::fs::create_dir_all(data_dir.join("covers")).ok();
        std::fs::create_dir_all(data_dir.join("journal")).ok();
        let db = Self {
            data_dir: RwLock::new(data_dir),
            directory_operation: Mutex::new(()),
        };
        db.init()?;
        Ok(db)
    }

    pub fn current_data_dir(&self) -> PathBuf {
        self.data_dir.read().unwrap().clone()
    }

    pub fn switch_data_dir(&self, prepared_dir: PathBuf) {
        *self.data_dir.write().unwrap() = prepared_dir;
    }

    pub fn validate_file(path: &Path) -> std::result::Result<(), String> {
        let conn = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| format!("无法读取数据库 {}: {}", path.display(), e))?;
        let check: String = conn
            .query_row("PRAGMA quick_check", [], |row| row.get(0))
            .map_err(|e| format!("数据库完整性校验失败: {}", e))?;
        if check != "ok" {
            return Err(format!("数据库完整性校验失败: {}", check));
        }
        conn.query_row(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='games'",
            [],
            |_| Ok(()),
        )
        .map_err(|e| format!("数据库缺少作品表 games: {}", e))
    }

    pub fn snapshot(&self, path: &Path) -> std::result::Result<(), String> {
        self.connect()
            .and_then(|conn| conn.execute("VACUUM INTO ?1", [path.to_string_lossy().as_ref()]))
            .map_err(|e| format!("创建数据库快照失败: {}", e))?;
        Self::validate_file(path)?;
        std::fs::File::options()
            .write(true)
            .open(path)
            .and_then(|file| file.sync_all())
            .map_err(|e| format!("数据库快照刷盘失败: {}", e))
    }

    pub fn connect(&self) -> Result<Connection> {
        let db_path = self.current_data_dir().join("galmanager.db");
        Connection::open(db_path)
    }

    pub fn init(&self) -> Result<()> {
        let conn = self.connect()?;
        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS games (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                original_title TEXT NOT NULL DEFAULT '',
                developer TEXT NOT NULL DEFAULT '',
                release_date TEXT NOT NULL DEFAULT '',
                description TEXT NOT NULL DEFAULT '',
                cover_path TEXT NOT NULL DEFAULT '',
                background_path TEXT NOT NULL DEFAULT '',
                exe_path TEXT NOT NULL DEFAULT '',
                save_dir TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'none',
                rating INTEGER NOT NULL DEFAULT 0,
                tags TEXT NOT NULL DEFAULT '[]',
                play_time_seconds INTEGER NOT NULL DEFAULT 0,
                last_played_at TEXT,
                use_locale_emulator INTEGER NOT NULL DEFAULT 0,
                le_profile TEXT NOT NULL DEFAULT '',
                use_magpie INTEGER NOT NULL DEFAULT 0,
                launch_type TEXT NOT NULL DEFAULT 'local',
                steam_app_id TEXT NOT NULL DEFAULT '',
                vndb_id TEXT NOT NULL DEFAULT '',
                bangumi_id TEXT NOT NULL DEFAULT '',
                nsfw INTEGER NOT NULL DEFAULT 0,
                notes TEXT NOT NULL DEFAULT '',
                reina_id INTEGER,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS play_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                game_id TEXT NOT NULL,
                started_at TEXT NOT NULL,
                ended_at TEXT NOT NULL,
                duration_seconds INTEGER NOT NULL,
                FOREIGN KEY(game_id) REFERENCES games(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS collections (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS game_collections (
                collection_id TEXT NOT NULL,
                game_id TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (collection_id, game_id),
                FOREIGN KEY(collection_id) REFERENCES collections(id) ON DELETE CASCADE,
                FOREIGN KEY(game_id) REFERENCES games(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS journal_entries (
                id TEXT PRIMARY KEY,
                game_id TEXT NOT NULL,
                entry_type TEXT NOT NULL DEFAULT 'note',
                route TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL DEFAULT '',
                content TEXT NOT NULL DEFAULT '',
                tags TEXT NOT NULL DEFAULT '[]',
                spoiler INTEGER NOT NULL DEFAULT 0,
                session_duration_seconds INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY(game_id) REFERENCES games(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS journal_images (
                id TEXT PRIMARY KEY,
                entry_id TEXT NOT NULL,
                image_path TEXT NOT NULL,
                caption TEXT NOT NULL DEFAULT '',
                spoiler INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY(entry_id) REFERENCES journal_entries(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS pending_screenshots (
                id TEXT PRIMARY KEY,
                game_id TEXT NOT NULL,
                image_path TEXT NOT NULL,
                width INTEGER NOT NULL DEFAULT 0,
                height INTEGER NOT NULL DEFAULT 0,
                used_magpie INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_journal_entries_game_id ON journal_entries(game_id);
            CREATE INDEX IF NOT EXISTS idx_journal_entries_created_at ON journal_entries(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_journal_images_entry_id ON journal_images(entry_id);
            CREATE INDEX IF NOT EXISTS idx_pending_screenshots_game_created ON pending_screenshots(game_id, created_at);
            ",
        )?;

        // 兼容旧版数据库自动增量迁移字段
        let migrations = [
            "ALTER TABLE games ADD COLUMN use_magpie INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE games ADD COLUMN launch_type TEXT NOT NULL DEFAULT 'local'",
            "ALTER TABLE games ADD COLUMN steam_app_id TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE games ADD COLUMN reina_id INTEGER",
            "ALTER TABLE game_collections ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE journal_entries ADD COLUMN route TEXT NOT NULL DEFAULT ''",
        ];
        for sql in migrations {
            let _ = conn.execute(sql, []);
        }

        Ok(())
    }

    pub fn covers_dir(&self) -> PathBuf {
        self.current_data_dir().join("covers")
    }

    pub fn journal_dir(&self) -> PathBuf {
        self.current_data_dir().join("journal")
    }

    pub fn journal_thumbs_dir(&self) -> PathBuf {
        self.journal_dir().join("thumbs")
    }

    /// 根据履历原图路径计算对应的缩略图缓存路径（位于 data/journal/thumbs/<stem>.webp）
    pub fn journal_thumb_file_for(&self, stored_or_abs: &str) -> Option<PathBuf> {
        let normalized = self.normalize_media_path(stored_or_abs).replace('\\', "/");
        if !normalized.starts_with("journal/") || normalized.contains("..") {
            return None;
        }
        let stem = Path::new(&normalized)
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())?;
        Some(self.journal_thumbs_dir().join(format!("{}.webp", stem)))
    }

    fn resolve_journal_thumb_path(&self, raw_stored: &str) -> String {
        if let Some(p) = self.journal_thumb_file_for(raw_stored) {
            if p.is_file() {
                return p.to_string_lossy().to_string();
            }
        }
        String::new()
    }

    /// 一次性读取 data/journal/thumbs/ 目录下的缩略图文件名集合，避免列表查询时逐图磁盘 stat
    fn load_journal_thumb_index(thumbs_dir: &Path) -> std::collections::HashSet<String> {
        let mut set = std::collections::HashSet::new();
        if let Ok(entries) = std::fs::read_dir(thumbs_dir) {
            for entry in entries.flatten() {
                if let Some(name) = entry.file_name().to_str() {
                    if name.ends_with(".webp") {
                        set.insert(name.to_string());
                    }
                }
            }
        }
        set
    }

    /// 基于内存目录索引快速解析缩略图绝对路径（无磁盘 I/O）
    fn resolve_journal_thumb_with_index(
        &self,
        raw_stored: &str,
        thumbs_dir: &Path,
        thumb_index: &std::collections::HashSet<String>,
    ) -> String {
        if thumb_index.is_empty() {
            return String::new();
        }
        let normalized = self.normalize_media_path(raw_stored).replace('\\', "/");
        if !normalized.starts_with("journal/") || normalized.contains("..") {
            return String::new();
        }
        let Some(stem) = Path::new(&normalized)
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
        else {
            return String::new();
        };
        let file_name = format!("{}.webp", stem);
        if thumb_index.contains(&file_name) {
            thumbs_dir.join(file_name).to_string_lossy().to_string()
        } else {
            String::new()
        }
    }

    /// 安全删除位于 data/journal/ 下的本地履历图片文件及对应缩略图缓存（忽略外部路径或仍被引用的文件）
    fn remove_journal_file_if_local(&self, conn: &Connection, stored_or_abs: &str) {
        let normalized = self
            .normalize_media_path(stored_or_abs)
            .replace('\\', "/");
        if !normalized.starts_with("journal/") || normalized.contains("..") {
            return;
        }
        let target = self.current_data_dir().join(&normalized);
        let absolute = target.to_string_lossy().replace('\\', "/");
        let referenced = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM journal_images
                            WHERE replace(image_path, char(92), '/') IN (?1, ?2))
                 OR EXISTS (SELECT 1 FROM pending_screenshots
                            WHERE replace(image_path, char(92), '/') IN (?1, ?2))",
            [&normalized, &absolute],
            |row| row.get::<_, bool>(0),
        );
        if !matches!(referenced, Ok(false)) {
            return;
        }
        if let Some(thumb) = self.journal_thumb_file_for(&normalized) {
            if thumb.is_file() {
                let _ = std::fs::remove_file(thumb);
            }
        }
        if target.is_file() {
            let _ = std::fs::remove_file(target);
        }
    }

    /// 供取消编辑时清理未入库的临时履历截图
    pub fn cleanup_unused_journal_image(&self, stored_or_abs: &str) -> Result<()> {
        let conn = self.connect()?;
        self.remove_journal_file_if_local(&conn, stored_or_abs);
        Ok(())
    }

    pub fn add_pending_screenshot(
        &self,
        game_id: &str,
        image_path: &str,
        width: i32,
        height: i32,
        used_magpie: bool,
    ) -> std::result::Result<PendingScreenshot, String> {
        let mut screenshot = PendingScreenshot {
            id: Uuid::new_v4().to_string(),
            game_id: game_id.to_string(),
            image_path: self.normalize_media_path(image_path),
            width,
            height,
            used_magpie,
            created_at: Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Nanos, true),
        };
        self.connect()
            .and_then(|conn| {
                conn.execute(
                    "INSERT INTO pending_screenshots
                     (id, game_id, image_path, width, height, used_magpie, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        screenshot.id,
                        screenshot.game_id,
                        screenshot.image_path,
                        screenshot.width,
                        screenshot.height,
                        screenshot.used_magpie,
                        screenshot.created_at,
                    ],
                )
            })
            .map_err(|e| e.to_string())?;
        screenshot.image_path = self.resolve_media_path(screenshot.image_path);
        Ok(screenshot)
    }

    pub fn list_pending_screenshots(
        &self,
        game_id: Option<&str>,
    ) -> std::result::Result<Vec<PendingScreenshot>, String> {
        let conn = self.connect().map_err(|e| e.to_string())?;
        let filter = if game_id.is_some() {
            "WHERE game_id = ?1"
        } else {
            ""
        };
        let mut stmt = conn
            .prepare(&format!(
                "SELECT id, game_id, image_path, width, height, used_magpie, created_at
                 FROM pending_screenshots {filter} ORDER BY created_at ASC"
            ))
            .map_err(|e| e.to_string())?;
        let screenshots = stmt
            .query_map(params_from_iter(game_id), |row| {
                Ok(PendingScreenshot {
                    id: row.get(0)?,
                    game_id: row.get(1)?,
                    image_path: row.get(2)?,
                    width: row.get(3)?,
                    height: row.get(4)?,
                    used_magpie: row.get(5)?,
                    created_at: row.get(6)?,
                })
            })
            .and_then(|rows| rows.collect::<Result<Vec<_>>>())
            .map_err(|e| e.to_string())?;
        drop(stmt);

        let mut existing = Vec::with_capacity(screenshots.len());
        let mut missing_ids = Vec::new();
        for mut screenshot in screenshots {
            screenshot.image_path = self.resolve_media_path(screenshot.image_path);
            match std::fs::metadata(&screenshot.image_path) {
                Ok(metadata) if metadata.is_file() => existing.push(screenshot),
                Ok(_) => missing_ids.push(screenshot.id),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    missing_ids.push(screenshot.id);
                }
                Err(e) => return Err(format!("无法读取待整理截图 {}: {e}", screenshot.image_path)),
            }
        }
        self.delete_pending_screenshots(&missing_ids, false)?;
        Ok(existing)
    }

    pub fn count_pending_screenshots_for_game(&self, game_id: &str) -> usize {
        self.list_pending_screenshots(Some(game_id))
            .map_or(0, |screenshots| screenshots.len())
    }

    pub fn delete_pending_screenshots(
        &self,
        ids: &[String],
        delete_files: bool,
    ) -> std::result::Result<usize, String> {
        if ids.is_empty() {
            return Ok(0);
        }
        let mut conn = self.connect().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let mut deleted_paths = Vec::new();
        {
            let mut stmt = tx
                .prepare("DELETE FROM pending_screenshots WHERE id = ?1 RETURNING image_path")
                .map_err(|e| e.to_string())?;
            for id in ids {
                let path = stmt
                    .query_row([id], |row| row.get::<_, String>(0))
                    .optional()
                    .map_err(|e| e.to_string())?;
                deleted_paths.extend(path);
            }
        }
        tx.commit().map_err(|e| e.to_string())?;

        if delete_files {
            for path in &deleted_paths {
                let _ = self.cleanup_unused_journal_image(path);
            }
        }
        Ok(deleted_paths.len())
    }

    /// 将相对路径（如 covers/xxx.jpg）解析为当前软件 data 目录下的绝对路径供前端渲染
    fn resolve_media_path(&self, raw: String) -> String {
        if raw.is_empty()
            || raw.starts_with("http://")
            || raw.starts_with("https://")
            || raw.starts_with("data:")
        {
            return raw;
        }
        let p = Path::new(&raw);
        if p.is_absolute() {
            raw
        } else {
            self.current_data_dir()
                .join(p)
                .to_string_lossy()
                .to_string()
        }
    }

    /// 若路径位于本软件 data 目录下，则存为相对路径（如 covers/xxx.jpg），方便整包搬迁
    fn normalize_media_path(&self, raw: &str) -> String {
        if raw.is_empty()
            || raw.starts_with("http://")
            || raw.starts_with("https://")
            || raw.starts_with("data:")
        {
            return raw.to_string();
        }
        let p = Path::new(raw);
        let cur_dir = self.current_data_dir();
        if let Ok(rel) = p.strip_prefix(&cur_dir) {
            return rel.to_string_lossy().replace('\\', "/");
        }
        raw.to_string()
    }

    pub fn list_games(&self) -> Result<Vec<Game>> {
        let conn = self.connect()?;
        let mut stmt = conn.prepare(
            "SELECT id, title, original_title, developer, release_date, description,
                    cover_path, background_path, exe_path, save_dir, status, rating,
                    tags, play_time_seconds, last_played_at, use_locale_emulator,
                    le_profile, use_magpie, launch_type, steam_app_id,
                    vndb_id, bangumi_id, nsfw, notes, created_at
             FROM games
             ORDER BY COALESCE(last_played_at, created_at) DESC",
        )?;

        let rows = stmt.query_map([], |row| {
            let tags_json: String = row.get(12)?;
            let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
            Ok(Game {
                id: row.get(0)?,
                title: row.get(1)?,
                original_title: row.get(2)?,
                developer: row.get(3)?,
                release_date: row.get(4)?,
                description: row.get(5)?,
                cover_path: self.resolve_media_path(row.get(6)?),
                background_path: self.resolve_media_path(row.get(7)?),
                exe_path: row.get(8)?,
                save_dir: row.get(9)?,
                status: row.get(10)?,
                rating: row.get(11)?,
                tags,
                play_time_seconds: row.get(13)?,
                last_played_at: row.get(14)?,
                use_locale_emulator: row.get::<_, i32>(15)? != 0,
                le_profile: row.get(16)?,
                use_magpie: row.get::<_, i32>(17)? != 0,
                launch_type: row.get(18)?,
                steam_app_id: row.get(19)?,
                vndb_id: row.get(20)?,
                bangumi_id: row.get(21)?,
                nsfw: row.get::<_, i32>(22)? != 0,
                notes: row.get(23)?,
                created_at: row.get(24)?,
            })
        })?;

        let mut games = Vec::new();
        for g in rows {
            games.push(g?);
        }
        Ok(games)
    }

    pub fn get_game(&self, id: &str) -> Result<Option<Game>> {
        let games = self.list_games()?;
        Ok(games.into_iter().find(|g| g.id == id))
    }

    pub fn save_game(&self, input: GameInput) -> Result<Game> {
        let conn = self.connect()?;
        let tags_json = serde_json::to_string(&input.tags).unwrap_or_else(|_| "[]".to_string());
        let now = Utc::now().to_rfc3339();
        let launch_type = if input.launch_type == "steam" {
            "steam"
        } else {
            "local"
        };

        let cover_stored = self.normalize_media_path(&input.cover_path);
        let bg_stored = self.normalize_media_path(&input.background_path);

        if let Some(existing_id) = input.id.filter(|s| !s.is_empty()) {
            let old_status: Option<String> = conn
                .query_row(
                    "SELECT status FROM games WHERE id = ?1",
                    params![&existing_id],
                    |r| r.get(0),
                )
                .ok();
            conn.execute(
                "UPDATE games SET
                    title = ?1, original_title = ?2, developer = ?3, release_date = ?4,
                    description = ?5, cover_path = ?6, background_path = ?7, exe_path = ?8,
                    save_dir = ?9, status = ?10, rating = ?11, tags = ?12,
                    use_locale_emulator = ?13, le_profile = ?14, use_magpie = ?15,
                    launch_type = ?16, steam_app_id = ?17, vndb_id = ?18,
                    bangumi_id = ?19, nsfw = ?20, notes = ?21
                 WHERE id = ?22",
                params![
                    input.title,
                    input.original_title,
                    input.developer,
                    input.release_date,
                    input.description,
                    cover_stored,
                    bg_stored,
                    input.exe_path,
                    input.save_dir,
                    input.status,
                    input.rating,
                    tags_json,
                    if input.use_locale_emulator { 1 } else { 0 },
                    input.le_profile,
                    if input.use_magpie { 1 } else { 0 },
                    launch_type,
                    input.steam_app_id,
                    input.vndb_id,
                    input.bangumi_id,
                    if input.nsfw { 1 } else { 0 },
                    input.notes,
                    existing_id,
                ],
            )?;
            if old_status.as_deref() != Some("completed") && input.status == "completed" {
                let _ = self.maybe_insert_completion_milestone(&conn, &existing_id);
            }
            Ok(self.get_game(&existing_id)?.expect("Updated game must exist"))
        } else {
            let id = Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO games (
                    id, title, original_title, developer, release_date, description,
                    cover_path, background_path, exe_path, save_dir, status, rating,
                    tags, play_time_seconds, last_played_at, use_locale_emulator,
                    le_profile, use_magpie, launch_type, steam_app_id,
                    vndb_id, bangumi_id, nsfw, notes, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 0, NULL, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23)",
                params![
                    id,
                    input.title,
                    input.original_title,
                    input.developer,
                    input.release_date,
                    input.description,
                    cover_stored,
                    bg_stored,
                    input.exe_path,
                    input.save_dir,
                    input.status,
                    input.rating,
                    tags_json,
                    if input.use_locale_emulator { 1 } else { 0 },
                    input.le_profile,
                    if input.use_magpie { 1 } else { 0 },
                    launch_type,
                    input.steam_app_id,
                    input.vndb_id,
                    input.bangumi_id,
                    if input.nsfw { 1 } else { 0 },
                    input.notes,
                    now,
                ],
            )?;
            Ok(self.get_game(&id)?.expect("Inserted game must exist"))
        }
    }

    pub fn delete_game(&self, id: &str) -> Result<()> {
        let mut conn = self.connect()?;
        let mut img_stmt = conn.prepare(
            "SELECT ji.image_path
             FROM journal_images ji
             INNER JOIN journal_entries je ON ji.entry_id = je.id
             WHERE je.game_id = ?1",
        )?;
        let image_paths: Vec<String> = img_stmt
            .query_map(params![id], |r| r.get(0))?
            .filter_map(|r| r.ok())
            .collect();
        drop(img_stmt);

        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM journal_images WHERE entry_id IN (SELECT id FROM journal_entries WHERE game_id = ?1)",
            params![id],
        )?;
        tx.execute("DELETE FROM journal_entries WHERE game_id = ?1", params![id])?;
        tx.execute("DELETE FROM game_collections WHERE game_id = ?1", params![id])?;
        tx.execute("DELETE FROM play_sessions WHERE game_id = ?1", params![id])?;
        tx.execute("DELETE FROM games WHERE id = ?1", params![id])?;
        tx.commit()?;

        for path in image_paths {
            self.remove_journal_file_if_local(&conn, &path);
        }
        Ok(())
    }

    pub fn list_collections(&self) -> Result<Vec<Collection>> {
        let conn = self.connect()?;
        let mut stmt = conn.prepare(
            "SELECT id, name, created_at FROM collections ORDER BY created_at ASC",
        )?;
        let rows: Vec<(String, String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .filter_map(|r| r.ok())
            .collect();

        let mut link_stmt = conn.prepare(
            "SELECT game_id FROM game_collections WHERE collection_id = ?1 ORDER BY sort_order ASC, rowid ASC",
        )?;

        let mut result = Vec::with_capacity(rows.len());
        for (id, name, created_at) in rows {
            let game_ids: Vec<String> = link_stmt
                .query_map(params![&id], |r| r.get(0))?
                .filter_map(|r| r.ok())
                .collect();
            result.push(Collection {
                id,
                name,
                game_ids,
                created_at,
            });
        }
        Ok(result)
    }

    pub fn create_collection(&self, name: &str) -> Result<Collection> {
        let conn = self.connect()?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO collections (id, name, created_at) VALUES (?1, ?2, ?3)",
            params![id, name, now],
        )?;
        Ok(Collection {
            id,
            name: name.to_string(),
            game_ids: Vec::new(),
            created_at: now,
        })
    }

    pub fn rename_collection(&self, id: &str, name: &str) -> Result<Collection> {
        let conn = self.connect()?;
        conn.execute(
            "UPDATE collections SET name = ?1 WHERE id = ?2",
            params![name, id],
        )?;
        let cols = self.list_collections()?;
        cols.into_iter()
            .find(|c| c.id == id)
            .ok_or_else(|| rusqlite::Error::QueryReturnedNoRows)
    }

    pub fn delete_collection(&self, id: &str) -> Result<()> {
        let conn = self.connect()?;
        conn.execute(
            "DELETE FROM game_collections WHERE collection_id = ?1",
            params![id],
        )?;
        conn.execute("DELETE FROM collections WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn set_games_in_collection(
        &self,
        collection_id: &str,
        game_ids: &[String],
        include: bool,
    ) -> Result<Collection> {
        let mut conn = self.connect()?;
        let tx = conn.transaction()?;
        let mut next_order: i64 = tx
            .query_row(
                "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM game_collections WHERE collection_id = ?1",
                params![collection_id],
                |r| r.get(0),
            )
            .unwrap_or(0);

        for gid in game_ids {
            if include {
                let inserted = tx.execute(
                    "INSERT OR IGNORE INTO game_collections (collection_id, game_id, sort_order) VALUES (?1, ?2, ?3)",
                    params![collection_id, gid, next_order],
                )?;
                if inserted > 0 {
                    next_order += 1;
                }
            } else {
                tx.execute(
                    "DELETE FROM game_collections WHERE collection_id = ?1 AND game_id = ?2",
                    params![collection_id, gid],
                )?;
            }
        }
        tx.commit()?;
        let cols = self.list_collections()?;
        cols.into_iter()
            .find(|c| c.id == collection_id)
            .ok_or_else(|| rusqlite::Error::QueryReturnedNoRows)
    }

    pub fn reorder_collection_games(
        &self,
        collection_id: &str,
        ordered_game_ids: &[String],
    ) -> Result<Collection> {
        let mut conn = self.connect()?;
        let tx = conn.transaction()?;
        for (idx, gid) in ordered_game_ids.iter().enumerate() {
            tx.execute(
                "UPDATE game_collections SET sort_order = ?1 WHERE collection_id = ?2 AND game_id = ?3",
                params![idx as i64, collection_id, gid],
            )?;
        }
        tx.commit()?;
        let cols = self.list_collections()?;
        cols.into_iter()
            .find(|c| c.id == collection_id)
            .ok_or_else(|| rusqlite::Error::QueryReturnedNoRows)
    }

    pub fn update_quick_fields(
        &self,
        id: &str,
        status: Option<String>,
        rating: Option<i32>,
        notes: Option<String>,
        use_locale_emulator: Option<bool>,
        use_magpie: Option<bool>,
        nsfw: Option<bool>,
    ) -> Result<Game> {
        let conn = self.connect()?;
        let old_status: Option<String> = if status.is_some() {
            conn.query_row("SELECT status FROM games WHERE id = ?1", params![id], |r| {
                r.get(0)
            })
            .ok()
        } else {
            None
        };
        if let Some(ref s) = status {
            conn.execute("UPDATE games SET status = ?1 WHERE id = ?2", params![s, id])?;
        }
        if let Some(r) = rating {
            conn.execute("UPDATE games SET rating = ?1 WHERE id = ?2", params![r, id])?;
        }
        if let Some(n) = notes {
            conn.execute("UPDATE games SET notes = ?1 WHERE id = ?2", params![n, id])?;
        }
        if let Some(le) = use_locale_emulator {
            conn.execute(
                "UPDATE games SET use_locale_emulator = ?1 WHERE id = ?2",
                params![if le { 1 } else { 0 }, id],
            )?;
        }
        if let Some(mp) = use_magpie {
            conn.execute(
                "UPDATE games SET use_magpie = ?1 WHERE id = ?2",
                params![if mp { 1 } else { 0 }, id],
            )?;
        }
        if let Some(flag) = nsfw {
            conn.execute(
                "UPDATE games SET nsfw = ?1 WHERE id = ?2",
                params![if flag { 1 } else { 0 }, id],
            )?;
        }
        if status.as_deref() == Some("completed") && old_status.as_deref() != Some("completed") {
            let _ = self.maybe_insert_completion_milestone(&conn, id);
        }
        Ok(self.get_game(id)?.expect("Game must exist"))
    }

    pub fn batch_update_games(
        &self,
        ids: &[String],
        status: Option<String>,
        use_locale_emulator: Option<bool>,
        use_magpie: Option<bool>,
        nsfw: Option<bool>,
    ) -> Result<usize> {
        let mut conn = self.connect()?;
        let tx = conn.transaction()?;
        let mut count = 0usize;
        for id in ids {
            let old_status: Option<String> = if status.as_deref() == Some("completed") {
                tx.query_row("SELECT status FROM games WHERE id = ?1", params![id], |r| {
                    r.get(0)
                })
                .ok()
            } else {
                None
            };
            if let Some(ref s) = status {
                tx.execute("UPDATE games SET status = ?1 WHERE id = ?2", params![s, id])?;
            }
            if let Some(le) = use_locale_emulator {
                tx.execute(
                    "UPDATE games SET use_locale_emulator = ?1 WHERE id = ?2",
                    params![if le { 1 } else { 0 }, id],
                )?;
            }
            if let Some(mp) = use_magpie {
                tx.execute(
                    "UPDATE games SET use_magpie = ?1 WHERE id = ?2",
                    params![if mp { 1 } else { 0 }, id],
                )?;
            }
            if let Some(flag) = nsfw {
                tx.execute(
                    "UPDATE games SET nsfw = ?1 WHERE id = ?2",
                    params![if flag { 1 } else { 0 }, id],
                )?;
            }
            if status.as_deref() == Some("completed") && old_status.as_deref() != Some("completed")
            {
                let _ = self.maybe_insert_completion_milestone(&tx, id);
            }
            count += 1;
        }
        tx.commit()?;
        Ok(count)
    }

    pub fn update_cover_path(
        &self,
        id: &str,
        cover_path: &str,
        vndb_id: Option<&str>,
    ) -> Result<()> {
        let conn = self.connect()?;
        let stored = self.normalize_media_path(cover_path);
        if let Some(vid) = vndb_id.filter(|s| !s.is_empty()) {
            conn.execute(
                "UPDATE games SET cover_path = ?1, vndb_id = CASE WHEN vndb_id = '' THEN ?2 ELSE vndb_id END WHERE id = ?3",
                params![stored, vid, id],
            )?;
        } else {
            conn.execute(
                "UPDATE games SET cover_path = ?1 WHERE id = ?2",
                params![stored, id],
            )?;
        }
        Ok(())
    }

    pub fn record_play_session(
        &self,
        game_id: &str,
        started_at: &str,
        ended_at: &str,
        duration_seconds: i64,
    ) -> Result<i64> {
        let mut conn = self.connect()?;
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO play_sessions (game_id, started_at, ended_at, duration_seconds)
             VALUES (?1, ?2, ?3, ?4)",
            params![game_id, started_at, ended_at, duration_seconds],
        )?;
        let changed = tx.execute(
            "UPDATE games
             SET play_time_seconds = play_time_seconds + ?1,
                 last_played_at = ?2,
                 status = CASE WHEN status = 'unplayed' THEN 'playing' ELSE status END
             WHERE id = ?3",
            params![duration_seconds, ended_at, game_id],
        )?;
        if changed != 1 {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
        let total: i64 = tx.query_row(
            "SELECT play_time_seconds FROM games WHERE id = ?1",
            params![game_id],
            |row| row.get(0),
        )?;
        tx.commit()?;
        Ok(total)
    }

    pub fn add_manual_play_session(
        &self,
        game_id: &str,
        started_at: &str,
        ended_at: &str,
        duration_seconds: i64,
    ) -> Result<Game> {
        let mut conn = self.connect()?;
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO play_sessions (game_id, started_at, ended_at, duration_seconds)
             VALUES (?1, ?2, ?3, ?4)",
            params![game_id, started_at, ended_at, duration_seconds],
        )?;
        let current_last: Option<String> = tx
            .query_row(
                "SELECT last_played_at FROM games WHERE id = ?1",
                params![game_id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        let next_last = match current_last.as_deref() {
            Some(existing) if !is_timestamp_later(ended_at, existing) => existing.to_string(),
            _ => ended_at.to_string(),
        };
        tx.execute(
            "UPDATE games
             SET play_time_seconds = play_time_seconds + ?1,
                 last_played_at = ?2
             WHERE id = ?3",
            params![duration_seconds, next_last, game_id],
        )?;
        tx.commit()?;
        Ok(self.get_game(game_id)?.expect("Game must exist"))
    }

    pub fn delete_play_session(&self, session_id: i64) -> Result<Game> {
        let mut conn = self.connect()?;
        let tx = conn.transaction()?;
        let (game_id, duration, deleted_ended_at): (String, i64, String) = tx.query_row(
            "SELECT game_id, duration_seconds, ended_at FROM play_sessions WHERE id = ?1",
            params![session_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?;
        tx.execute("DELETE FROM play_sessions WHERE id = ?1", params![session_id])?;

        let current_last: Option<String> = tx
            .query_row(
                "SELECT last_played_at FROM games WHERE id = ?1",
                params![game_id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();

        let remaining_ends: Vec<String> = {
            let mut stmt =
                tx.prepare("SELECT ended_at FROM play_sessions WHERE game_id = ?1")?;
            let rows = stmt.query_map(params![game_id], |row| row.get::<_, String>(0))?;
            rows.collect::<Result<Vec<_>>>()?
        };
        let latest_remaining = pick_latest_timestamp(&remaining_ends);
        let next_last = if current_last.as_deref() == Some(deleted_ended_at.as_str())
            || current_last.is_none()
        {
            latest_remaining
        } else {
            current_last
        };

        tx.execute(
            "UPDATE games
             SET play_time_seconds = MAX(0, play_time_seconds - ?1),
                 last_played_at = ?2
             WHERE id = ?3",
            params![duration, next_last, game_id],
        )?;
        tx.commit()?;
        Ok(self.get_game(&game_id)?.expect("Game must exist"))
    }

    pub fn list_play_sessions(&self, game_id: &str) -> Result<Vec<PlaySession>> {
        let conn = self.connect()?;
        let mut stmt = conn.prepare(
            "SELECT id, game_id, started_at, ended_at, duration_seconds
             FROM play_sessions
             WHERE game_id = ?1
             ORDER BY started_at DESC, id DESC",
        )?;
        let rows = stmt.query_map(params![game_id], |row| {
            Ok(PlaySession {
                id: row.get(0)?,
                game_id: row.get(1)?,
                started_at: row.get(2)?,
                ended_at: row.get(3)?,
                duration_seconds: row.get(4)?,
            })
        })?;
        let mut sessions = Vec::new();
        for s in rows {
            sessions.push(s?);
        }
        Ok(sessions)
    }

    pub fn list_all_play_sessions(&self) -> Result<Vec<PlaySession>> {
        let conn = self.connect()?;
        let mut stmt = conn.prepare(
            "SELECT id, game_id, started_at, ended_at, duration_seconds
             FROM play_sessions
             ORDER BY started_at ASC, id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(PlaySession {
                id: row.get(0)?,
                game_id: row.get(1)?,
                started_at: row.get(2)?,
                ended_at: row.get(3)?,
                duration_seconds: row.get(4)?,
            })
        })?;
        let mut sessions = Vec::new();
        for s in rows {
            sessions.push(s?);
        }
        Ok(sessions)
    }

    pub fn list_daily_play_stats(&self) -> Result<Vec<DailyPlayStat>> {
        let conn = self.connect()?;
        let mut stmt = conn.prepare(
            "SELECT started_at, duration_seconds
             FROM play_sessions
             ORDER BY started_at ASC, id ASC",
        )?;
        let raw_rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })?;
        let mut pairs = Vec::new();
        for item in raw_rows {
            pairs.push(item?);
        }
        Ok(aggregate_daily_play_stats_in_tz(&pairs, &Local))
    }

    pub fn get_settings(&self) -> Result<AppSettings> {
        let conn = self.connect()?;
        let get_val = |k: &str| -> Option<String> {
            conn.query_row("SELECT value FROM settings WHERE key = ?1", params![k], |r| {
                r.get(0)
            })
            .ok()
        };

        let le_path = get_val("le_path").unwrap_or_default();
        let magpie_path = get_val("magpie_path").unwrap_or_default();
        let default_magpie = get_val("default_magpie")
            .map(|v| v == "true")
            .unwrap_or(false);
        let nsfw_blur = get_val("nsfw_blur")
            .map(|v| v == "true")
            .unwrap_or(false);
        let auto_fetch_covers = get_val("auto_fetch_covers")
            .map(|v| v == "true")
            .unwrap_or(true);
        let preferred_source = get_val("preferred_source")
            .filter(|s| matches!(s.as_str(), "vndb" | "bangumi"))
            .unwrap_or_else(|| "vndb".to_string());
        let title_language = get_val("title_language")
            .filter(|s| matches!(s.as_str(), "zh" | "ja"))
            .unwrap_or_else(|| "zh".to_string());
        let theme = get_val("theme")
            .filter(|s| {
                matches!(
                    s.as_str(),
                    "system" | "slate" | "sakura" | "forest" | "midnight"
                )
            })
            .unwrap_or_else(|| "slate".to_string());
        let startup_page = get_val("startup_page")
            .filter(|s| matches!(s.as_str(), "home" | "all"))
            .unwrap_or_else(|| "home".to_string());
        let close_action = get_val("close_action")
            .filter(|s| matches!(s.as_str(), "ask" | "tray" | "exit"))
            .unwrap_or_else(|| "ask".to_string());
        let hotkey_enabled = get_val("hotkey_enabled")
            .map(|v| v == "true")
            .unwrap_or(true);
        let screenshot_hotkey = get_val("screenshot_hotkey")
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Ctrl+Alt+S".to_string());
        let quick_note_hotkey = get_val("quick_note_hotkey")
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Ctrl+Alt+D".to_string());
        let capture_mode = get_val("capture_mode")
            .filter(|s| matches!(s.as_str(), "auto" | "window" | "screen"))
            .unwrap_or_else(|| "auto".to_string());
        let capture_format = get_val("capture_format")
            .filter(|s| matches!(s.as_str(), "jpg" | "png"))
            .unwrap_or_else(|| "jpg".to_string());
        let silent_screenshot_mode = get_val("silent_screenshot_mode")
            .filter(|s| matches!(s.as_str(), "inbox" | "instant"))
            .unwrap_or_else(default_silent_screenshot_mode);
        let post_session_journal_prompt = get_val("post_session_journal_prompt")
            .map(|v| v == "true")
            .unwrap_or(true);

        Ok(AppSettings {
            le_path,
            magpie_path,
            default_magpie,
            nsfw_blur,
            auto_fetch_covers,
            preferred_source,
            title_language,
            theme,
            startup_page,
            close_action,
            data_dir: self.current_data_dir().to_string_lossy().to_string(),
            hotkey_enabled,
            screenshot_hotkey,
            quick_note_hotkey,
            capture_mode,
            capture_format,
            silent_screenshot_mode,
            post_session_journal_prompt,
        })
    }

    pub fn update_game_titles(
        &self,
        id: &str,
        title: &str,
        original_title: &str,
    ) -> Result<Option<Game>> {
        let conn = self.connect()?;
        let changed = conn.execute(
            "UPDATE games SET title = ?1, original_title = ?2 WHERE id = ?3",
            params![title, original_title, id],
        )?;
        if changed == 0 {
            return Ok(None);
        }
        self.get_game(id)
    }

    pub fn save_settings(
        &self,
        le_path: &str,
        magpie_path: &str,
        default_magpie: bool,
        nsfw_blur: bool,
        auto_fetch_covers: bool,
        preferred_source: &str,
        title_language: &str,
        theme: &str,
        startup_page: &str,
        close_action: &str,
        hotkey_enabled: bool,
        screenshot_hotkey: &str,
        quick_note_hotkey: &str,
        capture_mode: &str,
        capture_format: &str,
        silent_screenshot_mode: &str,
        post_session_journal_prompt: bool,
    ) -> Result<AppSettings> {
        let conn = self.connect()?;
        let normalized_source = if preferred_source == "bangumi" {
            "bangumi"
        } else {
            "vndb"
        };
        let normalized_lang = if title_language == "ja" { "ja" } else { "zh" };
        let normalized_close = match close_action {
            "tray" => "tray",
            "exit" => "exit",
            _ => "ask",
        };
        let normalized_capture_mode = match capture_mode {
            "window" => "window",
            "screen" => "screen",
            _ => "auto",
        };
        let normalized_capture_format = if capture_format == "png" { "png" } else { "jpg" };
        let normalized_silent_screenshot_mode = match silent_screenshot_mode {
            "inbox" | "instant" => silent_screenshot_mode.to_string(),
            _ => default_silent_screenshot_mode(),
        };
        let normalized_ss_hk = if screenshot_hotkey.trim().is_empty() {
            "Ctrl+Alt+S".to_string()
        } else {
            screenshot_hotkey.trim().to_string()
        };
        let normalized_qn_hk = if quick_note_hotkey.trim().is_empty() {
            "Ctrl+Alt+D".to_string()
        } else {
            quick_note_hotkey.trim().to_string()
        };
        let pairs = [
            ("le_path", le_path.to_string()),
            ("magpie_path", magpie_path.to_string()),
            (
                "default_magpie",
                if default_magpie { "true" } else { "false" }.to_string(),
            ),
            (
                "nsfw_blur",
                if nsfw_blur { "true" } else { "false" }.to_string(),
            ),
            (
                "auto_fetch_covers",
                if auto_fetch_covers { "true" } else { "false" }.to_string(),
            ),
            ("preferred_source", normalized_source.to_string()),
            ("title_language", normalized_lang.to_string()),
            ("theme", theme.to_string()),
            ("startup_page", startup_page.to_string()),
            ("close_action", normalized_close.to_string()),
            (
                "hotkey_enabled",
                if hotkey_enabled { "true" } else { "false" }.to_string(),
            ),
            ("screenshot_hotkey", normalized_ss_hk),
            ("quick_note_hotkey", normalized_qn_hk),
            ("capture_mode", normalized_capture_mode.to_string()),
            ("capture_format", normalized_capture_format.to_string()),
            ("silent_screenshot_mode", normalized_silent_screenshot_mode),
            (
                "post_session_journal_prompt",
                if post_session_journal_prompt {
                    "true"
                } else {
                    "false"
                }
                .to_string(),
            ),
        ];
        for (k, v) in pairs {
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![k, v],
            )?;
        }
        self.get_settings()
    }

    pub fn get_route_colors(&self) -> Result<HashMap<String, String>> {
        let conn = self.connect()?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'route_colors'",
                [],
                |r| r.get(0),
            )
            .ok();
        let map = raw
            .and_then(|s| serde_json::from_str::<HashMap<String, String>>(&s).ok())
            .unwrap_or_default();
        Ok(map)
    }

    pub fn set_route_color(
        &self,
        game_id: &str,
        route: &str,
        color: &str,
    ) -> Result<HashMap<String, String>> {
        let mut map = self.get_route_colors()?;
        let key = format!("{}::{}", game_id.trim(), route.trim());
        let c = color.trim();
        if c.is_empty() {
            map.remove(&key);
        } else {
            map.insert(key, c.to_string());
        }
        let json = serde_json::to_string(&map).unwrap_or_else(|_| "{}".to_string());
        let conn = self.connect()?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('route_colors', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![json],
        )?;
        Ok(map)
    }

    pub fn count_journal_entries(&self) -> Result<usize> {
        let conn = self.connect()?;
        let cnt: i64 = conn.query_row("SELECT COUNT(*) FROM journal_entries", [], |r| r.get(0))?;
        Ok(cnt.max(0) as usize)
    }

    fn format_cn_duration(seconds: i64) -> String {
        if seconds <= 0 {
            return String::new();
        }
        if seconds < 60 {
            return format!("{} 秒", seconds);
        }
        let hours = seconds / 3600;
        let mins = (seconds % 3600) / 60;
        if hours == 0 {
            format!("{} 分钟", mins)
        } else if mins == 0 {
            format!("{} 小时", hours)
        } else {
            format!("{} 小时 {} 分钟", hours, mins)
        }
    }

    fn maybe_insert_completion_milestone(&self, conn: &Connection, game_id: &str) -> Result<bool> {
        let game_row: Option<(String, i64, i32)> = conn
            .query_row(
                "SELECT title, play_time_seconds, rating FROM games WHERE id = ?1",
                params![game_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .ok();
        let Some((title, play_time_seconds, rating)) = game_row else {
            return Ok(false);
        };

        let cutoff = (Utc::now() - Duration::hours(24)).to_rfc3339();
        let existing_recent: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM journal_entries
                 WHERE game_id = ?1 AND entry_type = 'milestone' AND title = '已通关' AND created_at >= ?2",
                params![game_id, cutoff],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if existing_recent > 0 {
            return Ok(false);
        }

        let duration_text = Self::format_cn_duration(play_time_seconds);
        let content = match (!duration_text.is_empty(), rating > 0) {
            (true, true) => format!(
                "正式通关《{}》！累计游玩 {}，个人评分 {}/10。",
                title, duration_text, rating
            ),
            (true, false) => format!("正式通关《{}》！累计游玩 {}。", title, duration_text),
            (false, true) => format!("正式通关《{}》！个人评分 {}/10。", title, rating),
            (false, false) => format!("正式通关《{}》！记录下这一刻的通关足迹。", title),
        };

        let now = Utc::now().to_rfc3339();
        let id = Uuid::new_v4().to_string();
        let tags_json = "[\"通关里程碑\"]";
        conn.execute(
            "INSERT INTO journal_entries (
                id, game_id, entry_type, title, content, tags, spoiler,
                session_duration_seconds, created_at, updated_at
            ) VALUES (?1, ?2, 'milestone', '已通关', ?3, ?4, 0, ?5, ?6, ?6)",
            params![id, game_id, content, tags_json, play_time_seconds, now],
        )?;
        Ok(true)
    }

    pub fn list_journal_entries(&self, game_id: Option<&str>) -> Result<Vec<JournalEntry>> {
        let conn = self.connect()?;
        let data_dir = self.current_data_dir();
        let thumbs_dir = data_dir.join("journal").join("thumbs");
        let thumb_index = Self::load_journal_thumb_index(&thumbs_dir);
        let mut images_by_entry: HashMap<String, Vec<JournalImage>> = HashMap::new();

        let resolve_path = |raw: String| -> String {
            if raw.is_empty()
                || raw.starts_with("http://")
                || raw.starts_with("https://")
                || raw.starts_with("data:")
            {
                return raw;
            }
            let p = Path::new(&raw);
            if p.is_absolute() {
                raw
            } else {
                data_dir.join(p).to_string_lossy().to_string()
            }
        };

        if let Some(gid) = game_id {
            let mut img_stmt = conn.prepare(
                "SELECT ji.id, ji.entry_id, ji.image_path, ji.caption, ji.spoiler, ji.sort_order, ji.created_at
                 FROM journal_images ji
                 INNER JOIN journal_entries je ON ji.entry_id = je.id
                 WHERE je.game_id = ?1
                 ORDER BY ji.sort_order ASC, ji.created_at ASC",
            )?;
            let img_rows = img_stmt.query_map(params![gid], |r| {
                let raw_path: String = r.get(2)?;
                let thumb_path =
                    self.resolve_journal_thumb_with_index(&raw_path, &thumbs_dir, &thumb_index);
                Ok(JournalImage {
                    id: r.get(0)?,
                    entry_id: r.get(1)?,
                    image_path: resolve_path(raw_path),
                    thumb_path,
                    caption: r.get(3)?,
                    spoiler: r.get::<_, i32>(4)? != 0,
                    sort_order: r.get(5)?,
                    created_at: r.get(6)?,
                })
            })?;
            for img in img_rows {
                let img = img?;
                images_by_entry
                    .entry(img.entry_id.clone())
                    .or_default()
                    .push(img);
            }
        } else {
            let mut img_stmt = conn.prepare(
                "SELECT id, entry_id, image_path, caption, spoiler, sort_order, created_at
                 FROM journal_images
                 ORDER BY sort_order ASC, created_at ASC",
            )?;
            let img_rows = img_stmt.query_map([], |r| {
                let raw_path: String = r.get(2)?;
                let thumb_path =
                    self.resolve_journal_thumb_with_index(&raw_path, &thumbs_dir, &thumb_index);
                Ok(JournalImage {
                    id: r.get(0)?,
                    entry_id: r.get(1)?,
                    image_path: resolve_path(raw_path),
                    thumb_path,
                    caption: r.get(3)?,
                    spoiler: r.get::<_, i32>(4)? != 0,
                    sort_order: r.get(5)?,
                    created_at: r.get(6)?,
                })
            })?;
            for img in img_rows {
                let img = img?;
                images_by_entry
                    .entry(img.entry_id.clone())
                    .or_default()
                    .push(img);
            }
        }

        let map_entry = |r: &rusqlite::Row<'_>| -> Result<JournalEntry> {
            let id: String = r.get(0)?;
            let tags_json: String = r.get(6)?;
            let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
            Ok(JournalEntry {
                id,
                game_id: r.get(1)?,
                entry_type: r.get(2)?,
                route: r.get(3)?,
                title: r.get(4)?,
                content: r.get(5)?,
                tags,
                spoiler: r.get::<_, i32>(7)? != 0,
                session_duration_seconds: r.get(8)?,
                created_at: r.get(9)?,
                updated_at: r.get(10)?,
                images: Vec::new(),
            })
        };

        let mut entries = Vec::new();
        if let Some(gid) = game_id {
            let mut stmt = conn.prepare(
                "SELECT id, game_id, entry_type, route, title, content, tags, spoiler,
                        session_duration_seconds, created_at, updated_at
                 FROM journal_entries
                 WHERE game_id = ?1
                 ORDER BY created_at DESC, rowid DESC",
            )?;
            let rows = stmt.query_map(params![gid], map_entry)?;
            for item in rows {
                let mut e = item?;
                e.images = images_by_entry.remove(&e.id).unwrap_or_default();
                entries.push(e);
            }
        } else {
            let mut stmt = conn.prepare(
                "SELECT id, game_id, entry_type, route, title, content, tags, spoiler,
                        session_duration_seconds, created_at, updated_at
                 FROM journal_entries
                 ORDER BY created_at DESC, rowid DESC",
            )?;
            let rows = stmt.query_map([], map_entry)?;
            for item in rows {
                let mut e = item?;
                e.images = images_by_entry.remove(&e.id).unwrap_or_default();
                entries.push(e);
            }
        }

        Ok(entries)
    }

    pub fn get_journal_entry(&self, id: &str) -> Result<Option<JournalEntry>> {
        let conn = self.connect()?;
        let entry_opt = conn
            .query_row(
                "SELECT id, game_id, entry_type, route, title, content, tags, spoiler,
                        session_duration_seconds, created_at, updated_at
                 FROM journal_entries
                 WHERE id = ?1",
                params![id],
                |r| {
                    let tags_json: String = r.get(6)?;
                    let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
                    Ok(JournalEntry {
                        id: r.get(0)?,
                        game_id: r.get(1)?,
                        entry_type: r.get(2)?,
                        route: r.get(3)?,
                        title: r.get(4)?,
                        content: r.get(5)?,
                        tags,
                        spoiler: r.get::<_, i32>(7)? != 0,
                        session_duration_seconds: r.get(8)?,
                        created_at: r.get(9)?,
                        updated_at: r.get(10)?,
                        images: Vec::new(),
                    })
                },
            )
            .ok();

        let Some(mut entry) = entry_opt else {
            return Ok(None);
        };

        let mut img_stmt = conn.prepare(
            "SELECT id, entry_id, image_path, caption, spoiler, sort_order, created_at
             FROM journal_images
             WHERE entry_id = ?1
             ORDER BY sort_order ASC, created_at ASC",
        )?;
        let rows = img_stmt.query_map(params![id], |r| {
            let raw_path: String = r.get(2)?;
            let thumb_path = self.resolve_journal_thumb_path(&raw_path);
            Ok(JournalImage {
                id: r.get(0)?,
                entry_id: r.get(1)?,
                image_path: self.resolve_media_path(raw_path),
                thumb_path,
                caption: r.get(3)?,
                spoiler: r.get::<_, i32>(4)? != 0,
                sort_order: r.get(5)?,
                created_at: r.get(6)?,
            })
        })?;
        for img in rows {
            entry.images.push(img?);
        }
        Ok(Some(entry))
    }

    pub fn save_journal_entry(&self, input: JournalEntryInput) -> Result<JournalEntry> {
        let mut conn = self.connect()?;
        let now = Utc::now().to_rfc3339();
        let entry_type = match input.entry_type.trim() {
            "milestone" => "milestone",
            "review" => "review",
            _ => "note",
        };
        let tags_json = serde_json::to_string(&input.tags).unwrap_or_else(|_| "[]".to_string());
        let custom_created_at = input
            .created_at
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());

        let normalized_images: Vec<(String, String, String, bool)> = input
            .images
            .into_iter()
            .filter(|img| !img.image_path.trim().is_empty())
            .map(|img| {
                let img_id = img
                    .id
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| Uuid::new_v4().to_string());
                let stored = self.normalize_media_path(img.image_path.trim());
                (img_id, stored, img.caption, img.spoiler)
            })
            .collect();

        let existing_id = input.id.filter(|s| !s.trim().is_empty());
        let mut removed_paths: Vec<String> = Vec::new();
        let target_id: String;

        let tx = conn.transaction()?;
        let is_existing = if let Some(ref eid) = existing_id {
            let exists: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM journal_entries WHERE id = ?1",
                    params![eid],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            exists > 0
        } else {
            false
        };

        if is_existing {
            let eid = existing_id.unwrap();
            let mut old_stmt = tx.prepare(
                "SELECT image_path FROM journal_images WHERE entry_id = ?1",
            )?;
            let old_paths: Vec<String> = old_stmt
                .query_map(params![&eid], |r| r.get(0))?
                .filter_map(|r| r.ok())
                .collect();
            drop(old_stmt);

            let new_path_set: HashSet<String> = normalized_images
                .iter()
                .map(|(_, p, _, _)| p.replace('\\', "/"))
                .collect();
            for old_p in old_paths {
                if !new_path_set.contains(&old_p.replace('\\', "/")) {
                    removed_paths.push(old_p);
                }
            }

            let clean_route = input.route.trim();
            if let Some(ref ca) = custom_created_at {
                tx.execute(
                    "UPDATE journal_entries SET
                        game_id = ?1, entry_type = ?2, route = ?3, title = ?4, content = ?5,
                        tags = ?6, spoiler = ?7, session_duration_seconds = ?8,
                        created_at = ?9, updated_at = ?10
                     WHERE id = ?11",
                    params![
                        input.game_id,
                        entry_type,
                        clean_route,
                        input.title,
                        input.content,
                        tags_json,
                        if input.spoiler { 1 } else { 0 },
                        input.session_duration_seconds,
                        ca,
                        now,
                        eid,
                    ],
                )?;
            } else {
                tx.execute(
                    "UPDATE journal_entries SET
                        game_id = ?1, entry_type = ?2, route = ?3, title = ?4, content = ?5,
                        tags = ?6, spoiler = ?7, session_duration_seconds = ?8,
                        updated_at = ?9
                     WHERE id = ?10",
                    params![
                        input.game_id,
                        entry_type,
                        clean_route,
                        input.title,
                        input.content,
                        tags_json,
                        if input.spoiler { 1 } else { 0 },
                        input.session_duration_seconds,
                        now,
                        eid,
                    ],
                )?;
            }

            tx.execute("DELETE FROM journal_images WHERE entry_id = ?1", params![&eid])?;
            for (idx, (img_id, stored, caption, spoiler)) in normalized_images.iter().enumerate() {
                tx.execute(
                    "INSERT INTO journal_images (
                        id, entry_id, image_path, caption, spoiler, sort_order, created_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        img_id,
                        &eid,
                        stored,
                        caption,
                        if *spoiler { 1 } else { 0 },
                        idx as i64,
                        now,
                    ],
                )?;
            }
            target_id = eid;
        } else {
            let new_id = Uuid::new_v4().to_string();
            let created_at = custom_created_at.unwrap_or_else(|| now.clone());
            let clean_route = input.route.trim();
            tx.execute(
                "INSERT INTO journal_entries (
                    id, game_id, entry_type, route, title, content, tags, spoiler,
                    session_duration_seconds, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    &new_id,
                    input.game_id,
                    entry_type,
                    clean_route,
                    input.title,
                    input.content,
                    tags_json,
                    if input.spoiler { 1 } else { 0 },
                    input.session_duration_seconds,
                    created_at,
                    now,
                ],
            )?;
            for (idx, (img_id, stored, caption, spoiler)) in normalized_images.iter().enumerate() {
                tx.execute(
                    "INSERT INTO journal_images (
                        id, entry_id, image_path, caption, spoiler, sort_order, created_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        img_id,
                        &new_id,
                        stored,
                        caption,
                        if *spoiler { 1 } else { 0 },
                        idx as i64,
                        now,
                    ],
                )?;
            }
            target_id = new_id;
        }
        tx.commit()?;

        for old_p in removed_paths {
            self.remove_journal_file_if_local(&conn, &old_p);
        }

        Ok(self
            .get_journal_entry(&target_id)?
            .expect("Saved journal entry must exist"))
    }

    pub fn delete_journal_entry(&self, id: &str) -> Result<()> {
        let mut conn = self.connect()?;
        let mut stmt = conn.prepare("SELECT image_path FROM journal_images WHERE entry_id = ?1")?;
        let image_paths: Vec<String> = stmt
            .query_map(params![id], |r| r.get(0))?
            .filter_map(|r| r.ok())
            .collect();
        drop(stmt);

        let tx = conn.transaction()?;
        tx.execute("DELETE FROM journal_images WHERE entry_id = ?1", params![id])?;
        tx.execute("DELETE FROM journal_entries WHERE id = ?1", params![id])?;
        tx.commit()?;

        for path in image_paths {
            self.remove_journal_file_if_local(&conn, &path);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::JournalImageInput;

    fn make_temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "galmanager_db_test_{}_{}",
            name,
            Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn make_game_input(title: &str, status: &str) -> GameInput {
        GameInput {
            id: None,
            title: title.to_string(),
            original_title: String::new(),
            developer: "TestSoft".to_string(),
            release_date: "2025-01-01".to_string(),
            description: String::new(),
            cover_path: String::new(),
            background_path: String::new(),
            exe_path: String::new(),
            save_dir: String::new(),
            status: status.to_string(),
            rating: 9,
            tags: vec!["纯爱".to_string()],
            use_locale_emulator: false,
            le_profile: String::new(),
            use_magpie: false,
            launch_type: "local".to_string(),
            steam_app_id: String::new(),
            vndb_id: String::new(),
            bangumi_id: String::new(),
            nsfw: false,
            notes: String::new(),
        }
    }

    #[test]
    fn play_session_rolls_back_when_game_update_fails() {
        let dir = make_temp_dir("session_rollback");
        let db = Database::new(dir.clone()).unwrap();
        let game = db.save_game(make_game_input("回滚", "unplayed")).unwrap();
        db.connect().unwrap().execute_batch(
            "CREATE TRIGGER fail_update BEFORE UPDATE ON games BEGIN SELECT RAISE(ABORT, 'test'); END;"
        ).unwrap();
        assert!(
            db.record_play_session(&game.id, "start", "end", 30)
                .is_err()
        );
        assert!(db.list_play_sessions(&game.id).unwrap().is_empty());
        let after = db.get_game(&game.id).unwrap().unwrap();
        assert_eq!(after.play_time_seconds, game.play_time_seconds);
        assert_eq!(after.last_played_at, game.last_played_at);
        assert_eq!(after.status, game.status);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn title_sync_skips_deleted_game() {
        let dir = make_temp_dir("deleted_title");
        let db = Database::new(dir.clone()).unwrap();
        let game = db.save_game(make_game_input("旧标题", "unplayed")).unwrap();
        db.delete_game(&game.id).unwrap();
        assert!(
            db.update_game_titles(&game.id, "新标题", "")
                .unwrap()
                .is_none()
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn legacy_5_table_db_migrates_seamlessly() {
        let dir = make_temp_dir("legacy");
        let db_path = dir.join("galmanager.db");
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "
                CREATE TABLE games (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    original_title TEXT NOT NULL DEFAULT '',
                    developer TEXT NOT NULL DEFAULT '',
                    release_date TEXT NOT NULL DEFAULT '',
                    description TEXT NOT NULL DEFAULT '',
                    cover_path TEXT NOT NULL DEFAULT '',
                    background_path TEXT NOT NULL DEFAULT '',
                    exe_path TEXT NOT NULL DEFAULT '',
                    save_dir TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'none',
                    rating INTEGER NOT NULL DEFAULT 0,
                    tags TEXT NOT NULL DEFAULT '[]',
                    play_time_seconds INTEGER NOT NULL DEFAULT 0,
                    last_played_at TEXT,
                    use_locale_emulator INTEGER NOT NULL DEFAULT 0,
                    le_profile TEXT NOT NULL DEFAULT '',
                    vndb_id TEXT NOT NULL DEFAULT '',
                    bangumi_id TEXT NOT NULL DEFAULT '',
                    nsfw INTEGER NOT NULL DEFAULT 0,
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );
                CREATE TABLE play_sessions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    game_id TEXT NOT NULL,
                    started_at TEXT NOT NULL,
                    ended_at TEXT NOT NULL,
                    duration_seconds INTEGER NOT NULL
                );
                CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE collections (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
                CREATE TABLE game_collections (collection_id TEXT NOT NULL, game_id TEXT NOT NULL, PRIMARY KEY (collection_id, game_id));
                INSERT INTO games (id, title, status, created_at) VALUES ('g1', '千恋万花', 'playing', '2026-01-01T00:00:00Z');
                ",
            )
            .unwrap();
        }

        let db = Database::new(dir.clone()).unwrap();
        let games = db.list_games().unwrap();
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].title, "千恋万花");
        assert!(db.journal_dir().is_dir());
        assert_eq!(db.list_journal_entries(None).unwrap().len(), 0);
        assert!(db.list_pending_screenshots(None).unwrap().is_empty());
        assert_eq!(db.get_settings().unwrap().silent_screenshot_mode, "inbox");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn pending_screenshots_crud_filters_and_prunes_missing_files() {
        let dir = make_temp_dir("pending_crud");
        let db = Database::new(dir.clone()).unwrap();
        let first_path = db.journal_dir().join("first.png");
        let second_path = db.journal_dir().join("second.png");
        std::fs::write(&first_path, b"first").unwrap();
        std::fs::write(&second_path, b"second").unwrap();

        let second = db
            .add_pending_screenshot("game-b", &second_path.to_string_lossy(), 640, 480, false)
            .unwrap();
        let first = db
            .add_pending_screenshot("game-a", &first_path.to_string_lossy(), 1920, 1080, true)
            .unwrap();
        let ghost = db
            .add_pending_screenshot("game-a", "journal/missing.png", 0, 0, false)
            .unwrap();
        assert_eq!(Path::new(&first.image_path), first_path);
        assert_eq!(
            (first.width, first.height, first.used_magpie),
            (1920, 1080, true)
        );

        let conn = db.connect().unwrap();
        let stored: String = conn
            .query_row(
                "SELECT image_path FROM pending_screenshots WHERE id = ?1",
                [&first.id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stored, "journal/first.png");
        conn.execute(
            "UPDATE pending_screenshots SET created_at = '2000-01-01T00:00:00Z' WHERE id = ?1",
            [&first.id],
        )
        .unwrap();

        let all = db.list_pending_screenshots(None).unwrap();
        assert_eq!(
            all.iter().map(|shot| &shot.id).collect::<Vec<_>>(),
            [&first.id, &second.id]
        );
        assert_eq!(Path::new(&all[0].image_path), first_path);
        let filtered = db.list_pending_screenshots(Some("game-b")).unwrap();
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].id, second.id);
        assert_eq!(db.count_pending_screenshots_for_game("game-a"), 1);
        assert_eq!(db.count_pending_screenshots_for_game("unknown"), 0);
        assert_eq!(
            db.delete_pending_screenshots(&[ghost.id], false).unwrap(),
            0
        );
        assert_eq!(
            db.delete_pending_screenshots(&[first.id.clone(), first.id], false)
                .unwrap(),
            1
        );
        assert!(db
            .list_pending_screenshots(Some("game-a"))
            .unwrap()
            .is_empty());
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn deleting_pending_screenshots_respects_file_flag_and_journal_references() {
        let dir = make_temp_dir("pending_delete");
        let db = Database::new(dir.clone()).unwrap();
        let game = db.save_game(make_game_input("截图", "playing")).unwrap();
        let kept_path = db.journal_dir().join("keep.png");
        let deleted_path = db.journal_dir().join("delete.png");
        let journal_path = db.journal_dir().join("journal.png");
        for path in [&kept_path, &deleted_path, &journal_path] {
            std::fs::write(path, b"screenshot").unwrap();
        }

        let kept = db
            .add_pending_screenshot(&game.id, &kept_path.to_string_lossy(), 0, 0, false)
            .unwrap();
        let deleted = db
            .add_pending_screenshot(&game.id, &deleted_path.to_string_lossy(), 0, 0, false)
            .unwrap();
        let journal = db
            .add_pending_screenshot(&game.id, &journal_path.to_string_lossy(), 0, 0, false)
            .unwrap();
        let entry = db
            .save_journal_entry(JournalEntryInput {
                id: None,
                game_id: game.id,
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
                    image_path: journal.image_path,
                    caption: String::new(),
                    spoiler: false,
                }],
            })
            .unwrap();

        assert_eq!(db.delete_pending_screenshots(&[kept.id], false).unwrap(), 1);
        assert_eq!(
            db.delete_pending_screenshots(&[deleted.id, journal.id], true)
                .unwrap(),
            2
        );
        assert!(kept_path.is_file());
        assert!(!deleted_path.exists());
        assert!(journal_path.is_file());
        db.connect()
            .unwrap()
            .execute(
                "UPDATE journal_images SET image_path = ?1 WHERE entry_id = ?2",
                params![journal_path.to_string_lossy(), entry.id],
            )
            .unwrap();
        db.cleanup_unused_journal_image(&journal_path.to_string_lossy())
            .unwrap();
        assert!(journal_path.is_file());
        assert!(db.list_pending_screenshots(None).unwrap().is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cleanup_unused_journal_image_preserves_pending_references() {
        let dir = make_temp_dir("pending_cleanup");
        let db = Database::new(dir.clone()).unwrap();
        let image = db.journal_dir().join("shared.png");
        std::fs::write(&image, b"shared screenshot").unwrap();
        let path = image.to_string_lossy();
        let first = db.add_pending_screenshot("a", &path, 0, 0, false).unwrap();
        let second = db.add_pending_screenshot("b", &path, 0, 0, false).unwrap();

        db.cleanup_unused_journal_image(&path).unwrap();
        assert!(image.is_file());
        assert_eq!(db.delete_pending_screenshots(&[first.id], true).unwrap(), 1);
        assert!(image.is_file());
        assert_eq!(
            db.delete_pending_screenshots(&[second.id], true).unwrap(),
            1
        );
        assert!(!image.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn silent_screenshot_mode_defaults_and_round_trips() {
        let dir = make_temp_dir("silent_mode");
        let db = Database::new(dir.clone()).unwrap();
        let settings = db.get_settings().unwrap();
        assert_eq!(settings.silent_screenshot_mode, "inbox");

        let mut old_settings = serde_json::to_value(settings).unwrap();
        old_settings
            .as_object_mut()
            .unwrap()
            .remove("silentScreenshotMode");
        let decoded: AppSettings = serde_json::from_value(old_settings).unwrap();
        assert_eq!(decoded.silent_screenshot_mode, "inbox");

        db.connect()
            .unwrap()
            .execute(
                "INSERT INTO settings (key, value) VALUES ('silent_screenshot_mode', 'invalid')",
                [],
            )
            .unwrap();
        assert_eq!(db.get_settings().unwrap().silent_screenshot_mode, "inbox");

        for (value, expected) in [
            ("instant", "instant"),
            ("inbox", "inbox"),
            ("invalid", "inbox"),
        ] {
            let saved = db
                .save_settings(
                    "",
                    "",
                    false,
                    false,
                    true,
                    "vndb",
                    "zh",
                    "slate",
                    "home",
                    "ask",
                    true,
                    "Ctrl+Alt+S",
                    "Ctrl+Alt+D",
                    "auto",
                    "jpg",
                    value,
                    true,
                )
                .unwrap();
            assert_eq!(saved.silent_screenshot_mode, expected);
        }
        let persisted: String = db
            .connect()
            .unwrap()
            .query_row(
                "SELECT value FROM settings WHERE key = 'silent_screenshot_mode'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(persisted, "inbox");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn completion_milestone_auto_creates_without_24h_duplicate() {
        let dir = make_temp_dir("milestone");
        let db = Database::new(dir.clone()).unwrap();
        let game = db.save_game(make_game_input("Summer Pockets", "playing")).unwrap();

        db.update_quick_fields(&game.id, Some("completed".to_string()), None, None, None, None, None)
            .unwrap();
        let entries = db.list_journal_entries(Some(&game.id)).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].entry_type, "milestone");
        assert_eq!(entries[0].title, "已通关");
        assert!(entries[0].content.contains("Summer Pockets"));

        // 切回 playing 再切回 completed，24 小时内不应重复生成通关里程碑
        db.update_quick_fields(&game.id, Some("playing".to_string()), None, None, None, None, None)
            .unwrap();
        db.update_quick_fields(&game.id, Some("completed".to_string()), None, None, None, None, None)
            .unwrap();
        let entries_after = db.list_journal_entries(Some(&game.id)).unwrap();
        assert_eq!(entries_after.len(), 1);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn journal_crud_and_image_cleanup() {
        let dir = make_temp_dir("crud");
        let db = Database::new(dir.clone()).unwrap();
        let game = db.save_game(make_game_input("Clannad", "playing")).unwrap();

        let img1 = db.journal_dir().join("shot1.png");
        let img2 = db.journal_dir().join("shot2.png");
        std::fs::write(&img1, b"png1").unwrap();
        std::fs::write(&img2, b"png2").unwrap();

        let saved = db
            .save_journal_entry(JournalEntryInput {
                id: None,
                game_id: game.id.clone(),
                entry_type: "note".to_string(),
                route: "古河渚线".to_string(),
                title: "渚线".to_string(),
                content: "名场面截图".to_string(),
                tags: vec!["泪目".to_string()],
                spoiler: true,
                session_duration_seconds: 1200,
                created_at: None,
                images: vec![
                    JournalImageInput {
                        id: None,
                        image_path: img1.to_string_lossy().to_string(),
                        caption: "第一张".to_string(),
                        spoiler: false,
                    },
                    JournalImageInput {
                        id: None,
                        image_path: img2.to_string_lossy().to_string(),
                        caption: "第二张".to_string(),
                        spoiler: true,
                    },
                ],
            })
            .unwrap();
        assert_eq!(saved.images.len(), 2);
        assert_eq!(saved.route, "古河渚线");

        // 更新时移出 img1，img1 应自动从本地清理
        let updated = db
            .save_journal_entry(JournalEntryInput {
                id: Some(saved.id.clone()),
                game_id: game.id.clone(),
                entry_type: "review".to_string(),
                route: "After Story".to_string(),
                title: "总评".to_string(),
                content: "写作人生".to_string(),
                tags: vec!["神回".to_string()],
                spoiler: false,
                session_duration_seconds: 1200,
                created_at: None,
                images: vec![JournalImageInput {
                    id: Some(saved.images[1].id.clone()),
                    image_path: saved.images[1].image_path.clone(),
                    caption: "保留".to_string(),
                    spoiler: true,
                }],
            })
            .unwrap();
        assert_eq!(updated.images.len(), 1);
        assert_eq!(updated.route, "After Story");
        assert!(!img1.exists());
        assert!(img2.exists());

        // 删除履历后 img2 也应清理
        db.delete_journal_entry(&updated.id).unwrap();
        assert!(!img2.exists());
        assert_eq!(db.list_journal_entries(None).unwrap().len(), 0);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn list_play_sessions_returns_more_than_thirty_and_hundred_records() {
        let dir = make_temp_dir("sessions_over_100");
        let db = Database::new(dir.clone()).unwrap();
        let game = db
            .save_game(make_game_input("长篇大作", "playing"))
            .unwrap();

        for idx in 0..105i64 {
            let start = DateTime::parse_from_rfc3339("2026-01-01T12:00:00Z").unwrap()
                + Duration::hours(idx * 2);
            let end = start + Duration::seconds(600);
            db.record_play_session(&game.id, &start.to_rfc3339(), &end.to_rfc3339(), 600)
                .unwrap();
        }

        let sessions = db.list_play_sessions(&game.id).unwrap();
        assert_eq!(sessions.len(), 105);
        let refreshed = db.get_game(&game.id).unwrap().unwrap();
        assert_eq!(refreshed.play_time_seconds, 105 * 600);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn list_daily_play_stats_splits_cross_midnight_in_local_timezone() {
        let plus8 = chrono::FixedOffset::east_opt(8 * 3600).unwrap();
        // 1) UTC 2026-12-10T15:30:00Z = 东八区 2026-12-10 23:30:00，持续 2.5 小时（9000 秒）
        //    应拆为 2026-12-10 1800 秒（30 分钟）与 2026-12-11 7200 秒（2 小时）
        // 2) UTC 2026-12-31T15:45:00Z = 东八区 2026-12-31 23:45:00，持续 1 小时（3600 秒）
        //    跨年应拆为 2026-12-31 900 秒与 2027-01-01 2700 秒
        let rows = vec![
            ("2026-12-10T15:30:00Z".to_string(), 9000),
            ("2026-12-31T15:45:00Z".to_string(), 3600),
        ];
        let stats = aggregate_daily_play_stats_in_tz(&rows, &plus8);
        assert_eq!(stats.len(), 4);
        assert_eq!(stats[0].date, "2026-12-10");
        assert_eq!(stats[0].duration_seconds, 1800);
        assert_eq!(stats[1].date, "2026-12-11");
        assert_eq!(stats[1].duration_seconds, 7200);
        assert_eq!(stats[2].date, "2026-12-31");
        assert_eq!(stats[2].duration_seconds, 900);
        assert_eq!(stats[3].date, "2027-01-01");
        assert_eq!(stats[3].duration_seconds, 2700);
    }

    #[test]
    fn delete_play_session_syncs_last_played_at() {
        let dir = make_temp_dir("delete_session_last_played");
        let db = Database::new(dir.clone()).unwrap();
        let game = db.save_game(make_game_input("测试作品", "unplayed")).unwrap();
        assert_eq!(game.last_played_at, None);

        // 先添加昨天记录，再补录今天记录
        let g1 = db
            .add_manual_play_session(
                &game.id,
                "2026-12-11T10:00:00Z",
                "2026-12-11T11:00:00Z",
                3600,
            )
            .unwrap();
        assert_eq!(g1.last_played_at.as_deref(), Some("2026-12-11T11:00:00Z"));

        let g2 = db
            .add_manual_play_session(
                &game.id,
                "2026-12-12T08:00:00Z",
                "2026-12-12T09:00:00Z",
                3600,
            )
            .unwrap();
        assert_eq!(g2.last_played_at.as_deref(), Some("2026-12-12T09:00:00Z"));

        let sessions = db.list_play_sessions(&game.id).unwrap();
        assert_eq!(sessions.len(), 2);
        let today_id = sessions[0].id;
        let yesterday_id = sessions[1].id;

        // 删除今天记录后，last_played_at 应回退到昨天记录的 ended_at
        let after_del_today = db.delete_play_session(today_id).unwrap();
        assert_eq!(after_del_today.play_time_seconds, 3600);
        assert_eq!(
            after_del_today.last_played_at.as_deref(),
            Some("2026-12-11T11:00:00Z")
        );

        // 再删掉仅剩的昨天记录，last_played_at 应清空为 None
        let after_del_all = db.delete_play_session(yesterday_id).unwrap();
        assert_eq!(after_del_all.play_time_seconds, 0);
        assert_eq!(after_del_all.last_played_at, None);

        let _ = std::fs::remove_dir_all(&dir);
    }
}

fn is_timestamp_later(candidate: &str, existing: &str) -> bool {
    match (
        DateTime::parse_from_rfc3339(candidate),
        DateTime::parse_from_rfc3339(existing),
    ) {
        (Ok(c), Ok(e)) => c.with_timezone(&Utc) > e.with_timezone(&Utc),
        _ => candidate > existing,
    }
}

fn pick_latest_timestamp(items: &[String]) -> Option<String> {
    let mut best: Option<&String> = None;
    for item in items {
        match best {
            None => best = Some(item),
            Some(cur) if is_timestamp_later(item, cur) => best = Some(item),
            _ => {}
        }
    }
    best.cloned()
}

/// 按目标时区的自然日边界拆分并聚合每日游玩时长（支持跨午夜/跨月/跨年且严格秒数守恒）
fn aggregate_daily_play_stats_in_tz<Tz: TimeZone>(
    rows: &[(String, i64)],
    tz: &Tz,
) -> Vec<DailyPlayStat> {
    let mut totals: BTreeMap<String, i64> = BTreeMap::new();

    for (started_at, duration_seconds) in rows {
        let total_sec = *duration_seconds;
        if total_sec <= 0 {
            continue;
        }
        let Ok(parsed) = DateTime::parse_from_rfc3339(started_at) else {
            if started_at.len() >= 10 {
                *totals.entry(started_at[..10].to_string()).or_insert(0) += total_sec;
            }
            continue;
        };

        let start_utc = parsed.with_timezone(&Utc);
        let end_utc = start_utc + Duration::seconds(total_sec);
        let mut cursor = start_utc;
        let mut prev_cum = 0i64;

        while cursor < end_utc {
            let local_cur = cursor.with_timezone(tz);
            let cur_date = local_cur.date_naive();
            let day_key = cur_date.format("%Y-%m-%d").to_string();

            let next_midnight_utc = cur_date
                .succ_opt()
                .and_then(|d| d.and_hms_opt(0, 0, 0))
                .and_then(|naive| tz.from_local_datetime(&naive).earliest())
                .map(|dt| dt.with_timezone(&Utc))
                .filter(|&dt| dt > cursor)
                .unwrap_or(end_utc);

            let seg_end = if next_midnight_utc < end_utc {
                next_midnight_utc
            } else {
                end_utc
            };

            let next_cum = if seg_end >= end_utc {
                total_sec
            } else {
                let elapsed_ms = (seg_end - start_utc).num_milliseconds();
                ((elapsed_ms as f64) / 1000.0).round() as i64
            };
            let seg_sec = (next_cum - prev_cum).max(0);
            if seg_sec > 0 {
                *totals.entry(day_key).or_insert(0) += seg_sec;
            }
            prev_cum = next_cum;
            cursor = seg_end;
        }
    }

    totals
        .into_iter()
        .map(|(date, duration_seconds)| DailyPlayStat {
            date,
            duration_seconds,
        })
        .collect()
}
