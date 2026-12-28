import Foundation
import RealmKit
import Security
import UIKit

/// What this phone says about itself to the Mac.
enum DeviceInfo {
    @MainActor static var name: String { UIDevice.current.name }

    /// The model identifier, such as `iPhone18,1`.
    static var model: String {
        #if targetEnvironment(simulator)
        return ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] ?? "Simulator"
        #else
        var system = utsname()
        uname(&system)
        return withUnsafeBytes(of: system.machine) { bytes in
            String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
        }
        #endif
    }

    static var osVersion: String {
        let version = ProcessInfo.processInfo.operatingSystemVersion
        let patch = version.patchVersion > 0 ? ".\(version.patchVersion)" : ""
        return "iOS \(version.majorVersion).\(version.minorVersion)\(patch)"
    }

    static var appVersion: String {
        let info = Bundle.main.infoDictionary ?? [:]
        let short = info["CFBundleShortVersionString"] as? String ?? "0"
        let build = info["CFBundleVersion"] as? String ?? "0"
        return "\(short) (\(build))"
    }

    /// Development builds are signed for the APNs sandbox; TestFlight and the App Store for production.
    static var pushEnvironment: String {
        #if DEBUG
        "sandbox"
        #else
        "production"
        #endif
    }
}

/// Launch arguments for unattended runs in the Simulator:
/// `-pairLink <url>` pairs on launch; `-autoDiagnostics 1` runs Diagnostics once connected and sends
/// the results to the Mac; `-diagnosticsSession <id>` and `-diagnosticsEchoes <n>` steer that run;
/// `-openSession <id>` opens a session once connected; `-unattended 1` asks for no permission, so no
/// alert is left over the screen. In a debug build, `-stagePhoto <path>` puts that picture in the
/// composer of the first session opened, as the camera would hand it over.
/// In a debug build, `-demo 1` shows a made-up Mac's Home with no pairing or network (`Demo`).
enum LaunchOptions {
    static var pairLink: String? { UserDefaults.standard.string(forKey: "pairLink") }
    static var openSession: String? { UserDefaults.standard.string(forKey: "openSession") }
    static var autoDiagnostics: Bool { UserDefaults.standard.bool(forKey: "autoDiagnostics") }
    static var unattended: Bool { autoDiagnostics || UserDefaults.standard.bool(forKey: "unattended") }
    /// The app is only the host of a unit-test bundle: it stays inert, with no keychain, network or prompt.
    static var hostingUnitTests: Bool { ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil }
    static var diagnosticsSession: String? { UserDefaults.standard.string(forKey: "diagnosticsSession") }
    #if DEBUG
    /// Opens What's new at launch whatever was seen, for captures.
    static var whatsNew: Bool { UserDefaults.standard.bool(forKey: "whatsNew") }
    static var stagedPhoto: String? { UserDefaults.standard.string(forKey: "stagePhoto") }
    /// Reads every network as cellular, for a video's question about sending over one.
    static var costlyNetwork: Bool { UserDefaults.standard.bool(forKey: "costlyNetwork") }
    /// Refuses the paired Macs' keychain read, as a device does for a build signed without the team's group.
    static var unreadablePairing: Bool { UserDefaults.standard.bool(forKey: "unreadablePairing") }
    #else
    static let costlyNetwork = false
    #endif

    static var diagnosticsEchoes: Int? {
        let count = UserDefaults.standard.integer(forKey: "diagnosticsEchoes")
        return count > 0 ? count : nil
    }
}

#if DEBUG
/// The keychain, with the paired Macs refused as a device refuses a group it was not signed for.
struct UnreadablePairingStore: SecureStore {
    let keychain = KeychainStore()

    func read(_ account: String) throws -> Data? {
        if account == Vault.macsAccount { throw KeychainError(status: errSecMissingEntitlement) }
        return try keychain.read(account)
    }

    func write(_ data: Data, for account: String) throws { try keychain.write(data, for: account) }
    func delete(_ account: String) throws { try keychain.delete(account) }
}
#endif
