import RealmKit
import SwiftUI

extension View {
    /// A glyph that says work began: its segments light a few times in turn, then it holds its still
    /// form, which says the same thing (design.md ▸ Motion). It plays again when the state is drawn
    /// anew, and not at all under Reduce Motion.
    func restingPulse(when active: Bool) -> some View {
        modifier(RestingPulse(active: active))
    }
}

private struct RestingPulse: ViewModifier {
    let active: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var plays = 0

    func body(content: Content) -> some View {
        content
            .symbolEffect(.variableColor.iterative.dimInactiveLayers.nonReversing, options: .repeat(3), value: plays)
            .onAppear { if active && !reduceMotion { plays += 1 } }
            .onChange(of: active) { _, now in if now && !reduceMotion { plays += 1 } }
    }
}

/// The link to the Mac has a glyph for each state. Failures use red and other states use quiet ink.
extension LinkStatus.Kind {
    var glyph: String {
        switch self {
        case .connected: "circle.fill"
        case .connecting: "pending"
        case .asleep: "moon"
        case .notAnswering: "laptop"
        case .relayUnreachable: "alert"
        case .refused: "errorCircle"
        case .notConnected: "pause"
        }
    }

    var tone: Tone {
        switch self {
        case .connected: .done
        case .notAnswering, .relayUnreachable, .refused: .failed
        case .connecting, .asleep, .notConnected: .quiet
        }
    }
}

/// The link's live dot, before the Mac's name under Home's title: green in a soft halo while the Mac is
/// there, the halo breathing a few times as it connects, and grey with no halo while it is not.
struct LinkDot: View {
    let connected: Bool
    @ScaledMetric(relativeTo: .footnote) private var side: CGFloat = 7
    /// A footnote line's height, so the dot sits on the first line when the words wrap.
    @ScaledMetric(relativeTo: .footnote) private var line: CGFloat = 18

    var body: some View {
        Circle()
            .fill(connected ? LinkInk.live : LinkInk.away)
            .frame(width: side, height: side)
            .background {
                if connected {
                    Circle()
                        .fill(LinkInk.halo)
                        .frame(width: side + 6, height: side + 6)
                        .breathing(when: true)
                }
            }
            .frame(width: side + 6, height: line)
            .accessibilityHidden(true)
    }
}

/// An agent's mark, as the Mac's model chip draws it: the vendor's own glyph, in the ink of the text
/// beside it, or in the vendor's colour where the agent's identity is the point. The mark is the one
/// the Mac names for the session (`agentMark`), else the one this app's table has for its kind. An
/// agent with no mark on file draws nothing: a guessed mark would name the wrong vendor, and its name
/// is beside it.
struct AgentMark: View {
    let icon: String?
    var colored = false
    @ScaledMetric private var size: CGFloat

    init(kind: String, mark: String? = nil, colored: Bool = false, size: CGFloat = 15, relativeTo style: Font.TextStyle = .subheadline) {
        icon = Self.icon(kind: kind, mark: mark)
        self.colored = colored
        _size = ScaledMetric(wrappedValue: size, relativeTo: style)
    }

    /// The catalog's name for an agent's mark: the Mac's when it sent one the catalog holds.
    static func icon(kind: String, mark: String?) -> String? {
        if let mark, Marks.agentIcons.contains(mark) { return mark }
        return Marks.agents[kind]
    }

    /// The colour a mark is drawn in where the agent's identity is the point: the two engines in their
    /// own tokens, Claude's orange and ChatGPT's teal, as the desktop's tiles draw them; any other
    /// vendor in its brand colour, where it has one.
    static func color(icon: String) -> Color? {
        switch icon {
        case "claude": Palette.claude
        case "openai": Palette.codex
        default: Marks.agentColors[icon].flatMap { Color(hex: $0) }
        }
    }

    /// The asset that draws an agent's mark, if one is on file.
    static func asset(kind: String, mark: String? = nil) -> String? {
        icon(kind: kind, mark: mark).map { "Agents/\($0)" }
    }

    var body: some View {
        if let icon {
            // A multicolour mark is its own colours where colour is the point; elsewhere its silhouette.
            let art = colored && Marks.agentArt.contains(icon)
            let image = Image("Agents/\(icon)")
                .renderingMode(art ? .original : .template)
                .resizable()
                .scaledToFit()
                .frame(width: size, height: size)
                .accessibilityHidden(true)
            if !art, colored, let vendor = Self.color(icon: icon) {
                image.foregroundStyle(vendor)
            } else {
                image
            }
        }
    }
}

