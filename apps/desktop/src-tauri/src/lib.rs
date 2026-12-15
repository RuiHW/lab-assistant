use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

const ALLOWED_COLLECTIONS: [&str; 9] = [
    "cohorts",
    "biobank",
    "assays",
    "templates",
    "schedules",
    "recipes",
    "dilutions",
    "audit_logs",
    "meta",
];

struct AppState {
    data_dir: Arc<Mutex<PathBuf>>,
    config_file: PathBuf,
}

#[derive(Serialize, Deserialize)]
struct DesktopSettings {
    #[serde(rename = "dataDir")]
    data_dir: String,
}

#[derive(Serialize)]
struct MediaPayload {
    #[serde(rename = "base64Data")]
    base64_data: String,
    meta: Value,
}

#[derive(Serialize)]
struct OAuthCallbackPayload {
    code: String,
    state: String,
    #[serde(rename = "redirectUri")]
    redirect_uri: String,
}

fn validate_collection(col: &str) -> Result<&str, String> {
    if ALLOWED_COLLECTIONS.contains(&col) {
        Ok(col)
    } else {
        Err(format!("不支持的集合名称: {col}"))
    }
}

fn sanitize_id(id: &str) -> Result<&str, String> {
    let trimmed = id.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." || trimmed.contains("..") {
        return Err(format!("非法实体 ID: {id}"));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
    {
        return Err(format!("实体 ID 含非法字符: {id}"));
    }
    Ok(trimmed)
}

