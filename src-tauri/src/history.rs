use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

// Minimal FIPS 180-4 SHA-256 (zero external crates).
const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

fn sha256_hex(input: &[u8]) -> String {
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let bit_len = (input.len() as u64).wrapping_mul(8);
    let mut msg = input.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for block in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }
    let mut out = String::with_capacity(64);
    for word in h {
        out.push_str(&format!("{word:08x}"));
    }
    out
}

#[derive(Default, Serialize, Deserialize)]
struct LogConfig {
    #[serde(default)]
    enabled: Vec<String>,
    #[serde(default)]
    files: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryConfigOut {
    pub enabled: Vec<String>,
    pub logged: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(tag = "t")]
pub enum HistoryRecord {
    #[serde(rename = "base")]
    Base {
        ts: u64,
        file: String,
        text: String,
        prev: String,
        hash: String,
    },
    #[serde(rename = "chunk")]
    Chunk {
        ts: u64,
        /// Each op is `[dt_ms, src_code, from, to, insert_text]`.
        ops: Vec<serde_json::Value>,
        prev: String,
        hash: String,
    },
    #[serde(rename = "event")]
    Event {
        ts: u64,
        /// `"pause"` or `"resume"`
        kind: String,
        prev: String,
        hash: String,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryData {
    pub verified: bool,
    pub size_bytes: u64,
    pub records: Vec<HistoryRecord>,
}

fn logs_dir(root: &str) -> PathBuf {
    Path::new(root).join(".aporia").join("logs")
}

fn config_path(root: &str) -> PathBuf {
    logs_dir(root).join("config.json")
}

fn log_file_path(root: &str, rel: &str) -> PathBuf {
    let id = &sha256_hex(rel.as_bytes())[..20];
    logs_dir(root).join(format!("{id}.jsonl"))
}

fn load_config(root: &str) -> LogConfig {
    fs::read_to_string(config_path(root))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_config(root: &str, cfg: &LogConfig) -> Result<(), String> {
    let dir = logs_dir(root);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(config_path(root), format!("{json}\n")).map_err(|e| e.to_string())
}

/// Ensures `.aporia/logs/` stays out of git commits when a project is a git repo.
fn ensure_gitignored(root: &str) {
    let git_dir = Path::new(root).join(".git");
    if !git_dir.exists() {
        return;
    }
    let gi = Path::new(root).join(".gitignore");
    let existing = fs::read_to_string(&gi).unwrap_or_default();
    if existing.lines().any(|l| l.trim() == ".aporia/logs/" || l.trim() == ".aporia/logs") {
        return;
    }
    let sep = if existing.is_empty() || existing.ends_with('\n') { "" } else { "\n" };
    let _ = fs::write(&gi, format!("{existing}{sep}.aporia/logs/\n"));
}

fn hash_base(prev: &str, ts: u64, file: &str, text: &str) -> String {
    let payload = format!("base\n{prev}\n{ts}\n{file}\n{text}");
    sha256_hex(payload.as_bytes())
}

fn hash_chunk(prev: &str, ts: u64, ops: &[serde_json::Value]) -> String {
    let ops_str = serde_json::to_string(ops).unwrap_or_default();
    let payload = format!("chunk\n{prev}\n{ts}\n{ops_str}");
    sha256_hex(payload.as_bytes())
}

fn hash_event(prev: &str, ts: u64, kind: &str) -> String {
    let payload = format!("event\n{prev}\n{ts}\n{kind}");
    sha256_hex(payload.as_bytes())
}

fn last_hash(path: &Path) -> String {
    let Ok(raw) = fs::read_to_string(path) else {
        return "0".repeat(64);
    };
    raw.lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .and_then(|l| serde_json::from_str::<HistoryRecord>(l).ok())
        .map(|r| match r {
            HistoryRecord::Base { hash, .. }
            | HistoryRecord::Chunk { hash, .. }
            | HistoryRecord::Event { hash, .. } => hash,
        })
        .unwrap_or_else(|| "0".repeat(64))
}

fn append_record(path: &Path, rec: &HistoryRecord) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let line = serde_json::to_string(rec).map_err(|e| e.to_string())?;
    let mut f = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())
}

fn read_and_verify(path: &Path) -> Result<HistoryData, String> {
    if !path.exists() {
        return Ok(HistoryData {
            verified: true,
            size_bytes: 0,
            records: Vec::new(),
        });
    }
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let mut records = Vec::new();
    let mut expected_prev = "0".repeat(64);
    let mut verified = true;

    for line in raw.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let Ok(rec) = serde_json::from_str::<HistoryRecord>(line) else {
            verified = false;
            continue;
        };
        match &rec {
            HistoryRecord::Base { ts, file, text, prev, hash } => {
                if prev != &expected_prev || hash != &hash_base(prev, *ts, file, text) {
                    verified = false;
                }
                expected_prev = hash.clone();
            }
            HistoryRecord::Chunk { ts, ops, prev, hash } => {
                if prev != &expected_prev || hash != &hash_chunk(prev, *ts, ops) {
                    verified = false;
                }
                expected_prev = hash.clone();
            }
            HistoryRecord::Event { ts, kind, prev, hash } => {
                if prev != &expected_prev || hash != &hash_event(prev, *ts, kind) {
                    verified = false;
                }
                expected_prev = hash.clone();
            }
        }
        records.push(rec);
    }

