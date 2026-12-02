// swift-tools-version:5.9
// Amara's NOOP scoring helper (Option A, Taisun 2026-12-02): NOOP's own scoring code, run headless
// against Amara's health store. NOOP is PolyForm Noncommercial 1.0.0 (Copyright 2026 NoopApp); see
// ../../resources/third-party/noop and Sources/noop-score/Vendored/README.md.
import PackageDescription
import Foundation

// NOOP's Swift packages are referenced read-only from the NOOP checkout (never modified).
let noop = ProcessInfo.processInfo.environment["NOOP_SRC"]
    ?? (NSHomeDirectory() + "/projects/noop-lucid-current")

let package = Package(
    name: "noop-score",
    platforms: [.macOS(.v13)],
    dependencies: [
        .package(path: noop + "/Packages/WhoopProtocol"),
        .package(path: noop + "/Packages/WhoopStore"),
        .package(path: noop + "/Packages/StrandAnalytics"),
        .package(path: noop + "/Packages/StrandImport"),
    ],
    targets: [
        .executableTarget(
            name: "noop-score",
            dependencies: ["WhoopProtocol", "WhoopStore", "StrandAnalytics", "StrandImport"],
            swiftSettings: [.unsafeFlags(["-suppress-warnings"])]
        ),
    ]
)
