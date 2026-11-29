use crate::models::ScraperResult;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Duration;
use uuid::Uuid;

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("GalManager/0.1.0 (https://github.com/galmanager)")
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {}", e))
}

fn download_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("GalManager/0.1.0 (https://github.com/galmanager)")
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("创建下载客户端失败: {}", e))
}

fn clean_bbcode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '[' => in_tag = true,
            ']' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.trim().to_string()
}

pub async fn search_vndb(query: &str) -> Result<Vec<ScraperResult>, String> {
    let client = http_client()?;
    let body = json!({
        "filters": ["search", "=", query],
        "fields": "id, title, alttitle, released, description, rating, image{url, sexual}, developers{name}, tags{name, rating}",
        "results": 12
    });

    let resp = client
        .post("https://api.vndb.org/kana/vn")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求 VNDB 失败: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("VNDB API 返回错误状态码: {}", resp.status()));
    }

    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("解析 VNDB 响应失败: {}", e))?;

    let mut results = Vec::new();
    if let Some(items) = data.get("results").and_then(|v| v.as_array()) {
        for item in items {
            let id = item
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let title = item
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let original_title = item
                .get("alttitle")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let release_date = item
                .get("released")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let description = item
                .get("description")
                .and_then(|v| v.as_str())
                .map(clean_bbcode)
                .unwrap_or_default();
            let rating = item
                .get("rating")
                .and_then(|v| v.as_f64())
                .map(|r| (r / 10.0 * 10.0).round() / 10.0)
                .unwrap_or(0.0);

            let cover_url = item
                .get("image")
                .and_then(|img| img.get("url"))
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let nsfw = item
                .get("image")
                .and_then(|img| img.get("sexual"))
                .and_then(|v| v.as_f64())
                .map(|s| s >= 1.0)
                .unwrap_or(false);

            let developer = item
                .get("developers")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.first())
                .and_then(|d| d.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();

            let mut tags: Vec<String> = item
                .get("tags")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    let mut scored: Vec<(f64, String)> = arr
                        .iter()
                        .filter_map(|t| {
                            let name = t.get("name")?.as_str()?.to_string();
                            let score = t.get("rating").and_then(|r| r.as_f64()).unwrap_or(0.0);
                            Some((score, name))
                        })
                        .collect();
                    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
                    scored.into_iter().take(6).map(|(_, n)| n).collect()
                })
                .unwrap_or_default();
            tags.dedup();

            results.push(ScraperResult {
                source: "vndb".to_string(),
                source_id: id,
                title: if !original_title.is_empty() {
                    original_title.clone()
                } else {
                    title.clone()
                },
                original_title: if !original_title.is_empty() {
                    title
                } else {
                    String::new()
                },
                developer,
                release_date,
                description,
                cover_url,
                rating,
                tags,
                nsfw,
            });
        }
    }

    Ok(results)
}

pub async fn search_bangumi(query: &str) -> Result<Vec<ScraperResult>, String> {
    let client = http_client()?;
    let body = json!({
        "keyword": query,
        "sort": "match",
        "filter": {
            "type": [4]
        }
    });

    let resp = client
        .post("https://api.bgm.tv/v0/search/subjects?limit=12")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求 Bangumi 失败: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Bangumi API 返回错误状态码: {}", resp.status()));
    }

    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("解析 Bangumi 响应失败: {}", e))?;

    let mut results = Vec::new();
    if let Some(items) = data.get("data").and_then(|v| v.as_array()) {
        for item in items {
            let id = item
                .get("id")
                .and_then(|v| v.as_i64())
                .map(|n| n.to_string())
                .unwrap_or_default();
            let name = item
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let name_cn = item
                .get("name_cn")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let release_date = item
                .get("date")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let description = item
                .get("summary")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .trim()
                .to_string();
            let cover_url = item
                .get("images")
                .and_then(|imgs| {
                    imgs.get("large")
                        .or_else(|| imgs.get("common"))
                        .or_else(|| imgs.get("medium"))
                })
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let rating = item
                .get("rating")
                .and_then(|r| r.get("score"))
                .and_then(|v| v.as_f64())
                .or_else(|| item.get("score").and_then(|v| v.as_f64()))
                .unwrap_or(0.0);
            let nsfw = item.get("nsfw").and_then(|v| v.as_bool()).unwrap_or(false);

            let tags: Vec<String> = item
                .get("tags")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|t| t.get("name").and_then(|n| n.as_str()).map(|s| s.to_string()))
                        .take(6)
                        .collect()
                })
                .unwrap_or_default();

            let developer = item
                .get("infobox")
                .and_then(|v| v.as_array())
                .and_then(|arr| {
                    arr.iter().find_map(|entry| {
                        let key = entry.get("key")?.as_str()?;
                        if key == "开发" || key == "发行" || key == "游戏开发" {
                            entry.get("value")?.as_str().map(|s| s.to_string())
                        } else {
                            None
                        }
                    })
                })
                .unwrap_or_default();

            results.push(ScraperResult {
                source: "bangumi".to_string(),
                source_id: id,
                title: if !name_cn.is_empty() {
                    name_cn
                } else {
                    name.clone()
                },
                original_title: name,
                developer,
                release_date,
                description,
                cover_url,
                rating,
                tags,
                nsfw,
            });
        }
    }

    Ok(results)
}

