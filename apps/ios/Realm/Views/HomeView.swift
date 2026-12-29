import RealmKit
import SwiftUI

struct HomeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(ListOptions.Key.style) private var style = ListOptions().style
    @AppStorage(ListOptions.Key.spaceOrder) private var spaceOrder = ListOptions().spaceOrder
    @AppStorage(ListOptions.Key.needsYouFirst) private var needsYouFirst = ListOptions().needsYouFirst
    @State private var query = ""
    @State private var searching = false
    /// What the Mac's search last found, while the words in the field are enough to send.
    @State private var found: FoundSessions?
    @State private var filter = HomeFilter.all
    @State private var newSessionShown = false
    @State private var workSpace: String?
    @State private var workSection: WorkSection?
    @State private var workPage = SpacePages()
    @State private var workRequest: WorkRequest?
    @State private var workLoad: UUID?
    @State private var workProblem: String?
    @State private var searchFilter = SessionSearchFilter()
    @State private var searchSort = SessionSearchSort.relevance
    @AppStorage("home.order") private var order = HomeOrder.forYou
    @AppStorage(ThemeStore.classicKey, store: ThemeStore.defaults) private var classic = false
    @AppStorage(RecentSearches.key) private var recentSearches = ""
    @State private var arrivals = Arrivals()
    /// The moment By day reckons its days from, moved on at midnight and on coming back to the app.
    @State private var now = Date()

    /// Between a section's last row and the next head: a little more than between its own rows.
    static let sectionSpacing: CGFloat = 12

    /// Where the list opens: its top, but its foot for the demo's scrolled screenshots.
    #if DEBUG
    private static var openingAnchor: UnitPoint? { Demo.scrolled ? .bottom : nil }
    #else
    private static let openingAnchor: UnitPoint? = nil
    #endif


    var body: some View {
        @Bindable var model = model
        let home = model.store.home.map { model.rowEdits.applied(to: $0) }
        let choice = model.profileChoice
        let spaces = home?.spaces.filter(choice.includes) ?? []
        let space = spaces.first { $0.id == workSpace }
        let team = home.map { TeamListing.teammates(model.work.teammates ?? [], in: $0, choice: choice) } ?? []
        let unsent = UnsentSession.list(outbox: model.store.outbox, home: home, connected: model.isConnected)
        let request = WorkRequest(choice: choice, spaceId: space?.id, section: workSection, generation: model.channelGeneration)
        // With nothing typed, the filter narrows the sessions the phone already holds.
        let typed = !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let held = home.map { FoundSessions(query: "", hits: $0.workRows(choice: choice).map { SearchHit(session: $0, title: nil, message: nil) },
                                            localOnly: true) }
        let scoped = (typed ? found : held).flatMap { result -> FoundSessions? in
            guard !typed || result.query == SearchQuery.sent(query) else { return nil }
            let hits = result.hits.filter {
                let row = $0.session
                return !model.workTabShown ||
                    ((space == nil || row.spaceId == space?.id) && (workSection == nil || WorkSection(row: row) == workSection))
            }
            return FoundSessions(query: result.query, hits: hits, localOnly: result.localOnly)
        }
        let matches = (typed || searchFilter.active ? scoped : nil).map {
            FoundSessions(query: $0.query, hits: searchSort.sorted($0.hits.filter { searchFilter.includes($0.session) }), localOnly: $0.localOnly)
        }

        List {
            if let home {
                if searching {
                    if !typed || !classic {
                        RecentSearchesSection(recent: RecentSearches.list(recentSearches)) { query = $0 }
                    }
                    if let matches {
                        SearchHitsSection(found: matches, home: home, chats: !classic)
                    } else if let words = SearchQuery.sent(query), !words.isEmpty {
                        ProgressView().frame(maxWidth: .infinity).homeRow()
                    }
                    if !classic, let words = SearchQuery.sent(query), !words.isEmpty {
                        SearchPlacesSections(words: words, spaces: spaces, teammates: model.work.teammates ?? [])
                    }
                } else if model.workTabShown {
                    workSections(home: home, choice: choice, space: space)
                    if workRequest == request, workPage.more, model.isConnected {
                        Button("Load more") { Task { await loadWork(request, next: true) } }
                            .disabled(workLoad != nil)
                            .touchTarget()
                            .homeRow()
                    }
                    if let workProblem {
                        Text(workProblem).font(.footnote).foregroundStyle(Theme.secondary).homeRow()
                    }
                } else if order == .forYou {
                    let previews = home.workPreviews(choice: choice)
                    let priority = previews.filter { $0.section != .recent }
                    let sections = priority.isEmpty ? previews : priority
                    if !unsent.isEmpty { unsentSection(unsent) }
                    ForEach(sections, id: \.section) { preview in
                        WorkSectionHead(title: preview.section.title, count: preview.count, seeAll: preview.count > preview.sessions.count ? {
                            workSpace = nil
                            workSection = preview.section
                            model.workTabShown = true
                        } : nil)
                        ForEach(preview.sessions) { row in
                            SessionLink(row: row, space: home.space(of: row), workCard: true,
                                        born: preview.section == .newResults ? arrivals.births[row.id] : nil)
                        }
                    }
                    ForEach(HomeListing.otherProfiles(home, choice: choice)) { waiting in
                        ElsewhereRow(waiting: waiting)
                    }
                    if sections.isEmpty, unsent.isEmpty {
                        EmptyState(choice.emptyWords(in: home), icon: "chat",
                                   description: "Sessions from your Mac appear here.").homeRow()
                    }
                } else {
                    let options = ListOptions(style: style, spaceOrder: spaceOrder, needsYouFirst: needsYouFirst)
                    let listing = HomeListing(home: home, choice: choice, options: options, now: now,
                                              teamChats: Set(team.compactMap(\.chatId)))
                    legacySections(home: home, listing: listing, team: team, choice: choice, unsent: unsent)
                }
            } else if model.shownLinkStatus.kind == .connecting || model.isConnected {
                LoadingSections()
            }
        }
        .listStyle(.plain)
        .listSectionSpacing(Self.sectionSpacing)
        .scrollContentBackground(.hidden)
        .background {
            // Search's rows pass under its field: no dotted band of its own behind the glass.
            if searching { Ground.transcript.ignoresSafeArea() } else { HomeDither() }
        }
        .scrollEdgeEffectStyle(.soft, for: .all)
        .defaultScrollAnchor(Self.openingAnchor)
        .defaultScrollAnchor(Self.openingAnchor, for: .sizeChanges)
        #if DEBUG
        .demoScrolledUnderSearch(to: searching ? matches?.hits.dropFirst(2).first?.id : nil)
        #endif
        .id(HomeListIdentity(choice: choice, work: model.workTabShown, space: space?.id, section: workSection, searching: searching))
        .safeAreaBar(edge: .top, spacing: 0) {
            if !searching {
                VStack(alignment: .leading, spacing: Spacing.eight) {
                    HomeHeader(home: home, work: model.workTabShown, tabbed: !classic, search: { searching = true }, order: $order)
                    HomeSwitch(showingWork: $model.workTabShown)
                    if model.workTabShown, home != nil {
                        WorkSpaceControls(spaces: spaces, selected: $workSpace, section: $workSection)
                    } else if order != .forYou, let home {
                        let listing = HomeListing(home: home, choice: choice)
                        HomeChips(filter: $filter, needsYou: listing.needsYou.count, pinned: listing.pinned.count)
                    }
                }
                .padding(.bottom, Spacing.four)
            }
        }
        .searchFieldOver(searching) {
            sessionSearch(rows: scoped?.hits.map(\.session) ?? [], spaces: spaces)
        }
        .safeAreaBar(edge: .bottom, spacing: 0) {
            // In the 4.0 look the tab bar and new chat stand in for the dock.
            if !searching, classic {
                let running = model.isConnected && home?.workPreviews(choice: choice).contains { $0.section == .working } == true
                HomeDock(canCompose: model.agentList != nil, running: running) { newSessionShown = true }
            }
        }
        .overlay {
            if home == nil, model.shownLinkStatus.kind != .connecting, !model.isConnected {
                FirstLoad()
            } else if let matches, matches.hits.isEmpty, matches.query.isEmpty {
                EmptyState("No matching sessions", icon: "search", description: "Choose another filter.")
            } else if let matches, matches.hits.isEmpty {
                NoResults(query: matches.query, why: matches.localOnly
                          ? NoResults.words(style: .mostRecent, pages: home?.profiles != nil) : NoResults.macWords)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .onAppear {
            if model.todaySearching { searching = true }
            #if DEBUG
            if let words = Demo.searchWords {
                searching = true
                query = words
            }
            #endif
        }
        .onChange(of: searching) { if !searching { model.todaySearching = false } }
        .onChange(of: model.path.count) { before, after in
            if searching, after > before { recentSearches = RecentSearches.adding(query, to: recentSearches) }
        }
        .onChange(of: model.workTabShown) {
            query = ""
            searching = false
        }
        .onChange(of: choice) {
            workSpace = nil
            workSection = nil
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)) { _ in now = Date() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { now = Date() } }
        .task(id: model.workTabShown ? request : nil) {
            guard model.workTabShown, workRequest != request || !workPage.loaded else { return }
            workRequest = request
            workPage = SpacePages()
            workProblem = nil
            await loadWork(request)
        }
        .onChange(of: home.map { Arrivals.results(in: $0, choice: choice) }, initial: true) { _, results in
            if let results { arrivals.note(results, in: choice) }
        }
        .onChange(of: home?.forYou) {
            if model.workTabShown, workPage.loaded {
                Task { await loadWork(request, refresh: true) }
            }
        }
        .task(id: SearchAsk(query: SearchQuery.sent(query), choice: choice)) {
            guard let words = SearchQuery.sent(query) else {
                found = nil
                return
            }
            try? await Task.sleep(for: FoundSessions.restsFor)
            guard !Task.isCancelled else { return }
            let hits = await model.search(words)
            guard !Task.isCancelled else { return }
            if let hits {
                found = FoundSessions(query: words, hits: hits)
            } else {
                let local = home?.workRows(choice: choice).filter { $0.matches(words) } ?? []
                found = FoundSessions(query: words, hits: local.map { SearchHit(session: $0, title: nil, message: nil) }, localOnly: true)
            }
        }
        .refreshable {
            await model.refresh()
            if model.workTabShown { await loadWork(request, refresh: true) }
        }
        .sheet(isPresented: $model.settingsShown) {
            SettingsSheet()
        }
        .sheet(isPresented: $newSessionShown) {
            NewSessionSheet(preferredSpaceId: model.workTabShown ? space?.id : nil, choosesSpaceFirst: model.sharedNewSession == nil)
        }
        .onChange(of: model.sharedNewSession, initial: true) { _, shared in
            if shared != nil { newSessionShown = true }
        }
    }

    @ViewBuilder
    private func sessionSearch(rows: [SessionRow], spaces: [Space]) -> some View {
        let close = {
            recentSearches = RecentSearches.adding(query, to: recentSearches)
            searching = false
            query = ""
        }
        if !classic {
            // The 4.0 search screen: the field clears, and a button beside it closes.
            GlassSearchBar(prompt: "Search", query: $query, focusesFirst: true) {
                CloseSearchButton(action: close)
            }
        } else {
            classicSearch(rows: rows, spaces: spaces, close: close)
        }
    }

    private func classicSearch(rows: [SessionRow], spaces: [Space], close: @escaping () -> Void) -> some View {
        GlassSearchBar(prompt: "Search sessions", query: $query, focusesFirst: true, close: close) {
            SearchFilterButton(active: searchFilter.active) {
                SessionFilterOptions(filter: $searchFilter, rows: rows, spaces: spaces)
            }
            SearchSortButton(selection: $searchSort)
        }
    }

    @ViewBuilder
    private func workSections(home: Home, choice: ProfileChoice, space: Space?) -> some View {
        let current = workRequest?.choice == choice && workRequest?.spaceId == space?.id && workRequest?.section == workSection
        let rows = current && workPage.loaded ? model.rowEdits.applied(to: workPage.rows)
            : home.workRows(choice: choice, spaceId: space?.id)
        let groups = Dictionary(grouping: rows, by: WorkSection.init(row:))
        ForEach(WorkSection.allCases, id: \.self) { section in
            if (workSection == nil || workSection == section), let rows = groups[section], !rows.isEmpty {
                WorkSectionHead(title: section.title)
                ForEach(rows) { row in
                    SessionLink(row: row, space: home.space(of: row), workCard: true)
                }
            }
        }
        if rows.isEmpty, current && workPage.loaded || !model.isConnected {
            EmptyState("No sessions here", icon: "chat", description: "Choose another space or section.").homeRow()
        } else if rows.isEmpty, workProblem == nil {
            ProgressView().frame(maxWidth: .infinity).homeRow()
        }
    }

    private func loadWork(_ request: WorkRequest, next: Bool = false, refresh: Bool = false) async {
        guard (!next || workLoad == nil), let api = model.api, model.isConnected else { return }
        let load = UUID()
        workLoad = load
        defer { if workLoad == load { workLoad = nil } }
        do {
            let page = try await api.workSessions(profileId: request.choice.profileId, spaceId: request.spaceId,
                                                  section: request.section, offset: next ? workPage.offset : 0)
            guard !Task.isCancelled, workLoad == load, workRequest == request else { return }
            if next {
                workPage.append(page)
            } else if refresh, workPage.offset > page.sessions.count, page.more {
                workPage.refresh(with: page.sessions)
            } else {
                workPage.start(page)
            }
            workProblem = nil
        } catch is CancellationError {
        } catch ChannelError.rpc(let refusal) where refusal.code == "METHOD_NOT_FOUND" {
            if workLoad == load, workRequest == request {
                workProblem = "Update Realm on your Mac to see every session here."
            }
        } catch {
            if !Task.isCancelled, workLoad == load, workRequest == request { workProblem = AppModel.describe(error) }
        }
    }

    @ViewBuilder
    private func unsentSection(_ unsent: [UnsentSession]) -> some View {
        WorkSectionHead(title: "Unsent")
        ForEach(unsent) { UnsentRow(session: $0) }
    }

    @ViewBuilder
    private func legacySections(home: Home, listing: HomeListing, team: [Teammate], choice: ProfileChoice,
                                unsent: [UnsentSession]) -> some View {
        let pages = home.profiles != nil
        if order == .teammates {
            TeamRow(teammates: TeamListing.row(team, in: home, choice: choice))
        }
        ForEach(listing.elsewhere) { waiting in
            ElsewhereRow(waiting: waiting)
        }
        if filter == .all {
            WorkHeadLines(searching: listing.isFiltered)
            if !listing.isFiltered, !model.work.unsupported {
                HomePlaces()
            }
        }
        if !listing.needsYou.isEmpty, filter != .pinned {
            Section {
                // A session that needs you is listed in its space too: each row has its
                // section's identity, or the list draws one of the two as a hole.
                ForEach(listing.needsYou, id: \.needsYouKey) { row in
                    SessionLink(row: row, space: listing.space(of: row))
                }
            } header: {
                SectionHead(title: "Needs you") { EmptyView() }
            }
        }
        if !listing.pinned.isEmpty, filter != .needsYou {
            Section {
                ForEach(listing.pinned, id: \.pinnedKey) { row in
                    SessionLink(row: row, space: listing.space(of: row))
                }
            } header: {
                SectionHead(title: "Pinned") {
                    Hugeicon("pin").foregroundStyle(Theme.secondary)
                }
            }
        }
        if !unsent.isEmpty, !listing.isFiltered, filter == .all {
            Section {
                ForEach(unsent) { session in
                    UnsentRow(session: session)
                }
            } header: {
                SectionHead(title: "Unsent") {
                    Hugeicon("arrowUp").foregroundStyle(Theme.secondary)
                }
            }
        }
        if filter == .all, !listing.isFiltered {
            let archived = TeamListing.teammates(model.work.archivedTeammates, in: home, choice: choice)
            if !team.isEmpty || !archived.isEmpty {
                TeamSection(count: team.count, spaceId: (team.first ?? archived.first)?.spaceId, archived: archived)
            }
        }
        ForEach(filter == .all ? listing.sections : []) { section in
            Section {
                ForEach(section.rows) { row in
                    SessionLink(row: row, space: listing.space(of: row))
                }
                if case .space(let space) = section.head, let footer = SpaceFooter(section, pages: pages) {
                    SpaceFooterRow(footer: footer, spaceName: space.name)
                }
            } header: {
                ListSectionHead(section: section, opensSpace: pages)
            }
        }
    }
}

