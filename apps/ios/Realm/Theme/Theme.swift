import Foundation
import Observation
import Synchronization
import SwiftUI
import UIKit

/// A colour by what it is for, as the v4 design sheet names them. Each reads one of the desktop theme's
/// tokens, so the phone wears the Mac's theme; the Classic look reads the asset catalog's Palette instead.
enum ThemeRole: String, CaseIterable, Sendable {
    case page, background, surface, raised, pressed
    case label, secondary, tertiary, separator, separatorStrong
    case accent, accentFill, onAccentFill, accentTint, accentText
    case needsYou, onNeedsYou, destructive, destructiveFill, onDestructive
    case glass

    /// The desktop token the role reads. Glass has none: it is mixed from Raised.
    var token: String? {
        switch self {
        case .page: "--page"
        case .background: "--canvas"
        case .surface: "--fill-1"
        case .raised: "--prompter-ground"
        case .pressed: "--fill-3"
        case .label: "--ink"
        case .secondary: "--ink-2"
        case .tertiary: "--ink-3"
        case .separator: "--line"
        case .separatorStrong: "--line-strong"
        case .accent: "--accent"
        case .accentFill: "--accent-fill"
        case .onAccentFill: "--on-accent"
        case .accentTint: "--accent-tint"
        case .accentText: "--accent-ink"
        case .needsYou: "--yellow"
        case .onNeedsYou: "--canvas"
        case .destructive: "--red"
        case .destructiveFill: "--danger-fill"
        case .onDestructive: "--on-danger"
        case .glass: nil
        }
    }

    /// The Palette colour the role is drawn in under the Classic look; nil is white.
    var classicAsset: String? {
        switch self {
        case .page: "Page"
        case .background: "Canvas"
        case .surface: "Fill1"
        case .raised: "Field"
        case .pressed: "Fill3"
        case .label: "Ink"
        case .secondary: "Ink2"
        case .tertiary: "Ink3"
        case .separator: "Line"
        case .separatorStrong: "LineStrong"
        case .accent: "AccentColor"
        case .accentFill: "AccentFill"
        case .accentTint: "AccentTint"
        case .accentText: "AccentInk"
        case .needsYou: "Orange"
        case .onNeedsYou: "Canvas"
        case .destructive: "Red"
        case .destructiveFill: "DangerFill"
        case .glass: "Surface"
        case .onAccentFill, .onDestructive: nil
        }
    }
}

/// A colour as four sRGB channels, which may run past 0...1 for a theme wider than sRGB.
struct ThemeColor: Sendable, Equatable {
    var red: Double
    var green: Double
    var blue: Double
    var alpha: Double

    var uiColor: UIColor { UIColor(red: red, green: green, blue: blue, alpha: alpha) }

    func opacity(_ factor: Double) -> ThemeColor {
        ThemeColor(red: red, green: green, blue: blue, alpha: alpha * factor)
    }

    /// `oklch(L C H)` or `oklch(L C H / A)`, as the desktop writes its tokens.
    init?(css: String) {
        let text = css.trimmingCharacters(in: .whitespaces)
        guard text.hasPrefix("oklch("), text.hasSuffix(")") else { return nil }
        let inner = text.dropFirst("oklch(".count).dropLast()
        let halves = inner.split(separator: "/").map { $0.trimmingCharacters(in: .whitespaces) }
        guard let channels = halves.first else { return nil }
        let parts = channels.split(separator: " ").compactMap { Double($0) }
        guard parts.count == 3 else { return nil }
        let alpha = halves.count > 1 ? Double(halves[1]) : 1
        guard let alpha else { return nil }
        self.init(oklch: parts[0], chroma: parts[1], hue: parts[2], alpha: alpha)
    }

    /// OKLCH to sRGB, by Björn Ottosson's matrices, the same conversion CSS Color 4 specifies.
    init(oklch lightness: Double, chroma: Double, hue: Double, alpha: Double = 1) {
        let radians = hue * .pi / 180
        let a = chroma * cos(radians), b = chroma * sin(radians)
        let l = pow(lightness + 0.3963377774 * a + 0.2158037573 * b, 3)
        let m = pow(lightness - 0.1055613458 * a - 0.0638541728 * b, 3)
        let s = pow(lightness - 0.0894841775 * a - 1.2914855480 * b, 3)
        func encoded(_ linear: Double) -> Double {
            let magnitude = abs(linear)
            let value = magnitude <= 0.0031308 ? 12.92 * magnitude : 1.055 * pow(magnitude, 1 / 2.4) - 0.055
            return linear < 0 ? -value : value
        }
        red = encoded(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)
        green = encoded(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)
        blue = encoded(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)
        self.alpha = alpha
    }

    init(red: Double, green: Double, blue: Double, alpha: Double) {
        self.red = red
        self.green = green
        self.blue = blue
        self.alpha = alpha
    }
}

/// One face of a theme, light or dark: a colour for every role.
struct ThemeFace: Sendable, Equatable {
    private var colors: [ThemeRole: ThemeColor]