pub async fn download_cover(url: &str, covers_dir: PathBuf) -> Result<String, String> {
    if url.trim().is_empty() {
        return Err("封面 URL 为空".to_string());
    }
    let client = download_http_client()?;
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("下载封面失败: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("下载封面返回错误状态码: {}", resp.status()));
    }

    let ext = url
        .split('?')
        .next()
        .and_then(|s| s.rsplit('.').next())
        .filter(|e| matches!(e.to_lowercase().as_str(), "jpg" | "jpeg" | "png" | "webp" | "gif"))
        .unwrap_or("jpg");

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取封面字节失败: {}", e))?;

    std::fs::create_dir_all(&covers_dir).map_err(|e| format!("创建封面目录失败: {}", e))?;
    let file_path = covers_dir.join(format!("{}.{}", Uuid::new_v4(), ext));
    std::fs::write(&file_path, &bytes).map_err(|e| format!("保存封面失败: {}", e))?;

    Ok(file_path.to_string_lossy().to_string())
}

/// 按 VNDB ID 精准获取封面 URL
pub async fn fetch_vndb_cover_by_id(vndb_id: &str) -> Result<Option<String>, String> {
    let client = http_client()?;
    let body = json!({
        "filters": ["id", "=", vndb_id],
        "fields": "id, image{url}",
        "results": 1
    });

    let resp = client
        .post("https://api.vndb.org/kana/vn")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求 VNDB 失败: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("VNDB API 返回错误状态码: {}", resp.status()));
    }

    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("解析 VNDB 响应失败: {}", e))?;

    let url = data
        .get("results")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .and_then(|item| item.get("image"))
        .and_then(|img| img.get("url"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    Ok(url)
}

/// 按 Bangumi Subject ID 精准获取封面 URL
pub async fn fetch_bangumi_cover_by_id(bangumi_id: &str) -> Result<Option<String>, String> {
    let client = http_client()?;
    let url = format!("https://api.bgm.tv/v0/subjects/{}", bangumi_id);
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("请求 Bangumi 失败: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Bangumi API 返回错误状态码: {}", resp.status()));
    }

    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("解析 Bangumi 响应失败: {}", e))?;

    let cover = data
        .get("images")
        .and_then(|imgs| {
            imgs.get("large")
                .or_else(|| imgs.get("common"))
                .or_else(|| imgs.get("medium"))
        })
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    Ok(cover)
}

/// 按用户偏好数据源（默认 VNDB 优先，或 Bangumi 优先）自动查找封面，返回 (cover_url, matched_vndb_id)
pub async fn resolve_best_cover_url(
    vndb_id: &str,
    bangumi_id: &str,
    title: &str,
    original_title: &str,
    preferred_source: &str,
) -> Option<(String, Option<String>)> {
    let try_vndb = || async {
        if !vndb_id.trim().is_empty() {
            if let Ok(Some(url)) = fetch_vndb_cover_by_id(vndb_id.trim()).await {
                return Some((url, Some(vndb_id.trim().to_string())));
            }
        }
        let vndb_query = if !original_title.trim().is_empty() {
            original_title.trim()
        } else {
            title.trim()
        };
        if !vndb_query.is_empty() {
            if let Ok(list) = search_vndb(vndb_query).await {
                if let Some(hit) = list.into_iter().find(|r| !r.cover_url.is_empty()) {
                    return Some((hit.cover_url, Some(hit.source_id)));
                }
            }
            if !original_title.trim().is_empty()
                && title.trim() != original_title.trim()
                && !title.trim().is_empty()
            {
                if let Ok(list) = search_vndb(title.trim()).await {
                    if let Some(hit) = list.into_iter().find(|r| !r.cover_url.is_empty()) {
                        return Some((hit.cover_url, Some(hit.source_id)));
                    }
                }
            }
        }
        None
    };

    let try_bangumi = || async {
        if !bangumi_id.trim().is_empty() {
            if let Ok(Some(url)) = fetch_bangumi_cover_by_id(bangumi_id.trim()).await {
                return Some((url, None));
            }
        }
        let bgm_query = if !title.trim().is_empty() {
            title.trim()
        } else {
            original_title.trim()
        };
        if !bgm_query.is_empty() {
            if let Ok(list) = search_bangumi(bgm_query).await {
                if let Some(hit) = list.into_iter().find(|r| !r.cover_url.is_empty()) {
                    return Some((hit.cover_url, None));
                }
            }
        }
        None
    };

    if preferred_source == "bangumi" {
        if let Some(res) = try_bangumi().await {
            return Some(res);
        }
        try_vndb().await
    } else {
        if let Some(res) = try_vndb().await {
            return Some(res);
        }
        try_bangumi().await
    }
}
