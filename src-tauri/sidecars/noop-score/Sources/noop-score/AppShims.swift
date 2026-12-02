// Tiny stand-ins for NOOP app-target symbols that the vendored files mention but that never take part
// in scoring (BLE frame capture key, profile-photo downscaling).
// Derived from NOOP (PolyForm Noncommercial 1.0.0, Copyright 2026 NoopApp).
import Foundation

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
