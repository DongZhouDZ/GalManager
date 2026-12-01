use crate::db::Database;
use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const BACKUP_FORMAT_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSaveEntry {
    pub game_id: String,
    pub title: String,
    pub original_save_dir: String,
    pub portable_save_dir: Option<String>,
    pub file_count: usize,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifest {
    pub format_version: u32,
    pub app_version: String,
    pub created_at: String,
    pub game_count: usize,
    pub cover_count: usize,
    pub has_database: bool,
    pub saves: Vec<BackupSaveEntry>,
    #[serde(default)]
    pub journal_entry_count: usize,
    #[serde(default)]
    pub journal_image_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportBackupSummary {
    pub output_path: String,
    pub game_count: usize,
    pub cover_count: usize,
    pub saves_exported: usize,
    pub saves_skipped: usize,
    pub total_bytes: u64,
    #[serde(default)]
    pub journal_image_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportBackupSummary {
    pub db_restored: bool,
    pub covers_restored: usize,
    pub saves_restored: usize,
    pub saves_fallback: usize,
    pub fallback_dir: Option<String>,
    pub cleared_paths: usize,
    #[serde(default)]
    pub journal_images_restored: usize,
}

fn normalize_slashes_lower(p: &str) -> String {
    p.replace('/', "\\").trim_end_matches('\\').to_lowercase()
}

/// 将位于系统用户目录（APPDATA / LOCALAPPDATA / USERPROFILE）下的路径转换为可跨机迁移的模板
fn to_portable_path(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let normalized = trimmed.replace('/', "\\");
    let lower = normalize_slashes_lower(&normalized);

    let candidates = ["APPDATA", "LOCALAPPDATA", "USERPROFILE"];
    for var in candidates {
        if let Ok(env_val) = std::env::var(var) {
            let env_norm = env_val.replace('/', "\\");
            let env_lower = normalize_slashes_lower(&env_norm);
            if env_lower.is_empty() {
                continue;
            }
            if lower == env_lower {
                return Some(format!("%{}%", var));
            }
            let prefix = format!("{}\\", env_lower);
            if lower.starts_with(&prefix) {
                let rel = &normalized[env_norm.trim_end_matches('\\').len()..];
                return Some(format!("%{}%{}", var, rel));
            }
        }
    }
    None
}

/// 将跨机路径模板或原始路径解析为当前机器可用的目标目录；若原盘符在新电脑不存在则返回 None
fn resolve_target_save_dir(original: &str, portable: Option<&str>) -> Option<PathBuf> {
    if let Some(tpl) = portable {
        for var in ["APPDATA", "LOCALAPPDATA", "USERPROFILE"] {
            let token = format!("%{}%", var);
            if let Some(rest) = tpl.strip_prefix(&token) {
                if let Ok(env_val) = std::env::var(var) {
                    let base = env_val.trim_end_matches(['\\', '/']);
                    let full = format!("{}{}", base, rest);
                    return Some(PathBuf::from(full));
                }
            }
        }
    }

    let orig_trimmed = original.trim();
    if orig_trimmed.is_empty() {
        return None;
    }
    let path = PathBuf::from(orig_trimmed);

    // 检查 Windows 盘符根目录是否存在（例如 D:\）
    let mut comps = path.components();
    match (comps.next(), comps.next()) {
        (Some(Component::Prefix(prefix)), Some(Component::RootDir)) => {
            let mut root = PathBuf::new();
            root.push(prefix.as_os_str());
            root.push(std::path::MAIN_SEPARATOR_STR);
            if !root.exists() {
                return None;
            }
            Some(path)
        }
        _ => Some(path),
    }
}

fn sanitize_folder_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.');
    if trimmed.is_empty() {
        "game".to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

fn add_dir_to_zip_with_filter<W: Write + std::io::Seek>(
    zip: &mut ZipWriter<W>,
    src_dir: &Path,
    zip_prefix: &str,
    options: SimpleFileOptions,
    skip_top_dir: Option<&str>,
) -> Result<(usize, u64), String> {
    let mut file_count = 0usize;
    let mut total_bytes = 0u64;
    let mut stack: Vec<(PathBuf, String)> = vec![(src_dir.to_path_buf(), String::new())];
    let mut buf = Vec::new();

    while let Some((cur_dir, rel_prefix)) = stack.pop() {
        let entries = std::fs::read_dir(&cur_dir)
            .map_err(|e| format!("读取目录失败 ({}): {}", cur_dir.display(), e))?;
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if rel_prefix.is_empty()
                && skip_top_dir
                    .map(|s| s.eq_ignore_ascii_case(&name))
                    .unwrap_or(false)
            {
                continue;
            }
            let next_rel = if rel_prefix.is_empty() {
                name
            } else {
                format!("{}/{}", rel_prefix, name)
            };

            if path.is_dir() {
                stack.push((path, next_rel));
            } else if path.is_file() {
                let archive_path = format!("{}/{}", zip_prefix.trim_end_matches('/'), next_rel);
                zip.start_file(&archive_path, options)
                    .map_err(|e| format!("写入压缩包条目失败 ({}): {}", archive_path, e))?;
                buf.clear();
                let mut f = File::open(&path)
                    .map_err(|e| format!("读取文件失败 ({}): {}", path.display(), e))?;
                let bytes = f
                    .read_to_end(&mut buf)
                    .map_err(|e| format!("读取文件失败 ({}): {}", path.display(), e))?;
                zip.write_all(&buf)
                    .map_err(|e| format!("写入压缩包失败: {}", e))?;
                file_count += 1;
                total_bytes += bytes as u64;
            }
        }
    }

    Ok((file_count, total_bytes))
}

fn add_dir_to_zip<W: Write + std::io::Seek>(
    zip: &mut ZipWriter<W>,
    src_dir: &Path,
    zip_prefix: &str,
    options: SimpleFileOptions,
) -> Result<(usize, u64), String> {
    add_dir_to_zip_with_filter(zip, src_dir, zip_prefix, options, None)
}

/// 一键导出备份包（galmanager.db 快照 + 可选 covers + 可选履历截图 + 可选全部已配置游戏存档）
pub fn export_backup(
    db: &Database,
    dest_zip: &Path,
    include_covers: bool,
    include_saves: bool,
    include_journal_images: bool,
) -> Result<ExportBackupSummary, String> {
    let data_dir = db.current_data_dir();
    let games = db.list_games().map_err(|e| format!("读取游戏库失败: {}", e))?;
    let journal_entry_count = db.count_journal_entries().unwrap_or(0);

    if let Some(parent) = dest_zip.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败: {}", e))?;
    }

    // 使用 SQLite VACUUM INTO 导出一致性数据库快照，避免热拷贝损坏
    let temp_snapshot = std::env::temp_dir().join(format!(
        "galmanager_snapshot_{}.db",
        uuid::Uuid::new_v4()
    ));
    if temp_snapshot.exists() {
        let _ = std::fs::remove_file(&temp_snapshot);
    }
    {
        let conn = db
            .connect()
            .map_err(|e| format!("打开数据库失败: {}", e))?;
        let escaped = temp_snapshot.to_string_lossy().replace('\'', "''");
        conn.execute(&format!("VACUUM INTO '{}'", escaped), [])
            .map_err(|e| format!("生成数据库一致性快照失败: {}", e))?;
    }

    let result = (|| -> Result<ExportBackupSummary, String> {
        let file = File::create(dest_zip)
            .map_err(|e| format!("创建备份文件失败: {}", e))?;
        let mut zip = ZipWriter::new(file);
        let options = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .unix_permissions(0o644);

        // 1. 写入数据库快照
        zip.start_file("data/galmanager.db", options)
            .map_err(|e| format!("写入数据库到压缩包失败: {}", e))?;
        let db_bytes = std::fs::read(&temp_snapshot)
            .map_err(|e| format!("读取数据库快照失败: {}", e))?;
        zip.write_all(&db_bytes)
            .map_err(|e| format!("写入数据库数据失败: {}", e))?;

        // 2. 可选写入本地封面缓存
        let covers_dir = data_dir.join("covers");
        let cover_count = if include_covers && covers_dir.is_dir() {
            let (cnt, _) = add_dir_to_zip(&mut zip, &covers_dir, "data/covers", options)?;
            cnt
        } else {
            0
        };

        // 2.5 可选写入游玩履历截图（跳过可自动重建的 thumbs/ 缩略图缓存目录以减小体积）
        let journal_dir = data_dir.join("journal");
        let journal_image_count = if include_journal_images && journal_dir.is_dir() {
            let (cnt, _) = add_dir_to_zip_with_filter(
                &mut zip,
                &journal_dir,
                "data/journal",
                options,
                Some("thumbs"),
            )?;
            cnt
        } else {
            0
        };

        // 3. 可选写入所有配置了 save_dir 且目录存在的游戏存档
        let mut save_entries: Vec<BackupSaveEntry> = Vec::new();
        let mut saves_skipped = 0usize;

        if include_saves {
            for g in &games {
                let save_str = g.save_dir.trim();
                if save_str.is_empty() {
                    continue;
                }
                let save_path = Path::new(save_str);
                if !save_path.is_dir() {
                    saves_skipped += 1;
                    continue;
                }
                let prefix = format!("saves/{}", g.id);
                let (file_count, total_bytes) =
                    add_dir_to_zip(&mut zip, save_path, &prefix, options)?;
                if file_count == 0 {
                    saves_skipped += 1;
                    continue;
                }
                save_entries.push(BackupSaveEntry {
                    game_id: g.id.clone(),
                    title: g.title.clone(),
                    original_save_dir: save_str.to_string(),
                    portable_save_dir: to_portable_path(save_str),
                    file_count,
                    total_bytes,
                });
            }
        }

        // 4. 写入 manifest.json
        let manifest = BackupManifest {
            format_version: BACKUP_FORMAT_VERSION,
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            created_at: Utc::now().to_rfc3339(),
            game_count: games.len(),
            cover_count,
            has_database: true,
            saves: save_entries,
            journal_entry_count,
            journal_image_count,
        };
        let manifest_json = serde_json::to_string_pretty(&manifest)
            .map_err(|e| format!("序列化备份清单失败: {}", e))?;
        zip.start_file("manifest.json", options)
            .map_err(|e| format!("写入备份清单失败: {}", e))?;
        zip.write_all(manifest_json.as_bytes())
            .map_err(|e| format!("写入备份清单数据失败: {}", e))?;

        zip.finish()
            .map_err(|e| format!("完成压缩包写入失败: {}", e))?;

        let total_bytes = std::fs::metadata(dest_zip).map(|m| m.len()).unwrap_or(0);
        Ok(ExportBackupSummary {
            output_path: dest_zip.to_string_lossy().to_string(),
            game_count: games.len(),
            cover_count,
            saves_exported: manifest.saves.len(),
            saves_skipped,
            total_bytes,
            journal_image_count,
        })
    })();

    let _ = std::fs::remove_file(&temp_snapshot);
    result
}

/// 预览备份包清单
pub fn inspect_backup(zip_path: &Path) -> Result<BackupManifest, String> {
    let file = File::open(zip_path).map_err(|e| format!("无法打开备份文件: {}", e))?;
    let mut archive =
        ZipArchive::new(file).map_err(|e| format!("无效的 ZIP 备份包: {}", e))?;

    let mut manifest_file = archive
        .by_name("manifest.json")
        .map_err(|_| "该压缩包不是有效的 GalManager 备份文件（缺少 manifest.json）".to_string())?;
    let mut raw = String::new();
    manifest_file
        .read_to_string(&mut raw)
        .map_err(|e| format!("读取备份清单失败: {}", e))?;

    let manifest: BackupManifest =
        serde_json::from_str(&raw).map_err(|e| format!("解析备份清单失败: {}", e))?;
    Ok(manifest)
}

/// 一键导入恢复备份包（自动适配跨机用户目录，找不到目标路径/文件时自动置空无效路径并兜底保留存档）
pub fn import_backup(
    db: &Database,
    zip_path: &Path,
    restore_db: bool,
    restore_saves: bool,
) -> Result<ImportBackupSummary, String> {
    if !restore_db && !restore_saves {
        return Err("请至少选择一项需要恢复的内容".to_string());
    }

    let manifest = inspect_backup(zip_path)?;
    let data_dir = db.current_data_dir();
    std::fs::create_dir_all(&data_dir).map_err(|e| format!("创建数据目录失败: {}", e))?;

    let file = File::open(zip_path).map_err(|e| format!("无法打开备份文件: {}", e))?;
    let mut archive =
        ZipArchive::new(file).map_err(|e| format!("无法读取 ZIP 备份包: {}", e))?;

    let mut db_restored = false;
    let mut covers_restored = 0usize;
    let mut journal_images_restored = 0usize;
    let mut saves_restored = 0usize;
    let mut saves_fallback = 0usize;
    let mut fallback_root_used = false;
    let fallback_root = data_dir.join("imported-saves");

    // 1. 恢复 GalManager 数据库、封面缓存与游玩履历截图
    if restore_db {
        if let Ok(mut db_entry) = archive.by_name("data/galmanager.db") {
            let target_db = data_dir.join("galmanager.db");
            if target_db.exists() {
                let bak = data_dir.join("galmanager.db.before-import.bak");
                let _ = std::fs::copy(&target_db, &bak);
            }
            // 清理可能残留的 WAL/SHM 文件，确保新数据库完整生效
            let _ = std::fs::remove_file(data_dir.join("galmanager.db-wal"));
            let _ = std::fs::remove_file(data_dir.join("galmanager.db-shm"));

            let mut out = File::create(&target_db)
                .map_err(|e| format!("写入数据库文件失败: {}", e))?;
            std::io::copy(&mut db_entry, &mut out)
                .map_err(|e| format!("解压数据库失败: {}", e))?;
            db_restored = true;
        }

        // 解压封面与履历截图
        let covers_dir = data_dir.join("covers");
        let journal_dir = data_dir.join("journal");
        std::fs::create_dir_all(&covers_dir).ok();
        std::fs::create_dir_all(&journal_dir).ok();
        for i in 0..archive.len() {
            let mut entry = archive
                .by_index(i)
                .map_err(|e| format!("读取压缩条目失败: {}", e))?;
            if entry.is_dir() {
                continue;
            }
            let Some(enclosed) = entry.enclosed_name() else {
                continue;
            };
            let rel_str = enclosed.to_string_lossy().replace('\\', "/");
            if let Some(sub) = rel_str.strip_prefix("data/covers/") {
                if sub.is_empty() {
                    continue;
                }
                let out_path = covers_dir.join(sub);
                if let Some(p) = out_path.parent() {
                    std::fs::create_dir_all(p).ok();
                }
                if let Ok(mut out) = File::create(&out_path) {
                    if std::io::copy(&mut entry, &mut out).is_ok() {
                        covers_restored += 1;
                    }
                }
            } else if let Some(sub) = rel_str.strip_prefix("data/journal/") {
                if sub.is_empty() {
                    continue;
                }
                let out_path = journal_dir.join(sub);
                if let Some(p) = out_path.parent() {
                    std::fs::create_dir_all(p).ok();
                }
                if let Ok(mut out) = File::create(&out_path) {
                    if std::io::copy(&mut entry, &mut out).is_ok() {
                        journal_images_restored += 1;
                    }
                }
            }
        }

        // 确保导入的老版本数据库完成增量表结构迁移
        db.init().map_err(|e| format!("校验导入后的数据库失败: {}", e))?;
    }

    // 2. 恢复游戏存档（记录 game_id -> 实际还原的 save_dir，用于同步更新数据库）
    let mut restored_save_dir_map: HashMap<String, Option<String>> = HashMap::new();
    if restore_saves && !manifest.saves.is_empty() {
        let mut save_targets: HashMap<String, (PathBuf, bool)> = HashMap::new();
        for entry in &manifest.saves {
            if let Some(resolved) =
                resolve_target_save_dir(&entry.original_save_dir, entry.portable_save_dir.as_deref())
            {
                if std::fs::create_dir_all(&resolved).is_ok() {
                    restored_save_dir_map.insert(
                        entry.game_id.clone(),
                        Some(resolved.to_string_lossy().to_string()),
                    );
                    save_targets.insert(entry.game_id.clone(), (resolved, false));
                    continue;
                }
            }
            // 原盘符不存在或无法创建：兜底解压到 GalManager data/imported-saves/<游戏名>/
            let fb_dir = fallback_root.join(sanitize_folder_name(&entry.title));
            std::fs::create_dir_all(&fb_dir).ok();
            fallback_root_used = true;
            restored_save_dir_map.insert(entry.game_id.clone(), None);
            save_targets.insert(entry.game_id.clone(), (fb_dir, true));
        }

        let mut touched_games: HashMap<String, bool> = HashMap::new();
        for i in 0..archive.len() {
            let mut entry = archive
                .by_index(i)
                .map_err(|e| format!("读取存档条目失败: {}", e))?;
            if entry.is_dir() {
                continue;
            }
            let Some(enclosed) = entry.enclosed_name() else {
                continue;
            };
            let rel_str = enclosed.to_string_lossy().replace('\\', "/");
            let Some(after_saves) = rel_str.strip_prefix("saves/") else {
                continue;
            };
            let Some((game_id, sub_rel)) = after_saves.split_once('/') else {
                continue;
            };
            if sub_rel.is_empty() {
                continue;
            }
            if let Some((target_dir, is_fallback)) = save_targets.get(game_id) {
                let out_path = target_dir.join(sub_rel);
                if let Some(p) = out_path.parent() {
                    std::fs::create_dir_all(p).ok();
                }
                if let Ok(mut out) = File::create(&out_path) {
                    if std::io::copy(&mut entry, &mut out).is_ok() {
                        touched_games.insert(game_id.to_string(), *is_fallback);
                    }
                }
            }
        }

        for (_, is_fb) in touched_games {
            if is_fb {
                saves_fallback += 1;
            } else {
                saves_restored += 1;
            }
        }
    }

    // 3. 清理异地无效路径（存在则沿用，找不到则自动置空，并回写跨机重映射后的 save_dir）
    let mut cleared_paths = 0usize;
    if db_restored {
        let conn = db
            .connect()
            .map_err(|e| format!("打开数据库清理路径失败: {}", e))?;

        let games = db.list_games().map_err(|e| e.to_string())?;
        for g in games {
            let mut new_exe = g.exe_path.clone();
            if g.launch_type != "steam" && !new_exe.trim().is_empty() && !Path::new(&new_exe).exists() {
                new_exe.clear();
                cleared_paths += 1;
            }

            let mut new_save = g.save_dir.clone();
            if let Some(mapped_opt) = restored_save_dir_map.get(&g.id) {
                match mapped_opt {
                    Some(mapped_path) => {
                        new_save = mapped_path.clone();
                    }
                    None => {
                        if !new_save.trim().is_empty() {
                            new_save.clear();
                            cleared_paths += 1;
                        }
                    }
                }
            } else if !new_save.trim().is_empty() && !Path::new(&new_save).exists() {
                new_save.clear();
                cleared_paths += 1;
            }

            if new_exe != g.exe_path || new_save != g.save_dir {
                let _ = conn.execute(
                    "UPDATE games SET exe_path = ?1, save_dir = ?2 WHERE id = ?3",
                    params![new_exe, new_save, g.id],
                );
            }
        }

        // 清理 settings 中无效的本机工具路径（le_path / magpie_path）
        for key in ["le_path", "magpie_path"] {
            let existing: Option<String> = conn
                .query_row("SELECT value FROM settings WHERE key = ?1", params![key], |r| {
                    r.get(0)
                })
                .ok();
            if let Some(val) = existing {
                if !val.trim().is_empty() && !Path::new(val.trim()).exists() {
                    let _ = conn.execute(
                        "UPDATE settings SET value = '' WHERE key = ?1",
                        params![key],
                    );
                    cleared_paths += 1;
                }
            }
        }
    }

    Ok(ImportBackupSummary {
        db_restored,
        covers_restored,
        saves_restored,
        saves_fallback,
        fallback_dir: if fallback_root_used {
            Some(fallback_root.to_string_lossy().to_string())
        } else {
            None
        },
        cleared_paths,
        journal_images_restored,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{GameInput, JournalEntryInput, JournalImageInput};

    #[test]
    fn legacy_manifest_deserializes_with_zero_journal_defaults() {
        let legacy_json = r#"{
            "formatVersion": 1,
            "appVersion": "0.1.8",
            "createdAt": "2026-10-01T12:00:00Z",
            "gameCount": 3,
            "coverCount": 2,
            "hasDatabase": true,
            "saves": []
        }"#;

        let parsed: BackupManifest = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(parsed.format_version, 1);
        assert_eq!(parsed.game_count, 3);
        assert_eq!(parsed.journal_entry_count, 0);
        assert_eq!(parsed.journal_image_count, 0);
    }

    #[test]
    fn export_and_import_backup_preserves_journal_entries_and_images() {
        let base = std::env::temp_dir().join(format!(
            "galmanager_backup_test_{}",
            uuid::Uuid::new_v4()
        ));
        let src_dir = base.join("src_data");
        let dst_dir = base.join("dst_data");
        let zip_path = base.join("backup.zip");
        std::fs::create_dir_all(&src_dir).unwrap();
        std::fs::create_dir_all(&dst_dir).unwrap();

        let src_db = Database::new(src_dir.clone()).unwrap();
        let game = src_db
            .save_game(GameInput {
                id: None,
                title: "ATRI".to_string(),
                original_title: String::new(),
                developer: "Frontwing".to_string(),
                release_date: "2020-06-19".to_string(),
                description: String::new(),
                cover_path: String::new(),
                background_path: String::new(),
                exe_path: String::new(),
                save_dir: String::new(),
                status: "completed".to_string(),
                rating: 9,
                tags: vec![],
                use_locale_emulator: false,
                le_profile: String::new(),
                use_magpie: false,
                launch_type: "local".to_string(),
                steam_app_id: String::new(),
                vndb_id: String::new(),
                bangumi_id: String::new(),
                nsfw: false,
                notes: String::new(),
            })
            .unwrap();

        let img_path = src_db.journal_dir().join("atri_cg.png");
        std::fs::write(&img_path, b"fake_png_bytes").unwrap();
        src_db
            .save_journal_entry(JournalEntryInput {
                id: None,
                game_id: game.id.clone(),
                entry_type: "note".to_string(),
                route: "TE".to_string(),
                title: "火箭结局".to_string(),
                content: "高性能萝卜子！".to_string(),
                tags: vec!["泪目".to_string()],
                spoiler: false,
                session_duration_seconds: 600,
                created_at: None,
                images: vec![JournalImageInput {
                    id: None,
                    image_path: img_path.to_string_lossy().to_string(),
                    caption: String::new(),
                    spoiler: false,
                }],
            })
            .unwrap();

        let exp = export_backup(&src_db, &zip_path, false, false, true).unwrap();
        assert_eq!(exp.journal_image_count, 1);

        let manifest = inspect_backup(&zip_path).unwrap();
        assert_eq!(manifest.journal_entry_count, 1);
        assert_eq!(manifest.journal_image_count, 1);

        let dst_db = Database::new(dst_dir.clone()).unwrap();
        let imp = import_backup(&dst_db, &zip_path, true, false).unwrap();
        assert!(imp.db_restored);
        assert_eq!(imp.journal_images_restored, 1);

        let restored_entries = dst_db.list_journal_entries(None).unwrap();
        assert_eq!(restored_entries.len(), 1);
        assert_eq!(restored_entries[0].title, "火箭结局");
        assert_eq!(restored_entries[0].images.len(), 1);
        assert!(Path::new(&restored_entries[0].images[0].image_path).is_file());

        let _ = std::fs::remove_dir_all(&base);
    }
}
