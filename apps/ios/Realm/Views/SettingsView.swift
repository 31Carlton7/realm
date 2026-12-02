import RealmKit
import SwiftUI
import UserNotifications

/// Where Settings goes from inside its own sheet.
enum SettingsRoute: Hashable {
    case diagnostics
    case licences
}

/// Settings, in a sheet over Home, as Manus keeps its profile: the paired Mac at the head, the Mac's
/// pages, then how the list is laid out, notifications and the app itself, each a row with its
/// glyph. Done puts it away; nothing here needs saving.
struct SettingsSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var path = NavigationPath()

    var body: some View {
        NavigationStack(path: $path) {
            SettingsView(open: { path.append($0) })
                .navigationDestination(for: SettingsRoute.self) { route in
                    Group {
                        switch route {
                        case .diagnostics: DiagnosticsView()
                        case .licences: LicencesView()
                        }
                    }
                    .backOnGround()
                }
                // The Mac's pages open in the sheet, as Fonts and Diagnostics do; a session Usage
                // lists opens on Home.
                .navigationDestination(for: Route.self) { route in
                    Group {
                        switch route {
                        case .reviews: ReviewsView()
                        case .review(let id): ReviewView(reviewId: id)
                        case .usage: UsageView()
                        default:
                            Color.clear.onAppear {
                                model.settingsShown = false
                                model.path.append(route)
                            }
                        }
                    }
                    .backOnGround()
                }
                .toolbar {
                    // Manus's close, at the trailing corner.
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("Close", systemImage: "xmark") { dismiss() }
                    }
                    .sharedBackgroundVisibility(.hidden)
                }
        }
    }
}

struct SettingsView: View {
    /// Pushes one of the Mac's pages onto the sheet's own stack.
    let open: (Route) -> Void
    @Environment(AppModel.self) private var model
    @State private var confirmingForget = false
    @AppStorage(ListOptions.Key.style) private var style = ListOptions().style
    @AppStorage(ListOptions.Key.spaceOrder) private var spaceOrder = ListOptions().spaceOrder
    @AppStorage(ListOptions.Key.needsYouFirst) private var needsYouFirst = ListOptions().needsYouFirst
    @AppStorage(WorkActivities.enabledKey) private var showOnLockScreen = true

