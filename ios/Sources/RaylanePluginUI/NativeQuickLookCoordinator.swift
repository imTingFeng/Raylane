import RaylaneCore
import Foundation
import SwiftUI

#if os(iOS) && canImport(QuickLook) && canImport(UIKit)
import QuickLook
import UIKit
#endif

/// Represents a protected temporary or cached-lease file prepared for native Quick Look presentation.
public struct NativeQuickLookPreviewItem: Identifiable, Equatable, Sendable {
    public let id: UUID
    public let fileURL: URL
    public let directoryURL: URL
    public let title: String
    public let byteCount: Int
    public let isCachedLease: Bool

    public init(
        id: UUID = UUID(),
        fileURL: URL,
        directoryURL: URL,
        title: String,
        byteCount: Int,
        isCachedLease: Bool = false
    ) {
        self.id = id
        self.fileURL = fileURL
        self.directoryURL = directoryURL
        self.title = title
        self.byteCount = byteCount
        self.isCachedLease = isCachedLease
    }
}

public enum NativeQuickLookError: Swift.Error, Equatable, Sendable, RaylaneLocalizableError {
    case notConnected
    case missingTarget
    case missingProjectContext
    case emptyPayload
    case remoteReadFailed(LocalizedText)

    public func errorDescription(in locale: ResolvedAppLocale) -> String {
        switch self {
        case .notConnected:
            return L10n.tr(
                "Connect to a Raylane host to preview files.",
                zh: "请先连接到 Raylane 主机以预览文件。",
                locale: locale
            )
        case .missingTarget:
            return L10n.tr(
                "Quick Look request requires a filePath or attachmentId.",
                zh: "快速查看请求需要提供文件路径或附件 ID。",
                locale: locale
            )
        case .missingProjectContext:
            return L10n.tr(
                "Project context is required to read a workspace file.",
                zh: "读取工作区文件需要项目上下文。",
                locale: locale
            )
        case .emptyPayload:
            return L10n.tr(
                "The requested file has no previewable content.",
                zh: "请求的文件没有可预览的内容。",
                locale: locale
            )
        case .remoteReadFailed(let detail):
            return detail.localized(in: locale)
        }
    }
}

/// Thread-safe tracker ensuring temporary Quick Look directories are deleted and cached file leases are released
/// even if the coordinator is deallocated mid-preview.
private final class QuickLookTempCleanupBox: @unchecked Sendable {
    private let lock = NSLock()
    private var directoryURL: URL?
    private var activeLease: MediaCacheFileLease?

    func trackTempDirectory(_ url: URL?) {
        lock.lock()
        let previousDir = directoryURL
        let previousLease = activeLease
        directoryURL = url
        activeLease = nil
        lock.unlock()

        previousLease?.release()
        if let previousDir, previousDir != url {
            try? FileManager.default.removeItem(at: previousDir)
        }
    }

    func trackLease(_ lease: MediaCacheFileLease?) {
        lock.lock()
        let previousDir = directoryURL
        let previousLease = activeLease
        directoryURL = nil
        activeLease = lease
        lock.unlock()

        previousLease?.release()
        if let previousDir {
            try? FileManager.default.removeItem(at: previousDir)
        }
    }

    func clear() {
        trackTempDirectory(nil)
    }

    deinit {
        clear()
    }
}

/// Fetches remote workspace files (`fs.ops` `read`) or attachments (`LocalMediaCache` / `media.chunk`) over E2EE,
/// presents leased cached files directly (or protected temp files when uncached), and cleans up on dismissal.
@MainActor
public final class NativeQuickLookCoordinator: ObservableObject {
    @Published public var activeItem: NativeQuickLookPreviewItem?
    @Published public var isLoading: Bool = false
    @Published public var errorMessage: LocalizedBannerMessage?

    private let tempCleanupBox = QuickLookTempCleanupBox()

    nonisolated public init() {}

    /// Loads the requested file/attachment (offline-first for attachments) and prepares a preview for `QLPreviewController`.
    public func openPreview(
        request: WebCoreQuickLookRequest,
        context: RaylaneWorkbenchContext,
        connectionManager: AppConnectionManager
    ) async {
        if let attachmentId = request.attachmentId, !attachmentId.isEmpty {
            let resolvedName = request.fileName?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
                ? request.fileName!
                : attachmentId
            let item = RelayAttachmentItem(
                id: attachmentId,
                name: resolvedName,
                mimeType: request.mimeType ?? "application/octet-stream",
                sizeBytes: 0
            )
            await openAttachmentPreview(
                item: item,
                threadId: context.threadId ?? "",
                scope: connectionManager.activeCacheScope,
                connector: connectionManager.connector
            )
            return
        }

        await openWorkspacePreview(request: request, context: context, connector: connectionManager.connector)
    }

