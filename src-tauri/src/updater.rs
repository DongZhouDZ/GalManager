use reqwest::header::{ACCEPT, USER_AGENT};
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::Path;
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const GITHUB_OWNER: &str = "DongZhouDZ";
const GITHUB_REPO: &str = "GalManager";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_name: String,
    pub release_notes: String,
    pub release_url: String,
    pub published_at: String,
    pub install_mode: String, // "installer" | "portable"
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
    #[serde(default)]
    pub is_prerelease: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadProgress {
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: f64,
    pub stage: String, // "downloading" | "applying"
}

#[derive(Debug, Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
    size: u64,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    html_url: String,
    published_at: Option<String>,
    #[serde(default)]
    prerelease: bool,
    assets: Vec<GitHubAsset>,
}

pub fn current_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

pub fn detect_install_mode() -> &'static str {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir.join("uninstall.exe").exists() {
                return "installer";
            }
            let normalized = dir.to_string_lossy().to_lowercase().replace('/', "\\");
            if normalized.contains("\\program files")
                || normalized.contains("\\appdata\\local\\")
            {
                return "installer";
            }
        }
    }
    "portable"
}

fn parse_semver(raw: &str) -> (Vec<u64>, Vec<String>) {
    let cleaned = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let (core, pre) = match cleaned.split_once('-') {
        Some((c, p)) => (c, p),
        None => (cleaned, ""),
    };
    let nums = core
        .split('.')
        .map(|part| part.parse::<u64>().unwrap_or(0))
        .collect();
    let pre_parts = if pre.is_empty() {
        Vec::new()
    } else {
        pre.split('.')
            .filter(|s| !s.is_empty())
            .map(|s| s.to_ascii_lowercase())
            .collect()
    };
    (nums, pre_parts)
}

fn is_prerelease_tag(raw: &str) -> bool {
    let lower = raw.to_ascii_lowercase();
    lower.contains("-preview")
        || lower.contains("-alpha")
        || lower.contains("-beta")
        || lower.contains("-rc")
}

/// 完整遵循 SemVer 2.0 预发布规则：
/// - 0.1.8 < 0.2.0-preview.1 < 0.2.0-preview.2 < 0.2.0-preview.10 < 0.2.0
fn is_newer_version(latest: &str, current: &str) -> bool {
    let (l_core, l_pre) = parse_semver(latest);
    let (c_core, c_pre) = parse_semver(current);
    let max_len = l_core.len().max(c_core.len());
    for i in 0..max_len {
        let lv = *l_core.get(i).unwrap_or(&0);
        let cv = *c_core.get(i).unwrap_or(&0);
        if lv != cv {
            return lv > cv;
        }
    }

    // 主版本号相同：正式版（无 pre-release）> 预发布版
    match (l_pre.is_empty(), c_pre.is_empty()) {
        (true, true) => false,
        (true, false) => true,
        (false, true) => false,
        (false, false) => {
            let max_pre = l_pre.len().max(c_pre.len());
            for i in 0..max_pre {
                match (l_pre.get(i), c_pre.get(i)) {
                    (Some(lp), Some(cp)) => {
                        if lp == cp {
                            continue;
                        }
                        return match (lp.parse::<u64>(), cp.parse::<u64>()) {
                            (Ok(ln), Ok(cn)) => ln > cn,
                            (Ok(_), Err(_)) => false,
                            (Err(_), Ok(_)) => true,
                            (Err(_), Err(_)) => lp > cp,
                        };
                    }
                    (Some(_), None) => return true,
                    (None, Some(_)) => return false,
                    (None, None) => break,
                }
            }
            false
        }
    }
}

fn pick_best_asset<'a>(assets: &'a [GitHubAsset], install_mode: &str) -> Option<&'a GitHubAsset> {
    if install_mode == "installer" {
        if let Some(a) = assets.iter().find(|a| {
            let n = a.name.to_lowercase();
            n.ends_with(".exe") && n.contains("setup")
        }) {
            return Some(a);
        }
    }

    if let Some(a) = assets.iter().find(|a| {
        let n = a.name.to_lowercase();
        n == "galmanager.exe" || (n.ends_with(".exe") && !n.contains("setup"))
    }) {
        return Some(a);
    }

    assets
        .iter()
        .find(|a| a.name.to_lowercase().ends_with(".exe"))
}

