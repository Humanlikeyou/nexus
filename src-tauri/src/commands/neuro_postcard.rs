//! Neuro redesign N6: the Mindscape postcard, one still PNG of the final scene per session, kept in app data at
//! `<data>/neuro/postcards/<session id>.png`. It sits beside the session record, never inside `sessions/`,
//! `replays/` or `muse/` (Muse recordings are sacred: nothing here reads, moves or rewrites them). A postcard is
//! written once and never replaced; nothing here deletes one.

use super::shared::task::{blocking, JoinErr};
use base64::Engine;
use std::fs;
use std::path::{Path, PathBuf};

/// A ~1200 px PNG of a soft gradient scene is well under this; anything bigger is refused.
pub const MAX_POSTCARD_BYTES: usize = 4 * 1024 * 1024;
const PNG_MAGIC: &[u8] = b"\x89PNG\r\n\x1a\n";

fn dir(data: &Path) -> PathBuf {
    data.join("neuro").join("postcards")
}

fn file(data: &Path, session_id: &str) -> Result<PathBuf, String> {
    super::path_safety::validate_name(session_id)?;
    super::path_safety::safe_join(&dir(data), &format!("{session_id}.png"))
}

/// Saves the postcard. `Ok(false)` when the session already has one (the first is kept, never overwritten).
pub(crate) fn save_in(data: &Path, session_id: &str, png_base64: &str) -> Result<bool, String> {
    let path = file(data, session_id)?;
    if png_base64.len() > MAX_POSTCARD_BYTES * 4 / 3 + 8 {
        return Err("The postcard is too large".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png_base64.trim())
        .map_err(|_| "The postcard isn't a valid image".to_string())?;
    if bytes.len() > MAX_POSTCARD_BYTES || !bytes.starts_with(PNG_MAGIC) {
        return Err("The postcard isn't a PNG image".into());
    }
    crate::app_paths::create_private_dir_all(&dir(data)).map_err(|e| format!("Couldn't create the postcards folder: {e}"))?;
    if path.exists() {
        return Ok(false);
    }
    let scratch = data.join(".tmp-writes");
    match super::shared::fsx::write_new_no_clobber(&scratch, &path, &bytes) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(false),
        Err(e) => Err(format!("Couldn't save the postcard: {e}")),
    }
}

/// The postcard as base64 PNG, or none.
pub(crate) fn get_in(data: &Path, session_id: &str) -> Result<Option<String>, String> {
    let path = file(data, session_id)?;
    match fs::metadata(&path) {
        Ok(m) if m.len() as usize <= MAX_POSTCARD_BYTES => {}
        Ok(_) => return Ok(None),
        Err(_) => return Ok(None),
    }
    let bytes = fs::read(&path).map_err(|e| format!("Couldn't read the postcard: {e}"))?;
    Ok(bytes.starts_with(PNG_MAGIC).then(|| base64::engine::general_purpose::STANDARD.encode(bytes)))
}

#[tauri::command]
#[specta::specta]
pub async fn neuro_postcard_save(session_id: String, png_base64: String) -> Result<bool, String> {
    blocking(JoinErr::Plain, move || save_in(&crate::app_paths::data_dir(), &session_id, &png_base64)).await
}

#[tauri::command]
#[specta::specta]
pub async fn neuro_postcard_get(session_id: String) -> Result<Option<String>, String> {
    blocking(JoinErr::Plain, move || get_in(&crate::app_paths::data_dir(), &session_id)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        std::env::temp_dir().join(format!("nexus-postcard-{}", uuid::Uuid::new_v4().simple()))
    }
    fn png(extra: &[u8]) -> String {
        let mut b = PNG_MAGIC.to_vec();
        b.extend_from_slice(extra);
        base64::engine::general_purpose::STANDARD.encode(b)
    }

    #[test]
    fn a_postcard_is_saved_once_read_back_and_never_overwritten() {
        let d = tmp();
        assert_eq!(get_in(&d, "s1").unwrap(), None);
        assert!(save_in(&d, "s1", &png(b"first")).unwrap());
        assert!(!save_in(&d, "s1", &png(b"second")).unwrap(), "the first postcard is kept");
        assert_eq!(get_in(&d, "s1").unwrap(), Some(png(b"first")));
        assert!(d.join("neuro/postcards/s1.png").exists());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn only_png_bytes_under_the_cap_and_safe_names_are_accepted() {
        let d = tmp();
        assert!(save_in(&d, "s1", "not base64!!").is_err());
        let gif = base64::engine::general_purpose::STANDARD.encode(b"GIF89a....");
        assert!(save_in(&d, "s1", &gif).is_err());
        assert!(save_in(&d, "../escape", &png(b"x")).is_err());
        assert!(save_in(&d, "a/b", &png(b"x")).is_err());
        assert!(save_in(&d, "big", &png(&vec![0u8; MAX_POSTCARD_BYTES])).is_err());
        assert!(get_in(&d, "../escape").is_err());
        assert!(!d.join("neuro/postcards").exists() || fs::read_dir(d.join("neuro/postcards")).unwrap().count() == 0);
        let _ = fs::remove_dir_all(&d);
    }
}
