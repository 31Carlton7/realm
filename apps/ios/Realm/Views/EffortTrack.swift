import RealmKit
import SwiftUI

/// How much light a reasoning level gives its track and its chip: High a glow, Extra high a few sparks,
/// Max neon with more, Ultra the rainbow with a halo (m06-composer, from the desktop's 10-model-picker).
enum EffortLevel: Equatable {
    case calm, high, xhigh, max, ultra

    init(id: String?) {
        switch id {
        case "high": self = .high
        case "xhigh": self = .xhigh
        case "max": self = .max
        case "ultra": self = .ultra
        default: self = .calm
        }
    }
}

/// m-shell.css `--rb-*` and `--neon-*`.
enum EffortInk {
    static let rainbow: [Color] = ["#e8484f", "#ef7a1a", "#e0a800", "#2fae55", "#12a3b8", "#3f6ff0", "#7a55f0", "#d63f8c"]
        .enumerated().map { index, light in
            Color(uiColor: UIColor { traits in
                UIColor(hex: traits.userInterfaceStyle == .dark ? darkRainbow[index] : light)
            })
        }
    private static let darkRainbow = ["#ff7b7f", "#ffaa5c", "#ffd95e", "#6fe08f", "#52d6e6", "#6f95ff", "#b39bff", "#ff85bf"]
    static let neon1 = Color(UIColor(hex: "#00e5ff")), neon2 = Color(UIColor(hex: "#1fa8ff"))
    static let neon3 = Color(UIColor(hex: "#1f5bff")), neon4 = Color(UIColor(hex: "#0a2fb8"))

    /// `--rainbow` as a left to right run.
    static var run: LinearGradient { LinearGradient(colors: rainbow, startPoint: .leading, endPoint: .trailing) }
    /// `conic-gradient(var(--rainbow), var(--rb-1))`, which CSS starts at the top and SwiftUI at the right.
    static func ring(from degrees: Double = 0) -> AngularGradient {
        AngularGradient(colors: rainbow + [rainbow[0]], center: .center, angle: .degrees(degrees - 90))
    }
    /// The word for Max, which reads in neon: `--neon-3`, and `--neon-1` on the dark face.
    static let maxWord = Color(uiColor: UIColor { traits in
        UIColor(hex: traits.userInterfaceStyle == .dark ? "#00e5ff" : "#1f5bff")
    })
}

private extension UIColor {
    convenience init(hex: String) {
        let value = Int(hex.dropFirst(), radix: 16) ?? 0
        self.init(red: CGFloat((value >> 16) & 255) / 255, green: CGFloat((value >> 8) & 255) / 255,
                  blue: CGFloat(value & 255) / 255, alpha: 1)
    }
}

extension SessionOptions {
    /// The level in force: the session's own, else the one its agent runs on by default.
    var effortChoice: Choice? {
        let levels = efforts
        let id = effort ?? currentModel?.defaultEffort ?? agent.defaultEffort
        return levels.first { $0.id == id }
    }
}

/// The word a level reads as on the composer's chip: quiet, neon at Max, the rainbow at Ultra.
struct EffortWord: View {
    let text: String
    let level: EffortLevel

    var body: some View {
        switch level {
        case .ultra:
            Text(text).fontWeight(.semibold).foregroundStyle(EffortInk.run)
        case .max:
            Text(text).fontWeight(.semibold).foregroundStyle(EffortInk.maxWord)
        default:
            Text(text).foregroundStyle(Palette.ink2)
        }
    }
}

