import RealmKit
import SwiftUI

/// The four places at the root of the app, as the v4 tab bar holds them. Search is not one: it is a
/// button in Home's bar.
enum MainTab: String, Hashable, CaseIterable {
    case home, spaces, team, files

    var title: String {
        switch self {
        case .home: "Home"
        case .spaces: "Spaces"
        case .team: "Team"
        case .files: "Files"
        }
    }
}

/// The app's root in the 4.0 look: the system's tab bar, in Liquid Glass, with new chat floating above it
/// at the right. A session or a page opened from any tab pushes over the bar, on the one stack RootView
/// keeps, so every place that appends to `model.path` still works.
struct MainTabs: View {
    @Environment(AppModel.self) private var model
    @State private var keyboardShown = false
    @AppStorage(ThemeStore.classicHomeKey) private var classicHome = false

    /// What clears the tab bar and new chat: 16 between the bar and the button, its 56 points, and 16
    /// more, so the last row's trailing words scroll clear of it.
    static let bottomInset: CGFloat = 88

    init() {
        // Home's badge counts what needs the person: the theme's Needs you, not the system's red. The
        // bar's own appearance draws it; the item proxy's badge colour does not reach SwiftUI's tabs.
        // Transparent, so the appearance lays no background of its own under the bar's glass.
        let bar = UITabBarAppearance()
        bar.configureWithTransparentBackground()
        for item in [bar.stackedLayoutAppearance, bar.inlineLayoutAppearance, bar.compactInlineLayoutAppearance] {
            for state in [item.normal, item.selected] {
                state.badgeBackgroundColor = UIColor { ThemeStore.color(.needsYou, traits: $0) }
                state.badgeTextAttributes = [.foregroundColor: UIColor { ThemeStore.color(.onNeedsYou, traits: $0) }]
            }
        }
        UITabBar.appearance().standardAppearance = bar
        UITabBar.appearance().scrollEdgeAppearance = bar
    }

    /// Today, unless the person keeps the Home before it, or is searching from it.
    private var today: Bool { !classicHome && !model.todaySearching }

    var body: some View {
        @Bindable var model = model
        // Icons only, as v4 draws the bar; each tab keeps its name for VoiceOver.
        TabView(selection: $model.tab) {
            Tab(value: MainTab.home) {
                Group {
                    if today {
                        TodayView()
                    } else {
                        HomeView()
                    }
                }
                .clearsNewChat()
            } label: {
                Image("Icons/home")
            }
            .accessibilityLabel(MainTab.home.title)
            .badge(model.store.home?.needsYou.count ?? 0)
            Tab(value: MainTab.spaces) {
                SpacesView().clearsNewChat()
            } label: {
                Image("Icons/grid")
            }
            .accessibilityLabel(MainTab.spaces.title)
            Tab(value: MainTab.team) {
                TeamView().clearsNewChat()
            } label: {
                Image("Icons/team")
            }
            .accessibilityLabel(MainTab.team.title)
            Tab(value: MainTab.files) {
                LibraryView().clearsNewChat()
            } label: {
                Image("Icons/folder")
            }
            .accessibilityLabel(MainTab.files.title)
        }
        // A title or toolbar set inside a tab does not reach the stack around the tab bar, so the bar
        // names the tab, and carries Today's subtitle and buttons.
        .navigationTitle(model.tab == .home ? "Today" : model.tab.title)
        .navigationSubtitle(model.tab == .home ? MacLine.todayWords(model: model) : "")
        .toolbar {
            if model.tab == .home, today {
                // Under the large title at the size and ink of a row's second line, as v4 sets it; the
                // system's subtitle is smaller.
                ToolbarItem(placement: .largeSubtitle) {
                    // While the Mac is on, the line opens the computers it counts.
                    Button {
                        model.path.append(.computers)
                    } label: {
                        Text(MacLine.todayWords(model: model))
                            .typeScale(.subheadline)
                            .foregroundStyle(Theme.secondary)
                            // Under the title's leading edge: the bar centres an item narrower than itself.
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.plain)
                    .disabled(!model.shownLinkStatus.isConnected)
                    .accessibilityHint(model.shownLinkStatus.isConnected ? "Shows your computers" : "")
                    .accessibilityIdentifier("computers-on")
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        model.todaySearching = true
                    } label: {
                        Label("Search", hugeicon: "search")
                    }
                    .accessibilityIdentifier("search")
                    Button {
                        model.settingsShown = true
                    } label: {
                        Label("You", hugeicon: "user")
                    }
                    .accessibilityIdentifier("home-menu")
                }
                // Search and You share one glass group, as the mockup draws them.
                .sharedBackgroundVisibility(.visible)
            }
        }
        // The Home before Today draws its own header.
        .toolbar(model.tab == .home && !today ? .hidden : .visible, for: .navigationBar)
        .overlay(alignment: .bottomTrailing) {
            if !keyboardShown {
                NewChatButton { model.newChatShown = true }
                    .padding(.trailing, Spacing.sixteen)
                    // 104 from the screen's foot, as the mockup sets it: 16 above the bar.
                    .padding(.bottom, 70)
            }
        }
        // Over a keyboard, new chat would sit on the keys: it steps away while one is up, as for Search.
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in keyboardShown = true }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in keyboardShown = false }
        .sheet(isPresented: $model.newChatShown) {
            NewSessionSheet(preferredSpaceId: nil, choosesSpaceFirst: true)
        }
    }
}