/// The rows that came into New results while Home was open, and when, so each lands on a spring with
/// one soft tap. What was there when Home first had its list, or when another profile was chosen, was
/// already there and does not arrive.
struct Arrivals {
    private(set) var births: [String: Date] = [:]
    private var seen: Set<String>?
    private var scope: ProfileChoice?

    static func results(in home: Home, choice: ProfileChoice) -> [String] {
        home.workPreviews(choice: choice).first { $0.section == .newResults }?.sessions.map(\.id) ?? []
    }

    mutating func note(_ results: [String], in choice: ProfileChoice, now: Date = Date()) {
        if let seen, scope == choice {
            for id in results where !seen.contains(id) { births[id] = now }
        }
        seen = Set(results)
        scope = choice
    }
}

private struct HomeListIdentity: Hashable {
    let choice: ProfileChoice
    let work: Bool
    let space: String?
    let section: WorkSection?
    let searching: Bool
}

private struct WorkRequest: Equatable {
    let choice: ProfileChoice
    let spaceId: String?
    let section: WorkSection?
    let generation: Int
}

/// The line under Home's title: the link's live dot, then the Mac and its state in words —
/// "MacBook Pro · Asleep since 10:42", and when what is listed is this iPhone's copy, how old it is.
/// At the accessibility sizes it is the state alone, the part that changes what the list means.
struct MacLine: View {
    let compact: Bool
    @Environment(AppModel.self) private var model

