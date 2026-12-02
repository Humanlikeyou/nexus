// File imports, offline, with NOOP's own parsers (StrandImport) and NOOP's own store mapping. The bodies
// mirror NOOP's DataSourcesView.importLifting / importActivityFile, LabBookView's markers CSV import and
// AppleHealthImport.importExport (vendored). Derived from NOOP (PolyForm Noncommercial 1.0.0, NoopApp).
import Foundation
import WhoopStore
import WhoopProtocol
import StrandAnalytics
import StrandImport

@MainActor
func importFile(kind: String, path: String, store: WhoopStore, deviceId: String) async -> [String: Any] {
    let url = URL(fileURLWithPath: path)
    func bad(_ m: String) -> [String: Any] { ["ok": false, "error": m] }
    switch kind {
    case "apple-health":
        do {
            let s = try await AppleHealthImport.importExport(url: url, into: store, deviceId: "apple-health")
            return ["ok": true, "kind": kind, "records": s.recordCount,
                    "message": "Imported \(s.recordCount) Apple Health records."]
        } catch { return bad("That Apple Health export couldn't be read. Use export.zip or export.xml from the Health app.") }
    case "lifting":
        guard let data = try? Data(contentsOf: url) else { return bad("The file couldn't be read.") }
        let result = LiftingImporter.parse(data: data)
        guard result.sessionCount > 0 else { return bad("No workouts found. Point at a Hevy CSV export or a Liftosaur JSON export.") }
        let rows = result.sessions.map { s in
            WorkoutRow(startTs: Int(s.start.timeIntervalSince1970), endTs: Int(s.end.timeIntervalSince1970),
                       sport: LiftingImporter.sport, source: LiftingImporter.sourceId, durationS: s.durationS,
                       energyKcal: nil, avgHr: nil, maxHr: nil, strain: nil, distanceM: nil, zonesJSON: nil,
                       notes: s.volumeLoadNote(), steps: nil)
        }
        do { try await store.upsertWorkouts(rows, deviceId: LiftingImporter.sourceId) } catch { return bad("Couldn't save the workouts.") }
        let vol = result.sessions.reduce(0.0) { $0 + $1.volumeLoadKg }
        return ["ok": true, "kind": kind, "records": result.sessionCount, "skipped": result.skipped,
                "message": "Imported \(result.sessionCount) workouts" + (vol > 0 ? " · \(LiftingImporter.groupedKg(vol)) kg total volume" : "")]
    case "activity":
        guard let data = try? Data(contentsOf: url, options: [.mappedIfSafe]) else { return bad("The file couldn't be read.") }
        guard data.count <= ActivityFileImporter.maxBytes else { return bad("That file is too large to import.") }
        let result = ActivityFileImporter.parse(data: data, filename: url.lastPathComponent)
        guard let a = result.activity, let secs = a.durationS, secs > 0 else { return bad("No usable activity found. Point at a .gpx, .tcx or .fit workout file.") }
        let row = WorkoutRow(startTs: Int(a.start.timeIntervalSince1970), endTs: Int(a.end.timeIntervalSince1970),
                             sport: ActivityFileImporter.workoutSport(from: a.sport), source: ActivityFileImporter.sourceId,
                             durationS: a.durationS, energyKcal: a.energyKcal, avgHr: a.avgHr, maxHr: a.maxHr,
                             strain: nil, distanceM: a.distanceM, zonesJSON: nil, notes: a.importNote(), steps: a.steps)
        do { try await store.upsertWorkouts([row], deviceId: ActivityFileImporter.sourceId) } catch { return bad("Couldn't save the workout.") }
        if !a.hrSamples.isEmpty {
            _ = try? await store.insert(Streams(hr: a.hrSamples.map { HRSample(ts: $0.ts, bpm: $0.bpm) }), deviceId: ActivityFileImporter.sourceId)
        }
        if (a.steps ?? 0) > 0 {
            let d0 = Calendar.current.startOfDay(for: a.start)
            let d1 = Calendar.current.date(byAdding: .day, value: 1, to: d0) ?? d0.addingTimeInterval(86_400)
            let total = (try? await store.sumWorkoutSteps(deviceId: ActivityFileImporter.sourceId,
                                                         from: Int(d0.timeIntervalSince1970), to: Int(d1.timeIntervalSince1970))) ?? 0
            if total > 0 {
                let m = DailyMetric(day: Repository.dayKey(a.start), totalSleepMin: nil, efficiency: nil, deepMin: nil,
                                    remMin: nil, lightMin: nil, disturbances: nil, restingHr: nil, avgHrv: nil,
                                    recovery: nil, strain: nil, exerciseCount: nil, steps: total)
                try? await store.upsertDailyMetrics([m], deviceId: ActivityFileImporter.sourceId)
            }
        }
        return ["ok": true, "kind": kind, "records": 1, "message": "Imported 1 workout (\(row.sport))."]
    case "labs":
        guard let data = try? Data(contentsOf: url) else { return bad("The file couldn't be read.") }
        let isWhoop = WhoopBiomarkerExportParser.matches(data: data)
        let result = isWhoop ? WhoopBiomarkerExportParser.parse(data: data) : LabMarkerCsvImport.parse(data: data)
        let sourceId = isWhoop ? WhoopBiomarkerExportParser.sourceId : LabMarkerCsvImport.sourceId
        guard !result.fileTooLarge else { return bad("That file is too large for a markers CSV import.") }
        guard result.importedReadings > 0 else { return bad("No usable rows found. Check the file has date, marker and value columns.") }
        var utc = Calendar(identifier: .gregorian); utc.timeZone = TimeZone(identifier: "UTC")!
        let f = DateFormatter(); f.calendar = utc; f.timeZone = utc.timeZone; f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"
        let rows = result.rows.map { r -> LabMarkerRow in
            let epoch = f.date(from: r.day).map { Int($0.timeIntervalSince1970) + 12 * 3600 } ?? 0
            return LabMarkerRow(id: "\(r.markerKey)-\(epoch)-\(UUID().uuidString.prefix(8))", deviceId: deviceId,
                                markerKey: r.markerKey, category: r.category.rawValue, day: r.day, takenAt: epoch,
                                value: r.value, valueText: nil, unit: r.unit, source: sourceId, note: r.note, referenceText: nil)
        }
        do { _ = try await store.upsertLabMarkers(rows) } catch { return bad("Couldn't save the readings.") }
        return ["ok": true, "kind": kind, "records": result.importedReadings, "skipped": result.skippedRows,
                "message": "Imported \(result.importedReadings) readings (\(result.distinctMarkers) markers)"]
    default:
        return bad("unknown import kind")
    }
}
