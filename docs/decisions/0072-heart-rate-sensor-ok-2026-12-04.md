# 0072: Standard Bluetooth heart-rate sensor approved (Taisun, 2026-12-04)

**Taisun's words (Claude Code chat, 2026-12-04, task 26 "Other sensors", NOOP #23):** "Taisun's Body Tracker. you have my ok"

**Exact action approved:** new Bluetooth code in Amara for a standard heart-rate sensor (Bluetooth Heart Rate Service 0x180D), so Taisun's device "Taisun's Body Tracker" can be connected. Local commit on `noop-integration` in `~/projects/nexus-amara-noop`. Nothing pushed or merged.

**What was built (`src-tauri/src/commands/hr_sensor.rs`, command `hr_sensor`; Settings › Health data › Other heart-rate monitors):**
- Find (about 12 s scan for 0x180D), Connect, Disconnect, Forget. Every step is a button; nothing scans or connects in the background, and the link ends when Amara quits.
- Read-only: subscribes to Heart Rate Measurement (0x2A37) and reads Battery Level (0x2A19). No writes to the sensor.
- Separate from the WHOOP link: its own Bluetooth session; it never reads or changes `STRAP_SYNC_ENABLED` or the `whoop-owner` marker. A device advertising the WHOOP service, or named WHOOP, is never listed or connected (checked again after connecting).
- Readings go to Amara's own health store only if it already exists, under device id `hr-sensor` (never `my-whoop`), so WHOOP charts and scores are unchanged.

**Not covered / not done:** FTMS gym machines and Polar's own PMD streams (ECG, raw PPG): Taisun named a heart-rate sensor, not a machine. The Live console still shows the WHOOP only. Nothing was run against the real device: Claude Code did not build or install the app, scan or connect.

**Unknown:** the Mac's Bluetooth list only shows "Taisun WHOOP", so what "Taisun's Body Tracker" is was not confirmed. If it is the WHOOP strap itself (renamed), this card will not list it by design; the WHOOP stays in the WHOOP strap section.

**Undo:** Forget in the card (removes `<data>/health/hr-sensor.json`); kept readings under `hr-sensor` stay unless Taisun asks to delete them.
