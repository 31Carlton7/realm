import RealmKit
import SwiftUI

/// How the Computers page groups and words what `computers.list` sends: this Mac under its own head,
/// the rest under Computers in the desktop's order, and "Just this Mac" where there are none.
enum ComputerList {
    struct Sections: Equatable {
        let mac: Computer?
        let others: [Computer]
    }

    static let emptyTitle = "Just this Mac"
    static let emptyLine = "Add a computer on your Mac, in Settings ▸ Devices ▸ Computers."

    static func sections(_ computers: [Computer]) -> Sections {
        let mac = computers.first(where: \.isMac)
        return Sections(mac: mac, others: computers.filter { $0.id != mac?.id })
    }

    /// The line under a computer's name: the desktop's, then where its setup is while it is not done.
    static func line(_ computer: Computer) -> String {
        [computer.line, computer.note].compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: " · ")
    }

    /// "Working" or "Waiting on you", as a Home row says it.
    static func state(_ session: Computer.Session) -> String {
        session.status == .waiting ? "Waiting on you" : "Working"
    }

    static func spoken(_ computer: Computer) -> String {
        let working = computer.sessions.count
        return [computer.name, line(computer), computer.on ? "on" : "off",
                working == 0 ? nil : "\(working) \(working == 1 ? "session" : "sessions") working"]
            .compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: ", ")
    }
}

/// The computers the desktop lists, read only: each one's name, kind and whether it is on, and the
/// sessions working on it, each opening. Nothing here starts, stops, adds or removes one. Pulled down,
/// it is read again.
struct ComputersView: View {
    @Environment(AppModel.self) private var model
    @State private var problem: String?

    var body: some View {
        let computers = model.work.computers
        List {
            if let computers {
                ComputerSections(computers: computers)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(Ground.grouped)
        .softEdges(ground: Ground.grouped)
        .overlay {
            if computers == nil {
                if model.work.computersUnsupported || !model.isConnected {
                    EmptyState("Computers are on your Mac", icon: "machine",
                               description: model.work.computersUnsupported ? "Update Realm on your Mac to see them here." : "This iPhone shows them while your Mac is connected.")
                } else if let problem {
                    EmptyState("Computers did not load", icon: "alert", description: problem)
                } else {
                    ProgressView()
                }
            }
        }
        .navigationTitle("Computers")
        .navigationBarTitleDisplayMode(.inline)
        // Read on the way in, and again on each new channel to the Mac.
        .task(id: model.channelGeneration) { await load(saying: false) }
        .refreshable { await load(saying: true) }
    }

    private func load(saying: Bool) async {
        do {
            try await model.work.loadComputers()
            problem = nil
        } catch is CancellationError {
            // Left before the Mac answered.
        } catch {
            problem = AppModel.describe(error)
            if saying, model.work.computers != nil { model.show(toast: "Computers did not update. \(AppModel.describe(error))") }
        }
    }
}

/// This Mac under its own head, then the rest under Computers, or "Just this Mac" where there are none.
struct ComputerSections: View {
    let computers: [Computer]

    var body: some View {
        let sections = ComputerList.sections(computers)
        if let mac = sections.mac {
            Section {
                ComputerRows(computer: mac)
            } header: {
                Text("This Mac")
                    .textCase(nil)
                    .foregroundStyle(Theme.secondary)
            }
        }
        Section {
            ForEach(sections.others) { computer in
                ComputerRows(computer: computer)
            }
            if sections.others.isEmpty {
                VStack(alignment: .leading, spacing: Spacing.four) {
                    Text(ComputerList.emptyTitle)
                        .typeScale(.body)
                        .foregroundStyle(Theme.label)
                    Text(ComputerList.emptyLine)
                        .typeScale(.footnote)
                        .foregroundStyle(Theme.secondary)
                }
                .padding(.vertical, Spacing.four)
                .listRowBackground(Fill.card)
                .accessibilityElement(children: .combine)
            }
        } header: {
            Text("Computers")
                .textCase(nil)
                .foregroundStyle(Theme.secondary)
        }
    }
}

/// One computer: its mark, name and line with a dot for on or off, then each session working on it.
private struct ComputerRows: View {
    let computer: Computer

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.twelve) {
            ComputerMark(mark: computer.mark, size: 17, relativeTo: .body)
                .foregroundStyle(Theme.label)
            VStack(alignment: .leading, spacing: 2) {
                Text(computer.name)
                    .typeScale(.body, semibold: true)
                    .foregroundStyle(Theme.label)
                    .lineLimit(1)
                Text(ComputerList.line(computer))
                    .typeScale(.footnote)
                    .foregroundStyle(Theme.secondary)
            }
            Spacer(minLength: Spacing.eight)
            LinkDot(connected: computer.on)
        }
        .padding(.vertical, Spacing.four)
        .listRowBackground(Fill.card)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ComputerList.spoken(computer))
        ForEach(computer.sessions) { session in
            NavigationLink(value: Route.session(session.id)) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(session.title.isEmpty ? "Untitled session" : session.title)
                        .typeScale(.subheadline)
                        .foregroundStyle(Theme.label)
                        .lineLimit(2)
                    Text("\(ComputerList.state(session)) · \(session.spaceName)")
                        .typeScale(.footnote)
                        .foregroundStyle(Theme.secondary)
                        .lineLimit(1)
                }
                .padding(.leading, Spacing.twentyFour + Spacing.four)
            }
            .listRowBackground(Fill.card)
        }
    }
}
