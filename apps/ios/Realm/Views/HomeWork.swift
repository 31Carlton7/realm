import RealmKit
import SwiftUI

enum HomeOrder: String, CaseIterable, Identifiable {
    case forYou, activity, teammates

    var id: Self { self }

    var title: String {
        switch self {
        case .forYou: "For you"
        case .activity: "Activity"
        case .teammates: "Teammates first"
        }
    }
}

extension WorkSection {
    var title: String {
        switch self {
        case .needsYou: "Needs you"
        case .newResults: "New results"
        case .working: "Working"
        case .recent: "Recent"
        }
    }
}

extension Home {
    func workRows(choice: ProfileChoice, spaceId: String? = nil) -> [SessionRow] {
        let scope = Set(spaces.filter(choice.includes).map(\.id))
        return HomeListing.recent(self, choice: choice).merging(needsYou)
            .filter { scope.contains($0.spaceId) && (spaceId == nil || $0.spaceId == spaceId) }
            .filter { $0.teammateHome != true || WorkSection(row: $0) != .recent }
    }

    func workPreviews(choice: ProfileChoice) -> [WorkPreview] {
        if profileId == choice.profileId, let forYou {
            return forYou.filter { !$0.sessions.isEmpty }
        }
        let rows = workRows(choice: choice).stablySorted { $0.status != .error && $1.status == .error }
        let groups = Dictionary(grouping: rows, by: WorkSection.init(row:))
        return WorkSection.allCases.compactMap { section in
            groups[section].map { WorkPreview(section: section, count: $0.count, sessions: Array($0.prefix(2))) }
        }
    }

    func space(of row: SessionRow) -> Space? {
        spaces.first { $0.id == row.spaceId }
    }
}

struct HomeHeader: View {
    let home: Home?
    let work: Bool
    /// The 4.0 look: Search and You, with Settings behind You, as the tab bar took the dock's places.
    var tabbed = false
    let search: () -> Void
    @Binding var order: HomeOrder
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.eight) {
            if work {
                Text("Your work")
                    .font(.title.weight(.semibold))
                    .accessibilityAddTraits(.isHeader)
            } else {
                let choice = model.profileChoice
                let subtitle = MacLine(compact: typeSize.isAccessibilitySize)
                if let home, let profiles = home.profilesToSwitch {
                    RealmMenu("Profiles", hint: "Shows another profile's sessions") {
                        ProfileMenu(home: home, profiles: profiles, choice: choice)
                    } label: {
                        ProfileTitle(name: choice.title(in: home, plain: tabbed ? "Home" : "Sessions"), subtitle: subtitle)
                    }
                    .buttonStyle(.plain)
                    .accessibilityValue(model.macLine)
                    .accessibilityIdentifier("profile-switcher")
                } else {
                    VStack(alignment: .leading, spacing: Spacing.two) {
                        Text(choice.title(in: home, plain: tabbed ? "Home" : "Sessions"))
                            .font(.title.weight(.semibold))
                            .accessibilityAddTraits(.isHeader)
                        subtitle.font(.footnote).foregroundStyle(Theme.secondary)
                    }
                }
            }
            Spacer(minLength: 0)
            HStack(spacing: 0) {
                if !model.shownLinkStatus.isConnected, model.shownLinkStatus.kind != .connecting {
                    Button {
                        Task { await model.refresh() }
                    } label: {
                        Hugeicon("reload").touchTarget()
                    }
                    .accessibilityLabel("Reconnect")
                }
                Button(action: search) {
                    Hugeicon("search").touchTarget()
                }
                .accessibilityLabel("Search")
                .accessibilityIdentifier("search")
                if tabbed {
                    Button {
                        model.settingsShown = true
                    } label: {
                        Hugeicon("user").touchTarget()
                    }
                    .accessibilityLabel("You")
                    .accessibilityIdentifier("home-menu")
                } else if !work {
                    RealmMenu("Home options") {
                        ForEach(HomeOrder.allCases) { option in
                            Toggle(option.title, isOn: $order.isChosen(option))
                        }
                    } label: {
                        Hugeicon("more").touchTarget()
                    }
                    .accessibilityLabel("Home options")
                    .accessibilityIdentifier("home-options")
                }
            }
            .buttonStyle(.plain)
            .glassEffect(.regular.interactive())
        }
        .foregroundStyle(Theme.label)
        .padding(.horizontal, Spacing.twenty)
        .padding(.top, Spacing.eight)
    }
}

