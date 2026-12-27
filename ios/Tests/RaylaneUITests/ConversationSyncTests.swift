import RaylaneCore
import Foundation
import XCTest
@testable import RaylaneUI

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
    func testRecentsUseOnlyPersonalSendsAcrossShellUpdatesAndCache() async throws {
        let scope = UUID().uuidString
        let store = CockpitShellStore()
        func row(_ id: String, _ sent: UInt64?, _ activity: UInt64, pinned: Bool = false) -> RelayThreadItem {
            RelayThreadItem(
                id: id, projectId: "p", title: id, updatedAtMs: activity, latestUserSentAtMs: sent,
                pinned: pinned, settled: id == "old"
            )
        }
        let initial = RelayShellSnapshotReply(seq: 1, threads: [
            row("automated", 0, 1000), row("old", 100, 900), row("recent", 200, 210), row("pin", 10, 10, pinned: true)
        ])
        XCTAssertTrue(store.applyShellReply(initial, scope: scope, connector: nil))
        XCTAssertEqual(store.threads.map(\.id), ["pin", "recent", "old", "automated"])
        XCTAssertTrue(store.applyStreamPayload(
            .init(seq: 2, threads: [row("old", 100, 2000)]), scope: scope, connector: nil
        ))
        XCTAssertEqual(store.threads.map(\.id), ["pin", "recent", "old", "automated"])
        XCTAssertEqual(store.thread(for: "old")?.updatedAtMs, 2000)
        XCTAssertEqual(store.thread(for: "old")?.latestUserSentAtMs, 100)
        XCTAssertTrue(store.applyShellReply(
            .init(seq: 3, delta: true, threads: [row("old", 300, 2010)]), scope: scope, connector: nil
        ))
        let cache = LocalSnapshotCache(rootDirectory: FileManager.default.temporaryDirectory.appendingPathComponent(scope))
        await store.persistShellAsync(snapshotCache: cache, scope: scope)
        let restored = CockpitShellStore()
        await restored.hydrateFromCacheAsync(snapshotCache: cache, scope: scope)
        XCTAssertEqual(restored.threads.map(\.id), ["pin", "old", "recent", "automated"])
        XCTAssertEqual(restored.thread(for: "old")?.latestUserSentAtMs, 300)
        XCTAssertEqual(restored.thread(for: "automated")?.latestUserSentAtMs, 0)
        await cache.clearAllAsync()

        let legacy = try JSONDecoder().decode(
            RelayThreadItem.self, from: Data(#"{"id":"legacy","projectId":"p","title":"Legacy","updatedAtMs":9999}"#.utf8)
        )
        XCTAssertNil(ThreadSummary(from: legacy).latestUserSentAtMs)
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
