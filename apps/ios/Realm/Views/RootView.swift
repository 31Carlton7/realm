import RealmKit
import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model
    @AppStorage(ThemeStore.classicKey, store: ThemeStore.defaults) private var classic = false

    var body: some View {
        @Bindable var model = model
        Group {
            if model.store.pairedMac == nil {
                NavigationStack {
                    PairView()
                }
            } else {
                NavigationStack(path: $model.path) {
                    Group {
                        if classic {
                            HomeView()
                        } else {
                            MainTabs()
                        }
                    }
                    .navigationDestination(for: Route.self) { route in
                        Group {
                            switch route {
                            case .session(let id): SessionView(sessionId: id)
                            case .space(let id): SpaceView(spaceId: id)
                            case .reviews: ReviewsView()
                            case .review(let id): ReviewView(reviewId: id)
                            case .scheduled: ScheduledView()
                            case .scheduledTask(let id): ScheduledTaskView(taskId: id)
                            case .usage: UsageView()
                            case .computers: ComputersView()
                            case .saved: SavedView()
                            case .team: TeamView()
                            case .spaceTeam(let id): TeamView(spaceId: id)
                            case .documents(let spaceId, let dir): FolderView(spaceId: spaceId, dir: dir)
                            case .library: LibraryView()
                            case .libraryFiles(let shelf): LibraryShelfView(shelf: shelf)
                            case .document(let ref): DocumentReader(document: ref)
                            case .memory: MemoryView()
                            case .memoryPlace(let place): MemoryPlaceView(place: place)
                            case .memoryFile(let ref): MemoryFileView(memory: ref)
                            }
                        }
                        .backOnGround()
                        .toolbar(.visible, for: .navigationBar)
                        .toolbar {
                            ToolbarItem(placement: .topBarLeading) {
                                Button("Work") {
                                    model.workTabShown = true
                                    model.tab = .home
                                    model.path.removeAll()
                                }
                                .accessibilityIdentifier("return-to-work")
                            }
                            .sharedBackgroundVisibility(.hidden)
                        }
                    }
                }
                .renameSheet()
                .sessionActionSheets()
                // A lead's sub-agents, from its row's press-and-hold.
                .sheet(item: subagentsLead) { lead in
                    SubagentsSheet(sessionId: lead.id)
                }
                // A session's checkout and its pull request, from its menu.
                .sheet(item: shownBinding(\.checkoutShown)) { shown in
                    CheckoutSheet(sessionId: shown.id)
                }
                .sheet(item: shownBinding(\.pullRequestShown)) { shown in
                    NavigationStack {
                        PullRequestView(sessionId: shown.id, close: { model.pullRequestShown = nil })
                    }
                }
                // A teammate's Edit sheet, from its row or its chat's menu.
                .sheet(item: teammateEditing) { shown in
                    TeammateSheet(teammateId: shown.id)
                }
                // New teammate, from the Team's "+".
                .sheet(item: newTeammateSpace) { shown in
                    NewTeammateSheet(spaces: teamSpaces, spaceId: shown.id, agents: model.agentList)
                        .presentationDetents([.large])
                }
                // A link opened while a Mac is paired pairs over the top of it.
                .sheet(isPresented: pairingOverTheTop) {
                    PairView(presentation: .recovery)
                }
                // Before iOS asks, Realm says what the notifications are for.
                .sheet(isPresented: notificationAsk) {
                    ConfirmSheet(title: NotificationAsk.title, message: NotificationAsk.message, button: "Turn on", cancel: "Not now") {
                        model.allowNotifications()
                    }
                }
            }
        }
        .sheet(isPresented: whatsNewShown) {
            WhatsNewSheet { model.closeWhatsNew() }
        }
        .sheet(item: Bindable(model).voiceAsk) { ask in
            VoiceSheet(ask: ask, hearing: model.hearing())
        }
        // Chrome is monochrome, as iOS draws its own bars: a bar's glyphs and a menu's icons in ink, and
        // the accent kept for what it means — a selection, a link, a switch that is on, the one primary
        // action, the caret — each of which asks for it where it is drawn.
        .tint(Theme.label)
        .labeledContentStyle(ValueInk())
        .modifier(FollowsTheme())
        .overlay(alignment: .top) { ReadingPill() }
        .overlay(alignment: .top) { ToastView() }
        // Over the top, the pairing sheet asks it instead: one sheet cannot present over another from here.
        .pairConfirmation(shown: !model.settingsShown && !pairingOverTheTop.wrappedValue)
    }

    private var whatsNewShown: Binding<Bool> {
        Binding(get: { model.whatsNewShown }, set: { shown in
            if !shown, model.whatsNewShown { model.closeWhatsNew() }
        })
    }

    private var subagentsLead: Binding<ShownLead?> {
        Binding(get: { model.subagentsShown.map(ShownLead.init) }, set: { model.subagentsShown = $0?.id })
    }

    private func shownBinding(_ key: ReferenceWritableKeyPath<AppModel, String?>) -> Binding<ShownLead?> {
        Binding(get: { model[keyPath: key].map(ShownLead.init) }, set: { model[keyPath: key] = $0?.id })
    }

    private var teammateEditing: Binding<ShownLead?> {
        Binding(get: { model.teammateEditing.map(ShownLead.init) }, set: { model.teammateEditing = $0?.id })
    }

    private var newTeammateSpace: Binding<ShownLead?> {
        Binding(get: { model.newTeammateSpace.map(ShownLead.init) }, set: { model.newTeammateSpace = $0?.id })
    }

    /// The spaces a new teammate can join: those of the profile Home shows.
    private var teamSpaces: [Space] {
        (model.store.home?.spaces ?? []).filter(model.profileChoice.includes)
    }

    private var notificationAsk: Binding<Bool> {
        Binding(get: { model.notificationAskShown && model.pairing == .idle }, set: { shown in
            if !shown, model.notificationAskShown { model.putOffNotifications() }
        })
    }

    private var pairingOverTheTop: Binding<Bool> {
        Binding(get: { !model.settingsShown && (model.pairing != .idle || model.pairingRequested) }, set: { shown in
            guard !shown else { return }
            model.pairingRequested = false
            if !model.pairing.isBusy { model.pairing = .idle }
        })
    }
}

