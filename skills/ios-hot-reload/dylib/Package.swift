// swift-tools-version:5.9
// One dynamic library for DYLD_INSERT_LIBRARIES: InjectionLite, and the shim that turns what it prints
// into one JSON line per save. build-dylib.sh builds it for the simulator; nothing here is linked into
// an app.
import PackageDescription

let package = Package(
    name: "RealmHotReload",
    platforms: [.iOS(.v15)],
    products: [
        .library(name: "RealmHotReload", type: .dynamic, targets: ["RealmHotReload"]),
    ],
    dependencies: [
        // InjectionLite by John Holdsworth (MIT). Pinned: a new revision is tried here before agents get it.
        .package(url: "https://github.com/johnno1962/InjectionLite", exact: "3.0.4"),
    ],
    targets: [
        .target(
            name: "RealmHotReload",
            dependencies: [.product(name: "InjectionLite", package: "InjectionLite")],
            // InjectionLite starts itself from an Objective-C +load that nothing references; without
            // -ObjC the linker drops it and the library loads and does nothing.
            linkerSettings: [.unsafeFlags(["-Xlinker", "-ObjC"])]
        ),
    ]
)
