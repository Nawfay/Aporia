use crate::tools;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn git(root: &str, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("PATH", tools::search_path())
        .output()
        .map_err(|e| format!("failed to run git: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    if out.status.success() {
        Ok(stdout)
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if stderr.is_empty() { stdout.trim().to_string() } else { stderr })
    }
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFile {
    path: String,
    status: String,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    is_repo: bool,
    branch: Option<String>,
    upstream: Option<String>,
    ahead: u32,
    behind: u32,
    has_remote: bool,
    files: Vec<GitFile>,
}

fn parse_branch(header: &str, status: &mut GitStatus) {
    let header = header.trim_start_matches("## ");
    let (names, counts) = match header.split_once(" [") {
        Some((n, c)) => (n, c.trim_end_matches(']')),
        None => (header, ""),
    };
    let names = names
        .strip_prefix("No commits yet on ")
        .or_else(|| names.strip_prefix("Initial commit on "))
        .unwrap_or(names);
    match names.split_once("...") {
        Some((b, u)) => {
            status.branch = Some(b.to_string());
            status.upstream = Some(u.to_string());
        }
        None => status.branch = Some(names.to_string()),
    }
    for part in counts.split(", ") {
        if let Some(n) = part.strip_prefix("ahead ") {
            status.ahead = n.parse().unwrap_or(0);
        } else if let Some(n) = part.strip_prefix("behind ") {
            status.behind = n.parse().unwrap_or(0);
        }
    }
}

fn status(root: &str) -> Result<GitStatus, String> {
    let Ok(top) = git(root, &["rev-parse", "--show-toplevel"]) else {
        return Ok(GitStatus::default());
    };
    let top = PathBuf::from(top.trim());
    let root_canon = fs::canonicalize(root).unwrap_or_else(|_| PathBuf::from(root));
    let mut st = GitStatus { is_repo: true, ..Default::default() };
    let out = git(root, &["status", "--porcelain=v1", "-b", "-z", "--untracked-files=all"])?;
    let mut entries = out.split('\0').filter(|e| !e.is_empty());
    while let Some(entry) = entries.next() {
        if entry.starts_with("## ") {
            parse_branch(entry, &mut st);
            continue;
        }
        if entry.len() < 4 {
            continue;
        }
        let (xy, path) = entry.split_at(3);
        let xy: Vec<char> = xy.chars().collect();
        if xy[0] == 'R' || xy[0] == 'C' {
            entries.next(); // original path of a rename
        }
        let code = if xy[0] == '?' {
            '?'
        } else if xy[1] != ' ' {
            xy[1]
        } else {
            xy[0]
        };
        let abs = top.join(path);
        // Report paths under the project root as the caller spelled it.
        if let Ok(rel) = abs.strip_prefix(&root_canon) {
            st.files.push(GitFile {
                path: Path::new(root).join(rel).to_string_lossy().into_owned(),
                status: code.to_string(),
            });
        }
    }
    st.has_remote = git(root, &["remote"]).map(|r| !r.trim().is_empty()).unwrap_or(false);
    Ok(st)
}

#[tauri::command]
pub async fn git_status(root: String) -> Result<GitStatus, String> {
    blocking(move || status(&root)).await
}

fn show(root: &str, rev: &str, path: &str) -> Result<Option<String>, String> {
    let rel = Path::new(path)
        .strip_prefix(root)
        .map_err(|_| "file is outside the project".to_string())?;
    let spec = format!("{rev}:./{}", rel.to_string_lossy());
    Ok(git(root, &["show", &spec]).ok())
}

/// Contents of `path` at HEAD, or None if it isn't committed.
#[tauri::command]
pub async fn git_show_head(root: String, path: String) -> Result<Option<String>, String> {
    blocking(move || show(&root, "HEAD", &path)).await
}

/// Contents of `path` at any revision, or None if it doesn't exist there.
#[tauri::command]
pub async fn git_show_file(root: String, rev: String, path: String) -> Result<Option<String>, String> {
    blocking(move || show(&root, &resolve_rev(&root, &rev), &path)).await
}

/// git's well-known empty tree, used as the parent of a root commit.
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

fn resolve_rev(root: &str, rev: &str) -> String {
    let check = format!("{rev}^{{commit}}");
    if rev.ends_with('^') && git(root, &["rev-parse", "--verify", "-q", &check]).is_err() {
        EMPTY_TREE.to_string()
    } else {
        rev.to_string()
    }
}

/// Files that differ between two revisions; `to: None` means the working tree.
#[tauri::command]
pub async fn git_diff_files(root: String, from: String, to: Option<String>) -> Result<Vec<GitFile>, String> {
    blocking(move || {
        let top = PathBuf::from(git(&root, &["rev-parse", "--show-toplevel"])?.trim());
        let root_canon = fs::canonicalize(&root).unwrap_or_else(|_| PathBuf::from(&root));
        let from = resolve_rev(&root, &from);
        let mut args = vec!["diff", "--name-status", "-z", "--no-renames", from.as_str()];
        if let Some(to) = to.as_deref() {
            args.push(to);
        }
        args.extend(["--", "."]);
        let out = git(&root, &args)?;
        let parts: Vec<&str> = out.split('\0').filter(|p| !p.is_empty()).collect();
        Ok(parts
            .chunks(2)
            .filter_map(|pair| {
                let [status, path] = pair else { return None };
                let rel = top.join(path).strip_prefix(&root_canon).ok()?.to_path_buf();
                Some(GitFile {
                    path: Path::new(&root).join(rel).to_string_lossy().into_owned(),
                    status: status.chars().next()?.to_string(),
                })
            })
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn git_commit(root: String, message: String) -> Result<String, String> {
    blocking(move || {
        git(&root, &["add", "-A", "."])?;
        git(&root, &["commit", "-q", "-m", &message])
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    hash: String,
    subject: String,
    when: String,
    author: String,
}

#[tauri::command]
pub async fn git_log(root: String) -> Result<Vec<Commit>, String> {
    blocking(move || {
        let Ok(out) = git(&root, &["log", "-n", "50", "--pretty=format:%h%x1f%s%x1f%ar%x1f%an%x1e"]) else {
            return Ok(Vec::new()); // no commits yet
        };
        Ok(out
            .split('\x1e')
            .filter_map(|rec| {
                let mut f = rec.trim().split('\x1f');
                Some(Commit {
                    hash: f.next()?.to_string(),
                    subject: f.next()?.to_string(),
                    when: f.next()?.to_string(),
                    author: f.next()?.to_string(),
                })
            })
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn git_push(root: String) -> Result<String, String> {
    blocking(move || {
        let has_upstream = git(&root, &["rev-parse", "--abbrev-ref", "@{u}"]).is_ok();
        if has_upstream {
            git(&root, &["push"])
        } else {
            git(&root, &["push", "-u", "origin", "HEAD"])
        }
    })
    .await
}

#[tauri::command]
pub async fn git_pull(root: String) -> Result<String, String> {
    blocking(move || git(&root, &["pull", "--ff-only"])).await
}

#[tauri::command]
pub async fn git_init(root: String) -> Result<(), String> {
    blocking(move || {
        git(&root, &["init", "-q"])?;
        let ignore = Path::new(&root).join(".gitignore");
        if !ignore.exists() {
            fs::write(ignore, "build/\n.DS_Store\n.aporia/logs/\n").map_err(|e| e.to_string())?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn git_discard_file(root: String, path: String, status: String) -> Result<(), String> {
    blocking(move || {
        let p = Path::new(&path);
        let rel = p
            .strip_prefix(&root)
            .map_err(|_| "file is outside the project".to_string())?;
        let rel_str = rel.to_string_lossy().into_owned();
        if status == "?" {
            if p.is_dir() {
                fs::remove_dir_all(p).map_err(|e| e.to_string())?;
            } else if p.exists() {
                fs::remove_file(p).map_err(|e| e.to_string())?;
            }
            return Ok(());
        }
        let has_head = git(&root, &["rev-parse", "--verify", "-q", "HEAD"]).is_ok();
        if !has_head {
            return Err("no commits yet — nothing to discard to".into());
        }
        // Unstage if staged, then restore from HEAD (or remove if newly added to index).
        let in_head = git(&root, &["cat-file", "-e", &format!("HEAD:{rel_str}")]).is_ok();
        if in_head {
            git(&root, &["checkout", "HEAD", "--", &rel_str])?;
        } else {
            let _ = git(&root, &["rm", "--cached", "-f", "--", &rel_str]);
            if p.is_dir() {
                fs::remove_dir_all(p).map_err(|e| e.to_string())?;
            } else if p.exists() {
                fs::remove_file(p).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn git_discard_all(root: String) -> Result<(), String> {
    blocking(move || {
        let has_head = git(&root, &["rev-parse", "--verify", "-q", "HEAD"]).is_ok();
        if !has_head {
            return Err("no commits yet — nothing to discard to".into());
        }
        git(&root, &["checkout", "HEAD", "--", "."])?;
        git(&root, &["clean", "-fd", "--", "."])?;
        Ok(())
    })
    .await
}

fn infer_repo_name(url: &str) -> Option<String> {
    let trimmed = url.trim().trim_end_matches('/');
    let tail = trimmed.rsplit(['/', ':']).next()?;
    let name = tail.strip_suffix(".git").unwrap_or(tail).trim();
    if name.is_empty() || name == "." || name == ".." {
        None
    } else {
        Some(name.to_string())
    }
}

#[tauri::command]
pub async fn git_clone(url: String, parent_dir: String, folder_name: Option<String>) -> Result<String, String> {
    blocking(move || {
        let url = url.trim().to_string();
        if url.is_empty() {
            return Err("enter a git repository url".into());
        }
        let name = folder_name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| infer_repo_name(&url))
            .ok_or("could not infer folder name from url")?;
        if name.contains('/') || name.contains('\\') || name == "." || name == ".." {
            return Err("invalid folder name".into());
        }
        let dest = Path::new(&parent_dir).join(&name);
        if dest.exists() {
            return Err(format!("\"{name}\" already exists in that folder"));
        }
        let out = Command::new("git")
            .args(["clone", "--", &url])
            .arg(&dest)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("PATH", tools::search_path())
            .output()
            .map_err(|e| format!("failed to run git: {e}"))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if stderr.is_empty() { "git clone failed".into() } else { stderr });
        }
        let canon = fs::canonicalize(&dest).unwrap_or(dest);
        Ok(canon.to_string_lossy().into_owned())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn branch_header() {
        let mut st = GitStatus::default();
        parse_branch("## main...origin/main [ahead 2, behind 1]", &mut st);
        assert_eq!(st.branch.as_deref(), Some("main"));
        assert_eq!(st.upstream.as_deref(), Some("origin/main"));
        assert_eq!((st.ahead, st.behind), (2, 1));

        let mut st = GitStatus::default();
        parse_branch("## No commits yet on main", &mut st);
        assert_eq!(st.branch.as_deref(), Some("main"));
    }
}
