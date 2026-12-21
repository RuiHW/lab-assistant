use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

const ALLOWED_COLLECTIONS: [&str; 12] = [
    "cohorts",
    "biobank",
    "reagents",
    "breedings",
    "projects",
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
    crispresso_cancel: Arc<AtomicBool>,
    crispresso_child: Arc<Mutex<Option<Child>>>,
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

#[derive(Serialize)]
struct Crispresso2EnvStatus {
    available: bool,
    mode: String,
    version: String,
    message: String,
}

#[derive(Deserialize)]
struct Crispresso2SampleInput {
    #[serde(rename = "sampleName")]
    sample_name: String,
    #[serde(rename = "fastqFileName")]
    fastq_file_name: String,
    #[serde(rename = "fastqBase64")]
    fastq_base64: String,
    #[serde(rename = "refSeq")]
    ref_seq: String,
    sgrna: String,
    #[serde(rename = "expectedHdrSeq", default)]
    expected_hdr_seq: String,
}

#[derive(Deserialize)]
struct Crispresso2BatchRequest {
    #[serde(default)]
    distro: String,
    #[serde(rename = "envName", default)]
    env_name: String,
    #[serde(rename = "minBpQualityOrN", default)]
    min_bp_quality_or_n: u32,
    #[serde(rename = "edgeMaskBp", default)]
    edge_mask_bp: u32,
    #[serde(rename = "nProcesses", default)]
    n_processes: u32,
    samples: Vec<Crispresso2SampleInput>,
}

#[derive(Serialize)]
struct Crispresso2SampleOutput {
    #[serde(rename = "sampleName")]
    sample_name: String,
    #[serde(rename = "quantTsv")]
    quant_tsv: String,
    #[serde(rename = "allelesTsv")]
    alleles_tsv: String,
    #[serde(rename = "outputDir")]
    output_dir: String,
}

fn sanitize_env_token(raw: &str, fallback: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return fallback.to_string();
    }
    let clean: String = trimmed
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-' || *c == '.')
        .collect();
    if clean.is_empty() {
        fallback.to_string()
    } else {
        clean
    }
}

fn validate_dna_seq(raw: &str, label: &str) -> Result<String, String> {
    let clean: String = raw
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    if clean.is_empty() || !clean.chars().all(|c| matches!(c, 'A' | 'C' | 'G' | 'T' | 'N')) {
        return Err(format!("{label} 仅支持 A/C/G/T/N 碱基字符"));
    }
    Ok(clean)
}

fn win_path_to_wsl(path: &Path) -> String {
    let s = path.to_string_lossy().replace('\\', "/");
    let bytes = s.as_bytes();
    if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'/' {
        let drive = (bytes[0] as char).to_ascii_lowercase();
        return format!("/mnt/{drive}{}", &s[2..]);
    }
    s
}

fn build_crispresso_command(
    distro: &str,
    env_name: &str,
    args: &[String],
) -> (Command, String) {
    let safe_env = sanitize_env_token(env_name, "crispresso2");
    if cfg!(target_os = "windows") {
        let mut cmd = Command::new("wsl.exe");
        if !distro.trim().is_empty() {
            cmd.arg("-d").arg(sanitize_env_token(distro, "Ubuntu"));
        }
        cmd.arg("--").arg("conda").arg("run").arg("--no-capture-output").arg("-n").arg(&safe_env).arg("CRISPResso");
        for a in args {
            cmd.arg(a);
        }
        (cmd, "wsl2".to_string())
    } else {
        let mut cmd = Command::new("conda");
        cmd.arg("run").arg("--no-capture-output").arg("-n").arg(&safe_env).arg("CRISPResso");
        for a in args {
            cmd.arg(a);
        }
        (cmd, "native-conda".to_string())
    }
}

fn find_crispresso_output_files(out_dir: &Path) -> (String, String, String) {
    let mut run_dir = out_dir.to_path_buf();
    if let Ok(entries) = fs::read_dir(out_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir()
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.starts_with("CRISPResso_on_"))
                    .unwrap_or(false)
            {
                run_dir = p;
                break;
            }
        }
    }

    let quant_path = run_dir.join("CRISPResso_quantification_of_editing_frequency.txt");
    let quant_tsv = fs::read_to_string(&quant_path).unwrap_or_default();

    let mut alleles_tsv = String::new();
    if let Ok(entries) = fs::read_dir(&run_dir) {
        let mut candidates: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.is_file()
                    && p.file_name()
                        .and_then(|n| n.to_str())
                        .map(|n| n.starts_with("Alleles_frequency_table") && n.ends_with(".txt"))
                        .unwrap_or(false)
            })
            .collect();
        // Prefer table around sgRNA if present
        candidates.sort_by_key(|p| {
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if name.contains("around_sgRNA") { 0 } else { 1 }
        });
        if let Some(first) = candidates.first() {
            alleles_tsv = fs::read_to_string(first).unwrap_or_default();
        }
    }

    (quant_tsv, alleles_tsv, run_dir.to_string_lossy().to_string())
}

