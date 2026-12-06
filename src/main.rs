mod export;
mod host;
mod install;
mod notes;
mod protocol;

use anyhow::{Context, Result, anyhow};
use clap::{Parser, Subcommand};
use install::Browser;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};

/// Take notes on local PDFs in Brave. Notes are saved next to each PDF.
#[derive(Parser)]
#[command(version, about)]
struct Cli {
    #[command(subcommand)]
    command: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Register this program with the browser so the extension can save notes.
    Install {
        /// Browsers to register with (repeatable).
        #[arg(long = "browser", value_enum, default_values_t = [Browser::Brave])]
        browsers: Vec<Browser>,
        /// Use a different extension ID (only if you changed the key in manifest.json).
        #[arg(long, default_value = install::EXTENSION_ID)]
        extension_id: String,
        /// Also add an "Open With → PDF Notes" entry for your file manager (Linux).
        #[arg(long)]
        desktop: bool,
        #[arg(long, hide = true)]
        config_dir: Option<PathBuf>,
    },
    /// Remove the browser registration (and the desktop entry, if any).
    Uninstall {
        #[arg(long = "browser", value_enum, default_values_t = [Browser::Brave, Browser::Chromium, Browser::Chrome])]
        browsers: Vec<Browser>,
        #[arg(long, hide = true)]
        config_dir: Option<PathBuf>,
    },
    /// Open a PDF in the browser (the extension takes over and shows your notes).
    Open { pdf: PathBuf },
    /// Write the notes as Markdown to `<pdf>.notes.md`.
    Export {
        pdf: PathBuf,
        /// Print to stdout instead of writing the file.
        #[arg(long)]
        stdout: bool,
    },
    /// Run the native messaging loop on stdin/stdout (the browser does this itself).
    #[command(hide = true)]
    Host,
}

fn main() -> ExitCode {
    // The browser starts native hosts as `<exe> chrome-extension://<id>/`.
    let first = std::env::args().nth(1);
    let result = if first.is_some_and(|a| a.starts_with("chrome-extension://")) {
        host::run()
    } else {
        run_cli(Cli::parse())
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("reader_rs: {e:#}");
            ExitCode::FAILURE
        }
    }
}

fn run_cli(cli: Cli) -> Result<()> {
    match cli.command {
        Cmd::Install {
            browsers,
            extension_id,
            desktop,
            config_dir,
        } => {
            let files = install::install(&install::Options {
                browsers,
                extension_id,
                desktop,
                config_dir,
            })?;
            for f in files {
                println!("wrote {}", f.display());
            }
            println!(
                "\nNext: load the `extension` folder in brave://extensions (Developer mode → Load unpacked),\n\
                 open its Details and turn on \"Allow access to file URLs\", then open any local PDF."
            );
        }
        Cmd::Uninstall {
            browsers,
            config_dir,
        } => {
            for f in install::uninstall(&browsers, config_dir.as_deref())? {
                println!("removed {}", f.display());
            }
        }
        Cmd::Open { pdf } => open_in_browser(&pdf)?,
        Cmd::Export { pdf, stdout } => {
            let pdf = resolve_arg(&pdf)?;
            if stdout {
                print!("{}", export::to_markdown(&notes::load_for(&pdf)?));
            } else {
                let (path, _) = export::export_file(&pdf)?;
                println!("wrote {}", path.display());
            }
        }
        Cmd::Host => host::run()?,
    }
    Ok(())
}

/// A PDF named on the command line (relative paths are fine there).
fn resolve_arg(p: &Path) -> Result<PathBuf> {
    let abs = std::path::absolute(p).with_context(|| format!("bad path {}", p.display()))?;
    notes::resolve_pdf(&abs.to_string_lossy())
}

fn open_in_browser(pdf: &Path) -> Result<()> {
    let pdf = resolve_arg(pdf)?;
    let url = url::Url::from_file_path(&pdf)
        .map_err(|_| anyhow!("cannot make a URL for {}", pdf.display()))?;
    let browser = find_browser().ok_or_else(|| {
        anyhow!("no browser found; set READER_BROWSER to your browser's command (e.g. brave)")
    })?;
    Command::new(&browser)
        .arg(url.as_str())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .with_context(|| format!("starting {browser}"))?;
    Ok(())
}

fn find_browser() -> Option<String> {
    if let Ok(b) = std::env::var("READER_BROWSER")
        && !b.is_empty()
    {
        return Some(b);
    }
    let path = std::env::var_os("PATH")?;
    [
        "brave",
        "brave-browser",
        "chromium",
        "google-chrome-stable",
        "google-chrome",
    ]
    .into_iter()
    .find(|name| std::env::split_paths(&path).any(|d| d.join(name).is_file()))
    .map(String::from)
}
