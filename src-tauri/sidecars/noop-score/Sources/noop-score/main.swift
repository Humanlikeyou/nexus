// noop-score: Amara's hidden scoring helper. Runs NOOP's own IntelligenceEngine (vendored verbatim
// under Vendored/) headless against a WhoopStore SQLite file, so the computed `my-whoop-noop` rows
// (recovery, strain, sleep stages, HRV, RHR, steps, …) are exactly what NOOP itself would write.
//
//   noop-score score --store <whoop.sqlite> [--prefs <noop-settings.json>] [--days N] [--device my-whoop]
//   noop-score metrics --store <whoop.sqlite>     sleep debt ledger + sleep consistency (read only)
//   noop-score version
//
// Output: one JSON line on stdout. Diagnostics (counts only, no PII) go to stderr.
// No network, no UI, no strap access. Never point --store at NOOP's live database: Amara passes its
// own store, and validation runs pass a backup copy.
// NOOP is PolyForm Noncommercial 1.0.0, Copyright 2026 NoopApp (https://polyformproject.org/licenses/noncommercial/1.0.0).
import Foundation
import WhoopStore
import StrandAnalytics

let helperVersion = "1.0.0 (NOOP lucid/v12 2714059e)"

func fail(_ msg: String, code: Int32 = 2) -> Never {
    FileHandle.standardError.write(Data((msg + "\n").utf8))
    print("{\"ok\":false,\"error\":\(jsonString(msg))}")
    exit(code)
}
func jsonString(_ s: String) -> String {
    String(data: try! JSONSerialization.data(withJSONObject: [s]), encoding: .utf8)!.dropFirst().dropLast().description
}

var args = Array(CommandLine.arguments.dropFirst())
guard let cmd = args.first else { fail("usage: noop-score score --store <path> [--prefs <json>] [--days N]") }
args.removeFirst()
func opt(_ name: String) -> String? {
    guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
    return args[i + 1]
}

if cmd == "version" { print("{\"ok\":true,\"version\":\(jsonString(helperVersion))}"); exit(0) }
guard cmd == "score" || cmd == "metrics" else { fail("unknown command") }
guard let storePath = opt("--store") else { fail("--store is required") }
guard FileManager.default.fileExists(atPath: storePath) else { fail("store not found") }
let days = Int(opt("--days") ?? "21") ?? 21
let deviceId = opt("--device") ?? "my-whoop"

// The helper is stateless between runs: its own defaults domain is wiped, and NOOP's (non-secret)
// settings are layered in as in-memory registration defaults, so ProfileStore and the engine read
// the same profile/flags NOOP does without anything being persisted.
let ownDomain = Bundle.main.bundleIdentifier ?? ProcessInfo.processInfo.processName
UserDefaults.standard.removePersistentDomain(forName: ownDomain)
let denyWords = ["ai.", "auth", "token", "secret", "password", "apikey", "api_key", "header", "baseurl"]
var registered = 0
if let p = opt("--prefs"), let data = FileManager.default.contents(atPath: p),
   let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
    var reg: [String: Any] = [:]
    for (k, v) in obj where !denyWords.contains(where: { k.lowercased().contains($0) }) {
        if k == "profile.dateOfBirth", let s = v as? String {
            // plist dates arrive as ISO-8601 strings in JSON; ProfileStore reads a Date.
            if let d = ISO8601DateFormatter().date(from: s) { reg[k] = d }
            continue
        }
        reg[k] = v
    }
    UserDefaults.standard.register(defaults: reg)
    registered = reg.count
}