#[tauri::command]
async fn check_crispresso2_env(
    distro: Option<String>,
    env_name: Option<String>,
) -> Result<Crispresso2EnvStatus, String> {
    let distro_val = distro.unwrap_or_default();
    let env_val = env_name.unwrap_or_else(|| "crispresso2".to_string());
    tauri::async_runtime::spawn_blocking(move || -> Crispresso2EnvStatus {
        let args = vec!["--version".to_string()];
        let (mut cmd, mode) = build_crispresso_command(&distro_val, &env_val, &args);
        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
        match cmd.output() {
            Ok(out) if out.status.success() => {
                let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
                let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                let ver = if !stdout.is_empty() { stdout } else { stderr };
                Crispresso2EnvStatus {
                    available: true,
                    mode,
                    version: ver.lines().last().unwrap_or("CRISPResso2").to_string(),
                    message: "CRISPResso2 环境就绪，可直接运行权威复核".to_string(),
                }
            }
            Ok(out) => {
                let err_txt = String::from_utf8_lossy(&out.stderr).trim().to_string();
                Crispresso2EnvStatus {
                    available: false,
                    mode,
                    version: String::new(),
                    message: if err_txt.is_empty() {
                        "未检测到指定的 Conda 环境或 CRISPResso2，请先复制并运行一键安装脚本".to_string()
                    } else {
                        format!("检测未通过: {}", err_txt.lines().next().unwrap_or(&err_txt))
                    },
                }
            }
            Err(e) => Crispresso2EnvStatus {
                available: false,
                mode,
                version: String::new(),
                message: format!("无法调用 WSL2 / Conda: {e}"),
            },
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn cancel_crispresso2_run(state: tauri::State<'_, AppState>) -> Result<bool, String> {
    state.crispresso_cancel.store(true, Ordering::SeqCst);
    if let Ok(mut guard) = state.crispresso_child.lock() {
        if let Some(child) = guard.as_mut() {
            let _ = child.kill();
        }
        *guard = None;
    }
    Ok(true)
}

#[tauri::command]
async fn run_crispresso2_batch(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    request: Crispresso2BatchRequest,
) -> Result<Vec<Crispresso2SampleOutput>, String> {
    if request.samples.is_empty() {
        return Err("没有可运行的样本".to_string());
    }
    let base_dir = read_data_dir(&state)?;
    let cancel_flag = Arc::clone(&state.crispresso_cancel);
    let child_slot = Arc::clone(&state.crispresso_child);
    cancel_flag.store(false, Ordering::SeqCst);

    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<Crispresso2SampleOutput>, String> {
        let run_ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let run_root = base_dir.join("crispresso2-runs").join(format!("run-{run_ts}"));
        let input_dir = run_root.join("input");
        let output_root = run_root.join("output");
        fs::create_dir_all(&input_dir).map_err(|e| e.to_string())?;
        fs::create_dir_all(&output_root).map_err(|e| e.to_string())?;

        let min_q = if request.min_bp_quality_or_n > 0 { request.min_bp_quality_or_n } else { 20 };
        let n_proc = request.n_processes.clamp(1, 16);
        let edge_mask = request.edge_mask_bp;
        let total = request.samples.len();
        let mut results = Vec::with_capacity(total);

        for (idx, sample) in request.samples.iter().enumerate() {
            if cancel_flag.load(Ordering::SeqCst) {
                return Err("已取消 CRISPResso2 批量任务".to_string());
            }
            let safe_name = sanitize_env_token(&sample.sample_name, &format!("sample-{}", idx + 1));
            let safe_fname = sanitize_env_token(&sample.fastq_file_name, &format!("{safe_name}.fastq"));
            let fq_path = input_dir.join(&safe_fname);
            let fq_bytes = B64
                .decode(sample.fastq_base64.as_bytes())
                .map_err(|e| format!("解码样本 {safe_name} FASTQ 失败: {e}"))?;
            atomic_write_bytes(&fq_path, &fq_bytes)?;

            let ref_clean = validate_dna_seq(&sample.ref_seq, "参考扩增子序列")?;
            let sg_clean = validate_dna_seq(&sample.sgrna, "sgRNA 序列")?;
            let hdr_clean = if sample.expected_hdr_seq.trim().is_empty() {
                String::new()
            } else {
                validate_dna_seq(&sample.expected_hdr_seq, "HDR 预期序列")?
            };

            let sample_out_dir = output_root.join(&safe_name);
            fs::create_dir_all(&sample_out_dir).map_err(|e| e.to_string())?;

            let fq_arg = if cfg!(target_os = "windows") {
                win_path_to_wsl(&fq_path)
            } else {
                fq_path.to_string_lossy().to_string()
            };
            let out_arg = if cfg!(target_os = "windows") {
                win_path_to_wsl(&sample_out_dir)
            } else {
                sample_out_dir.to_string_lossy().to_string()
            };

            let mut args = vec![
                "--fastq_r1".to_string(),
                fq_arg,
                "--amplicon_seq".to_string(),
                ref_clean,
                "--guide_seq".to_string(),
                sg_clean,
                "--min_bp_quality_or_N".to_string(),
                min_q.to_string(),
                "--exclude_bp_from_left".to_string(),
                edge_mask.to_string(),
                "--exclude_bp_from_right".to_string(),
                edge_mask.to_string(),
                "--n_processes".to_string(),
                n_proc.to_string(),
                "--output_folder".to_string(),
                out_arg,
                "--name".to_string(),
                safe_name.clone(),
            ];
            if !hdr_clean.is_empty() {
                args.push("--expected_hdr_amplicon_seq".to_string());
                args.push(hdr_clean);
            }

            let _ = app.emit(
                "crispresso2-progress",
                serde_json::json!({
                    "current": idx + 1,
                    "total": total,
                    "sampleName": sample.sample_name,
                    "message": format!("正在调用 CRISPResso2 分析第 {} / {} 个样本：{}", idx + 1, total, sample.sample_name)
                }),
            );

            let (mut cmd, _mode) = build_crispresso_command(&request.distro, &request.env_name, &args);
            cmd.stdout(Stdio::null()).stderr(Stdio::piped());
            let child = cmd
                .spawn()
                .map_err(|e| format!("启动 CRISPResso2 失败: {e}"))?;
            if let Ok(mut guard) = child_slot.lock() {
                *guard = Some(child);
            }

            let output_status = loop {
                if cancel_flag.load(Ordering::SeqCst) {
                    if let Ok(mut guard) = child_slot.lock() {
                        if let Some(c) = guard.as_mut() {
                            let _ = c.kill();
                        }
                        *guard = None;
                    }
                    return Err("已取消 CRISPResso2 批量任务".to_string());
                }
                let maybe_done = {
                    let mut guard = child_slot.lock().map_err(|_| "内部进程锁失败".to_string())?;
                    if let Some(c) = guard.as_mut() {
                        c.try_wait().map_err(|e| e.to_string())?
                    } else {
                        return Err("CRISPResso2 进程已被终止".to_string());
                    }
                };
                if let Some(status) = maybe_done {
                    let mut stderr_txt = String::new();
                    if let Ok(mut guard) = child_slot.lock() {
                        if let Some(mut c) = guard.take() {
                            if let Some(mut err_pipe) = c.stderr.take() {
                                let _ = err_pipe.read_to_string(&mut stderr_txt);
                            }
                        }
                    }
                    break (status, stderr_txt);
                }
                std::thread::sleep(Duration::from_millis(200));
            };

            if !output_status.0.success() {
                let tail = output_status
                    .1
                    .lines()
                    .rev()
                    .take(5)
                    .collect::<Vec<_>>()
                    .into_iter()
                    .rev()
                    .collect::<Vec<_>>()
                    .join(" | ");
                return Err(format!("样本 {} 运行 CRISPResso2 失败: {}", sample.sample_name, tail));
            }

            let (quant_tsv, alleles_tsv, final_dir) = find_crispresso_output_files(&sample_out_dir);
            if quant_tsv.trim().is_empty() {
                return Err(format!(
                    "样本 {} 运行结束，但未在输出目录找到量化表",
                    sample.sample_name
                ));
            }
            results.push(Crispresso2SampleOutput {
                sample_name: sample.sample_name.clone(),
                quant_tsv,
                alleles_tsv,
                output_dir: final_dir,
            });
        }

        Ok(results)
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
                crispresso_cancel: Arc::new(AtomicBool::new(false)),
                crispresso_child: Arc::new(Mutex::new(None)),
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
            check_crispresso2_env,
            run_crispresso2_batch,
            cancel_crispresso2_run,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
