import RaylaneCore
import Foundation

/// The host scope is the cache partition. The same path in two worktrees must
/// never share an image, even when the project and filename are identical.
public struct WorkspaceImage: Hashable, Sendable {
    public let scope: String
    public let id: String
    let projectId: String
    let worktree: String?
    let path: String
    let threadId: String

    public init?(scope: String?, projectId: String?, worktree: String?, path: String, threadId: String?) {
        guard let scope, !scope.isEmpty, scope != "default", let projectId, !projectId.isEmpty,
              !path.contains("\0"), !projectId.contains("\0"), worktree?.contains("\0") != true,
              ["png", "jpg", "jpeg", "gif", "webp", "avif", "heic", "heif"].contains(
                (path as NSString).pathExtension.lowercased()
              ) else { return nil }
        self.scope = scope
        self.projectId = projectId
        self.worktree = worktree
        self.path = path
        self.threadId = threadId ?? ""
        self.id = "workspace:" + LocalMediaCache.digestKey([projectId, worktree ?? "", path].joined(separator: "\0"))
    }

    public func cachedThumbnail(cache: LocalMediaCache = .shared) async -> Data? {
        guard await cache.diskBudget > 0 else { return nil }
        return await cache.readData(scope: scope, attachmentId: id, kind: .thumbnail)
    }

    public func refreshThumbnail(
        connector: RelayClientConnector, hasThumbnail: Bool,
        cache: LocalMediaCache = .shared
    ) async throws -> Data? {
        let version = await cache.fileVersion(scope: scope, attachmentId: id, kind: .thumbnail)
        let relative = try await NativeQuickLookCoordinator.resolvePath(
            path, projectId: projectId, worktree: worktree, connector: connector
        )
        let reply = try await MediaTransferCoordinator.shared.workspaceThumbnail(
            connector: connector, projectId: projectId, worktreePath: worktree,
            path: relative, ifRevision: hasThumbnail ? version?.revision : nil
        )
        try Task.checkCancellation()
        guard reply.unchanged != true, let revision = reply.revision, !revision.isEmpty,
              reply.encoding == "base64", let content = reply.content,
              let bytes = Data(base64Encoded: content), !bytes.isEmpty, bytes.count <= 256 * 1024
        else { return nil }
        await store(bytes, kind: .thumbnail, revision: revision, cache: cache)
        return bytes
    }

    func store(
        _ data: Data, kind: MediaCacheItemKind, revision: String, cache: LocalMediaCache = .shared
    ) async {
        let context = HotThreadTracker.shared.evictionContext(
            scope: scope, maxCacheBytes: await cache.diskBudget
        )
        let name = (path as NSString).lastPathComponent
        await cache.store(
            data: data, scope: scope, attachmentId: id, kind: kind, threadId: threadId,
            sourceRevision: revision, fileName: name,
            mimeType: kind == .thumbnail ? "image/webp" : "image/" + (name as NSString).pathExtension.lowercased(),
            reason: kind == .thumbnail ? .autoPrefetch : .userInitiated, evictionContext: context
        )
    }

    enum Original {
        case cached(MediaCacheFileLease, Int)
        case temporary(Data)
    }

    /// Pin the original while Quick Look is open. Reopening a recent image
    /// requires no connection. Older entries use a conditional first chunk.
    func original(
        cache: LocalMediaCache = .shared, online: Bool,
        nowMs: UInt64 = LocalMediaCache.currentNowMs(),
        read: (Int, String?, String?) async throws -> RelayFsOpReply
    ) async throws -> Original {
        let diskEnabled = await cache.diskBudget > 0
        if !diskEnabled, let bytes = await cache.readMemoryOnlyData(scope: scope, attachmentId: id, kind: .original) {
            return .temporary(bytes)
        }
        var first: RelayFsOpReply?
        if diskEnabled, let version = await cache.fileVersion(scope: scope, attachmentId: id, kind: .original),
           let lease = await cache.acquireLease(scope: scope, attachmentId: id, kind: .original) {
            let thumb = await cache.fileVersion(scope: scope, attachmentId: id, kind: .thumbnail)
            let superseded = thumb.map { $0.savedAtMs >= version.savedAtMs && $0.revision != version.revision } ?? false
            let recent = nowMs >= version.savedAtMs && nowMs - version.savedAtMs < 60_000
            if !superseded && (!online || recent) { return .cached(lease, version.sizeBytes) }
            let reply = try await read(0, nil, version.revision)
            if reply.unchanged == true && reply.revision == version.revision && reply.sizeBytes == version.sizeBytes {
                return .cached(lease, version.sizeBytes)
            }
            lease.release()
            first = reply
        }
        var sourceRevision: String?
        let bytes = try await NativeQuickLookCoordinator.downloadWorkspaceFile { offset, revision in
            if offset == 0, let first {
                sourceRevision = first.revision
                return first
            }
            let reply = try await read(offset, revision, nil)
            if offset == 0 { sourceRevision = reply.revision }
            return reply
        }
        if let sourceRevision {
            await store(bytes, kind: .original, revision: sourceRevision, cache: cache)
            if diskEnabled, let lease = await cache.acquireLease(scope: scope, attachmentId: id, kind: .original),
               await cache.fileVersion(scope: scope, attachmentId: id, kind: .original)?.revision == sourceRevision {
                return .cached(lease, bytes.count)
            }
        }
        return .temporary(bytes)
    }
}