    public func openWorkspacePreview(
        request: WebCoreQuickLookRequest,
        context: RaylaneWorkbenchContext,
        connector: RelayClientConnector?,
        cacheScope: String? = nil
    ) async {
        guard !isLoading else { return }
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }

        do {
            guard let path = request.filePath, !path.isEmpty else { throw NativeQuickLookError.missingTarget }
            guard let project = request.projectId ?? context.projectId, !project.isEmpty else {
                throw NativeQuickLookError.missingProjectContext
            }
            let worktree = request.worktreePath ?? context.worktreePath
            var relative: String?
            func read(_ offset: Int, _ revision: String?, _ ifRevision: String?) async throws -> RelayFsOpReply {
                guard let connector else { throw NativeQuickLookError.notConnected }
                if relative == nil {
                    relative = try await Self.resolvePath(path, projectId: project, worktree: worktree, connector: connector)
                }
                var params: [String: RelayJSONValue] = ["offset": .int(Int64(offset))]
                if let revision { params["revision"] = .string(revision) }
                if let ifRevision { params["ifRevision"] = .string(ifRevision) }
                return try await connector.fsOps(
                    action: "read", projectId: project, worktreePath: worktree,
                    path: relative, extraParams: params
                )
            }
            let image = WorkspaceImage(
                scope: cacheScope, projectId: project, worktree: worktree, path: path, threadId: context.threadId
            )
            let result: WorkspaceImage.Original
            if let image {
                result = try await image.original(online: connector != nil, read: read)
            } else {
                result = .temporary(try await Self.downloadWorkspaceFile { try await read($0, $1, nil) })
            }
            try Task.checkCancellation()
            let name = request.fileName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let title = name.isEmpty ? path : name
            switch result {
            case .cached(let lease, let count):
                tempCleanupBox.trackLease(lease)
                activeItem = NativeQuickLookPreviewItem(
                    fileURL: lease.fileURL, directoryURL: lease.fileURL.deletingLastPathComponent(),
                    title: Self.sanitizeFileName(title, mimeType: request.mimeType),
                    byteCount: count, isCachedLease: true
                )
            case .temporary(let bytes):
                let item = try writeProtectedTempFile(bytes: bytes, preferredName: title, mimeType: request.mimeType)
                tempCleanupBox.trackTempDirectory(item.directoryURL)
                activeItem = item
            }
        } catch is CancellationError {
            return
        } catch {
            errorMessage = LocalizedBannerMessage(error: error)
        }
    }

    /// Loads an attachment offline-first through `MediaTransferCoordinator`, presenting a pinned `LocalMediaCache`
    /// lease directly whenever possible so `QLPreviewController` opens without extra disk copies.
    public func openAttachmentPreview(
        item: RelayAttachmentItem,
        threadId: String,
        scope: String,
        connector: RelayClientConnector?
    ) async {
        isLoading = true
        errorMessage = nil

        do {
            let (bytes, lease) = try await MediaTransferCoordinator.shared.loadOriginal(
                item: item,
                scope: scope,
                threadId: threadId,
                connector: connector
            )
            guard !bytes.isEmpty else {
                lease?.release()
                throw NativeQuickLookError.emptyPayload
            }
            if let lease {
                let preview = NativeQuickLookPreviewItem(
                    fileURL: lease.fileURL,
                    directoryURL: lease.fileURL.deletingLastPathComponent(),
                    title: Self.sanitizeFileName(item.name, mimeType: item.mimeType),
                    byteCount: bytes.count,
                    isCachedLease: true
                )
                tempCleanupBox.trackLease(lease)
                activeItem = preview
            } else {
                let tempItem = try writeProtectedTempFile(
                    bytes: bytes,
                    preferredName: item.name,
                    mimeType: item.mimeType
                )
                tempCleanupBox.trackTempDirectory(tempItem.directoryURL)
                activeItem = tempItem
            }
            isLoading = false
        } catch is CancellationError {
            isLoading = false
        } catch {
            isLoading = false
            errorMessage = LocalizedBannerMessage(error: error)
        }
    }

    /// Dismisses the active Quick Look item, releasing any cached file lease and deleting ephemeral temp directories.
    public func dismissAndCleanup() {
        if let item = activeItem {
            Self.cleanup(item)
        }
        tempCleanupBox.clear()
        activeItem = nil
    }

    /// Removes the temporary Quick Look folder from disk (never removes shared `LocalMediaCache` directories).
    public static func cleanup(_ item: NativeQuickLookPreviewItem) {
        guard !item.isCachedLease else { return }
        try? FileManager.default.removeItem(at: item.directoryURL)
    }

    // MARK: - Remote Fetch & Protected Temp File Creation

    /// Host paths can be Windows paths even on iOS. Only send a relative file
    /// name to fs.ops, which also checks the resolved path on the host.
    nonisolated static func relativePath(_ raw: String, root: String?) throws -> String {
        let denied = NativeQuickLookError.remoteReadFailed(LocalizedText(
            "This file is outside the current workspace.",
            zh: "文件不在当前工作区内。"
        ))
        var path = raw.replacingOccurrences(of: "\\", with: "/")
        guard !path.hasPrefix("//"), !path.contains("\0") else { throw denied }
        let drive = path.range(of: #"^/?[A-Za-z]:/"#, options: .regularExpression) != nil
        if drive && path.hasPrefix("/") { path.removeFirst() }
        if path.hasPrefix("/") || drive {
            guard var base = root?.replacingOccurrences(of: "\\", with: "/"), !base.isEmpty else {
                throw NativeQuickLookError.missingProjectContext
            }
            if !base.hasSuffix("/") { base += "/" }
            guard let prefix = path.range(of: base, options: drive ? [.anchored, .caseInsensitive] : [.anchored]) else {
                throw denied
            }
            path.removeSubrange(prefix)
        }
        let parts = path.split(separator: "/").filter { $0 != "." }
        guard !parts.isEmpty, !parts.contains(".."), !path.contains(":"), !path.hasPrefix("~") else {
            throw denied
        }
        return parts.joined(separator: "/")
    }

    nonisolated static func downloadWorkspaceFile(
        read: (Int, String?) async throws -> RelayFsOpReply
    ) async throws -> Data {
        let invalid = NativeQuickLookError.remoteReadFailed(LocalizedText(
            "The file changed or was incomplete. Reopen it to try again.",
            zh: "文件已更改或传输不完整，请重新打开。"
        ))
        let chunkSize = 512 * 1024
        var data = Data()
        var revision: String?
        var expectedSize: Int?
        while true {
            try Task.checkCancellation()
            let reply = try await read(data.count, revision)
            try Task.checkCancellation()
            guard let size = reply.sizeBytes, size >= 0 else { throw invalid }
            guard size <= 32 * 1024 * 1024 else {
                throw NativeQuickLookError.remoteReadFailed(LocalizedText(
                    "Workspace previews are limited to 32 MiB.", zh: "项目文件预览上限为 32 MiB。"
                ))
            }
            guard size > 0 else { throw NativeQuickLookError.emptyPayload }
            guard let content = reply.content else { throw invalid }
            // Older hosts ignore the offset and return a single text or binary preview.
            if data.isEmpty, reply.offset == nil, reply.revision == nil {
                guard reply.truncated == false, size <= chunkSize else {
                    throw NativeQuickLookError.remoteReadFailed(LocalizedText(
                        "Update Raylane on the host to open files larger than 512 KiB.",
                        zh: "请更新电脑端 Raylane 以打开超过 512 KiB 的文件。"
                    ))
                }
                if reply.encoding == "utf8" {
                    let text = Data(content.utf8)
                    // The host's legacy UTF-8 decoder strips the byte order mark.
                    if text.count + 3 == size { return Data([0xef, 0xbb, 0xbf]) + text }
                    guard text.count == size else { throw invalid }
                    return text
                }
                guard reply.encoding == "base64", let bytes = Data(base64Encoded: content),
                      bytes.count == size else { throw invalid }
                return bytes
            }
            guard reply.offset == data.count, let current = reply.revision, !current.isEmpty,
                  revision == nil || revision == current, expectedSize == nil || expectedSize == size,
                  reply.encoding == "base64", let bytes = Data(base64Encoded: content),
                  bytes.count == min(chunkSize, size - data.count),
                  reply.truncated == (data.count + bytes.count < size) else { throw invalid }
            if data.isEmpty { data.reserveCapacity(size) }
            data.append(bytes)
            if data.count == size { return data }
            revision = current
            expectedSize = size
        }
    }

    nonisolated static func resolvePath(
        _ path: String, projectId: String, worktree: String?, connector: RelayClientConnector
    ) async throws -> String {
        var root = worktree
        if root == nil, path.range(of: #"^([/\\]|[a-zA-Z]:)"#, options: .regularExpression) != nil {
            root = try await connector.fetchProjectDetail(projectId: projectId).workspaceRoot
        }
        return try relativePath(path, root: root)
    }

    private func writeProtectedTempFile(
        bytes: Data,
        preferredName: String,
        mimeType: String?
    ) throws -> NativeQuickLookPreviewItem {
        let id = UUID()
        let baseTemp = FileManager.default.temporaryDirectory
            .appendingPathComponent("RaylaneQuickLook", isDirectory: true)
            .appendingPathComponent(id.uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: baseTemp, withIntermediateDirectories: true)

        let sanitizedName = Self.sanitizeFileName(preferredName, mimeType: mimeType)
        let fileURL = baseTemp.appendingPathComponent(sanitizedName, isDirectory: false)

        #if os(iOS)
        try bytes.write(
            to: fileURL,
            options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
        )
        try? FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
            ofItemAtPath: fileURL.path
        )
        #else
        try bytes.write(to: fileURL, options: [.atomic])
        #endif

        return NativeQuickLookPreviewItem(
            id: id,
            fileURL: fileURL,
            directoryURL: baseTemp,
            title: sanitizedName,
            byteCount: bytes.count
        )
    }

    nonisolated internal static func sanitizeFileName(_ rawName: String, mimeType: String?) -> String {
        let baseComponent = (rawName.replacingOccurrences(of: "\\", with: "/") as NSString).lastPathComponent
        let cleaned = baseComponent
            .components(separatedBy: CharacterSet(charactersIn: "/:\\\0\n\r\t"))
            .joined(separator: "_")
            .trimmingCharacters(in: .whitespacesAndNewlines)

        var fileName = (cleaned.isEmpty || cleaned == "." || cleaned == "..") ? "preview" : cleaned
        let ext = (fileName as NSString).pathExtension
        if ext.isEmpty, let inferred = inferredExtension(forMimeType: mimeType) {
            fileName += ".\(inferred)"
        }
        return fileName
    }

    nonisolated private static func inferredExtension(forMimeType mimeType: String?) -> String? {
        guard let lower = mimeType?.lowercased().split(separator: ";").first.map(String.init)?.trimmingCharacters(in: .whitespaces) else {
            return nil
        }
        switch lower {
        case "application/pdf":
            return "pdf"
        case "image/png":
            return "png"
        case "image/jpeg", "image/jpg":
            return "jpg"
        case "image/webp":
            return "webp"
        case "image/gif":
            return "gif"
        case "image/svg+xml":
            return "svg"
        case "text/markdown":
            return "md"
        case "text/html":
            return "html"
        case "application/json":
            return "json"
        case "text/plain":
            return "txt"
        case "text/csv":
            return "csv"
        default:
            return nil
        }
    }
}