fn ensure_data_subdirs(base: &Path) -> Result<(), String> {
    fs::create_dir_all(base).map_err(|e| e.to_string())?;
    for col in ALLOWED_COLLECTIONS {
        fs::create_dir_all(base.join(col)).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(base.join("media")).map_err(|e| e.to_string())?;
    Ok(())
}

fn atomic_write_bytes(target: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = target.with_file_name(format!(".tmp-{}-{}.part", std::process::id(), nanos));
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    fs::rename(&tmp, target).map_err(|e| e.to_string())?;
    Ok(())
}

fn read_data_dir(state: &tauri::State<'_, AppState>) -> Result<PathBuf, String> {
    state
        .data_dir
        .lock()
        .map(|g| g.clone())
        .map_err(|_| "内部状态锁定失败".to_string())
}

#[tauri::command]
fn get_data_dir(state: tauri::State<'_, AppState>) -> Result<String, String> {
    let dir = read_data_dir(&state)?;
    ensure_data_subdirs(&dir)?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
async fn pick_data_dir(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<Option<String>, String> {
    let data_dir_state = Arc::clone(&state.data_dir);
    let config_file = state.config_file.clone();

    tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
        let picked = app.dialog().file().blocking_pick_folder();
        let Some(file_path) = picked else {
            return Ok(None);
        };
        let path_buf = file_path.into_path().map_err(|e| e.to_string())?;
        ensure_data_subdirs(&path_buf)?;

        if let Ok(mut guard) = data_dir_state.lock() {
            *guard = path_buf.clone();
        }
        let cfg = DesktopSettings {
            data_dir: path_buf.to_string_lossy().to_string(),
        };
        if let Ok(json) = serde_json::to_vec_pretty(&cfg) {
            let _ = atomic_write_bytes(&config_file, &json);
        }
        Ok(Some(path_buf.to_string_lossy().to_string()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_mcp_config_snippet(state: tauri::State<'_, AppState>) -> Result<String, String> {
    let dir = read_data_dir(&state)?;
    let snippet = serde_json::json!({
        "mcpServers": {
            "lab-assistant": {
                "command": "node",
                "args": ["/你的绝对路径/lab-assistant/packages/mcp-server/src/index.js"],
                "env": {
                    "LAB_DATA_DIR": dir.to_string_lossy().to_string(),
                    "MCP_MODE": "read-write",
                    "ALLOW_DELETE": "false"
                }
            }
        }
    });
    serde_json::to_string_pretty(&snippet).map_err(|e| e.to_string())
}

#[tauri::command]
fn fs_list_collection(
    state: tauri::State<'_, AppState>,
    collection: String,
) -> Result<Vec<Value>, String> {
    let col = validate_collection(&collection)?;
    let dir = read_data_dir(&state)?.join(col);
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut names: Vec<String> = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let fname = entry.file_name().to_string_lossy().to_string();
        if fname.ends_with(".json") && !fname.starts_with(".tmp-") && !fname.contains("_conflict_")
        {
            names.push(fname);
        }
    }
    names.sort();

    let mut out = Vec::new();
    for fname in names {
        let raw = fs::read_to_string(dir.join(&fname)).map_err(|e| e.to_string())?;
        if let Ok(val) = serde_json::from_str::<Value>(&raw) {
            out.push(val);
        }
    }
    Ok(out)
}

#[tauri::command]
fn fs_get_entity(
    state: tauri::State<'_, AppState>,
    collection: String,
    id: String,
) -> Result<Option<Value>, String> {
    let col = validate_collection(&collection)?;
    let safe_id = sanitize_id(&id)?;
    let target = read_data_dir(&state)?
        .join(col)
        .join(format!("{safe_id}.json"));
    if !target.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&target).map_err(|e| e.to_string())?;
    let val = serde_json::from_str::<Value>(&raw).map_err(|e| e.to_string())?;
    Ok(Some(val))
}

#[tauri::command]
fn fs_put_entity(
    state: tauri::State<'_, AppState>,
    collection: String,
    id: String,
    entity: Value,
) -> Result<bool, String> {
    let col = validate_collection(&collection)?;
    let safe_id = sanitize_id(&id)?;
    let target = read_data_dir(&state)?
        .join(col)
        .join(format!("{safe_id}.json"));
    let pretty = serde_json::to_vec_pretty(&entity).map_err(|e| e.to_string())?;
    atomic_write_bytes(&target, &pretty)?;
    Ok(true)
}

#[tauri::command]
fn fs_delete_entity(
    state: tauri::State<'_, AppState>,
    collection: String,
    id: String,
) -> Result<bool, String> {
    let col = validate_collection(&collection)?;
    let safe_id = sanitize_id(&id)?;
    let target = read_data_dir(&state)?
        .join(col)
        .join(format!("{safe_id}.json"));
    if target.exists() {
        fs::remove_file(&target).map_err(|e| e.to_string())?;
    }
    Ok(true)
}

#[tauri::command]
fn fs_put_media(
    state: tauri::State<'_, AppState>,
    media_id: String,
    base64_data: String,
    meta: Value,
) -> Result<bool, String> {
    let safe_id = sanitize_id(&media_id)?;
    let media_dir = read_data_dir(&state)?.join("media");
    let bin_bytes = B64.decode(base64_data.as_bytes()).map_err(|e| e.to_string())?;
    atomic_write_bytes(&media_dir.join(format!("{safe_id}.bin")), &bin_bytes)?;
    let meta_bytes = serde_json::to_vec_pretty(&meta).map_err(|e| e.to_string())?;
    atomic_write_bytes(&media_dir.join(format!("{safe_id}.meta.json")), &meta_bytes)?;
    Ok(true)
}

#[tauri::command]
fn fs_get_media(
    state: tauri::State<'_, AppState>,
    media_id: String,
) -> Result<Option<MediaPayload>, String> {
    let safe_id = sanitize_id(&media_id)?;
    let media_dir = read_data_dir(&state)?.join("media");
    let bin_path = media_dir.join(format!("{safe_id}.bin"));
    let meta_path = media_dir.join(format!("{safe_id}.meta.json"));
    if !bin_path.exists() {
        return Ok(None);
    }
    let bytes = fs::read(&bin_path).map_err(|e| e.to_string())?;
    let meta = if meta_path.exists() {
        let raw = fs::read_to_string(&meta_path).map_err(|e| e.to_string())?;
        serde_json::from_str::<Value>(&raw).unwrap_or_else(|_| serde_json::json!({}))
    } else {
        serde_json::json!({})
    };
    Ok(Some(MediaPayload {
        base64_data: B64.encode(&bytes),
        meta,
    }))
}

#[tauri::command]
fn fs_delete_media(state: tauri::State<'_, AppState>, media_id: String) -> Result<bool, String> {
    let safe_id = sanitize_id(&media_id)?;
    let media_dir = read_data_dir(&state)?.join("media");
    for suffix in ["bin", "meta.json"] {
        let p = media_dir.join(format!("{safe_id}.{suffix}"));
        if p.exists() {
            fs::remove_file(&p).map_err(|e| e.to_string())?;
        }
    }
    Ok(true)
}

#[tauri::command]
fn fs_list_media(state: tauri::State<'_, AppState>) -> Result<Vec<Value>, String> {
    let media_dir = read_data_dir(&state)?.join("media");
    if !media_dir.exists() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in fs::read_dir(&media_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let fname = entry.file_name().to_string_lossy().to_string();
        if fname.ends_with(".meta.json") {
            let raw = fs::read_to_string(entry.path()).map_err(|e| e.to_string())?;
            if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                out.push(val);
            }
        }
    }
    Ok(out)
}

#[tauri::command]
fn fs_clear_all(state: tauri::State<'_, AppState>) -> Result<bool, String> {
    let base = read_data_dir(&state)?;
    for col in ALLOWED_COLLECTIONS {
        let dir = base.join(col);
        if dir.exists() {
            for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                if entry.path().is_file() {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
    }
    let media_dir = base.join("media");
    if media_dir.exists() {
        for entry in fs::read_dir(&media_dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            if entry.path().is_file() {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    Ok(true)
}

#[tauri::command]
fn send_desktop_notification(
    app: tauri::AppHandle,
    title: String,
    body: String,
) -> Result<bool, String> {
    app.notification()
        .builder()
        .title(&title)
        .body(&body)
        .show()
        .map_err(|e| e.to_string())?;
    Ok(true)
}

fn percent_decode(input: &str) -> String {
    let bytes = input.replace('+', " ").into_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((hi << 4) | lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn percent_encode_uri_component(input: &str) -> String {
    let mut out = String::new();
    for b in input.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

#[tauri::command]
async fn run_google_oauth_loopback(
    app: tauri::AppHandle,
    auth_url_template: String,
) -> Result<OAuthCallbackPayload, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<OAuthCallbackPayload, String> {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;

        let redirect_uri = format!("http://127.0.0.1:{port}/oauth2callback");
        let encoded_redirect = percent_encode_uri_component(&redirect_uri);
        let auth_url = auth_url_template.replace("__REDIRECT_URI__", &encoded_redirect);

        app.opener()
            .open_url(&auth_url, None::<&str>)
            .map_err(|e| format!("无法拉起系统浏览器进行 Google 授权: {e}"))?;

        let deadline = Instant::now() + Duration::from_secs(180);
        while Instant::now() < deadline {
            match listener.accept() {
                Ok((mut stream, _addr)) => {
                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                    let mut buf = [0u8; 4096];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let first_line = req.lines().next().unwrap_or("");
                    let path_part = first_line.split_whitespace().nth(1).unwrap_or("");

                    if path_part.starts_with("/favicon") {
                        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
                        continue;
                    }

                    let query = path_part.splitn(2, '?').nth(1).unwrap_or("");
                    let mut code = String::new();
                    let mut state = String::new();
                    let mut error = String::new();

                    for pair in query.split('&') {
                        let mut kv = pair.splitn(2, '=');
                        let k = kv.next().unwrap_or("");
                        let v = percent_decode(kv.next().unwrap_or(""));
                        if k == "code" {
                            code = v;
                        } else if k == "state" {
                            state = v;
                        } else if k == "error" {
                            error = v;
                        }
                    }

                    let body = if error.is_empty() && !code.is_empty() {
                        "<html><meta charset='utf-8'><body style='font-family:sans-serif;text-align:center;padding:60px;background:#F5F4EE;color:#1D2722;'><h2>Google Drive 授权成功</h2><p>可以关闭此页面并返回「湿实验助手」客户端。</p></body></html>"
                    } else {
                        "<html><meta charset='utf-8'><body style='font-family:sans-serif;text-align:center;padding:60px;background:#F5F4EE;color:#991B1B;'><h2>授权未完成</h2><p>请返回「湿实验助手」重试。</p></body></html>"
                    };

                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = stream.write_all(resp.as_bytes());
                    let _ = stream.flush();

                    if !error.is_empty() {
                        return Err(format!("Google OAuth 被拒绝或出错: {error}"));
                    }
                    if code.is_empty() {
                        return Err("回调未携带授权码 (code)".to_string());
                    }
                    return Ok(OAuthCallbackPayload {
                        code,
                        state,
                        redirect_uri,
                    });
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(80));
                }
                Err(e) => return Err(e.to_string()),
            }
        }

        Err("等待浏览器完成 Google 授权超时（180 秒）".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let app_data = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("lab-assistant-data"));
            let config_file = app_data.join("desktop-settings.json");

            let initial_data_dir = if config_file.exists() {
                fs::read_to_string(&config_file)
                    .ok()
                    .and_then(|s| serde_json::from_str::<DesktopSettings>(&s).ok())
                    .map(|cfg| PathBuf::from(cfg.data_dir))
                    .unwrap_or_else(|| app_data.join("LabAssistant"))
            } else {
                app_data.join("LabAssistant")
            };

            let _ = ensure_data_subdirs(&initial_data_dir);
            app.manage(AppState {
                data_dir: Arc::new(Mutex::new(initial_data_dir)),
                config_file,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_data_dir,
            pick_data_dir,
            get_mcp_config_snippet,
            fs_list_collection,
            fs_get_entity,
            fs_put_entity,
            fs_delete_entity,
            fs_clear_all,
            fs_put_media,
            fs_get_media,
            fs_delete_media,
            fs_list_media,
            send_desktop_notification,
            run_google_oauth_loopback,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