private extension View {
    /// Room at the foot of a tab's list for new chat. Set inside the tab: a margin set on the tab view
    /// does not reach the lists the tabs hold.
    func clearsNewChat() -> some View {
        contentMargins(.bottom, MainTabs.bottomInset, for: .scrollContent)
    }
}

/// New chat: a glass circle floating over the tab bar, its glyph drawn as the tabs draw theirs.
struct NewChatButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image("Icons/edit")
                .foregroundStyle(Theme.label)
                .frame(width: 56, height: 56)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.interactive(), in: .circle)
        .accessibilityLabel("New chat")
        .accessibilityIdentifier("new-chat")
    }
}

/// Every space of the profile Home shows, each with its chats and how many need the person.
struct SpacesView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let spaces = (model.store.home?.spaces ?? []).filter(model.profileChoice.includes)
        List {
            Section {
                ForEach(spaces) { space in
                    Button {
                        model.path.append(.space(space.id))
                    } label: {
                        SpaceListRow(space: space)
                    }
                    .buttonStyle(.plain)
                    .listRowBackground(Theme.surface)
                }
            } footer: {
                Text("A space keeps its chats and files together.")
                    .foregroundStyle(Theme.secondary)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(Ground.transcript)
        .tabEdges()
        .overlay {
            if spaces.isEmpty {
                EmptyState("No spaces yet", icon: "grid", description: "Spaces from your Mac appear here.")
            }
        }
        .navigationTitle("Spaces")
    }
}

struct SpaceListRow: View {
    let space: Space

    var body: some View {
        HStack(spacing: Spacing.sixteen) {
            SpaceGlyph(space: space, size: 24, relativeTo: .body)
            VStack(alignment: .leading, spacing: Spacing.two) {
                Text(space.name)
                    .typeScale(.body)
                    .foregroundStyle(Theme.label)
                Text(Self.words(space))
                    .typeScale(.subheadline)
                    .foregroundStyle(Theme.secondary)
            }
            Spacer(minLength: 0)
            Hugeicon("chevronRight", .footnote)
                .foregroundStyle(Theme.tertiary)
        }
        .padding(.vertical, Spacing.four)
        .contentShape(Rectangle())
    }

    /// "4 chats · 1 needs you", or "No chats yet".
    static func words(_ space: Space) -> String {
        let chats = space.sessions.count + space.more
        guard chats > 0 else { return "No chats yet" }
        let waiting = space.sessions.filter(\.needsYou).count
        let count = chats == 1 ? "1 chat" : "\(chats) chats"
        return waiting > 0 ? "\(count) · \(waiting) needs you" : count
    }
}
