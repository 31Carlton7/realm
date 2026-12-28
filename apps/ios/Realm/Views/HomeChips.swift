import SwiftUI

/// Which of Home's sessions the list holds, as Manus's chips choose: all of them, only what waits on
/// the person, or only what they pinned.
enum HomeFilter: Hashable, CaseIterable {
    case all, needsYou, pinned

    var title: String {
        switch self {
        case .all: "All"
        case .needsYou: "Needs you"
        case .pinned: "Pinned"
        }
    }

    /// A chip's words with its count, where it has one: "Needs you 2".
    func words(count: Int?) -> String {
        guard let count, count > 0, self != .all else { return title }
        return "\(title) \(count)"
    }
}

/// The chips under Home's bar: All, then Needs you and Pinned while each holds anything, the chosen one
/// filled with ink as Manus fills it; and at the end, how the list is laid out. They grow with the text
/// at every size, and at the accessibility sizes they wrap onto rows instead of scrolling.
struct HomeChips: View {
    @Binding var filter: HomeFilter
    let needsYou: Int
    let pinned: Int
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @ScaledMetric(relativeTo: .subheadline) private var lineHeight: CGFloat = 20

    var body: some View {
        let counts: [HomeFilter: Int] = [.needsYou: needsYou, .pinned: pinned]
        let shown = HomeFilter.allCases.filter { $0 == .all || $0 == filter || (counts[$0] ?? 0) > 0 }
        HStack(alignment: .top, spacing: 8) {
            if dynamicTypeSize.isAccessibilitySize {
                ChipRows(spacing: 8) { chips(shown, counts: counts) }
                    .padding(.leading, 16)
            } else {
                ScrollView(.horizontal) {
                    HStack(spacing: 8) { chips(shown, counts: counts) }
                        .padding(.leading, 16)
                }
                .scrollIndicators(.hidden)
            }
            ViewOptionsMenu()
                .padding(.trailing, 8)
        }
        .padding(.vertical, 6)
        // On the ground, so no row reads through the chips; the list's soft edge fades out under them.
        .background(Ground.transcript)
        .sensoryFeedback(.selection, trigger: filter)
        // A chip whose sessions are gone leaves the list on All, never on an empty choice.
        .onChange(of: needsYou) { _, count in if count == 0, filter == .needsYou { filter = .all } }
        .onChange(of: pinned) { _, count in if count == 0, filter == .pinned { filter = .all } }
    }

    @ViewBuilder
    private func chips(_ shown: [HomeFilter], counts: [HomeFilter: Int]) -> some View {
        let shape = PillShape(oneLine: max(34, lineHeight + 14))
        ForEach(shown, id: \.self) { chip in
            let chosen = chip == filter
            Button {
                filter = chip
            } label: {
                Text(chip.words(count: counts[chip]))
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(chosen ? Theme.background : Theme.secondary)
                    .multilineTextAlignment(.leading)
                    .padding(.horizontal, Spacing.sixteen)
                    .padding(.vertical, Spacing.eight)
                    .frame(minHeight: 34)
                    .background(chosen ? Theme.label : Fill.pill, in: shape)
                    .contentShape(shape)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(chosen ? .isSelected : [])
        }
    }
}

/// New session, labelled, at the dock's trailing end: the one tinted glass control on Home. While work runs
/// on the Mac it glows in the accent, the app's heartbeat; the glow breathes a few times as work starts,
/// then holds.
struct NewSessionButton: View {
    var running = false
    let action: () -> Void
    @ScaledMetric(relativeTo: .body) private var height: CGFloat = 60

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.four) {
                Hugeicon("add", size: 19, relativeTo: .caption)
                Text("New session")
                    .font(.caption.weight(.semibold))
                    .lineLimit(1)
                    .fixedSize()
            }
            .foregroundStyle(Fill.onPrimary)
            .padding(.horizontal, Spacing.twelve)
            .frame(minWidth: 102, minHeight: height)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.tint(Theme.accentFill).interactive(), in: Capsule())
        .background {
            if running {
                Capsule()
                    .fill(Theme.accent)
                    .blur(radius: 12)
                    .opacity(0.6)
                    .breathing(when: true)
            }
        }
        .accessibilityLabel("New session")
        .accessibilityValue(running ? "Work is running" : "")
        .accessibilityIdentifier("new-session")
    }
}
