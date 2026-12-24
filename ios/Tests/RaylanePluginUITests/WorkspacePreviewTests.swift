import RaylaneCore
import Foundation
import XCTest
@testable import RaylanePluginUI

final class WorkspacePreviewTests: XCTestCase {
    private func image(scope: String = "host-a", worktree: String = "D:/repo") throws -> WorkspaceImage {
        try XCTUnwrap(WorkspaceImage(
            scope: scope, projectId: "project", worktree: worktree, path: "out/picture.png", threadId: "thread"
        ))
    }

    func testImageCacheIsIsolatedAndNeverUsesUnpairedDefaultScope() throws {
        let first = try image()
        XCTAssertNotEqual(first.id, try image(worktree: "D:/other").id)
        XCTAssertNil(WorkspaceImage(scope: "default", projectId: "p", worktree: nil, path: "x.png", threadId: nil))
        XCTAssertNil(WorkspaceImage(scope: "a", projectId: "p", worktree: nil, path: "x.pdf", threadId: nil))
    }

    func testReopenAndRelaunchUseLocalOriginalWithoutNetworkAndIsolateHosts() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let cache = LocalMediaCache(rootDirectory: root)
        let file = try image()
        let bytes = Data([0, 1, 2, 255])
        let result = try await file.original(cache: cache, online: true) { offset, _, cached in
            XCTAssertEqual(offset, 0)
            XCTAssertNil(cached)
            return RelayFsOpReply(offset: 0, revision: "v1", sizeBytes: bytes.count, truncated: false,
                                  encoding: "base64", content: bytes.base64EncodedString())
        }
        guard case .cached(let lease, _) = result else { return XCTFail("Expected a cache lease") }
        let url = lease.fileURL
        lease.release()
        await file.store(bytes, kind: .thumbnail, revision: "v1", cache: cache)
        await cache.flushNow()
        let reopened = LocalMediaCache(rootDirectory: root)
        for (reader, online) in [(cache, true), (reopened, false)] {
            let original = try await file.original(cache: reader, online: online) { _, _, _ in
                XCTFail("Repeated preview fetched the original again")
                throw CancellationError()
            }
            guard case .cached(let hit, let size) = original else { return XCTFail("Expected disk hit") }
            XCTAssertEqual(hit.fileURL, url)
            XCTAssertEqual(size, bytes.count)
            XCTAssertEqual(try Data(contentsOf: hit.fileURL), bytes)
            hit.release()
            let thumb = await file.cachedThumbnail(cache: reader)
            XCTAssertEqual(thumb, bytes)
        }
        let foreign = try image(scope: "host-b")
        let other = await foreign.cachedThumbnail(cache: reopened)
        XCTAssertNil(other)
        await reopened.clearAllAsync()
        let cleared = await file.cachedThumbnail(cache: reopened)
        XCTAssertNil(cleared)
        XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))
    }

    func testOlderImageRevalidatesWithoutBytesAndChangedFileUsesFirstChunkOnce() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let cache = LocalMediaCache(rootDirectory: root)
        let file = try image()
        await file.store(Data([1]), kind: .original, revision: "v1", cache: cache)
        let hit = try await file.original(cache: cache, online: true, nowMs: .max) { _, _, known in
            XCTAssertEqual(known, "v1")
            return RelayFsOpReply(revision: "v1", unchanged: true, sizeBytes: 1)
        }
        guard case .cached(let lease, _) = hit else { return XCTFail("Expected a validated lease") }
        lease.release()
        await file.store(Data([2]), kind: .thumbnail, revision: "v2", cache: cache)
        var reads = 0
        let updated = try await file.original(cache: cache, online: true) { offset, _, known in
            reads += 1
            XCTAssertEqual(known, "v1")
            XCTAssertEqual(offset, 0)
            return RelayFsOpReply(offset: 0, revision: "v2", sizeBytes: 1, truncated: false,
                                  encoding: "base64", content: "Ag==")
        }
        XCTAssertEqual(reads, 1)
        guard case .cached(let replacement, _) = updated else { return XCTFail("Expected new image") }
        XCTAssertEqual(try Data(contentsOf: replacement.fileURL), Data([2]))
        replacement.release()
        await cache.clearAllAsync()
    }

    func testPathsRemainInsideWorkspace() throws {
        let relative = NativeQuickLookCoordinator.relativePath
        XCTAssertEqual(try relative("/D:/DEMO/img/p.png", #"d:\demo"#), "img/p.png")
        XCTAssertEqual(try relative("/tmp/demo/file", "/tmp/demo/"), "file")
        XCTAssertEqual(try relative("./notes.md", nil), "notes.md")
        for path in ["D:/demo2/p.png", "E:/demo/p.png", "../file", #"img\..\file"#, "//server/share", "~/.profile"] {
            XCTAssertThrowsError(try relative(path, "D:/demo"))
        }
        XCTAssertThrowsError(try relative("/tmp/Demo/test", "/tmp/demo"))
    }

    func testDownloadReassemblesExactBytesAndEchoesRevision() async throws {
        let first = Data(repeating: 255, count: 512 * 1024)
        let last = Data([0, 23, 128])
        let result = try await NativeQuickLookCoordinator.downloadWorkspaceFile { offset, revision in
            XCTAssertEqual(revision, offset == 0 ? nil : "rev1")
            XCTAssertTrue(offset == 0 || offset == first.count)
            return RelayFsOpReply(
                offset: offset, revision: "rev1", sizeBytes: first.count + last.count,
                truncated: offset == 0, encoding: "base64",
                content: (offset == 0 ? first : last).base64EncodedString()
            )
        }
        XCTAssertEqual(result, first + last)
    }

    func testOldHostSupportsSmallTextAndBinary() async throws {
        let text = try await NativeQuickLookCoordinator.downloadWorkspaceFile { _, _ in
            RelayFsOpReply(sizeBytes: 3, truncated: false, encoding: "utf8", content: "图")
        }
        XCTAssertEqual(text, Data("图".utf8))
        let binary = try await NativeQuickLookCoordinator.downloadWorkspaceFile { _, _ in
            RelayFsOpReply(sizeBytes: 2, truncated: false, encoding: "base64", content: "AP8=")
        }
        XCTAssertEqual(binary, Data([0, 255]))
    }

    func testRejectsPartialOrMalformedFiles() async {
        let invalid = [
            RelayFsOpReply(sizeBytes: 524289, truncated: true, encoding: "utf8", content: "partial"),
            RelayFsOpReply(offset: 0, revision: "r", sizeBytes: 33554433, truncated: true, encoding: "base64", content: "AA=="),
            RelayFsOpReply(offset: 0, revision: "r", sizeBytes: 1, truncated: false, encoding: "base64", content: "???"),
            RelayFsOpReply(offset: 1, revision: "r", sizeBytes: 1, truncated: false, encoding: "base64", content: "AA=="),
            RelayFsOpReply(offset: 0, revision: "r", sizeBytes: 2, truncated: false, encoding: "base64", content: "AA==")
        ]
        for reply in invalid {
            do {
                _ = try await NativeQuickLookCoordinator.downloadWorkspaceFile { _, _ in reply }
                XCTFail("Unexpected preview for invalid file")
            } catch {
                XCTAssertTrue(error is NativeQuickLookError)
            }
        }
    }

    func testRejectsChangedRevisionBeforeSaving() async {
        let first = Data(repeating: 0, count: 512 * 1024)
        do {
            _ = try await NativeQuickLookCoordinator.downloadWorkspaceFile { offset, _ in
                RelayFsOpReply(
                    offset: offset, revision: offset == 0 ? "one" : "two",
                    sizeBytes: first.count + 1, truncated: offset == 0, encoding: "base64",
                    content: offset == 0 ? first.base64EncodedString() : "AA=="
                )
            }
            XCTFail("Unexpected preview for changed file")
        } catch {
            XCTAssertTrue(error is NativeQuickLookError)
        }
    }
}
