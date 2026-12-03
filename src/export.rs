//! Notes → Markdown, in reading order, grouped by page.

use crate::notes::{self, NotesFile};
use anyhow::{Result, anyhow};
use std::path::{Path, PathBuf};

pub fn to_markdown(file: &NotesFile) -> String {
    let mut f = file.clone();
    f.sort();
    let title = if f.pdf.file_name.is_empty() { "PDF" } else { &f.pdf.file_name };
    // Colour groups the reader named in the Groups panel ({"yellow": "Claims", …}).
    let color_names = f.extra.get("color_names").and_then(|v| v.as_object());
    let mut out = format!("# Notes: {title}\n");
    let mut current_page = None;
    for note in &f.notes {
        let page = note.page();
        if current_page != Some(page) {
            current_page = Some(page);
            if page == u32::MAX {
                out.push_str("\n## Unplaced\n");
            } else {
                out.push_str(&format!("\n## p. {page}\n"));
            }
        }
        out.push('\n');
        if !note.anchors.is_empty() {
            let quote = note
                .anchors
                .iter()
                .map(|a| collapse_ws(&a.quote))
                .filter(|q| !q.is_empty())
                .collect::<Vec<_>>()
                .join(" … ");
            if !quote.is_empty() {
                let color = note.color.as_deref().unwrap_or("yellow");
                match color_names.and_then(|m| m.get(color)).and_then(|v| v.as_str()) {
                    Some(group) if !group.trim().is_empty() => {
                        out.push_str(&format!("> {quote} *({})*\n", group.trim()))
                    }
                    _ => out.push_str(&format!("> {quote}\n")),
                }
                if !note.body.trim().is_empty() {
                    out.push('\n');
                }
            }
        }
        let body = note.body.trim();
        if !body.is_empty() {
            out.push_str(body);
            out.push('\n');
        }
    }
    out
}

fn collapse_ws(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Writes `book.pdf.notes.md` next to the PDF and returns (path, markdown).
pub fn export_file(pdf: &Path) -> Result<(PathBuf, String)> {
    let sidecar = notes::sidecar_path(pdf);
    let file = notes::load(&sidecar)?
        .ok_or_else(|| anyhow!("no notes yet for {}", pdf.display()))?;
    let md = to_markdown(&file);
    let out = notes::markdown_path(pdf);
    std::fs::write(&out, &md)?;
    Ok((out, md))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markdown_in_reading_order_with_loose_blocks() {
        let md = to_markdown(&crate::notes::tests::sample());
        let expected = "# Notes: book.pdf\n\
\n## p. 1\n\
\n> earlier\n\nfirst on p1\n\
\nbetween\n\
\n> later\n\nsecond on p1\n\
\n## p. 2\n\
\n> p2 text\n\npage two\n";
        assert_eq!(md, expected);
    }

    #[test]
    fn named_colours_label_their_quotes() {
        let mut f = crate::notes::tests::sample();
        f.extra.insert("color_names".into(), serde_json::json!({ "yellow": "Claims" }));
        for n in &mut f.notes {
            n.color = Some("yellow".into());
        }
        let md = to_markdown(&f);
        assert!(md.contains("> earlier *(Claims)*\n"), "{md}");
    }
}
