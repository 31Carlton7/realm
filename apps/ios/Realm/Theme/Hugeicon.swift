import SwiftUI

/// A Hugeicons glyph from the catalog's Icons folder, named as the Mac's Icon.tsx names it, in the ink of
/// the text beside it. Given a text style it takes that style's size; given none it takes the size of the
/// font it sits in, as a symbol does. Either way it grows with Dynamic Type, and its stroke, drawn for the
/// 14 to 18 pt rows and controls it sits in, scales with it.
/// A name the catalog does not hold is the SF Symbol of that name, for the few glyphs Hugeicons has no match
/// for (`Hugeicon.symbols`); the tests hold every name the app asks for to one or the other.
struct Hugeicon: View {
    let name: String
    private let inherits: Bool
    @ScaledMetric private var scaled: CGFloat
    @Environment(\.font) private var font
    @Environment(\.fontResolutionContext) private var fontContext

    init(_ name: String) {
        self.name = name
        inherits = true
        _scaled = ScaledMetric(wrappedValue: 17, relativeTo: .body)
    }

    init(_ name: String, _ style: Font.TextStyle) {
        self.init(name, size: Self.points(style), relativeTo: style)
    }

    init(_ name: String, size: CGFloat, relativeTo style: Font.TextStyle = .body) {
        self.name = name
        inherits = false
        _scaled = ScaledMetric(wrappedValue: size, relativeTo: style)
    }

    private var size: CGFloat {
        inherits ? (font ?? .body).resolve(in: fontContext).pointSize : scaled
    }

    /// The point size of a text style at the default Dynamic Type size.
    static func points(_ style: Font.TextStyle) -> CGFloat {
        switch style {
        case .largeTitle: 34
        case .title: 28
        case .title2: 22
        case .title3: 20
        case .headline, .body: 17
        case .callout: 16
        case .subheadline: 15
        case .footnote: 13
        case .caption: 12
        case .caption2: 11
        @unknown default: 17
        }
    }

    /// A glyph's drawing leaves a margin of two units in the 24 of its grid, so its frame is a little
    /// larger than the text it sits beside to show the same height.
    static let frame: CGFloat = 1.15

    /// The glyphs the catalog has no Hugeicons drawing for, kept as SF Symbols, and why:
    /// - progress.indicator: a working state's ring lights a segment at a time (`restingPulse`), which only
    ///   a symbol does.
    /// - circle, circle.fill: the empty ring of a choice not made, and the status dot; plain shapes.
    /// - apple.logo: Apple's own mark, for the commands that act on the Mac.
    /// - square.and.arrow.up: the system's share glyph, which a person looks for by its shape.
    /// - qrcode.viewfinder: scanning a pairing code; Hugeicons draws no scanner.
    static let symbols: Set<String> = ["progress.indicator", "circle", "circle.fill", "apple.logo", "square.and.arrow.up", "qrcode.viewfinder"]

    /// The frame, in whole points, so a row of them does not land between pixels.
    private var side: CGFloat { (size * Self.frame).rounded() }

    var body: some View {
        if Self.symbols.contains(name) {
            Image(systemName: name)
                .font(.system(size: size))
                .frame(width: side, height: side)
        } else {
            Image("Icons/\(name)")
                .renderingMode(.template)
                .resizable()
                .scaledToFit()
                .frame(width: side, height: side)
                .accessibilityHidden(true)
        }
    }
}

extension Label where Title == Text, Icon == Image {
    /// A label whose icon is a Hugeicons glyph, in the form a menu draws: a menu shows only an `Image`.
    init(_ title: String, hugeicon name: String) {
        if Hugeicon.symbols.contains(name) {
            self.init(title, systemImage: name)
        } else {
            self.init(title, image: "Icons/\(name)")
        }
    }
}

extension Button where Label == SwiftUI.Label<Text, Image> {
    init(_ title: String, hugeicon name: String, role: ButtonRole? = nil, action: @escaping () -> Void) {
        self.init(role: role, action: action) { SwiftUI.Label(title, hugeicon: name) }
    }
}

extension Hugeicon {
    /// The glyph as a plain `Image`, the one thing a system menu draws as an item's icon.
    static func image(_ name: String) -> Image {
        symbols.contains(name) ? Image(systemName: name) : Image("Icons/\(name)")
    }

    /// The glyph as a character in a line of text, in the text's ink, the height of its style's line. A
    /// resizable `Image` cannot go in a `Text`, so the drawing is made at the size the style has now.
    static func inline(_ name: String, _ style: UIFont.TextStyle = .body) -> Text {
        let points = UIFont.preferredFont(forTextStyle: style).pointSize
        if symbols.contains(name) { return Text(Image(systemName: name)) }
        guard let image = UIImage(named: "Icons/\(name)") else { return Text("") }
        let side = points * frame
        let drawn = UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in
            image.draw(in: CGRect(x: 0, y: 0, width: side, height: side))
        }
        return Text(Image(uiImage: drawn.withRenderingMode(.alwaysTemplate)))
    }
}
