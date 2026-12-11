//! iPhone logging: the phone's Shortcut saves each purchase as a small file in a synced folder.
//! This side only lists those files, asks iCloud to download any that are still in the cloud,
//! and moves each one aside once the app has read it. It never writes a purchase file itself.

use std::path::{Path, PathBuf};

use crate::plain_name;

const MAX: u64 = 64 * 1024;
const EXTS: [&str; 3] = [".json", ".md", ".txt"];
pub const DONE: &str = "Processed";
pub const SKIPPED: &str = "Couldn't read";

/// iCloud Drive > Shortcuts > Hoard. The Shortcuts app can always save there without asking for a folder.
fn default_dir() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")?;
    Some(Path::new(&home).join("Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents/Hoard"))
}

#[derive(serde::Serialize)]
pub struct DefaultFolder {
    path: String,
    /// False when iCloud Drive's Shortcuts folder isn't on this Mac (iCloud Drive off, or Shortcuts never synced).
    icloud: bool,
}

#[tauri::command]
pub fn phone_default_folder() -> Result<DefaultFolder, String> {
    let dir = default_dir().ok_or("Couldn't find your home folder.")?;
    let icloud = dir.parent().is_some_and(|p| p.is_dir());
    Ok(DefaultFolder { path: dir.to_string_lossy().into_owned(), icloud })
}

fn folder(dir: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(dir);
    if !p.is_absolute() {
        return Err("Choose a folder in Settings > Features.".into());
    }
    if !p.is_dir() {
        // The default folder may not exist yet: make it, so the phone can see it too. Only inside a parent that's there.
        if p.parent().is_some_and(|x| x.is_dir()) && Some(&p) == default_dir().as_ref() {
            std::fs::create_dir_all(&p).map_err(|e| e.to_string())?;
        } else {
            return Err("That folder isn't there anymore. Choose it again in Settings > Features.".into());
        }
    }
    Ok(p)
}

#[derive(serde::Serialize)]
pub struct PhoneFile {
    name: String,
    text: String,
}

#[derive(serde::Serialize)]
pub struct PhoneInbox {
    files: Vec<PhoneFile>,
    /// Files iCloud hasn't downloaded yet. They're asked for and show up on a later look.
    waiting: usize,
}

#[tauri::command]
pub fn phone_inbox(dir: String) -> Result<PhoneInbox, String> {
    let base = folder(&dir)?;
    let mut files = Vec::new();
    let mut waiting = 0;
    for entry in std::fs::read_dir(&base).map_err(|e| e.to_string())?.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        // Still in the cloud: ".Coffee.json.icloud". Ask iCloud for it; it'll be read next time.
        if let Some(real) = name.strip_prefix('.').and_then(|n| n.strip_suffix(".icloud")) {
            if plain_name(real, &EXTS) {
                waiting += 1;
                let _ = std::process::Command::new("/usr/bin/brctl").arg("download").arg(base.join(real)).spawn();
            }
            continue;
        }
        if meta.len() > MAX || !plain_name(&name, &EXTS) {
            continue;
        }
        if let Ok(text) = std::fs::read_to_string(entry.path()) {
            files.push(PhoneFile { name, text });
        }
        if files.len() >= 100 {
            break;
        }
    }
    files.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(PhoneInbox { files, waiting })
}

/// Moves a file the app has read into Processed (or Couldn't read), so it's never offered again.
/// A name already taken there gets a number, so nothing is overwritten.
#[tauri::command]
pub fn phone_done(dir: String, name: String, ok: bool) -> Result<(), String> {
    if !plain_name(&name, &EXTS) {
        return Err("Not a purchase file.".into());
    }
    let base = folder(&dir)?;
    let into = base.join(if ok { DONE } else { SKIPPED });
    std::fs::create_dir_all(&into).map_err(|e| e.to_string())?;
    let mut target = into.join(&name);
    let (stem, ext) = name.rsplit_once('.').unwrap_or((&name, ""));
    let mut n = 2;
    while target.exists() {
        target = into.join(format!("{stem} {n}.{ext}"));
        n += 1;
    }
    std::fs::rename(base.join(&name), target).map_err(|e| e.to_string())
}