/// The rim and halo of the model chip at Ultra: a ring of the spectrum and a soft glow under it.
struct UltraChipLight: View {
    var body: some View {
        ZStack {
            Capsule().fill(EffortInk.run).padding(.vertical, 6).padding(.horizontal, 4).blur(radius: 9).opacity(0.4)
            Capsule().strokeBorder(EffortInk.ring(from: 210), lineWidth: 1.5).padding(.vertical, 2)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// The effort track pinned to the foot of the model sheet: a stop for each level in a well, a knob inside it, and
/// the light each level gives (m-shell.css `.m-effort`, `.m-track`). Drag or tap to choose; the choice
/// is made when the finger lifts.
struct EffortTrack: View {
    let levels: [Choice]
    /// The level in force.
    let current: String?
    let choose: (String) -> Void
    @State private var dragging: Int?
    @State private var picks = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let height: CGFloat = 34
    private static let inset: CGFloat = 17

    private var index: Int { dragging ?? levels.firstIndex { $0.id == current } ?? 0 }
    private var level: EffortLevel { levels.indices.contains(index) ? EffortLevel(id: levels[index].id) : .calm }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text("Effort").font(.subheadline).foregroundStyle(Palette.ink2)
                Spacer()
                if levels.indices.contains(index) {
                    let label = levels[index].label
                    if level == .ultra {
                        Text(label).font(.subheadline.weight(.semibold)).foregroundStyle(EffortInk.run)
                    } else {
                        Text(label).font(.subheadline.weight(.semibold))
                            .foregroundStyle(level == .max ? EffortInk.maxWord : Palette.ink)
                    }
                }
            }
            GeometryReader { geometry in
                track(width: geometry.size.width)
                    .contentShape(Rectangle())
                    .gesture(DragGesture(minimumDistance: 0).onChanged { value in
                        let near = nearest(value.location.x, width: geometry.size.width)
                        if near != dragging {
                            picks += 1
                            withAnimation(reduceMotion ? nil : Motion.morph) { dragging = near }
                        }
                    }.onEnded { _ in
                        let landed = index
                        dragging = nil
                        if levels.indices.contains(landed), levels[landed].id != current { choose(levels[landed].id) }
                    })
            }
            .frame(height: Self.height)
        }
        .sensoryFeedback(.selection, trigger: picks)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Effort")
        .accessibilityValue(levels.indices.contains(index) ? levels[index].label : "")
        .accessibilityAdjustableAction { direction in
            let next = index + (direction == .increment ? 1 : -1)
            guard levels.indices.contains(next) else { return }
            choose(levels[next].id)
        }
    }

    private func stop(_ i: Int, width: CGFloat) -> CGFloat {
        levels.count < 2 ? Self.inset : Self.inset + CGFloat(i) * (width - 2 * Self.inset) / CGFloat(levels.count - 1)
    }

    private func nearest(_ x: CGFloat, width: CGFloat) -> Int {
        levels.indices.min { abs(stop($0, width: width) - x) < abs(stop($1, width: width) - x) } ?? 0
    }

    private func track(width: CGFloat) -> some View {
        let knobX = stop(index, width: width)
        let at = knobX + Self.inset
        let ultra = level == .ultra, max = level == .max
        return ZStack(alignment: .topLeading) {
            Capsule().fill(Palette.fill3)
            glow(at: at)
            fill(at: at)
            ForEach(levels.indices, id: \.self) { i in
                Circle()
                    .fill(i < index ? Color.white.opacity(0.8) : Palette.ink.opacity(0.26))
                    .frame(width: 5, height: 5)
                    .position(x: stop(i, width: width), y: Self.height / 2)
                    .opacity(i == index ? 0 : 1)
            }
            if ultra {
                Circle().fill(EffortInk.ring()).frame(width: 54, height: 54).blur(radius: 10).opacity(0.85)
                    .position(x: at - 17, y: -10 + 27)
            }
            knob(ultra: ultra, max: max).position(x: knobX, y: Self.height / 2)
            sparks(at: knobX)
        }
        .frame(width: width, height: Self.height)
        .animation(reduceMotion ? nil : Motion.morph, value: index)
    }