/// Realm's question before iOS's notification prompt: what the notifications are for.
enum NotificationAsk {
    static let title = "Turn on notifications?"
    static let message = "Realm tells you when an agent is waiting on you, and you can answer from the lock screen."
}

/// Something that happened, at the top of the screen for a few seconds on a card lifted over the
/// reading, as the composer is: it never covers the composer, and leaves on its own. One that can be
/// taken back says Undo beside its words, and stays twice as long: it is an offer still open.
struct ToastView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if let toast = model.toast {
            HStack(spacing: 16) {
                Text(toast.text)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Theme.label)
                    .multilineTextAlignment(toast.undo == nil ? .center : .leading)
                    .accessibilityAddTraits(.isStaticText)
                if let undo = toast.undo {
                    Button("Undo") {
                        model.toast = nil
                        undo()
                    }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.accentText)
                    .touchTarget()
                }
            }
            .padding(.horizontal, Spacing.twenty)
            // Undo's own 44 points stand in for the height the words are padded to.
            .padding(.vertical, toast.undo == nil ? 12 : 0)
            .background(Fill.floating, in: RoundedRectangle(cornerRadius: Radius.composer, style: .continuous))
            .floatingLift()
            .padding(.horizontal, Spacing.twentyFour)
            .padding(.top, 8)
            .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
            .task(id: toast.id) {
                UIAccessibility.post(notification: .announcement, argument: toast.text)
                try? await Task.sleep(for: .seconds(toast.undo == nil ? 4 : 8))
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) {
                    if model.toast?.id == toast.id { model.toast = nil }
                }
            }
            .onTapGesture { model.toast = nil }
        }
    }
}

/// The lead a sub-agents sheet is up for.
private struct ShownLead: Identifiable {
    let id: String
}
