# Vendored NOOP sources

These files are copied **verbatim** from NOOP (`~/projects/noop-lucid-current`, branch `lucid/v12`,
commit `2714059e`) so Amara's scoring helper runs NOOP's own engine and produces the same numbers:

| File | NOOP path |
|---|---|
| IntelligenceEngine.swift | Strand/Data/IntelligenceEngine.swift |
| DayCycleIntelligenceIntegration.swift | Strand/Data/DayCycleIntelligenceIntegration.swift |
| Profile.swift | Strand/Data/Profile.swift |
| Units.swift | Strand/Data/Units.swift |
| WorkoutSource.swift | Strand/Data/WorkoutSource.swift |
| WorkoutCatalog.swift | Strand/Data/WorkoutCatalog.swift |
| RescoreBackgroundPolicy.swift | Strand/Data/RescoreBackgroundPolicy.swift |
| RescoreBackgroundScheduler.swift | Strand/System/RescoreBackgroundScheduler.swift |
| TestCentre.swift | Strand/System/TestCentre.swift |
| PuffinExperiment.swift | Strand/BLE/PuffinExperiment.swift |

The NOOP packages `WhoopProtocol`, `WhoopStore` and `StrandAnalytics` are used in place (read-only
SwiftPM path dependencies; set `NOOP_SRC` to point elsewhere). `../RepositoryShim.swift` and
`../AppShims.swift` replace the app-only `Repository` with the few store reads the engine makes.

To refresh after a NOOP update: copy the same files again, rebuild, and re-run the validation in
`../../../README.md`. Do not edit these files by hand; put any Amara change in the shims.

License: NOOP is licensed under the PolyForm Noncommercial License 1.0.0, Copyright 2026 NoopApp.
The full text, NOTICE and attribution ship in the app at `Resources/third-party/noop/`
(source: `src-tauri/resources/third-party/noop/`). Amara is Taisun's personal, noncommercial use.
