//! Native messaging host: length-prefixed JSON over stdin/stdout.
//!
//! The browser limits a single host→browser message to 1 MB, so responses bigger than
//! `MAX_MESSAGE` are sent as several `{"id","chunk","of","data"}` messages that the
//! extension (`extension/src/host.js`) joins back together before parsing.

use crate::export;
use crate::notes::{self, NotesFile};
use crate::protocol::{Envelope, Request, code};
use anyhow::{Result, bail};
use base64::Engine;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

/// Keep well under the browser's 1 MB host→browser limit.
pub const MAX_MESSAGE: usize = 900 * 1024;
/// Chunk payloads are JSON text embedded in a JSON string; escaping can at most double it.
pub const CHUNK_BYTES: usize = 400 * 1024;
/// Browser→host messages are capped at 64 MiB by Chromium; refuse anything absurd.
const MAX_INCOMING: u32 = 64 * 1024 * 1024;

pub fn read_message<R: Read>(r: &mut R) -> Result<Option<Vec<u8>>> {
    let mut len = [0u8; 4];
    match r.read_exact(&mut len) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e.into()),
    }
    let len = u32::from_ne_bytes(len);
    if len > MAX_INCOMING {
        bail!("incoming message too large: {len} bytes");
    }
    let mut buf = vec![0u8; len as usize];
    r.read_exact(&mut buf)?;
    Ok(Some(buf))
}

pub fn write_message<W: Write>(w: &mut W, payload: &[u8]) -> Result<()> {
    let len = u32::try_from(payload.len())?;
    w.write_all(&len.to_ne_bytes())?;
    w.write_all(payload)?;
    w.flush()?;
    Ok(())
}

/// Splits a serialized response into frames that each fit the browser's limit.
pub fn frames_for(id: u64, response: &str) -> Vec<String> {
    if response.len() <= MAX_MESSAGE {
        return vec![response.to_string()];
    }
    let mut pieces = vec![];
    let mut rest = response;
    while !rest.is_empty() {
        let mut cut = CHUNK_BYTES.min(rest.len());
        while !rest.is_char_boundary(cut) {
            cut -= 1;
        }
        pieces.push(&rest[..cut]);
        rest = &rest[cut..];
    }
    let of = pieces.len();
    pieces
        .into_iter()
        .enumerate()
        .map(|(i, data)| json!({"id": id, "chunk": i, "of": of, "data": data}).to_string())
        .collect()
}

#[derive(Default)]
pub struct Host {
    /// Sidecars already backed up during this connection (one `.bak` per session).
    backed_up: HashSet<PathBuf>,
}

struct Failure {
    code: &'static str,
    message: String,
}

impl Failure {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl From<anyhow::Error> for Failure {
    fn from(e: anyhow::Error) -> Self {
        Failure::new(code::INTERNAL, format!("{e:#}"))
    }
}

fn pdf_path(input: &str) -> Result<PathBuf, Failure> {
    notes::resolve_pdf(input).map_err(|e| Failure::new(code::BAD_PATH, format!("{e:#}")))
}

impl Host {
    /// Handles one raw request and returns the serialized response.
    pub fn handle_raw(&mut self, raw: &[u8]) -> (u64, String) {
        let env: Envelope = match serde_json::from_slice(raw) {
            Ok(env) => env,
            Err(e) => {
                let id = serde_json::from_slice::<Value>(raw)
                    .ok()
                    .and_then(|v| v.get("id").and_then(Value::as_u64))
                    .unwrap_or(0);
                let resp = json!({"id": id, "ok": false, "code": code::INTERNAL,
                                  "error": format!("bad request: {e}")});
                return (id, resp.to_string());
            }
        };
        let id = env.id;
        let resp = match self.dispatch(env.request) {
            Ok(Value::Object(mut map)) => {
                map.insert("id".into(), id.into());
                map.insert("ok".into(), true.into());
                Value::Object(map)
            }
            Ok(other) => json!({"id": id, "ok": true, "value": other}),
            Err(f) => json!({"id": id, "ok": false, "code": f.code, "error": f.message}),
        };
        (id, resp.to_string())
    }

