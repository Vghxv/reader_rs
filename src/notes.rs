//! The notes sidecar file (`book.pdf.notes.json`): model, paths, load/save.
//!
//! Coordinates: `rects` are `[x0, y0, x1, y1]` and `pos.y` is a single value, all as fractions
//! (0–1) of the rendered page's width and height, measured from its top-left corner (y grows
//! downward), using the page's own /Rotate. They do not depend on zoom. Pages are 1-based.

use anyhow::{Context, Result, anyhow, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::cmp::Ordering;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

pub const SIDECAR_SUFFIX: &str = ".notes.json";
pub const MARKDOWN_SUFFIX: &str = ".notes.md";
pub const BACKUP_SUFFIX: &str = ".bak";
pub const FORMAT_VERSION: u32 = 1;
/// Highlight colour of a note that doesn't name one.
pub const DEFAULT_COLOR: &str = "yellow";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct NotesFile {
    pub version: u32,
    pub pdf: PdfInfo,
    #[serde(default)]
    pub notes: Vec<Note>,
    /// Unknown fields are kept so newer clients don't lose data through an older host.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PdfInfo {
    #[serde(default)]
    pub file_name: String,
    #[serde(default)]
    pub fingerprint: String,
    #[serde(default)]
    pub num_pages: u32,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Note {
    pub id: String,
    #[serde(default)]
    pub created: String,
    #[serde(default)]
    pub updated: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub anchors: Vec<Anchor>,
    /// Position of a loose block (one with no anchors).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pos: Option<Pos>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Anchor {
    pub page: u32,
    #[serde(default)]
    pub rects: Vec<[f64; 4]>,
    #[serde(default)]
    pub quote: String,
    #[serde(default)]
    pub prefix: String,
    #[serde(default)]
    pub suffix: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Pos {
    pub page: u32,
    pub y: f64,
}

impl Note {
    /// Reading-order key: (page, top). Must match `extension/src/order.js`.
    pub fn sort_key(&self) -> (u32, f64) {
        if let Some(a) = self.anchors.first() {
            let top = a
                .rects
                .iter()
                .map(|r| r[1].min(r[3]))
                .fold(f64::INFINITY, f64::min);
            return (a.page, if top.is_finite() { top } else { 0.0 });
        }
        match self.pos {
            Some(p) => (p.page, p.y),
            None => (u32::MAX, f64::INFINITY),
        }
    }

    pub fn page(&self) -> u32 {
        self.sort_key().0
    }
}

pub fn compare_notes(a: &Note, b: &Note) -> Ordering {
    let (pa, ya) = a.sort_key();
    let (pb, yb) = b.sort_key();
    pa.cmp(&pb)
        .then(ya.partial_cmp(&yb).unwrap_or(Ordering::Equal))
        .then_with(|| a.created.cmp(&b.created))
        .then_with(|| a.id.cmp(&b.id))
}

impl NotesFile {
    pub fn sort(&mut self) {
        self.notes.sort_by(compare_notes);
    }

    pub fn to_pretty_json(&self) -> Result<String> {
        let mut s = serde_json::to_string_pretty(self)?;
        s.push('\n');
        Ok(s)
    }
}

/// Accepts `file:///…` URLs or absolute paths; returns the canonical path of an existing `.pdf`.
pub fn resolve_pdf(input: &str) -> Result<PathBuf> {
    let raw = if input.starts_with("file://") {
        url::Url::parse(input)
            .ok()
            .and_then(|u| u.to_file_path().ok())
            .ok_or_else(|| anyhow!("not a valid file URL: {input}"))?
    } else {
        PathBuf::from(input)
    };
    if !raw.is_absolute() {
        bail!("path must be absolute: {}", raw.display());
    }
    if !has_pdf_ext(&raw) {
        bail!("not a .pdf file: {}", raw.display());
    }
    let canon = raw
        .canonicalize()
        .with_context(|| format!("cannot open {}", raw.display()))?;
    if !canon.is_file() || !has_pdf_ext(&canon) {
        bail!("not a .pdf file: {}", canon.display());
    }
    Ok(canon)
}

fn has_pdf_ext(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
}

/// `path` with `suffix` appended to its file name (`book.pdf` → `book.pdf<suffix>`).
fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(suffix);
    path.with_file_name(name)
}

pub fn sidecar_path(pdf: &Path) -> PathBuf {
    with_suffix(pdf, SIDECAR_SUFFIX)
}

pub fn markdown_path(pdf: &Path) -> PathBuf {
    with_suffix(pdf, MARKDOWN_SUFFIX)
}

/// The last component of `path` as a string ("" if there is none).
pub fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// mtime in nanoseconds since the epoch, as a string (too big for a JS number).
pub fn mtime_of(path: &Path) -> Option<String> {
    let modified = fs::metadata(path).ok()?.modified().ok()?;
    let ns = modified.duration_since(UNIX_EPOCH).ok()?.as_nanos();
    Some(ns.to_string())
}

pub fn load(path: &Path) -> Result<Option<NotesFile>> {
    let text = match fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e).with_context(|| format!("reading {}", path.display())),
    };
    let file: NotesFile =
        serde_json::from_str(&text).with_context(|| format!("parsing {}", path.display()))?;
    Ok(Some(file))
}

