// swift-tools-version: 5.9

import PackageDescription

let package = Package(
    name: "Raylane",
    defaultLocalization: "en",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "RaylaneCore", targets: ["RaylaneCore"]),
        .library(name: "RaylaneUI", targets: ["RaylaneUI"]),
        .library(name: "RaylanePluginUI", targets: ["RaylanePluginUI"]),
        .executable(name: "RaylaneApp", targets: ["RaylaneApp"]),
    ],
    targets: [
        .target(name: "RaylaneCore"),
        .target(
            name: "RaylanePluginUI",
            dependencies: ["RaylaneCore"],
            resources: [
                .process("Resources"),
            ]
        ),
        .target(name: "RaylaneUI", dependencies: ["RaylaneCore", "RaylanePluginUI"]),
        .executableTarget(name: "RaylaneApp", dependencies: ["RaylaneCore", "RaylaneUI", "RaylanePluginUI"]),
        .testTarget(name: "RaylaneCoreTests", dependencies: ["RaylaneCore"]),
        .testTarget(name: "RaylaneUITests", dependencies: ["RaylaneCore", "RaylaneUI"]),
        .testTarget(name: "RaylanePluginUITests", dependencies: ["RaylaneCore", "RaylanePluginUI"]),
    ]
)