    var body: some View {
        Form {
            if let mac = model.store.pairedMac {
                Section {
                    MacHeader(name: mac.macName, status: model.linkStatus)
                        .profileRow()
                }
                // The Mac's link on a card of its own, as Manus puts the plan under the profile.
                Section {
                    LabeledContent("Relay") {
                        RelayHost(host: mac.relay.host() ?? mac.relay.absoluteString)
                    }
                    .listRowBackground(Fill.card)
                    LabeledContent("Paired") {
                        Text(mac.pairedAt.formatted(date: .abbreviated, time: .shortened))
                            .foregroundStyle(Palette.ink2)
                    }
                    .listRowBackground(Fill.card)
                }
            }

            // The Mac's pages Home does not show.
            if !model.work.unsupported {
                Section {
                    ForEach(WorkPage.inSettings, id: \.self) { page in
                        Button {
                            open(page.route)
                        } label: {
                            SettingsPageRow(page: page, note: page.note(reviews: model.work.reviews, schedules: model.work.schedules))
                        }
                        .profileRow()
                    }
                } header: {
                    Text("Realm").foregroundStyle(Palette.ink2)
                }
            }

            Section {
                Picker(selection: $style) {
                    ForEach(ListStyle.allCases) { style in
                        Text(style.title).tag(style)
                    }
                } label: {
                    Label("List", systemImage: "list.bullet")
                }
                .modifier(ChoiceStyle())
                .profileRow()
                if style == .bySpace {
                    Picker(selection: $spaceOrder) {
                        ForEach(SpaceOrder.allCases) { order in
                            Text(order.title).tag(order)
                        }
                    } label: {
                        Label("Order spaces", systemImage: "arrow.up.arrow.down")
                    }
                    .modifier(ChoiceStyle())
                    .profileRow()
                }
                Toggle(isOn: $needsYouFirst) {
                    Label("Needs you first", systemImage: "hand.raised")
                }
                .tint(Palette.accent)
                .profileRow()
            } header: {
                Text("Session list").foregroundStyle(Palette.ink2)
            } footer: {
                Text(style.explanation).foregroundStyle(Palette.ink2)
            }

            Section {
                LabeledContent {
                    Text(notificationWords)
                        .foregroundStyle(Palette.ink2)
                } label: {
                    Label("Notifications", systemImage: "bell")
                }
                .profileRow()
                switch model.notificationStatus {
                case .notDetermined:
                    Button("Allow notifications") { model.allowNotifications() }
                        .tint(Palette.accentInk)
                        .profileRow()
                case .denied:
                    Button("Turn them on in Settings") {
                        if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
                    }
                    .tint(Palette.accentInk)
                    .profileRow()
                default:
                    EmptyView()
                }
                Toggle(isOn: $showOnLockScreen) {
                    Label("Show on Lock Screen", systemImage: "platter.filled.bottom.iphone")
                }
                .tint(Palette.accent)
                .profileRow()
                .onChange(of: showOnLockScreen) { _, on in
                    if !on { model.activities.endAll() }
                }
            } header: {
                Text("General").foregroundStyle(Palette.ink2)
            } footer: {
                Text("Your Mac sends a notification when a session waits on you, finishes or fails, and holds it back while you are at the Mac. A session you start here stays on the Lock Screen while it works, for as long as Realm is open or was just closed.")
                    .foregroundStyle(Palette.ink2)
            }

            Section {
                NavigationLink(value: SettingsRoute.licences) {
                    Label("Fonts", systemImage: "textformat")
                }
                .profileRow()
                NavigationLink(value: SettingsRoute.diagnostics) {
                    Label("Diagnostics", systemImage: "stethoscope")
                }
                .profileRow()
                if let mac = model.store.pairedMac {
                    Button(role: .destructive) {
                        confirmingForget = true
                    } label: {
                        Label("Forget \(mac.macName)…", systemImage: "minus.circle")
                            .foregroundStyle(DestructiveInk.color)
                    }
                    .profileRow()
                }
            } header: {
                Text("Other").foregroundStyle(Palette.ink2)
            } footer: {
                // The version at the foot, as Manus signs its own.
                VStack(spacing: Spacing.eight) {
                    if model.store.pairedMac != nil {
                        Text("Forgets it on this iPhone only. Your Mac lists this iPhone until you remove it in Settings ▸ Devices there.")
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    Text("Realm \(DeviceInfo.appVersion)")
                        .monospacedDigit()
                        .frame(maxWidth: .infinity)
                        .padding(.top, 12)
                }
                .foregroundStyle(Palette.ink2)
            }
        }
        // A group's note belongs to the group over it, not to the head under it.
        .listSectionSpacing(28)
        .scrollContentBackground(.hidden)
        .background(Ground.grouped)
        .softEdges(ground: Ground.grouped)
        .contentMargins(.top, 12, for: .scrollContent)
        .navigationTitle("Settings")
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.refreshNotificationStatus() }
        .sheet(isPresented: $confirmingForget) {
            let mac = model.store.pairedMac?.macName ?? "this Mac"
            ConfirmSheet(title: "Forget \(mac)?",
                         message: "This iPhone stops showing its sessions and deletes what it kept of them. To pair again, scan a new code.",
                         button: "Forget \(mac)", role: .destructive) {
                confirmingForget = false
                model.forgetMac()
            }
        }
    }

    private var notificationWords: String {
        switch model.notificationStatus {
        case .authorized: "Allowed"
        case .provisional: "Delivered quietly"
        case .ephemeral: "Allowed for now"
        case .denied: "Off"
        case .notDetermined: "Not asked yet"
        @unknown default: "Unknown"
        }
    }
}