    var body: some View {
        let status = model.shownLinkStatus
        HStack(alignment: .top, spacing: Spacing.four) {
            LinkDot(connected: status.isConnected)
            Text(Self.words(model: model, compact: compact))
        }
    }

    @MainActor
    static func words(model: AppModel, compact: Bool) -> String {
        let status = model.shownLinkStatus
        var words = compact ? status.words : model.macLine
        if !status.isConnected, let savedAt = model.store.homeSavedAt {
            let updated = "Updated \(LinkStatus.moment(savedAt, now: Date(), calendar: .current, locale: .current))"
            words = compact ? updated : "\(status.words) · \(updated)"
        }
        return words
    }

    /// Today's line under its title: how many computers are on while the Mac is, else the Mac's name and
    /// where it is.
    @MainActor
    static func todayWords(model: AppModel) -> String {
        model.shownLinkStatus.isConnected ? onWords(model.store.home?.computersOn) : words(model: model, compact: false)
    }

    /// "Your Mac is on" for the Mac alone, or a Mac that does not count; "3 computers are on" with others.
    static func onWords(_ computersOn: Int?) -> String {
        guard let computersOn, computersOn > 1 else { return "Your Mac is on" }
        return "\(computersOn) computers are on"
    }
}

extension SessionRow {
    /// A Needs-you row's identity, apart from the same session's row in its space.
    var needsYouKey: String { "needs-you/\(id)" }

