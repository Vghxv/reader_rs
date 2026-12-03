//! Messages exchanged with the extension over native messaging.
//!
//! Request:  `{"id": 7, "cmd": "load_notes", "pdf": "file:///home/me/book.pdf", ...}`
//! Response: `{"id": 7, "ok": true, ...payload}` or `{"id": 7, "ok": false, "error": "...", "code": "..."}`
//! Large responses are split into `{"id": 7, "chunk": i, "of": n, "data": "<slice of the JSON text>"}`.

use serde::Deserialize;
use serde_json::Value;

#[derive(Debug, Deserialize)]
pub struct Envelope {
    pub id: u64,
    #[serde(flatten)]
    pub request: Request,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum Request {
    Hello,
    LoadNotes {
        pdf: String,
        #[serde(default)]
        fingerprint: Option<String>,
    },
    SaveNotes {
        pdf: String,
        notes: Value,
        /// mtime (ns since epoch, as a string) the client last saw; None = client believes no file exists.
        #[serde(default)]
        base_mtime: Option<String>,
        #[serde(default)]
        force: bool,
    },
    AdoptNotes {
        pdf: String,
        from: String,
    },
    ExportMd {
        pdf: String,
    },
    ReadPdf {
        pdf: String,
    },
}

/// Error codes the client branches on.
pub mod code {
    pub const CONFLICT: &str = "conflict";
    pub const BAD_PATH: &str = "bad_path";
    pub const NOT_FOUND: &str = "not_found";
    pub const INTERNAL: &str = "internal";
}
