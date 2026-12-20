import Foundation
import XCTest
@testable import CoByteUI

final class MessageFileLinkTests: XCTestCase {
    func testEmptyImageLabelUsesDecodedFilename() throws {
        let image = try XCTUnwrap(MessageFileLink.standalone("![](<D:/Demo/图 A%23%25.png>)"))
        XCTAssertEqual(image.title, "图 A#%.png")
        XCTAssertTrue(image.isImage)
        XCTAssertEqual(MessageFileLink.hostPath(for: image.destination), "D:/Demo/图 A#%.png")
    }

    func testPlainPathAndSourceLocation() throws {
        let plain = try XCTUnwrap(MessageFileLink.standalone(#"`D:\repo\notes 1.pdf`"#))
        XCTAssertEqual(MessageFileLink.hostPath(for: plain.destination), "D:/repo/notes 1.pdf")
        let source = try XCTUnwrap(MessageFileLink.standalone("[Code](file:///D:/repo/File.swift:42:3)"))
        XCTAssertEqual(MessageFileLink.hostPath(for: source.destination), "/D:/repo/File.swift")
        XCTAssertFalse(source.isImage)
        XCTAssertNil(MessageFileLink.standalone("[Open](file://server/share/test.pdf)"))
        XCTAssertNil(MessageFileLink.standalone("[Bad](javascript:alert(1))"))
    }

    func testInlineImagesAndFilesSurviveMarkdownAlongsideWebLinksAndCode() {
        let text = MessageFileLink.attributed(
            "See ![](<./images/sample (1).png>) or [PDF](out.pdf#p2) and [web](https://example.com) `[skip](test.txt)`"
        )
        XCTAssertTrue(String(text.characters).contains("sample (1).png"))
        let links = text.runs.compactMap { $0.link }
        XCTAssertEqual(links.compactMap { MessageFileLink.hostPath(for: $0) }, ["./images/sample (1).png", "out.pdf"])
        XCTAssertEqual(links.last?.host, "example.com")
        XCTAssertEqual(links.count, 3)
    }

    func testExternalImageOpensAsWebLink() throws {
        let image = try XCTUnwrap(MessageFileLink.standalone("![](https://example.com/demo.jpg)"))
        XCTAssertEqual(image.title, "demo.jpg")
        XCTAssertEqual(image.destination.scheme, "https")
        XCTAssertNil(MessageFileLink.hostPath(for: image.destination))
        XCTAssertNil(MessageFileLink.standalone("[site](https://example.com)"))
    }
}