/// The notes saved for `pdf`; an error if there are none yet.
pub fn load_for(pdf: &Path) -> Result<NotesFile> {
    load(&sidecar_path(pdf))?.ok_or_else(|| anyhow!("no notes yet for {}", pdf.display()))
}

/// Writes `notes` atomically: temp file in the same folder, fsync, rename.
pub fn save_atomic(path: &Path, notes: &NotesFile) -> Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| anyhow!("no parent folder for {}", path.display()))?;
    let text = notes.to_pretty_json()?;
    let mut tmp = tempfile::Builder::new()
        .prefix(".reader_rs-")
        .suffix(".tmp")
        .tempfile_in(dir)
        .with_context(|| format!("creating temp file in {}", dir.display()))?;
    tmp.write_all(text.as_bytes())?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)
        .with_context(|| format!("replacing {}", path.display()))?;
    Ok(())
}

/// Copies an existing sidecar to `<sidecar>.bak`. Returns whether a copy was made.
pub fn backup(path: &Path) -> Result<bool> {
    if !path.exists() {
        return Ok(false);
    }
    fs::copy(path, with_suffix(path, BACKUP_SUFFIX))?;
    Ok(true)
}

#[derive(Debug, Clone, Serialize)]
pub struct Orphan {
    pub path: String,
    pub file_name: String,
    pub pdf_name: String,
    pub notes_count: usize,
}

/// Sidecars in `pdf`'s folder whose fingerprint matches but whose PDF no longer exists
/// (typically: the PDF was renamed and the notes file was left behind).
pub fn find_orphans(pdf: &Path, fingerprint: &str) -> Vec<Orphan> {
    let Some(dir) = pdf.parent() else {
        return vec![];
    };
    let Ok(entries) = fs::read_dir(dir) else {
        return vec![];
    };
    let mut out = vec![];
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let Some(pdf_name) = name.strip_suffix(SIDECAR_SUFFIX) else {
            continue;
        };
        if path.with_file_name(pdf_name).exists() {
            continue; // still belongs to an existing PDF
        }
        if let Ok(Some(f)) = load(&path)
            && !fingerprint.is_empty()
            && f.pdf.fingerprint == fingerprint
        {
            out.push(Orphan {
                path: path.to_string_lossy().into_owned(),
                file_name: name.to_string(),
                pdf_name: pdf_name.to_string(),
                notes_count: f.notes.len(),
            });
        }
    }
    out.sort_by(|a, b| a.file_name.cmp(&b.file_name));
    out
}

