import RealmKit
import SwiftUI
import UserNotifications

/// Where Settings goes from inside its own sheet.
enum SettingsRoute: Hashable {
    case pairedMac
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
                    switch route {
                    case .pairedMac:
                        if let mac = model.store.pairedMac {
                            PairedMacPage(mac: mac).glassBack()
                        }
                    case .diagnostics:
                        DiagnosticsView().glassBack()
                    case .licences:
                        LicencesView().glassBack()
                    }
                }
                // The Mac's pages open in the sheet, as Fonts and Diagnostics do; a session Usage
                // lists opens on Home.
                .navigationDestination(for: Route.self) { route in
                    Group {
                        switch route {
                        case .reviews: ReviewsView()
                        case .review(let id): ReviewView(reviewId: id)
                        case .usage: UsageView()
                        case .computers: ComputersView()
                        default:
                            Color.clear.onAppear {
                                model.settingsShown = false
                                model.path.append(route)
                            }
                        }
                    }
                    .glassBack()
                }
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("Close", hugeicon: "close") { dismiss() }
                    }
                    .sharedBackgroundVisibility(.visible)
                }
        }
    }
}

struct SettingsView: View {
    /// Pushes one of the Mac's pages onto the sheet's own stack.
    let open: (Route) -> Void
    @Environment(AppModel.self) private var model
    @State private var addingDevice = false
    @State private var whatsNewShown = false
    @AppStorage(ListOptions.Key.style) private var style = ListOptions().style
    @AppStorage(ListOptions.Key.spaceOrder) private var spaceOrder = ListOptions().spaceOrder
    @AppStorage(ListOptions.Key.needsYouFirst) private var needsYouFirst = ListOptions().needsYouFirst
    @AppStorage(WorkActivities.enabledKey) private var showOnLockScreen = true
    @AppStorage(ThemeStore.classicKey, store: ThemeStore.defaults) private var classicLook = false
    @AppStorage(ThemeStore.choiceKey, store: ThemeStore.defaults) private var themeChoice = ThemeChoice.mac
    @AppStorage(ThemeStore.classicHomeKey) private var classicHome = false
    @AppStorage(ReplyReader.key) private var readAloud = false

    private var look: Binding<Look> {
        Binding {
            classicLook ? .classic : themeChoice == .standard ? .standard : .mac
        } set: { look in
            classicLook = look == .classic
            if look != .classic { themeChoice = look == .standard ? .standard : .mac }
        }
    }

