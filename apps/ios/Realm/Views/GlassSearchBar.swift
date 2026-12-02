import RealmKit
import SwiftUI

struct GlassSearchBar<Actions: View>: View {
    let prompt: String
    @Binding var query: String
    var focusesFirst = false
    var close: (() -> Void)? = nil
    @ViewBuilder let actions: Actions
    @FocusState private var focused: Bool

    var body: some View {
        GlassEffectContainer(spacing: Spacing.four) {
            HStack(spacing: Spacing.eight) {
                HStack(spacing: Spacing.eight) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(Palette.ink2)
                        .accessibilityHidden(true)
                    TextField(prompt, text: $query, prompt: Text(prompt).foregroundStyle(Palette.ink3))
                        .focused($focused)
                        .submitLabel(.search)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .accessibilityAddTraits(.isSearchField)
                        .accessibilityIdentifier("search-field")
                        .onSubmit { focused = false }
                    if !query.isEmpty || close != nil {
                        Button(query.isEmpty ? "Close search" : "Clear text", systemImage: "xmark") {
                            if query.isEmpty {
                                focused = false
                                close?()
                            } else {
                                query = ""
                            }
                        }
                        .labelStyle(.iconOnly)
                        .touchTarget()
                        .padding(.trailing, -Spacing.eight)
                        .buttonStyle(.plain)
                        .foregroundStyle(Palette.ink2)
                    }
                }
                .padding(.horizontal, Spacing.twelve)
                .frame(minHeight: Spacing.fortyEight)
                .glassEffect()
                actions
            }
        }
        .padding(.horizontal, Spacing.sixteen)
        .padding(.vertical, Spacing.four)
        .task { if focusesFirst { focused = true } }
    }
}

struct SearchFilterButton<Options: View>: View {
    var active: Bool
    @ViewBuilder let options: Options
    @State private var shown = false

    var body: some View {
        Button { shown = true } label: {
            SearchControlIcon(symbol: "line.3.horizontal.decrease", active: active)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Filter")
        .accessibilityValue(active ? "Active" : "")
        .popover(isPresented: $shown, arrowEdge: .top) {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.four) {
                    Text("Filter").font(.headline).accessibilityAddTraits(.isHeader)
                        .padding(.horizontal, Spacing.twelve)
                    options
                }
                .frame(minWidth: 210, alignment: .leading)
                .padding(Spacing.twelve)
            }
            .scrollBounceBehavior(.basedOnSize)
            .frame(idealHeight: 250, maxHeight: 350)
            .presentationCompactAdaptation(.popover)
        }
    }
}

struct SearchFilterRow: View {
    let title: String
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.twelve) {
                Text(title)
                Spacer()
                if selected {
                    Image(systemName: "checkmark").foregroundStyle(Palette.accentInk).accessibilityHidden(true)
                }
            }
            .frame(minHeight: 44)
            .padding(.horizontal, Spacing.twelve)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

private struct SearchControlIcon: View {
    let symbol: String
    var active = false

    var body: some View {
        Image(systemName: symbol)
            .font(.body.weight(.medium))
            .foregroundStyle(active ? Palette.accentInk : Palette.ink)
            .frame(width: Spacing.fortyEight, height: Spacing.fortyEight)
            .glassEffect(.regular.interactive())
    }
}

protocol SearchSortOption: CaseIterable, Identifiable, Equatable, Sendable {
    var title: String { get }
}

struct SearchSortButton<Sort: SearchSortOption>: View where Sort.AllCases: RandomAccessCollection {
    @Binding var selection: Sort

    var body: some View {
        RealmMenu("Sort") {
            ForEach(Sort.allCases) { option in
                Toggle(option.title, isOn: $selection.isChosen(option))
            }
        } label: {
            SearchControlIcon(symbol: "arrow.up.arrow.down")
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Sort")
        .accessibilityValue(selection.title)
    }
}

enum SessionSearchFilter: String, CaseIterable, Identifiable {
    case all, needsYou, unread, pinned

    var id: Self { self }
    var title: String {
        switch self {
        case .all: "All sessions"
        case .needsYou: "Needs you"
        case .unread: "Unread"
        case .pinned: "Pinned"
        }
    }

    func includes(_ row: SessionRow) -> Bool {
        switch self {
        case .all: true
        case .needsYou: WorkSection(row: row) == .needsYou
        case .unread: row.unread
        case .pinned: row.pinned == true
        }
    }
}

enum SessionSearchSort: String, SearchSortOption {
    case relevance, newest, oldest

    var id: Self { self }
    var title: String {
        switch self {
        case .relevance: "Best match"
        case .newest: "Newest first"
        case .oldest: "Oldest first"
        }
    }

    func sorted(_ hits: [SearchHit]) -> [SearchHit] {
        switch self {
        case .relevance: hits
        case .newest: hits.stablySorted { $0.session.lastActivity > $1.session.lastActivity }
        case .oldest: hits.stablySorted { $0.session.lastActivity < $1.session.lastActivity }
        }
    }
}
