import CoByteCore
import Foundation
import XCTest
@testable import CoByteUI

final class ConversationSyncTests: XCTestCase {
    func testInitialLayoutAndReflowStayAtTheLatestMessage() {
        var state = ConversationScrollState()
        func layout(_ height: CGFloat, _ bottom: CGFloat, viewport: CGFloat = 600) -> Bool {
            state.shouldFollow(
                ConversationViewport(contentHeight: height, viewportHeight: viewport, bottom: bottom),
                loadingHistory: false
            )
        }
        XCTAssertFalse(layout(0, 0))
        XCTAssertTrue(layout(2400, 2400))
        XCTAssertFalse(layout(2400, 600))
        XCTAssertTrue(layout(3200, 1400))
        XCTAssertTrue(layout(2600, 0))
        XCTAssertTrue(layout(2600, 600, viewport: 300))
        XCTAssertTrue(state.isPinned)
    }

    func testReadingAndPrependingHistoryDoNotJumpToLive() {
        var state = ConversationScrollState()
        func layout(_ height: CGFloat, _ bottom: CGFloat, loading: Bool = false) -> Bool {
            state.shouldFollow(
                ConversationViewport(contentHeight: height, viewportHeight: 600, bottom: bottom),
                loadingHistory: loading
            )
        }
        XCTAssertFalse(layout(2400, 600))
        XCTAssertFalse(layout(2400, 681))
        XCTAssertFalse(state.isPinned)
        XCTAssertFalse(layout(2800, 1081))
        XCTAssertFalse(layout(2800, 680))
        XCTAssertTrue(state.isPinned)
        XCTAssertFalse(layout(5600, 3480, loading: true))
        XCTAssertFalse(state.isPinned)
    }

    @MainActor
    func testColdCacheNeedsAFullListEvenAtTheSameSequence() async {
        let scope = UUID().uuidString
        let cache = LocalSnapshotCache(rootDirectory: FileManager.default.temporaryDirectory.appendingPathComponent(scope))
        let store = CockpitShellStore()
        let old = RelayThreadItem(id: "old", projectId: "p", title: "Old")
        let current = RelayThreadItem(id: "current", projectId: "p", title: "Current")
        await cache.saveShellAsync(CachedShellSnapshot(seq: 40, threads: [old]), scope: scope)
        await store.hydrateFromCacheAsync(snapshotCache: cache, scope: scope)
        XCTAssertEqual(store.threads.map(\.id), ["old"])
        XCTAssertNil(store.resumeSequence)
        XCTAssertTrue(store.applyShellReply(.init(seq: 40, threads: [current]), scope: scope, connector: nil))
        await store.hydrateFromCacheAsync(snapshotCache: cache, scope: scope)
        XCTAssertEqual(store.threads.map(\.id), ["current"])
        XCTAssertEqual(store.resumeSequence, 40)
        XCTAssertFalse(store.applyShellReply(.init(seq: 41, threads: [old]), scope: "another", connector: nil))
        await cache.clearAllAsync()
    }

    @MainActor
    func testLateFetchAndReplayedFramesCannotUndoArchiveOrRemoval() async {
        let scope = UUID().uuidString
        let store = CockpitShellStore()
        let open = RelayThreadItem(id: "thread", projectId: "p", title: "Open")
        let archived = RelayThreadItem(
            id: "thread", projectId: "p", title: "Archived", running: true,
            archived: true, pinned: true, pendingApprovalCount: 1
        )
        let initial = RelayShellSnapshotReply(seq: 7, threads: [open])
        XCTAssertTrue(store.applyShellReply(initial, scope: scope, connector: nil))
        XCTAssertTrue(store.applyStreamPayload(.init(seq: 9, threads: [archived]), scope: scope, connector: nil))
        XCTAssertFalse(store.applyShellReply(initial, scope: scope, connector: nil))
        XCTAssertFalse(store.applyStreamPayload(.init(seq: 8, threads: [open]), scope: scope, connector: nil))
        for filter in ThreadListFilter.allCases {
            XCTAssertEqual(store.threads.filter(filter.includes).map(\.id), filter == .archived ? ["thread"] : [])
        }
        XCTAssertTrue(store.applyShellReply(.init(seq: 10, delta: true, threads: [open]), scope: scope, connector: nil))
        XCTAssertEqual(store.threads.filter(ThreadListFilter.active.includes).map(\.id), ["thread"])
        XCTAssertTrue(store.applyShellReply(
            .init(seq: 11, delta: true, removedThreadIds: ["thread"]), scope: scope, connector: nil
        ))
        XCTAssertFalse(store.applyStreamPayload(.init(seq: 10, threads: [open]), scope: scope, connector: nil))
        XCTAssertTrue(store.threads.isEmpty)
    }
}