    /// From the desktop's tokens, by name. A role whose token is missing or unreadable is left out and
    /// falls back to its Classic colour. Glass is Raised at 62% in light and 58% in dark, as the mockup
    /// mixes it.
    init(tokens: [String: String], glassOpacity: Double = 0.62) {
        var colors: [ThemeRole: ThemeColor] = [:]
        for role in ThemeRole.allCases {
            if let token = role.token, let css = tokens[token], let color = ThemeColor(css: css) {
                colors[role] = color
            }
        }
        colors[.glass] = colors[.raised]?.opacity(glassOpacity)
        self.colors = colors
    }

    subscript(role: ThemeRole) -> ThemeColor? { colors[role] }
}

/// A theme's two faces.
struct ThemeSet: Sendable, Equatable {
    var light: ThemeFace
    var dark: ThemeFace

    func face(_ style: UIUserInterfaceStyle) -> ThemeFace { style == .dark ? dark : light }
}

/// The theme the app paints with now. Colours resolve from it whenever iOS draws them, on any thread, so
/// it is held behind a lock; `revision` tells SwiftUI to draw again once it changes.
@MainActor
@Observable
final class ThemeStore {
    static let shared = ThemeStore()
    nonisolated static let classicKey = "look.classic"
    /// Home as it was before Today, in the 4.0 look.
    nonisolated static let classicHomeKey = "home.classic"

    /// What the colour providers read.
    nonisolated static let resolved = Mutex(Resolved(set: .standard, classic: UserDefaults.standard.bool(forKey: classicKey)))

    struct Resolved: Sendable {
        var set: ThemeSet
        var classic: Bool
    }

    private(set) var revision = 0

    /// The Palette the app wore before 4.0, kept as a setting.
    var classic: Bool {
        get { Self.resolved.withLock { $0.classic } }
        set {
            guard newValue != classic else { return }
            Self.resolved.withLock { $0.classic = newValue }
            UserDefaults.standard.set(newValue, forKey: Self.classicKey)
            revision += 1
        }
    }

    /// Wears another theme, such as one the Mac sends.
    func apply(_ set: ThemeSet) {
        guard set != Self.resolved.withLock({ $0.set }) else { return }
        Self.resolved.withLock { $0.set = set }
        revision += 1
    }

    nonisolated static func color(_ role: ThemeRole, traits: UITraitCollection) -> UIColor {
        let now = resolved.withLock { $0 }
        if !now.classic, let color = now.set.face(traits.userInterfaceStyle)[role] {
            return color.uiColor
        }
        guard let asset = role.classicAsset else { return .white }
        return (UIColor(named: asset) ?? .clear).resolvedColor(with: traits)
    }
}

/// The colour roles. Views name these rather than a fixed colour, so the theme can change under them.
enum Theme {
    static let page = color(.page)
    static let background = color(.background)
    static let surface = color(.surface)
    static let raised = color(.raised)
    static let pressed = color(.pressed)
    static let label = color(.label)
    static let secondary = color(.secondary)
    static let tertiary = color(.tertiary)
    static let separator = color(.separator)
    static let separatorStrong = color(.separatorStrong)
    static let accent = color(.accent)
    static let accentFill = color(.accentFill)
    static let onAccentFill = color(.onAccentFill)
    static let accentTint = color(.accentTint)
    static let accentText = color(.accentText)
    static let needsYou = color(.needsYou)
    static let onNeedsYou = color(.onNeedsYou)
    static let destructive = color(.destructive)
    static let destructiveFill = color(.destructiveFill)
    static let onDestructive = color(.onDestructive)
    static let glass = color(.glass)

    static func color(_ role: ThemeRole) -> Color {
        Color(uiColor: UIColor { traits in ThemeStore.color(role, traits: traits) })
    }
}

/// The five type sizes, regular and semibold, in SF only. Each is the system text style of that size,
/// which carries Apple's tracking and leading and follows Dynamic Type: 34/41 +0.37, 20/25 +0.38,
/// 17/22 -0.43, 15/20 -0.23 and 13/18 -0.08 at the default size.
enum TypeScale: CaseIterable {
    case largeTitle, title, body, subheadline, footnote

    var style: Font.TextStyle {
        switch self {
        case .largeTitle: .largeTitle
        case .title: .title3
        case .body: .body
        case .subheadline: .subheadline
        case .footnote: .footnote
        }
    }

    /// The point size at the default Dynamic Type size.
    var size: CGFloat {
        switch self {
        case .largeTitle: 34
        case .title: 20
        case .body: 17
        case .subheadline: 15
        case .footnote: 13
        }
    }

    func font(semibold: Bool = false) -> Font {
        semibold ? Font.system(style).weight(.semibold) : Font.system(style)
    }
}

extension View {
    /// One of the five sizes: `.typeScale(.title, semibold: true)`.
    func typeScale(_ scale: TypeScale, semibold: Bool = false) -> some View {
        font(scale.font(semibold: semibold))
    }
}

/// Draws the app again when the theme or the look changes: the colours resolve as they draw, and a view
/// that has drawn keeps what it resolved until something asks it to draw again.
struct FollowsTheme: ViewModifier {
    @AppStorage(ThemeStore.classicKey) private var classic = false

    func body(content: Content) -> some View {
        content
            .id(ThemeStore.shared.revision)
            .onChange(of: classic, initial: true) { ThemeStore.shared.classic = classic }
    }
}
