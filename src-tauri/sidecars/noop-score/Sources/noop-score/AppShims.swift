// Tiny stand-ins for NOOP app-target symbols that the vendored files mention but that never take part
// in scoring (BLE frame capture key, profile-photo downscaling).
// Derived from NOOP (PolyForm Noncommercial 1.0.0, Copyright 2026 NoopApp).
import Foundation
import WhoopStore
import StrandAnalytics

enum PuffinFrameRecorder { static let enabledKey = "noopPuffinCapture" }

enum AvatarImage {
    static func downscaledJPEG(from data: Data, maxDimension: Int) -> Data? { nil }
}

extension Repository {
    static let whoopSource = "my-whoop"
    static let appleHealthSource = "apple-health"
    static let healthConnectSource = "health-connect"
    static let activityFileSource = "activity-file"
    static let wearableImportSources = ["oura-import", "fitbit-import", "garmin-import", "oura-api", healthConnectSource]
}

extension Repository {
    /// NOOP `Repository.coalesceDay`: the winner (computed) keeps its columns, the filler fills gaps.
    nonisolated static func coalesce(_ w: DailyMetric, _ f: DailyMetric) -> DailyMetric {
        let sleepFromF = w.totalSleepMin == nil && w.efficiency == nil && w.deepMin == nil && w.remMin == nil
        return DailyMetric(day: w.day,
            totalSleepMin: sleepFromF ? f.totalSleepMin : w.totalSleepMin,
            efficiency: sleepFromF ? f.efficiency : w.efficiency,
            deepMin: sleepFromF ? f.deepMin : w.deepMin, remMin: sleepFromF ? f.remMin : w.remMin,
            lightMin: sleepFromF ? f.lightMin : w.lightMin, disturbances: sleepFromF ? f.disturbances : w.disturbances,
            restingHr: w.restingHr ?? f.restingHr, avgHrv: w.avgHrv ?? f.avgHrv, recovery: w.recovery ?? f.recovery,
            strain: w.strain ?? f.strain, exerciseCount: w.exerciseCount ?? f.exerciseCount,
            spo2Pct: w.spo2Pct ?? f.spo2Pct, skinTempDevC: w.skinTempDevC ?? f.skinTempDevC,
            respRateBpm: w.respRateBpm ?? f.respRateBpm, steps: w.steps ?? f.steps,
            activeKcalEst: w.activeKcalEst ?? f.activeKcalEst, spo2Red: w.spo2Red ?? f.spo2Red,
            spo2Ir: w.spo2Ir ?? f.spo2Ir, avgSdnn: w.avgSdnn ?? f.avgSdnn, skinTempC: w.skinTempC ?? f.skinTempC,
            sleepHrOnly: w.sleepHrOnly)
    }
}
