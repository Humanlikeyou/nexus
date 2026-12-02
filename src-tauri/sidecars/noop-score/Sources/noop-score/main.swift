// noop-score: Amara's hidden scoring helper. Runs NOOP's own IntelligenceEngine (vendored verbatim
// under Vendored/) headless against a WhoopStore SQLite file, so the computed `my-whoop-noop` rows
// (recovery, strain, sleep stages, HRV, RHR, steps, …) are exactly what NOOP itself would write.
//
//   noop-score score --store <whoop.sqlite> [--prefs <noop-settings.json>] [--days N] [--device my-whoop] [--detail]
//     --detail adds "charge": each scored day's Charge confidence tier and NOOP's "what shaped it" drivers
//   noop-score metrics --store <whoop.sqlite>     sleep debt ledger + sleep consistency (read only)
//   noop-score stress --store <whoop.sqlite> [--day yyyy-MM-dd] [--personal]   NOOP's daytime stress curve
//   noop-score illness --store <whoop.sqlite>     NOOP's illness watch (IllnessSignalEngine)
//   noop-score import --store <whoop.sqlite> --kind apple-health|lifting|activity|labs --file <path>
//   noop-score version
//
// Output: one JSON line on stdout. Diagnostics (counts only, no PII) go to stderr.
// No network, no UI, no strap access. Never point --store at NOOP's live database: Amara passes its
// own store, and validation runs pass a backup copy.
// NOOP is PolyForm Noncommercial 1.0.0, Copyright 2026 NoopApp (https://polyformproject.org/licenses/noncommercial/1.0.0).
import Foundation
import WhoopStore
import StrandAnalytics