/// Moves an orphaned sidecar so it belongs to `pdf`. `from` must be a sidecar in the same folder.
pub fn adopt(pdf: &Path, from: &Path) -> Result<NotesFile> {
    let target = sidecar_path(pdf);
    let from = from
        .canonicalize()
        .with_context(|| format!("cannot open {}", from.display()))?;
    if from.parent() != pdf.parent() {
        bail!("notes file must be in the same folder as the PDF");
    }
    let is_sidecar = from
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.ends_with(SIDECAR_SUFFIX));
    if !is_sidecar {
        bail!("not a notes file: {}", from.display());
    }
    if target.exists() {
        bail!("{} already exists", target.display());
    }
    let mut file = load(&from)?.ok_or_else(|| anyhow!("{} vanished", from.display()))?;
    file.pdf.file_name = file_name(pdf);
    save_atomic(&target, &file)?;
    fs::remove_file(&from)?;
    Ok(file)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use serde_json::json;

    pub fn sample() -> NotesFile {
        serde_json::from_value(json!({
            "version": 1,
            "pdf": {"file_name": "book.pdf", "fingerprint": "abc", "num_pages": 3},
            "notes": [
                {"id": "b", "created": "2026-01-02", "body": "second on p1",
                 "anchors": [{"page": 1, "rects": [[10, 300, 100, 312]], "quote": "later"}]},
                {"id": "loose", "created": "2026-01-03", "body": "between", "anchors": [],
                 "pos": {"page": 1, "y": 200}},
                {"id": "c", "created": "2026-01-01", "body": "page two",
                 "anchors": [{"page": 2, "rects": [[10, 50, 100, 62]], "quote": "p2 text"}]},
                {"id": "a", "created": "2026-01-01", "body": "first on p1", "color": "yellow",
                 "anchors": [{"page": 1, "rects": [[10, 100, 100, 112], [10, 88, 50, 99]], "quote": "earlier"}],
                 "future_field": {"kept": true}}
            ]
        }))
        .unwrap()
    }

    #[test]
    fn sorts_in_reading_order_with_loose_blocks() {
        let mut f = sample();
        f.sort();
        let ids: Vec<_> = f.notes.iter().map(|n| n.id.as_str()).collect();
        assert_eq!(ids, ["a", "loose", "b", "c"]);
        assert_eq!(f.notes[0].sort_key(), (1, 88.0)); // min top across rects
    }

    #[test]
    fn unknown_fields_survive_round_trip() {
        let f = sample();
        let text = f.to_pretty_json().unwrap();
        assert!(text.contains("future_field"));
        let back: NotesFile = serde_json::from_str(&text).unwrap();
        assert_eq!(back, f);
    }

    #[test]
    fn sidecar_paths() {
        let p = Path::new("/a/b/My Book.pdf");
        assert_eq!(sidecar_path(p), Path::new("/a/b/My Book.pdf.notes.json"));
        assert_eq!(markdown_path(p), Path::new("/a/b/My Book.pdf.notes.md"));
    }

    #[test]
    fn resolve_rejects_non_pdf_and_relative() {
        let dir = tempfile::tempdir().unwrap();
        let txt = dir.path().join("x.txt");
        fs::write(&txt, "hi").unwrap();
        assert!(resolve_pdf(txt.to_str().unwrap()).is_err());
        assert!(resolve_pdf("relative.pdf").is_err());
        assert!(resolve_pdf(dir.path().join("missing.pdf").to_str().unwrap()).is_err());
        // a directory named *.pdf is not a file
        let d = dir.path().join("dir.pdf");
        fs::create_dir(&d).unwrap();
        assert!(resolve_pdf(d.to_str().unwrap()).is_err());
    }

    #[test]
    fn resolve_accepts_file_urls_with_spaces() {
        let dir = tempfile::tempdir().unwrap();
        let pdf = dir.path().join("My Book.PDF");
        fs::write(&pdf, "%PDF").unwrap();
        let url = url::Url::from_file_path(&pdf).unwrap();
        assert!(url.as_str().contains("My%20Book"));
        assert_eq!(
            resolve_pdf(url.as_str()).unwrap(),
            pdf.canonicalize().unwrap()
        );
    }

    #[test]
    fn atomic_save_and_backup() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("book.pdf.notes.json");
        assert!(!backup(&path).unwrap());
        save_atomic(&path, &sample()).unwrap();
        assert!(backup(&path).unwrap());
        let bak = dir.path().join("book.pdf.notes.json.bak");
        assert_eq!(fs::read(&bak).unwrap(), fs::read(&path).unwrap());
        assert_eq!(load(&path).unwrap().unwrap(), sample());
        // no temp files left behind
        let leftovers: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn finds_and_adopts_orphans() {
        let dir = tempfile::tempdir().unwrap();
        let old_sidecar = dir.path().join("old name.pdf.notes.json");
        save_atomic(&old_sidecar, &sample()).unwrap();
        // a sidecar whose PDF still exists is not an orphan
        fs::write(dir.path().join("other.pdf"), "%PDF").unwrap();
        save_atomic(&dir.path().join("other.pdf.notes.json"), &sample()).unwrap();

        let pdf = dir.path().join("new name.pdf");
        fs::write(&pdf, "%PDF").unwrap();
        let pdf = pdf.canonicalize().unwrap();

        assert!(find_orphans(&pdf, "nope").is_empty());
        let orphans = find_orphans(&pdf, "abc");
        assert_eq!(orphans.len(), 1);
        assert_eq!(orphans[0].pdf_name, "old name.pdf");
        assert_eq!(orphans[0].notes_count, 4);

        let adopted = adopt(&pdf, Path::new(&orphans[0].path)).unwrap();
        assert_eq!(adopted.pdf.file_name, "new name.pdf");
        assert!(!old_sidecar.exists());
        assert!(sidecar_path(&pdf).exists());
    }
}
