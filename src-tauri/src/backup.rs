use crate::{TempFile, db::Database};
use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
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
    #[serde(default)]
    pub resolved_target_dir: String,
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
pub struct FailedSaveItem {
    pub game_id: String,
    pub title: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportBackupSummary {
    pub db_restored: bool,
    #[serde(default)]
    pub failed_saves: Vec<FailedSaveItem>,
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
                let rel = normalized.get(env_norm.trim_end_matches('\\').len()..)?;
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
                    let base = PathBuf::from(env_val);
                    if rest.is_empty() {
                        return Some(base);
                    }
                    if let Some(relative) = rest.strip_prefix(['\\', '/']) {
                        if let Ok(relative) = safe_relative(&relative.replace('\\', "/")) {
                            return Some(base.join(relative));
                        }
                    }
                    return None;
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
    excluded: &[PathBuf],
) -> Result<(usize, u64), String> {
    let mut file_count = 0usize;
    let mut total_bytes = 0u64;
    let mut stack: Vec<(PathBuf, String)> = vec![(src_dir.to_path_buf(), String::new())];


    while let Some((cur_dir, rel_prefix)) = stack.pop() {
        let entries = std::fs::read_dir(&cur_dir)
            .map_err(|e| format!("读取目录失败 ({}): {}", cur_dir.display(), e))?;
        for entry in entries {
            let entry = entry.map_err(|e| format!("读取目录条目失败: {}", e))?;
            let path = entry.path();
            if excluded.iter().any(|p| p.file_name() == path.file_name())
                && path.canonicalize().is_ok_and(|p| excluded.contains(&p))
            {
                continue;
            }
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
                let mut f = File::open(&path)
                    .map_err(|e| format!("读取文件失败 ({}): {}", path.display(), e))?;
                let bytes = std::io::copy(&mut f, zip)
                    .map_err(|e| format!("写入压缩包失败 ({}): {}", path.display(), e))?;
                file_count += 1;
                total_bytes += bytes;
            }
        }
    }

    Ok((file_count, total_bytes))
}