pub async fn check_for_updates() -> Result<UpdateInfo, String> {
    let cur = current_version();
    let install_mode = detect_install_mode().to_string();
    let url = format!(
        "https://api.github.com/repos/{}/{}/releases/latest",
        GITHUB_OWNER, GITHUB_REPO
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {}", e))?;

    let resp = client
        .get(&url)
        .header(USER_AGENT, format!("GalManager/{}", cur))
        .header(ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("无法连接到 GitHub 检查更新: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub API 返回异常状态码: {}", resp.status()));
    }

    let release: GitHubRelease = resp
        .json()
        .await
        .map_err(|e| format!("解析更新信息失败: {}", e))?;

    let latest_clean = release
        .tag_name
        .trim()
        .trim_start_matches('v')
        .trim_start_matches('V')
        .to_string();

    let has_update = is_newer_version(&latest_clean, &cur);
    let is_prerelease = release.prerelease || is_prerelease_tag(&latest_clean);
    let chosen = pick_best_asset(&release.assets, &install_mode);

    Ok(UpdateInfo {
        current_version: cur,
        latest_version: latest_clean,
        has_update,
        release_name: release
            .name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| release.tag_name.clone()),
        release_notes: release.body.unwrap_or_default(),
        release_url: release.html_url,
        published_at: release.published_at.unwrap_or_default(),
        install_mode,
        download_url: chosen.map(|a| a.browser_download_url.clone()),
        asset_name: chosen.map(|a| a.name.clone()),
        asset_size: chosen.map(|a| a.size),
        is_prerelease,
    })
}

fn is_dir_writable_probe(dir: &Path) -> bool {
    let probe = dir.join(format!(".galmanager_upd_test_{}", std::process::id()));
    if std::fs::write(&probe, b"").is_ok() {
        let _ = std::fs::remove_file(&probe);
        true
    } else {
        false
    }
}

