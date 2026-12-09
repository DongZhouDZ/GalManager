use crate::models::{Game, ScannedGameCandidate};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

/// 常见非游戏本体 exe 关键字黑名单
const EXE_BLACKLIST: &[&str] = &[
    "unins",
    "uninstall",
    "setup",
    "install",
    "config",
    "setting",
    "updater",
    "update",
    "crash",
    "report",
    "dxsetup",
    "vcredist",
    "redist",
    "dotnet",
    "physx",
    "ue4prereq",
    "easyanticheat",
    "battleye",
    "notification",
    "7z",
    "unrar",
    "winrar",
    "locale.emulator",
    "leproc",
    "legui",
    "magpie",
    "syscfg",
    "check",
    "tool",
    "patcher",
];

/// 扫描时跳过的常见非程序子目录
const SKIP_SUBDIRS: &[&str] = &[
    "_commonredist",
    "redist",
    "directx",
    "support",
    "save",
    "savedata",
    "saves",
    "data",
    "voice",
    "bgm",
    "se",
    "cg",
    "movie",
    "video",
    "sound",
    "music",
    "manual",
    "doc",
    "docs",
    "__macosx",
];

/// Steam 运行库 / 工具 AppID 过滤
const STEAM_SKIP_APPIDS: &[&str] = &[
    "228980",  // Steamworks Common Redistributables
    "1070560", // Steam Linux Runtime
    "1391110", // Steam Linux Runtime - Soldier
    "1628350", // Steam Linux Runtime - Sniper
    "1493710", // Proton Experimental
];

fn normalize_path_key(p: &str) -> String {
    p.trim().replace('/', "\\").to_lowercase()
}

/// 清理文件夹名中常见的方括号/圆括号杂项标签，提取更干净的游戏名
pub fn clean_folder_title(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut depth_sq = 0i32;
    let mut depth_cn = 0i32;

    for ch in raw.chars() {
        match ch {
            '[' => depth_sq += 1,
            ']' => {
                if depth_sq > 0 {
                    depth_sq -= 1;
                }
            }
            '【' => depth_cn += 1,
            '】' => {
                if depth_cn > 0 {
                    depth_cn -= 1;
                }
            }
            _ if depth_sq == 0 && depth_cn == 0 => out.push(ch),
            _ => {}
        }
    }

    let cleaned = out
        .trim()
        .trim_matches(|c: char| c == '-' || c == '_' || c == '·' || c.is_whitespace())
        .to_string();

    if cleaned.len() >= 2 {
        cleaned
    } else {
        raw.trim().to_string()
    }
}

fn is_blacklisted_exe(file_name_lower: &str) -> bool {
    EXE_BLACKLIST.iter().any(|kw| file_name_lower.contains(kw))
}

fn collect_exes_recursive(dir: &Path, depth: usize, max_depth: usize, out: &mut Vec<(PathBuf, usize, u64)>) {
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            let is_exe = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("exe"))
                .unwrap_or(false);
            if !is_exe {
                continue;
            }
            let fname = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_lowercase();
            if is_blacklisted_exe(&fname) {
                continue;
            }
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            out.push((path, depth, size));
        } else if path.is_dir() && depth < max_depth {
            let dname = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_lowercase();
            if dname.starts_with('.') || SKIP_SUBDIRS.contains(&dname.as_str()) {
                continue;
            }
            collect_exes_recursive(&path, depth + 1, max_depth, out);
        }
    }
}

fn score_exe(path: &Path, depth: usize, size: u64, folder_lower: &str) -> i64 {
    let mut score: i64 = 0;
    // 顶层目录优先
    score += match depth {
        0 => 50,
        1 => 20,
        _ => 0,
    };

    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();

    if !stem.is_empty() && !folder_lower.is_empty() {
        if stem == folder_lower {
            score += 80;
        } else if folder_lower.contains(&stem) || stem.contains(folder_lower) {
            score += 40;
        }
    }

    if stem.contains("chs") || stem.contains("cn") || stem.contains("汉化") {
        score += 25;
    }
    if stem.contains("game") || stem.contains("start") || stem.contains("play") {
        score += 10;
    }

    // 体积大的通常更可能是主程序（封顶 40 分）
    let mb = (size / (1024 * 1024)) as i64;
    score += mb.min(40);
    score
}

