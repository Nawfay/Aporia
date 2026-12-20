//! A small SyncTeX reader: maps PDF positions to source lines and back.
//! Coordinates are returned in PDF points measured from the page's top-left.

use crate::AppState;
use flate2::read::GzDecoder;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// Scaled points per big point (1bp = 65536 * 72.27 / 72 sp).
const SP_PER_BP: f64 = 65781.76;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    VBox,
    HBox,
    Point,
}

#[derive(Clone, Copy, Debug)]
struct Record {
    kind: Kind,
    tag: u32,
    line: u32,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    d: f64,
}

impl Record {
    fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && x <= self.x + self.w && y >= self.y - self.h - 1.0 && y <= self.y + self.d + 1.0
    }
}

#[derive(Default)]
struct SyncData {
    inputs: HashMap<u32, PathBuf>,
    pages: Vec<Vec<Record>>,
}

#[derive(Default)]
pub struct Cache {
    key: Option<(PathBuf, SystemTime)>,
    data: SyncData,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForwardHit {
    page: usize,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InverseHit {
    file: String,
    line: u32,
}

fn canonical(p: &Path) -> PathBuf {
    fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

fn nums(s: &str) -> Vec<f64> {
    s.split(',').filter_map(|n| n.trim().parse().ok()).collect()
}

fn parse(text: &str, cwd: &Path) -> SyncData {
    let mut data = SyncData::default();
    let (mut unit, mut mag, mut xoff, mut yoff) = (1.0, 1000.0, 0.0, 0.0);
    let mut in_content = false;
    let mut page: Option<usize> = None;

    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("Input:") {
            if let Some((tag, path)) = rest.split_once(':') {
                if let (Ok(tag), false) = (tag.parse(), path.is_empty()) {
                    let p = PathBuf::from(path);
                    let p = if p.is_absolute() { p } else { cwd.join(p) };
                    data.inputs.insert(tag, canonical(&p));
                }
            }
            continue;
        }
        if !in_content {
            if let Some(v) = line.strip_prefix("Unit:") {
                unit = v.trim().parse().unwrap_or(1.0);
            } else if let Some(v) = line.strip_prefix("Magnification:") {
                mag = v.trim().parse().unwrap_or(1000.0);
            } else if let Some(v) = line.strip_prefix("X Offset:") {
                xoff = v.trim().parse().unwrap_or(0.0);
            } else if let Some(v) = line.strip_prefix("Y Offset:") {
                yoff = v.trim().parse().unwrap_or(0.0);
            } else if line.starts_with("Content:") {
                in_content = true;
            }
            continue;
        }
        if line.starts_with("Postamble:") {
            break;
        }
        let Some(first) = line.chars().next() else { continue };
        let body = &line[first.len_utf8()..];
        let kind = match first {
            '{' => {
                let n: usize = body.trim().parse().unwrap_or(data.pages.len() + 1);
                while data.pages.len() < n {
                    data.pages.push(Vec::new());
                }
                page = Some(n - 1);
                continue;
            }
            '}' => {
                page = None;
                continue;
            }
            '[' | 'v' => Kind::VBox,
            '(' | 'h' => Kind::HBox,
            'x' | 'k' | 'g' | '$' => Kind::Point,
            _ => continue,
        };
        let Some(p) = page else { continue };
        let mut parts = body.split(':');
        let (Some(tl), Some(pos)) = (parts.next(), parts.next()) else { continue };
        let tl = nums(tl);
        let pos = nums(pos);
        if tl.len() < 2 || pos.len() < 2 {
            continue;
        }
        let dims = parts.next().map(nums).unwrap_or_default();
        let scale = unit * (mag / 1000.0) / SP_PER_BP;
        let dim = |i: usize| dims.get(i).copied().unwrap_or(0.0) * scale;
        let (w, h, d) = match kind {
            Kind::Point => (0.0, 0.0, 0.0),
            _ => (dim(0), dim(1), dim(2)),
        };
        data.pages[p].push(Record {
            kind,
            tag: tl[0] as u32,
            line: tl[1] as u32,
            x: (pos[0] + xoff) * scale,
            y: (pos[1] + yoff) * scale,
            w: w.abs(),
            h,
            d,
        });
    }
    data
}

fn load<'a>(cache: &'a mut Cache, synctex: &Path, cwd: &Path) -> Result<&'a SyncData, String> {
    let mtime = fs::metadata(synctex)
        .and_then(|m| m.modified())
        .map_err(|e| format!("no synctex data: {e}"))?;
    let key = (synctex.to_path_buf(), mtime);
    if cache.key.as_ref() != Some(&key) {
        let file = fs::File::open(synctex).map_err(|e| e.to_string())?;
        let mut text = String::new();
        GzDecoder::new(file)
            .read_to_string(&mut text)
            .map_err(|e| format!("bad synctex file: {e}"))?;
        cache.data = parse(&text, cwd);
        cache.key = Some(key);
    }
    Ok(&cache.data)
}

