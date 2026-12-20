mod compile;
mod files;
mod git;
mod synctex;
mod tools;
mod watch;

use std::sync::Mutex;

#[derive(Default)]
pub struct AppState {
    pub watcher: Mutex<Option<notify::RecommendedWatcher>>,
    pub synctex: Mutex<synctex::Cache>,
}

/// A project folder passed on the command line or via APORIA_PROJECT.
#[tauri::command]
fn initial_project() -> Option<String> {
    std::env::args()
        .skip(1)
        .chain(std::env::var("APORIA_PROJECT").ok())
        .find(|a| std::path::Path::new(a).is_dir())
}

/// Dev builds forward webview errors here so they show up in the terminal.
#[tauri::command]
fn log_webview(level: String, message: String) {
    eprintln!("[webview {level}] {message}");
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            initial_project,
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
            files::new_project,
            compile::compile,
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
            watch::watch_project,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Aporia");
}
