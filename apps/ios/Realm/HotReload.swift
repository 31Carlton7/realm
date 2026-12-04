#if DEBUG
import SwiftUI

/// Draws the app again after a hot reload: InjectionLite swaps a saved file's code into the running
/// app (skills/ios-hot-reload), but SwiftUI only calls a body again when something it reads changes.
/// Nothing here runs unless that library was loaded at launch, and none of it is in a Release build.
@MainActor @Observable
final class HotReload {
    static let shared = HotReload()
    private(set) var generation = 0

    private init() {
        _ = NotificationCenter.default.addObserver(forName: Notification.Name("INJECTION_BUNDLE_NOTIFICATION"), object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { HotReload.shared.generation += 1 }
        }
    }
}

/// A fresh identity per reload, so every body below it is called again. The views' own state goes
/// with it; the model lives in the app delegate and stays.
struct HotReloadRoot: ViewModifier {
    func body(content: Content) -> some View {
        content.id(HotReload.shared.generation)
    }
}
#endif
