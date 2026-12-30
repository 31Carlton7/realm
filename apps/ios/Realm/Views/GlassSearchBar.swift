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
                    Hugeicon("search")
                        .foregroundStyle(Theme.secondary)
                        .accessibilityHidden(true)
                    TextField(prompt, text: $query, prompt: Text(prompt).foregroundStyle(Theme.tertiary))
                        .focused($focused)
                        .submitLabel(.search)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .accessibilityAddTraits(.isSearchField)
                        .accessibilityIdentifier("search-field")
                        .onSubmit { focused = false }
                    if !query.isEmpty || close != nil {
                        Button(query.isEmpty ? "Close search" : "Clear text", hugeicon: "close") {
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
                        .foregroundStyle(Theme.secondary)
                    }
                }
                .padding(.horizontal, Spacing.twelve)
                .frame(minHeight: Spacing.fortyEight)
                // As Mail's and Music's field: the system's glass and nothing under or over it, so the
                // results bend through it as they scroll beneath, and it answers a touch.
                .glassEffect(.regular.interactive(), in: .capsule)
                actions
            }
        }
        // At the side margin of the cards under it, so the field and the rows share both edges.
        .padding(.horizontal, ListMargin.side)
        .padding(.vertical, Spacing.four)
        .task { if focusesFirst { focused = true } }
    }
}

extension View {
    /// A search field floating over the list under it, as Mail's and Music's: the list starts below the
    /// field, and its rows scroll on under the field's glass unblurred, so the glass bends them. In a bar
    /// above the list instead, the scroll edge's blur would fill the field's band and leave nothing to see.
    func searchFieldOver<Field: View>(_ shown: Bool = true, @ViewBuilder field: () -> Field) -> some View {
        modifier(SearchFieldOver(shown: shown, field: field()))
    }
}

private struct SearchFieldOver<Field: View>: ViewModifier {
    let shown: Bool
    let field: Field
    @State private var height: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .contentMargins(.top, shown ? height : 0, for: .scrollContent)
            .overlay(alignment: .top) {
                if shown {
                    field.onGeometryChange(for: CGFloat.self, of: \.size.height) { height = $0 }
                }
            }
    }
}

/// The side margin a list gives its rows and an inset-grouped list its cards: the window's minimum layout
/// margin, which the system sets by the phone's width.
enum ListMargin {
    @MainActor static var side: CGFloat {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        return windows.first?.rootViewController?.systemMinimumLayoutMargins.leading ?? Spacing.sixteen
    }
}

extension GlassSearchBar where Actions == EmptyView {
    init(prompt: String, query: Binding<String>) {
        self.init(prompt: prompt, query: query) { EmptyView() }
    }
}

/// Closes a search screen: a glass circle beside the field, as the filter and sort buttons are.
struct CloseSearchButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            SearchControlIcon(symbol: "close")
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Close search")
        .accessibilityIdentifier("search-close")
    }
}

struct SearchFilterButton<Options: View>: View {
    var active: Bool
    @ViewBuilder let options: Options
    @State private var shown = false

    var body: some View {
        Button { shown = true } label: {
            SearchControlIcon(symbol: "filter", active: active, marked: active)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Filter")
        .accessibilityValue(active ? "Active" : "")
        .popover(isPresented: $shown, arrowEdge: .top) {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.four) {
                    options
                }
                .frame(minWidth: 250, alignment: .leading)
                .padding(Spacing.twelve)
            }
            .scrollBounceBehavior(.basedOnSize)
            .frame(idealHeight: 580, maxHeight: 640)
            .presentationCompactAdaptation(.popover)
        }
    }
}

/// One group of a filter's choices under its quiet head, ruled off from the group before it.
struct SearchFilterSection<Rows: View>: View {
    let title: String
    var first = false
    @ViewBuilder let rows: Rows

    var body: some View {
        if !first {
            Divider().padding(.horizontal, Spacing.twelve).padding(.vertical, Spacing.four)
        }
        Text(title)
            .font(.subheadline)
            .foregroundStyle(Theme.secondary)
            .accessibilityAddTraits(.isHeader)
            .padding(.horizontal, Spacing.twelve)
            .padding(.top, Spacing.four)
        rows
    }
}

struct SearchFilterRow<Glyph: View>: View {
    let title: String
    let selected: Bool
    var count: Int? = nil
    let action: () -> Void
    @ViewBuilder let glyph: Glyph

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.twelve) {
                glyph
                    .frame(width: 24)
                    .foregroundStyle(Theme.secondary)
                    .accessibilityHidden(true)
                Text(title)
                    .lineLimit(1)
                Spacer()
                if let count {
                    Text("\(count)")
                        .font(.subheadline)
                        .monospacedDigit()
                        .foregroundStyle(Theme.secondary)
                }
                Hugeicon("check")
                    .foregroundStyle(Theme.accentText)
                    .opacity(selected ? 1 : 0)
                    .accessibilityHidden(true)
            }
            .frame(minHeight: 44)
            .padding(.horizontal, Spacing.twelve)
            .background(selected ? Fill.pill : .clear, in: RoundedRectangle(cornerRadius: Radius.well * 2, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityValue(count.map { "\($0)" } ?? "")
    }
}

extension SearchFilterRow where Glyph == EmptyView {
    init(title: String, selected: Bool, count: Int? = nil, action: @escaping () -> Void) {
        self.init(title: title, selected: selected, count: count, action: action) { EmptyView() }
    }
}

private struct SearchControlIcon: View {
    let symbol: String
    var active = false
    /// A dot at the top corner: something is chosen.
    var marked = false