    var displayTitle: String { title.isEmpty ? "Untitled session" : title }

    /// A turn is under way, or waits on the person: Stop has something to stop.
    var isWorking: Bool { status.isWorking }
}

extension SessionStatus {
    var isWorking: Bool { self == .running || self == .waiting }
}

/// What a row says about its session, at the end of its first line: the state a person would act on
/// or want to know, as a glyph and a word in its tone. A session at rest says nothing, and its row
/// shows how long ago it moved instead. A lead whose sub-agent waits on a request says so, as the
/// desktop's sidebar does, ahead of its own turn working.
enum RowState: Equatable {
    case waiting, working, failed, done
    /// Its sub-agents' requests, said in words: "1 sub-agent needs you".
    case subagentsWaiting(String)

    init?(_ row: SessionRow) {
        if row.status != .waiting, row.status != .error, let subagents = RowSubagents(row), subagents.waiting > 0 {
            self = .subagentsWaiting(subagents.words)
            return
        }
        switch row.status {
        case .waiting: self = .waiting
        case .running, .moving: self = .working
        case .error: self = .failed
        // A turn that finished while the person was away, and has not been read.
        case .idle where row.unread: self = .done
        case .idle, .ended, .other: return nil
        }
    }

    var word: String {
        switch self {
        case .waiting: "Waiting on you"
        case .working: "Working"
        case .failed: "Failed"
        case .done: "Done"
        case .subagentsWaiting(let words): words
        }
    }

    var symbol: String {
        switch self {
        case .waiting, .subagentsWaiting: "alertCircle"
        case .working: "progress.indicator"
        case .failed: "alertCircle"
        case .done: "checkCircle"
        }
    }

    var tone: Tone {
        switch self {
        case .waiting, .subagentsWaiting: .waiting
        case .working: .working
        case .failed: .failed
        case .done: .done
        }
    }
}

/// A section's name in sentence case beside its glyph, at the list's head rung. A plain list pins its
/// heads, so a head stands on the list's own ground from edge to edge: the rows scrolling under it
/// go out of sight rather than showing through its words.
struct SectionHead<Glyph: View>: View {
    let title: String
    /// The head opens what it names, and a chevron after the name says so.
    var opens = false
    @ViewBuilder let glyph: Glyph

    var body: some View {
        HStack(spacing: Spacing.eight) {
            glyph
                .accessibilityHidden(true)
            Text(title)
                .lineLimit(2)
                .accessibilityAddTraits(.isHeader)
            if opens {
                Hugeicon("chevronRight", .footnote)
                    .foregroundStyle(Theme.tertiary)
                    .accessibilityHidden(true)
            }
        }
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(Theme.label)
        .textCase(nil)
        .padding(.horizontal, 16)
        .padding(.top, Spacing.sixteen)
        .padding(.bottom, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .pinnedOnGround()
        .listRowInsets(EdgeInsets())
    }
}

/// The head of a section after Needs you. A space's opens its page where the Mac pages a space's
/// sessions, with the chevron that says so; a day's and Most recent's only name what is under them.
struct ListSectionHead: View {
    let section: ListSection
    let opensSpace: Bool

    var body: some View {
        switch section.head {
        case .space(let space):
            if opensSpace {
                NavigationLink(value: Route.space(space.id)) {
                    // The whole head is pressed, not only its words: it is a row's width to a finger,
                    // as it is to VoiceOver.
                    SectionHead(title: space.name, opens: true) { SpaceGlyph(space: space, tiled: true) }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .listRowInsets(EdgeInsets())
                .accessibilityAddTraits(.isHeader)
                .accessibilityHint("Shows all of its sessions")
            } else {
                SectionHead(title: space.name) { SpaceGlyph(space: space, tiled: true) }
            }
        case .day(let day):
            // A glyph like every other head's, so the heads' words start together.
            SectionHead(title: day.title) {
                Hugeicon("calendar").foregroundStyle(Theme.secondary)
            }
        case .recent:
            SectionHead(title: "Recent") {
                Hugeicon("clock").foregroundStyle(Theme.secondary)
            }
        }
    }
}

/// Under a space's rows, when the Mac holds more of its sessions: the way to all of them where the
/// Mac pages them, else how many more it has. Nothing in a search, which lists only what matched.
enum SpaceFooter: Equatable {
    case showAll(spaceId: String, count: Int)
    case more(Int)

