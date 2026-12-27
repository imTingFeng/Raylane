import RaylaneCore
import XCTest
@testable import RaylaneUI

final class ConversationRowTests: XCTestCase {
    func testHistoryRefreshAndSwipeThroughThreeImageCardsInOneTurn() throws {
        let old = try JSONDecoder().decode(RelayTurnItem.self, from: Data(
            #"{"id":"card","kind":"html_render","title":"Old","html":""}"#.utf8
        ))
        XCTAssertTrue(ConversationRow.needsArtifactRefresh([old]))
        let images = (0..<6).map { RelayAttachmentItem(id: "\($0)", name: "\($0).png", mimeType: "image/png", sizeBytes: 100) }
        let cards = [0, 2, 4].map { index in
            RelayTurnItem(id: "card-\(index)", turnId: "one", kind: "html_render", title: "Art",
                          html: "", images: [images[index], images[index + 1]])
        }
        let other = RelayTurnItem(id: "other", turnId: "two", kind: "html_render", title: "Other",
                                  images: [RelayAttachmentItem(id: "other", name: "other.png", mimeType: "image/png", sizeBytes: 20)])
        let cached = try JSONDecoder().decode([RelayTurnItem].self, from: JSONEncoder().encode(cards))
        let merged = ConversationRow.prependArtifacts(cached, to: [cards[2], other])
        XCTAssertEqual(merged, cards + [other])
        XCTAssertFalse(ConversationRow.needsArtifactRefresh(merged))
        XCTAssertEqual(TurnItemsTimelineView.galleryImages(for: images[3], in: merged), images)
    }

    func testEachTurnEndsWithItsReplyEvenWhenWorkArrivesOutOfOrder() {
        let messages = [
            StreamMessage(id: "q1", role: .user, text: "First"),
            StreamMessage(id: "progress", role: .assistant, text: "Checking", turnId: "one"),
            StreamMessage(id: "a1", role: .assistant, text: "Done", turnId: "one"),
            StreamMessage(id: "q2", role: .user, text: "Second", turnId: "two"),
            StreamMessage(id: "a2", role: .assistant, text: "Done", turnId: "two"),
        ]
        let items = [
            RelayTurnItem(id: "run", turnId: "two", kind: "tool_call", title: "Command"),
            RelayTurnItem(id: "read", turnId: "one", kind: "tool_call", title: "Read"),
            RelayTurnItem(id: "edit", turnId: "one", kind: "tool_call", title: "Edit"),
        ]
        let rows = ConversationRow.rows(messages: messages, items: items)
        XCTAssertEqual(rows.map(\.id), ["q1", "progress", "activity-read", "a1", "q2", "activity-run", "a2"])
        guard case .activity(_, let first)? = rows.dropFirst(2).first else {
            return XCTFail("Missing work for the first turn")
        }
        XCTAssertEqual(first.map(\.id), ["read", "edit"])
    }

    func testLiveWorkKeepsItsIdentityBeforeTheFirstUntaggedDeltaAndFinalReply() {
        let prompt = StreamMessage(id: "q", role: .user, text: "Check")
        let work = RelayTurnItem(id: "run", turnId: "new", kind: "tool_call", title: "Command")
        let more = RelayTurnItem(id: "more", turnId: "new", kind: "reasoning", title: "Review")
        let waiting = ConversationRow.rows(messages: [prompt], items: [work])
        XCTAssertEqual(waiting.map(\.id), ["q", "activity-run"])
        for turn in [nil, "new"] {
            let reply = StreamMessage(id: "a", role: .assistant, text: "Result", turnId: turn)
            let rows = ConversationRow.rows(messages: [prompt, reply], items: [work, more])
            XCTAssertEqual(rows.map(\.id), ["q", "activity-run", "a"])
        }
    }

    func testUntaggedWorkDoesNotObscureTheReplyOrRequireMessages() {
        let work = RelayTurnItem(id: "tool", kind: "tool_call", title: "Tool")
        let reply = StreamMessage(id: "a", role: .assistant, text: "Result")
        XCTAssertEqual(ConversationRow.rows(messages: [], items: [work]).map(\.id), ["activity-tool"])
        XCTAssertEqual(ConversationRow.rows(messages: [reply], items: [work]).map(\.id), ["activity-tool", "a"])
        XCTAssertEqual(ConversationRow.rows(messages: [reply], items: []).map(\.id), ["a"])
    }

    func testOnlyExecutionDetailsAreHiddenByDefault() {
        let kinds = ["tool_call", "reasoning", "task_list", "checkpoint", "html_render", "system"]
        let items = kinds.map { RelayTurnItem(id: $0, kind: $0, title: $0) }
        XCTAssertEqual(items.filter(TurnItemGrouping.isExecutionDetail).map(\.kind), ["tool_call", "reasoning"])
    }

    func testProjectOrderIgnoresCaseAndComparesNumbersNaturally() {
        let projects = [
            ProjectSummary(id: "z", title: "Zoo"),
            ProjectSummary(id: "b", title: "App2"),
            ProjectSummary(id: "c", title: "app10"),
            ProjectSummary(id: "a", title: "app2"),
        ]
        XCTAssertEqual(projects.sortedByProjectName().map(\.id), ["a", "b", "c", "z"])
    }
}
