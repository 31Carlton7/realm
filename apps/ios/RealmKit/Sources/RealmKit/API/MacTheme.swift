import Foundation

/// `theme.get` and `theme.changed`: the theme the Mac wears in light and in dark, as its window paints it.
public struct MacTheme: Codable, Sendable, Equatable {
    /// One face: the palette's name (a built-in such as `gruvbox`, or an imported theme's id), its label,
    /// and the desktop's tokens (`--canvas`, `--ink` and the rest a phone draws) as `#rrggbb` or
    /// `#rrggbbaa`. A token the Mac could not send as a plain colour is missing.
    public struct Face: Codable, Sendable, Equatable {
        public let name: String
        public let label: String
        public let tokens: [String: String]

        public init(name: String, label: String, tokens: [String: String]) {
            self.name = name
            self.label = label
            self.tokens = tokens
        }
    }

    public let light: Face
    public let dark: Face

    public init(light: Face, dark: Face) {
        self.light = light
        self.dark = dark
    }
}