fn build_existing_sets(existing_games: &[Game]) -> (HashSet<String>, HashSet<String>, HashSet<String>) {
    let mut exe_set = HashSet::new();
    let mut dir_set = HashSet::new();
    let mut steam_set = HashSet::new();

    for g in existing_games {
        if !g.exe_path.trim().is_empty() {
            let norm = normalize_path_key(&g.exe_path);
            exe_set.insert(norm.clone());
            if let Some(parent) = Path::new(&g.exe_path).parent() {
                dir_set.insert(normalize_path_key(&parent.to_string_lossy()));
            }
        }
        if !g.steam_app_id.trim().is_empty() {
            steam_set.insert(g.steam_app_id.trim().to_string());
        }
    }

    (exe_set, dir_set, steam_set)
}

/// 扫描指定文件夹下的所有本地游戏子目录
pub fn scan_local_folder(
    root_dir: &str,
    existing_games: &[Game],
) -> Result<Vec<ScannedGameCandidate>, String> {
    let root = Path::new(root_dir);
    if !root.exists() || !root.is_dir() {
        return Err("所选目录不存在或不是有效文件夹".to_string());
    }

    let (exe_set, dir_set, _) = build_existing_sets(existing_games);
    let mut results = Vec::new();

    let entries = fs::read_dir(root).map_err(|e| format!("读取目录失败: {}", e))?;
    let mut subdirs: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .filter(|p| {
            let name = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_lowercase();
            !name.starts_with('.') && !SKIP_SUBDIRS.contains(&name.as_str())
        })
        .collect();

    subdirs.sort();

    for dir in subdirs {
        let folder_name = dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();
        if folder_name.is_empty() {
            continue;
        }
        let folder_lower = folder_name.to_lowercase();

        let mut found = Vec::new();
        collect_exes_recursive(&dir, 0, 2, &mut found);
        if found.is_empty() {
            continue;
        }

        found.sort_by(|a, b| {
            let sa = score_exe(&a.0, a.1, a.2, &folder_lower);
            let sb = score_exe(&b.0, b.1, b.2, &folder_lower);
            sb.cmp(&sa)
        });

        let exe_candidates: Vec<String> = found
            .iter()
            .take(8)
            .map(|(p, _, _)| p.to_string_lossy().to_string())
            .collect();
        let best_exe = exe_candidates.first().cloned().unwrap_or_default();
        let folder_path = dir.to_string_lossy().to_string();

        let already_imported = dir_set.contains(&normalize_path_key(&folder_path))
            || exe_candidates
                .iter()
                .any(|p| exe_set.contains(&normalize_path_key(p)));

        results.push(ScannedGameCandidate {
            title: clean_folder_title(&folder_name),
            folder_name,
            folder_path,
            exe_path: best_exe,
            exe_candidates,
            launch_type: "local".to_string(),
            steam_app_id: String::new(),
            already_imported,
        });
    }

    // 兜底：若子目录一个游戏都没扫到，检查根目录本身是否是单个游戏目录
    if results.is_empty() {
        let folder_name = root
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("未命名游戏")
            .to_string();
        let folder_lower = folder_name.to_lowercase();
        let mut found = Vec::new();
        collect_exes_recursive(root, 0, 1, &mut found);
        if !found.is_empty() {
            found.sort_by(|a, b| {
                let sa = score_exe(&a.0, a.1, a.2, &folder_lower);
                let sb = score_exe(&b.0, b.1, b.2, &folder_lower);
                sb.cmp(&sa)
            });
            let exe_candidates: Vec<String> = found
                .iter()
                .take(8)
                .map(|(p, _, _)| p.to_string_lossy().to_string())
                .collect();
            let best_exe = exe_candidates.first().cloned().unwrap_or_default();
            let folder_path = root.to_string_lossy().to_string();
            let already_imported = dir_set.contains(&normalize_path_key(&folder_path))
                || exe_candidates
                    .iter()
                    .any(|p| exe_set.contains(&normalize_path_key(p)));

            results.push(ScannedGameCandidate {
                title: clean_folder_title(&folder_name),
                folder_name,
                folder_path,
                exe_path: best_exe,
                exe_candidates,
                launch_type: "local".to_string(),
                steam_app_id: String::new(),
                already_imported,
            });
        }
    }

    Ok(results)
}