/// SwiftUI wrapper presenting native `QLPreviewController` on iOS (and a clean fallback sheet on macOS).
public struct NativeQuickLookSheetView: View {
    @ObservedObject private var language = AppLanguageController.shared
    public let item: NativeQuickLookPreviewItem
    public let onDismiss: () -> Void

    public init(item: NativeQuickLookPreviewItem, onDismiss: @escaping () -> Void) {
        self.item = item
        self.onDismiss = onDismiss
    }

    public var body: some View {
        #if os(iOS) && canImport(QuickLook) && canImport(UIKit)
        NavigationStack {
            QLPreviewControllerRepresentable(fileURL: item.fileURL)
                .navigationTitle(item.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        ShareLink(item: item.fileURL)
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(L10n.tr("Done", zh: "完成"), action: onDismiss)
                    }
                }
        }
        .onDisappear {
            onDismiss()
        }
        #else
        VStack(spacing: 12) {
            HStack {
                Text(item.title)
                    .font(.headline)
                Spacer()
                Button(L10n.tr("Done", zh: "完成"), action: onDismiss)
            }
            Divider()
            if let text = try? String(contentsOf: item.fileURL, encoding: .utf8) {
                ScrollView {
                    Text(text)
                        .font(.system(size: 12, design: .monospaced))
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                Text(L10n.tr("Binary file (\(item.byteCount) bytes)", zh: "二进制文件（\(item.byteCount) 字节）"))
                    .foregroundStyle(.secondary)
                Spacer()
            }
        }
        .padding()
        .frame(minWidth: 420, minHeight: 320)
        .onDisappear {
            onDismiss()
        }
        #endif
    }
}

#if os(iOS) && canImport(QuickLook) && canImport(UIKit)
private struct QLPreviewControllerRepresentable: UIViewControllerRepresentable {
    let fileURL: URL

    func makeCoordinator() -> Coordinator {
        Coordinator(fileURL: fileURL)
    }

    func makeUIViewController(context: Context) -> QLPreviewController {
        let controller = QLPreviewController()
        controller.dataSource = context.coordinator
        return controller
    }

    func updateUIViewController(_ uiViewController: QLPreviewController, context: Context) {
        if context.coordinator.fileURL != fileURL {
            context.coordinator.fileURL = fileURL
            uiViewController.reloadData()
        }
    }

    final class Coordinator: NSObject, QLPreviewControllerDataSource {
        var fileURL: URL

        init(fileURL: URL) {
            self.fileURL = fileURL
        }

        func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
            1
        }

        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
            fileURL as NSURL
        }
    }
}
#endif
