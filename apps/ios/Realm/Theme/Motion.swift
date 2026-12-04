import SwiftUI

/// Motion: a critically damped spring for whatever arrives or changes, and nothing at all under
/// Reduce Motion, where the change simply lands.
enum Motion {
    static let spring = Animation.smooth(duration: 0.35)
    /// The composer turning from its capsule into its card and back: quick, since it answers a touch.
    static let morph = Animation.smooth(duration: 0.22)

    static func animation(_ reduceMotion: Bool) -> Animation? {
        reduceMotion ? nil : spring
    }

    /// A row that arrived this long ago or less moves into place; older ones are simply there.
    static let freshFor: TimeInterval = 3

    static func isFresh(_ born: Date?) -> Bool {
        born.map { Date().timeIntervalSince($0) < freshFor } ?? false
    }

    /// How many times a live mark breathes before it holds still (design.md ▸ Motion).
    static let breathsBeforeRest = 3
}

extension View {
    /// A label that says work is going on: a highlight crosses it a few times, then it holds still in
    /// its quiet ink, which says the same thing (design.md ▸ Motion). Never under Reduce Motion.
    func shimmer(when active: Bool) -> some View {
        modifier(Shimmer(active: active))
    }

    /// A row born a moment ago rises into place; one that was already there when the screen opened,
    /// or that scrolls back into view later, does not.
    /// With `haptic`, the arrival is also felt: one soft tap as it lands, as a finished teammate's row
    /// coming into For you is.
    func freshEntrance(born: Date?, haptic: Bool = false) -> some View {
        modifier(FreshEntrance(born: born, haptic: haptic))
    }

    /// A small mark born a moment ago, an unread dot, springs in from a point as its row lands.
    func springsIn(born: Date?) -> some View {
        modifier(SpringIn(born: born))
    }

    /// A mark that says something is live, a dot or a glow: it breathes a few times when the state begins,
    /// then holds its still form, which says the same thing. Never under Reduce Motion.
    func breathing(when active: Bool) -> some View {
        modifier(Breathing(active: active))
    }
}

private struct Shimmer: ViewModifier {
    let active: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var sweep: CGFloat = -1
    @State private var passes = 0

    /// How many times the highlight crosses before the label rests.
    static let passesBeforeRest = 3

    func body(content: Content) -> some View {
        content
            .overlay {
                if active && !reduceMotion && passes < Self.passesBeforeRest {
                    GeometryReader { geometry in
                        LinearGradient(colors: [.clear, .white.opacity(0.55), .clear], startPoint: .leading, endPoint: .trailing)
                            .frame(width: geometry.size.width * 0.6)
                            .offset(x: sweep * geometry.size.width)
                            .blendMode(.plusLighter)
                    }
                    .mask(content)
                    .allowsHitTesting(false)
                }
            }
            .task(id: active) {
                guard active, !reduceMotion else { return }
                passes = 0
                while passes < Self.passesBeforeRest, !Task.isCancelled {
                    sweep = -0.6
                    withAnimation(.easeInOut(duration: 1.35)) { sweep = 1 }
                    try? await Task.sleep(for: .seconds(2.8))
                    passes += 1
                }
            }
    }
}

private struct FreshEntrance: ViewModifier {
    let born: Date?
    let haptic: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = false

    func body(content: Content) -> some View {
        let fresh = Motion.isFresh(born)
        content
            .opacity(fresh && !shown ? 0 : 1)
            // Under Reduce Motion the rise is gone and the fade stays, since the fade is the arrival.
            .offset(y: fresh && !shown && !reduceMotion ? 8 : 0)
            .sensoryFeedback(.impact(flexibility: .soft, intensity: 0.6), trigger: shown) { _, now in haptic && now }
            .onAppear {
                if fresh { withAnimation(reduceMotion ? .easeOut(duration: 0.22) : Motion.spring) { shown = true } }
            }
    }
}

private struct SpringIn: ViewModifier {
    let born: Date?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = false

    func body(content: Content) -> some View {
        let fresh = !reduceMotion && Motion.isFresh(born)
        content
            .scaleEffect(fresh && !shown ? 0.2 : 1)
            .onAppear {
                if fresh { withAnimation(Motion.spring.delay(0.12)) { shown = true } }
            }
    }
}

private struct Breathing: ViewModifier {
    let active: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var inhaled = false

    func body(content: Content) -> some View {
        content
            .scaleEffect(inhaled ? 1.45 : 1)
            .opacity(inhaled ? 0.35 : 1)
            .task(id: active) {
                inhaled = false
                guard active, !reduceMotion else { return }
                for _ in 0..<Motion.breathsBeforeRest {
                    withAnimation(.easeInOut(duration: 1.1)) { inhaled = true }
                    try? await Task.sleep(for: .seconds(1.1))
                    withAnimation(.easeInOut(duration: 1.1)) { inhaled = false }
                    try? await Task.sleep(for: .seconds(1.3))
                    if Task.isCancelled { return }
                }
            }
    }
}
