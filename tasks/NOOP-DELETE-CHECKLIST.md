# Deleting NOOP safely (later, only with Taisun's OK)

Do these in order. Stop at any step that fails.

1. Scoring engine is in Amara: **built** (B1 done 2026-12-02, `noop-score` helper; bit-exact against NOOP's 21-day window on a DB copy). Still to do: run it for at least 2 weeks of Amara-only data and confirm it matches NOOP within tolerance (decision 0017: 2-week parity).
2. Amara owns the strap: `STRAP_SYNC_ENABLED` flipped with Taisun's words in docs/decisions/, "Let Amara own the strap" approved, NOOP quit, and Fitness › Strap shows "Connected · live" with a recent "Last sync".
3. Final import: Settings › Devices › "Import again" with NOOP quit. The report must say "every count matches NOOP" (`<data>/health/last-import.json`, every table `missing: 0`).
4. Keep a cold backup of NOOP's data before anything is deleted: copy `~/Library/Application Support/OpenWhoop/` (whoop.sqlite + -wal + -shm + strap-log + RawImuSessions), `~/Library/Application Support/com.noopapp.noop*/`, and `~/Library/Preferences/com.noopapp.noop*.plist` to an external drive or Amara's Backup. Verify the copy opens (`sqlite3 <copy> "PRAGMA integrity_check"` → ok).
5. Check Amara reads its own store: Settings › Devices "Health store" says "Amara's own".
6. Quit NOOP, then rename (don't delete) `/Applications/NOOP Lucid Preview.app` for 30 days. Use Amara only; confirm Home, Fitness tabs, Mind–Body and Neuro takes still show data.
7. NOOP's Keychain items (`com.noop.oura`, `com.noop.oura.installkey`, `com.noop.aicoach`): leave them until Taisun decides; delete only with his OK, in Keychain Access.
8. After 30 quiet days and Taisun's explicit OK: delete the renamed app, `~/projects/noop-builds`, and (separately, his call) the NOOP data folders from step 4. Never delete Muse recordings or anything under memory/.
9. Remove NOOP's bundled query tool from Amara only after `noop_query` has an Amara-native replacement (it currently runs NOOP's `noop-local-access` against Amara's store).