    Ok(HistoryData {
        verified,
        size_bytes: meta.len(),
        records,
    })
}

#[tauri::command]
pub fn history_config(root: String) -> HistoryConfigOut {
    let cfg = load_config(&root);
    let logged = cfg
        .files
        .into_iter()
        .filter(|rel| log_file_path(&root, rel).exists())
        .collect();
    HistoryConfigOut {
        enabled: cfg.enabled,
        logged,
    }
}

#[tauri::command]
pub fn history_set_enabled(
    root: String,
    rel: String,
    enabled: bool,
    baseline_text: Option<String>,
    ts: u64,
) -> Result<HistoryConfigOut, String> {
    let mut cfg = load_config(&root);
    let was_enabled = cfg.enabled.contains(&rel);
    let lp = log_file_path(&root, &rel);
    if enabled {
        ensure_gitignored(&root);
        if !was_enabled {
            cfg.enabled.push(rel.clone());
        }
        if !cfg.files.contains(&rel) {
            cfg.files.push(rel.clone());
        }
        if !lp.exists() {
            let text = baseline_text.unwrap_or_default();
            let prev = "0".repeat(64);
            let hash = hash_base(&prev, ts, &rel, &text);
            append_record(
                &lp,
                &HistoryRecord::Base {
                    ts,
                    file: rel.clone(),
                    text,
                    prev,
                    hash,
                },
            )?;
        } else if !was_enabled {
            let prev = last_hash(&lp);
            let hash = hash_event(&prev, ts, "resume");
            append_record(
                &lp,
                &HistoryRecord::Event {
                    ts,
                    kind: "resume".into(),
                    prev,
                    hash,
                },
            )?;
        }
    } else {
        cfg.enabled.retain(|f| f != &rel);
        if was_enabled && lp.exists() {
            let prev = last_hash(&lp);
            let hash = hash_event(&prev, ts, "pause");
            append_record(
                &lp,
                &HistoryRecord::Event {
                    ts,
                    kind: "pause".into(),
                    prev,
                    hash,
                },
            )?;
        }
    }
    save_config(&root, &cfg)?;
    Ok(history_config(root))
}

#[tauri::command]
pub fn history_append(
    root: String,
    rel: String,
    ts: u64,
    ops: Vec<serde_json::Value>,
    baseline_text: Option<String>,
) -> Result<(), String> {
    if ops.is_empty() {
        return Ok(());
    }
    let lp = log_file_path(&root, &rel);
    if !lp.exists() {
        let text = baseline_text.unwrap_or_default();
        let prev = "0".repeat(64);
        let hash = hash_base(&prev, ts, &rel, &text);
        append_record(
            &lp,
            &HistoryRecord::Base {
                ts,
                file: rel.clone(),
                text,
                prev,
                hash,
            },
        )?;
    }
    let prev = last_hash(&lp);
    let hash = hash_chunk(&prev, ts, &ops);
    append_record(
        &lp,
        &HistoryRecord::Chunk {
            ts,
            ops,
            prev,
            hash,
        },
    )
}

#[tauri::command]
pub fn history_read(root: String, rel: String) -> Result<HistoryData, String> {
    read_and_verify(&log_file_path(&root, &rel))
}

#[tauri::command]
pub fn history_clear(root: String, rel: String) -> Result<HistoryConfigOut, String> {
    let lp = log_file_path(&root, &rel);
    if lp.exists() {
        fs::remove_file(&lp).map_err(|e| e.to_string())?;
    }
    let mut cfg = load_config(&root);
    cfg.enabled.retain(|f| f != &rel);
    cfg.files.retain(|f| f != &rel);
    save_config(&root, &cfg)?;
    Ok(history_config(root))
}

#[tauri::command]
pub fn history_export(root: String, rel: String, dest: String, ts: u64) -> Result<(), String> {
    let data = read_and_verify(&log_file_path(&root, &rel))?;
    let bundle = serde_json::json!({
        "format": "aporia-writing-log/v1",
        "file": rel,
        "exportedAt": ts,
        "verified": data.verified,
        "records": data.records,
    });
    let json = serde_json::to_string_pretty(&bundle).map_err(|e| e.to_string())?;
    fs::write(&dest, format!("{json}\n")).map_err(|e| e.to_string())
}
