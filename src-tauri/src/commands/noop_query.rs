//! Bounded, read-only bridge to the NOOP `noop-local-access` MCP CLI (stdio JSON-RPC).
//! Fixed tool allowlist, validated args, no shell, hard timeout, parsed JSON.
//! Never logs payloads: results may contain biometric values.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(10);
pub const ALLOWED_TOOLS: [&str; 5] = [
    "health_snapshot",
    "metric_series",
    "data_freshness",
    "sleep_summary",
    "workout_summary",
];
const METRIC_KEYS: [&str; 9] = [
    "recovery",
    "hrv",
    "rhr",
    "resp_rate",
    "spo2",
    "strain",
    "sleep_total_min",
    "steps",
    "active_kcal",
];
const SETTINGS_KEY: &str = "noop_settings";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default, specta::Type)]
pub enum WhoopSource {
    /// "NOOP (recommended)": NOOP owns strap sync; the direct BLE path must not start.
    #[default]
    #[serde(rename = "noop")]
    Noop,
    /// "Direct BLE".
    #[serde(rename = "ble")]
    Ble,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, specta::Type)]
pub struct NoopSettings {
    #[serde(default)]
    pub whoop_source: WhoopSource,
    #[serde(default)]
    pub binary_path: Option<String>,
    #[serde(default)]
    pub db_path: Option<String>,
}

impl NoopSettings {
    /// Gate for any direct WHOOP BLE startup. False whenever NOOP is selected.
    /// No direct WHOOP BLE code is wired in this repo today; any future BLE start must check this.
    pub fn whoop_ble_allowed(&self) -> bool {
        self.whoop_source == WhoopSource::Ble
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, specta::Type)]
#[serde(tag = "kind", content = "detail", rename_all = "snake_case")]
pub enum NoopQueryError {
    ToolNotAllowed(String),
    InvalidArgs(String),
    BinaryMissing(String),
    SpawnFailed(String),
    Timeout(u64),
    ProcessFailed(String),
    BadOutput(String),
    ToolError(String),
    InvalidPath(String),
    SandboxMissing(String),
    PinMismatch(String),
    PinMissing(String),
}

impl NoopQueryError {
    /// Variant name only; safe to log (no payload).
    pub fn kind(&self) -> &'static str {
        match self {
            Self::ToolNotAllowed(_) => "tool_not_allowed",
            Self::InvalidArgs(_) => "invalid_args",
            Self::BinaryMissing(_) => "binary_missing",
            Self::SpawnFailed(_) => "spawn_failed",
            Self::Timeout(_) => "timeout",
            Self::ProcessFailed(_) => "process_failed",
            Self::BadOutput(_) => "bad_output",
            Self::ToolError(_) => "tool_error",
            Self::InvalidPath(_) => "invalid_path",
            Self::SandboxMissing(_) => "sandbox_missing",
            Self::PinMismatch(_) => "pin_mismatch",
            Self::PinMissing(_) => "pin_missing",
        }
    }
}

pub fn load_settings() -> NoopSettings {
    super::kv::load_kv_internal(SETTINGS_KEY)
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// Default NOOP CLI, relative to the user's home (resolved at runtime, never hardcoded).
/// Chosen copy (2026-11-04, Taisun via Nexus Lead): ~/projects/noop-lucid-current.
pub const DEFAULT_BINARY_REL: &str =
    "projects/noop-lucid-current/Packages/NoopLocalAccess/.build/arm64-apple-macosx/release/noop-local-access";

/// `$HOME/<DEFAULT_BINARY_REL>`, or None if there is no home directory.
#[cfg(test)]
pub fn default_binary_path() -> Option<PathBuf> {
    dirs::home_dir().map(|h| default_binary_under(&h))
}

pub(crate) fn default_binary_under(home: &Path) -> PathBuf {
    home.join(DEFAULT_BINARY_REL)
}

/// File name of the bundled sidecar, next to the main executable (`Contents/MacOS/`), the same
/// place `amara-router` lives. Staged by the packaging step once the binary exists (Phase 10).
pub const BUNDLED_BINARY_NAME: &str = "noop-local-access";

/// The bundled sidecar inside `exe_dir`, if it is there.
pub(crate) fn bundled_binary_in(exe_dir: &Path) -> Option<PathBuf> {
    let p = exe_dir.join(BUNDLED_BINARY_NAME);
    p.is_file().then_some(p)
}

/// Where the CLI comes from. Order: bundled sidecar, then the `~/projects` build. (`~/.hermes/bin`
/// holds a copy but nothing in Nexus uses it, so it is not a candidate.)
pub(crate) fn resolve_binary(exe_dir: Option<&Path>, home: Option<&Path>) -> Option<PathBuf> {
    exe_dir
        .and_then(bundled_binary_in)
        .or_else(|| home.map(default_binary_under))
}

/// The folder of the main executable, only when the executable sits inside a `.app` bundle.
/// Outside a bundle (dev runs, tests) there is no bundled-sidecar root.
pub(crate) fn bundle_dir_for_exe(exe: &Path) -> Option<PathBuf> {
    let inside_app = exe
        .ancestors()
        .skip(1)
        .any(|a| a.extension().is_some_and(|e| e.eq_ignore_ascii_case("app")));
    inside_app.then(|| exe.parent().map(Path::to_path_buf))?
}

fn current_exe_dir() -> Option<PathBuf> {
    bundle_dir_for_exe(&std::env::current_exe().ok()?.canonicalize().ok()?)
}

// ── SHA-256 pin ──
//
// The pinned digests live in ONE file, `src-tauri/resources/noop-local-access.sha256`, compiled in.
// Taisun adds a digest there (see the file header). Empty = unpinned (runs, reported as such).

/// Fixed refusal text. Carries no path and no digest.
pub const PIN_MISMATCH: &str = "The NOOP CLI does not match its pinned SHA-256; it was not run.";
const PINS_RAW: &str = include_str!("../../resources/noop-local-access.sha256");

/// Digests from a pin file: `#` comments and blanks skipped; a line that is not 64 hex characters
/// is ignored (so a typo can never become "pinned to garbage" and silently match nothing).
pub(crate) fn parse_pins(raw: &str) -> Vec<String> {
    raw.lines()
        .map(|l| {
            l.split('#')
                .next()
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase()
        })
        .filter(|l| l.len() == 64 && l.bytes().all(|b| b.is_ascii_hexdigit()))
        .collect()
}

#[cfg(test)]
thread_local! {
    pub(crate) static TEST_PINS: std::cell::RefCell<Option<Vec<String>>> =
        const { std::cell::RefCell::new(None) };
}

fn active_pins() -> Vec<String> {
    // Tests never read the shipped pin file (their fake binaries would not match it); a test that
    // wants pins sets TEST_PINS. The shipped file is checked by its own test.
    #[cfg(test)]
    return TEST_PINS.with(|t| t.borrow().clone()).unwrap_or_default();
    #[cfg(not(test))]
    parse_pins(PINS_RAW)
}

/// Lowercase hex SHA-256 of a file.
pub(crate) fn sha256_file(path: &Path) -> std::io::Result<String> {
    use sha2::{Digest, Sha256};
    let mut f = std::fs::File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

/// Fixed refusal when no pin is listed but one is required.
pub const PIN_MISSING: &str = "No SHA-256 pin is set for the NOOP CLI; it was not run.";

/// Decide from the digest of the exact bytes about to run. `require_pin` is true in release
/// builds and for any bundled binary: an empty list then refuses with `pin_missing`. Otherwise an
/// empty list means "unpinned" and runs. A non-empty list must contain the digest.
pub(crate) fn pin_decision(
    digest: &str,
    pins: &[String],
    require_pin: bool,
) -> Result<(), NoopQueryError> {
    if pins.is_empty() {
        return if require_pin {
            Err(NoopQueryError::PinMissing(PIN_MISSING.into()))
        } else {
            Ok(())
        };
    }
    if pins.iter().any(|p| p == digest) {
        Ok(())
    } else {
        Err(NoopQueryError::PinMismatch(PIN_MISMATCH.into()))
    }
}

#[cfg(test)]
thread_local! {
    /// Tests point private copies at their own folder so parallel tests never see each other's.
    static PRIVATE_BASE: std::cell::RefCell<Option<std::path::PathBuf>> =
        const { std::cell::RefCell::new(None) };
}

/// Where private copies are made: the system temp folder (a per-test folder in tests).
fn private_base() -> std::path::PathBuf {
    #[cfg(test)]
    if let Some(b) = PRIVATE_BASE.with(|b| b.borrow().clone()) {
        return b;
    }
    std::env::temp_dir()
}

/// Identity of the source file at copy time (from the open handle). Equal stamps mean the same
/// inode with the same size, mtime and ctime, so the earlier copy and hash still describe it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct SourceStamp {
    dev: u64,
    ino: u64,
    size: u64,
    mtime: (i64, i64),
    ctime: (i64, i64),
}

impl SourceStamp {
    fn of(m: &std::fs::Metadata) -> Self {
        use std::os::unix::fs::MetadataExt;
        SourceStamp {
            dev: m.dev(),
            ino: m.ino(),
            size: m.len(),
            mtime: (m.mtime(), m.mtime_nsec()),
            ctime: (m.ctime(), m.ctime_nsec()),
        }
    }
}

/// A private, hashed copy of the binary. The copy is what runs, so a swap of the original after
/// validation cannot be executed. Removed (file and folder) when dropped.
pub(crate) struct PrivateCopy {
    dir: PathBuf,
    path: PathBuf,
    sha: String,
    /// None when the source changed while it was being copied: never reused.
    stamp: Option<SourceStamp>,
    /// The copy's own dev/ino/size/mtime/ctime right after it was locked (0500). Any later write,
    /// chmod or replacement changes ctime (or ino), so a tampered copy is never reused unhashed.
    copy_stamp: Option<SourceStamp>,
}

/// Open `binary` with O_NOFOLLOW and fstat it: a regular file owned by us.
fn open_source(binary: &Path) -> Result<(std::fs::File, std::fs::Metadata), NoopQueryError> {
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
    let bad = |m: &str| NoopQueryError::InvalidPath(m.to_string());
    let src = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(binary)
        .map_err(|_| bad("cannot open the binary"))?;
    let meta = src.metadata().map_err(|_| bad("cannot stat the binary"))?;
    // SAFETY: getuid has no preconditions and cannot fail.
    if !meta.is_file() || meta.uid() != unsafe { libc::getuid() } {
        return Err(bad("binary is not a regular file owned by you"));
    }
    Ok((src, meta))
}

impl PrivateCopy {
    pub(crate) fn path(&self) -> &Path {
        &self.path
    }

    /// Open `binary` with O_NOFOLLOW, fstat it (regular file, ours), copy the bytes into a fresh
    /// 0700 folder while hashing them, chmod 0500, then check the pin against that hash.
    /// (Uncached; production goes through [`prepare_cached`].)
    #[cfg(test)]
    pub(crate) fn prepare(
        binary: &Path,
        pins: &[String],
        require_pin: bool,
    ) -> Result<Self, NoopQueryError> {
        let (src, meta) = open_source(binary)?;
        Self::copy_from(src, &meta, pins, require_pin)
    }

    fn copy_from(
        mut src: std::fs::File,
        meta: &std::fs::Metadata,
        pins: &[String],
        require_pin: bool,
    ) -> Result<Self, NoopQueryError> {
        use sha2::{Digest, Sha256};
        use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
        let bad = |m: &str| NoopQueryError::InvalidPath(m.to_string());
        let dir = private_base().join(format!(
            "{COPY_DIR_PREFIX}{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&dir)
            .map_err(|_| bad("cannot create a private folder"))?;
        let path = dir.join(BUNDLED_BINARY_NAME);
        let mut guard = PrivateCopy {
            dir,
            path: path.clone(),
            sha: String::new(),
            stamp: None,
            copy_stamp: None,
        };
        let mut out = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o700)
            .open(&path)
            .map_err(|_| bad("cannot create the private copy"))?;
        let mut h = Sha256::new();
        let mut buf = [0u8; 64 * 1024];
        loop {
            let n = src
                .read(&mut buf)
                .map_err(|_| bad("cannot read the binary"))?;
            if n == 0 {
                break;
            }
            h.update(&buf[..n]);
            out.write_all(&buf[..n])
                .map_err(|_| bad("cannot write the private copy"))?;
        }
        out.sync_all().ok();
        drop(out);
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o500))
            .map_err(|_| bad("cannot lock the private copy"))?;
        guard.sha = hex::encode(h.finalize());
        pin_decision(&guard.sha, pins, require_pin)?;
        guard.copy_stamp = std::fs::symlink_metadata(&path)
            .ok()
            .map(|m| SourceStamp::of(&m));
        let before = SourceStamp::of(meta);
        guard.stamp = src
            .metadata()
            .ok()
            .map(|m| SourceStamp::of(&m))
            .filter(|after| *after == before);
        Ok(guard)
    }

    /// The copy on disk is still what we made: a regular file of ours, mode 0500, in a 0700
    /// folder, with the size of the source.
    fn intact(&self, size: u64) -> bool {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        // SAFETY: getuid has no preconditions and cannot fail.
        let uid = unsafe { libc::getuid() };
        let (Ok(f), Ok(d)) = (
            std::fs::symlink_metadata(&self.path),
            std::fs::symlink_metadata(&self.dir),
        ) else {
            return false;
        };
        f.is_file()
            && f.uid() == uid
            && f.permissions().mode() & 0o777 == 0o500
            && f.len() == size
            && d.is_dir()
            && d.uid() == uid
            && d.permissions().mode() & 0o777 == 0o700
            && self.copy_stamp.is_some()
            && self.copy_stamp == Some(SourceStamp::of(&f))
    }
}