let helperVersion = "1.1.0 (NOOP lucid/v12 2714059e)"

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
guard ["score", "metrics", "stress", "illness", "import"].contains(cmd) else { fail("unknown command") }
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
    // design-1202: the engine's own per-day Charge confidence + driver list (IntelligenceView's By-Day card),
    // straight from `engine.results` of this same pass, so the reasons always belong to the scores just written.
    var detail = ""
    if args.contains("--detail") {
        let items: [[String: Any]] = engine.results.map { c in
            var o: [String: Any] = [
                "day": c.day,
                "confidence": c.confidence.rawValue,
                "source": "\(c.source)",
                "recovery": c.recovery.flatMap { $0.isFinite ? $0 : nil } as Any? ?? NSNull(),
                "drivers": c.drivers.map { d -> [String: Any] in
                    ["label": d.label, "deltaPoints": d.deltaPoints, "valueText": d.valueText,
                     "baselineText": d.baselineText, "verdict": d.verdict]
                },
            ]
            if let t = c.skinTempRel, t.deviationC.isFinite {
                o["skinTempRel"] = ["deviationC": t.deviationC, "tier": t.tier.rawValue]
            } else {
                o["skinTempRel"] = NSNull()
            }
            return o
        }
        if let data = try? JSONSerialization.data(withJSONObject: items, options: [.sortedKeys]),
           let text = String(data: data, encoding: .utf8) {
            detail = ",\"charge\":" + text
        }
    }
    print("{\"ok\":true,\"version\":\(jsonString(helperVersion)),\"days\":\(days),\"computedRows\":\(rows.count),"
          + "\"recoveryRows\":\(scored),\"prefs\":\(registered),\"diagnostics\":\(lines),"
          + "\"seconds\":\(String(format: "%.1f", secs))" + detail + "}")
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
    // Naps (NOOP SleepModel.napSleepMinutesByDay): group sessions by local wake day, pick the main night
    // with NOOP's own selector and the learned habitual midsleep; every other block's asleep minutes is a nap.
    let nowTs = Int(Date().timeIntervalSince1970)
    let tz = TimeZone.current.secondsFromGMT()
    let midnight = Int(Calendar.current.startOfDay(for: Date()).timeIntervalSince1970)
    let (habitual, _) = await IntelligenceEngine.computeHabitualSleep(
        store: store, importedId: deviceId, computedId: deviceId + "-noop",
        windowStart: midnight - 60 * 86_400, windowEnd: nowTs, finishedBefore: midnight, offsetSec: tz)
    let impS = (try? await store.sleepSessions(deviceId: deviceId, from: 0, to: nowTs + 86_400, limit: 100_000)) ?? []
    let compS = (try? await store.sleepSessions(deviceId: deviceId + "-noop", from: 0, to: nowTs + 86_400, limit: 100_000)) ?? []
    let sessions = SleepSessionDedup.dedupe(compS + impS).kept
    let groups = Dictionary(grouping: sessions) { Repository.dayKey(Date(timeIntervalSince1970: TimeInterval($0.endTs))) }
    var napByDay: [String: Double] = [:]
    var napCount: [String: Int] = [:]
    var mainSpan: [String: (Int, Int)] = [:]
    for (day, blocksRaw) in groups {
        let blocks = blocksRaw.sorted { $0.effectiveStartTs < $1.effectiveStartTs }
        guard let idx = SleepStageTotals.mainNightGroupIndices(
            blocks.map { SleepStageTotals.NightBlock(start: $0.effectiveStartTs, end: $0.endTs) },
            offsetSec: tz, habitualMidsleepSec: habitual) else { continue }
        let main = Set(idx.map { blocks[$0].startTs })
        let mains = idx.map { blocks[$0] }
        if let a = mains.map(\.effectiveStartTs).min(), let b = mains.map(\.endTs).max() { mainSpan[day] = (a, b) }
        let naps = blocks.filter { !main.contains($0.startTs) }
        napCount[day] = naps.count
        napByDay[day] = naps.reduce(0) { $0 + asleepMinutes($1.stagesJSON, start: $1.effectiveStartTs) }
    }
    let credited = days.map { (day: $0.day, totalSleepMin: SleepDebt.creditedSleepMin(mainSleepMin: $0.totalSleepMin, napSleepMin: napByDay[$0.day] ?? 0)) }
    let ledger = SleepDebt.ledger(series: credited, needHours: needMin / 60.0)
    let importedDebt = Dictionary(
        ((try? await store.metricSeries(deviceId: deviceId, key: "sleep_debt_min", from: "0000-01-01", to: "9999-12-31")) ?? [])
            .map { ($0.day, $0.value) }, uniquingKeysWith: { a, _ in a })
    let series = SleepDebt.debtSeries(series: credited, needHours: needMin / 60.0, importedDebtMin: importedDebt).suffix(30)
    let hours = days.compactMap { $0.totalSleepMin.map { $0 / 60.0 } }.suffix(28)
    let consistency = VitalityEngine.sleepConsistency(nightlyHours: Array(hours))
    let recent = days.suffix(14)
    let hoursVsNeeded: [[String: Any]] = recent.compactMap { d in
        guard let t = d.totalSleepMin, t > 0, needMin > 0 else { return nil }
        let nap = napByDay[d.day] ?? 0
        return ["day": d.day, "sleptMin": t, "napMin": nap, "pct": (t + nap) / needMin * 100]
    }
    let naps: [[String: Any]] = napByDay.keys.sorted().suffix(30).compactMap { day in
        guard let n = napCount[day], n > 0 else { return nil }
        return ["day": day, "count": n, "asleepMin": napByDay[day] ?? 0]
    }
    // Body clock: typical bedtime / wake / midsleep (local seconds after midnight) over the last 14 main nights.
    let spans = mainSpan.keys.sorted().suffix(14).compactMap { mainSpan[$0] }
    func circMean(_ secs: [Int]) -> Int? {
        guard !secs.isEmpty else { return nil }
        let a = secs.map { Double(($0 + tz) % 86_400 + 86_400).truncatingRemainder(dividingBy: 86_400) / 86_400 * 2 * .pi }
        let x = a.map(cos).reduce(0, +), y = a.map(sin).reduce(0, +)
        var m = atan2(y, x); if m < 0 { m += 2 * .pi }
        return Int(m / (2 * .pi) * 86_400)
    }
    let bodyClock: [String: Any] = [
        "nights": spans.count,
        "bedtimeSec": circMean(spans.map(\.0)) as Any? ?? NSNull(),
        "wakeSec": circMean(spans.map(\.1)) as Any? ?? NSNull(),
        "midsleepSec": circMean(spans.map { ($0.0 + $0.1) / 2 }) as Any? ?? NSNull(),
        "habitualMidsleepSec": habitual as Any? ?? NSNull(),
    ]
    let obj: [String: Any] = [
        "ok": true,
        "hoursVsNeeded": hoursVsNeeded,
        "naps": naps,
        "bodyClock": bodyClock,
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

/// NOOP SleepView.decodedAsleepMinutes: imported minute dicts or computed segment arrays.
func asleepMinutes(_ json: String?, start: Int) -> Double {
    guard let json, let data = json.data(using: .utf8), let obj = try? JSONSerialization.jsonObject(with: data) else { return 0 }
    if let d = obj as? [String: Any] {
        return ["light", "deep", "rem"].reduce(0) { $0 + ((d[$1] as? NSNumber)?.doubleValue ?? 0) }
    }
    guard let arr = obj as? [[String: Any]] else { return 0 }
    return arr.reduce(0) { acc, seg in
        guard let a = (seg["start"] as? NSNumber)?.intValue, let b = (seg["end"] as? NSNumber)?.intValue,
              let st = seg["stage"] as? String, ["light", "deep", "rem"].contains(st) else { return acc }
        let s0 = max(a, start)
        return b > s0 ? acc + Double(b - s0) / 60 : acc
    }
}

func emit(_ obj: [String: Any]) {
    let data = try! JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])
    print(String(data: data, encoding: .utf8)!)
}