    var body: some View {
        Form {
            if let mac = model.store.pairedMac {
                Section {
                    NavigationLink(value: SettingsRoute.pairedMac) {
                        MacHeader(name: mac.macName, status: model.linkStatus)
                    }
                    .settingsRow()
                    Button {
                        open(.computers)
                    } label: {
                        Label("Computers", hugeicon: "machine")
                            .foregroundStyle(Theme.label)
                    }
                    .settingsRow()
                    Button {
                        addingDevice = true
                    } label: {
                        Label("Add a device", hugeicon: "add")
                    }
                    .settingsRow()
                } header: {
                    Text("This Mac").foregroundStyle(Theme.secondary)
                }
            }

            if !model.work.unsupported {
                Section {
                    ForEach(WorkPage.inSettings, id: \.self) { page in
                        Button {
                            open(page.route)
                        } label: {
                            SettingsPageRow(page: page, note: page.note(reviews: model.work.reviews, schedules: model.work.schedules))
                        }
                        .settingsRow()
                    }
                } header: {
                    Text("Activity").foregroundStyle(Theme.secondary)
                }
            }

            Section {
                Picker(selection: $style) {
                    ForEach(ListStyle.allCases) { style in
                        Text(style.title).tag(style)
                    }
                } label: {
                    Label("List", hugeicon: "list")
                }
                .modifier(ChoiceStyle())
                .settingsRow()
                if style == .bySpace {
                    Picker(selection: $spaceOrder) {
                        ForEach(SpaceOrder.allCases) { order in
                            Text(order.title).tag(order)
                        }
                    } label: {
                        Label("Order spaces", hugeicon: "arrowUpDown")
                    }
                    .modifier(ChoiceStyle())
                    .settingsRow()
                }
                Toggle(isOn: $needsYouFirst) {
                    Label("Needs you first", hugeicon: "alertCircle")
                }
                .tint(Theme.accent)
                .settingsRow()
            } header: {
                Text("Session list").foregroundStyle(Theme.secondary)
            } footer: {
                Text(style.explanation).foregroundStyle(Theme.secondary)
            }

            Section {
                LabeledContent {
                    Text(notificationWords)
                        .foregroundStyle(Theme.secondary)
                } label: {
                    Label("Notifications", hugeicon: "bell")
                }
                .settingsRow()
                switch model.notificationStatus {
                case .notDetermined:
                    Button("Allow notifications") { model.allowNotifications() }
                        .tint(Theme.accentText)
                        .settingsRow()
                case .denied:
                    Button("Turn them on in Settings") {
                        if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
                    }
                    .tint(Theme.accentText)
                    .settingsRow()
                default:
                    EmptyView()
                }
                Toggle(isOn: $showOnLockScreen) {
                    Label("Show on Lock Screen", hugeicon: "bell")
                }
                .tint(Theme.accent)
                .settingsRow()
                .onChange(of: showOnLockScreen) { _, on in
                    if !on { model.activities.endAll() }
                }
                Picker(selection: look) {
                    ForEach(Look.allCases) { look in
                        Text(look.title).tag(look)
                    }
                } label: {
                    Label("Theme", hugeicon: "layout")
                }
                .modifier(ChoiceStyle())
                .settingsRow()
                if !classicLook {
                    Toggle(isOn: $classicHome) {
                        Label("Classic Home", hugeicon: "list")
                    }
                    .tint(Theme.accent)
                    .settingsRow()
                }
            } header: {
                Text("Preferences").foregroundStyle(Theme.secondary)
            } footer: {
                Text("Your Mac sends a notification when a session waits on you, finishes or fails, and holds it back while you are at the Mac. A session you start here stays on the Lock Screen while it works, for as long as Realm is open or was just closed.")
                    .foregroundStyle(Theme.secondary)
            }

            Section {
                Toggle(isOn: $readAloud) {
                    Label("Read replies aloud", hugeicon: "mic")
                }
                .tint(Theme.accent)
                .settingsRow()
                .onChange(of: readAloud) { _, on in
                    if !on { model.reader.hush() }
                }
            } header: {
                Text("Voice").foregroundStyle(Theme.secondary)
            } footer: {
                Text("When you talk to a session with the mic, its reply is read in the best voice on this iPhone. For a better voice, download an Enhanced or Premium one in iOS Settings ▸ Accessibility ▸ Read & Speak ▸ Voices.")
                    .foregroundStyle(Theme.secondary)
            }

            Section {
                Button {
                    whatsNewShown = true
                } label: {
                    Label("What’s new", hugeicon: "sparkles")
                }
                .settingsRow()
                NavigationLink(value: SettingsRoute.licences) {
                    Label("Fonts", hugeicon: "bold")
                }
                .settingsRow()
                NavigationLink(value: SettingsRoute.diagnostics) {
                    Label("Diagnostics", hugeicon: "bug")
                }
                .settingsRow()
            } header: {
                Text("Support").foregroundStyle(Theme.secondary)
            } footer: {
                Text("Realm \(DeviceInfo.appVersion)")
                    .monospacedDigit()
                    .frame(maxWidth: .infinity)
                    .padding(.top, Spacing.twelve)
                    .foregroundStyle(Theme.secondary)
            }
        }
        .settingsForm()
        .navigationTitle("Settings")
        .navigationBarTitleDisplayMode(.large)
        .task { await model.refreshNotificationStatus() }
        .sheet(isPresented: $addingDevice, onDismiss: {
            if case .failed = model.pairing { model.pairing = .idle }
        }) {
            PairView(presentation: .settings)
        }
        .sheet(isPresented: $whatsNewShown) {
            WhatsNewSheet { whatsNewShown = false }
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

private struct PairedMacPage: View {
    let mac: PairedMac
    @Environment(AppModel.self) private var model
    @State private var confirmingForget = false

    var body: some View {
        Form {
            Section {
                VStack(alignment: .leading, spacing: Spacing.sixteen) {
                    MacHeader(name: mac.macName, status: model.linkStatus, isTitle: true)
                    VStack(alignment: .leading, spacing: Spacing.four) {
                        LabeledContent {
                            RelayHost(host: relayAddress)
                        } label: {
                            Text("Relay").foregroundStyle(Theme.secondary)
                        }
                        Text("Paired \(mac.pairedAt.formatted(date: .abbreviated, time: .shortened))")
                            .foregroundStyle(Theme.secondary)
                    }
                    .font(.subheadline)
                }
                .listRowBackground(Color.clear)
                .listRowInsets(.vertical, Spacing.eight)
            }
            Section {
                NavigationLink(value: SettingsRoute.diagnostics) {
                    Label("Diagnostics", hugeicon: "bug")
                }
                .settingsRow()
            } header: {
                Text("Connection").foregroundStyle(Theme.secondary)
            }
            Section {
                Button(role: .destructive) {
                    confirmingForget = true
                } label: {
                    Label("Forget this Mac…", hugeicon: "trash")
                        .foregroundStyle(DestructiveInk.color)
                }
                .settingsRow()
            } footer: {
                Text("Your Mac still lists this iPhone until you remove it in Settings ▸ Devices.")
                    .foregroundStyle(Theme.secondary)
            }
        }
        .settingsForm()
        .navigationTitle("Paired Mac")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $confirmingForget) {
            ForgetMacSheet(name: mac.macName, status: model.linkStatus) {
                confirmingForget = false
                model.forgetMac()
            }
        }
    }

    private var relayAddress: String {
        let host = mac.relay.host(percentEncoded: true) ?? mac.relay.absoluteString
        if let port = mac.relay.port { return "\(host):\(port)" }
        return host
    }
}

private struct ForgetMacSheet: View {
    let name: String
    let status: LinkStatus
    let forget: () -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sixteen) {
            MacHeader(name: name, status: status)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Spacing.twelve)
                .surface()
            VStack(alignment: .leading, spacing: Spacing.four) {
                Text("Forget \(name)?")
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Theme.label)
                    .accessibilityAddTraits(.isHeader)
                Text("This removes the pairing and cached sessions from this iPhone. Your work stays on your Mac.")
                    .font(.subheadline)
                    .foregroundStyle(Theme.secondary)
            }
            let layout = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(spacing: Spacing.eight))
                : AnyLayout(HStackLayout(spacing: Spacing.eight))
            layout {
                Button("Cancel") { dismiss() }
                    .buttonStyle(DeviceSheetButtonStyle())
                Button("Forget Mac", role: .destructive, action: forget)
                    .buttonStyle(DeviceSheetButtonStyle(fill: Theme.destructiveFill, ink: .white))
            }
        }
        .fittedSheet(systemBackground: true)
    }
}

