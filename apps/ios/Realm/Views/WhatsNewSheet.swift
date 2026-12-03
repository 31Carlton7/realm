import SwiftUI
import UIKit

/// The notes this build ships with: what the What's new sheet lists.
struct ReleaseNotes {
    struct Feature: Hashable {
        let title: String
        let line: String
    }

    let version: String
    let date: DateComponents
    let lede: String
    let features: [Feature]

    static let current = ReleaseNotes(
        version: "3.0",
        date: DateComponents(year: 2026, month: 12, day: 3),
        lede: "Every step your agents take, easier to follow.",
        features: [
            Feature(title: "Results come to you", line: "Finished work waits on Home until you open it."),
            Feature(title: "Open any tool call", line: "Open a compact row to read the command output."),
            Feature(title: "See each sub-agent’s work", line: "Follow each sub-agent and open its transcript."),
            Feature(title: "Ultra effort for Claude", line: "Choose Ultra with Opus or Fable."),
            Feature(title: "See what you attached", line: "Check your files before sending a prompt."),
            Feature(title: "Find the right file", line: "Filter and sort documents for each space."),
        ])

    var dateText: String {
        guard let day = Calendar(identifier: .gregorian).date(from: date) else { return "" }
        return day.formatted(.dateTime.month(.wide).day().year())
    }
}

/// Once per app version: the sheet opens on the first launch of each version, and closing it marks
/// that version seen.
enum WhatsNew {
    static let seenKey = "whatsNewSeenVersion"
    static let changelog = URL(string: "https://realm.computer/changelog")!

    static var appVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
    }

    static func isUnseen(_ version: String, in defaults: UserDefaults = .standard) -> Bool {
        defaults.string(forKey: seenKey) != version
    }

    static func markSeen(_ version: String, in defaults: UserDefaults = .standard) {
        defaults.set(version, forKey: seenKey)
    }
}