    private func glow(at: CGFloat) -> some View {
        let opacity: Double = switch level { case .calm: 0; case .high: 0.34; case .xhigh: 0.5; case .max: 0.6; case .ultra: 0.85 }
        return Capsule().fill(flow(for: level)).frame(width: at, height: Self.height)
            .blur(radius: level == .ultra ? 12 : 10).opacity(opacity)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func fill(at: CGFloat) -> some View {
        Capsule().fill(fillStyle).frame(width: at, height: Self.height)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var fillStyle: AnyShapeStyle {
        switch level {
        case .max:
            AnyShapeStyle(LinearGradient(stops: [.init(color: Color(UIColor(hex: "#061a6e")), location: 0), .init(color: EffortInk.neon4, location: 0.3),
                                                 .init(color: EffortInk.neon3, location: 0.62), .init(color: EffortInk.neon2, location: 0.88),
                                                 .init(color: EffortInk.neon1, location: 1)], startPoint: .leading, endPoint: .trailing))
        case .ultra: AnyShapeStyle(EffortInk.run)
        default: AnyShapeStyle(Palette.accent)
        }
    }

    private func flow(for level: EffortLevel) -> AnyShapeStyle {
        switch level {
        case .max: AnyShapeStyle(LinearGradient(colors: [EffortInk.neon4, EffortInk.neon3, EffortInk.neon1], startPoint: .leading, endPoint: .trailing))
        case .ultra: AnyShapeStyle(EffortInk.run)
        default: AnyShapeStyle(Palette.accent)
        }
    }

    @ViewBuilder
    private func knob(ultra: Bool, max: Bool) -> some View {
        if ultra {
            Circle().fill(EffortInk.ring())
                .overlay { Circle().fill(.white).padding(32 * 0.11) }
                .frame(width: 32, height: 32)
                .shadow(color: .black.opacity(0.3), radius: 2, y: 1)
                .overlay { Circle().strokeBorder(.black.opacity(0.15), lineWidth: 0.5) }
        } else {
            Circle().fill(.white).frame(width: 26, height: 26)
                .overlay { Circle().strokeBorder(.black.opacity(0.12), lineWidth: 0.5) }
                .overlay { if max { Circle().strokeBorder(Color(red: 0, green: 229 / 255, blue: 1).opacity(0.55), lineWidth: 2).padding(-2) } }
                .shadow(color: max ? Color(red: 0, green: 229 / 255, blue: 1).opacity(0.5) : .black.opacity(0.28), radius: max ? 7 : 2, y: max ? 0 : 1)
        }
    }

    /// Spark offsets from the knob's centre and their sizes, as the mockup draws them.
    private static let ultraSparks: [(CGFloat, CGFloat, CGFloat)] = [(-6, -16, 4), (10, -10, 3), (-22, -12, 3), (18, 6, 4), (-2, 30, 3), (24, -22, 2),
        (-36, -8, 2), (14, 38, 2), (-14, -26, 3), (30, 20, 3), (-48, -16, 3), (36, -4, 2), (-70, -10, 2), (-96, -14, 3), (-130, -9, 2),
        (-170, -13, 2), (4, -30, 2), (-28, 40, 2), (44, 30, 2), (-58, 44, 2)]
    private static let maxSparks: [(CGFloat, CGFloat, CGFloat)] = [(-10, -12, 3), (-40, -9, 2), (-78, -13, 3), (-120, -8, 2), (6, -18, 2), (-160, -11, 2), (-200, -9, 2)]
    private static let xhighSparks: [(CGFloat, CGFloat, CGFloat)] = [(-14, -10, 2), (-60, -8, 2), (-110, -11, 2)]

    @ViewBuilder
    private func sparks(at knobX: CGFloat) -> some View {
        let points: [(CGFloat, CGFloat, CGFloat)] = switch level {
        case .ultra: Self.ultraSparks
        case .max: Self.maxSparks
        case .xhigh: Self.xhighSparks
        default: []
        }
        if !points.isEmpty {
            TimelineView(.animation(minimumInterval: 1 / 20, paused: reduceMotion)) { timeline in
                let t = timeline.date.timeIntervalSinceReferenceDate
                ZStack(alignment: .topLeading) {
                    ForEach(points.indices, id: \.self) { i in
                        let (x, y, size) = points[i]
                        let colour: Color = level == .ultra ? EffortInk.rainbow[i % 8] : level == .max ? (i % 2 == 0 ? EffortInk.neon1 : EffortInk.neon2) : Palette.accent
                        Circle().fill(colour).frame(width: size, height: size)
                            .shadow(color: colour, radius: 6)
                            .opacity(reduceMotion ? 1 : 0.62 + 0.38 * sin(t * 2.2 + Double(i) * 1.7))
                            .offset(x: knobX + x, y: 17 + y)
                    }
                }
            }
            .allowsHitTesting(false)
        }
    }
}
