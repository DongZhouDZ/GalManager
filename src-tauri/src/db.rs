use crate::models::{AppSettings, Collection, DailyPlayStat, Game, GameInput, PlaySession};
use chrono::Utc;
use rusqlite::{params, Connection, Result};
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use uuid::Uuid;

pub struct Database {
    data_dir: RwLock<PathBuf>,
}

impl Database {
    pub fn new(data_dir: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(&data_dir).ok();
        std::fs::create_dir_all(data_dir.join("covers")).ok();
        let db = Self {
            data_dir: RwLock::new(data_dir),
        };
        db.init()?;
        Ok(db)
    }

    pub fn current_data_dir(&self) -> PathBuf {
        self.data_dir.read().unwrap().clone()
    }

    pub fn switch_data_dir(&self, new_dir: PathBuf) -> Result<()> {
        std::fs::create_dir_all(&new_dir).ok();
        std::fs::create_dir_all(new_dir.join("covers")).ok();
        {
            let mut guard = self.data_dir.write().unwrap();
            *guard = new_dir;
        }
        self.init()?;
        Ok(())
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
            ",
        )?;

        // 兼容旧版数据库自动增量迁移字段
        let migrations = [
            "ALTER TABLE games ADD COLUMN use_magpie INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE games ADD COLUMN launch_type TEXT NOT NULL DEFAULT 'local'",
            "ALTER TABLE games ADD COLUMN steam_app_id TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE games ADD COLUMN reina_id INTEGER",
            "ALTER TABLE game_collections ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0",
        ];
        for sql in migrations {
            let _ = conn.execute(sql, []);
        }

        Ok(())
    }

    pub fn covers_dir(&self) -> PathBuf {
        self.current_data_dir().join("covers")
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
        let conn = self.connect()?;
        conn.execute("DELETE FROM game_collections WHERE game_id = ?1", params![id])?;
        conn.execute("DELETE FROM play_sessions WHERE game_id = ?1", params![id])?;
        conn.execute("DELETE FROM games WHERE id = ?1", params![id])?;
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
        if let Some(s) = status {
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
        let conn = self.connect()?;
        conn.execute(
            "INSERT INTO play_sessions (game_id, started_at, ended_at, duration_seconds)
             VALUES (?1, ?2, ?3, ?4)",
            params![game_id, started_at, ended_at, duration_seconds],
        )?;
        conn.execute(
            "UPDATE games
             SET play_time_seconds = play_time_seconds + ?1,
                 last_played_at = ?2,
                 status = CASE WHEN status = 'unplayed' THEN 'playing' ELSE status END
             WHERE id = ?3",
            params![duration_seconds, ended_at, game_id],
        )?;
        let total: i64 = conn.query_row(
            "SELECT play_time_seconds FROM games WHERE id = ?1",
            params![game_id],
            |row| row.get(0),
        )?;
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
        tx.execute(
            "UPDATE games
             SET play_time_seconds = play_time_seconds + ?1,
                 last_played_at = CASE
                     WHEN last_played_at IS NULL OR ?2 > last_played_at THEN ?2
                     ELSE last_played_at
                 END
             WHERE id = ?3",
            params![duration_seconds, ended_at, game_id],
        )?;
        tx.commit()?;
        Ok(self.get_game(game_id)?.expect("Game must exist"))
    }

    pub fn delete_play_session(&self, session_id: i64) -> Result<Game> {
        let mut conn = self.connect()?;
        let tx = conn.transaction()?;
        let (game_id, duration): (String, i64) = tx.query_row(
            "SELECT game_id, duration_seconds FROM play_sessions WHERE id = ?1",
            params![session_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        tx.execute("DELETE FROM play_sessions WHERE id = ?1", params![session_id])?;
        tx.execute(
            "UPDATE games
             SET play_time_seconds = MAX(0, play_time_seconds - ?1)
             WHERE id = ?2",
            params![duration, game_id],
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
             ORDER BY started_at DESC
             LIMIT 30",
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
             ORDER BY started_at ASC",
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
            "SELECT substr(started_at, 1, 10) AS day, SUM(duration_seconds) AS total
             FROM play_sessions
             GROUP BY day
             ORDER BY day ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(DailyPlayStat {
                date: row.get(0)?,
                duration_seconds: row.get(1)?,
            })
        })?;
        let mut stats = Vec::new();
        for item in rows {
            stats.push(item?);
        }
        Ok(stats)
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
        })
    }

    pub fn update_game_titles(
        &self,
        id: &str,
        title: &str,
        original_title: &str,
    ) -> Result<Game> {
        let conn = self.connect()?;
        conn.execute(
            "UPDATE games SET title = ?1, original_title = ?2 WHERE id = ?3",
            params![title, original_title, id],
        )?;
        Ok(self.get_game(id)?.expect("Updated game must exist"))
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
}
