import CoByteCore
import Foundation
import XCTest
@testable import CoBytePluginUI

final class WorkspacePreviewTests: XCTestCase {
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