/// NOOP's daytime stress for one local day (StressDayCurve.today, vendored), hour by hour.
@MainActor
func stress() async {
    let repo = Repository(deviceId: deviceId, storePath: storePath)
    guard await repo.storeHandle() != nil else { fail("store could not be opened") }
    var now = Date()
    if let d = opt("--day") {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = .current; f.dateFormat = "yyyy-MM-dd"
        guard let start = f.date(from: d) else { fail("bad --day") }
        let end = Calendar.current.date(byAdding: .day, value: 1, to: start)!.addingTimeInterval(-1)
        now = min(end, now)
    }
    let personal = args.contains("--personal")
        || UserDefaults.standard.bool(forKey: "noopStressPersonalBaseline")
    guard let (r, _) = await StressDayCurve.today(repo: repo, now: now, personalBaseline: personal) else {
        emit(["ok": true, "day": Repository.dayKey(now), "hours": [], "timeline": []]); return
    }
    func pt(_ h: DaytimeStress.HourPoint) -> [String: Any] {
        ["hour": h.hour, "startTs": h.startTs, "level": h.level as Any? ?? NSNull(),
         "meanHr": h.meanHR as Any? ?? NSNull(), "rmssd": h.rmssd as Any? ?? NSNull()]
    }
    emit(["ok": true, "day": Repository.dayKey(now), "personal": personal,
          "hours": r.hours.map(pt), "timeline": r.timeline.map(pt),
          "dayMean": r.dayMean as Any? ?? NSNull(), "peak": r.peak.map(pt) as Any? ?? NSNull(),
          "sustainedHigh": r.sustainedHigh, "sustainedRun": r.sustainedRun,
          "highStressMinutes": r.highStressMinutes, "activityMaskedHours": r.activityMaskedHours,
          "hrOnlyFallback": r.hrOnlyFallback])
}