    init?(_ section: ListSection, pages: Bool) {
        guard case .space(let space) = section.head, section.more > 0 else { return nil }
        self = pages ? .showAll(spaceId: space.id, count: section.rows.count + section.more) : .more(section.more)
    }

    var words: String {
        switch self {
        case .showAll(_, let count): "Show all \(count)"
        case .more(let count): "\(count) more on your Mac"
        }
    }
}

/// A line of the list rather than its footer, which a plain list paints in the system's own ground
/// instead of Realm's.
private struct SpaceFooterRow: View {
    let footer: SpaceFooter
    let spaceName: String

    var body: some View {
        Group {
            switch footer {
            case .showAll(let spaceId, let count):
                NavigationLink(value: Route.space(spaceId)) {
                    Text(footer.words)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Theme.secondary)
                }
                .accessibilityLabel("Show all \(count) sessions in \(spaceName)")
            case .more:
                Text(footer.words)
                    .font(.footnote)
                    .foregroundStyle(Theme.secondary)
            }
        }
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden, edges: .bottom)
    }
}

/// At the head of the list, what needs the person in a profile Home is not showing, a press from
/// being shown: one line for each such profile.
struct ElsewhereRow: View {
    let waiting: ProfileWaiting
    @Environment(AppModel.self) private var model

    var body: some View {
        HeadLine(symbol: "alertCircle", tone: Tone.waiting.agentColor, words: waiting.words) {
            model.choose(.profile(waiting.profile.id))
        }
        .accessibilityHint("Shows \(waiting.profile.name)")
        .accessibilityIdentifier("elsewhere-\(waiting.profile.id)")
    }
}

/// The title's menu: the Mac's profiles in its order, each with its mark and what needs the person
/// in it, then all of them at once. A profile with no spaces is listed and not offered, as on the Mac.
struct ProfileMenu: View {
    let home: Home
    let profiles: [Profile]
    let choice: ProfileChoice
    @Environment(AppModel.self) private var model

    var body: some View {
        let withSpaces = home.profilesWithSpaces
        let selection = Binding(get: { choice }, set: { model.choose($0) })
        Section {
            ForEach(profiles) { profile in
                Toggle(isOn: selection.isChosen(.profile(profile.id))) {
                    Label {
                        MenuRowWords(profile.name, line: ProfileWaiting.note(for: profile, in: home))
                    } icon: {
                        MenuMark(image: ProfileMark.image(profile))
                    }
                }
                .disabled(!withSpaces.contains(profile.id))
            }
        }
        Section {
            Toggle(isOn: selection.isChosen(.all)) {
                Label {
                    MenuRowWords("All profiles", line: home.needsYou.isEmpty ? nil : ProfileWaiting.needYou(home.needsYou.count))
                } icon: {
                    Hugeicon.image("layout")
                }
            }
        }
    }
}

/// A profile's mark, as the Mac reads it: one of the glyphs, or an emoji. Two of the profile picker's
/// glyphs are no space's, so the phone has no drawing of them and takes the system's nearest; a
/// picture of the person's own, which the phone is not sent, or a glyph it does not know, is a
/// person's outline, as a new profile's is.
enum ProfileMark: Equatable {
    case glyph(String)
    case symbol(String)
    case emoji(String)

    static let person = "user"
    /// The profile picker's glyphs (`PROFILE_ICONS` on the Mac) that no space has.
    static let symbols = ["user": person, "code": "code"]

    init(_ profile: Profile) {
        if profile.iconKind == .emoji, let emoji = profile.emoji, !emoji.isEmpty {
            self = .emoji(emoji)
        } else if profile.iconKind == .glyph, let glyph = profile.glyph, Marks.spaces.contains(glyph) {
            self = .glyph(glyph)
        } else if profile.iconKind == .glyph, let glyph = profile.glyph, let symbol = Self.symbols[glyph] {
            self = .symbol(symbol)
        } else {
            self = .symbol(Self.person)
        }
    }

    /// The mark as an image: a glyph in the profile's colour, as the Mac's
    /// switcher draws it, and an emoji drawn into one.
    static func image(_ profile: Profile) -> Image {
        let color = SpaceTint.color(profile.color).map(UIColor.init)
        switch ProfileMark(profile) {
        case .glyph(let name): return tinted(UIImage(named: "Spaces/\(name)"), color)
        case .symbol(let name): return tinted(UIImage(named: "Icons/\(name)"), color)
        case .emoji(let emoji): return Image(uiImage: drawn(emoji)).renderingMode(.original)
        }
    }

    static func tinted(_ image: UIImage?, _ color: UIColor?) -> Image {
        guard let image else { return Image("Icons/\(person)") }
        guard let color else { return Image(uiImage: image) }
        return Image(uiImage: image.withTintColor(color, renderingMode: .alwaysOriginal))
    }

    /// An emoji at a menu's glyph size.
    static func drawn(_ emoji: String) -> UIImage {
        let text = NSAttributedString(string: emoji, attributes: [.font: UIFont.systemFont(ofSize: 17)])
        let size = text.size()
        return UIGraphicsImageRenderer(size: size).image { _ in text.draw(at: .zero) }
    }
}

/// How Home lists its sessions, from the bar: the list style, the order of the spaces where it lists
/// by space, and whether Needs you heads it.
struct ViewOptionsMenu: View {
    @AppStorage(ListOptions.Key.style) private var style = ListOptions().style
    @AppStorage(ListOptions.Key.spaceOrder) private var spaceOrder = ListOptions().spaceOrder
    @AppStorage(ListOptions.Key.needsYouFirst) private var needsYouFirst = ListOptions().needsYouFirst