    var body: some View {
        Hugeicon(symbol, .body)
            .foregroundStyle(active ? Theme.accentText : Theme.label)
            .frame(width: Spacing.fortyEight, height: Spacing.fortyEight)
            .overlay(alignment: .topTrailing) {
                if marked {
                    Circle().fill(Theme.accent).frame(width: 8, height: 8).padding(Spacing.eight)
                }
            }
            .glassEffect(.regular.interactive())
    }
}

protocol SearchSortOption: CaseIterable, Identifiable, Equatable, Sendable {
    var title: String { get }
}

struct SearchSortButton<Sort: SearchSortOption>: View {
    @Binding var selection: Sort
    var options = Array(Sort.allCases)

    var body: some View {
        RealmMenu("Sort") {
            Section(head: "Sort by") {
                ForEach(options) { option in
                    Toggle(option.title, isOn: $selection.isChosen(option))
                }
            }
        } label: {
            SearchControlIcon(symbol: "arrowUpDown")
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Sort")
        .accessibilityValue(selection.title)
    }
}

/// What a list of sessions is narrowed to: how it stands, its space and its engine. Each is one choice
/// or none, and choosing the chosen one again lets it go.
struct SessionSearchFilter: Equatable {
    var status: Status?
    var spaceId: String?
    var engine: String?

    enum Status: String, CaseIterable, Identifiable {
        case needsYou, working, unread, pinned

        var id: Self { self }
        var title: String {
            switch self {
            case .needsYou: "Needs you"
            case .working: "Working"
            case .unread: "Unread"
            case .pinned: "Pinned"
            }
        }
        var symbol: String {
            switch self {
            case .needsYou: "alert"
            case .working: "timer"
            case .unread: "bell"
            case .pinned: "pin"
            }
        }

        func includes(_ row: SessionRow) -> Bool {
            switch self {
            case .needsYou: WorkSection(row: row) == .needsYou
            case .working: WorkSection(row: row) == .working
            case .unread: row.unread
            case .pinned: row.pinned == true
            }
        }
    }

    var active: Bool { status != nil || spaceId != nil || engine != nil }

    func includes(_ row: SessionRow) -> Bool {
        (status?.includes(row) ?? true) && (spaceId.map { $0 == row.spaceId } ?? true) && (engine.map { $0 == row.agent } ?? true)
    }

    /// The engines these rows run on, each once, in the order first met, with the name it goes by.
    static func engines(_ rows: [SessionRow]) -> [(agent: String, name: String, mark: String?)] {
        var seen = Set<String>()
        return rows.compactMap { row in
            guard !row.agent.isEmpty, seen.insert(row.agent).inserted else { return nil }
            return (row.agent, row.agentDisplayName, row.agentMark)
        }
    }
}

/// The filter's choices for a list of sessions, each with how many rows it would leave.
struct SessionFilterOptions: View {
    @Binding var filter: SessionSearchFilter
    let rows: [SessionRow]
    var spaces: [Space] = []

    var body: some View {
        SearchFilterSection(title: "Status", first: true) {
            ForEach(SessionSearchFilter.Status.allCases) { status in
                row(status.title, chosen: filter.status == status, \.status, status) {
                    Hugeicon(status.symbol)
                }
            }
        }
        let present = Set(rows.map(\.spaceId))
        let listed = spaces.filter { present.contains($0.id) }
        if listed.count > 1 {
            SearchFilterSection(title: "Space") {
                ForEach(listed) { space in
                    row(space.name, chosen: filter.spaceId == space.id, \.spaceId, space.id) {
                        SpaceGlyph(space: space, size: 18, relativeTo: .body, tiled: true)
                    }
                }
            }
        }
        let engines = SessionSearchFilter.engines(rows)
        if engines.count > 1 {
            SearchFilterSection(title: "Engine") {
                ForEach(engines, id: \.agent) { engine in
                    row(engine.name, chosen: filter.engine == engine.agent, \.engine, engine.agent) {
                        AgentMark(kind: engine.agent, mark: engine.mark, colored: true, size: 18, relativeTo: .body)
                    }
                }
            }
        }
    }

    private func row<Value: Equatable, Glyph: View>(_ title: String, chosen: Bool, _ key: WritableKeyPath<SessionSearchFilter, Value?>,
                                                     _ value: Value, @ViewBuilder glyph: () -> Glyph) -> some View {
        var trial = filter
        trial[keyPath: key] = value
        let count = rows.filter(trial.includes).count
        return SearchFilterRow(title: title, selected: chosen, count: count, action: {
            filter[keyPath: key] = chosen ? nil : value
        }, glyph: glyph)
    }
}

enum SessionSearchSort: String, SearchSortOption {
    case relevance, newest, oldest, name

    var id: Self { self }
    var title: String {
        switch self {
        case .relevance: "Best match"
        case .newest: "Newest first"
        case .oldest: "Oldest first"
        case .name: "Name"
        }
    }

    func sorted(_ hits: [SearchHit]) -> [SearchHit] {
        sorted(hits, by: \.session)
    }

    func sorted<Item>(_ items: [Item], by row: (Item) -> SessionRow) -> [Item] {
        switch self {
        case .relevance: items
        case .newest: items.stablySorted { row($0).lastActivity > row($1).lastActivity }
        case .oldest: items.stablySorted { row($0).lastActivity < row($1).lastActivity }
        case .name: items.stablySorted { row($0).displayTitle.localizedStandardCompare(row($1).displayTitle) == .orderedAscending }
        }
    }
}
