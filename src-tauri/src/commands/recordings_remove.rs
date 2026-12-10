//! The one removal path for Neuro sessions (decision 0086, Taisun 2026-12-10: "make the neuro
//! history deletable").
//!
//! Muse recordings are sacred (.claude/rules/muse-recordings.md), so this is deliberately narrow:
//! - It only runs for ids Taisun ticked in a confirmation dialog (`confirmed_by_user` must be true).
//! - Ids are matched against the live recordings list; paths are never taken from the caller.
//! - Nothing is unlinked. Each file is renamed into `<data>/deleted/neuro/<stamp>/`, beside a
//!   `manifest.json` that says where it came from, so a removal can be put back by hand.
//! - The recording that is being written right now is never touched.
//! - No sweeper, timer or startup pass calls this: only the command below.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

use super::path_safety::{validate_file_name, validate_name};
use super::recordings::{list_recordings_in, RecordingListItem};
use super::sessions::StoredSession;

/// A dialog can tick every session at most; anything past this is a bug, not a choice.
const MAX_IDS: usize = 1000;

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoveRecordingsRequest {
    /// Recording list ids (replay stem, or the session id when there is no replay).
    pub ids: Vec<String>,
    /// Must be true: set only by the confirmation dialog after Taisun pressed its button.
    pub confirmed_by_user: bool,
    /// true: the whole session leaves history (raw file and saved session). false: only the raw
    /// recording goes and the session's summary stays (the 90-day review).
    pub whole_session: bool,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoveRecordingsResult {
    /// Ids whose files all moved.
    pub removed: Vec<String>,
    /// Ids left as they were, with the reason.
    pub refused: Vec<RefusedRecording>,
    /// The folder the files moved to (empty when nothing moved).
    pub folder: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RefusedRecording {
    pub id: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
struct Moved {
    id: String,
    from: String,
    to: String,
}

/// A regular file (not a link, not a folder) at `path`.
fn is_plain_file(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_file())
}

/// The files that make up one recording: its replay, the replay's band cache and (for a whole
/// session) the saved session file. Every name is rebuilt from validated parts.
fn files_of(
    item: &RecordingListItem,
    stored: &[StoredSession],
    replays: &Path,
    sessions: &Path,
    whole_session: bool,
) -> Result<Vec<(PathBuf, &'static str)>, String> {
    let mut out = Vec::new();
    if let Some(name) = item.replay_file.as_deref() {
        validate_file_name(name, &["ndjson"])?;
        let replay = replays.join(name);
        if is_plain_file(&replay) {
            out.push((replay.clone(), "replays"));
            let mut cache = replay.into_os_string();
            cache.push(".bands.json");
            let cache = PathBuf::from(cache);
            if is_plain_file(&cache) {
                out.push((cache, "replays"));
            }
        }
    }
    if whole_session {
        if let Some(sid) = item.session_id.as_deref() {
            let mut owners = stored
                .iter()
                .filter(|s| s.session.id == sid && s.session.device_type == "muse");
            let s = owners
                .next()
                .ok_or_else(|| "its saved session was not found".to_string())?;
            if owners.next().is_some() {
                return Err("two saved sessions share its id; nothing was moved".to_string());
            }
            // The exact file it was read from (security review 2026-12-10), never a name rebuilt from its contents.
            validate_file_name(&s.file_name, &["json"])?;
            let file = sessions.join(&s.file_name);
            if !is_plain_file(&file) {
                return Err("its saved session file changed; nothing was moved".to_string());
            }
            out.push((file, "sessions"));
        }
    }
    Ok(out)
}

/// A fresh folder under `<data>/deleted/neuro/`: `stamp`, or `stamp-2`, `stamp-3`... when that is
/// taken, so two removals never share a folder or a manifest.
fn fresh_folder(data: &Path, stamp: &str) -> Result<PathBuf, String> {
    let parent = data.join("deleted").join("neuro");
    crate::app_paths::create_private_dir_all(&parent)
        .map_err(|e| format!("could not make the Deleted folder: {e}"))?;
    for n in 1..=100 {
        let dir = if n == 1 {
            parent.join(stamp)
        } else {
            parent.join(format!("{stamp}-{n}"))
        };
        let mut b = std::fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            b.mode(0o700);
        }
        match b.create(&dir) {
            Ok(()) => return Ok(dir),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("could not make the Deleted folder: {e}")),
        }
    }
    Err("could not make the Deleted folder: too many removals at once".to_string())
}