/// NOOP's illness watch: AppModel.evaluateIllness + applyIllnessSignal (copied logic), IllnessSignalEngine
/// and IllnessDistance from StrandAnalytics. Days = imported ∪ computed, computed wins (NOOP repo.days).
@MainActor
func illness() async {
    let repo = Repository(deviceId: deviceId, storePath: storePath)
    guard let store = await repo.storeHandle() else { fail("store could not be opened") }
    let imported = (try? await store.dailyMetrics(deviceId: deviceId, from: "0000-01-01", to: "9999-12-31")) ?? []
    let computed = (try? await store.dailyMetrics(deviceId: deviceId + "-noop", from: "0000-01-01", to: "9999-12-31")) ?? []
    var byDay: [String: DailyMetric] = [:]
    for d in imported { byDay[d.day] = d }
    for d in computed { byDay[d.day] = byDay[d.day].map { Repository.coalesce(d, $0) } ?? d }
    let days = byDay.values.sorted { $0.day < $1.day }
    guard days.count >= 14, let latest = days.last else {
        emit(["ok": true, "level": "learningBaseline", "days": days.count]); return
    }
    let recentDays = Set(days.suffix(2).map(\.day))
    var alcohol = false, hard = false, unwell = false
    for e in await repo.journalEntries(days: 7) where e.answeredYes && recentDays.contains(e.day) {
        let q = e.question.lowercased()
        if q.contains("alcohol") || q.contains("drink") { alcohol = true }
        if q.contains("workout") || q.contains("train") || q.contains("exercise") { hard = true }
        if q.contains("sick") || q.contains("ill") || q.contains("unwell") { unwell = true }
    }
    let recent = Array(days.suffix(2))
    let base = Array(days.suffix(31).dropLast(3))
    func mean(_ v: [Double]) -> Double? { v.isEmpty ? nil : v.reduce(0, +) / Double(v.count) }
    func rm(_ kp: (DailyMetric) -> Double?) -> Double? { mean(recent.compactMap(kp)) }
    func signal(_ kp: (DailyMetric) -> Double?, cfgKey: String, up: Bool) -> (IllnessSignalEngine.SignalReading, Bool)? {
        guard let cfg = Baselines.metricCfg[cfgKey], let rmv = rm(kp), let lv = kp(latest) else { return nil }
        let state = Baselines.foldHistory(base.map(kp), cfg: cfg)
        guard state.usable else { return (IllnessSignalEngine.SignalReading(zIllnessward: 0, present: false), false) }
        let dev = Baselines.deviation(rmv, state: state), ld = Baselines.deviation(lv, state: state)
        return (IllnessSignalEngine.SignalReading(zIllnessward: up ? min(dev.z, ld.z) : min(-dev.z, -ld.z)), state.trusted)
    }
    let rhr = signal({ $0.restingHr.map(Double.init) }, cfgKey: "resting_hr", up: true)
    let hrv = signal({ $0.avgHrv }, cfgKey: "hrv", up: false)
    let resp = signal({ $0.respRateBpm }, cfgKey: "resp", up: true)
    var skin: (IllnessSignalEngine.SignalReading, Bool)? = nil
    if let rs = rm({ $0.skinTempDevC }), let ls = latest.skinTempDevC {
        skin = (IllnessSignalEngine.SignalReading(zIllnessward: min(rs, ls) / 0.3), true)
    }
    let inputs = IllnessSignalEngine.Inputs(restingHR: rhr?.0, skinTemp: skin?.0, hrv: hrv?.0, respiration: resp?.0)
    func zp(_ r: (IllnessSignalEngine.SignalReading, Bool)?) -> Double? { r.flatMap { $0.0.present ? $0.0.zIllnessward : nil } }
    let dist = IllnessDistance.evaluate(features: IllnessDistance.FeatureVector(
        restingHR: zp(rhr), rmssd: zp(hrv), skinTemp: zp(skin), respiration: zp(resp)), correlation: nil)
    let ctx = IllnessSignalEngine.Context(alcohol: alcohol, hardOrLateWorkout: hard, alreadyUnwell: unwell,
                                          baselineTrusted: (rhr?.1 ?? false) || (hrv?.1 ?? false))
    var labels: [String: String] = [:]
    if let r = latest.restingHr.map(Double.init), let b = mean(base.compactMap { $0.restingHr.map(Double.init) }), r > b {
        labels["restingHR"] = "RHR +\(Int((r - b).rounded()))"
    }
    if let r = latest.avgHrv, let b = mean(base.compactMap { $0.avgHrv }), b > 0, r < b {
        labels["hrv"] = "HRV −\(Int(((1 - r / b) * 100).rounded()))%"
    }
    if let r = latest.skinTempDevC, r > 0 { labels["skinTemp"] = String(format: "Skin temp +%.1f °C", r) }
    if let r = latest.respRateBpm, let b = mean(base.compactMap { $0.respRateBpm }), r > b {
        labels["respiration"] = String(format: "Resp +%.1f", r - b)
    }
    let res = IllnessSignalEngine.evaluate(inputs, context: ctx, firedLabels: labels)
    emit(["ok": true, "day": latest.day, "days": days.count, "level": res.level.rawValue,
          "message": res.message?.rawValue as Any? ?? NSNull(), "score": res.score, "copy": res.copy,
          "firedSignals": res.firedSignals, "suppressedBy": res.suppressedBy, "signalCount": res.signalCount,
          "distance": dist.distance, "distanceFires": dist.fires])
}

switch cmd {
case "metrics": await metrics()
case "stress": await stress()
case "illness": await illness()
case "import":
    await MainActor.run {}
    let repo = await Repository(deviceId: deviceId, storePath: storePath)
    guard let store = await repo.storeHandle(), let kind = opt("--kind"), let file = opt("--file") else { fail("--kind and --file are required") }
    emit(await importFile(kind: kind, path: file, store: store, deviceId: deviceId))
default: await run()
}