const COPY_DIR_PREFIX: &str = "nexus-noop-";
/// Most distinct binaries kept (normally one; tests and path changes add a few).
const COPY_CACHE_MAX: usize = 64;

type CacheKey = (PathBuf, PathBuf);
/// Verified private copies kept for the life of the process, keyed by (copy base, source path).
static COPY_CACHE: std::sync::Mutex<Vec<(CacheKey, std::sync::Arc<PrivateCopy>)>> =
    std::sync::Mutex::new(Vec::new());

/// A verified private copy, reused while the source file is unchanged.
///
/// Reuse needs all of: same source inode, size, mtime and ctime (read from the O_NOFOLLOW handle
/// just opened), the copy still intact on disk, and the pin decision passing again with the
/// current pins on the digest computed when the copy was made. Anything else makes a fresh
/// copy + hash, exactly as before. The run always executes the private copy, never the source,
/// so a stale cache can only mean "an older, already pin-checked build runs", never an unchecked
/// one. A failed pin check drops the entry. The lock is held across a copy so concurrent callers
/// share one copy instead of each making their own.
pub(crate) fn prepare_cached(
    binary: &Path,
    pins: &[String],
    require_pin: bool,
) -> Result<std::sync::Arc<PrivateCopy>, NoopQueryError> {
    let (src, meta) = open_source(binary)?;
    let key = (private_base(), binary.to_path_buf());
    let mut cache = COPY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(i) = cache.iter().position(|(k, _)| *k == key) {
        let copy = &cache[i].1;
        if copy.stamp == Some(SourceStamp::of(&meta)) && copy.intact(meta.len()) {
            return match pin_decision(&copy.sha, pins, require_pin) {
                Ok(()) => Ok(copy.clone()),
                Err(e) => {
                    cache.remove(i);
                    Err(e)
                }
            };
        }
        cache.remove(i);
    } else {
        sweep_dead_process_copies(&key.0);
    }
    let copy = std::sync::Arc::new(PrivateCopy::copy_from(src, &meta, pins, require_pin)?);
    if copy.stamp.is_some() {
        if cache.len() >= COPY_CACHE_MAX {
            cache.remove(0);
        }
        cache.push((key, copy.clone()));
    }
    Ok(copy)
}

/// Drop every cached copy (removing the files once no run holds one). Called on app exit.
pub fn clear_private_copies() {
    COPY_CACHE.lock().unwrap_or_else(|e| e.into_inner()).clear();
}

/// Remove copy folders left by processes that no longer exist (crash or kill: a normal exit
/// clears the cache). Only `nexus-noop-<pid>-<uuid>` folders directly under `base`, real
/// directories (not symlinks) owned by us, whose pid is gone; only the known file and the folder
/// are removed, never recursively.
fn sweep_dead_process_copies(base: &Path) {
    use std::os::unix::fs::MetadataExt;
    let Ok(rd) = std::fs::read_dir(base) else {
        return;
    };
    // SAFETY: getuid has no preconditions and cannot fail.
    let uid = unsafe { libc::getuid() };
    for e in rd.flatten() {
        let name = e.file_name();
        let Some(rest) = name.to_str().and_then(|n| n.strip_prefix(COPY_DIR_PREFIX)) else {
            continue;
        };
        let Some(pid) = rest
            .split('-')
            .next()
            .and_then(|p| p.parse::<i32>().ok())
            .filter(|p| *p > 1 && rest.contains('-'))
        else {
            continue;
        };
        let Ok(m) = std::fs::symlink_metadata(e.path()) else {
            continue;
        };
        if !m.is_dir() || m.uid() != uid {
            continue;
        }
        // SAFETY: signal 0 only checks that the pid exists.
        let alive = unsafe { libc::kill(pid, 0) } == 0
            || std::io::Error::last_os_error().raw_os_error() != Some(libc::ESRCH);
        if !alive {
            let _ = std::fs::remove_file(e.path().join(BUNDLED_BINARY_NAME));
            let _ = std::fs::remove_dir(e.path());
        }
    }
}

impl Drop for PrivateCopy {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
        let _ = std::fs::remove_dir(&self.dir);
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BinaryStatus {
    /// `bundled` | `projects` | `settings` | `none`
    pub source: String,
    pub found: bool,
    /// SHA-256 of the resolved file (not a secret); what Taisun logs and pins.
    pub sha256: Option<String>,
    pub pins_listed: u32,
    /// `unpinned` | `match` | `mismatch` | `unknown`
    pub pin_state: String,
}

pub(crate) fn binary_status_for(
    settings: &NoopSettings,
    exe_dir: Option<&Path>,
    home: Option<&Path>,
    pins: &[String],
) -> BinaryStatus {
    let explicit = settings.binary_path.as_deref().filter(|p| !p.is_empty());
    let (source, path) = match explicit {
        Some(p) => ("settings", Some(PathBuf::from(p))),
        None => match exe_dir.and_then(bundled_binary_in) {
            Some(p) => ("bundled", Some(p)),
            None => ("projects", home.map(default_binary_under)),
        },
    };
    let digest = path
        .as_deref()
        .filter(|p| p.is_file())
        .and_then(|p| sha256_file(p).ok());
    let source = if digest.is_none() && explicit.is_none() {
        "none"
    } else {
        source
    };
    let pin_state = match (&digest, pins.is_empty()) {
        (_, true) => "unpinned",
        (Some(d), false) if pins.iter().any(|p| p == d) => "match",
        (Some(_), false) => "mismatch",
        (None, false) => "unknown",
    };
    BinaryStatus {
        source: source.into(),
        found: digest.is_some(),
        sha256: digest,
        pins_listed: pins.len() as u32,
        pin_state: pin_state.into(),
    }
}

/// Read-only: where the CLI resolves from, its SHA-256 and whether it matches the pin file.
/// Hashes one local file; runs nothing.
#[tauri::command]
#[specta::specta]
pub async fn noop_binary_status() -> BinaryStatus {
    tauri::async_runtime::spawn_blocking(|| {
        binary_status_for(
            &load_settings(),
            current_exe_dir().as_deref(),
            dirs::home_dir().as_deref(),
            &active_pins(),
        )
    })
    .await
    .unwrap_or(BinaryStatus {
        source: "none".into(),
        found: false,
        sha256: None,
        pins_listed: 0,
        pin_state: "unknown".into(),
    })
}

/// Fill unset paths with defaults: `db_path` from the same resolver Home uses
/// (`noop::resolve_store_path`) so Mind-Body and Home read the same store, and `binary_path`
/// from `default_binary_path()`. An explicit Settings value always wins, and the result is
/// still validated by `run_query` (allowlist, canonicalization, ownership, sandbox).
pub fn with_resolved_db(mut s: NoopSettings) -> NoopSettings {
    if s.binary_path.as_deref().is_none_or(str::is_empty) {
        let home = dirs::home_dir();
        if let Some(p) = resolve_binary(current_exe_dir().as_deref(), home.as_deref()) {
            s.binary_path = Some(p.display().to_string());
        }
    }
    if s.db_path.as_deref().is_none_or(str::is_empty) {
        if let Ok(p) = super::noop::resolve_store_path() {
            s.db_path = Some(p.display().to_string());
        }
    }
    s
}

#[tauri::command]
#[specta::specta]
pub fn get_noop_settings() -> NoopSettings {
    load_settings()
}

/// Exact rejection string when the user cancels the native path-change dialog.
pub const PATH_CHANGE_CANCELLED: &str = "cancelled: user declined path change";

/// Asks the user to approve new canonical NOOP paths. Injected so tests can approve/deny.
pub trait ConfirmPrompter {
    fn confirm_paths(&self, binary_path: Option<&str>, db_path: Option<&str>) -> bool;
}

/// Native Confirm/Cancel dialog (tauri-plugin-dialog). Must be called off the main thread.
struct DialogPrompter(tauri::AppHandle);

impl ConfirmPrompter for DialogPrompter {
    fn confirm_paths(&self, binary_path: Option<&str>, db_path: Option<&str>) -> bool {
        use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
        let msg = format!(
            "Allow Nexus to run the NOOP CLI with these paths?\n\nBinary: {}\nDatabase: {}",
            binary_path.unwrap_or("(not set)"),
            db_path.unwrap_or("(NOOP app default)")
        );
        self.0
            .dialog()
            .message(msg)
            .title("Confirm NOOP path change")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Confirm".into(),
                "Cancel".into(),
            ))
            .blocking_show()
    }
}

/// Persist settings. If `binary_path` or `db_path` changes, the new paths are validated and a
/// native Confirm/Cancel dialog shows both canonical paths; nothing is saved unless confirmed
/// (cancel rejects with exactly [`PATH_CHANGE_CANCELLED`]). Async + spawn_blocking so the
/// blocking dialog never runs on the main thread.
#[tauri::command]
#[specta::specta]
pub async fn set_noop_settings(
    app: tauri::AppHandle,
    settings: NoopSettings,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let roots = Roots::current()?;
        let next = apply_settings(&load_settings(), settings, &DialogPrompter(app), &roots)?;
        let s = serde_json::to_string(&next).map_err(|e| e.to_string())?;
        super::kv::save_kv_internal(SETTINGS_KEY, s)
    })
    .await
    .map_err(|_| "settings task failed".to_string())?
}

/// Validate, then (only if a path changed) ask the prompter. Returns the settings to save.
pub(crate) fn apply_settings(
    current: &NoopSettings,
    mut next: NoopSettings,
    prompter: &dyn ConfirmPrompter,
    roots: &Roots,
) -> Result<NoopSettings, String> {
    let paths_changed = next.binary_path != current.binary_path || next.db_path != current.db_path;
    if let Some(b) = next.binary_path.as_deref() {
        let c = validate_path(b, PathKind::Binary, roots).map_err(|e| e.detail())?;
        next.binary_path = Some(c.display().to_string());
    }
    if let Some(d) = next.db_path.as_deref() {
        let c = validate_path(d, PathKind::Db, roots).map_err(|e| e.detail())?;
        next.db_path = Some(c.display().to_string());
    }
    if paths_changed
        && !prompter.confirm_paths(next.binary_path.as_deref(), next.db_path.as_deref())
    {
        return Err(PATH_CHANGE_CANCELLED.to_string());
    }
    Ok(next)
}

impl NoopQueryError {
    fn detail(&self) -> String {
        match serde_json::to_value(self) {
            Ok(v) => format!("{}: {}", self.kind(), v["detail"]),
            Err(_) => self.kind().to_string(),
        }
    }
}