/// Moves one recording's files into `target`, all or none: when one file can't move, the ones
/// already moved are moved back. Only if that also fails is the item left part-moved (and said so).
/// The error says why, and whether everything was moved back (`true`).
fn move_item(
    id: &str,
    files: &[(PathBuf, &'static str)],
    target: &Path,
) -> Result<Vec<Moved>, (String, bool)> {
    let mut done: Vec<Moved> = Vec::new();
    let mut failure = None;
    for (from, sub) in files {
        let dir = target.join(sub);
        if let Err(e) = crate::app_paths::create_private_dir_all(&dir) {
            failure = Some(format!("could not make the Deleted folder: {e}"));
            break;
        }
        let Some(name) = from.file_name() else {
            failure = Some("a file had no name".to_string());
            break;
        };
        let to = dir.join(name);
        // Never over another file.
        if std::fs::symlink_metadata(&to).is_ok() {
            failure = Some("a file with the same name is already in the Deleted folder".into());
            break;
        }
        match std::fs::rename(from, &to) {
            Ok(()) => done.push(Moved {
                id: id.to_string(),
                from: from.to_string_lossy().into_owned(),
                to: to.to_string_lossy().into_owned(),
            }),
            Err(e) => {
                failure = Some(format!("could not move a file: {e}"));
                break;
            }
        }
    }
    let Some(reason) = failure else {
        return Ok(done);
    };
    let mut stuck = 0;
    for m in done.iter().rev() {
        let back = Path::new(&m.from);
        if std::fs::symlink_metadata(back).is_ok() || std::fs::rename(&m.to, back).is_err() {
            stuck += 1;
        }
    }
    if stuck == 0 {
        Err((format!("{reason}; nothing was moved"), true))
    } else {
        Err((
            format!("{reason}; {stuck} of its files are in the Deleted folder (see its manifest)"),
            false,
        ))
    }
}

fn write_manifest(target: &Path, whole_session: bool, files: &[Moved]) -> std::io::Result<()> {
    let manifest = serde_json::json!({
        "removedAt": chrono::Utc::now().to_rfc3339(),
        "confirmedByUser": true,
        "wholeSession": whole_session,
        "note": "Each file was moved here from `from`. To put one back, move it to `from`.",
        "files": files,
    });
    let bytes = serde_json::to_vec_pretty(&manifest).map_err(std::io::Error::other)?;
    crate::app_paths::write_private(&target.join("manifest.json"), bytes)
}

/// Moves the confirmed recordings into a fresh `<data>/deleted/neuro/<stamp>/`. `now_ms`, `active`
/// and `stamp` are injected so the tests are deterministic.
pub(crate) fn remove_confirmed_in(
    data: &Path,
    stored: &[StoredSession],
    now_ms: f64,
    active: Option<&str>,
    req: &RemoveRecordingsRequest,
    stamp: &str,
) -> Result<RemoveRecordingsResult, String> {
    if !req.confirmed_by_user {
        return Err("Nothing was removed: removing sessions needs your confirmation".to_string());
    }
    if req.ids.len() > MAX_IDS {
        return Err("Nothing was removed: too many sessions in one go".to_string());
    }
    validate_name(stamp)?;
    let replays = data.join("replays");
    let sessions = data.join("sessions");
    let listed = list_recordings_in(&replays, stored, now_ms, active);

    let mut result = RemoveRecordingsResult {
        removed: Vec::new(),
        refused: Vec::new(),
        folder: String::new(),
    };
    let mut target: Option<PathBuf> = None;
    let mut moved: Vec<Moved> = Vec::new();
    let mut seen: Vec<&str> = Vec::new();
    for id in &req.ids {
        if seen.contains(&id.as_str()) {
            continue;
        }
        seen.push(id);
        let refuse = |reason: &str| RefusedRecording {
            id: id.clone(),
            reason: reason.to_string(),
        };
        let Some(item) = listed.iter().find(|r| &r.id == id) else {
            result.refused.push(refuse("not in the session list"));
            continue;
        };
        if item.raw == "recording" {
            result
                .refused
                .push(refuse("it is being recorded right now"));
            continue;
        }
        let files = match files_of(item, stored, &replays, &sessions, req.whole_session) {
            Ok(f) => f,
            Err(e) => {
                result.refused.push(refuse(&e));
                continue;
            }
        };
        if files.is_empty() {
            result.refused.push(refuse("it has no files to remove"));
            continue;
        }
        let dir = match &target {
            Some(d) => d.clone(),
            None => match fresh_folder(data, stamp) {
                Ok(d) => {
                    target = Some(d.clone());
                    result.folder = d.to_string_lossy().into_owned();
                    d
                }
                Err(e) => {
                    result.refused.push(refuse(&e));
                    continue;
                }
            },
        };
        // The manifest names a file before it moves, so a move is never left unrecorded.
        let planned: Vec<Moved> = files
            .iter()
            .map(|(from, sub)| Moved {
                id: id.clone(),
                from: from.to_string_lossy().into_owned(),
                to: dir
                    .join(sub)
                    .join(from.file_name().unwrap_or_default())
                    .to_string_lossy()
                    .into_owned(),
            })
            .collect();
        let mut snapshot = moved.clone();
        snapshot.extend(planned);
        if let Err(e) = write_manifest(&dir, req.whole_session, &snapshot) {
            result.refused.push(refuse(&format!(
                "the manifest could not be written ({e}); nothing was moved"
            )));
            continue;
        }
        match move_item(id, &files, &dir) {
            Ok(done) => {
                moved.extend(done);
                result.removed.push(id.clone());
            }
            Err((reason, rolled_back)) => {
                // Rolled back: the manifest goes back to what really moved. Not rolled back: it keeps
                // naming this item's files, some of which are still in the Deleted folder.
                if rolled_back {
                    let _ = write_manifest(&dir, req.whole_session, &moved);
                }
                result.refused.push(refuse(&reason));
            }
        }
    }
    Ok(result)
}

/// Removes the Neuro sessions Taisun ticked and confirmed. Files move to the Deleted folder.
#[tauri::command]
#[specta::specta]
pub async fn remove_confirmed_recordings(
    request: RemoveRecordingsRequest,
) -> Result<RemoveRecordingsResult, String> {
    let active = super::replay::active_recording_name().await;
    super::shared::task::blocking(
        super::shared::task::JoinErr::Prefix("Task failed: "),
        move || {
            let data = crate::app_paths::data_dir();
            let stored = super::sessions::read_stored_sessions_in(&data.join("sessions"));
            let now = chrono::Utc::now();
            let stamp = now.format("%Y%m%dT%H%M%S%3fZ").to_string();
            remove_confirmed_in(
                &data,
                &stored,
                now.timestamp_millis() as f64,
                active.as_deref(),
                &request,
                &stamp,
            )
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct Fixture {
        data: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let data =
                std::env::temp_dir().join(format!("nexus-rm-{}", uuid::Uuid::new_v4().simple()));
            fs::create_dir_all(data.join("replays")).unwrap();
            fs::create_dir_all(data.join("sessions")).unwrap();
            Fixture { data }
        }
        fn replay(&self, stem: &str, cache: bool) {
            fs::write(
                self.data.join("replays").join(format!("{stem}.ndjson")),
                b"{\"t\":0}\n",
            )
            .unwrap();
            if cache {
                fs::write(
                    self.data
                        .join("replays")
                        .join(format!("{stem}.ndjson.bands.json")),
                    b"{}",
                )
                .unwrap();
            }
        }
        fn session(&self, id: &str, file: &str) {
            let v = serde_json::json!({
                "session": { "id": id, "device_type": "muse", "start": "2026-11-11T10:00:00Z",
                  "end": "2026-11-11T10:10:00Z", "duration_secs": 600, "data_points": 1, "file_path": file,
                  "summary": { "avg_focus": 50.0, "avg_relaxation": 50.0, "avg_hr": null, "max_hr": null, "avg_hrv": null } },
                "data": {}
            });
            fs::write(
                self.data.join("sessions").join(format!("muse_{id}.json")),
                serde_json::to_vec(&v).unwrap(),
            )
            .unwrap();
        }
        fn stored(&self) -> Vec<StoredSession> {
            super::super::sessions::read_stored_sessions_in(&self.data.join("sessions"))
        }
        fn run(
            &self,
            ids: &[&str],
            confirmed: bool,
            whole: bool,
            active: Option<&str>,
        ) -> Result<RemoveRecordingsResult, String> {
            let req = RemoveRecordingsRequest {
                ids: ids.iter().map(|s| s.to_string()).collect(),
                confirmed_by_user: confirmed,
                whole_session: whole,
            };
            remove_confirmed_in(
                &self.data,
                &self.stored(),
                1.8e12,
                active,
                &req,
                "20261210T000000000Z",
            )
        }
        fn exists(&self, rel: &str) -> bool {
            self.data.join(rel).exists()
        }
    }

    #[test]
    fn without_confirmation_nothing_moves() {
        let f = Fixture::new();
        f.replay("eeg_a", true);
        f.session("s1", "eeg_a.ndjson");
        let err = f.run(&["eeg_a"], false, true, None).unwrap_err();
        assert!(err.contains("confirmation"), "{err}");
        assert!(f.exists("replays/eeg_a.ndjson"));
        assert!(f.exists("sessions/muse_s1.json"));
        assert!(!f.exists("deleted"));
    }

    #[test]
    fn a_whole_session_moves_its_replay_cache_and_session_file_and_nothing_else() {
        let f = Fixture::new();
        f.replay("eeg_a", true);
        f.session("s1", "eeg_a.ndjson");
        f.replay("eeg_b", true);
        f.session("s2", "eeg_b.ndjson");
        let r = f.run(&["eeg_a"], true, true, None).unwrap();
        assert_eq!(r.removed, ["eeg_a"]);
        assert!(r.refused.is_empty());
        let d = "deleted/neuro/20261210T000000000Z";
        for gone in [
            "replays/eeg_a.ndjson",
            "replays/eeg_a.ndjson.bands.json",
            "sessions/muse_s1.json",
        ] {
            assert!(!f.exists(gone), "{gone} left");
            assert!(f.exists(&format!("{d}/{gone}")), "{gone} not in Deleted");
        }
        for kept in [
            "replays/eeg_b.ndjson",
            "replays/eeg_b.ndjson.bands.json",
            "sessions/muse_s2.json",
        ] {
            assert!(f.exists(kept), "{kept} was touched");
        }
        let manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(f.data.join(d).join("manifest.json")).unwrap())
                .unwrap();
        assert_eq!(manifest["files"].as_array().unwrap().len(), 3);
        assert_eq!(r.folder, f.data.join(d).to_string_lossy());
        // The list no longer shows it.
        let left = list_recordings_in(&f.data.join("replays"), &f.stored(), 1.8e12, None);
        assert_eq!(
            left.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
            ["eeg_b"]
        );
    }

    #[test]
    fn raw_only_keeps_the_session_summary() {
        let f = Fixture::new();
        f.replay("eeg_a", false);
        f.session("s1", "eeg_a.ndjson");
        let r = f.run(&["eeg_a"], true, false, None).unwrap();
        assert_eq!(r.removed, ["eeg_a"]);
        assert!(!f.exists("replays/eeg_a.ndjson"));
        assert!(f.exists("sessions/muse_s1.json"), "the summary stays");
    }

    #[test]
    fn a_session_without_a_replay_and_a_replay_without_a_session_can_both_go() {
        let f = Fixture::new();
        f.session("s9", "");
        f.replay("eeg_lonely", false);
        let r = f.run(&["s9", "eeg_lonely"], true, true, None).unwrap();
        assert_eq!(r.removed, ["s9", "eeg_lonely"]);
        assert!(!f.exists("sessions/muse_s9.json"));
        assert!(!f.exists("replays/eeg_lonely.ndjson"));
    }

    #[test]
    fn the_recording_in_progress_unknown_ids_and_paths_are_refused() {
        let f = Fixture::new();
        f.replay("eeg_live", false);
        f.replay("eeg_a", false);
        let r = f
            .run(
                &["eeg_live", "nope", "../sessions/muse_s1", "eeg_a/../x"],
                true,
                true,
                Some("eeg_live.ndjson"),
            )
            .unwrap();
        assert!(r.removed.is_empty());
        assert_eq!(r.refused.len(), 4);
        assert!(r.refused[0].reason.contains("recorded right now"));
        assert!(f.exists("replays/eeg_live.ndjson"));
        assert!(f.exists("replays/eeg_a.ndjson"));
        assert!(!f.exists("deleted"));
    }

    #[test]
    fn an_earlier_removal_with_the_same_time_is_never_overwritten() {
        let f = Fixture::new();
        f.replay("eeg_a", false);
        let earlier = f.data.join("deleted/neuro/20261210T000000000Z");
        fs::create_dir_all(earlier.join("replays")).unwrap();
        fs::write(earlier.join("replays/eeg_a.ndjson"), b"earlier").unwrap();
        fs::write(earlier.join("manifest.json"), b"earlier manifest").unwrap();
        let r = f.run(&["eeg_a"], true, true, None).unwrap();
        assert_eq!(r.removed, ["eeg_a"]);
        assert!(r.folder.ends_with("20261210T000000000Z-2"), "{}", r.folder);
        assert_eq!(
            fs::read(earlier.join("replays/eeg_a.ndjson")).unwrap(),
            b"earlier"
        );
        assert_eq!(
            fs::read(earlier.join("manifest.json")).unwrap(),
            b"earlier manifest"
        );
        assert!(f.exists("deleted/neuro/20261210T000000000Z-2/replays/eeg_a.ndjson"));
    }

    #[test]
    fn when_one_file_of_a_session_cannot_move_the_others_are_moved_back() {
        let f = Fixture::new();
        f.replay("eeg_a", true);
        let replay = f.data.join("replays/eeg_a.ndjson");
        let missing = f.data.join("replays/gone.ndjson.bands.json");
        let target = f.data.join("deleted/neuro/t");
        fs::create_dir_all(&target).unwrap();
        let (reason, rolled_back) = move_item(
            "eeg_a",
            &[(replay.clone(), "replays"), (missing, "replays")],
            &target,
        )
        .unwrap_err();
        assert!(rolled_back, "{reason}");
        assert!(reason.contains("nothing was moved"), "{reason}");
        assert_eq!(
            fs::read(&replay).unwrap(),
            b"{\"t\":0}\n",
            "the replay is back where it was"
        );
        assert!(!target.join("replays/eeg_a.ndjson").exists());
    }

    #[test]
    fn the_session_file_moved_is_the_one_it_was_read_from() {
        let f = Fixture::new();
        f.replay("eeg_a", false);
        f.session("s1", "eeg_a.ndjson");
        // A hand-renamed file whose name does not match its contents still goes, by its real name.
        fs::rename(
            f.data.join("sessions/muse_s1.json"),
            f.data.join("sessions/renamed-copy.json"),
        )
        .unwrap();
        let r = f.run(&["eeg_a"], true, true, None).unwrap();
        assert_eq!(r.removed, ["eeg_a"]);
        assert!(!f.exists("sessions/renamed-copy.json"));
        assert!(f.exists("deleted/neuro/20261210T000000000Z/sessions/renamed-copy.json"));
    }

    #[test]
    fn two_session_files_claiming_one_id_are_both_left_alone() {
        let f = Fixture::new();
        f.replay("eeg_a", false);
        f.session("s1", "eeg_a.ndjson");
        fs::copy(
            f.data.join("sessions/muse_s1.json"),
            f.data.join("sessions/muse_s1-copy.json"),
        )
        .unwrap();
        let r = f.run(&["eeg_a"], true, true, None).unwrap();
        assert!(r.removed.is_empty());
        assert!(r.refused[0].reason.contains("share its id"));
        assert!(f.exists("replays/eeg_a.ndjson"));
        assert!(f.exists("sessions/muse_s1.json"));
        assert!(f.exists("sessions/muse_s1-copy.json"));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_place_of_a_replay_is_not_followed() {
        let f = Fixture::new();
        let outside = f.data.join("outside.ndjson");
        fs::write(&outside, b"{}\n").unwrap();
        std::os::unix::fs::symlink(&outside, f.data.join("replays/eeg_link.ndjson")).unwrap();
        let _ = f.run(&["eeg_link"], true, true, None).unwrap();
        assert!(outside.exists(), "the link's target is untouched");
    }
}
