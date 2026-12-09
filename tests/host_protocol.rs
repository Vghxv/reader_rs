//! Drives the real binary the way the browser does: started with the extension origin as
//! argv[1], length-prefixed JSON on stdin/stdout.

use serde_json::{Value, json};
use std::io::{Read, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

/// If a test panics, the pipes close and the host exits on EOF.
struct HostProc {
    child: Child,
    stdin: ChildStdin,
    stdout: ChildStdout,
}

impl HostProc {
    fn start() -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_reader_rs"))
            .arg("chrome-extension://kdhahlnimiafcllachdhlioabnanclji/")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        HostProc {
            child,
            stdin,
            stdout,
        }
    }

    fn send(&mut self, msg: Value) {
        let bytes = msg.to_string().into_bytes();
        self.stdin
            .write_all(&(bytes.len() as u32).to_ne_bytes())
            .unwrap();
        self.stdin.write_all(&bytes).unwrap();
        self.stdin.flush().unwrap();
    }

    fn recv_frame(&mut self) -> Value {
        let mut len = [0u8; 4];
        self.stdout.read_exact(&mut len).unwrap();
        let len = u32::from_ne_bytes(len) as usize;
        assert!(
            len <= 1024 * 1024,
            "frame over the browser's 1 MB limit: {len}"
        );
        let mut buf = vec![0u8; len];
        self.stdout.read_exact(&mut buf).unwrap();
        serde_json::from_slice(&buf).unwrap()
    }

    /// Receives one logical response, joining chunks like extension/src/host.js does.
    fn recv(&mut self) -> Value {
        let first = self.recv_frame();
        if first.get("chunk").is_none() {
            return first;
        }
        let of = first["of"].as_u64().unwrap();
        let mut text = first["data"].as_str().unwrap().to_string();
        for i in 1..of {
            let f = self.recv_frame();
            assert_eq!(f["chunk"].as_u64(), Some(i));
            text.push_str(f["data"].as_str().unwrap());
        }
        serde_json::from_str(&text).unwrap()
    }

    fn call(&mut self, msg: Value) -> Value {
        let id = msg["id"].clone();
        self.send(msg);
        let r = self.recv();
        assert_eq!(r["id"], id);
        r
    }
}

fn notes_doc(n: usize) -> Value {
    let notes: Vec<Value> = (0..n)
        .map(|i| {
            json!({
                "id": format!("n{i:05}"), "created": "2026-12-03T00:00:00Z", "updated": "2026-12-03T00:00:00Z",
                "color": "yellow", "body": format!("note {i} with $x^2$ and some **text** ").repeat(5),
                "anchors": [{"page": 1 + i / 20, "rects": [[72.0, 100.0 + (i % 20) as f64 * 30.0, 300.0, 112.0 + (i % 20) as f64 * 30.0]],
                             "quote": "quoted text from the page", "prefix": "", "suffix": ""}]
            })
        })
        .collect();
    json!({"version": 1, "pdf": {"file_name": "x.pdf", "fingerprint": "fp1", "num_pages": 100}, "notes": notes})
}

#[test]
fn full_session_over_pipes() {
    let dir = tempfile::tempdir().unwrap();
    let pdf = dir.path().join("paper one.pdf");
    std::fs::write(&pdf, b"%PDF-1.4 fake").unwrap();
    let pdf_url = url::Url::from_file_path(&pdf).unwrap().to_string();

    let mut h = HostProc::start();
    let r = h.call(json!({"id": 1, "cmd": "hello"}));
    assert_eq!(r["ok"], true);
    assert!(r["version"].is_string());

    let r = h.call(json!({"id": 2, "cmd": "load_notes", "pdf": pdf_url, "fingerprint": "fp1"}));
    assert_eq!(r["ok"], true);
    assert!(r["notes"].is_null());

    // A notes file big enough to force chunked responses on load.
    let big = notes_doc(3000);
    let r = h.call(json!({"id": 3, "cmd": "save_notes", "pdf": pdf_url, "notes": big}));
    assert_eq!(r["ok"], true, "{r}");
    let mtime = r["mtime"].clone();

    let r = h.call(json!({"id": 4, "cmd": "load_notes", "pdf": pdf_url}));
    assert_eq!(r["notes"]["notes"].as_array().unwrap().len(), 3000);
    assert_eq!(r["notes"]["pdf"]["file_name"], "paper one.pdf");
    assert_eq!(r["mtime"], mtime);

    let r = h.call(json!({"id": 5, "cmd": "export_md", "pdf": pdf_url}));
    assert_eq!(r["ok"], true);
    assert!(
        r["markdown"]
            .as_str()
            .unwrap()
            .starts_with("# Notes: paper one.pdf")
    );
    assert!(dir.path().join("paper one.pdf.notes.md").exists());

    let r = h.call(json!({"id": 6, "cmd": "read_pdf", "pdf": pdf_url}));
    assert_eq!(r["data"], "JVBERi0xLjQgZmFrZQ==");

    // Rename the PDF: the old sidecar becomes an orphan that can be adopted.
    let renamed = dir.path().join("paper two.pdf");
    std::fs::rename(&pdf, &renamed).unwrap();
    let r = h.call(json!({"id": 7, "cmd": "load_notes", "pdf": renamed.to_str().unwrap(), "fingerprint": "fp1"}));
    assert!(r["notes"].is_null());
    let orphan = r["orphans"][0]["path"].as_str().unwrap().to_string();
    let r = h.call(
        json!({"id": 8, "cmd": "adopt_notes", "pdf": renamed.to_str().unwrap(), "from": orphan}),
    );
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(r["notes"]["pdf"]["file_name"], "paper two.pdf");
    assert!(dir.path().join("paper two.pdf.notes.json").exists());

    // Closing stdin (tab closed) ends the host cleanly.
    let HostProc {
        mut child,
        stdin,
        stdout: _stdout,
    } = h;
    drop(stdin);
    assert!(child.wait().unwrap().success());
}
