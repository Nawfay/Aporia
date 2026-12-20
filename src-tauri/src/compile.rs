use crate::files::is_ignored;
use crate::tools;
use regex::Regex;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::LazyLock;
use std::time::{Instant, SystemTime};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    severity: &'static str,
    file: Option<String>,
    line: Option<u32>,
    message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompileResult {
    ok: bool,
    pdf: Option<String>,
    synctex: Option<String>,
    duration_ms: u64,
    diagnostics: Vec<Diagnostic>,
    output: String,
}

static FILE_DIAG: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(error|warning): (.+?):(\d+): (.+)$").unwrap());
static INPUT_LINE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"on input line (\d+)").unwrap());
static BOX_LINES: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"at lines? (\d+)").unwrap());

/// Generic tectonic errors that only restate that a TeX error happened.
const NOISE: &[&str] = &[
    "something bad happened inside",
    "engine had an unrecoverable error",
    "halted on potentially-recoverable error",
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedBuild {
    pdf: String,
    synctex: Option<String>,
    fresh: bool,
}

fn newest_source_mtime(root: &Path, dir: &Path) -> Option<SystemTime> {
    let Ok(read) = fs::read_dir(dir) else { return None };
    let mut newest: Option<SystemTime> = None;
    for entry in read.flatten() {
        let path = entry.path();
        let Ok(rel) = path.strip_prefix(root) else { continue };
        if is_ignored(rel) {
            continue;
        }
        let mtime = if path.is_dir() {
            newest_source_mtime(root, &path)
        } else {
            entry.metadata().ok().and_then(|m| m.modified().ok())
        };
        if let Some(t) = mtime {
            if newest.map_or(true, |cur| t > cur) {
                newest = Some(t);
            }
        }
    }
    newest
}

/// Returns an existing compiled PDF from `build/` if present, plus whether it is newer than all source files.
#[tauri::command]
pub fn cached_build(root: String, main: String) -> Option<CachedBuild> {
    let root_p = Path::new(&root);
    let main_p = Path::new(&main);
    let stem = main_p.file_stem()?.to_string_lossy();
    let outdir = root_p.join("build");
    let pdf = outdir.join(format!("{stem}.pdf"));
    if !pdf.is_file() {
        return None;
    }
    let synctex = outdir.join(format!("{stem}.synctex.gz"));
    let pdf_mtime = fs::metadata(&pdf).ok().and_then(|m| m.modified().ok());
    let src_mtime = newest_source_mtime(root_p, root_p);
    let fresh = match (pdf_mtime, src_mtime) {
        (Some(p), Some(s)) => p >= s,
        (Some(_), None) => true,
        _ => false,
    };
    Some(CachedBuild {
        pdf: pdf.to_string_lossy().into_owned(),
        synctex: synctex.is_file().then(|| synctex.to_string_lossy().into_owned()),
        fresh,
    })
}

#[tauri::command]
pub fn tectonic_path() -> Option<String> {
    tools::find("tectonic").map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn compile(root: String, main: String) -> Result<CompileResult, String> {
    tauri::async_runtime::spawn_blocking(move || run(Path::new(&root), Path::new(&main)))
        .await
        .map_err(|e| e.to_string())?
}

fn run(root: &Path, main: &Path) -> Result<CompileResult, String> {
    let tectonic = tools::find("tectonic")
        .ok_or("Tectonic isn't installed. Install it with `brew install tectonic`.")?;
    let cwd = main.parent().ok_or("main file has no parent directory")?;
    let stem = main
        .file_stem()
        .ok_or("main file has no name")?
        .to_string_lossy()
        .into_owned();
    let outdir = root.join("build");
    fs::create_dir_all(&outdir).map_err(|e| e.to_string())?;

    let start = Instant::now();
    let output = Command::new(tectonic)
        .current_dir(cwd)
        .env("PATH", tools::search_path())
        .args(["--keep-logs", "--keep-intermediates", "--synctex", "--outdir"])
        .arg(&outdir)
        .arg(main.file_name().unwrap())
        .output()
        .map_err(|e| format!("failed to run tectonic: {e}"))?;
    let duration_ms = start.elapsed().as_millis() as u64;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let mut diagnostics = parse_stderr(&stderr, cwd);

    if let Ok(log) = fs::read(outdir.join(format!("{stem}.log"))) {
        let log = String::from_utf8_lossy(&log);
        for d in parse_log(&log, cwd) {
            let duplicate = diagnostics
                .iter()
                .any(|e| e.line == d.line && e.file == d.file && e.message == d.message);
            if !duplicate {
                diagnostics.push(d);
            }
        }
    }

    let ok = output.status.success();
    let pdf = outdir.join(format!("{stem}.pdf"));
    let synctex = outdir.join(format!("{stem}.synctex.gz"));
    Ok(CompileResult {
        ok,
        pdf: (ok && pdf.exists()).then(|| pdf.to_string_lossy().into_owned()),
        synctex: (ok && synctex.exists()).then(|| synctex.to_string_lossy().into_owned()),
        duration_ms,
        diagnostics,
        output: format!("{stdout}{stderr}"),
    })
}

fn resolve(cwd: &Path, file: &str) -> String {
    let p = PathBuf::from(file);
    let p = if p.is_absolute() { p } else { cwd.join(p) };
    fs::canonicalize(&p)
        .unwrap_or(p)
        .to_string_lossy()
        .into_owned()
}

fn parse_stderr(stderr: &str, cwd: &Path) -> Vec<Diagnostic> {
    let mut out = Vec::new();
    let mut generic = Vec::new();
    let mut in_dump = false;
    for line in stderr.lines() {
        // tectonic echoes the full TeX transcript between ==== rules; skip it
        if line.starts_with("=====") {
            in_dump = !in_dump;
            continue;
        }
        if in_dump {
            continue;
        }
        if let Some(c) = FILE_DIAG.captures(line) {
            out.push(Diagnostic {
                severity: if &c[1] == "error" { "error" } else { "warning" },
                file: Some(resolve(cwd, &c[2])),
                line: c[3].parse().ok(),
                message: c[4].to_string(),
            });
        } else if let Some(msg) = line
            .strip_prefix("error: ")
            .or_else(|| line.strip_prefix("caused by: "))
        {
            if !NOISE.iter().any(|n| msg.contains(n)) {
                generic.push(msg.to_string());
            }
        }
    }
    if out.iter().all(|d| d.severity != "error") && !generic.is_empty() {
        out.push(Diagnostic {
            severity: "error",
            file: None,
            line: None,
            message: generic.join(" — "),
        });
    }
    out
}

fn looks_like_file(token: &str) -> bool {
    let token = token.trim_matches('"');
    match token.rsplit_once('.') {
        Some((name, ext)) => {
            !name.is_empty()
                && !ext.is_empty()
                && ext.len() <= 4
                && ext.chars().all(|c| c.is_ascii_alphanumeric())
        }
        None => false,
    }
}

/// Extracts warnings from a TeX log, tracking which file was open via the
/// `(file ... )` nesting TeX writes as it reads inputs.
fn parse_log(log: &str, cwd: &Path) -> Vec<Diagnostic> {
    let mut out = Vec::new();
    let mut stack: Vec<Option<String>> = Vec::new();
    let lines: Vec<&str> = log.lines().collect();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let current = || {
            stack
                .iter()
                .rev()
                .flatten()
                .find(|f| f.ends_with(".tex"))
                .map(|f| resolve(cwd, f))
        };

        let warning = line.find("Warning: ").filter(|_| {
            line.starts_with("LaTeX Warning")
                || line.starts_with("Package ")
                || line.starts_with("Class ")
                || line.starts_with("LaTeX Font Warning")
        });
        if let Some(idx) = warning {
            let mut msg = line[idx + "Warning: ".len()..].trim().to_string();
            // Continuation lines are indented or prefixed with "(pkgname)".
            while i + 1 < lines.len() {
                let next = lines[i + 1];
                if next.trim().is_empty() {
                    break;
                }
                let cont = next.trim_start();
                let cont = if cont.starts_with('(') {
                    cont.split_once(')').map(|(_, r)| r.trim()).unwrap_or(cont)
                } else if next.starts_with(' ') {
                    cont
                } else {
                    break;
                };
                msg.push(' ');
                msg.push_str(cont);
                i += 1;
            }
            let skip = msg.contains("There were undefined references")
                || msg.contains("Label(s) may have changed")
                || msg.contains("Rerun to get");
            if !skip {
                let line_no = INPUT_LINE
                    .captures(&msg)
                    .and_then(|c| c[1].parse().ok());
                out.push(Diagnostic {
                    severity: "warning",
                    file: current(),
                    line: line_no,
                    message: msg,
                });
            }
            i += 1;
            continue;
        }

        if line.starts_with("Overfull \\hbox") || line.starts_with("Overfull \\vbox") {
            out.push(Diagnostic {
                severity: "info",
                file: current(),
                line: BOX_LINES.captures(line).and_then(|c| c[1].parse().ok()),
                message: line.to_string(),
            });
        }

        // Track file nesting.
        let bytes = line.as_bytes();
        let mut j = 0;
        while j < bytes.len() {
            match bytes[j] {
                b'(' => {
                    let rest = &line[j + 1..];
                    let end = rest
                        .find(|c: char| c.is_whitespace() || c == '(' || c == ')')
                        .unwrap_or(rest.len());
                    let token = &rest[..end];
                    stack.push(looks_like_file(token).then(|| token.trim_matches('"').to_string()));
                    j += 1 + end;
                }
                b')' => {
                    stack.pop();
                    j += 1;
                }
                _ => j += 1,
            }
        }
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stderr_file_errors() {
        let err = "error: bad.tex:4: Undefined control sequence\n\
                   error: something bad happened inside XeTeX; its output follows:\n\
                   ====\n! junk\n====\n\
                   error: the XeTeX engine had an unrecoverable error\n\
                   caused by: halted on potentially-recoverable error as specified\n";
        let d = parse_stderr(err, Path::new("/tmp/x"));
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].line, Some(4));
        assert!(d[0].file.as_ref().unwrap().ends_with("bad.tex"));
    }

    #[test]
    fn stderr_generic_error() {
        let d = parse_stderr("error: failed to open bundle\ncaused by: network down\n", Path::new("/"));
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].message, "failed to open bundle — network down");
    }

    #[test]
    fn log_warnings_track_files() {
        let log = "(main.tex (article.cls (size10.clo))\n\
                   (sections/two.tex\n\
                   LaTeX Warning: Reference `x' on page 1 undefined on input line 2.\n\
                   \n\
                   )\n\
                   Package natbib Warning: Citation `k' on page 1 undefined on input line 9.\n\
                   \n\
                   Overfull \\hbox (3.2pt too wide) in paragraph at lines 12--14\n";
        let d = parse_log(log, Path::new("/proj"));
        assert_eq!(d.len(), 3);
        assert_eq!(d[0].file.as_deref(), Some("/proj/sections/two.tex"));
        assert_eq!(d[0].line, Some(2));
        assert_eq!(d[1].file.as_deref(), Some("/proj/main.tex"));
        assert_eq!(d[1].line, Some(9));
        assert_eq!(d[2].severity, "info");
        assert_eq!(d[2].line, Some(12));
    }
}