pub async fn download_and_install_update(
    app: AppHandle,
    download_url: String,
    asset_name: String,
    install_mode: String,
) -> Result<(), String> {
    let cur_exe =
        std::env::current_exe().map_err(|e| format!("无法获取当前程序路径: {}", e))?;
    let exe_dir = cur_exe
        .parent()
        .ok_or_else(|| "无法解析当前程序目录".to_string())?
        .to_path_buf();

    let is_setup_asset = asset_name.to_lowercase().contains("setup");
    if install_mode == "portable" && !is_setup_asset && !is_dir_writable_probe(&exe_dir) {
        return Err("当前程序所在目录没有写入权限，请点击「浏览器打开 Release」手动下载替换。".to_string());
    }

    let safe_name = Path::new(&asset_name)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty())
        .unwrap_or("GalManager-update.exe");

    let temp_dir = std::env::temp_dir().join("GalManager-update");
    std::fs::create_dir_all(&temp_dir).map_err(|e| format!("创建临时下载目录失败: {}", e))?;
    let part_path = temp_dir.join(format!("{}.part", safe_name));
    let final_path = temp_dir.join(safe_name);

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("初始化下载客户端失败: {}", e))?;

    let mut resp = client
        .get(&download_url)
        .header(USER_AGENT, format!("GalManager/{}", current_version()))
        .send()
        .await
        .map_err(|e| format!("下载请求失败（若直连 GitHub 较慢，可点「浏览器打开」）: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("下载失败，服务器返回状态码: {}", resp.status()));
    }

    let total = resp.content_length();
    let mut file =
        std::fs::File::create(&part_path).map_err(|e| format!("创建临时文件失败: {}", e))?;
    let mut downloaded: u64 = 0;
    let mut last_emit_bytes: u64 = 0;

    let _ = app.emit(
        "update-download-progress",
        UpdateDownloadProgress {
            downloaded: 0,
            total,
            percent: 0.0,
            stage: "downloading".to_string(),
        },
    );

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("下载中断: {}", e))?
    {
        file.write_all(&chunk)
            .map_err(|e| format!("写入临时文件失败: {}", e))?;
        downloaded += chunk.len() as u64;

        // 每 64KB 推送一次进度，避免高频刷新阻塞前端
        if downloaded - last_emit_bytes >= 65_536 || total.map(|t| downloaded >= t).unwrap_or(false)
        {
            last_emit_bytes = downloaded;
            let percent = total
                .filter(|&t| t > 0)
                .map(|t| ((downloaded as f64 / t as f64) * 100.0).min(100.0))
                .unwrap_or(0.0);
            let _ = app.emit(
                "update-download-progress",
                UpdateDownloadProgress {
                    downloaded,
                    total,
                    percent,
                    stage: "downloading".to_string(),
                },
            );
        }
    }

    drop(file);
    if final_path.exists() {
        let _ = std::fs::remove_file(&final_path);
    }
    std::fs::rename(&part_path, &final_path).map_err(|e| format!("保存下载文件失败: {}", e))?;

    let _ = app.emit(
        "update-download-progress",
        UpdateDownloadProgress {
            downloaded,
            total: total.or(Some(downloaded)),
            percent: 100.0,
            stage: "applying".to_string(),
        },
    );

    if install_mode == "installer" || is_setup_asset {
        // 拉起 NSIS 安装包，并通过 /D=<当前目录> 锁定覆盖到原安装路径
        let mut cmd = Command::new(&final_path);
        #[cfg(windows)]
        {
            cmd.raw_arg(format!("/D={}", exe_dir.display()));
        }
        cmd.spawn()
            .map_err(|e| format!("启动安装程序失败: {}", e))?;
    } else {
        // 绿色便携版：通过隐藏 PowerShell 脚本等待当前进程退出后原地替换 exe 并自动重启
        let script_path = temp_dir.join("apply-portable-update.ps1");
        let script_content = r#"param(
    [int]$TargetPid,
    [string]$SourceExe,
    [string]$DestExe
)
$ErrorActionPreference = 'SilentlyContinue'
for ($i = 0; $i -lt 30; $i++) {
    if (-not (Get-Process -Id $TargetPid -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 500
}
Start-Sleep -Milliseconds 300
$copied = $false
for ($r = 0; $r -lt 8; $r++) {
    try {
        Copy-Item -LiteralPath $SourceExe -Destination $DestExe -Force -ErrorAction Stop
        $copied = $true
        break
    } catch {
        Start-Sleep -Milliseconds 500
    }
}
if ($copied) {
    Remove-Item -LiteralPath $SourceExe -Force -ErrorAction SilentlyContinue
    Start-Process -FilePath $DestExe
}
"#;
        // 写入 UTF-8 BOM 以确保 Windows PowerShell 5.1 稳定解析
        let mut script_bytes = vec![0xEF, 0xBB, 0xBF];
        script_bytes.extend_from_slice(script_content.as_bytes());
        std::fs::write(&script_path, script_bytes)
            .map_err(|e| format!("创建更新脚本失败: {}", e))?;

        let mut cmd = Command::new("powershell");
        cmd.args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-WindowStyle",
            "Hidden",
            "-File",
        ])
        .arg(&script_path)
        .arg("-TargetPid")
        .arg(std::process::id().to_string())
        .arg("-SourceExe")
        .arg(&final_path)
        .arg("-DestExe")
        .arg(&cur_exe);

        #[cfg(windows)]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        cmd.spawn()
            .map_err(|e| format!("启动自动替换脚本失败: {}", e))?;
    }

    // 稍作延迟让前端收到 stage=applying 状态后优雅退出旧进程
    let app_clone = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(350));
        app_clone.exit(0);
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_prerelease_ordering_works() {
        assert!(is_newer_version("0.2.0-preview.1", "0.1.8"));
        assert!(is_newer_version("0.2.0-preview.2", "0.2.0-preview.1"));
        assert!(is_newer_version("0.2.0-preview.10", "0.2.0-preview.2"));
        assert!(is_newer_version("0.2.0", "0.2.0-preview.1"));
        assert!(is_newer_version("0.2.0", "0.2.0-preview.10"));
        assert!(!is_newer_version("0.2.0-preview.1", "0.2.0"));
        assert!(!is_newer_version("0.2.0-preview.1", "0.2.0-preview.1"));
        assert!(is_prerelease_tag("0.2.0-preview.1"));
        assert!(!is_prerelease_tag("0.2.0"));
    }
}