    /// Saves unless the file changed on disk since the client loaded it (`base_mtime`), or `force`.
    /// The first save to each sidecar in a session backs up what was there.
    fn save_notes(
        &mut self,
        pdf: &Path,
        value: Value,
        base_mtime: Option<String>,
        force: bool,
    ) -> Result<Value, Failure> {
        let sidecar = notes::sidecar_path(pdf);
        let mut file: NotesFile = serde_json::from_value(value)
            .map_err(|e| Failure::new(code::INTERNAL, format!("invalid notes: {e}")))?;
        if !force && notes::mtime_of(&sidecar) != base_mtime {
            return Err(Failure::new(
                code::CONFLICT,
                "the notes file was changed elsewhere since it was loaded",
            ));
        }
        if self.backed_up.insert(sidecar.clone()) {
            notes::backup(&sidecar)?;
        }
        file.version = notes::FORMAT_VERSION;
        file.pdf.file_name = notes::file_name(pdf);
        file.sort();
        notes::save_atomic(&sidecar, &file)?;
        Ok(json!({"mtime": notes::mtime_of(&sidecar)}))
    }

    fn dispatch(&mut self, req: Request) -> Result<Value, Failure> {
        match req {
            Request::Hello => Ok(json!({"version": env!("CARGO_PKG_VERSION")})),

            Request::LoadNotes { pdf, fingerprint } => {
                let pdf = pdf_path(&pdf)?;
                let sidecar = notes::sidecar_path(&pdf);
                let file = notes::load(&sidecar)?;
                let orphans = match (&file, fingerprint.as_deref()) {
                    (None, Some(fp)) => notes::find_orphans(&pdf, fp),
                    _ => vec![],
                };
                Ok(json!({
                    "path": pdf.to_string_lossy(),
                    "sidecar": sidecar.to_string_lossy(),
                    "notes": file,
                    "mtime": notes::mtime_of(&sidecar),
                    "orphans": orphans,
                }))
            }

            Request::SaveNotes {
                pdf,
                notes,
                base_mtime,
                force,
            } => self.save_notes(&pdf_path(&pdf)?, notes, base_mtime, force),

            Request::AdoptNotes { pdf, from } => {
                let pdf = pdf_path(&pdf)?;
                let file = notes::adopt(&pdf, Path::new(&from))?;
                let sidecar = notes::sidecar_path(&pdf);
                Ok(json!({"notes": file, "mtime": notes::mtime_of(&sidecar)}))
            }

            Request::ExportMd { pdf } => {
                let pdf = pdf_path(&pdf)?;
                let (path, markdown) = export::export_file(&pdf)?;
                Ok(json!({"path": path.to_string_lossy(), "markdown": markdown}))
            }

            Request::ReadPdf { pdf } => {
                let pdf = pdf_path(&pdf)?;
                let bytes = std::fs::read(&pdf)
                    .map_err(|e| Failure::new(code::NOT_FOUND, e.to_string()))?;
                let data = base64::engine::general_purpose::STANDARD.encode(bytes);
                Ok(json!({"data": data}))
            }
        }
    }
}

/// Runs until the browser closes stdin (the viewer tab closed).
pub fn run() -> Result<()> {
    let mut input = BufReader::new(io::stdin().lock());
    let mut output = BufWriter::new(io::stdout().lock());
    let mut host = Host::default();
    while let Some(raw) = read_message(&mut input)? {
        let (id, response) = host.handle_raw(&raw);
        for frame in frames_for(id, &response) {
            write_message(&mut output, frame.as_bytes())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn framing_round_trip() {
        let mut buf = vec![];
        write_message(&mut buf, br#"{"a":1}"#).unwrap();
        write_message(&mut buf, b"{}").unwrap();
        assert_eq!(&buf[..4], &7u32.to_ne_bytes());
        let mut cur = Cursor::new(buf);
        assert_eq!(read_message(&mut cur).unwrap().unwrap(), br#"{"a":1}"#);
        assert_eq!(read_message(&mut cur).unwrap().unwrap(), b"{}");
        assert!(read_message(&mut cur).unwrap().is_none());
    }

    #[test]
    fn small_responses_are_not_chunked() {
        assert_eq!(
            frames_for(1, r#"{"id":1}"#),
            vec![r#"{"id":1}"#.to_string()]
        );
    }

    #[test]
    fn chunks_fit_and_reassemble() {
        // Worst case for escaping: lots of quotes/backslashes, plus multibyte chars.
        let body: String = "\"\\é€".repeat(400_000);
        let response = json!({"id": 9, "ok": true, "body": body}).to_string();
        assert!(response.len() > MAX_MESSAGE);
        let frames = frames_for(9, &response);
        assert!(frames.len() > 1);
        let mut joined = String::new();
        for (i, f) in frames.iter().enumerate() {
            assert!(f.len() < 1024 * 1024, "frame {i} is {} bytes", f.len());
            let v: Value = serde_json::from_str(f).unwrap();
            assert_eq!(v["id"], 9);
            assert_eq!(v["chunk"], i);
            assert_eq!(v["of"], frames.len());
            joined.push_str(v["data"].as_str().unwrap());
        }
        assert_eq!(joined, response);
    }

    fn call(host: &mut Host, req: Value) -> Value {
        let (_, resp) = host.handle_raw(req.to_string().as_bytes());
        serde_json::from_str(&resp).unwrap()
    }

    #[test]
    fn save_detects_conflicts() {
        let dir = tempfile::tempdir().unwrap();
        let pdf = dir.path().join("book.pdf");
        std::fs::write(&pdf, "%PDF").unwrap();
        let pdf = pdf.to_string_lossy().into_owned();
        let notes = serde_json::to_value(crate::notes::tests::sample()).unwrap();
        let mut host = Host::default();

        let r = call(&mut host, json!({"id": 1, "cmd": "load_notes", "pdf": pdf}));
        assert_eq!(r["ok"], true);
        assert!(r["notes"].is_null() && r["mtime"].is_null());

        // first save: client saw no file
        let r = call(
            &mut host,
            json!({"id": 2, "cmd": "save_notes", "pdf": pdf, "notes": notes}),
        );
        assert_eq!(r["ok"], true, "{r}");
        let m1 = r["mtime"].as_str().unwrap().to_string();

        // stale client (still thinks there's no file) → conflict
        let r = call(
            &mut host,
            json!({"id": 3, "cmd": "save_notes", "pdf": pdf, "notes": notes}),
        );
        assert_eq!(r["code"], "conflict");

        // up-to-date client succeeds; force overrides
        let r = call(
            &mut host,
            json!({"id": 4, "cmd": "save_notes", "pdf": pdf, "notes": notes, "base_mtime": m1}),
        );
        assert_eq!(r["ok"], true);
        let r = call(
            &mut host,
            json!({"id": 5, "cmd": "save_notes", "pdf": pdf, "notes": notes, "force": true}),
        );
        assert_eq!(r["ok"], true);

        // this session created the file, so there was nothing to back up
        let bak = dir.path().join("book.pdf.notes.json.bak");
        assert!(!bak.exists());
        // a new session backs up the previous version once, before its first overwrite
        let mut next_session = Host::default();
        let r = call(
            &mut next_session,
            json!({"id": 1, "cmd": "save_notes", "pdf": pdf, "notes": notes, "force": true}),
        );
        assert_eq!(r["ok"], true);
        assert!(bak.exists());

        // saved file is sorted
        let r = call(&mut host, json!({"id": 6, "cmd": "load_notes", "pdf": pdf}));
        let ids: Vec<_> = r["notes"]["notes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|n| n["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, ["a", "loose", "b", "c"]);
    }

    #[test]
    fn bad_requests_get_error_responses() {
        let mut host = Host::default();
        let r = call(&mut host, json!({"id": 3, "cmd": "nope"}));
        assert_eq!(
            (r["id"].as_u64(), r["ok"].as_bool()),
            (Some(3), Some(false))
        );
        let r = call(
            &mut host,
            json!({"id": 4, "cmd": "load_notes", "pdf": "/etc/passwd"}),
        );
        assert_eq!(r["code"], "bad_path");
    }
}