@MainActor
func run() async {
    let started = Date()
    let repo = Repository(deviceId: deviceId, storePath: storePath)
    guard let store = await repo.storeHandle() else { fail("store could not be opened") }
    let profile = ProfileStore()
    let engine = IntelligenceEngine(repo: repo, profile: profile, deviceId: deviceId)
    var lines = 0
    engine.diagnosticSink = { line, _ in
        lines += 1
        if ProcessInfo.processInfo.environment["NOOP_SCORE_VERBOSE"] == "1" {
            FileHandle.standardError.write(Data((line + "\n").utf8))
        }
    }
    await engine.analyzeRecent(maxDays: days, force: true)
    let computedId = deviceId + "-noop"
    let rows = (try? await store.dailyMetrics(deviceId: computedId, from: "0000-01-01", to: "9999-12-31")) ?? []
    let scored = rows.filter { $0.recovery != nil }.count
    let secs = Date().timeIntervalSince(started)
    UserDefaults.standard.removePersistentDomain(forName: ownDomain)
    print("{\"ok\":true,\"version\":\(jsonString(helperVersion)),\"days\":\(days),\"computedRows\":\(rows.count),"
          + "\"recoveryRows\":\(scored),\"prefs\":\(registered),\"diagnostics\":\(lines),"
          + "\"seconds\":\(String(format: "%.1f", secs))}")
}
/// NOOP's Sleep-tab figures from the stored daily rows: the 14-night recency-weighted sleep-debt ledger
/// against NOOP's personalised need (`SleepModel.debtLedger` / `sleepDebtSeries`), and the 28-night sleep
/// consistency the engine folds into Vitality. Imported WHOOP `sleep_debt_min` wins verbatim per day, as
/// in NOOP. Nap credit is 0 here (NOOP adds separate nap blocks; Amara doesn't split naps yet).
@MainActor
func metrics() async {
    let repo = Repository(deviceId: deviceId, storePath: storePath)
    guard let store = await repo.storeHandle() else { fail("store could not be opened") }
    let imported = (try? await store.dailyMetrics(deviceId: deviceId, from: "0000-01-01", to: "9999-12-31")) ?? []
    let computed = (try? await store.dailyMetrics(deviceId: deviceId + "-noop", from: "0000-01-01", to: "9999-12-31")) ?? []
    var byDay: [String: DailyMetric] = [:]
    for d in imported { byDay[d.day] = d }
    for d in computed where d.totalSleepMin != nil || byDay[d.day] == nil { byDay[d.day] = d }
    let days = byDay.values.sorted { $0.day < $1.day }
    let needMin = AnalyticsEngine.Rest.personalizedNeedHours(
        nightlyHours: days.compactMap { $0.totalSleepMin.map { $0 / 60.0 } }, age: nil) * 60.0
    let credited = days.map { (day: $0.day, totalSleepMin: SleepDebt.creditedSleepMin(mainSleepMin: $0.totalSleepMin)) }
    let ledger = SleepDebt.ledger(series: credited, needHours: needMin / 60.0)
    let importedDebt = Dictionary(
        ((try? await store.metricSeries(deviceId: deviceId, key: "sleep_debt_min", from: "0000-01-01", to: "9999-12-31")) ?? [])
            .map { ($0.day, $0.value) }, uniquingKeysWith: { a, _ in a })
    let series = SleepDebt.debtSeries(series: credited, needHours: needMin / 60.0, importedDebtMin: importedDebt).suffix(30)
    let hours = days.compactMap { $0.totalSleepMin.map { $0 / 60.0 } }.suffix(28)
    let consistency = VitalityEngine.sleepConsistency(nightlyHours: Array(hours))
    let obj: [String: Any] = [
        "ok": true,
        "needMin": needMin,
        "debtMin": ledger.magnitudeMin,
        "nights": ledger.nights.map { ["day": $0.day, "sleptMin": $0.sleptMin, "deltaMin": $0.deltaMin] },
        "debtSeries": series.map { ["day": $0.day, "value": $0.value] },
        "consistency": consistency as Any? ?? NSNull(),
        "consistencyNights": hours.count,
    ]
    let data = try! JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])
    print(String(data: data, encoding: .utf8)!)
}

if cmd == "metrics" { await metrics() } else { await run() }