struct ProfileTitle<Subtitle: View>: View {
    let name: String
    let subtitle: Subtitle

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.two) {
            HStack(spacing: Spacing.six) {
                Text(name).font(.title.weight(.semibold)).foregroundStyle(Theme.label)
                Hugeicon("chevronDown", .footnote).foregroundStyle(Theme.secondary)
            }
            subtitle.font(.footnote).foregroundStyle(Theme.secondary)
        }
        .frame(minWidth: 120, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name)
    }
}

struct HomeSwitch: View {
    @Binding var showingWork: Bool

    var body: some View {
        HStack(spacing: Spacing.four) {
            tab("For you", work: false)
            tab("Work", work: true)
        }
        .padding(Spacing.four)
        .glassEffect()
        .padding(.horizontal, Spacing.twenty)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Home views")
    }

    private func tab(_ title: String, work: Bool) -> some View {
        let selected = work == showingWork
        return Button {
            showingWork = work
        } label: {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(selected ? Theme.accentText : Theme.secondary)
                .padding(.horizontal, Spacing.twelve)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(selected ? Fill.pill : .clear, in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(work ? "tab-work" : "tab-for-you")
    }
}

struct HomeDock: View {
    let canCompose: Bool
    var running = false
    let compose: () -> Void
    @Environment(AppModel.self) private var model

    var body: some View {
        GlassEffectContainer(spacing: Spacing.eight) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.eight) {
                    destinations
                    if canCompose { NewSessionButton(running: running, action: compose) }
                }
                VStack(spacing: Spacing.eight) {
                    if canCompose {
                        NewSessionButton(running: running, action: compose)
                            .frame(maxWidth: .infinity, alignment: .trailing)
                    }
                    destinations
                }
            }
        }
        .padding(.horizontal, Spacing.sixteen)
        .padding(.bottom, Spacing.four)
    }

    private var destinations: some View {
        HStack(spacing: 0) {
            item("Library", icon: "libraryBook", id: "place-library") { model.path.append(.library) }
            item("Team", icon: "team", id: "team") { model.path.append(.team) }
            item("Settings", icon: "settings", id: "home-menu") { model.settingsShown = true }
        }
        .padding(.horizontal, Spacing.four)
        .glassEffect()
    }

    private func item(_ title: String, icon: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: Spacing.two) {
                Hugeicon(icon, .body)
                Text(title).font(.caption)
            }
            .foregroundStyle(Theme.secondary)
            .frame(maxWidth: .infinity, minHeight: 60)
            .padding(.horizontal, Spacing.four)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityIdentifier(id)
    }
}

struct WorkSpaceControls: View {
    let spaces: [Space]
    @Binding var selected: String?
    @Binding var section: WorkSection?
    @Environment(AppModel.self) private var model