private extension View {
    func settingsRow() -> some View {
        listRowBackground(Fill.card)
    }

    func settingsForm() -> some View {
        environment(\.defaultMinListRowHeight, 60)
            .listSectionSpacing(Spacing.twentyFour)
            .scrollContentBackground(.hidden)
            .background(Ground.grouped)
            .scrollEdgeEffectStyle(.soft, for: [.top, .bottom])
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
                        .foregroundStyle(Theme.label)
                    if large, let note {
                        Text(note)
                            .foregroundStyle(Theme.secondary)
                    }
                }
            } icon: {
                Hugeicon(page.symbol)
                    .foregroundStyle(Theme.label)
            }
            Spacer(minLength: 8)
            if !large, let note {
                Text(note)
                    .foregroundStyle(Theme.secondary)
            }
            Hugeicon("chevronRight", .footnote)
                .foregroundStyle(Theme.tertiary)
        }
    }
}

/// A choice on a row of its own, its value in a menu; at the accessibility sizes, where that value
/// is cut short on one line, its options are rows of their own.
/// The theme picker's choices: the 4.0 look in the Mac's theme or his, or the Classic look.
private enum Look: CaseIterable, Identifiable {
    case mac, standard, classic

    var id: Self { self }

    var title: String {
        switch self {
        case .mac: "From your Mac"
        case .standard: "One and Atomize"
        case .classic: "Classic"
        }
    }
}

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
    var isTitle = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.eight))
            : AnyLayout(HStackLayout(spacing: Spacing.twelve))
        layout {
            Hugeicon("laptop", .body)
                .foregroundStyle(Theme.label)
                .frame(width: isTitle ? 40 : 24, height: isTitle ? 40 : 24)
                .surface(isTitle ? Fill.card : .clear, radius: Radius.small)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Spacing.four) {
                Text(name)
                    .font(isTitle ? .title.weight(.semibold) : .body.weight(.medium))
                    .foregroundStyle(Theme.label)
                HStack(spacing: Spacing.four) {
                    Hugeicon(status.symbol)
                        .foregroundStyle(status.kind.tone.agentColor)
                    Text(status.words)
                        .foregroundStyle(Theme.secondary)
                }
                .font(.footnote)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isTitle ? .isHeader : [])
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
            .foregroundStyle(Theme.secondary)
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
                    .foregroundStyle(Theme.label)
                    .accessibilityAddTraits(.isHeader)
                Text("Code, paths and models are set in it.")
                    .font(.subheadline)
                    .foregroundStyle(Theme.secondary)
                Text(Self.text("JetBrainsMono-OFL"))
                    .mono(.caption)
                    .foregroundStyle(Theme.secondary)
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