extension View {
    /// A row of the profile sheet as Manus draws one: on the sheet's own ground, no card and no line,
    /// its glyph and its words starting together.
    func profileRow() -> some View {
        listRowBackground(Color.clear).listRowSeparator(.hidden)
    }
}

/// A row that opens one of the Mac's pages: its glyph and name, what waits there, and the chevron on the
/// name's line. At the accessibility sizes what waits goes under the name, since beside it the chevron
/// is pushed onto a line of its own.
struct SettingsPageRow: View {
    let page: WorkPage
    let note: String?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let large = dynamicTypeSize.isAccessibilitySize
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Label {
                VStack(alignment: .leading, spacing: 2) {
                    Text(page.title)
                        .foregroundStyle(Palette.ink)
                    if large, let note {
                        Text(note)
                            .foregroundStyle(Palette.ink2)
                    }
                }
            } icon: {
                Image(systemName: page.symbol)
                    .foregroundStyle(Palette.ink)
            }
            Spacer(minLength: 8)
            if !large, let note {
                Text(note)
                    .foregroundStyle(Palette.ink2)
            }
            Image(systemName: "chevron.right")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Palette.ink3)
        }
    }
}

/// A choice on a row of its own, its value in a menu; at the accessibility sizes, where that value
/// is cut short on one line, its options are rows of their own.
private struct ChoiceStyle: ViewModifier {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    func body(content: Content) -> some View {
        if dynamicTypeSize.isAccessibilitySize {
            content.pickerStyle(.inline)
        } else {
            content.pickerStyle(.menu)
        }
    }
}

/// The Mac this iPhone shows, as the head of its own group: its name, and its state in words with the
/// glyph that says it.
private struct MacHeader: View {
    let name: String
    let status: LinkStatus
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        // At the accessibility sizes the glyph goes above the words, which keep the row's width: beside
        // it, "Connected" was hyphenated.
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: Spacing.sixteen))
        layout {
            // A round avatar, as Manus heads its profile with the person's: the glyph in ink on the
            // pill's grey, as a row's tile is.
            Image(systemName: "laptopcomputer")
                .font(.title3.weight(.medium))
                .foregroundStyle(Palette.ink)
                .frame(width: 56, height: 56)
                .background(Fill.pill, in: Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Spacing.four) {
                Text(name)
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                // Not a Label: a list sets a label's glyph in a column of its own, and starts its
                // separator there.
                HStack(spacing: Spacing.four) {
                    Image(systemName: status.symbol)
                        .foregroundStyle(status.kind.tone.agentColor)
                    Text(status.words)
                        .foregroundStyle(Palette.ink2)
                }
                .font(.subheadline)
            }
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
    }
}

/// The relay's host on one line, cut in the middle where it is long; at the accessibility sizes, where
/// one line holds a dozen characters, all of it over as many lines as it takes.
struct RelayHost: View {
    let host: String
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Text(host)
            .mono(.subheadline)
            .foregroundStyle(Palette.ink2)
            .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
            .truncationMode(.middle)
    }
}

/// The family the app bundles, and the licence it comes under.
struct LicencesView: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("JetBrains Mono")
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                    .accessibilityAddTraits(.isHeader)
                Text("Code, paths and models are set in it.")
                    .font(.subheadline)
                    .foregroundStyle(Palette.ink2)
                Text(Self.text("JetBrainsMono-OFL"))
                    .mono(.caption)
                    .foregroundStyle(Palette.ink2)
                    .textSelection(.enabled)
            }
            .padding(20)
        }
        .background(Ground.grouped)
        .softEdges(ground: Ground.grouped)
        .navigationTitle("Fonts")
        .navigationBarTitleDisplayMode(.inline)
    }

    static func text(_ file: String) -> String {
        guard let url = Bundle.main.url(forResource: file, withExtension: "txt"),
              let text = try? String(contentsOf: url, encoding: .utf8) else { return "SIL Open Font License, Version 1.1" }
        return text
    }
}