    var body: some View {
        let space = spaces.first { $0.id == selected }
        VStack(alignment: .leading, spacing: Spacing.eight) {
            HStack(spacing: Spacing.eight) {
                RealmMenu("Spaces") {
                    Toggle("All spaces", isOn: $selected.isChosen(nil))
                    ForEach(spaces) { space in
                        Toggle(space.name, isOn: $selected.isChosen(space.id))
                    }
                } label: {
                    HStack(spacing: Spacing.six) {
                        if let space {
                            SpaceGlyph(space: space, size: 18, tiled: true)
                        } else {
                            Hugeicon("layout")
                        }
                        Text(space?.name ?? "All spaces").lineLimit(1)
                        Hugeicon("chevronDown", .caption)
                    }
                    .font(.subheadline.weight(.medium))
                    .padding(.horizontal, Spacing.sixteen)
                    .frame(minHeight: 44)
                    .contentShape(Capsule())
                    .glassEffect(.regular.interactive())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(space?.name ?? "All spaces")
                .accessibilityIdentifier("work-spaces")

                if let section {
                    Button {
                        self.section = nil
                    } label: {
                        Label(section.title, hugeicon: "close")
                            .font(.footnote.weight(.medium))
                            .padding(.horizontal, Spacing.twelve)
                            .frame(minHeight: 44)
                            .glassEffect(.regular.interactive())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("work-section-filter")
                    .accessibilityHint("Shows all work")
                }
            }
            if let space {
                HStack(spacing: Spacing.sixteen) {
                    Button {
                        model.path.append(.documents(spaceId: space.id, dir: ""))
                    } label: {
                        Label("Documents", hugeicon: "folder").touchTarget()
                    }
                    Button {
                        model.path.append(.spaceTeam(space.id))
                    } label: {
                        Label("Team", hugeicon: "team").touchTarget()
                    }
                }
                .font(.subheadline)
                .foregroundStyle(Theme.accentText)
                .buttonStyle(.plain)
                .padding(.horizontal, Spacing.four)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Spacing.twenty)
    }
}

struct WorkSectionHead: View {
    let title: String
    var count: Int? = nil
    var seeAll: (() -> Void)? = nil

    var body: some View {
        HStack(spacing: Spacing.six) {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.label)
                .accessibilityAddTraits(.isHeader)
            if let count {
                Text(count, format: .number)
                    .font(.footnote)
                    .foregroundStyle(Theme.secondary)
            }
            Spacer(minLength: Spacing.four)
            if let seeAll {
                Button(action: seeAll) {
                    Text("See all")
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Theme.accentText)
                        .touchTarget()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("See all \(title)")
            }
        }
        .frame(minHeight: 44)
        .padding(.top, Spacing.eight)
        .homeRow()
    }
}

extension View {
    func homeRow() -> some View {
        listRowInsets(EdgeInsets(top: Spacing.two, leading: Spacing.twenty, bottom: Spacing.two, trailing: Spacing.twenty))
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
    }
}

struct HomeDither: View {
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        Ground.transcript.overlay(alignment: .top) {
            if !reduceTransparency {
                Canvas { context, size in
                    let grid: [[Double]] = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
                    var dots = Path()
                    for y in 0..<Int(size.height / 2) {
                        for x in 0..<Int(size.width / 2) {
                            let u = Double(x) * 2 / size.width
                            let v = Double(y) * 2 / size.height
                            let light = sin(u * 5 + v * 7) * 0.14 + 0.40
                            let strength = max(0, (light + v * 0.45) * (1 - v))
                            if (grid[y % 4][x % 4] + 0.5) / 16 < strength {
                                dots.addRect(CGRect(x: x * 2, y: y * 2, width: 1, height: 1))
                            }
                        }
                    }
                    context.fill(dots, with: .color(Theme.label.opacity(0.13)))
                }
                .frame(height: 370)
                .mask {
                    LinearGradient(colors: [.white, .white, .clear], startPoint: .top, endPoint: .bottom)
                }
            }
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

struct WorkRow: View {
    let row: SessionRow
    let space: Space?
    var born: Date? = nil
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let teammate = row.teammateId.flatMap { model.work.teammate($0) } ?? model.work.teammate(chat: row.id)
        let title: String = {
            guard let teammate else { return row.displayTitle }
            if row.teammateHome == true { return teammate.name }
            let prefix = "\(teammate.handle) - "
            return row.displayTitle.hasPrefix(prefix) ? String(row.displayTitle.dropFirst(prefix.count)) : row.displayTitle
        }()
        let section = WorkSection(row: row)
        let state = RowState(row) ?? (section == .needsYou ? .waiting : nil)
        let kind = row.teammateHome == true ? "Chat" : (row.teammateId == nil && row.scheduled != true ? "Session" : "Task")

        HStack(spacing: Spacing.twelve) {
            WorkTile(row: row, teammate: teammate, space: space)
            VStack(alignment: .leading, spacing: Spacing.four) {
                HStack(spacing: Spacing.six) {
                    Text(title)
                        .font(.body.weight(section == .newResults ? .semibold : .medium))
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                        .foregroundStyle(Theme.label)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if !typeSize.isAccessibilitySize, let state, section == .needsYou {
                        StateWord(state: state)
                            .layoutPriority(1)
                    } else if section == .newResults {
                        Circle().fill(Theme.accent).frame(width: 8, height: 8)
                            .springsIn(born: born)
                    }
                }

                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.four))
                    : AnyLayout(HStackLayout(spacing: Spacing.four))
                layout {
                    HStack(spacing: Spacing.four) {
                        if let space {
                            SpaceGlyph(space: space, size: 14, relativeTo: .footnote, tiled: true)
                        } else {
                            Hugeicon("folder")
                        }
                        Text(space?.name ?? (row.spaceName.isEmpty ? "Space" : row.spaceName))
                            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                    }
                    .layoutPriority(1)
                    if let computer = row.elsewhere {
                        ComputerName(computer: computer, dotted: !typeSize.isAccessibilitySize)
                    }
                    TimelineView(.periodic(from: .now, by: 30)) { context in
                        let age = section == .working ? "Now" : Ago.text(row.lastActivity, now: context.date)
                        let facts = [kind, row.teammateHome == true ? nil : teammate?.name, age].compactMap { $0 }
                        Text((typeSize.isAccessibilitySize ? "" : "· ") + facts.joined(separator: " · "))
                            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                    }
                }
                .font(.footnote)
                .foregroundStyle(Theme.secondary)

                if typeSize.isAccessibilitySize, let state, section == .needsYou {
                    StateWord(state: state)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, Spacing.twelve)
        .padding(.vertical, Spacing.twelve)
        .frame(minHeight: 64)
        .surface(radius: Radius.row)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([title, space?.name ?? row.spaceName, row.elsewhere.map { "On \($0.name)" }, kind, teammate?.name, state?.word,
                             section == .newResults ? "Unread" : nil, Ago.text(row.lastActivity, now: .now)]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", "))
        .accessibilityHint("Opens the session")
    }
}

/// A work card's leading tile: the teammate's mark with its space in the corner, or the engine's mark.
struct WorkTile: View {
    let row: SessionRow
    let teammate: Teammate?
    let space: Space?
    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 36

    var body: some View {
        if let teammate {
            TeammateSpaceMark(teammate: teammate, size: side, space: space)
        } else {
            AgentMark(kind: row.agent, mark: row.agentMark, colored: true, size: 20, relativeTo: .body)
                .foregroundStyle(row.agent == "codex" ? Palette.codex : Theme.secondary)
                .frame(width: side, height: side)
                .background(Fill.pill, in: Circle())
        }
    }
}

struct TeammateSpaceMark: View {
    let teammate: Teammate
    let size: CGFloat
    var space: Space? = nil
    @Environment(AppModel.self) private var model: AppModel?

    var body: some View {
        TeammateMark(icon: teammate.icon, size: size, lead: teammate.lead)
            .overlay(alignment: .bottomTrailing) {
                if let owningSpace = space ?? model?.store.home?.spaces.first(where: { $0.id == teammate.spaceId }) {
                    SpaceGlyph(space: owningSpace, size: 15, relativeTo: .caption, tiled: true)
                        .padding(2)
                        .background(Ground.transcript, in: RoundedRectangle(cornerRadius: Radius.well, style: .continuous))
                        .offset(x: 3, y: 3)
                }
            }
            .accessibilityHidden(true)
    }
}
