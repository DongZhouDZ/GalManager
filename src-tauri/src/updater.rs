use reqwest::header::{ACCEPT, USER_AGENT};
use serde::{Deserialize, Serialize};
use std::io::{Read, Seek, SeekFrom, Write};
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

const PORTABLE_UPDATE_SCRIPT: &str = r#"param(
    [int]$TargetPid,
    [string]$SourceExe,
    [string]$DestExe
)
$ErrorActionPreference = 'Stop'
Wait-Process -Id $TargetPid -ErrorAction SilentlyContinue
$backup = "$DestExe.old"
Copy-Item -LiteralPath $DestExe -Destination $backup -Force
try {
    Copy-Item -LiteralPath $SourceExe -Destination $DestExe -Force
    $updated = Start-Process -FilePath $DestExe -PassThru
    Start-Sleep -Milliseconds 1500
    if ($updated.HasExited -and $updated.ExitCode -ne 0) {
        throw "Updated executable exited with code $($updated.ExitCode)"
    }
} catch {
    Copy-Item -LiteralPath $backup -Destination $DestExe -Force
    Start-Process -FilePath $DestExe
    exit 1
} finally {
    Remove-Item -LiteralPath $SourceExe -Force -ErrorAction SilentlyContinue
}
"#;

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
    assets
        .iter()
        .find(|asset| asset_matches_mode(&asset.name, install_mode))
}

fn asset_matches_mode(name: &str, install_mode: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.ends_with(".exe") && name.contains("setup") == (install_mode == "installer")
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
    crate::TempFile::new(dir).is_ok()
}

fn trusted_transport(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.fragment().is_none()
}

fn official_asset(url: &reqwest::Url) -> bool {
    if !trusted_transport(url) || url.host_str() != Some("github.com") {
        return false;
    }
    let parts: Vec<_> = url
        .path()
        .strip_prefix('/')
        .unwrap_or("")
        .split('/')
        .collect();
    parts.len() == 6
        && parts[0].eq_ignore_ascii_case(GITHUB_OWNER)
        && parts[1].eq_ignore_ascii_case(GITHUB_REPO)
        && parts[2..4] == ["releases", "download"]
        && parts[4..].iter().all(|s| {
            !s.is_empty()
                && !["%2f", "%5c", "%2e", "%25"]
                    .iter()
                    .any(|p| s.to_ascii_lowercase().contains(p))
        })
}

fn asset_cdn(url: &reqwest::Url) -> bool {
    trusted_transport(url)
        && matches!(
            url.host_str(),
            Some(
                "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
                    | "github-releases.githubusercontent.com"
            )
        )
}

async fn validate_asset_url(client: &reqwest::Client, url: &reqwest::Url) -> Result<(), String> {
    if official_asset(url) {
        return Ok(());
    }
    // CDN 被多个仓库共用。直传 CDN 链接时用 GitHub 仓库 ID 校验资产命名空间。
    if asset_cdn(url) {
        #[derive(Deserialize)]
        struct Repository {
            id: u64,
        }
        let repo: Repository = client
            .get(format!(
                "https://api.github.com/repos/{}/{}",
                GITHUB_OWNER, GITHUB_REPO
            ))
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("验证更新来源失败: {}", e))?
            .json()
            .await
            .map_err(|e| format!("读取官方仓库信息失败: {}", e))?;
        if url
            .path()
            .strip_prefix(&format!("/github-production-release-asset/{}/", repo.id))
            .is_some_and(|asset| {
                !asset.is_empty()
                    && asset
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'-')
            })
        {
            return Ok(());
        }
    }
    Err("更新下载地址必须是官方 GitHub Releases 的 HTTPS 资产地址".into())
}

