mod agents;
mod compile;
mod files;
mod git;
mod history;
mod synctex;
mod terminal;
mod tools;
mod watch;

use std::sync::Mutex;

#[derive(Default)]
pub struct AppState {
    pub watcher: Mutex<Option<notify::RecommendedWatcher>>,
    pub synctex: Mutex<synctex::Cache>,
    pub terminals: terminal::TerminalManager,
}

/// A project folder (or file's parent folder) passed on the CLI or via APORIA_PROJECT.
#[tauri::command]
fn initial_project() -> Option<String> {
    std::env::args()
        .skip(1)
        .filter(|a| !a.starts_with("-psn_"))
        .chain(std::env::var("APORIA_PROJECT").ok())
        .find_map(|a| {
            let canon = std::fs::canonicalize(&a).ok()?;
            let dir = if canon.is_file() { canon.parent()?.to_path_buf() } else { canon };
            dir.is_dir().then(|| dir.to_string_lossy().into_owned())
        })
}

#[tauri::command]
fn install_cli() -> Result<String, String> {
    tools::install_cli()
}

/// Dev builds forward webview errors here so they show up in the terminal.
#[tauri::command]
fn log_webview(level: String, message: String) {
    eprintln!("[webview {level}] {message}");
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            initial_project,
            install_cli,
            log_webview,
            files::list_tree,
            files::read_text,
            files::read_texts,
            files::write_text,
            files::read_binary,
            files::write_base64,
            files::copy_file,
            files::path_exists,
            files::reveal,
            files::copy_text,
            files::export_source_zip,
            files::create_file,
            files::create_dir,
            files::move_entry,
            files::delete_entry,
            files::rename_project,
            files::new_project,
            compile::compile,
            compile::cached_build,
            compile::tectonic_path,
            synctex::synctex_forward,
            synctex::synctex_inverse,
            git::git_status,
            git::git_show_head,
            git::git_show_file,
            git::git_diff_files,
            git::git_commit,
            git::git_log,
            git::git_push,
            git::git_pull,
            git::git_init,
            git::git_clone,
            git::git_discard_file,
            git::git_discard_all,
            history::history_config,
            history::history_set_enabled,
            history::history_append,
            history::history_read,
            history::history_clear,
            history::history_export,
            watch::watch_project,
            terminal::term_spawn,
            terminal::term_write,
            terminal::term_resize,
            terminal::term_kill,
            agents::discover_agent_sessions,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Aporia");
}
