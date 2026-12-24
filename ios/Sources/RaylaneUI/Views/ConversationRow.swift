import RaylaneCore
import Foundation

/// Rows keep message identities intact for history pagination and live updates.
enum ConversationRow: Identifiable {
    static func needsArtifactRefresh(_ items: [RelayTurnItem]) -> Bool {
        items.contains { $0.kind == "html_render" && $0.images == nil && $0.html?.isEmpty != false }
    }

    static func prependArtifacts(_ older: [RelayTurnItem], to current: [RelayTurnItem]) -> [RelayTurnItem] {
        var seen = Set(current.map(\.id))
        return older.filter { $0.kind == "html_render" && seen.insert($0.id).inserted } + current
    }

    case message(StreamMessage)
    case activity(id: String, items: [RelayTurnItem])

    var id: String {
        switch self {
        case .message(let message): return message.id
        case .activity(let id, _): return id
        }
    }

    /// Place work before the latest reply in each turn, or just after its prompt while waiting.
    static func rows(messages: [StreamMessage], items: [RelayTurnItem]) -> [ConversationRow] {
        guard !items.isEmpty else { return messages.map(Self.message) }

        var positions: [String: Int] = [:]
        var latestPosition = 0
        for (index, message) in messages.enumerated() {
            switch message.role {
            case .user: latestPosition = index + 1
            case .assistant: latestPosition = index
            case .system: continue
            }
            if let turn = message.turnId, !turn.isEmpty {
                positions[turn] = latestPosition
            }
        }

        // A streamed reply can arrive without a turn ID before the next full snapshot.
        let byPosition = Dictionary(grouping: items) { item in
            item.turnId.flatMap { positions[$0] } ?? latestPosition
        }
        var rows: [ConversationRow] = []
        for index in 0...messages.count {
            if let activity = byPosition[index], let first = activity.first {
                rows.append(.activity(id: "activity-\(first.id)", items: activity))
            }
            if index < messages.count {
                rows.append(.message(messages[index]))
            }
        }
        return rows
    }
}
