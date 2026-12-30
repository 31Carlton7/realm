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

    /// Its Hugeicons drawing in the asset catalogue.
    var icon: String {
        switch self {
        case .home: "Icons/home"
        case .spaces: "Icons/grid"
        case .team: "Icons/team"
        case .files: "Icons/folder"
        }
    }
}

/// The app's root in the 4.0 look: the tabs drawn on the blur of what scrolls under them, with new chat
/// floating above them at the right. A session or a page opened from any tab pushes over the bar, on the
/// one stack RootView keeps, so every place that appends to `model.path` still works.
struct MainTabs: View {
    @Environment(AppModel.self) private var model
    @State private var keyboardShown = false
    @AppStorage(ThemeStore.classicHomeKey) private var classicHome = false

    /// What clears the tab bar and new chat: 16 between the bar and the button, its 56 points, and 16
    /// more, so the last row's trailing words scroll clear of it.
    static let bottomInset: CGFloat = 88

    /// Today, unless the person keeps the Home before it, or is searching from it.
    private var today: Bool { !classicHome && !model.todaySearching }

    var body: some View {
        @Bindable var model = model
        TabView(selection: $model.tab) {
            Tab(value: MainTab.home) {
                Group {
                    if today {
                        TodayView()
                    } else {
                        HomeView()
                    }
                }
                .inMainTab()
            }
            Tab(value: MainTab.spaces) {
                SpacesView().inMainTab()
            }
            Tab(value: MainTab.team) {
                TeamView().inMainTab()
            }
            Tab(value: MainTab.files) {
                LibraryView().inMainTab()
            }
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
    /// A tab's content: `TabStrip` in place of the system's tab bar, and room at the foot of its list for
    /// new chat. Set inside the tab: what is set on the tab view reaches neither. The strip is a bar of the
    /// tab's own, as the list's scroll edge blur reaches up behind a bar but not behind an overlay.
    func inMainTab() -> some View {
        contentMargins(.bottom, MainTabs.bottomInset, for: .scrollContent)
            .safeAreaBar(edge: .bottom, spacing: 0) { TabStrip() }
            .toolbarVisibility(.hidden, for: .tabBar)
    }
}

/// The tabs, icons only, straight on the blur of what scrolls under them (the owner, 12-29: "we just want
/// the blurred design, and then we just show which one is currently selected"). No platter: the selected
/// tab alone sits in a glass lens. The system's bar draws a glass platter round all four.
///
/// Each tab draws its own strip, so the strip that comes in with a tab opens with its lens on the tab just
/// left and slides it home, or under Reduce Motion has it there already.
struct TabStrip: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var slots
    @State private var keyboardShown = false
    /// Off while the strip is out of sight, and for its first frame back.
    @State private var arrived = false
    private var selection: MainTab { model.tab }
    /// Home's badge: what needs the person, in the theme's Needs you rather than the system's red.
    private var needsYou: Int { model.store.home?.needsYou.count ?? 0 }

    private static let lensHeight: CGFloat = 54
    /// A tab's glyph box. Hugeicons leave about a sixth of the box empty, so at 27 points the drawing comes
    /// out near 22, the height of a system app's tab symbols (measured beside Photos on the runner, 12-30).
    static let iconSize: CGFloat = 27

    var body: some View {
        // A bar rides on a keyboard; the system's tab bar stays behind it, and so do these.
        HStack(spacing: 0) {
            if !keyboardShown {
                tabs
            }
        }
        .onAppear { Task { arrived = true } }
        .onDisappear { arrived = false }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in keyboardShown = true }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in keyboardShown = false }
    }

    private var tabs: some View {
        HStack(spacing: 0) {
            ForEach(MainTab.allCases, id: \.self) { tab in
                Button {
                    model.tab = tab
                } label: {
                    Image(tab.icon)
                        .resizable()
                        .frame(width: Self.iconSize, height: Self.iconSize)
                        .foregroundStyle(Theme.label)
                        .overlay(alignment: .topTrailing) {
                            if tab == .home, needsYou > 0 {
                                badge.offset(x: 11, y: -13)
                            }
                        }
                        .frame(width: 80, height: Self.lensHeight)
                        .matchedGeometryEffect(id: tab, in: slots)
                        .frame(maxWidth: .infinity)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tab.title)
                .accessibilityValue(tab == .home && needsYou > 0 ? "\(needsYou) \(needsYou == 1 ? "needs" : "need") you" : "")
                .accessibilityAddTraits(tab == selection ? [.isSelected] : [])
                .accessibilityIdentifier("tab-\(tab.rawValue)")
            }
        }
        // One lens, set on a tab's place, so a new selection moves it rather than drawing a second one.
        .background {
            Color.clear
                .glassEffect(.regular.interactive(), in: .capsule)
                .matchedGeometryEffect(id: arrived ? selection : model.tabBefore, in: slots, isSource: false)
                .animation(Motion.animation(reduceMotion), value: arrived)
        }
        .padding(.horizontal, Spacing.sixteen)
        .padding(.top, Spacing.eight)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isTabBar)
    }

    private var badge: some View {
        Text("\(needsYou)")
            .typeScale(.footnote)
            .monospacedDigit()
            .foregroundStyle(Theme.onNeedsYou)
            .padding(.horizontal, 6)
            .frame(minWidth: 20, minHeight: 20)
            .background(Theme.needsYou, in: .capsule)
    }
}

/// New chat: a glass circle floating over the tab bar, its glyph drawn as the tabs draw theirs.
struct NewChatButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image("Icons/edit")
                .resizable()
                .frame(width: TabStrip.iconSize, height: TabStrip.iconSize)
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