// ── Path policy ──
//
// Both paths: absolute, canonicalized (symlinks resolved), a regular file, owned by the current
// uid, not group- or world-writable. Location allowlist, checked on the CANONICAL path:
//   binary_path: ~/projects/<repo>/Packages/NoopLocalAccess/.build/**  or  /usr/local/bin/**
//                (must also have an execute bit)
//   db_path:     ~/Library/Application Support/{OpenWhoop,NOOP}/**
//                ~/Library/Containers/<bundle>/Data/Library/Application Support/{OpenWhoop,NOOP}/**
//                  (the official sandboxed NOOP app store, see noop.rs)
//                ~/projects/<repo>/**  (dev copies)
// If db_path is unset the CLI resolves the official app container itself (read-only).
// Re-validated on every run (TOCTOU) and the canonical path is what gets spawned / passed.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PathKind {
    Binary,
    Db,
}

pub struct Roots {
    home: PathBuf,
    usr_local_bin: PathBuf,
    /// The folder holding the main executable (`Contents/MacOS/`); the bundled CLI lives there.
    bundle_dir: Option<PathBuf>,
    /// Amara's own health store (`<data>/health/whoop.sqlite`), canonical. Once Amara owns the strap every
    /// reader is pointed at it, so it is allowed as that one exact file (Taisun 2026-12-09: the Mind–Body
    /// overview went blank after "Let Amara own the strap" because this path was refused).
    amara_store: Option<PathBuf>,
}

impl Roots {
    pub fn current() -> Result<Self, String> {
        let home = dirs::home_dir().ok_or("no home directory")?;
        let mut r = Self::with_home(&home);
        r.bundle_dir = current_exe_dir();
        r.amara_store = super::noop::amara_store_path().canonicalize().ok();
        Ok(r)
    }
    pub(crate) fn with_home(home: &Path) -> Self {
        let canon = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
        Roots {
            home: canon(home),
            usr_local_bin: canon(Path::new("/usr/local/bin")),
            bundle_dir: None,
            amara_store: None,
        }
    }
}

/// If `path` is under base/<one component>/tail.../<more>, return base/<component>/tail.
fn glob_root(path: &Path, base: &Path, tail: &[&str]) -> Option<PathBuf> {
    let rest = path.strip_prefix(base).ok()?;
    let comps: Vec<_> = rest
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    let ok =
        comps.len() > tail.len() + 1 && comps[1..=tail.len()].iter().zip(tail).all(|(a, b)| a == b);
    ok.then(|| {
        comps[..=tail.len()]
            .iter()
            .fold(base.to_path_buf(), |p, c| p.join(c))
    })
}

fn prefix_root(path: &Path, base: &Path) -> Option<PathBuf> {
    (path.starts_with(base) && path != base).then(|| base.to_path_buf())
}

/// The allowlist root that `p` falls under, if any.
fn allowlist_root(p: &Path, kind: PathKind, r: &Roots) -> Option<PathBuf> {
    let projects = r.home.join("projects");
    match kind {
        PathKind::Binary => glob_root(p, &projects, &["Packages", "NoopLocalAccess", ".build"])
            .or_else(|| prefix_root(p, &r.usr_local_bin))
            .or_else(|| {
                r.bundle_dir
                    .as_deref()
                    .filter(|b| p == b.join(BUNDLED_BINARY_NAME))
                    .map(Path::to_path_buf)
            }),
        PathKind::Db => {
            let app_support = r.home.join("Library/Application Support");
            let containers = r.home.join("Library/Containers");
            ["OpenWhoop", "NOOP"]
                .iter()
                .find_map(|d| {
                    prefix_root(p, &app_support.join(d)).or_else(|| {
                        glob_root(
                            p,
                            &containers,
                            &["Data", "Library", "Application Support", d],
                        )
                    })
                })
                .or_else(|| glob_root(p, &projects, &[]))
                .or_else(|| {
                    r.amara_store
                        .as_deref()
                        .filter(|a| p == *a)
                        .and_then(Path::parent)
                        .map(Path::to_path_buf)
                })
        }
    }
}

/// Every folder from the file's parent up to and including `root` must be owned by the
/// current uid or root and not group- or world-writable.
fn parents_safe(file: &Path, root: &Path, uid: u32) -> bool {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let mut dir = file.parent();
    while let Some(d) = dir {
        let Ok(m) = std::fs::metadata(d) else {
            return false;
        };
        if !m.is_dir() || (m.uid() != uid && m.uid() != 0) || m.permissions().mode() & 0o022 != 0 {
            return false;
        }
        if d == root {
            return true;
        }
        dir = d.parent();
    }
    false
}

pub fn validate_path(raw: &str, kind: PathKind, r: &Roots) -> Result<PathBuf, NoopQueryError> {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let bad = |m: &str| Err(NoopQueryError::InvalidPath(m.to_string()));
    if raw.is_empty() || !Path::new(raw).is_absolute() {
        return bad("path must be absolute");
    }
    let canon = match Path::new(raw).canonicalize() {
        Ok(c) => c,
        Err(_) if kind == PathKind::Binary => return Err(binary_missing()),
        Err(_) => return bad("path does not exist"),
    };
    let meta = std::fs::metadata(&canon)
        .map_err(|_| NoopQueryError::InvalidPath("cannot stat path".into()))?;
    if !meta.is_file() {
        return bad("path is not a regular file");
    }
    // SAFETY: getuid has no preconditions and cannot fail.
    let uid = unsafe { libc::getuid() };
    if meta.uid() != uid {
        return bad("file is not owned by the current user");
    }
    let mode = meta.permissions().mode();
    if mode & 0o022 != 0 {
        return bad("file is group- or world-writable");
    }
    if kind == PathKind::Binary && mode & 0o111 == 0 {
        return bad("binary is not executable");
    }
    let Some(root) = allowlist_root(&canon, kind, r) else {
        return bad(match kind {
            PathKind::Binary => "binary must be the bundled sidecar, under ~/projects/*/Packages/NoopLocalAccess/.build/, or under /usr/local/bin/",
            PathKind::Db => "database must be under ~/Library/Application Support/{OpenWhoop,NOOP}/, the NOOP app container, ~/projects/*/, or be Amara's own health store",
        });
    };
    if !parents_safe(&canon, &root, uid) {
        return bad("a parent folder is group- or world-writable or not owned by you or root");
    }
    Ok(canon)
}

fn binary_missing() -> NoopQueryError {
    NoopQueryError::BinaryMissing(
        "NOOP CLI not found; build Packages/NoopLocalAccess with `swift build -c release` and set its path in Settings".into(),
    )
}

pub const SANDBOX_EXEC: &str = "/usr/bin/sandbox-exec";
/// Network denied for the CLI. Verified 2026-11-04: real binary answers initialize/tools/list
/// under this profile; curl/nc under it fail (DNS + TCP blocked). sandbox-exec is deprecated
/// but present on current macOS; if it is missing we refuse to run rather than run unsandboxed.
pub const SANDBOX_PROFILE: &str = "(version 1)(allow default)(deny network*)";

fn int_arg(a: &Map<String, Value>, k: &str, min: i64, max: i64) -> Result<(), NoopQueryError> {
    match a.get(k) {
        None => Ok(()),
        Some(v) => match v.as_i64() {
            Some(n) if (min..=max).contains(&n) => Ok(()),
            _ => Err(NoopQueryError::InvalidArgs(format!(
                "{k} must be an integer {min}..={max}"
            ))),
        },
    }
}

fn is_day(s: &str) -> bool {
    chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok() && s.len() == 10
}

fn is_source_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Validate tool + args against the allowlist. Unknown keys are rejected.
pub fn validate(tool: &str, args: &Value) -> Result<Map<String, Value>, NoopQueryError> {
    if !ALLOWED_TOOLS.contains(&tool) {
        return Err(NoopQueryError::ToolNotAllowed(
            tool.chars().take(64).collect(),
        ));
    }
    let a = match args {
        Value::Null => Map::new(),
        Value::Object(m) => m.clone(),
        _ => return Err(NoopQueryError::InvalidArgs("args must be an object".into())),
    };
    let allowed: &[&str] = match tool {
        "health_snapshot" | "sleep_summary" | "workout_summary" => &["days"],
        "metric_series" => &["key", "source", "days", "from_day", "to_day", "limit"],
        _ => &[],
    };
    if let Some(k) = a.keys().find(|k| !allowed.contains(&k.as_str())) {
        return Err(NoopQueryError::InvalidArgs(format!(
            "unexpected arg: {}",
            k.chars().take(32).collect::<String>()
        )));
    }
    let max_days = if tool == "health_snapshot" { 120 } else { 4000 };
    int_arg(&a, "days", 1, max_days)?;
    if tool == "metric_series" {
        match a.get("key").and_then(Value::as_str) {
            Some(k) if METRIC_KEYS.contains(&k) => {}
            _ => {
                return Err(NoopQueryError::InvalidArgs(
                    "key must be a known metric key".into(),
                ))
            }
        }
        if let Some(v) = a.get("source") {
            if !v.as_str().is_some_and(is_source_id) {
                return Err(NoopQueryError::InvalidArgs(
                    "source must match [A-Za-z0-9_-]{1,64}".into(),
                ));
            }
        }
        for k in ["from_day", "to_day"] {
            if let Some(v) = a.get(k) {
                if !v.as_str().is_some_and(is_day) {
                    return Err(NoopQueryError::InvalidArgs(format!(
                        "{k} must be YYYY-MM-DD"
                    )));
                }
            }
        }
        int_arg(&a, "limit", 1, 2000)?;
    }
    Ok(a)
}

/// Run one MCP tools/call with a hard timeout (child killed on expiry). Paths are re-validated
/// here on every run and the canonical binary is spawned inside sandbox-exec (no network).
pub fn run_query(
    settings: &NoopSettings,
    roots: &Roots,
    tool: &str,
    args: &Value,
    timeout: Duration,
) -> Result<Value, NoopQueryError> {
    run_query_in(
        Path::new(SANDBOX_EXEC),
        settings,
        roots,
        tool,
        args,
        timeout,
    )
}

/// [`run_query`] with the sandbox launcher given, so tests can run on a host without
/// `sandbox-exec`. The launcher gets the same `-p PROFILE binary mcp` arguments; production
/// always passes [`SANDBOX_EXEC`].
pub(crate) fn run_query_in(
    sandbox_exec: &Path,
    settings: &NoopSettings,
    roots: &Roots,
    tool: &str,
    args: &Value,
    timeout: Duration,
) -> Result<Value, NoopQueryError> {
    run_calls_in(
        sandbox_exec,
        settings,
        roots,
        &[(tool.to_string(), args.clone())],
        timeout,
    )?
    .pop()
    .unwrap_or_else(|| Err(NoopQueryError::BadOutput("no result".into())))
}

/// Most calls one batch may carry.
pub const MAX_BATCH_CALLS: usize = 12;