    var body: some View {
        RealmMenu("View options") {
            Section(head: "List") {
                ForEach(ListStyle.allCases) { option in
                    Toggle(isOn: $style.isChosen(option)) {
                        Label(option.title, hugeicon: option.symbol)
                    }
                }
            }
            if style == .bySpace {
                Section(head: "Order spaces") {
                    ForEach(SpaceOrder.allCases) { order in
                        Toggle(isOn: $spaceOrder.isChosen(order)) {
                            Label(order.title, hugeicon: order.symbol)
                        }
                    }
                }
            }
            // Every item wears a glyph, so the menu's words start at one edge.
            Section {
                Toggle(isOn: $needsYouFirst) {
                    Label("Needs you first", hugeicon: "alertCircle")
                }
            }
        } label: {
            Hugeicon("filter", .subheadline)
                .foregroundStyle(Theme.secondary)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("View options")
        .accessibilityIdentifier("view-options")
    }
}

extension Binding where Value: Equatable & Sendable {
    /// One of this choice's options, as a menu's row checks it: on while it is the one chosen, and
    /// choosing it when pressed.
    func isChosen(_ option: Value) -> Binding<Bool> {
        Binding<Bool>(get: { wrappedValue == option }, set: { if $0 { wrappedValue = option } })
    }
}

/// A session on Home: opens it, and pins, renames, archives or stops it from a swipe or a
/// press-and-hold. A plain press rather than a link, so the row ends at its time, as Manus's rows do,
/// with no chevron after it.
struct SessionLink: View {
    let row: SessionRow
    /// The row's space, where no section names it.
    let space: Space?
    var workCard = false
    /// When the row came into its section while Home was open; it lands rather than simply being there.
    var born: Date? = nil
    @Environment(AppModel.self) private var model

