#if DEBUG
import Foundation
import RealmKit

/// `-demo 1`: the app with a made-up Mac, for screenshots on CI. Nothing is paired, nothing reaches the
/// network and nothing is read from or written to the keychain; Home is the fixture below, as the v4
/// mockups draw it.
enum Demo {
    static var on: Bool { UserDefaults.standard.bool(forKey: "demo") }

    @MainActor
    static func stage(_ model: AppModel) {
        model.store.pairedMac = PairedMac(macId: "demo-mac", macName: "MacBook Pro", relay: URL(string: "wss://relay.invalid")!,
                                          macKey: Data(count: 32), phoneId: "demo-phone", windowId: "demo", pairedAt: Date())
        model.store.showHome(home)
        model.store.connection = .connected(ConnectedMac(name: "MacBook Pro", server: "demo", handshake: .zero, connect: .zero))
    }

    private static let now = Date().timeIntervalSince1970 * 1000
    private static func minutesAgo(_ minutes: Double) -> Millis { now - minutes * 60_000 }

    private static func row(_ id: String, _ title: String, space: Space.ID, _ spaceName: String, status: SessionStatus = .idle,
                            unread: Bool = false, minutes: Double) -> SessionRow {
        SessionRow(id: id, title: title, spaceId: space, spaceName: spaceName, agent: "claude", model: nil, status: status,
                   needsYou: status == .waiting, unread: unread, updatedAt: minutesAgo(minutes))
    }

    static let hotels = row("hotels", "Okay to email 3 hotels?", space: "trip", "Trip planner", status: .waiting, minutes: 4)
    static let price = row("price", "Price per night for the hotel?", space: "trip", "Trip planner", status: .waiting, minutes: 9)
    static let receipts = row("receipts", "Sorting December receipts", space: "money", "Money helper", status: .running, minutes: 1)
    static let flights = row("flights", "Comparing flights to Lisbon", space: "trip", "Trip planner", status: .running, minutes: 2)
    static let letter = row("letter", "Your cover letter is ready", space: "writer", "Writer", unread: true, minutes: 40)
    static let plans = row("plans", "3 phone plans under $30", space: "money", "Money helper", unread: true, minutes: 90)
    static let notes = row("notes", "Notes from Monday's call", space: "writer", "Writer", minutes: 60 * 30)

    static let spaces = [
        Space(id: "trip", name: "Trip planner", icon: "emoji:✈️", color: "#3b82f6", sessions: [hotels, price, flights], more: 0, emoji: "✈️"),
        Space(id: "money", name: "Money helper", icon: "emoji:🧾", color: "#10b981", sessions: [receipts, plans], more: 0, emoji: "🧾"),
        Space(id: "writer", name: "Writer", icon: "emoji:✍️", color: "#f59e0b", sessions: [letter, notes], more: 0, emoji: "✍️"),
    ]

    static let home = Home(mac: MacInfo(name: "MacBook Pro"), needsYou: [hotels, price], spaces: spaces,
                           recent: [receipts, flights, hotels, price, letter, plans, notes])
}
#endif
