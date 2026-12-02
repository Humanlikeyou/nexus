// Headless stand-in for NOOP's app-target `Repository` (Strand/Data/Repository.swift), carrying ONLY the
// members `IntelligenceEngine` calls. Each body mirrors NOOP's single-device path (active id == canonical
// "my-whoop"), so the engine reads exactly the rows NOOP's own app would. Display-only projections
// (workout HR reconcile, @Published caches) are omitted because they never feed scoring.
// Derived from NOOP (PolyForm Noncommercial 1.0.0, Copyright 2026 NoopApp).
import Foundation
import WhoopStore
import StrandAnalytics

@MainActor
final class Repository {
    let deviceId: String
    let storePath: String
    private var store: WhoopStore?

    init(deviceId: String, storePath: String) {
        self.deviceId = deviceId
        self.storePath = storePath
    }

    private var computedDeviceId: String { deviceId + "-noop" }

    func storeHandle() async -> WhoopStore? {
        if let store { return store }
        guard let s = try? await WhoopStore(path: storePath) else { return nil }
        store = s
        return s
    }

    /// NOOP `dailyMetrics(fromDay:toDay:)` → `unionDailyMetrics` over `importedReadIds` (one id here).
    func dailyMetrics(fromDay: String, toDay: String) async -> [DailyMetric] {
        guard let store = await storeHandle() else { return [] }
        return ((try? await store.dailyMetrics(deviceId: deviceId, from: fromDay, to: toDay)) ?? [])
            .sorted { $0.day < $1.day }
    }

    /// NOOP returns the computed source's user-edited nights, re-staged from raw when raw is denser.
    /// The re-stage needs the app's sleep-edit stack, so the helper returns the stored edited rows as-is
    /// (their stored stages are what NOOP itself last wrote).
    func selfHealEditedStages(from windowStart: Int, to windowEnd: Int) async -> [CachedSleepSession] {
        guard let store = await storeHandle() else { return [] }
        return ((try? await store.sleepSessions(deviceId: computedDeviceId, from: windowStart,
                                                to: windowEnd, limit: 100_000)) ?? [])
            .filter { $0.userEdited }
    }

    /// NOOP `workoutRows(days:)`: every workout namespace, natural-key dedup, dismissed filter,
    /// cross-source dedup, newest first.
    func workoutRows(days: Int = 4000) async -> [WorkoutRow] {
        guard let store = await storeHandle() else { return [] }
        let now = Int(Date().timeIntervalSince1970)
        let lo = now - days * 86_400, hi = now + 86_400
        let ids = [deviceId, computedDeviceId, WorkoutSource.appleHealthSource, "lifting", "activity-file"]
        var rows: [WorkoutRow] = []
        for id in ids { rows += (try? await store.workouts(deviceId: id, from: lo, to: hi, limit: 5000)) ?? [] }
        var seen = Set<String>()
        rows = rows.filter { seen.insert("\($0.startTs)-\($0.endTs)-\($0.sport)-\($0.source)").inserted }
        let spans = WorkoutSource.parseDismissedSpans(
            UserDefaults.standard.stringArray(forKey: WorkoutSource.dismissedDefaultsKey) ?? [])
        let filtered = rows.filter { !WorkoutSource.isDismissed($0, spans: spans) }
        return WorkoutSource.dedupCrossSource(filtered).sorted { $0.startTs > $1.startTs }
    }

    func refresh(days nDays: Int = 4000) async {}

    static let dismissedSleepDefaultsKey = "sleep.dismissedSessions"
    func dismissedSleepWindows() -> [(start: Int, end: Int)] {
        DismissedSleepSpans.windows(
            from: UserDefaults.standard.stringArray(forKey: Self.dismissedSleepDefaultsKey) ?? [])
    }
}
