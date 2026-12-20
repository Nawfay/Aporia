//! Watches the project folder so edits made outside the app (an AI CLI,
//! another editor, `git checkout`) show up immediately.

use crate::files::is_ignored;
use crate::AppState;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const SETTLE: Duration = Duration::from_millis(150);

fn start(app: AppHandle, root: PathBuf) -> notify::Result<RecommendedWatcher> {
    let (tx, rx) = mpsc::channel::<notify::Result<notify::Event>>();
    let mut watcher = notify::recommended_watcher(tx)?;
    watcher.watch(&root, RecursiveMode::Recursive)?;
    let canon = fs::canonicalize(&root).unwrap_or_else(|_| root.clone());

    thread::spawn(move || {
        let collect = |ev: notify::Result<notify::Event>, batch: &mut BTreeSet<String>| {
            let Ok(ev) = ev else { return };
            if ev.kind.is_access() {
                return;
            }
            for p in ev.paths {
                let rel = p
                    .strip_prefix(&canon)
                    .or_else(|_| p.strip_prefix(&root))
                    .map(PathBuf::from);
                if let Ok(rel) = rel {
                    if !rel.as_os_str().is_empty() && !is_ignored(&rel) {
                        batch.insert(root.join(rel).to_string_lossy().into_owned());
                    }
                }
            }
        };
        // Exits when the watcher is dropped and the channel closes.
        while let Ok(first) = rx.recv() {
            let mut batch = BTreeSet::new();
            collect(first, &mut batch);
            // Writers often touch a file several times; wait for it to settle.
            let deadline = Instant::now() + SETTLE;
            loop {
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    break;
                }
                match rx.recv_timeout(left) {
                    Ok(ev) => collect(ev, &mut batch),
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            if !batch.is_empty() {
                let _ = app.emit("fs-changed", batch.into_iter().collect::<Vec<_>>());
            }
        }
    });
    Ok(watcher)
}

#[tauri::command]
pub fn watch_project(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    root: String,
) -> Result<(), String> {
    let mut slot = state.watcher.lock().map_err(|e| e.to_string())?;
    *slot = None; // stop watching the previous project first
    *slot = Some(start(app, PathBuf::from(root)).map_err(|e| e.to_string())?);
    Ok(())
}