/// Run several tools/calls in ONE sandboxed MCP session (one copy lookup, one spawn, one
/// initialize). Each call is validated on its own; an invalid one yields its own error and is not
/// sent. The outer `Err` is a session failure (path policy, pin, sandbox, spawn, timeout, exit
/// status) and applies to the whole batch. Results are in call order, matched by JSON-RPC id.
pub(crate) fn run_calls_in(
    sandbox_exec: &Path,
    settings: &NoopSettings,
    roots: &Roots,
    calls: &[(String, Value)],
    timeout: Duration,
) -> Result<Vec<Result<Value, NoopQueryError>>, NoopQueryError> {
    if calls.len() > MAX_BATCH_CALLS {
        return Err(NoopQueryError::InvalidArgs(format!(
            "at most {MAX_BATCH_CALLS} calls per batch"
        )));
    }
    let checked: Vec<Result<Map<String, Value>, NoopQueryError>> =
        calls.iter().map(|(t, a)| validate(t, a)).collect();
    if checked.iter().all(Result::is_err) {
        return Ok(checked.into_iter().map(|r| r.map(Value::Object)).collect());
    }
    let raw_bin = settings
        .binary_path
        .as_deref()
        .filter(|p| !p.is_empty())
        .ok_or_else(binary_missing)?;
    let binary = validate_path(raw_bin, PathKind::Binary, roots)?;
    // Bundled binary, or any release build, must be pinned. Dev builds may run unpinned.
    let bundled = roots
        .bundle_dir
        .as_deref()
        .is_some_and(|b| binary == b.join(BUNDLED_BINARY_NAME));
    let private = prepare_cached(&binary, &active_pins(), bundled || !cfg!(debug_assertions))?;
    let db = match settings.db_path.as_deref().filter(|p| !p.is_empty()) {
        Some(d) => Some(validate_path(d, PathKind::Db, roots)?),
        None => None,
    };
    if !sandbox_exec.is_file() {
        return Err(NoopQueryError::SandboxMissing(format!(
            "{} not found; refusing to run the NOOP CLI without the network sandbox",
            sandbox_exec.display()
        )));
    }
    let mut cmd = Command::new(sandbox_exec);
    cmd.arg("-p")
        .arg(SANDBOX_PROFILE)
        .arg(private.path())
        .arg("mcp")
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Some(home) = std::env::var_os("HOME") {
        cmd.env("HOME", home);
    }
    if let Some(db) = &db {
        cmd.env("NOOP_DB_PATH", db);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| NoopQueryError::SpawnFailed(e.kind().to_string()))?;
    let init = json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"nexus","version":"1"}}});
    {
        // Call i has JSON-RPC id i + 2 (id 1 is initialize).
        let mut lines = vec![init.to_string()];
        for (i, ((tool, _), args)) in calls.iter().zip(&checked).enumerate() {
            if let Ok(args) = args {
                lines.push(json!({"jsonrpc":"2.0","id":i + 2,"method":"tools/call","params":{"name":tool,"arguments":Value::Object(args.clone())}}).to_string());
            }
        }
        let mut stdin = child.stdin.take().expect("piped stdin");
        let _ = writeln!(stdin, "{}", lines.join("\n"));
    } // closing stdin ends the server's read loop
    let mut stdout = child.stdout.take().expect("piped stdout");
    // The reader reports as soon as stdout closes, so the caller wakes on the event instead of
    // polling the child on a timer.
    let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.by_ref().take(16 * 1024 * 1024).read_to_end(&mut buf);
        let _ = tx.send(buf);
    });
    let start = Instant::now();
    let timed_out = |child: &mut std::process::Child| {
        let _ = child.kill();
        let _ = child.wait();
        NoopQueryError::Timeout(timeout.as_secs())
    };
    let out = match rx.recv_timeout(timeout) {
        Ok(buf) => buf,
        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => return Err(timed_out(&mut child)),
        Err(_) => Vec::new(),
    };
    // stdout is closed, so the child is exiting: reap it, checking every millisecond at most.
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) if start.elapsed() >= timeout => return Err(timed_out(&mut child)),
            Ok(None) => std::thread::sleep(Duration::from_millis(1)),
            Err(e) => return Err(NoopQueryError::ProcessFailed(e.kind().to_string())),
        }
    };
    if !status.success() {
        return Err(NoopQueryError::ProcessFailed(format!(
            "exit {:?}",
            status.code()
        )));
    }
    Ok(checked
        .into_iter()
        .enumerate()
        .map(|(i, c)| c.and_then(|_| parse_response_id(&out, i as u64 + 2)))
        .collect())
}

/// Find the id=2 response; return parsed structured content (or JSON text content).
#[cfg(test)]
pub fn parse_response(out: &[u8]) -> Result<Value, NoopQueryError> {
    parse_response_id(out, 2)
}

/// [`parse_response`] for the response with JSON-RPC id `id`.
pub fn parse_response_id(out: &[u8], id: u64) -> Result<Value, NoopQueryError> {
    let text = std::str::from_utf8(out)
        .map_err(|_| NoopQueryError::BadOutput("non-UTF-8 stdout".into()))?;
    let resp = text
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .find(|v| v.get("id") == Some(&json!(id)))
        .ok_or_else(|| NoopQueryError::BadOutput("no tools/call response".into()))?;
    if let Some(err) = resp.get("error") {
        let msg = err
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("error");
        return Err(NoopQueryError::ToolError(msg.chars().take(200).collect()));
    }
    let result = resp
        .get("result")
        .ok_or_else(|| NoopQueryError::BadOutput("missing result".into()))?;
    if result.get("isError").and_then(Value::as_bool) == Some(true) {
        return Err(NoopQueryError::ToolError("tool reported an error".into()));
    }
    if let Some(sc) = result.get("structuredContent") {
        return Ok(sc.clone());
    }
    let t = result
        .get("content")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("text"))
        .and_then(Value::as_str)
        .ok_or_else(|| NoopQueryError::BadOutput("no content".into()))?;
    serde_json::from_str(t).map_err(|_| NoopQueryError::BadOutput("content is not JSON".into()))
}

/// Day values from NOOP's `dailyMetric` for one key, `from..=to`: `Ok(None)` = no such column.
type DailyReader<'a> = &'a dyn Fn(&str, &str, &str) -> Result<Option<Vec<(String, f64)>>, String>;

/// `metric_series` reads `metricSeries`, which only the WHOOP export fills (it ends where the export
/// ends). NOOP's own nights after that are in `dailyMetric`, which Fitness, Patterns and the daily
/// table already read. Add those days to a successful `metric_series` answer: the helper's point
/// wins on any day it has. Only for the default device (no explicit `source`). Any read failure
/// leaves the helper's answer as it was.
pub(crate) fn fill_metric_series(
    args: &Value,
    mut value: Value,
    today: chrono::NaiveDate,
    daily: DailyReader,
) -> Value {
    let Some(a) = args.as_object() else {
        return value;
    };
    if a.get("source").and_then(Value::as_str).is_some() {
        return value;
    }
    let Some(key) = a.get("key").and_then(Value::as_str) else {
        return value;
    };
    let day_arg = |k: &str| a.get(k).and_then(Value::as_str).map(str::to_string);
    let to = day_arg("to_day").unwrap_or_else(|| today.format("%Y-%m-%d").to_string());
    let from = match (day_arg("from_day"), a.get("days").and_then(Value::as_i64)) {
        (Some(f), _) => f,
        (None, Some(d)) => (today - chrono::Duration::days((d - 1).max(0)))
            .format("%Y-%m-%d")
            .to_string(),
        (None, None) => match value.pointer("/range/from").and_then(Value::as_str) {
            Some(f) => f.to_string(),
            None => return value,
        },
    };
    let Ok(Some(extra)) = daily(key, &from, &to) else {
        return value;
    };
    let Some(points) = value.get_mut("points").and_then(Value::as_array_mut) else {
        return value;
    };
    let have: std::collections::HashSet<String> = points
        .iter()
        .filter_map(|p| p.get("day").and_then(Value::as_str).map(str::to_string))
        .collect();
    let mut added = 0usize;
    for (day, v) in extra.into_iter().filter(|(d, _)| !have.contains(d)) {
        points.push(
            json!({"day": day, "key": key, "value": v, "source": "dailyMetric", "sourceKey": key}),
        );
        added += 1;
    }
    if added == 0 {
        return value;
    }
    points.sort_by(|x, y| {
        let d = |p: &Value| {
            p.get("day")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string()
        };
        d(x).cmp(&d(y))
    });
    if let Some(limit) = a.get("limit").and_then(Value::as_u64) {
        let limit = usize::try_from(limit).unwrap_or(usize::MAX);
        if points.len() > limit {
            points.drain(..points.len() - limit);
        }
    }
    let returned = points.len();
    if let Some(obj) = value.as_object_mut() {
        obj.insert("returned".into(), json!(returned));
        if let Some(used) = obj
            .get_mut("resolution")
            .and_then(|r| r.get_mut("usedSources"))
            .and_then(Value::as_array_mut)
        {
            if !used.iter().any(|s| s == "dailyMetric") {
                used.push(json!("dailyMetric"));
            }
        }
    }
    value
}

/// [`fill_metric_series`] on every successful `metric_series` result, reading the same store the
/// helper read (its path already passed `validate_path`; re-validated here before opening).
fn fill_results(
    settings: &NoopSettings,
    roots: &Roots,
    calls: &[(String, Value)],
    results: Vec<Result<Value, NoopQueryError>>,
) -> Vec<Result<Value, NoopQueryError>> {
    let db = settings
        .db_path
        .as_deref()
        .filter(|p| !p.is_empty())
        .and_then(|d| validate_path(d, PathKind::Db, roots).ok());
    let Some(db) = db else {
        return results;
    };
    let today = chrono::Local::now().date_naive();
    let reader = |key: &str, from: &str, to: &str| super::noop::daily_points_at(&db, key, from, to);
    results
        .into_iter()
        .zip(calls)
        .map(|(r, (tool, args))| match r {
            Ok(v) if tool == "metric_series" => Ok(fill_metric_series(args, v, today, &reader)),
            other => other,
        })
        .collect()
}

/// Calls Amara answers itself (`noop_local`: health_snapshot, default-source metric_series), by
/// index; `None` where the call goes to NOOP's helper (other tools, invalid args, no store, or a
/// local read that failed, which then falls back to the helper).
fn answer_locally(
    settings: &NoopSettings,
    roots: &Roots,
    calls: &[(String, Value)],
) -> Vec<Option<Result<Value, NoopQueryError>>> {
    let db = settings
        .db_path
        .as_deref()
        .filter(|p| !p.is_empty())
        .and_then(|d| validate_path(d, PathKind::Db, roots).ok());
    let clock = super::noop_local::Clock::system();
    calls
        .iter()
        .map(|(tool, args)| {
            let db = db.as_deref()?;
            let checked = validate(tool, args).ok()?;
            if !super::noop_local::serves(tool, &checked) {
                return None;
            }
            super::noop_local::answer(db, tool, &checked, &clock)
                .ok()
                .map(Ok)
        })
        .collect()
}

/// Local answers where possible, NOOP's helper for the rest (one session, only when needed). A
/// helper session failure fails only the helper's calls when some were answered locally.
pub(crate) fn run_calls_mixed(
    settings: &NoopSettings,
    roots: &Roots,
    calls: &[(String, Value)],
    timeout: Duration,
) -> Result<Vec<Result<Value, NoopQueryError>>, NoopQueryError> {
    run_calls_mixed_in(Path::new(SANDBOX_EXEC), settings, roots, calls, timeout)
}

pub(crate) fn run_calls_mixed_in(
    sandbox_exec: &Path,
    settings: &NoopSettings,
    roots: &Roots,
    calls: &[(String, Value)],
    timeout: Duration,
) -> Result<Vec<Result<Value, NoopQueryError>>, NoopQueryError> {
    let local = answer_locally(settings, roots, calls);
    let rest: Vec<(String, Value)> = calls
        .iter()
        .zip(&local)
        .filter(|(_, l)| l.is_none())
        .map(|(c, _)| c.clone())
        .collect();
    if rest.is_empty() {
        return Ok(local.into_iter().flatten().collect());
    }
    let helper = match run_calls_in(sandbox_exec, settings, roots, &rest, timeout) {
        Ok(v) => v,
        Err(e) if local.iter().any(Option::is_some) => {
            rest.iter().map(|_| Err(e.clone())).collect()
        }
        Err(e) => return Err(e),
    };
    let mut helper = helper.into_iter();
    Ok(local
        .into_iter()
        .map(|l| {
            l.unwrap_or_else(|| {
                helper
                    .next()
                    .unwrap_or_else(|| Err(NoopQueryError::BadOutput("no result".into())))
            })
        })
        .collect())
}

#[tauri::command]
#[specta::specta]
pub async fn noop_query(tool: String, args: Option<Value>) -> Result<Value, NoopQueryError> {
    let s = with_resolved_db(load_settings());
    let roots = Roots::current().map_err(NoopQueryError::InvalidPath)?;
    let args = args.unwrap_or(Value::Null);
    tauri::async_runtime::spawn_blocking(move || {
        let local = answer_locally(&s, &roots, &[(tool.clone(), args.clone())])
            .pop()
            .flatten();
        let r = local.unwrap_or_else(|| run_query(&s, &roots, &tool, &args, DEFAULT_TIMEOUT));
        fill_results(&s, &roots, &[(tool, args)], vec![r])
            .pop()
            .unwrap_or_else(|| Err(NoopQueryError::BadOutput("no result".into())))
    })
    .await
    .map_err(|_| NoopQueryError::ProcessFailed("join".into()))?
}

