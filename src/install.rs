//! Registers this binary as a native messaging host with Chromium-family browsers.

use anyhow::{Context, Result, anyhow};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};

pub const HOST_NAME: &str = "com.reader_rs.host";
/// Derived from the `key` in extension/manifest.json (see scripts/gen_key.sh).
pub const EXTENSION_ID: &str = "kdhahlnimiafcllachdhlioabnanclji";

#[derive(clap::ValueEnum, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Browser {
    Brave,
    Chromium,
    Chrome,
}

/// `base` is the platform config dir (`~/.config` on Linux, `~/Library/Application Support` on macOS).
pub fn host_dir(base: &Path, browser: Browser) -> PathBuf {
    let rel: &[&str] = if cfg!(target_os = "macos") {
        match browser {
            Browser::Brave => &["BraveSoftware", "Brave-Browser"],
            Browser::Chromium => &["Chromium"],
            Browser::Chrome => &["Google", "Chrome"],
        }
    } else {
        match browser {
            Browser::Brave => &["BraveSoftware", "Brave-Browser"],
            Browser::Chromium => &["chromium"],
            Browser::Chrome => &["google-chrome"],
        }
    };
    let mut p = base.to_path_buf();
    p.extend(rel);
    p.push("NativeMessagingHosts");
    p
}

/// Where `browser` looks for this host's manifest.
fn manifest_path(base: &Path, browser: Browser) -> PathBuf {
    host_dir(base, browser).join(format!("{HOST_NAME}.json"))
}

pub fn manifest_json(exe: &Path, extension_id: &str) -> Value {
    json!({
        "name": HOST_NAME,
        "description": "reader_rs: saves PDF notes next to the PDF",
        "path": exe.to_string_lossy(),
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{extension_id}/")],
    })
}

pub struct Options {
    pub browsers: Vec<Browser>,
    pub extension_id: String,
    pub desktop: bool,
    /// Overrides the platform config dir (tests).
    pub config_dir: Option<PathBuf>,
}

fn config_base(overridden: Option<&Path>) -> Result<PathBuf> {
    match overridden {
        Some(p) => Ok(p.to_path_buf()),
        None => dirs::config_dir().ok_or_else(|| anyhow!("cannot find your config folder")),
    }
}

fn current_exe() -> Result<PathBuf> {
    let exe = std::env::current_exe().context("cannot locate this program")?;
    Ok(exe.canonicalize().unwrap_or(exe))
}

pub fn install(opts: &Options) -> Result<Vec<PathBuf>> {
    let exe = current_exe()?;
    let base = config_base(opts.config_dir.as_deref())?;
    let manifest = serde_json::to_string_pretty(&manifest_json(&exe, &opts.extension_id))?;
    let mut written = vec![];
    for &b in &opts.browsers {
        let file = manifest_path(&base, b);
        let dir = file.parent().expect("manifest path has a folder");
        fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
        fs::write(&file, &manifest).with_context(|| format!("writing {}", file.display()))?;
        written.push(file);
    }
    if opts.desktop {
        written.push(install_desktop_file(&exe)?);
    }
    Ok(written)
}

pub fn uninstall(browsers: &[Browser], config_dir: Option<&Path>) -> Result<Vec<PathBuf>> {
    let base = config_base(config_dir)?;
    let mut removed = vec![];
    for &b in browsers {
        let file = manifest_path(&base, b);
        if file.exists() {
            fs::remove_file(&file)?;
            removed.push(file);
        }
    }
    if let Some(desktop) = desktop_file_path()
        && desktop.exists()
    {
        fs::remove_file(&desktop)?;
        removed.push(desktop);
    }
    Ok(removed)
}

fn desktop_file_path() -> Option<PathBuf> {
    Some(
        dirs::data_dir()?
            .join("applications")
            .join("reader_rs.desktop"),
    )
}

fn install_desktop_file(exe: &Path) -> Result<PathBuf> {
    let path = desktop_file_path().ok_or_else(|| anyhow!("cannot find your data folder"))?;
    let dir = path.parent().expect("desktop file path has a folder");
    fs::create_dir_all(dir)?;
    let exe = exe.to_string_lossy().replace('"', "\\\"");
    let entry = format!(
        "[Desktop Entry]\n\
         Type=Application\n\
         Name=PDF Notes (reader_rs)\n\
         Comment=Read a PDF in Brave and take notes linked to highlights\n\
         Exec=\"{exe}\" open %f\n\
         MimeType=application/pdf;\n\
         Terminal=false\n\
         Categories=Office;Viewer;\n"
    );
    fs::write(&path, entry)?;
    // Best effort: refresh the "Open With" cache.
    let _ = std::process::Command::new("update-desktop-database")
        .arg(dir)
        .status();
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_manifest_per_browser() {
        let dir = tempfile::tempdir().unwrap();
        let opts = Options {
            browsers: vec![Browser::Brave, Browser::Chromium],
            extension_id: "abcdefghijklmnopabcdefghijklmnop".into(),
            desktop: false,
            config_dir: Some(dir.path().to_path_buf()),
        };
        let files = install(&opts).unwrap();
        assert_eq!(files.len(), 2);
        let brave = &files[0];
        assert!(brave.ends_with("NativeMessagingHosts/com.reader_rs.host.json"));
        assert!(
            brave
                .to_string_lossy()
                .contains("BraveSoftware/Brave-Browser")
        );
        let v: Value = serde_json::from_str(&fs::read_to_string(brave).unwrap()).unwrap();
        assert_eq!(v["name"], HOST_NAME);
        assert_eq!(v["type"], "stdio");
        assert_eq!(
            v["allowed_origins"][0],
            "chrome-extension://abcdefghijklmnopabcdefghijklmnop/"
        );
        assert!(Path::new(v["path"].as_str().unwrap()).is_absolute());

        let removed = uninstall(
            &[Browser::Brave, Browser::Chromium],
            opts.config_dir.as_deref(),
        )
        .unwrap();
        assert!(removed.len() >= 2);
        assert!(!brave.exists());
    }
}
