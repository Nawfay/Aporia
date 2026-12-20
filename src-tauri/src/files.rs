use base64::Engine;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const IGNORED_DIRS: &[&str] = &["node_modules", "build", "target", "_minted"];
const MAX_ENTRIES: usize = 5000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    path: String,
    rel: String,
    is_dir: bool,
}

/// Hidden files, build output and VCS internals are invisible to the tree and the watcher.
pub fn is_ignored(rel: &Path) -> bool {
    rel.components().any(|c| {
        let s = c.as_os_str().to_string_lossy();
        s.starts_with('.') || IGNORED_DIRS.contains(&s.as_ref())
    })
}

fn walk(root: &Path, dir: &Path, out: &mut Vec<Entry>) {
    let Ok(read) = fs::read_dir(dir) else { return };
    let mut items: Vec<(PathBuf, bool)> = read
        .flatten()
        .map(|e| {
            let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
            (e.path(), is_dir)
        })
        .collect();
    items.sort_by(|a, b| {
        b.1.cmp(&a.1).then_with(|| {
            a.0.file_name()
                .map(|n| n.to_string_lossy().to_lowercase())
                .cmp(&b.0.file_name().map(|n| n.to_string_lossy().to_lowercase()))
        })
    });
    for (path, is_dir) in items {
        if out.len() >= MAX_ENTRIES {
            return;
        }
        let rel = path.strip_prefix(root).unwrap_or(&path).to_path_buf();
        if is_ignored(&rel) {
            continue;
        }
        out.push(Entry {
            path: path.to_string_lossy().into_owned(),
            rel: rel.to_string_lossy().into_owned(),
            is_dir,
        });
        if is_dir {
            walk(root, &path, out);
        }
    }
}

#[tauri::command]
pub fn list_tree(root: String) -> Vec<Entry> {
    let root = PathBuf::from(root);
    let mut out = Vec::new();
    walk(&root, &root, &mut out);
    out
}

#[tauri::command]
pub fn read_text(path: String) -> Result<String, String> {
    fs::read(&path)
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
pub fn read_texts(paths: Vec<String>) -> HashMap<String, String> {
    paths
        .into_iter()
        .filter_map(|p| read_text(p.clone()).ok().map(|c| (p, c)))
        .collect()
}

#[tauri::command]
pub fn write_text(path: String, content: String) -> Result<(), String> {
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, content).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
pub fn read_binary(path: String) -> Result<tauri::ipc::Response, String> {
    fs::read(&path)
        .map(tauri::ipc::Response::new)
        .map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
pub fn write_base64(path: String, data: String) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|e| e.to_string())?;
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, bytes).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
pub fn copy_file(from: String, to: String) -> Result<(), String> {
    if let Some(parent) = Path::new(&to).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::copy(&from, &to).map(|_| ()).map_err(|e| format!("{from}: {e}"))
}

#[tauri::command]
pub fn path_exists(path: String) -> bool {
    Path::new(&path).exists()
}

/// Shows the file selected in Finder.
#[tauri::command]
pub fn reveal(path: String) -> Result<(), String> {
    Command::new("open")
        .arg("-R")
        .arg(&path)
        .status()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Writes plain text directly to the OS clipboard (works reliably from native menu callbacks).
#[tauri::command]
pub fn copy_text(text: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("pbcopy");
    #[cfg(target_os = "windows")]
    let mut cmd = Command::new("clip");
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = Command::new("xclip");
        c.args(["-selection", "clipboard"]);
        c
    };

    let mut child = cmd
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("clipboard command failed".into())
    }
}

const SOURCE_EXT: &[&str] = &[
    "tex", "bib", "bbl", "sty", "cls", "bst", "bbx", "cbx", "def", "cfg", "clo", "png", "jpg", "jpeg",
    "pdf", "eps", "tikz", "csv", "dat",
];

/// Zips the sources needed to rebuild the paper (arXiv-style), including the
/// compiled bibliography so the archive builds without BibTeX.
#[tauri::command]
pub fn export_source_zip(root: String, main: String, dest: String) -> Result<(), String> {
    let root_path = PathBuf::from(&root);
    let mut files = Vec::new();
    walk(&root_path, &root_path, &mut files);
    let rels: Vec<String> = files
        .into_iter()
        .filter(|e| !e.is_dir)
        .filter(|e| {
            Path::new(&e.rel)
                .extension()
                .map(|x| SOURCE_EXT.contains(&x.to_string_lossy().to_lowercase().as_str()))
                .unwrap_or(false)
        })
        .map(|e| e.rel)
        .collect();
    if rels.is_empty() {
        return Err("no source files found".into());
    }
    let _ = fs::remove_file(&dest); // zip would otherwise append to an old archive
    let run = |args: &[&str], files: &[String]| -> Result<(), String> {
        let out = Command::new("/usr/bin/zip")
            .current_dir(&root_path)
            .args(args)
            .arg(&dest)
            .args(files)
            .output()
            .map_err(|e| format!("failed to run zip: {e}"))?;
        if out.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).into_owned())
        }
    };
    run(&["-q", "-X"], &rels)?;
    let stem = Path::new(&main)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let bbl = format!("build/{stem}.bbl");
    if root_path.join(&bbl).exists() {
        run(&["-q", "-X", "-j"], &[bbl])?;
    }
    Ok(())
}