    var body: some View {
        Button {
            // A lead whose sub-agent waits opens on that sub-agent's request, the way back to the lead.
            model.path.append(contentsOf: (RowSubagents(row)?.opens ?? [row.id]).map(Route.session))
        } label: {
            Group {
                if workCard {
                    WorkRow(row: row, space: space, born: born)
                        .freshEntrance(born: born, haptic: true)
                } else {
                    SessionRowView(row: row, space: space)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .modifier(SessionLinkInsets(workCard: workCard))
        .sessionRowActions(row)
        .accessibilityIdentifier("session-\(row.id)")
    }
}

private struct SessionLinkInsets: ViewModifier {
    let workCard: Bool

    func body(content: Content) -> some View {
        if workCard {
            content.homeRow()
        } else {
            content.listRowBackground(Color.clear).listRowSeparator(.hidden)
        }
    }
}

/// One session, as Manus lists a task: a round tile with its space's mark (or the agent's, where the
/// section names the space), ringed while a turn works and dotted while it waits on you;
/// its title on one line, with its age at the end; and under it a quiet line — the state worth acting
/// on, else what it is about.
struct SessionRowView: View {
    let row: SessionRow
    let space: Space?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let state = RowState(row)
        HStack(alignment: .center, spacing: 12) {
            RowTile(row: row, space: space, state: state)
            VStack(alignment: .leading, spacing: Spacing.four) {
                let line = dynamicTypeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
                    : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
                line {
                    Text(row.displayTitle)
                        .font(.body.weight(row.unread ? .semibold : .medium))
                        .foregroundStyle(Theme.label)
                        .lineLimit(dynamicTypeSize.isAccessibilitySize ? 4 : 1)
                        .frame(maxWidth: dynamicTypeSize.isAccessibilitySize ? nil : .infinity, alignment: .leading)
                    HStack(spacing: 4) {
                        if row.pinned == true {
                            Hugeicon("pin", .caption)
                                .foregroundStyle(Theme.tertiary)
                        }
                        TimelineView(.periodic(from: .now, by: 30)) { context in
                            Text(Ago.text(row.lastActivity, now: context.date))
                                .font(.footnote)
                                .monospacedDigit()
                                .foregroundStyle(Theme.tertiary)
                        }
                    }
                    .fixedSize()
                }
                let about = dynamicTypeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
                    : AnyLayout(HStackLayout(spacing: 6))
                about {
                    if let state {
                        StateWord(state: state)
                    } else {
                        RowAbout(row: row, space: space)
                    }
                    if let computer = row.elsewhere {
                        ComputerName(computer: computer, dotted: !dynamicTypeSize.isAccessibilitySize)
                    }
                    if row.scheduled == true {
                        ScheduledRunMark(dotted: !dynamicTypeSize.isAccessibilitySize)
                    }
                    if let subagents = RowSubagents(row), subagents.waiting == 0 {
                        SubagentCount(words: subagents.words, dotted: !dynamicTypeSize.isAccessibilitySize)
                    }
                    if let goal = row.shownGoal {
                        RowGoal(goal: goal, dotted: !dynamicTypeSize.isAccessibilitySize)
                    }
                }
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(Self.spoken(row))
        .accessibilityHint("Opens the session")
    }

    /// What VoiceOver says for a row: the title first, then everything the row shows, in words. The
    /// space is said on every row, since a row is read without the section's head above it.
    static func spoken(_ row: SessionRow, now: Date = Date()) -> String {
        var parts = [row.displayTitle]
        if let state = RowState(row) { parts.append(state.word) }
        if let computer = row.elsewhere { parts.append("On \(computer.name)") }
        if row.scheduled == true { parts.append("Scheduled run") }
        if let subagents = RowSubagents(row), subagents.waiting == 0 { parts.append(subagents.words) }
        if let goal = row.shownGoal { parts.append("Goal \(goal.status.label)") }
        if row.unread { parts.append("Unread") }
        if row.pinned == true { parts.append("Pinned") }
        parts.append(contentsOf: [row.spaceName, row.agentDisplayName].filter { !$0.isEmpty })
        if let model = row.modelDisplayName, !model.isEmpty { parts.append(model) }
        parts.append(Ago.text(row.lastActivity, now: now))
        return parts.joined(separator: ", ")
    }
}

/// A row's round tile, as Manus marks a task: the space's mark, or the agent's where the section
/// names the space, and a quiet ring while a turn works. A row that waits on you says it once, in its
/// words and their hand, as the Mac's sidebar row says it with one dot: the tile wears no dot of its
/// own. Unread is the title's weight, never a dot.
private struct RowTile: View {
    let row: SessionRow
    let space: Space?
    let state: RowState?
    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 40

    var body: some View {
        ZStack {
            Circle().fill(Fill.pill)
            if let space {
                SpaceGlyph(space: space, size: 18, relativeTo: .body)
            } else {
                AgentMark(kind: row.agent, mark: row.agentMark, colored: true, size: 18, relativeTo: .body)
            }
        }
        .frame(width: side, height: side)
        .overlay {
            if state == .working {
                Circle()
                    .strokeBorder(Tone.working.agentColor, lineWidth: 1.5)
                    .restingPulse(when: true)
            }
        }
        .accessibilityHidden(true)
    }
}

/// What a session is about, in one quiet line: its space where no section names it, then the agent's
/// mark and its model. Where it does not fit, the model yields first, then the space.
private struct RowAbout: View {
    let row: SessionRow
    let space: Space?

    var body: some View {
        HStack(spacing: 6) {
            if let space {
                HStack(spacing: 4) {
                    SpaceGlyph(space: space, size: 14, relativeTo: .footnote, tiled: true)
                    Text(space.name)
                        .lineLimit(1)
                }
                .layoutPriority(2)
                Text("·")
                    .accessibilityHidden(true)
            }
            HStack(spacing: 4) {
                AgentMark(kind: row.agent, mark: row.agentMark, size: 12, relativeTo: .footnote)
                Text(row.modelDisplayName ?? row.agentDisplayName)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            .layoutPriority(1)
        }
        .font(.footnote)
        .foregroundStyle(Theme.secondary)
        .accessibilityHidden(true)
    }
}

/// The computer a session runs on, where that is not the Mac: its mark and name, as the desktop's
/// machine chip names it, after what the line says of the session. A Mac's row says nothing of it.
struct ComputerName: View {
    let computer: SessionComputer
    /// After the line's other words; on a line of its own at the accessibility sizes.
    let dotted: Bool

    var body: some View {
        HStack(spacing: 6) {
            if dotted { Text("·") }
            HStack(spacing: Spacing.four) {
                ComputerMark(mark: computer.mark)
                Text(computer.name)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
        }
        .font(.footnote)
        .foregroundStyle(Theme.secondary)
        .layoutPriority(1)
        .accessibilityHidden(true)
    }
}

/// A session a scheduled task's run started, said after what the line says of it, as the desktop's
/// row wears the schedule's clock: two runs of a task, or a run and the session it is named like,
/// read apart. It keeps its words, and the model beside it yields first.
private struct ScheduledRunMark: View {
    /// After the line's other words; on a line of its own at the accessibility sizes.
    let dotted: Bool

    var body: some View {
        HStack(spacing: 6) {
            if dotted { Text("·") }
            HStack(spacing: Spacing.four) {
                Hugeicon("clock", .caption)
                Text("Scheduled run")
            }
        }
        .font(.footnote)
        .foregroundStyle(Theme.secondary)
        // On a line of its own at the accessibility sizes, it wraps rather than run past the row's edge.
        .fixedSize(horizontal: dotted, vertical: true)
        .accessibilityHidden(true)
    }
}

/// How many sub-agents a lead's row holds, after what the line says of the session itself: the count
/// keeps its place, and the model beside it yields first.
private struct SubagentCount: View {
    let words: String
    /// After the line's other words; on a line of its own at the accessibility sizes.
    let dotted: Bool

    var body: some View {
        HStack(spacing: 6) {
            if dotted { Text("·") }
            HStack(spacing: Spacing.four) {
                Hugeicon("team", .caption)
                Text(words)
            }
        }
        .font(.footnote)
        .foregroundStyle(Theme.secondary)
        .fixedSize()
        .layoutPriority(3)
        .accessibilityHidden(true)
    }
}

struct StateWord: View {
    let state: RowState
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        HStack(spacing: 4) {
            Hugeicon(state.symbol)
                .restingPulse(when: state == .working)
            Text(state.word)
        }
        .font(.footnote.weight(.semibold))
        .foregroundStyle(state.tone.agentColor)
        // On a line of its own at the accessibility sizes, it wraps rather than run past the row's edge.
        .fixedSize(horizontal: !dynamicTypeSize.isAccessibilitySize, vertical: true)
        .accessibilityHidden(true)
    }
}

/// A session with something not yet gone to the Mac — a message or an answer kept while the Mac was
/// away, or one the Mac refused — gathered at the head of Home so none of it is out of sight.
struct UnsentSession: Identifiable, Equatable {
    let id: String
    let title: String
    let items: [OutgoingItem]

    /// What has not gone, by session, in the order it was given. While the Mac is connected, only what
    /// it refused: everything else is on its way.
    static func list(outbox: Outbox, home: Home?, connected: Bool) -> [UnsentSession] {
        let held = outbox.items.filter { item in
            if item.isFailed { return true }
            return !connected && (item.state == .waiting || item.state == .unconfirmed)
        }
        let rows = (home?.needsYou ?? []) + (home?.spaces.flatMap(\.sessions) ?? []) + (home?.recent ?? [])
        let titles = Dictionary(rows.map { ($0.id, $0.displayTitle) }, uniquingKeysWith: { first, _ in first })
        var order: [String] = []
        var bySession: [String: [OutgoingItem]] = [:]
        for item in held {
            if bySession[item.sessionId] == nil { order.append(item.sessionId) }
            bySession[item.sessionId, default: []].append(item)
        }
        return order.map { UnsentSession(id: $0, title: titles[$0] ?? "A session", items: bySession[$0] ?? []) }
    }

    /// "2 messages and an answer".
    var what: String {
        let messages = items.filter(\.isMessage).count
        let answers = items.count - messages
        var parts: [String] = []
        if messages > 0 { parts.append(messages == 1 ? "A message" : "\(messages) messages") }
        if answers > 0 { parts.append(answers == 1 ? (parts.isEmpty ? "An answer" : "an answer") : "\(answers) answers") }
        return parts.joined(separator: " and ")
    }
}

private struct UnsentRow: View {
    let session: UnsentSession
    @Environment(AppModel.self) private var model

    var body: some View {
        let refused = session.items.first { $0.isFailed }
        NavigationLink(value: Route.session(session.id)) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Hugeicon(refused == nil ? "timer" : "alertCircle")
                    .foregroundStyle(refused == nil ? Theme.secondary : Tone.failed.agentColor)
                    .frame(width: 9)
                VStack(alignment: .leading, spacing: 4) {
                    Text(session.title)
                        .font(.body)
                        .foregroundStyle(Theme.label)
                        .lineLimit(2)
                    Text(detail(refused))
                        .font(.footnote)
                        .foregroundStyle(refused == nil ? Theme.secondary : Tone.failed.agentColor)
                        .lineLimit(2)
                }
            }
            .padding(.vertical, 6)
        }
        .listRowBackground(Color.clear)
        .listRowSeparatorTint(Palette.divider)
        .accessibilityElement(children: .combine)
    }

    private func detail(_ refused: OutgoingItem?) -> String {
        if let refused, case .failed(let reason) = refused.state { return "Not sent. \(reason)" }
        return "\(session.what) · \(model.linkStatus.waitingNote)"
    }
}

/// Before the Mac has sent anything: rows the shape of the ones on their way.
private struct LoadingSections: View {
    static let placeholder = SessionRow(id: "placeholder", title: "A session on its way here from the Mac", spaceId: "",
                                        spaceName: "", agent: "", model: "model", status: .idle, needsYou: false, unread: false,
                                        updatedAt: Date().timeIntervalSince1970 * 1000)

    var body: some View {
        ForEach(0..<2) { section in
            Section {
                ForEach(0..<(section == 0 ? 2 : 4), id: \.self) { _ in
                    SessionRowView(row: Self.placeholder, space: nil)
                        .listRowBackground(Color.clear)
                }
            } header: {
                Text("A space")
                    .font(.subheadline.weight(.semibold))
                    .textCase(nil)
                    .foregroundStyle(Theme.secondary)
            }
        }
        .redacted(reason: .placeholder)
        .accessibilityHidden(true)
    }
}

/// Before the Mac has sent anything, and the Mac is away: what is the matter, in words, and what to do.
private struct FirstLoad: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let status = model.shownLinkStatus
        let mac = model.store.pairedMac?.macName ?? "Your Mac"
        switch status.kind {
        case .connected, .connecting:
            EmptyView()
        case .asleep:
            EmptyState(mac, icon: "laptop", description: "\(status.words). While your Mac sleeps, this iPhone cannot reach it.") {
                RetryButton()
            }
        case .relayUnreachable:
            EmptyState("Can't reach the relay", icon: "alert", description: "Check this iPhone's connection. Realm keeps trying.") {
                RetryButton()
            }
        case .notAnswering:
            EmptyState("\(mac) is not answering", icon: "laptop", description: "Check that Realm is open on your Mac. This iPhone keeps trying.") {
                RetryButton()
            }
        case .refused(let reason):
            EmptyState(reason, icon: "errorCircle", description: "To see its sessions again, make a pairing code in Settings ▸ Devices on your Mac and scan it here.") {
                Button("Pair again") { model.pairingRequested = true }
                    .buttonStyle(InkButtonStyle())
            }
        case .notConnected:
            EmptyState("Not connected", icon: "pause", description: "This iPhone connects to \(mac) while Realm is open.") {
                RetryButton()
            }
        }
    }
}

/// A new attempt now, rather than at the end of the wait between tries.
private struct RetryButton: View {
    @Environment(AppModel.self) private var model
    @State private var trying = false