/// One call in a [`noop_query_batch`].
#[derive(Debug, Clone, Deserialize, specta::Type)]
pub struct NoopCall {
    pub tool: String,
    pub args: Option<Value>,
}

/// One call's outcome in a [`noop_query_batch`]: exactly one of `value` / `error` is set.
#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct NoopBatchItem {
    pub value: Option<Value>,
    pub error: Option<NoopQueryError>,
}

impl From<Result<Value, NoopQueryError>> for NoopBatchItem {
    fn from(r: Result<Value, NoopQueryError>) -> Self {
        match r {
            Ok(value) => NoopBatchItem {
                value: Some(value),
                error: None,
            },
            Err(error) => NoopBatchItem {
                value: None,
                error: Some(error),
            },
        }
    }
}

/// Several allowlisted reads in ONE sandboxed session (one spawn instead of one per read).
/// Same validation, sandbox, pin and timeout as [`noop_query`]; at most [`MAX_BATCH_CALLS`] calls.
/// A session-level failure rejects the whole batch with the usual error; a bad call yields its own
/// error in its slot.
#[tauri::command]
#[specta::specta]
pub async fn noop_query_batch(calls: Vec<NoopCall>) -> Result<Vec<NoopBatchItem>, NoopQueryError> {
    let s = with_resolved_db(load_settings());
    let roots = Roots::current().map_err(NoopQueryError::InvalidPath)?;
    let calls: Vec<(String, Value)> = calls
        .into_iter()
        .map(|c| (c.tool, c.args.unwrap_or(Value::Null)))
        .collect();
    tauri::async_runtime::spawn_blocking(move || {
        run_calls_mixed(&s, &roots, &calls, DEFAULT_TIMEOUT)
            .map(|r| fill_results(&s, &roots, &calls, r))
    })
    .await
    .map_err(|_| NoopQueryError::ProcessFailed("join".into()))?
    .map(|v| v.into_iter().map(NoopBatchItem::from).collect())
}