fn validate_download(path: &Path) -> Result<(), String> {
    let mut file = std::fs::File::open(path).map_err(|e| format!("无法打开更新文件: {}", e))?;
    let mut dos_header = [0; 64];
    file.read_exact(&mut dos_header)
        .map_err(|e| format!("无法读取完整的 Windows DOS 头: {}", e))?;
    if dos_header[..2] != *b"MZ" {
        return Err("下载文件缺少 Windows 可执行文件标识 MZ".into());
    }
    let offset = u64::from(u32::from_le_bytes(dos_header[0x3c..].try_into().unwrap()));
    let file_len = file
        .metadata()
        .map_err(|e| format!("无法读取更新文件大小: {}", e))?
        .len();
    if offset < dos_header.len() as u64 || offset + 4 > file_len {
        return Err("下载文件的 PE 签名偏移无效或文件已截断".into());
    }
    let mut signature = [0; 4];
    file.seek(SeekFrom::Start(offset))
        .and_then(|_| file.read_exact(&mut signature))
        .map_err(|e| format!("无法读取完整的 PE 签名: {}", e))?;
    if signature != *b"PE\0\0" {
        return Err("下载文件缺少 Windows 可执行文件 PE 签名".into());
    }
    Ok(())
}

pub async fn download_and_install_update(
    app: AppHandle,
    download_url: String,
) -> Result<(), String> {
    let cur_exe =
        std::env::current_exe().map_err(|e| format!("无法获取当前程序路径: {}", e))?;
    let exe_dir = cur_exe
        .parent()
        .ok_or_else(|| "无法解析当前程序目录".to_string())?
        .to_path_buf();

    let install_mode = detect_install_mode();
    if install_mode == "portable" && !is_dir_writable_probe(&exe_dir) {
        return Err("当前程序所在目录没有写入权限，请点击「浏览器打开 Release」手动下载替换。".to_string());
    }
    if !download_url.starts_with("https://")
        || download_url.contains('\\')
        || download_url.chars().any(char::is_control)
    {
        return Err("更新地址必须使用 HTTPS".into());
    }
    let url = reqwest::Url::parse(&download_url).map_err(|_| "更新下载地址无效")?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .user_agent(format!("GalManager/{}", current_version()))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() < 8
                && (official_asset(attempt.url()) || asset_cdn(attempt.url()))
            {
                attempt.follow()
            } else {
                attempt.error("拒绝非官方更新重定向或重定向过多")
            }
        }))
        .build()
        .map_err(|e| format!("初始化下载客户端失败: {}", e))?;
    validate_asset_url(&client, &url).await?;
    let release_name =
        official_asset(&url).then(|| url.path().rsplit('/').next().unwrap_or("").to_owned());
    let temp_dir = std::env::temp_dir()
        .join("GalManager-update")
        .join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&temp_dir).map_err(|e| format!("创建临时下载目录失败: {}", e))?;
    let part =
        crate::TempFile::new(&temp_dir).map_err(|e| format!("创建临时下载文件失败: {}", e))?;
    let final_path = temp_dir.join("GalManager-update.exe");

    let mut resp = client
        .get(url)
        .header(USER_AGENT, format!("GalManager/{}", current_version()))
        .send()
        .await
        .map_err(|e| format!("下载请求失败（若直连 GitHub 较慢，可点「浏览器打开」）: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("下载失败，服务器返回状态码: {}", resp.status()));
    }

    let filename = release_name
        .as_deref()
        .or_else(|| {
            resp.headers()
                .get(reqwest::header::CONTENT_DISPOSITION)?
                .to_str()
                .ok()?
                .split(';')
                .find_map(|part| {
                    part.trim()
                        .strip_prefix("filename=")
                        .map(|name| name.trim_matches('"'))
                })
        })
        .ok_or("无法确认下载资产的文件名")?;
    if !asset_matches_mode(filename, install_mode) {
        return Err("下载资产与当前安装模式不匹配".into());
    }
    let total = resp.content_length();
    let mut file =
        std::fs::File::create(&part.0).map_err(|e| format!("创建临时文件失败: {}", e))?;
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

    file.sync_all()
        .map_err(|e| format!("更新文件刷盘失败: {}", e))?;
    drop(file);
    validate_download(&part.0)?;
    std::fs::rename(&part.0, &final_path).map_err(|e| format!("保存下载文件失败: {}", e))?;

    let _ = app.emit(
        "update-download-progress",
        UpdateDownloadProgress {
            downloaded,
            total: total.or(Some(downloaded)),
            percent: 100.0,
            stage: "applying".to_string(),
        },
    );

    if install_mode == "installer" {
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
        // 写入 UTF-8 BOM 以确保 Windows PowerShell 5.1 稳定解析
        let mut script_bytes = vec![0xEF, 0xBB, 0xBF];
        script_bytes.extend_from_slice(PORTABLE_UPDATE_SCRIPT.as_bytes());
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
    fn update_source_requires_official_release_or_trusted_cdn() {
        let allowed = reqwest::Url::parse(
            "https://github.com/DongZhouDZ/GalManager/releases/download/v1/GalManager.exe",
        )
        .unwrap();
        assert!(official_asset(&allowed));
        for raw in [
            "http://github.com/DongZhouDZ/GalManager/releases/download/v1/test.exe",
            "https://github.com/other/GalManager/releases/download/v1/test.exe",
            "https://github.com@other.example/DongZhouDZ/GalManager/releases/download/v1/test.exe",
            "https://github.com/DongZhouDZ/GalManager/releases/download/",
            "https://release-assets.githubusercontent.com.other.example/asset",
        ] {
            let url = reqwest::Url::parse(raw).unwrap();
            assert!(!official_asset(&url) && !asset_cdn(&url));
        }
        assert!(!asset_matches_mode("GalManager-setup.exe", "portable"));
        assert!(!asset_matches_mode("GalManager.exe", "installer"));
    }

    #[test]
    fn update_download_rejects_mz_only_and_invalid_pe_signatures() {
        let file = crate::TempFile::new(&std::env::temp_dir()).unwrap();
        for bytes in [b"".as_slice(), b"M", b"MZ", b"MZtest", b"<html>"] {
            std::fs::write(&file.0, bytes).unwrap();
            assert!(validate_download(&file.0).is_err());
        }
        let mut bytes = [0; 132];
        bytes[..2].copy_from_slice(b"MZ");
        bytes[0x3c..0x40].copy_from_slice(&128u32.to_le_bytes());
        std::fs::write(&file.0, bytes).unwrap();
        assert!(validate_download(&file.0).is_err());
        bytes[128..].copy_from_slice(b"PE\0\0");
        std::fs::write(&file.0, &bytes[..131]).unwrap();
        assert!(validate_download(&file.0).is_err());
        std::fs::write(&file.0, bytes).unwrap();
        assert!(validate_download(&file.0).is_ok());
        for offset in [0u32, 0x3c, u32::MAX] {
            bytes[0x3c..0x40].copy_from_slice(&offset.to_le_bytes());
            std::fs::write(&file.0, bytes).unwrap();
            assert!(validate_download(&file.0).is_err());
        }
    }

    #[cfg(windows)]
    #[test]
    fn portable_update_rolls_back_on_immediate_nonzero_exit() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let script = dir.join("apply.ps1");
        let source = dir.join("download.exe");
        let dest = dir.join("GalManager.exe");
        std::fs::write(&script, PORTABLE_UPDATE_SCRIPT).unwrap();
        std::fs::write(&source, b"updated exe").unwrap();
        std::fs::write(&dest, b"original exe").unwrap();

        // 用可控的进程状态触发自检分支，实际执行脚本的文件替换和回滚。
        let output = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command"])
            .arg(r#"
                function Wait-Process { param([int]$Id) }
                function Start-Process {
                    param([string]$FilePath, [switch]$PassThru)
                    if ($PassThru) {
                        [pscustomobject]@{ HasExited = $true; ExitCode = 42 }
                    }
                }
                & $env:GALMANAGER_TEST_UPDATE_SCRIPT 123 $env:GALMANAGER_TEST_UPDATE_SOURCE $env:GALMANAGER_TEST_UPDATE_DEST
                exit $LASTEXITCODE
            "#)
            .env("GALMANAGER_TEST_UPDATE_SCRIPT", script)
            .env("GALMANAGER_TEST_UPDATE_SOURCE", &source)
            .env("GALMANAGER_TEST_UPDATE_DEST", &dest)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1), "{output:?}");
        assert_eq!(std::fs::read(dest).unwrap(), b"original exe");
        assert!(!source.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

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
