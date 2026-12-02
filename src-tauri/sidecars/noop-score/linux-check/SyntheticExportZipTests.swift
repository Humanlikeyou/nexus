// Box-only check (Linux, swift 6.0.3): NOOP's own StrandImport reads a synthetic Apple Health export.zip
// the way Amara's helper does (`ImportCoordinator.importAppleHealth(retainRawSamples: false)` then
// `AppleHealthAggregator.aggregate`). Copied into NOOP's StrandImport test target by run.sh; never committed to NOOP.
import XCTest
import ZIPFoundation
@testable import StrandImport

final class SyntheticExportZipTests: XCTestCase {
    func testSyntheticExportZip() throws {
        let xml = try Data(contentsOf: URL(fileURLWithPath: ProcessInfo.processInfo.environment["SYNTH_XML"]!))
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let zipURL = dir.appendingPathComponent("export.zip")
        let archive = try Archive(url: zipURL, accessMode: .create)
        try archive.addEntry(with: "apple_health_export/export.xml", type: .file, uncompressedSize: Int64(xml.count),
                             compressionMethod: .deflate) { pos, size in xml.subdata(in: Int(pos)..<Int(pos) + size) }
        let r = try ImportCoordinator().importAppleHealth(from: zipURL, retainRawSamples: false)
        XCTAssertEqual(r.workouts.count, 1)
        XCTAssertEqual(r.workouts.first?.energyKcal ?? 0, 300, accuracy: 0.01)
        let days = AppleHealthAggregator.aggregate(r)
        let d = try XCTUnwrap(days.first { $0.day == "2026-12-01" }, "days: \(days.map(\.day))")
        XCTAssertEqual(d.steps ?? 0, 7500, accuracy: 0.5)
        XCTAssertEqual(d.restingHr ?? 0, 55, accuracy: 0.01)
        XCTAssertEqual(d.maxHr ?? 0, 110, accuracy: 0.01)
        XCTAssertEqual(d.weightKg ?? 0, 72.5, accuracy: 0.01)
        XCTAssertEqual(d.asleepMin ?? 0, 390, accuracy: 0.5)
        XCTAssertEqual(d.deepMin ?? 0, 60, accuracy: 0.5)
        print("SYNTH day=\(d.day) steps=\(d.steps ?? -1) rhr=\(d.restingHr ?? -1) asleep=\(d.asleepMin ?? -1) workouts=\(r.workouts.count)")
    }
}