/// Test helper: a fake `home` with an allowlisted build dir for fake CLI scripts.
#[cfg(test)]
pub(crate) mod test_util {
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};

    pub struct FakeHome(pub PathBuf);
    impl FakeHome {
        pub fn new() -> Self {
            use std::sync::atomic::{AtomicU32, Ordering};
            static N: AtomicU32 = AtomicU32::new(0);
            let p = std::env::temp_dir().join(format!(
                "noopq-{}-{}",
                std::process::id(),
                N.fetch_add(1, Ordering::SeqCst)
            ));
            std::fs::create_dir_all(&p).unwrap();
            FakeHome(p.canonicalize().unwrap())
        }
        pub fn build_dir(&self) -> PathBuf {
            let d = self
                .0
                .join("projects/noop-main/Packages/NoopLocalAccess/.build/release");
            std::fs::create_dir_all(&d).unwrap();
            d
        }
        pub fn file(&self, rel: &str, body: &str, mode: u32) -> PathBuf {
            let p = self.0.join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, body).unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(mode)).unwrap();
            p
        }
        pub fn script(&self, body: &str) -> PathBuf {
            self.build_dir();
            self.file(
                "projects/noop-main/Packages/NoopLocalAccess/.build/release/fake-noop",
                &format!("#!/bin/sh\n{body}\n"),
                0o755,
            )
        }
        /// Stands in for `sandbox-exec` where it does not exist (Linux). It insists on the real
        /// `-p <SANDBOX_PROFILE> <binary> mcp` arguments, then runs the binary.
        pub fn sandbox(&self) -> PathBuf {
            self.file(
                "bin/fake-sandbox-exec",
                &format!(
                    "#!/bin/sh\n[ \"$1\" = \"-p\" ] && [ \"$2\" = '{}' ] && [ \"$4\" = mcp ] || exit 97\nshift 2\nexec \"$@\"\n",
                    super::SANDBOX_PROFILE
                ),
                0o755,
            )
        }
        pub fn roots(&self) -> super::Roots {
            super::Roots::with_home(&self.0)
        }
    }
    impl Drop for FakeHome {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    pub fn s(p: &Path) -> Option<String> {
        Some(p.display().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Taisun 2026-12-10 (Mind–Body overview slow): the overview's reads are answered in Amara, so
    /// the batch never starts NOOP's helper; a call only the helper can answer still goes there, and
    /// a helper failure then fails only that call.
    #[test]
    fn snapshot_and_series_never_start_the_helper_and_a_helper_failure_stays_in_its_slot() {
        use test_util::*;
        let h = FakeHome::new();
        let db = h.file("projects/noop-main/test.sqlite", "", 0o600);
        rusqlite::Connection::open(&db)
            .unwrap()
            .execute_batch(
                "CREATE TABLE dailyMetric (deviceId TEXT, day TEXT, totalSleepMin DOUBLE, efficiency DOUBLE, deepMin DOUBLE, remMin DOUBLE,
                   lightMin DOUBLE, disturbances INTEGER, restingHr INTEGER, avgHrv DOUBLE, recovery DOUBLE, strain DOUBLE, exerciseCount INTEGER,
                   spo2Pct DOUBLE, skinTempDevC DOUBLE, respRateBpm DOUBLE, steps INTEGER, activeKcalEst DOUBLE);
                 CREATE TABLE metricSeries (deviceId TEXT, day TEXT, key TEXT, value DOUBLE);",
            )
            .unwrap();
        // No helper binary at all, and no sandbox-exec: any spawn attempt fails.
        let settings = NoopSettings {
            binary_path: None,
            db_path: s(&db),
            ..Default::default()
        };
        let roots = h.roots();
        let nowhere = h.0.join("bin/no-sandbox-exec");
        let page = vec![
            ("health_snapshot".to_string(), json!({ "days": 29 })),
            (
                "metric_series".to_string(),
                json!({ "key": "hrv", "days": 365 }),
            ),
        ];
        let r = run_calls_mixed_in(&nowhere, &settings, &roots, &page, DEFAULT_TIMEOUT).unwrap();
        assert!(r.iter().all(Result::is_ok), "{r:?}");
        assert!(r[0].as_ref().unwrap()["recentDays"].is_array());
        let mut with_helper = page.clone();
        with_helper.push(("sleep_summary".to_string(), json!({ "days": 7 })));
        let r =
            run_calls_mixed_in(&nowhere, &settings, &roots, &with_helper, DEFAULT_TIMEOUT).unwrap();
        assert!(r[0].is_ok() && r[1].is_ok());
        assert_eq!(r[2].as_ref().unwrap_err().kind(), "binary_missing");
        // Only helper calls and no helper: the whole batch fails as before.
        let only = vec![("sleep_summary".to_string(), json!({ "days": 7 }))];
        assert!(run_calls_mixed_in(&nowhere, &settings, &roots, &only, DEFAULT_TIMEOUT).is_err());
    }

    #[test]
    fn rejects_unknown_tool_and_args() {
        assert!(matches!(
            validate("rm", &Value::Null),
            Err(NoopQueryError::ToolNotAllowed(_))
        ));
        assert!(validate("data_freshness", &json!({"days": 1})).is_err());
        assert!(validate("health_snapshot", &json!({"days": 121})).is_err());
        assert!(validate("health_snapshot", &json!({"days": "5"})).is_err());
        assert!(validate("health_snapshot", &json!([1])).is_err());
        assert!(validate("metric_series", &json!({})).is_err());
        assert!(validate("metric_series", &json!({"key": "hrv; rm -rf"})).is_err());
        assert!(validate("metric_series", &json!({"key": "hrv", "source": "../x"})).is_err());
        assert!(validate(
            "metric_series",
            &json!({"key": "hrv", "from_day": "2026-13-01"})
        )
        .is_err());
        assert!(validate("metric_series", &json!({"key": "hrv", "limit": 0})).is_err());
    }

    #[test]
    fn accepts_valid_args() {
        for t in ALLOWED_TOOLS.iter().filter(|t| **t != "metric_series") {
            assert!(validate(t, &Value::Null).is_ok());
        }
        assert!(validate("health_snapshot", &json!({"days": 14})).is_ok());
        assert!(validate("metric_series", &json!({"key": "recovery", "source": "my-whoop", "from_day": "2026-10-01", "to_day": "2026-10-31", "limit": 100})).is_ok());
    }

    use super::test_util::{s as sp, FakeHome};

    fn with_bin(p: &Path) -> NoopSettings {
        NoopSettings {
            binary_path: sp(p),
            ..Default::default()
        }
    }

    #[test]
    fn missing_binary_is_structured() {
        let h = FakeHome::new();
        let r = run_query(
            &NoopSettings::default(),
            &h.roots(),
            "data_freshness",
            &Value::Null,
            DEFAULT_TIMEOUT,
        );
        assert!(matches!(r, Err(NoopQueryError::BinaryMissing(_))));
        let gone = h.build_dir().join("nope");
        let r = run_query(
            &with_bin(&gone),
            &h.roots(),
            "data_freshness",
            &Value::Null,
            DEFAULT_TIMEOUT,
        );
        assert!(matches!(r, Err(NoopQueryError::BinaryMissing(_))));
        let r = run_query(
            &with_bin(Path::new("relative")),
            &h.roots(),
            "data_freshness",
            &Value::Null,
            DEFAULT_TIMEOUT,
        );
        assert!(matches!(r, Err(NoopQueryError::InvalidPath(_))));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn parses_fake_server_and_times_out_in_sandbox() {
        let h = FakeHome::new();
        let p = h.script(r#"cat >/dev/null; echo '{"jsonrpc":"2.0","id":1,"result":{}}'; echo '{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\"ok\":true,\"n\":3}"}]}}'"#);
        let v = run_query(
            &with_bin(&p),
            &h.roots(),
            "data_freshness",
            &Value::Null,
            DEFAULT_TIMEOUT,
        )
        .unwrap();
        assert_eq!(v["n"], 3);
        let h2 = FakeHome::new();
        let p2 = h2.script("sleep 30");
        let t = Instant::now();
        let r = run_query(
            &with_bin(&p2),
            &h2.roots(),
            "data_freshness",
            &Value::Null,
            Duration::from_millis(300),
        );
        assert!(matches!(r, Err(NoopQueryError::Timeout(_))));
        assert!(t.elapsed() < Duration::from_secs(5));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn sandbox_denies_network() {
        // The fake CLI tries TCP; under the profile it must fail and report that.
        let h = FakeHome::new();
        let p = h.script(r#"cat >/dev/null; if /usr/bin/nc -z -w2 1.1.1.1 443 2>/dev/null; then r=open; else r=denied; fi; echo "{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"structuredContent\":{\"net\":\"$r\"}}}""#);
        let v = run_query(
            &with_bin(&p),
            &h.roots(),
            "data_freshness",
            &Value::Null,
            DEFAULT_TIMEOUT,
        )
        .unwrap();
        assert_eq!(v["net"], "denied");
    }

    #[test]
    fn path_policy() {
        use std::os::unix::fs::symlink;
        let h = FakeHome::new();
        let r = h.roots();
        let ok = h.script("true");
        assert_eq!(
            validate_path(ok.to_str().unwrap(), PathKind::Binary, &r).unwrap(),
            ok
        );
        // symlink inside the allowlist pointing outside it
        let outside = h.file("elsewhere/evil", "#!/bin/sh\n", 0o755);
        let link = h.build_dir().join("link");
        symlink(&outside, &link).unwrap();
        assert!(matches!(
            validate_path(link.to_str().unwrap(), PathKind::Binary, &r),
            Err(NoopQueryError::InvalidPath(_))
        ));
        // outside allowlist
        assert!(validate_path(outside.to_str().unwrap(), PathKind::Binary, &r).is_err());
        // group- / world-writable
        let gw = h.file(
            "projects/noop-main/Packages/NoopLocalAccess/.build/gw",
            "x",
            0o775,
        );
        let ww = h.file(
            "projects/noop-main/Packages/NoopLocalAccess/.build/ww",
            "x",
            0o757,
        );
        assert!(validate_path(gw.to_str().unwrap(), PathKind::Binary, &r).is_err());
        assert!(validate_path(ww.to_str().unwrap(), PathKind::Binary, &r).is_err());
        // directory, not a file
        assert!(validate_path(h.build_dir().to_str().unwrap(), PathKind::Binary, &r).is_err());
        // not executable
        let nx = h.file(
            "projects/noop-main/Packages/NoopLocalAccess/.build/nx",
            "x",
            0o644,
        );
        assert!(validate_path(nx.to_str().unwrap(), PathKind::Binary, &r).is_err());
        // wrong owner: a root-owned file outside our control (skip if not root-owned)
        if std::fs::metadata("/bin/sh")
            .map(|m| std::os::unix::fs::MetadataExt::uid(&m) == 0)
            .unwrap_or(false)
        {
            assert!(validate_path("/bin/sh", PathKind::Binary, &r).is_err());
        }
        // db allowlist
        let db1 = h.file(
            "Library/Application Support/OpenWhoop/whoop.sqlite",
            "",
            0o600,
        );
        let db2 = h.file(
            "Library/Containers/com.x/Data/Library/Application Support/NOOP/a.sqlite",
            "",
            0o600,
        );
        let db3 = h.file("projects/noop-main/test.sqlite", "", 0o600);
        let db_bad = h.file("Library/Application Support/Other/x.sqlite", "", 0o600);
        let db_ww = h.file("Library/Application Support/OpenWhoop/ww.sqlite", "", 0o606);
        for d in [&db1, &db2, &db3] {
            assert!(
                validate_path(d.to_str().unwrap(), PathKind::Db, &r).is_ok(),
                "{d:?}"
            );
        }
        assert!(validate_path(db_bad.to_str().unwrap(), PathKind::Db, &r).is_err());
        assert!(validate_path(db_ww.to_str().unwrap(), PathKind::Db, &r).is_err());
        assert!(validate_path(h.0.join("projects").to_str().unwrap(), PathKind::Db, &r).is_err());
    }

    struct Fixed(bool, std::cell::Cell<u32>);
    impl ConfirmPrompter for Fixed {
        fn confirm_paths(&self, _: Option<&str>, _: Option<&str>) -> bool {
            self.1.set(self.1.get() + 1);
            self.0
        }
    }

    #[test]
    fn amaras_own_store_is_allowed_as_that_one_file_only() {
        let h = FakeHome::new();
        let health =
            h.0.join("Library/Application Support/com.taisun.nexus/health");
        std::fs::create_dir_all(&health).unwrap();
        let set = |p: &Path, mode: u32| {
            std::fs::set_permissions(p, std::os::unix::fs::PermissionsExt::from_mode(mode)).unwrap()
        };
        set(&health, 0o700);
        let store = health.join("whoop.sqlite");
        std::fs::write(&store, b"x").unwrap();
        set(&store, 0o644);
        let other = health.join("other.sqlite");
        std::fs::write(&other, b"x").unwrap();
        set(&other, 0o644);
        let mut r = h.roots();
        // Before: refused (the blank overview after taking over the strap).
        assert!(validate_path(store.to_str().unwrap(), PathKind::Db, &r).is_err());
        r.amara_store = store.canonicalize().ok();
        assert!(validate_path(store.to_str().unwrap(), PathKind::Db, &r).is_ok());
        // Only that file: a neighbour in the same folder stays refused.
        assert!(validate_path(other.to_str().unwrap(), PathKind::Db, &r).is_err());
    }

    #[test]
    fn settings_path_change_needs_dialog_approval() {
        let h = FakeHome::new();
        let r = h.roots();
        let ok = h.script("true");
        let cur = NoopSettings::default();
        let next = with_bin(&ok);
        let deny = Fixed(false, Default::default());
        assert_eq!(
            apply_settings(&cur, next.clone(), &deny, &r),
            Err(PATH_CHANGE_CANCELLED.to_string())
        );
        assert_eq!(deny.1.get(), 1);
        let approve = Fixed(true, Default::default());
        let saved = apply_settings(&cur, next.clone(), &approve, &r).unwrap();
        assert_eq!(saved.binary_path, sp(&ok));
        // source-only change skips the dialog
        let mut src = saved.clone();
        src.whoop_source = WhoopSource::Ble;
        let never = Fixed(false, Default::default());
        assert!(apply_settings(&saved, src, &never, &r).is_ok());
        assert_eq!(never.1.get(), 0);
        // invalid path rejected before any dialog
        let bad = with_bin(Path::new("/etc/hosts"));
        let a2 = Fixed(true, Default::default());
        assert!(apply_settings(&cur, bad, &a2, &r)
            .unwrap_err()
            .starts_with("invalid_path"));
        assert_eq!(a2.1.get(), 0);
    }

    #[test]
    fn writable_parent_folder_is_rejected() {
        use std::os::unix::fs::PermissionsExt;
        for mode in [0o777, 0o775] {
            let h = FakeHome::new();
            let p = h.script("true");
            let r = h.roots();
            assert!(validate_path(p.to_str().unwrap(), PathKind::Binary, &r).is_ok());
            let dir = h.build_dir();
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(mode)).unwrap();
            assert!(
                validate_path(p.to_str().unwrap(), PathKind::Binary, &r).is_err(),
                "{mode:o}"
            );
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
            // the allowlist root itself (.build) counts too
            let root = dir.parent().unwrap();
            std::fs::set_permissions(root, std::fs::Permissions::from_mode(mode)).unwrap();
            assert!(
                validate_path(p.to_str().unwrap(), PathKind::Binary, &r).is_err(),
                "root {mode:o}"
            );
            std::fs::set_permissions(root, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
    }

    #[test]
    fn parse_errors_are_structured() {
        assert!(matches!(
            parse_response(b"garbage"),
            Err(NoopQueryError::BadOutput(_))
        ));
        let e = br#"{"jsonrpc":"2.0","id":2,"error":{"code":-32602,"message":"bad"}}"#;
        assert!(matches!(
            parse_response(e),
            Err(NoopQueryError::ToolError(_))
        ));
        let sc = br#"{"jsonrpc":"2.0","id":2,"result":{"structuredContent":{"a":1}}}"#;
        assert_eq!(parse_response(sc).unwrap()["a"], 1);
    }

    #[test]
    fn default_binary_is_under_home_and_explicit_wins() {
        let home = Path::new("/h");
        assert_eq!(
            super::default_binary_under(home),
            home.join("projects/noop-lucid-current/Packages/NoopLocalAccess/.build/arm64-apple-macosx/release/noop-local-access")
        );
        let filled = with_resolved_db(NoopSettings::default());
        assert_eq!(
            filled.binary_path.map(PathBuf::from),
            super::default_binary_path()
        );
        let explicit = with_resolved_db(NoopSettings {
            binary_path: Some("/usr/local/bin/x".into()),
            ..Default::default()
        });
        assert_eq!(explicit.binary_path.as_deref(), Some("/usr/local/bin/x"));
    }

    /// Live check against the real default binary + Home's store. Prints key names only.
    #[test]
    #[ignore]
    fn live_default_data_freshness() {
        let s = with_resolved_db(load_settings_for_live());
        let r = Roots::current().unwrap();
        for tool in ["data_freshness", "health_snapshot"] {
            let v = run_query(&s, &r, tool, &json!({}), Duration::from_secs(10)).unwrap();
            let keys: Vec<_> = v
                .as_object()
                .map(|o| o.keys().cloned().collect())
                .unwrap_or_default();
            println!("{tool}: object={} keys={keys:?}", v.is_object());
            // Timestamps only (…At, date, timestamp, iso, latest…Day keys); never metric values.
            fn ts(v: &Value, path: String, out: &mut Vec<String>) {
                if let Some(o) = v.as_object() {
                    for (k, c) in o {
                        let p = format!("{path}.{k}");
                        let lk = k.to_lowercase();
                        if c.is_string()
                            && (lk.ends_with("at")
                                || lk.contains("date")
                                || lk.contains("timestamp")
                                || lk == "iso"
                                || lk.starts_with("latest") && lk.ends_with("day"))
                        {
                            out.push(format!("{p}={}", c.as_str().unwrap_or("")));
                        } else {
                            ts(c, p, out);
                        }
                    }
                }
            }
            let mut out = Vec::new();
            ts(&v, String::new(), &mut out);
            out.truncate(12);
            println!("{tool} timestamps: {out:?}");
        }
    }

    /// Live timing of the Mind-Body read pattern against the real binary. Prints durations only.
    #[test]
    #[ignore]
    fn live_timing_mind_body_pattern() {
        let s = with_resolved_db(load_settings_for_live());
        let r = Roots::current().unwrap();
        let calls: Vec<(&str, Value)> = vec![
            ("health_snapshot", json!({"days": 29})),
            (
                "metric_series",
                json!({"key": "sleep_total_min", "days": 365}),
            ),
            ("metric_series", json!({"key": "hrv", "days": 365})),
            ("metric_series", json!({"key": "recovery", "days": 365})),
            ("metric_series", json!({"key": "rhr", "days": 365})),
            ("metric_series", json!({"key": "strain", "days": 365})),
        ];
        let par = |cs: &[(&str, Value)]| {
            std::thread::scope(|sc| {
                let hs: Vec<_> = cs
                    .iter()
                    .map(|(t, a)| {
                        let (s, r) = (&s, &r);
                        sc.spawn(move || run_query(s, r, t, a, DEFAULT_TIMEOUT).is_ok())
                    })
                    .collect();
                hs.into_iter().all(|h| h.join().unwrap())
            })
        };
        let t = Instant::now();
        let ok1 = par(&calls[..4]);
        let ok2 = par(&calls[4..]);
        println!(
            "TIMING two-phase (4 then 2) ok={}: {:?}",
            ok1 && ok2,
            t.elapsed()
        );
        let t = Instant::now();
        let ok = par(&calls);
        println!(
            "TIMING single phase (6 parallel) ok={ok}: {:?}",
            t.elapsed()
        );
        let t = Instant::now();
        let ok = run_query(&s, &r, "data_freshness", &json!({}), DEFAULT_TIMEOUT).is_ok();
        println!("TIMING one call ok={ok}: {:?}", t.elapsed());
        let owned: Vec<(String, Value)> = calls
            .iter()
            .map(|(t, a)| (t.to_string(), a.clone()))
            .collect();
        let t = Instant::now();
        let ok = run_calls_in(Path::new(SANDBOX_EXEC), &s, &r, &owned, DEFAULT_TIMEOUT)
            .map(|v| v.iter().all(Result::is_ok))
            .unwrap_or(false);
        println!("TIMING batch (6 in one session) ok={ok}: {:?}", t.elapsed());
    }

    fn load_settings_for_live() -> NoopSettings {
        NoopSettings::default()
    }

    fn sha_of(p: &Path) -> String {
        sha256_file(p).unwrap()
    }

    fn with_pins<R>(pins: &[&str], f: impl FnOnce() -> R) -> R {
        TEST_PINS.with(|t| *t.borrow_mut() = Some(pins.iter().map(|s| s.to_string()).collect()));
        let r = f();
        TEST_PINS.with(|t| *t.borrow_mut() = None);
        r
    }

    #[test]
    fn pin_file_parses_comments_blanks_and_rejects_typos() {
        let good = "a".repeat(64);
        let upper = "AB".repeat(32);
        let raw = format!(
            "# note\n\n{good}  # trailing\n{upper}\nnot-hex\n{}\n",
            "c".repeat(63)
        );
        let pins = parse_pins(&raw);
        assert_eq!(pins, vec![good, upper.to_ascii_lowercase()]);
        // The shipped file only holds comments or valid digests, so a typo cannot hide in it.
        for l in PINS_RAW.lines() {
            let t = l.trim();
            assert!(
                t.is_empty() || t.starts_with('#') || parse_pins(t).len() == 1,
                "malformed line in noop-local-access.sha256"
            );
        }
    }

    #[test]
    fn pin_decision_unset_match_mismatch_and_missing_in_release() {
        let d = "a".repeat(64);
        let other = "b".repeat(64);
        // Dev: an empty list runs. Release or bundled (require_pin): it refuses with pin_missing.
        assert!(pin_decision(&d, &[], false).is_ok());
        let miss = pin_decision(&d, &[], true).unwrap_err();
        assert_eq!(miss.kind(), "pin_missing");
        assert!(serde_json::to_string(&miss).unwrap().contains(PIN_MISSING));
        // A listed digest decides regardless of mode.
        for req in [false, true] {
            assert!(pin_decision(&d, &[other.clone(), d.clone()], req).is_ok());
            let e = pin_decision(&d, std::slice::from_ref(&other), req).unwrap_err();
            assert_eq!(e.kind(), "pin_mismatch");
            let t = serde_json::to_string(&e).unwrap();
            assert!(t.contains(PIN_MISMATCH) && !t.contains(&d) && !t.contains(&other));
        }
        // The shipped pin file lists the binary used today, so a release build is not "missing".
        assert!(!parse_pins(PINS_RAW).is_empty());
    }

    #[test]
    fn private_copy_is_hashed_locked_and_removed_on_drop() {
        use std::os::unix::fs::PermissionsExt;
        let h = FakeHome::new();
        let p = h.script("echo hi");
        let d = sha_of(&p);
        let (dir, copy_path);
        {
            let c = PrivateCopy::prepare(&p, std::slice::from_ref(&d), true).unwrap();
            copy_path = c.path().to_path_buf();
            dir = copy_path.parent().unwrap().to_path_buf();
            assert_eq!(
                std::fs::read(&copy_path).unwrap(),
                std::fs::read(&p).unwrap()
            );
            assert_eq!(
                std::fs::metadata(&copy_path).unwrap().permissions().mode() & 0o777,
                0o500
            );
            assert_eq!(
                std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
                0o700
            );
            // Changing the original afterwards does not change what would run.
            std::fs::write(&p, "#!/bin/sh\necho swapped\n").unwrap();
            assert_eq!(sha_of(&copy_path), d);
        }
        assert!(
            !copy_path.exists() && !dir.exists(),
            "copy and folder are removed"
        );
        // A refused pin also leaves nothing behind (checked in a folder only this test uses).
        let base = h.0.join("private-base");
        std::fs::create_dir_all(&base).unwrap();
        PRIVATE_BASE.with(|b| *b.borrow_mut() = Some(base.clone()));
        let _ = PrivateCopy::prepare(&p, &["0".repeat(64)], true)
            .err()
            .unwrap();
        PRIVATE_BASE.with(|b| *b.borrow_mut() = None);
        let left = std::fs::read_dir(&base).unwrap().count();
        assert_eq!(left, 0, "refusal leaves no private folder behind");
    }

    #[test]
    fn a_swap_after_validation_is_not_executed() {
        let h = FakeHome::new();
        let marker = h.0.join("ran");
        let p = h.script("exit 0");
        let roots = h.roots();
        let canon = validate_path(&p.display().to_string(), PathKind::Binary, &roots).unwrap();
        let pin = sha_of(&canon);
        // Swap the file for one that would touch the marker, after validation and the pin read.
        std::fs::write(&p, format!("#!/bin/sh\ntouch '{}'\n", marker.display())).unwrap();
        let r = PrivateCopy::prepare(&canon, &[pin], true);
        assert!(matches!(r, Err(NoopQueryError::PinMismatch(_))));
        assert!(!marker.exists());
        // A symlink swapped in for the file is refused by O_NOFOLLOW before any read.
        let target = h.file("elsewhere/real", "#!/bin/sh\ntrue\n", 0o755);
        std::fs::remove_file(&p).unwrap();
        std::os::unix::fs::symlink(&target, &p).unwrap();
        let r = PrivateCopy::prepare(&p, &[], false);
        assert_eq!(r.err().unwrap().kind(), "invalid_path");
    }

    #[test]
    fn bundled_binary_without_pins_is_refused_and_a_run_uses_the_copy() {
        let h = FakeHome::new();
        let b = h.file(
            "App.app/Contents/MacOS/noop-local-access",
            "#!/bin/sh\ncat >/dev/null; echo '{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}'; echo '{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"{\\\"n\\\":1}\"}]}}'\n",
            0o755,
        );
        let mut roots = h.roots();
        roots.bundle_dir = Some(b.parent().unwrap().canonicalize().unwrap());
        let sandbox = h.sandbox();
        let run = |pins: &[&str]| {
            with_pins(pins, || {
                run_query_in(
                    &sandbox,
                    &with_bin(&b),
                    &roots,
                    "data_freshness",
                    &Value::Null,
                    DEFAULT_TIMEOUT,
                )
            })
        };
        assert_eq!(run(&[]).unwrap_err().kind(), "pin_missing");
        let pin = sha_of(&b);
        assert_eq!(run(&[pin.as_str()]).unwrap()["n"], 1);
    }

    #[test]
    fn bundle_root_needs_a_dot_app_and_matches_only_the_exact_file() {
        let app = Path::new("/Applications/Amara OS.app/Contents/MacOS/nexus");
        assert_eq!(
            bundle_dir_for_exe(app),
            Some(PathBuf::from("/Applications/Amara OS.app/Contents/MacOS"))
        );
        assert_eq!(bundle_dir_for_exe(Path::new("/x/target/debug/nexus")), None);
        assert_eq!(bundle_dir_for_exe(Path::new("/x/App.app")), None);
    }

    #[test]
    fn a_pin_mismatch_refuses_before_anything_is_spawned() {
        let h = FakeHome::new();
        let marker = h.0.join("ran");
        let p = h.script(&format!("touch '{}'", marker.display()));
        let sandbox = h.sandbox();
        let r = with_pins(&["0".repeat(64).as_str()], || {
            run_query_in(
                &sandbox,
                &with_bin(&p),
                &h.roots(),
                "data_freshness",
                &Value::Null,
                DEFAULT_TIMEOUT,
            )
        });
        assert!(matches!(r, Err(NoopQueryError::PinMismatch(_))));
        assert!(!marker.exists(), "the binary must not run on a mismatch");
    }

    #[test]
    fn a_matching_pin_runs_and_a_changed_binary_stops() {
        let h = FakeHome::new();
        let body = r#"cat >/dev/null; echo '{"jsonrpc":"2.0","id":1,"result":{}}'; echo '{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\"n\":7}"}]}}'"#;
        let p = h.script(body);
        let pin = sha_of(&p);
        let sandbox = h.sandbox();
        let run = |pin: &str| {
            with_pins(&[pin], || {
                run_query_in(
                    &sandbox,
                    &with_bin(&p),
                    &h.roots(),
                    "data_freshness",
                    &Value::Null,
                    DEFAULT_TIMEOUT,
                )
            })
        };
        assert_eq!(run(&pin).unwrap()["n"], 7);
        // Same path, different bytes: the old pin no longer matches.
        h.script(&format!("{body}\n# tampered"));
        assert!(matches!(run(&pin), Err(NoopQueryError::PinMismatch(_))));
    }

    fn private_base_in(h: &FakeHome, name: &str) -> PathBuf {
        let base = h.0.join(name);
        std::fs::create_dir_all(&base).unwrap();
        PRIVATE_BASE.with(|b| *b.borrow_mut() = Some(base.clone()));
        base
    }

    fn copy_dirs(base: &Path) -> usize {
        std::fs::read_dir(base).unwrap().count()
    }

    #[test]
    fn copy_cache_reuses_an_unchanged_file_and_recopies_a_changed_one() {
        let h = FakeHome::new();
        let base = private_base_in(&h, "base-reuse");
        let p = h.script("echo one");
        let a = prepare_cached(&p, &[], false).unwrap();
        let b = prepare_cached(&p, &[], false).unwrap();
        assert!(std::sync::Arc::ptr_eq(&a, &b), "same file: same copy");
        assert_eq!(copy_dirs(&base), 1, "no second copy was made");
        let first = a.path().to_path_buf();
        drop((a, b));
        // Different bytes at the same path: a fresh copy with the new content, old one removed.
        h.script("echo two-two");
        let c = prepare_cached(&p, &[], false).unwrap();
        assert_ne!(c.path(), first);
        assert_eq!(std::fs::read(c.path()).unwrap(), std::fs::read(&p).unwrap());
        assert!(!first.exists(), "the stale copy is removed once unused");
        assert_eq!(copy_dirs(&base), 1);
        // A copy deleted or loosened behind our back is not trusted.
        let path = c.path().to_path_buf();
        drop(c);
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        let d = prepare_cached(&p, &[], false).unwrap();
        assert_ne!(d.path(), path, "tampered mode forces a re-copy");
        assert_eq!(
            std::fs::metadata(d.path()).unwrap().permissions().mode() & 0o777,
            0o500
        );
        PRIVATE_BASE.with(|b| *b.borrow_mut() = None);
    }

    #[test]
    fn copy_cache_rejects_a_copy_rewritten_with_the_same_mode_and_size() {
        use std::io::Write;
        use std::os::unix::fs::PermissionsExt;
        let h = FakeHome::new();
        let _base = private_base_in(&h, "base-rewrite");
        let p = h.script("echo safe");
        let a = prepare_cached(&p, &[], false).unwrap();
        let path = a.path().to_path_buf();
        drop(a);
        // Same-size different bytes, mode put back to 0500: only the copy's own ctime betrays it.
        let len = std::fs::metadata(&path).unwrap().len() as usize;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        let mut f = std::fs::OpenOptions::new().write(true).open(&path).unwrap();
        f.write_all(&vec![b'#'; len]).unwrap();
        drop(f);
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o500)).unwrap();
        let b = prepare_cached(&p, &[], false).unwrap();
        assert_ne!(b.path(), path, "a rewritten copy is never reused");
        assert_eq!(std::fs::read(b.path()).unwrap(), std::fs::read(&p).unwrap());
        PRIVATE_BASE.with(|b| *b.borrow_mut() = None);
    }

    #[test]
    fn copy_cache_still_enforces_the_pin_on_a_hit() {
        let h = FakeHome::new();
        let base = private_base_in(&h, "base-pin");
        let p = h.script("echo pinned");
        let good = sha_of(&p);
        let a = prepare_cached(&p, std::slice::from_ref(&good), true).unwrap();
        drop(a);
        // Cached copy, but the pin list no longer contains its digest: refused, entry dropped.
        let r = prepare_cached(&p, &["0".repeat(64)], true);
        assert!(matches!(r, Err(NoopQueryError::PinMismatch(_))));
        assert_eq!(copy_dirs(&base), 0, "a refused pin leaves no copy");
        // An empty list with a required pin is also refused on a hit.
        prepare_cached(&p, std::slice::from_ref(&good), true).unwrap();
        let r = prepare_cached(&p, &[], true);
        assert!(matches!(r, Err(NoopQueryError::PinMissing(_))));
        // A symlink in place of the file is refused before the cache is consulted.
        let target = h.file("elsewhere/real2", "#!/bin/sh\ntrue\n", 0o755);
        std::fs::remove_file(&p).unwrap();
        std::os::unix::fs::symlink(&target, &p).unwrap();
        let r = prepare_cached(&p, &[], false);
        assert_eq!(r.err().unwrap().kind(), "invalid_path");
        PRIVATE_BASE.with(|b| *b.borrow_mut() = None);
    }

    #[test]
    fn sweep_removes_only_folders_of_dead_processes() {
        let h = FakeHome::new();
        let base = private_base_in(&h, "base-sweep");
        let mk = |name: &str| {
            let d = base.join(name);
            std::fs::create_dir(&d).unwrap();
            std::fs::write(d.join(BUNDLED_BINARY_NAME), b"x").unwrap();
            d
        };
        let dead = mk("nexus-noop-2147483646-aaaa");
        let mine = mk(&format!("nexus-noop-{}-bbbb", std::process::id()));
        let other = mk("unrelated-2147483646-cccc");
        let old_format = mk("nexus-noop-nodashpid");
        sweep_dead_process_copies(&base);
        assert!(!dead.exists());
        assert!(mine.exists() && other.exists() && old_format.exists());
        PRIVATE_BASE.with(|b| *b.borrow_mut() = None);
    }

    #[test]
    fn batch_runs_all_calls_in_one_spawn_and_keeps_order_and_errors() {
        let h = FakeHome::new();
        let spawns = h.0.join("spawns");
        let body = format!(
            r#"echo x >> '{}'; cat >/dev/null
echo '{{"jsonrpc":"2.0","id":1,"result":{{}}}}'
echo '{{"jsonrpc":"2.0","id":3,"result":{{"content":[{{"type":"text","text":"{{\"n\":30}}"}}]}}}}'
echo '{{"jsonrpc":"2.0","id":2,"result":{{"content":[{{"type":"text","text":"{{\"n\":20}}"}}]}}}}'
echo '{{"jsonrpc":"2.0","id":5,"error":{{"message":"boom"}}}}'"#,
            spawns.display()
        );
        let p = h.script(&body);
        let sandbox = h.sandbox();
        let calls = vec![
            ("data_freshness".to_string(), Value::Null),
            ("health_snapshot".to_string(), json!({"days": 5})),
            ("rm".to_string(), Value::Null), // invalid: not sent, own error (id 4 unused)
            ("data_freshness".to_string(), Value::Null),
        ];
        let out =
            run_calls_in(&sandbox, &with_bin(&p), &h.roots(), &calls, DEFAULT_TIMEOUT).unwrap();
        assert_eq!(out.len(), 4);
        assert_eq!(out[0].as_ref().unwrap()["n"], 20);
        assert_eq!(out[1].as_ref().unwrap()["n"], 30);
        assert!(matches!(out[2], Err(NoopQueryError::ToolNotAllowed(_))));
        assert!(matches!(out[3], Err(NoopQueryError::ToolError(_))));
        assert_eq!(
            std::fs::read_to_string(&spawns).unwrap().lines().count(),
            1,
            "one process for the whole batch"
        );
    }

    #[test]
    fn batch_rejects_too_many_and_spawns_nothing_when_all_invalid() {
        let h = FakeHome::new();
        let marker = h.0.join("ran");
        let p = h.script(&format!("touch '{}'", marker.display()));
        let sandbox = h.sandbox();
        let many = vec![("data_freshness".to_string(), Value::Null); MAX_BATCH_CALLS + 1];
        let r = run_calls_in(&sandbox, &with_bin(&p), &h.roots(), &many, DEFAULT_TIMEOUT);
        assert_eq!(r.err().unwrap().kind(), "invalid_args");
        let bad = vec![("rm".to_string(), Value::Null)];
        let r = run_calls_in(&sandbox, &with_bin(&p), &h.roots(), &bad, DEFAULT_TIMEOUT).unwrap();
        assert!(matches!(r[0], Err(NoopQueryError::ToolNotAllowed(_))));
        assert!(!marker.exists());
    }

    #[test]
    fn a_hung_child_times_out_and_a_fast_one_returns_without_the_old_poll_delay() {
        let h = FakeHome::new();
        let sandbox = h.sandbox();
        let hung = h.script("sleep 30");
        let t = Instant::now();
        let r = run_query_in(
            &sandbox,
            &with_bin(&hung),
            &h.roots(),
            "data_freshness",
            &Value::Null,
            Duration::from_millis(400),
        );
        assert!(matches!(r, Err(NoopQueryError::Timeout(_))));
        assert!(t.elapsed() < Duration::from_secs(5));
        // A child that closes stdout but lingers is also bounded by the timeout.
        let lingers = h.script("exec 1>&-; sleep 30");
        let r = run_query_in(
            &sandbox,
            &with_bin(&lingers),
            &h.roots(),
            "data_freshness",
            &Value::Null,
            Duration::from_millis(400),
        );
        assert!(matches!(r, Err(NoopQueryError::Timeout(_))));
    }

    #[test]
    fn bundled_sidecar_wins_then_projects_fallback() {
        let h = FakeHome::new();
        let exe = h.0.join("App.app/Contents/MacOS");
        std::fs::create_dir_all(&exe).unwrap();
        let home = h.0.clone();
        assert_eq!(
            resolve_binary(Some(&exe), Some(&home)),
            Some(default_binary_under(&home)),
            "no bundled file: projects fallback"
        );
        let b = h.file(
            "App.app/Contents/MacOS/noop-local-access",
            "#!/bin/sh\n",
            0o755,
        );
        assert_eq!(resolve_binary(Some(&exe), Some(&home)), Some(b.clone()));
        assert_eq!(
            resolve_binary(None, Some(&home)),
            Some(default_binary_under(&home))
        );
        assert_eq!(resolve_binary(None, None), None);
        // An explicit Settings value is untouched by resolution.
        let filled = with_resolved_db(NoopSettings {
            binary_path: Some("/usr/local/bin/x".into()),
            ..Default::default()
        });
        assert_eq!(filled.binary_path.as_deref(), Some("/usr/local/bin/x"));
    }

    #[test]
    fn bundle_folder_is_an_allowlisted_binary_root_but_only_for_that_folder() {
        let h = FakeHome::new();
        let exe = h.0.join("App.app/Contents/MacOS");
        let b = h.file(
            "App.app/Contents/MacOS/noop-local-access",
            "#!/bin/sh\n",
            0o755,
        );
        let other = h.file("elsewhere/noop-local-access", "#!/bin/sh\n", 0o755);
        let mut roots = h.roots();
        let raw = b.display().to_string();
        assert!(
            validate_path(&raw, PathKind::Binary, &roots).is_err(),
            "not allowed without a bundle root"
        );
        roots.bundle_dir = Some(exe.canonicalize().unwrap());
        assert!(validate_path(&raw, PathKind::Binary, &roots).is_ok());
        assert!(validate_path(&other.display().to_string(), PathKind::Binary, &roots).is_err());
        // Another file in the same folder is not the sidecar.
        let sibling = h.file("App.app/Contents/MacOS/other-tool", "#!/bin/sh\n", 0o755);
        assert!(validate_path(&sibling.display().to_string(), PathKind::Binary, &roots).is_err());
    }

    #[test]
    fn binary_status_reports_source_digest_and_pin_state_only() {
        let h = FakeHome::new();
        let exe = h.0.join("App.app/Contents/MacOS");
        let home = h.0.clone();
        let none = binary_status_for(&NoopSettings::default(), Some(&exe), Some(&home), &[]);
        assert_eq!(
            (none.source.as_str(), none.found, none.pin_state.as_str()),
            ("none", false, "unpinned")
        );
        let p = h.script("echo hi");
        // Put the script where the ~/projects default expects it.
        let dst = default_binary_under(&home);
        std::fs::create_dir_all(dst.parent().unwrap()).unwrap();
        std::fs::copy(&p, &dst).unwrap();
        let d = sha_of(&dst);
        let st = binary_status_for(&NoopSettings::default(), Some(&exe), Some(&home), &[]);
        assert_eq!(
            (
                st.source.as_str(),
                st.sha256.as_deref(),
                st.pin_state.as_str()
            ),
            ("projects", Some(d.as_str()), "unpinned")
        );
        let m = binary_status_for(
            &NoopSettings::default(),
            Some(&exe),
            Some(&home),
            std::slice::from_ref(&d),
        );
        assert_eq!(m.pin_state, "match");
        let x = binary_status_for(
            &NoopSettings::default(),
            Some(&exe),
            Some(&home),
            &["0".repeat(64)],
        );
        assert_eq!((x.pin_state.as_str(), x.pins_listed), ("mismatch", 1));
        let b = h.file(
            "App.app/Contents/MacOS/noop-local-access",
            "#!/bin/sh\n:\n",
            0o755,
        );
        let bs = binary_status_for(&NoopSettings::default(), Some(&exe), Some(&home), &[]);
        assert_eq!(
            (bs.source.as_str(), bs.sha256),
            ("bundled", Some(sha_of(&b)))
        );
    }

    #[test]
    fn whoop_source_defaults_to_noop_and_blocks_ble() {
        let s: NoopSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(s.whoop_source, WhoopSource::Noop);
        assert!(!s.whoop_ble_allowed());
        let b: NoopSettings = serde_json::from_str(r#"{"whoop_source":"ble"}"#).unwrap();
        assert!(b.whoop_ble_allowed());
    }

    fn helper_answer(days: &[(&str, f64)]) -> Value {
        json!({
            "key": "hrv",
            "range": {"from": "2026-11-01", "to": "2026-12-04"},
            "resolution": {"candidates": [], "usedSources": ["my-whoop"]},
            "returned": days.len(),
            "points": days.iter().map(|(d, v)| json!({"day": d, "key": "hrv", "value": v, "source": "my-whoop", "sourceKey": "hrv"})).collect::<Vec<_>>(),
        })
    }
    fn today() -> chrono::NaiveDate {
        chrono::NaiveDate::from_ymd_opt(2026, 12, 4).unwrap()
    }

    #[test]
    fn metric_series_gets_noops_own_nights_after_the_export() {
        let seen = std::cell::RefCell::new(None);
        let reader = |key: &str, from: &str, to: &str| {
            *seen.borrow_mut() = Some((key.to_string(), from.to_string(), to.to_string()));
            Ok(Some(vec![
                ("2026-05-26".to_string(), 99.0),
                ("2026-12-03".to_string(), 29.0),
                ("2026-12-04".to_string(), 25.4),
            ]))
        };
        let out = fill_metric_series(
            &json!({"key": "hrv", "days": 365}),
            helper_answer(&[("2026-05-25", 60.0), ("2026-05-26", 63.0)]),
            today(),
            &reader,
        );
        assert_eq!(
            seen.borrow().clone().unwrap(),
            ("hrv".into(), "2025-12-05".into(), "2026-12-04".into())
        );
        let pts = out["points"].as_array().unwrap();
        let days: Vec<_> = pts.iter().map(|p| p["day"].as_str().unwrap()).collect();
        assert_eq!(
            days,
            ["2026-05-25", "2026-05-26", "2026-12-03", "2026-12-04"]
        );
        // The helper's own value wins on a day both have.
        assert_eq!(pts[1]["value"], json!(63.0));
        assert_eq!(pts[3]["value"], json!(25.4));
        assert_eq!(out["returned"], json!(4));
        assert_eq!(
            out["resolution"]["usedSources"],
            json!(["my-whoop", "dailyMetric"])
        );
    }

    #[test]
    fn metric_series_fill_keeps_limit_window_and_explicit_source() {
        let reader = |_: &str, _: &str, _: &str| {
            Ok(Some(vec![
                ("2026-12-03".to_string(), 29.0),
                ("2026-12-04".to_string(), 25.4),
            ]))
        };
        let limited = fill_metric_series(
            &json!({"key": "hrv", "days": 30, "limit": 2}),
            helper_answer(&[("2026-11-20", 40.0)]),
            today(),
            &reader,
        );
        assert_eq!(limited["points"].as_array().unwrap().len(), 2);
        assert_eq!(limited["points"][0]["day"], json!("2026-12-03"));
        let explicit = fill_metric_series(
            &json!({"key": "hrv", "days": 30, "source": "other"}),
            helper_answer(&[("2026-11-20", 40.0)]),
            today(),
            &reader,
        );
        assert_eq!(explicit["points"].as_array().unwrap().len(), 1);
        let ranged = std::cell::RefCell::new(String::new());
        let r2 = |_: &str, from: &str, to: &str| {
            *ranged.borrow_mut() = format!("{from}..{to}");
            Ok(Some(Vec::new()))
        };
        fill_metric_series(
            &json!({"key": "hrv", "from_day": "2026-10-01", "to_day": "2026-10-31"}),
            helper_answer(&[]),
            today(),
            &r2,
        );
        assert_eq!(ranged.borrow().as_str(), "2026-10-01..2026-10-31");
    }

    #[test]
    fn metric_series_fill_failures_leave_the_answer_alone() {
        let before = helper_answer(&[("2026-05-26", 63.0)]);
        let failing = |_: &str, _: &str, _: &str| Err("store locked".to_string());
        let unmapped = |_: &str, _: &str, _: &str| Ok(None);
        for r in [&failing as DailyReader, &unmapped] {
            assert_eq!(
                fill_metric_series(
                    &json!({"key": "hrv", "days": 30}),
                    before.clone(),
                    today(),
                    r
                ),
                before
            );
        }
    }
}
