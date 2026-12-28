/// The theme the phone wears until its Mac sends one: Carlton's, the desktop's One in light and his
/// imported Atomize in dark. These are the desktop's own resolved tokens (`themeVars` in
/// packages/ui/src/themes.ts), so the phone paints with exactly what the Mac paints with. Changing the
/// phone's look is an edit to this file alone; `ThemeRole.token` says which token each role reads.
extension ThemeSet {
    static let standard = ThemeSet(light: ThemeFace(tokens: lightTokens), dark: ThemeFace(tokens: darkTokens, glassOpacity: 0.58))

    /// One, light.
    private static let lightTokens: [String: String] = [
        "--page": "oklch(0.968 0.002 0)",
        "--canvas": "oklch(0.985 0 0)",
        "--prompter-ground": "oklch(1 0 0)",
        "--fill-1": "oklch(0.35 0.0141 274.5 / 0.04)",
        "--fill-3": "oklch(0.35 0.0141 274.5 / 0.1)",
        "--line": "oklch(0.35 0.0141 274.5 / 0.08)",
        "--line-strong": "oklch(0.35 0.0141 274.5 / 0.14)",
        "--ink": "oklch(0.35 0.0141 274.5)",
        "--ink-2": "oklch(0.52 0.0141 274.5)",
        "--ink-3": "oklch(0.584 0.0141 274.5)",
        "--accent": "oklch(0.602 0.193 263.25)",
        "--accent-ink": "oklch(0.544 0.1834 263.25)",
        "--accent-tint": "oklch(0.959 0.0203 263.25)",
        "--on-accent": "oklch(1 0 0)",
        "--accent-fill": "oklch(0.55 0.193 263.25)",
        "--danger-fill": "oklch(0.563 0.1792 28.34)",
        "--on-danger": "oklch(1 0 0)",
        "--yellow": "oklch(0.54 0.138 76.2)",
        "--red": "oklch(0.639 0.1792 28.34)",
    ]

    /// Atomize, dark.
    private static let darkTokens: [String: String] = [
        "--page": "oklch(0.293 0.0157 264.3)",
        "--canvas": "oklch(0.315 0.0157 264.3)",
        "--prompter-ground": "oklch(0.344 0.0177 264.3)",
        "--fill-1": "oklch(0.762 0.0202 262.99 / 0.05)",
        "--fill-3": "oklch(0.762 0.0202 262.99 / 0.12)",
        "--line": "oklch(0.762 0.0202 262.99 / 0.08)",
        "--line-strong": "oklch(0.762 0.0202 262.99 / 0.16)",
        "--ink": "oklch(0.762 0.0202 262.99)",
        "--ink-2": "oklch(0.636 0.0202 262.99)",
        "--ink-3": "oklch(0.552 0.0202 262.99)",
        "--accent": "oklch(0.673 0.1425 261.84)",
        "--accent-ink": "oklch(0.715 0.0926 261.84)",
        "--accent-tint": "oklch(0.673 0.1425 261.84 / 0.15)",
        "--on-accent": "oklch(1 0 0)",
        "--accent-fill": "oklch(0.545 0.1425 261.84)",
        "--danger-fill": "oklch(0.564 0.1955 32.32)",
        "--on-danger": "oklch(1 0 0)",
        "--yellow": "oklch(0.826 0.0856 90)",
        "--red": "oklch(0.696 0.1955 32.32)",
    ]
}