/// A computer's mark, as the desktop's machine chip draws it: the Apple for a Mac, the logo of the
/// driver that made it for the rest (Google Cloud in its own colours), and the cloud for a mark this
/// phone does not have.
struct ComputerMark: View {
    let icon: String
    @ScaledMetric private var size: CGFloat

    init(mark: String, size: CGFloat = 12, relativeTo style: Font.TextStyle = .footnote) {
        icon = Self.icon(mark)
        _size = ScaledMetric(wrappedValue: size, relativeTo: style)
    }

    static func icon(_ mark: String) -> String {
        Marks.computers.contains(mark) ? mark : "cloud"
    }

    var body: some View {
        Image("Computers/\(icon)")
            .renderingMode(Marks.computerArt.contains(icon) ? .original : .template)
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// What a space's icon is, read as the desktop reads it: one of the picker's glyphs, an emoji, or a
/// picture made for it. A Mac that says which (`iconKind`) is taken at its word; for one that sends only
/// the stored string, the string is parsed as `parseSpaceIcon` in presets.ts does — a bare name is a
/// glyph, since that is every icon stored before the prefixes existed. A glyph this phone does not
/// have falls back to the folder, as the desktop's does.
enum SpaceIcon: Equatable {
    case glyph(String)
    case emoji(String)
    /// The person's own picture, which `space.icon` sends.
    case picture

    init(space: Space) {
        switch space.iconKind {
        case .glyph?: self = Self.known(space.glyph ?? "folder")
        case .emoji?: self = space.emoji.map(SpaceIcon.emoji) ?? .glyph("folder")
        case .picture?: self = .picture
        case .other?, nil: self.init(space.icon?.stringValue)
        }
    }

    init(_ icon: String?) {
        guard let icon, !icon.isEmpty else {
            self = .glyph("folder")
            return
        }
        guard let colon = icon.firstIndex(of: ":") else {
            self = Self.known(icon)
            return
        }
        let kind = icon[..<colon]
        let rest = String(icon[icon.index(after: colon)...])
        if kind == "emoji", !rest.isEmpty {
            self = .emoji(rest)
        } else if kind == "asset" {
            // A picture a Mac that sends no `iconKind` cannot send either.
            self = .glyph("folder")
        } else {
            self = Self.known(kind == "hugeicon" ? rest : icon)
        }
    }

    private static func known(_ name: String) -> SpaceIcon {
        .glyph(Marks.spaces.contains(name) ? name : "folder")
    }

    /// The catalog image this icon draws, or stands in with until its picture arrives.
    var asset: String? {
        switch self {
        case .glyph(let name): "Spaces/\(name)"
        case .picture: "Spaces/folder"
        case .emoji: nil
        }
    }
}

/// A space's glyph in the space's colour, its emoji as it is, or its picture: what the sidebar shows
/// beside the space's name on the Mac.
struct SpaceGlyph: View {
    let spaceId: String
    let icon: SpaceIcon
    let color: Color?
    /// The glyph's colour on the tile: white, or the dark ink on a colour too light for white.
    let ink: Color
    let tiled: Bool
    @ScaledMetric private var size: CGFloat
    @Environment(AppModel.self) private var model

    init(space: Space, size: CGFloat = 18, relativeTo style: Font.TextStyle = .subheadline, tiled: Bool = false) {
        spaceId = space.id
        icon = SpaceIcon(space: space)
        color = space.color?.stringValue.flatMap(SpaceTint.color)
        ink = space.color?.stringValue.map(SpaceTint.glyph) ?? .white
        self.tiled = tiled
        _size = ScaledMetric(wrappedValue: size, relativeTo: style)
    }

    var body: some View {
        Group {
            switch icon {
            case .emoji(let emoji):
                Text(emoji)
                    .font(.title3)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
            case .picture:
                if let picture = model.spacePictures[spaceId] {
                    Image(uiImage: picture)
                        .resizable()
                        .scaledToFill()
                        .clipShape(RoundedRectangle(cornerRadius: size * 0.22, style: .continuous))
                } else {
                    glyph("Spaces/folder")
                        .task(id: spaceId) { await model.loadSpacePicture(spaceId) }
                }
            case .glyph:
                glyph(icon.asset ?? "Spaces/folder")
            }
        }
        .frame(width: size, height: size)
        .background(tiled ? (color ?? Palette.ink2) : .clear, in: RoundedRectangle(cornerRadius: size * 0.28, style: .continuous))
        .accessibilityHidden(true)
    }

    private func glyph(_ asset: String) -> some View {
        Image(asset)
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .foregroundStyle(tiled ? ink : (color ?? Palette.ink2))
            .padding(tiled ? size * 0.20 : 0)
    }
}