fn forward(data: &SyncData, file: &Path, line: u32) -> Option<ForwardHit> {
    let file = canonical(file);
    let tags: Vec<u32> = data
        .inputs
        .iter()
        .filter(|(_, p)| **p == file)
        .map(|(t, _)| *t)
        .collect();
    if tags.is_empty() {
        return None;
    }
    // Blank or command-only lines produce no records; look nearby.
    let mut candidates: Vec<u32> = (line..line + 6).collect();
    candidates.extend((line.saturating_sub(5)..line).rev());
    for l in candidates {
        for (pi, recs) in data.pages.iter().enumerate() {
            let hits: Vec<&Record> = recs
                .iter()
                .filter(|r| r.kind != Kind::VBox && r.line == l && tags.contains(&r.tag))
                .collect();
            if hits.is_empty() {
                continue;
            }
            let top = hits.iter().map(|r| r.y - r.h.max(8.0)).fold(f64::MAX, f64::min);
            let bottom = hits.iter().map(|r| r.y + r.d.max(2.0)).fold(f64::MIN, f64::max);
            let left = hits.iter().map(|r| r.x).fold(f64::MAX, f64::min);
            let right = hits.iter().map(|r| r.x + r.w).fold(f64::MIN, f64::max);
            return Some(ForwardHit {
                page: pi + 1,
                x: left,
                y: top,
                width: (right - left).max(24.0),
                height: (bottom - top).max(10.0),
            });
        }
    }
    None
}

fn inverse(data: &SyncData, page: usize, x: f64, y: f64) -> Option<InverseHit> {
    let recs = data.pages.get(page.checked_sub(1)?)?;
    let known = |r: &&Record| data.inputs.contains_key(&r.tag) && r.line > 0;

    // Innermost horizontal box under the click, then the closest record on its line.
    let boxed = recs
        .iter()
        .filter(known)
        .filter(|r| r.kind == Kind::HBox && r.contains(x, y))
        .min_by(|a, b| (a.w * (a.h + a.d)).total_cmp(&(b.w * (b.h + b.d))));

    let best = match boxed {
        Some(b) => recs
            .iter()
            .filter(known)
            .filter(|r| r.kind == Kind::Point && (r.y - b.y).abs() < 0.5 && r.x >= b.x && r.x <= b.x + b.w)
            .min_by(|p, q| {
                // prefer the nearest record to the left of the click
                let score = |r: &Record| if r.x <= x { x - r.x } else { (r.x - x) * 3.0 };
                score(p).total_cmp(&score(q))
            })
            .or(Some(b)),
        None => recs.iter().filter(known).filter(|r| r.kind != Kind::VBox).min_by(|p, q| {
            let dist = |r: &Record| {
                let dx = if x < r.x { r.x - x } else { (x - r.x - r.w).max(0.0) };
                let top = r.y - r.h;
                let dy = if y < top { top - y } else { (y - r.y - r.d).max(0.0) };
                dx + dy * 3.0
            };
            dist(p).total_cmp(&dist(q))
        }),
    }?;

    Some(InverseHit {
        file: data.inputs.get(&best.tag)?.to_string_lossy().into_owned(),
        line: best.line,
    })
}

fn cwd_of(main: &str) -> PathBuf {
    Path::new(main).parent().map(Path::to_path_buf).unwrap_or_default()
}

#[tauri::command]
pub fn synctex_forward(
    state: tauri::State<'_, AppState>,
    synctex: String,
    main: String,
    file: String,
    line: u32,
) -> Result<Option<ForwardHit>, String> {
    let mut cache = state.synctex.lock().map_err(|e| e.to_string())?;
    let data = load(&mut cache, Path::new(&synctex), &cwd_of(&main))?;
    Ok(forward(data, Path::new(&file), line))
}

#[tauri::command]
pub fn synctex_inverse(
    state: tauri::State<'_, AppState>,
    synctex: String,
    main: String,
    page: usize,
    x: f64,
    y: f64,
) -> Result<Option<InverseHit>, String> {
    let mut cache = state.synctex.lock().map_err(|e| e.to_string())?;
    let data = load(&mut cache, Path::new(&synctex), &cwd_of(&main))?;
    Ok(inverse(data, page, x, y))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "SyncTeX Version:1
Input:1:/proj/main.tex
Input:2:
Output:pdf
Magnification:1000
Unit:1
X Offset:0
Y Offset:0
Content:
!459
{1
[1,13:4736287,46220575:26673152,41484288,0
(1,4:8799519,8865055:22609920,654940,5661
g1,4:8799519,8865055
)
(1,7:8799519,10301145:22609920,491520,163839
g1,5:10492314,10301145
g1,6:25458772,10301145
k1,7:31409439,10301145:549846
)
]
}1
Postamble:
";

    fn data() -> SyncData {
        parse(SAMPLE, Path::new("/proj"))
    }

    #[test]
    fn converts_units_to_points() {
        let d = data();
        let r = d.pages[0][1];
        assert!((r.x - 133.768).abs() < 0.01);
        assert!((r.y - 134.765).abs() < 0.01);
    }

    #[test]
    fn inverse_picks_word_level_line() {
        let d = data();
        // left part of the paragraph line maps to line 5, right part to line 6
        let a = inverse(&d, 1, 200.0, 155.0).unwrap();
        assert_eq!(a.line, 5);
        let b = inverse(&d, 1, 400.0, 155.0).unwrap();
        assert_eq!(b.line, 6);
    }

    #[test]
    fn forward_finds_line() {
        let d = data();
        let hit = forward(&d, Path::new("/proj/main.tex"), 4).unwrap();
        assert_eq!(hit.page, 1);
        assert!(hit.y < 134.8 && hit.y > 120.0);
        // a blank line falls through to the next one with content
        let hit = forward(&d, Path::new("/proj/main.tex"), 2).unwrap();
        assert_eq!(hit.page, 1);
    }
}