#[tauri::command]
pub fn create_file(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if p.exists() {
        return Err(format!("{} already exists", p.display()));
    }
    write_text(path, String::new())
}

#[tauri::command]
pub fn create_dir(path: String) -> Result<(), String> {
    fs::create_dir_all(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn move_entry(from: String, to: String) -> Result<String, String> {
    let src = Path::new(&from);
    let dest = Path::new(&to);
    if !src.exists() {
        return Err("file or folder not found".into());
    }
    if src == dest {
        return Ok(to);
    }
    if src.is_dir() && dest.starts_with(src) {
        return Err("cannot move a folder into itself".into());
    }
    let same_parent = src.parent() == dest.parent();
    let case_only = same_parent
        && src
            .file_name()
            .and_then(|a| a.to_str())
            .zip(dest.file_name().and_then(|b| b.to_str()))
            .map(|(a, b)| a.eq_ignore_ascii_case(b))
            .unwrap_or(false);
    if !case_only && dest.exists() {
        let name = dest.file_name().map(|n| n.to_string_lossy()).unwrap_or_default();
        return Err(format!("\"{name}\" already exists"));
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::rename(src, dest).map_err(|e| e.to_string())?;
    Ok(to)
}

#[tauri::command]
pub fn delete_entry(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Ok(());
    }
    if p.parent().is_none() {
        return Err("cannot delete root path".into());
    }
    if p.is_dir() {
        fs::remove_dir_all(p).map_err(|e| e.to_string())
    } else {
        fs::remove_file(p).map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn rename_project(
    state: tauri::State<'_, crate::AppState>,
    root: String,
    new_name: String,
) -> Result<String, String> {
    let trimmed = new_name.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." || trimmed.contains('/') || trimmed.contains('\\') {
        return Err("invalid folder name".into());
    }
    let src = Path::new(&root);
    if !src.is_dir() {
        return Err("project folder not found".into());
    }
    let parent = src.parent().ok_or("cannot rename root directory")?;
    let dest = parent.join(trimmed);
    if dest == src {
        return Ok(root);
    }
    let case_only = src
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.eq_ignore_ascii_case(trimmed))
        .unwrap_or(false);
    if !case_only && dest.exists() {
        return Err(format!("a folder named \"{trimmed}\" already exists"));
    }

    // Drop any active file watcher before renaming so it doesn't emit spurious events.
    if let Ok(mut slot) = state.watcher.lock() {
        *slot = None;
    }
    fs::rename(src, &dest).map_err(|e| e.to_string())?;
    let final_path = fs::canonicalize(&dest).unwrap_or(dest);
    Ok(final_path.to_string_lossy().into_owned())
}

const TEMPLATE_MAIN: &str = r"\documentclass[11pt]{article}
\usepackage[margin=1in]{geometry}
\usepackage{amsmath, amssymb}
\usepackage{graphicx}
\usepackage[hidelinks]{hyperref}

\title{Untitled}
\author{}
\date{\today}

\begin{document}
\maketitle

\begin{abstract}
\end{abstract}

\section{Introduction}
\label{sec:intro}


\bibliographystyle{plain}
\bibliography{refs}

\end{document}
";

const TEMPLATE_BIB: &str = "% Add BibTeX entries here.\n";
const TEMPLATE_GITIGNORE: &str = "build/\n.DS_Store\n.aporia/logs/\n";

/// Writes a starter paper into `dir` (never overwriting) and initializes git.
#[tauri::command]
pub fn new_project(dir: String) -> Result<String, String> {
    let root = PathBuf::from(&dir);
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let main = root.join("main.tex");
    for (name, content) in [
        ("main.tex", TEMPLATE_MAIN),
        ("refs.bib", TEMPLATE_BIB),
        (".gitignore", TEMPLATE_GITIGNORE),
    ] {
        let p = root.join(name);
        if !p.exists() {
            fs::write(&p, content).map_err(|e| e.to_string())?;
        }
    }
    fs::create_dir_all(root.join("figures")).map_err(|e| e.to_string())?;
    if !root.join(".git").exists() {
        let _ = Command::new("git").arg("init").arg("-q").current_dir(&root).status();
    }
    Ok(main.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Run with APORIA_TEST_PAPER=/path/to/compiled/paper to check the archive.
    #[test]
    fn source_zip_includes_bbl() {
        let Ok(root) = std::env::var("APORIA_TEST_PAPER") else { return };
        let dest = std::env::temp_dir().join("aporia-test.zip");
        let main = format!("{root}/main.tex");
        export_source_zip(root, main, dest.to_string_lossy().into_owned()).unwrap();
        let out = Command::new("unzip").arg("-l").arg(&dest).output().unwrap();
        let listing = String::from_utf8_lossy(&out.stdout);
        println!("{listing}");
        assert!(listing.contains("main.tex"));
        assert!(listing.contains("main.bbl"));
        assert!(!listing.contains("build/"));
    }
}