    var body: some View {
        Button {
            Task {
                trying = true
                await model.refresh()
                trying = false
            }
        } label: {
            HStack(spacing: 6) {
                if trying { ProgressView().controlSize(.small).tint(Fill.onPrimary) }
                Text(trying ? "Reconnecting…" : "Reconnect")
            }
        }
        .buttonStyle(InkButtonStyle())
        .disabled(trying)
    }
}

/// A search that found nothing, and why the list it searched may be shorter than the Mac's.
struct NoResults: View {
    let query: String
    let why: String

    var body: some View {
        EmptyState("No results for “\(query)”", icon: "search", description: why)
    }

    /// The Mac's search found nothing.
    static let macWords = "No session on your Mac has it in its title or its messages."

    static func words(style: ListStyle, pages: Bool) -> String {
        let listed = style == .bySpace ? "each space's latest" : "the most recent"
        let rest = pages ? "Each space's page lists all of its sessions." : "The rest are on your Mac."
        return "This searches the sessions listed here: \(listed). \(rest)"
    }
}

#if DEBUG
private extension View {
    /// `-demoScrolled 1` on search: once the results are in and the keyboard is up, the third result goes to
    /// the top, so the two above it pass under the field's glass. The opening anchor alone left the list at
    /// its top, as the results arrive after it.
    func demoScrolledUnderSearch(to row: String?) -> some View {
        ScrollViewReader { proxy in
            task(id: row) {
                guard Demo.scrolled, let row else { return }
                try? await Task.sleep(for: .seconds(1))
                proxy.scrollTo(row, anchor: .top)
            }
        }
    }
}
#endif