/// What's new, ported from redesigns/56-whats-new.html at `?device=mobile`: the release picture with
/// the title and Watch the tour over it, then the version, a one-line lede, the features, and the
/// footer's changelog link and Continue.
struct WhatsNewSheet: View {
    var notes = ReleaseNotes.current
    let close: () -> Void
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(spacing: 0) {
            hero
            VStack(alignment: .leading, spacing: 0) {
                Text("Realm \(notes.version) · \(notes.dateText)")
                    .font(.caption)
                    .monospacedDigit()
                    .foregroundStyle(WhatsNewInk.ink2)
                Text(notes.lede)
                    .font(.subheadline)
                    .foregroundStyle(WhatsNewInk.ink2)
                    .padding(.top, Spacing.four)
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(Array(notes.features.enumerated()), id: \.element) { index, feature in
                            Text("\(Text(feature.title).fontWeight(.semibold).foregroundStyle(WhatsNewInk.ink)) \(feature.line)")
                                .font(.subheadline)
                                .foregroundStyle(WhatsNewInk.ink2)
                                .lineLimit(2)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(Spacing.eight)
                                .background(index.isMultiple(of: 2) ? WhatsNewInk.fill1 : .clear,
                                            in: RoundedRectangle(cornerRadius: Squircle.sm, style: .continuous))
                        }
                    }
                }
                .scrollBounceBehavior(.basedOnSize)
                .padding(.top, Spacing.sixteen)
                footer
            }
            .padding([.horizontal, .top], Spacing.sixteen)
        }
        .background(WhatsNewInk.ground)
        .presentationBackground(WhatsNewInk.ground)
        .presentationDetents([.large])
    }

    private var hero: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("What’s new in Realm \(notes.version)")
                .font(.title.bold())
                .tracking(-0.7)
                .foregroundStyle(.white)
                .accessibilityAddTraits(.isHeader)
                .padding(.top, Spacing.fortyEight)
            Button {
                openURL(WhatsNew.changelog)
            } label: {
                HStack(spacing: Spacing.eight) {
                    Image(systemName: "play.fill")
                        .font(.system(size: 14))
                        .frame(width: 16, height: 16)
                    Text("Watch the tour")
                        .font(.subheadline.weight(.medium))
                }
                .foregroundStyle(.white)
                .padding(.horizontal, Spacing.twelve)
                .frame(minHeight: 44)
                .background(WhatsNewInk.overMedia, in: Capsule())
            }
            .buttonStyle(.plain)
            .padding(.top, Spacing.twelve)
        }
        .padding(Spacing.twenty)
        .frame(maxWidth: .infinity, minHeight: 188, alignment: .bottomLeading)
        .fixedSize(horizontal: false, vertical: true)
        .background {
            // Stands in for the release picture until @launch's art ships.
            LinearGradient(colors: [Color(red: 0.13, green: 0.29, blue: 0.62), Color(red: 0.36, green: 0.42, blue: 0.86),
                                    Color(red: 0.93, green: 0.55, blue: 0.62)],
                           startPoint: .bottomLeading, endPoint: .topTrailing)
                .overlay {
                    LinearGradient(stops: [.init(color: WhatsNewInk.shade.opacity(0.82), location: 0),
                                           .init(color: WhatsNewInk.shade.opacity(0), location: 0.76)],
                                   startPoint: .bottom, endPoint: .top)
                }
                .accessibilityHidden(true)
        }
        .overlay(alignment: .bottomTrailing) {
            Image("RealmMarkShaded")
                .resizable()
                .scaledToFit()
                .frame(width: 28)
                .padding(Spacing.sixteen)
                .accessibilityHidden(true)
        }
        .overlay(alignment: .topTrailing) {
            Button(action: close) {
                Image(systemName: "xmark")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(.white)
                    .frame(width: 44, height: 44)
                    .background(WhatsNewInk.overMedia, in: RoundedRectangle(cornerRadius: Squircle.md, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close what’s new")
            .padding(Spacing.eight)
        }
    }

    private var footer: some View {
        HStack(spacing: Spacing.eight) {
            Link(destination: WhatsNew.changelog) {
                HStack(spacing: Spacing.eight) {
                    Text("See the full changelog")
                    Image(systemName: "arrow.up.right")
                        .font(.system(size: 11, weight: .medium))
                }
                .font(.footnote.weight(.medium))
                .foregroundStyle(WhatsNewInk.accentInk)
                .frame(minHeight: 44)
            }
            Spacer(minLength: 0)
            Button(action: close) {
                Text("Continue")
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(.white)
                    .padding(.horizontal, Spacing.sixteen)
                    .frame(minWidth: 91, minHeight: 44)
                    .background(WhatsNewInk.continueFill, in: RoundedRectangle(cornerRadius: Squircle.md, style: .continuous))
            }
            .buttonStyle(.plain)
        }
        .padding(.top, Spacing.eight)
        .padding(.bottom, Spacing.sixteen)
    }
}

/// The mockup draws `--sq-md` and `--sq-sm` as 1.6 × the radius with a superellipse corner; a
/// continuous corner at the base radius is the same shape.
private enum Squircle {
    static let md: CGFloat = 14
    static let sm: CGFloat = 10
}

/// The mockup's own values (redesigns/tokens.css), light and dark, for this sheet alone.
private enum WhatsNewInk {
    /// `--wn-ground`: ink at 3 % over the canvas.
    static let ground = pair(0xf8f8f8, 0x222325)
    static let ink = pair(0x1a1c1f, 0xf2f3f4)
    static let ink2 = pair(0x606163, 0xa5a8ad)
    static let accentInk = pair(0x2c67c5, 0x7ec0ff)
    /// `--fill-1`: ink at .04 light, .05 dark.
    static let fill1 = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark ? UIColor(rgb: 0xf2f3f4, alpha: 0.05) : UIColor(rgb: 0x1a1c1f, alpha: 0.04)
    })
    /// Continue: the accent fill mixed 86 % with black.
    static let continueFill = pair(0x3271d4, 0x0060b3)
    /// rgb(7 18 39): the shade over the picture, and the ground of what sits on it at .71.
    static let shade = Color(uiColor: UIColor(rgb: 0x071227))
    static let overMedia = shade.opacity(0.71)

    static func pair(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(uiColor: UIColor { traits in UIColor(rgb: traits.userInterfaceStyle == .dark ? dark : light) })
    }
}

private extension UIColor {
    convenience init(rgb: UInt32, alpha: CGFloat = 1) {
        self.init(red: CGFloat((rgb >> 16) & 0xff) / 255, green: CGFloat((rgb >> 8) & 0xff) / 255,
                  blue: CGFloat(rgb & 0xff) / 255, alpha: alpha)
    }
}
