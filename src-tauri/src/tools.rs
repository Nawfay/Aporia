//! Locating external binaries. Apps launched from Finder get a minimal PATH,
//! so Homebrew and TeX locations are added explicitly.

use std::env;
use std::fs;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

fn extra_dirs() -> Vec<PathBuf> {
    let mut dirs = vec![
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
        PathBuf::from("/Library/TeX/texbin"),
    ];
    if let Some(home) = env::var_os("HOME") {
        dirs.push(PathBuf::from(home).join(".cargo/bin"));
    }
    dirs
}

pub fn search_path() -> String {
    let mut parts: Vec<PathBuf> = env::var_os("PATH")
        .map(|p| env::split_paths(&p).collect())
        .unwrap_or_default();
    for dir in extra_dirs() {
        if !parts.contains(&dir) {
            parts.push(dir);
        }
    }
    env::join_paths(parts)
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default()
}

pub fn find(name: &str) -> Option<PathBuf> {
    env::split_paths(&search_path())
        .map(|dir| dir.join(name))
        .find(|p| p.is_file())
}

const CLI_SCRIPT: &str = r#"#!/bin/sh
set -e

APP="__APP_PATH__"
if [ ! -d "$APP" ] && [ -d "/Applications/Aporia.app" ]; then
  APP="/Applications/Aporia.app"
elif [ ! -d "$APP" ] && [ -d "$HOME/Applications/Aporia.app" ]; then
  APP="$HOME/Applications/Aporia.app"
fi

if [ $# -eq 0 ]; then
  if [ -d "$APP" ]; then
    exec open -na "$APP"
  else
    exec open -nb homes.nawaf.aporia
  fi
fi

TARGET="$1"
if [ -f "$TARGET" ]; then
  ABS="$(cd "$(dirname "$TARGET")" && pwd)/$(basename "$TARGET")"
elif [ -d "$TARGET" ]; then
  ABS="$(cd "$TARGET" && pwd)"
else
  echo "aporia: no such file or directory: $TARGET" >&2
  exit 1
fi

if [ -d "$APP" ]; then
  exec open -na "$APP" --args "$ABS"
else
  exec open -nb homes.nawaf.aporia --args "$ABS"
fi
"#;

fn current_app_bundle() -> String {
    if let Ok(exe) = env::current_exe() {
        // .../Aporia.app/Contents/MacOS/Aporia -> .../Aporia.app
        if let Some(bundle) = exe.parent().and_then(|p| p.parent()).and_then(|p| p.parent()) {
            if bundle.extension().and_then(|e| e.to_str()) == Some("app") {
                return bundle.to_string_lossy().into_owned();
            }
        }
    }
    "/Applications/Aporia.app".into()
}

fn try_write_cli(dir: &Path, content: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let dest = dir.join("aporia");
    fs::write(&dest, content).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    fs::set_permissions(&dest, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    Ok(dest)
}

/// Installs the `aporia` CLI launcher into a writable directory on PATH.
pub fn install_cli() -> Result<String, String> {
    let script = CLI_SCRIPT.replace("__APP_PATH__", &current_app_bundle());
    let mut candidates = vec![
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ];
    if let Some(home) = env::var_os("HOME") {
        candidates.push(PathBuf::from(home).join(".local/bin"));
    }

    let mut last_err = String::from("no writable bin directory found");
    for dir in candidates {
        if dir.starts_with("/opt") || dir.starts_with("/usr") {
            if !dir.is_dir() {
                continue;
            }
        }
        match try_write_cli(&dir, &script) {
            Ok(path) => return Ok(path.to_string_lossy().into_owned()),
            Err(e) => last_err = e,
        }
    }
    Err(last_err)
}