/// 解析 VDF/ACF 文本中的简单 "key" "value" 行
fn extract_vdf_quoted_pair(line: &str) -> Option<(String, String)> {
    let mut parts = Vec::new();
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '"' {
            let mut val = String::new();
            while let Some(nc) = chars.next() {
                if nc == '\\' {
                    if let Some(escaped) = chars.next() {
                        val.push(escaped);
                    }
                } else if nc == '"' {
                    break;
                } else {
                    val.push(nc);
                }
            }
            parts.push(val);
            if parts.len() == 2 {
                break;
            }
        }
    }
    if parts.len() == 2 {
        Some((parts[0].clone(), parts[1].clone()))
    } else {
        None
    }
}

#[cfg(windows)]
fn query_registry_steam_path() -> Vec<PathBuf> {
    let mut out = Vec::new();
    let keys = [
        (r"HKCU\Software\Valve\Steam", "SteamPath"),
        (r"HKLM\SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath"),
        (r"HKLM\SOFTWARE\Valve\Steam", "InstallPath"),
    ];

    for (key, value) in keys {
        let mut cmd = Command::new("reg");
        cmd.args(["query", key, "/v", value]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        if let Ok(output) = cmd.output() {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout);
                for line in text.lines() {
                    if line.contains("REG_SZ") {
                        if let Some(idx) = line.find("REG_SZ") {
                            let raw = line[idx + 6..].trim();
                            if !raw.is_empty() {
                                let p = PathBuf::from(raw.replace('/', "\\"));
                                if p.exists() {
                                    out.push(p);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    out
}

#[cfg(not(windows))]
fn query_registry_steam_path() -> Vec<PathBuf> {
    Vec::new()
}

fn discover_steamapps_dirs() -> Vec<PathBuf> {
    let mut steam_roots: Vec<PathBuf> = query_registry_steam_path();

    let common_roots = [
        r"C:\Program Files (x86)\Steam",
        r"C:\Program Files\Steam",
        r"D:\Steam",
        r"D:\SteamLibrary",
        r"E:\Steam",
        r"E:\SteamLibrary",
        r"F:\Steam",
        r"F:\SteamLibrary",
    ];
    for r in common_roots {
        let p = PathBuf::from(r);
        if p.exists() {
            steam_roots.push(p);
        }
    }

    let mut steamapps_set: HashMap<String, PathBuf> = HashMap::new();

    for root in steam_roots {
        let sa = root.join("steamapps");
        if sa.exists() && sa.is_dir() {
            steamapps_set.insert(normalize_path_key(&sa.to_string_lossy()), sa.clone());

            // 解析 libraryfolders.vdf 找到所有跨盘 Steam 游戏库
            let vdf_path = sa.join("libraryfolders.vdf");
            if let Ok(content) = fs::read_to_string(&vdf_path) {
                for line in content.lines() {
                    if let Some((k, v)) = extract_vdf_quoted_pair(line) {
                        if k.eq_ignore_ascii_case("path") && !v.is_empty() {
                            let lib_sa = PathBuf::from(v.replace("\\\\", "\\")).join("steamapps");
                            if lib_sa.exists() && lib_sa.is_dir() {
                                steamapps_set.insert(
                                    normalize_path_key(&lib_sa.to_string_lossy()),
                                    lib_sa,
                                );
                            }
                        }
                    }
                }
            }
        }
    }

    steamapps_set.into_values().collect()
}

fn read_steam_manifest(path: &Path) -> Option<(String, String, String)> {
    let content = fs::read_to_string(path).ok()?;
    let mut appid = String::new();
    let mut name = String::new();
    let mut installdir = String::new();
    for line in content.lines() {
        if let Some((k, v)) = extract_vdf_quoted_pair(line) {
            match k.to_lowercase().as_str() {
                "appid" => appid = v,
                "name" => name = v,
                "installdir" => installdir = v,
                _ => {}
            }
        }
    }
    Some((appid, name, installdir))
}

pub fn find_steam_game_dir(steam_app_id: &str) -> Option<PathBuf> {
    let appid = steam_app_id.trim();
    if appid.is_empty() || !appid.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    find_steam_game_dir_in_libraries(appid, &discover_steamapps_dirs())
}

fn find_steam_game_dir_in_libraries(appid: &str, libraries: &[PathBuf]) -> Option<PathBuf> {
    let manifest = format!("appmanifest_{appid}.acf");
    libraries.iter().find_map(|library| {
        let (manifest_appid, _, installdir) = read_steam_manifest(&library.join(&manifest))?;
        // installdir 应当是 common 下的单个目录名。
        if manifest_appid != appid
            || installdir.is_empty()
            || installdir.contains(['/', '\\', ':'])
            || matches!(installdir.as_str(), "." | "..")
        {
            return None;
        }
        let dir = library.join("common").join(installdir);
        dir.is_dir().then_some(dir)
    })
}

/// 扫描本机所有已安装的 Steam 游戏
pub fn scan_steam_games(existing_games: &[Game]) -> Result<Vec<ScannedGameCandidate>, String> {
    let steamapps_dirs = discover_steamapps_dirs();
    if steamapps_dirs.is_empty() {
        return Ok(Vec::new());
    }

    let (_, _, steam_set) = build_existing_sets(existing_games);
    let mut seen_appids = HashSet::new();
    let mut results = Vec::new();

    for sa_dir in steamapps_dirs {
        let entries = match fs::read_dir(&sa_dir) {
            Ok(e) => e,
            Err(_) => continue,
        };

        for entry in entries.flatten() {
            let path = entry.path();
            let fname = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("");
            if !fname.starts_with("appmanifest_") || !fname.ends_with(".acf") {
                continue;
            }

            let Some((appid, name, installdir)) = read_steam_manifest(&path) else {
                continue;
            };

            if appid.is_empty() || name.is_empty() {
                continue;
            }
            if STEAM_SKIP_APPIDS.contains(&appid.as_str())
                || name.starts_with("Proton ")
                || name.starts_with("Steam Linux Runtime")
            {
                continue;
            }
            if !seen_appids.insert(appid.clone()) {
                continue;
            }

            let game_dir = if !installdir.is_empty() {
                sa_dir.join("common").join(&installdir)
            } else {
                sa_dir.join("common")
            };

            let folder_path = if game_dir.exists() {
                game_dir.to_string_lossy().to_string()
            } else {
                String::new()
            };

            // 顺手挑一个主 exe 方便用户详情页点“打开游戏目录”
            let mut best_exe = String::new();
            if game_dir.exists() {
                let mut found = Vec::new();
                collect_exes_recursive(&game_dir, 0, 1, &mut found);
                if !found.is_empty() {
                    let fl = installdir.to_lowercase();
                    found.sort_by(|a, b| {
                        let sa = score_exe(&a.0, a.1, a.2, &fl);
                        let sb = score_exe(&b.0, b.1, b.2, &fl);
                        sb.cmp(&sa)
                    });
                    best_exe = found[0].0.to_string_lossy().to_string();
                }
            }

            let already_imported = steam_set.contains(&appid);

            results.push(ScannedGameCandidate {
                title: name.clone(),
                folder_name: if installdir.is_empty() {
                    name
                } else {
                    installdir
                },
                folder_path,
                exe_path: best_exe,
                exe_candidates: Vec::new(),
                launch_type: "steam".to_string(),
                steam_app_id: appid,
                already_imported,
            });
        }
    }

    results.sort_by(|a, b| {
        a.already_imported
            .cmp(&b.already_imported)
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
    });

    Ok(results)
}

#[cfg(test)]
mod steam_tests {
    use super::*;

    #[test]
    fn manifest_lookup_finds_installed_game_in_a_second_library() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let first = root.join("first").join("steamapps");
        let second = root.join("second").join("steamapps");
        let installed = second.join("common").join("Game Folder");
        fs::create_dir_all(first.join("common")).unwrap();
        fs::create_dir_all(&installed).unwrap();
        let manifest = |appid, installdir| {
            format!(
                "\"AppState\"\n{{\n\"appid\" \"{appid}\"\n\"name\" \"Game\"\n\"InstallDir\" \"{installdir}\"\n}}\n"
            )
        };
        fs::write(first.join("appmanifest_42.acf"), manifest("42", "Missing")).unwrap();
        fs::write(
            second.join("appmanifest_42.acf"),
            manifest("42", "Game Folder"),
        )
        .unwrap();
        fs::write(
            second.join("appmanifest_99.acf"),
            manifest("42", "Game Folder"),
        )
        .unwrap();
        fs::write(second.join("appmanifest_100.acf"), manifest("100", "")).unwrap();
        let libraries = [first, second];
        assert_eq!(
            find_steam_game_dir_in_libraries("42", &libraries),
            Some(installed)
        );
        assert_eq!(find_steam_game_dir_in_libraries("99", &libraries), None);
        assert_eq!(find_steam_game_dir_in_libraries("100", &libraries), None);
        assert_eq!(find_steam_game_dir_in_libraries("101", &libraries), None);
        fs::remove_dir_all(root).unwrap();
    }
}
