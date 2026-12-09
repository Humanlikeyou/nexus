//! Amara's own WHOOP layer (NOOP integration): strap protocol, Bluetooth sync, Amara's health store,
//! the one-time NOOP history import, and read views of the rest of NOOP's data.
//! See tasks/NOOP-PARITY.md.

pub mod refresh;
pub mod automations;
pub mod lucid;
pub mod resonance;
pub mod sedentary;
pub mod calibration;
pub mod charge;
pub mod export;
pub mod extra;
pub mod features;
pub mod pages;
pub mod import;
pub mod notify;
pub mod protocol;
pub mod score;
pub mod store;
pub mod strap;
pub mod sync;
pub mod timeline;

/// Import all NOOP history into Amara's own store (`<data>/health/whoop.sqlite`), then NOOP's non-secret
/// settings and Lucid log. Click-only, behind the native approval dialog. The NOOP store is only read.
#[tauri::command]
#[specta::specta]
pub async fn noop_import_history(app: tauri::AppHandle) -> Result<import::ImportReport, String> {
    let src = super::noop::resolve_noop_source().map_err(|_| "The NOOP health store was not found; nothing was imported.".to_string())?;
    let text = super::approval_gate::approval_text(
        "Import all NOOP history into Amara",
        "Amara makes a read-only copy of NOOP's health store, merges it into its own health folder and checks every table's row count. NOOP's data is not changed. Choose Allow, not Always Allow.",
    )?;
    let key = super::approval_gate::service_key("noop-import-history");
    let _g = super::approval_gate::require_approval(&app, &[key], text).await?;
    let data = crate::app_paths::data_dir();
    let health = data.join("health");
    super::noop_freeze::ensure_private_dir(&health)?;
    let owns = sync::amara_owns(&data);
    let report = tauri::async_runtime::spawn_blocking(move || {
        // Never beside the background refresh (decision 0085).
        let _lock = refresh::IMPORT_LOCK.lock().unwrap_or_else(|p| p.into_inner());
        let r = import::import_core(&src, &health, owns, import::free_bytes(&health), chrono::Utc::now().timestamp());
        if r.is_ok() {
            let home = dirs::home_dir().unwrap_or_default();
            let _ = extra::import_settings_core(&home, &health);
        }
        r
    })
    .await
    .map_err(|_| "The import could not run.".to_string())??;
    super::unified_log::log_line(
        "noop_import",
        super::unified_log::Level::Info,
        &format!("mode={} ok={} tables={}", report.mode, report.ok, report.tables.len()),
    );
    Ok(report)
}

#[tauri::command]
#[specta::specta]
pub async fn noop_import_last() -> Option<import::ImportReport> {
    import::last_report(&crate::app_paths::data_dir().join("health"))
}
