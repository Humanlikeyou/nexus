//! Amara's spoken calibration lines (Neuro, 2026-12-09). The lines are rendered once in Amara's voice by
//! `scripts/render-probe-cues.py` (Amara Voice's Ming clone, offline) into `<data>/neuro/voice/<voice>/<line>.wav`,
//! with `<data>/neuro/voice/voice.txt` naming the voice. This only reads them; a missing line plays nothing.

use super::shared::task::{blocking, JoinErr};
use base64::Engine;
use std::fs;
use std::path::Path;

/// A short spoken line is well under this.
pub const MAX_LINE_BYTES: u64 = 3 * 1024 * 1024;

pub(crate) fn line_in(data: &Path, line: &str) -> Result<Option<String>, String> {
    super::path_safety::validate_name(line)?;
    let root = data.join("neuro").join("voice");
    let voice = match fs::read_to_string(root.join("voice.txt")) {
        Ok(v) => v.trim().to_string(),
        Err(_) => return Ok(None),
    };
    if voice.is_empty() || super::path_safety::validate_name(&voice).is_err() {
        return Ok(None);
    }
    let dir = super::path_safety::safe_join(&root, &voice)?;
    let path = super::path_safety::safe_join(&dir, &format!("{line}.wav"))?;
    match fs::metadata(&path) {
        Ok(m) if m.is_file() && m.len() <= MAX_LINE_BYTES => {}
        _ => return Ok(None),
    }
    let bytes = fs::read(&path).map_err(|e| format!("Couldn't read the voice line: {e}"))?;
    Ok(bytes.starts_with(b"RIFF").then(|| base64::engine::general_purpose::STANDARD.encode(bytes)))
}

#[tauri::command]
#[specta::specta]
pub async fn neuro_voice_line(line: String) -> Result<Option<String>, String> {
    blocking(JoinErr::Plain, move || line_in(&crate::app_paths::data_dir(), &line)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_rendered_wav_for_the_current_voice_and_nothing_else() {
        let d = std::env::temp_dir().join(format!("nexus-voice-{}", uuid::Uuid::new_v4().simple()));
        assert_eq!(line_in(&d, "calibration_open").unwrap(), None, "nothing rendered yet");
        let dir = d.join("neuro/voice/neosoul_g");
        fs::create_dir_all(&dir).unwrap();
        fs::write(d.join("neuro/voice/voice.txt"), "neosoul_g\n").unwrap();
        fs::write(dir.join("calibration_open.wav"), b"RIFF....WAVEfmt ").unwrap();
        fs::write(dir.join("not_audio.wav"), b"hello").unwrap();
        assert_eq!(line_in(&d, "calibration_open").unwrap(), Some(base64::engine::general_purpose::STANDARD.encode(b"RIFF....WAVEfmt ")));
        assert_eq!(line_in(&d, "not_audio").unwrap(), None);
        assert_eq!(line_in(&d, "missing").unwrap(), None);
        assert!(line_in(&d, "../voice.txt").is_err());
        fs::write(d.join("neuro/voice/voice.txt"), "../../etc").unwrap();
        assert_eq!(line_in(&d, "calibration_open").unwrap(), None, "a bad voice name reads nothing");
        let _ = fs::remove_dir_all(&d);
    }
}