/// 一键导出备份包（galmanager.db 快照 + 可选 covers + 可选履历截图 + 可选全部已配置游戏存档）
pub fn export_backup(
    db: &Database,
    dest_zip: &Path,
    include_covers: bool,
    include_saves: bool,
    include_journal_images: bool,
) -> Result<ExportBackupSummary, String> {
    let _operation = db.directory_operation.lock().map_err(|_| "数据目录正忙")?;
    let data_dir = db.current_data_dir();
    let games = db
        .list_games()
        .map_err(|e| format!("读取游戏库失败: {}", e))?;
    let journal_entry_count = db
        .count_journal_entries()
        .map_err(|e| format!("读取履历数量失败: {}", e))?;

    if let Some(parent) = dest_zip.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败: {}", e))?;
    }

    let snapshot =
        TempFile::new(&std::env::temp_dir()).map_err(|e| format!("创建临时快照失败: {}", e))?;
    db.snapshot(&snapshot.0)?;
    let tmp = TempFile::new(dest_zip.parent().unwrap_or(Path::new(".")))
        .map_err(|e| format!("创建临时备份失败: {}", e))?;
    let excluded = [&tmp.0, &snapshot.0, dest_zip]
        .into_iter()
        .filter_map(|p| p.canonicalize().ok())
        .collect::<Vec<_>>();
    {
        let file = File::create(&tmp.0).map_err(|e| format!("创建备份文件失败: {}", e))?;
        let mut zip = ZipWriter::new(file);
        let options = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .unix_permissions(0o644);

        // 1. 写入数据库快照
        zip.start_file("data/galmanager.db", options)
            .map_err(|e| format!("写入数据库到压缩包失败: {}", e))?;
        let db_bytes =
            std::fs::read(&snapshot.0).map_err(|e| format!("读取数据库快照失败: {}", e))?;
        zip.write_all(&db_bytes)
            .map_err(|e| format!("写入数据库数据失败: {}", e))?;

        // 2. 可选写入本地封面缓存
        let covers_dir = data_dir.join("covers");
        let cover_count = if include_covers && covers_dir.is_dir() {
            let (cnt, _) = add_dir_to_zip_with_filter(
                &mut zip,
                &covers_dir,
                "data/covers",
                options,
                None,
                &excluded,
            )?;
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
                &excluded,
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
                let (file_count, total_bytes) = add_dir_to_zip_with_filter(
                    &mut zip, save_path, &prefix, options, None, &excluded,
                )?;
                if file_count == 0 {
                    saves_skipped += 1;
                    continue;
                }
                save_entries.push(BackupSaveEntry {
                    game_id: g.id.clone(),
                    title: g.title.clone(),
                    original_save_dir: save_str.to_string(),
                    resolved_target_dir: save_str.to_string(),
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

        let output = zip
            .finish()
            .map_err(|e| format!("完成压缩包写入失败: {}", e))?;

        output
            .sync_all()
            .map_err(|e| format!("备份刷盘失败: {}", e))?;
        let total_bytes = output
            .metadata()
            .map_err(|e| format!("读取备份大小失败: {}", e))?
            .len();
        drop(output);
        fs::rename(&tmp.0, dest_zip).map_err(|e| format!("替换备份文件失败: {}", e))?;
        Ok(ExportBackupSummary {
            output_path: dest_zip.to_string_lossy().to_string(),
            game_count: games.len(),
            cover_count,
            saves_exported: manifest.saves.len(),
            saves_skipped,
            total_bytes,
            journal_image_count,
        })
    }
}

fn open_archive(path: &Path) -> Result<ZipArchive<File>, String> {
    ZipArchive::new(File::open(path).map_err(|e| format!("无法打开备份文件: {}", e))?)
        .map_err(|e| format!("无效的 ZIP 备份包: {}", e))
}

fn save_target(entry: &BackupSaveEntry, data_dir: &Path) -> Result<(PathBuf, bool), String> {
    if let Some(path) =
        resolve_target_save_dir(&entry.original_save_dir, entry.portable_save_dir.as_deref())
    {
        let path = checked_save_path(&path)?;
        let writable_parent = path
            .parent()
            .and_then(|parent| parent.ancestors().find(|p| p.exists()))
            .is_some_and(|parent| parent.is_dir() && TempFile::new(parent).is_ok());
        if writable_parent && (!path.exists() || path.is_dir()) {
            return Ok((path, false));
        }
    }
    let base_name = sanitize_folder_name(&entry.title);
    let short_id: String = entry
        .game_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect();
    let folder_name = if short_id.is_empty() {
        base_name
    } else {
        format!("{}_{}", base_name, short_id)
    };
    let folder = safe_relative(&folder_name)?;
    let target = checked_save_path(&data_dir.join("imported-saves").join(folder))?;
    Ok((target, true))
}

pub fn inspect_backup(zip_path: &Path, data_dir: &Path) -> Result<BackupManifest, String> {
    let mut archive = open_archive(zip_path)?;
    for name in archive.file_names() {
        checked_archive_name(name)?;
    }
    let mut manifest = read_manifest(&mut archive)?;
    for entry in &mut manifest.saves {
        let (target, _) = save_target(entry, data_dir)?;
        entry.resolved_target_dir = target.to_string_lossy().into_owned();
    }
    Ok(manifest)
}

fn read_manifest(archive: &mut ZipArchive<File>) -> Result<BackupManifest, String> {
    let mut manifest_file = archive
        .by_name("manifest.json")
        .map_err(|_| "该压缩包不是有效的 GalManager 备份文件（缺少 manifest.json）".to_string())?;
    let mut raw = String::new();
    manifest_file
        .read_to_string(&mut raw)
        .map_err(|e| format!("读取备份清单失败: {}", e))?;

    serde_json::from_str(&raw).map_err(|e| format!("解析备份清单失败: {}", e))
}

struct StageDir(PathBuf);

impl StageDir {
    fn new(parent: &Path) -> Result<Self, String> {
        let path = parent.join(format!(".galmanager-{}.tmp", uuid::Uuid::new_v4()));
        fs::create_dir(&path).map_err(|e| format!("创建临时恢复目录失败: {}", e))?;
        Ok(Self(path))
    }

    fn keep(mut self) -> PathBuf {
        std::mem::take(&mut self.0)
    }
}

impl Drop for StageDir {
    fn drop(&mut self) {
        if !self.0.as_os_str().is_empty() {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}

fn checked_archive_name(raw: &str) -> Result<String, String> {
    let name = raw.replace('\\', "/");
    safe_relative(name.strip_suffix('/').unwrap_or(&name))?;
    Ok(name)
}

fn safe_relative(raw: &str) -> Result<PathBuf, String> {
    let mut result = PathBuf::new();
    for part in raw.split('/') {
        let mut components = Path::new(part).components();
        let device = part
            .split('.')
            .next()
            .unwrap_or("")
            .trim_end()
            .to_ascii_uppercase();
        let reserved = matches!(
            device.as_str(),
            "CON" | "NUL" | "AUX" | "PRN" | "CONIN$" | "CONOUT$"
        ) || ["COM", "LPT"].iter().any(|prefix| {
            device.strip_prefix(prefix).is_some_and(|n| {
                matches!(
                    n,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        });
        if !matches!(components.next(), Some(Component::Normal(_)))
            || components.next().is_some()
            || part.ends_with(['.', ' '])
            || part.contains(['\\', ':', '\0'])
            || reserved
        {
            return Err(format!("备份包含越界或无效的相对路径: {}", raw));
        }
        result.push(part);
    }
    Ok(result)
}

pub(crate) fn reject_link(path: &Path) -> Result<(), String> {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(format!("检查恢复路径失败 ({}): {}", path.display(), e)),
    };
    #[cfg(windows)]
    let linked = {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    };
    #[cfg(not(windows))]
    let linked = meta.is_symlink();
    if linked {
        return Err(format!("恢复路径含有链接或重解析点: {}", path.display()));
    }
    Ok(())
}

fn reject_link_chain(path: &Path) -> Result<(), String> {
    let chain: Vec<_> = path.ancestors().collect();
    for component in chain.into_iter().rev() {
        reject_link(component)?;
    }
    Ok(())
}

fn checked_save_path(path: &Path) -> Result<PathBuf, String> {
    if path.components().any(|c| c == Component::ParentDir) {
        return Err("存档目标路径无效".into());
    }
    let absolute = std::path::absolute(path).map_err(|e| format!("解析存档目录失败: {}", e))?;
    reject_link_chain(&absolute)?;
    Ok(absolute)
}

fn checked_output(root: &Path, rel: &Path) -> Result<PathBuf, String> {
    let root = std::path::absolute(root).map_err(|e| format!("解析恢复根目录失败: {}", e))?;
    reject_link_chain(&root)?;
    fs::create_dir_all(&root).map_err(|e| format!("创建恢复根目录失败: {}", e))?;
    let root = root
        .canonicalize()
        .map_err(|e| format!("解析恢复根目录失败: {}", e))?;
    let mut target = root.clone();
    let mut parts = rel.components().peekable();
    while let Some(part) = parts.next() {
        let Component::Normal(name) = part else {
            return Err("恢复条目路径越界".into());
        };
        target.push(name);
        reject_link(&target)?;
        if parts.peek().is_some() {
            fs::create_dir_all(&target).map_err(|e| format!("创建恢复子目录失败: {}", e))?;
        }
    }
    let parent = target
        .parent()
        .ok_or("恢复路径无效")?
        .canonicalize()
        .map_err(|e| format!("解析恢复路径失败: {}", e))?;
    if !parent.starts_with(&root) || target == root {
        return Err("恢复目标不在预期目录内".into());
    }
    Ok(target)
}

fn write_entry(reader: &mut impl Read, root: &Path, rel: &Path) -> Result<u64, String> {
    let target = checked_output(root, rel)?;
    let mut out = File::create_new(&target)
        .map_err(|e| format!("创建恢复文件失败 ({}): {}", target.display(), e))?;
    let bytes = std::io::copy(reader, &mut out).map_err(|e| format!("解压文件失败: {}", e))?;
    out.sync_all()
        .map_err(|e| format!("恢复文件刷盘失败: {}", e))?;
    Ok(bytes)
}

// 旧备份按文件覆盖。为共享存档目录保留包外文件，再一次性切换整个目录。
fn preserve_other_saves(original: &Path, staged: &Path) -> Result<(), String> {
    for entry in fs::read_dir(original).map_err(|e| format!("读取原存档目录失败: {}", e))?
    {
        let entry = entry.map_err(|e| format!("读取原存档条目失败: {}", e))?;
        let from = entry.path();
        let to = staged.join(entry.file_name());
        reject_link(&from)?;
        if entry
            .file_type()
            .map_err(|e| format!("读取原存档属性失败: {}", e))?
            .is_dir()
        {
            fs::create_dir_all(&to).map_err(|e| format!("保留原存档目录失败: {}", e))?;
            preserve_other_saves(&from, &to)?;
        } else if !to
            .try_exists()
            .map_err(|e| format!("检查存档文件失败: {}", e))?
        {
            fs::hard_link(&from, &to)
                .or_else(|_| fs::copy(&from, &to).map(|_| ()))
                .map_err(|e| format!("保留原存档文件失败: {}", e))?;
        } else if !to.is_file() {
            return Err(format!("存档文件与目录冲突: {}", from.display()));
        }
    }
    Ok(())
}

fn restore_save(
    archive: &mut ZipArchive<File>,
    game: &BackupSaveEntry,
    entries: &[(usize, PathBuf)],
    target: &Path,
    data_dir: &Path,
) -> Result<(), String> {
    if entries.is_empty() || entries.len() != game.file_count {
        return Err("存档文件数量与备份清单不符".into());
    }
    let target = checked_save_path(target)?;
    let parent = target.parent().ok_or("无效的存档根目录")?;
    fs::create_dir_all(parent).map_err(|e| format!("创建存档上级目录失败: {}", e))?;
    let target = parent
        .canonicalize()
        .map_err(|e| format!("解析存档上级目录失败: {}", e))?
        .join(target.file_name().ok_or("无效的存档目录")?);
    let data = data_dir
        .canonicalize()
        .map_err(|e| format!("解析数据目录失败: {}", e))?;
    let overlaps_data_dir = {
        #[cfg(windows)]
        {
            let norm = |p: &Path| {
                p.to_string_lossy()
                    .replace('\\', "/")
                    .trim_end_matches('/')
                    .to_ascii_lowercase()
            };
            let d = norm(&data);
            let t = norm(&target);
            d == t || d.starts_with(&format!("{}/", t))
        }
        #[cfg(not(windows))]
        {
            data.starts_with(&target)
        }
    };
    if overlaps_data_dir || (target.exists() && !target.is_dir()) {
        return Err("存档路径与数据目录冲突或不是目录".into());
    }
    let stage = StageDir::new(parent)?;
    let mut size = 0;
    for (index, rel) in entries {
        let mut entry = archive
            .by_index(*index)
            .map_err(|e| format!("读取存档条目失败: {}", e))?;
        size += write_entry(&mut entry, &stage.0, rel)?;
    }
    if size != game.total_bytes {
        return Err("存档总大小与备份清单不符".into());
    }
    let previous = parent.join(format!(".galmanager-{}.old", uuid::Uuid::new_v4()));
    reject_link_chain(&target)?;
    let existed = target
        .try_exists()
        .map_err(|e| format!("检查原存档失败: {}", e))?;
    if existed {
        preserve_other_saves(&target, &stage.0)?;
        fs::rename(&target, &previous).map_err(|e| format!("暂存原存档失败: {}", e))?;
    }
    if let Err(e) = fs::rename(&stage.0, &target) {
        if existed {
            fs::rename(&previous, &target).map_err(|rollback| {
                format!(
                    "存档替换失败 ({})，回滚失败 ({})，原存档保存在 {}",
                    e,
                    rollback,
                    previous.display()
                )
            })?;
        }
        return Err(format!("替换存档失败: {}", e));
    }
    if existed {
        fs::remove_dir_all(&previous)
            .map_err(|e| format!("存档已还原，清理旧目录 {} 失败: {}", previous.display(), e))?;
    }
    Ok(())
}

fn replace_backup_files(
    data_dir: &Path,
    targets: &[(&str, PathBuf, PathBuf)],
    candidate: &Path,
    current: &Path,
) -> Result<(), String> {
    let undo = StageDir::new(data_dir)?;
    let mut replaced = Vec::new();
    let result = (|| {
        for (index, (_, staged, target)) in targets.iter().enumerate() {
            reject_link_chain(target)?;
            let previous = match fs::symlink_metadata(target) {
                Ok(meta) if meta.is_file() => {
                    let previous = undo.0.join(index.to_string());
                    fs::rename(target, &previous).map_err(|e| {
                        format!("暂存原媒体文件失败 ({}): {}", target.display(), e)
                    })?;
                    Some(previous)
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                _ => return Err(format!("无法替换媒体路径: {}", target.display())),
            };
            let replacement = fs::rename(staged, target);
            if previous.is_some() || replacement.is_ok() {
                replaced.push((target, previous));
            }
            replacement.map_err(|e| format!("恢复媒体文件失败 ({}): {}", target.display(), e))?;
        }
        fs::rename(candidate, current).map_err(|e| format!("替换数据库失败: {}", e))
    })();

    if let Err(error) = result {
        let mut failures = Vec::new();
        for (target, previous) in replaced.into_iter().rev() {
            let rollback = reject_link_chain(target).and_then(|()| {
                match previous {
                    Some(previous) => fs::rename(previous, target),
                    None => fs::remove_file(target),
                }
                .map_err(|e| format!("{}: {}", target.display(), e))
            });
            if let Err(error) = rollback {
                failures.push(error);
            }
        }
        if !failures.is_empty() {
            return Err(format!(
                "{}，媒体回滚失败 ({})，备份目录: {}",
                error,
                failures.join("；"),
                undo.keep().display()
            ));
        }
        return Err(error);
    }
    Ok(())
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

    let _operation = db.directory_operation.lock().map_err(|_| "数据目录正忙")?;
    let data_dir = db.current_data_dir();
    let mut archive = open_archive(zip_path)?;
    let manifest = read_manifest(&mut archive)?;
    let mut media = Vec::new();
    let mut saves: HashMap<String, Vec<(usize, PathBuf)>> = HashMap::new();
    // 从原始 ZIP 名称分离前缀；在任何写入前验证所有条目，包括目录与未选中的存档。
    for (index, raw) in archive.file_names().enumerate() {
        let name = checked_archive_name(raw)?;
        for prefix in ["data/covers/", "data/journal/", "saves/"] {
            if let Some(rest) = name.strip_prefix(prefix) {
                if rest.is_empty() {
                    break;
                }
                let rel = safe_relative(rest.strip_suffix('/').unwrap_or(rest))?;
                if !name.ends_with('/') {
                    if prefix == "saves/" {
                        let (id, sub) = rest.split_once('/').ok_or("存档条目缺少相对路径")?;
                        saves
                            .entry(id.into())
                            .or_default()
                            .push((index, safe_relative(sub)?));
                    } else {
                        media.push((
                            index,
                            if prefix == "data/covers/" {
                                "covers"
                            } else {
                                "journal"
                            },
                            rel,
                        ));
                    }
                }
                break;
            }
        }
    }

    let mut covers_restored = 0;
    let mut journal_images_restored = 0;
    let mut db_restored = false;
    if restore_db {
        reject_link_chain(&std::path::absolute(&data_dir).map_err(|e| e.to_string())?)?;
        let stage = StageDir::new(&data_dir)?;
        let candidate = stage.0.join("galmanager.db");
        {
            let mut entry = archive
                .by_name("data/galmanager.db")
                .map_err(|e| format!("读取备份数据库失败: {}", e))?;
            write_entry(&mut entry, &stage.0, Path::new("galmanager.db"))?;
        }
        Database::validate_file(&candidate)?;
        let prepared =
            Database::new(stage.0.clone()).map_err(|e| format!("初始化备份数据库失败: {}", e))?;
        prepared
            .list_games()
            .map_err(|e| format!("读取备份作品失败: {}", e))?;
        for (index, folder, rel) in &media {
            let mut entry = archive
                .by_index(*index)
                .map_err(|e| format!("读取媒体条目失败: {}", e))?;
            write_entry(&mut entry, &stage.0.join(folder), rel)?;
        }

        let targets = media
            .into_iter()
            .map(|(_, folder, rel)| {
                let target = checked_output(&data_dir.join(folder), &rel)?;
                Ok((folder, stage.0.join(folder).join(rel), target))
            })
            .collect::<Result<Vec<_>, String>>()?;
        let current = data_dir.join("galmanager.db");
        reject_link(&current)?;
        if current
            .try_exists()
            .map_err(|e| format!("检查当前数据库失败: {}", e))?
        {
            let bak = TempFile::new(&data_dir).map_err(|e| format!("创建原库备份失败: {}", e))?;
            db.snapshot(&bak.0)?;
            fs::rename(&bak.0, data_dir.join("galmanager.db.before-import.bak"))
                .map_err(|e| format!("保存原库备份失败: {}", e))?;
        }
        crate::ensure_no_database_sidecars(&data_dir)?;
        replace_backup_files(&data_dir, &targets, &candidate, &current)?;
        covers_restored = targets.iter().filter(|(folder, _, _)| *folder == "covers").count();
        journal_images_restored = targets.len() - covers_restored;
        db_restored = true;
    }

    let fallback_root = data_dir.join("imported-saves");
    let mut saves_restored = 0;
    let mut saves_fallback = 0;
    let mut failed_saves = Vec::new();
    let mut restored_save_dir_map = HashMap::new();
    if restore_saves {
        for game in &manifest.saves {
            let entries = saves
                .get(&game.game_id)
                .map(Vec::as_slice)
                .unwrap_or_default();
            let result = save_target(game, &data_dir).and_then(|(target, fallback)| {
                restore_save(&mut archive, game, entries, &target, &data_dir)?;
                Ok((target, fallback))
            });
            match result {
                Ok((target, fallback)) => {
                    if fallback {
                        saves_fallback += 1;
                    } else {
                        saves_restored += 1;
                    }
                    restored_save_dir_map.insert(
                        game.game_id.clone(),
                        (!fallback).then(|| target.to_string_lossy().into_owned()),
                    );
                }
                Err(reason) => failed_saves.push(FailedSaveItem {
                    game_id: game.game_id.clone(),
                    title: game.title.clone(),
                    reason,
                }),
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
                conn.execute(
                    "UPDATE games SET exe_path = ?1, save_dir = ?2 WHERE id = ?3",
                    params![new_exe, new_save, g.id],
                )
                .map_err(|e| format!("更新恢复后的作品路径失败: {}", e))?;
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
        failed_saves,
        fallback_dir: if saves_fallback > 0 {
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

    fn test_archive(path: &Path, saves: serde_json::Value, entries: &[(&str, &[u8])]) {
        let mut zip = ZipWriter::new(File::create(path).unwrap());
        let options = SimpleFileOptions::default();
        zip.start_file("manifest.json", options).unwrap();
        let manifest = serde_json::json!({"formatVersion":1, "appVersion":"0.1.8",
            "createdAt":"", "gameCount":0, "coverCount":0, "hasDatabase":true, "saves":saves});
        zip.write_all(manifest.to_string().as_bytes()).unwrap();
        for &(name, data) in entries {
            zip.start_file(name, options).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
    }

    #[test]
    fn rejects_traversal_after_archive_prefix() {
        let tmp = StageDir::new(&std::env::temp_dir()).unwrap();
        let db = Database::new(tmp.0.join("data")).unwrap();
        let zip = tmp.0.join("backup.zip");
        for name in [
            "data/covers/../escape",
            "data/journal/a/../../escape",
            "saves/id/../else/file",
            "saves/id/C:/outside",
            "data/covers//outside",
            r"saves/id/..\escape",
        ] {
            test_archive(&zip, serde_json::json!([]), &[(name, b"x")]);
            assert!(
                import_backup(&db, &zip, true, true)
                    .unwrap_err()
                    .contains("路径"),
                "{name}"
            );
        }
        assert!(!tmp.0.join("data/escape").exists());
    }

    #[test]
    fn inspect_rejects_unsafe_zip_entries() {
        let tmp = StageDir::new(&std::env::temp_dir()).unwrap();
        let zip = tmp.0.join("backup.zip");
        for name in ["data/covers/../escape", "ignored/../../escape/", r"..\escape"] {
            test_archive(&zip, serde_json::json!([]), &[(name, b"x")]);
            let error = inspect_backup(&zip, &tmp.0).unwrap_err();
            assert!(error.contains("越界"), "{name}: {error}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn save_restore_rejects_junction_targets_and_ancestors() {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        let tmp = StageDir::new(&std::env::temp_dir()).unwrap();
        let db = Database::new(tmp.0.join("data")).unwrap();
        let outside = tmp.0.join("outside");
        let junction = tmp.0.join("junction");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("slot"), b"original").unwrap();
        let output = Command::new("cmd")
            .args(["/D", "/C", "mklink", "/J"])
            .arg(&junction)
            .arg(&outside)
            .creation_flags(0x08000000)
            .output()
            .unwrap();
        assert!(output.status.success(), "{output:?}");

        let zip = tmp.0.join("backup.zip");
        for target in [junction.clone(), junction.join("missing").join("save")] {
            let saves = serde_json::json!([{"gameId":"g","title":"game","originalSaveDir":target,
                "fileCount":1,"totalBytes":3}]);
            test_archive(&zip, saves, &[("saves/g/slot", b"new")]);
            assert!(
                inspect_backup(&zip, &db.current_data_dir())
                    .unwrap_err()
                    .contains("重解析点")
            );
            let result = import_backup(&db, &zip, false, true).unwrap();
            assert_eq!(result.saves_restored + result.saves_fallback, 0);
            assert!(result.failed_saves[0].reason.contains("重解析点"));
        }
        assert_eq!(fs::read(outside.join("slot")).unwrap(), b"original");
        assert!(!outside.join("missing").exists());
        fs::remove_dir(junction).unwrap();
    }

    #[test]
    fn failed_media_replacement_restores_old_files_and_removes_new_files() {
        let tmp = StageDir::new(&std::env::temp_dir()).unwrap();
        let db = Database::new(tmp.0.join("data")).unwrap();
        let current = db.current_data_dir().join("galmanager.db");
        let original = fs::read(&current).unwrap();
        let old_cover = db.covers_dir().join("existing.png");
        let new_image = db.journal_dir().join("new.png");
        fs::write(&old_cover, b"old cover").unwrap();
        fs::create_dir(db.journal_dir().join("blocked.png")).unwrap();

        let zip = tmp.0.join("backup.zip");
        test_archive(
            &zip,
            serde_json::json!([]),
            &[
                ("data/galmanager.db", &original),
                ("data/covers/existing.png", b"new cover"),
                ("data/journal/new.png", b"new image"),
                ("data/journal/blocked.png", b"cannot replace a directory"),
            ],
        );
        let error = import_backup(&db, &zip, true, false).unwrap_err();
        assert!(error.contains("blocked.png"), "{error}");
        assert_eq!(fs::read(old_cover).unwrap(), b"old cover");
        assert!(!new_image.exists());
        assert_eq!(fs::read(current).unwrap(), original);
    }

    #[test]
    fn corrupt_zip_preserves_current_database() {
        let tmp = StageDir::new(&std::env::temp_dir()).unwrap();
        let data = tmp.0.join("data");
        let db = Database::new(data.clone()).unwrap();
        let original = fs::read(data.join("galmanager.db")).unwrap();
        let zip = tmp.0.join("backup.zip");
        fs::write(&zip, b"truncated ZIP").unwrap();
        assert!(import_backup(&db, &zip, true, false).is_err());
        test_archive(
            &zip,
            serde_json::json!([]),
            &[("data/galmanager.db", b"bad sqlite")],
        );
        assert!(import_backup(&db, &zip, true, false).is_err());
        assert_eq!(fs::read(data.join("galmanager.db")).unwrap(), original);
        assert!(!data.join("galmanager.db.before-import.bak").exists());
    }

    #[cfg(windows)]
    #[test]
    fn export_failure_keeps_existing_zip() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = StageDir::new(&std::env::temp_dir()).unwrap();
        let db = Database::new(dir.0.join("data")).unwrap();
        let zip = dir.0.join("backup.zip");
        export_backup(&db, &zip, true, false, false).unwrap();
        let original = fs::read(&zip).unwrap();
        let blocked = File::options()
            .create_new(true)
            .write(true)
            .share_mode(0)
            .open(db.covers_dir().join("locked.png"))
            .unwrap();
        assert!(export_backup(&db, &zip, true, false, false).is_err());
        assert_eq!(fs::read(&zip).unwrap(), original);
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 2);
        drop(blocked);
    }

    #[test]
    fn failed_database_backup_aborts_import() {
        let tmp = StageDir::new(&std::env::temp_dir()).unwrap();
        let db = Database::new(tmp.0.join("current")).unwrap();
        let empty = Database::new(tmp.0.join("empty")).unwrap();
        db.connect()
            .unwrap()
            .execute("INSERT INTO settings VALUES ('marker','original')", [])
            .unwrap();
        let zip = tmp.0.join("backup.zip");
        export_backup(&empty, &zip, false, false, false).unwrap();
        fs::create_dir(
            db.current_data_dir()
                .join("galmanager.db.before-import.bak"),
        )
        .unwrap();
        assert!(
            import_backup(&db, &zip, true, false)
                .unwrap_err()
                .contains("备份")
        );
        assert_eq!(
            db.connect()
                .unwrap()
                .query_row("SELECT value FROM settings WHERE key='marker'", [], |r| {
                    r.get::<_, String>(0)
                })
                .unwrap(),
            "original"
        );
    }

    #[test]
    fn staged_save_failure_is_reported_and_keeps_original() {
        let tmp = StageDir::new(&std::env::temp_dir()).unwrap();
        let data = tmp.0.join("data");
        let db = Database::new(data.clone()).unwrap();
        let target = tmp.0.join("save");
        fs::create_dir(&target).unwrap();
        fs::write(target.join("slot"), b"original").unwrap();
        fs::write(target.join("local"), b"keep").unwrap();
        let zip = tmp.0.join("backup.zip");
        for expected in [99, 3] {
            let saves = serde_json::json!([{"gameId":"g","title":"game","originalSaveDir":target,
                "fileCount":1,"totalBytes":expected}]);
            test_archive(&zip, saves, &[("saves/g/slot", b"new")]);
            assert_eq!(
                Path::new(&inspect_backup(&zip, &data).unwrap().saves[0].resolved_target_dir),
                target
            );
            let result = import_backup(&db, &zip, false, true).unwrap();
            if expected == 99 {
                assert_eq!(result.saves_restored, 0);
                assert_eq!(result.failed_saves[0].game_id, "g");
                assert_eq!(fs::read(target.join("slot")).unwrap(), b"original");
            } else {
                assert_eq!(result.saves_restored, 1);
                assert!(result.failed_saves.is_empty());
                assert_eq!(fs::read(target.join("slot")).unwrap(), b"new");
                assert_eq!(fs::read(target.join("local")).unwrap(), b"keep");
            }
        }
    }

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

        let manifest = inspect_backup(&zip_path, &dst_dir).unwrap();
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

    #[test]
    fn fallback_save_targets_isolate_same_title_games() {
        let base = std::env::temp_dir().join(format!(
            "galmanager_fallback_save_isolation_{}",
            uuid::Uuid::new_v4()
        ));
        let data_dir = base.join("data");
        std::fs::create_dir_all(&data_dir).unwrap();

        let make_entry = |id: &str| BackupSaveEntry {
            game_id: id.to_string(),
            title: "Same Title".to_string(),
            original_save_dir: "Z:\\nonexistent-drive-galmanager\\save".to_string(),
            portable_save_dir: None,
            resolved_target_dir: String::new(),
            file_count: 1,
            total_bytes: 16,
        };

        let (target_a, fallback_a) = save_target(&make_entry("aaaa1111-0000-4000-8000-000000000001"), &data_dir).unwrap();
        let (target_b, fallback_b) = save_target(&make_entry("bbbb2222-0000-4000-8000-000000000002"), &data_dir).unwrap();

        assert!(fallback_a);
        assert!(fallback_b);
        assert_ne!(target_a, target_b);

        let _ = std::fs::remove_dir_all(&base);
    }
}
