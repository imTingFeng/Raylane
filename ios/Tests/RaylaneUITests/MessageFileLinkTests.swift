import Foundation
import XCTest
#if os(macOS)
import AppKit
import SwiftUI
#endif
@testable import RaylaneUI

final class MessageFileLinkTests: XCTestCase {
    #if os(macOS)
    @MainActor
    func testWrappedTableRowsGrowInTheRenderedLayout() async throws {
        let headers = ["潜在痛点", "为什么会翻车", "破局设计"]
        let text = String(repeating: "面对一个复杂需求硬拆出三个并行子任务，结果互相写冲突。", count: 4)
        let row = ["盲人乱拆单", text, text + " [source](D:/Demo/src/file.ts:223)"]
        let widths = MarkdownTableView.widths(headers: headers, rows: [row], unit: 12)
        XCTAssertEqual(widths, [96, 240, 240])
        @MainActor func height(_ rows: [[String]]) -> CGFloat {
            let view = MarkdownTableView(headers: headers, rows: rows).frame(width: 390)
            return NSHostingView(rootView: view).fittingSize.height
        }
        let short = height([["a", "b", "c"]])
        let one = height([row])
        XCTAssertGreaterThan(one, short + 30)
        XCTAssertGreaterThan(height(Array(repeating: row, count: 5)), one + 4 * (one - short))
    }
    #endif

    func testTableLinksKeepTheirLabelsAndImageTargets() throws {
        let table = "| 类别 | 正面 | 拆件 |\n| --- | --- | --- |\n| 鬼门 | [视角](D:/Demo/正面.png) | [结构](D:/Demo/拆件.png) |"
        guard case .table(_, let rows)? = MarkdownBlockParser.parse(table).first?.kind else {
            return XCTFail("Missing table")
        }
        let images = rows[0].flatMap { MessageFileLink.workspaceImages(in: $0) }
        XCTAssertEqual(images.map(\.title), ["视角", "结构"])
        XCTAssertEqual(images.compactMap { MessageFileLink.hostPath(for: $0.destination) }, ["D:/Demo/正面.png", "D:/Demo/拆件.png"])
    }

    func testOnlyLocalImageLinksBecomeInlinePreviews() {
        let links = MessageFileLink.workspaceImages(in:
            "Before ![](<D:/Demo/图 1.png>) [again](<D:/Demo/图 1.png>) [B](b.JPG) [PDF](c.pdf) ![](https://example.com/x.png) " +
            "`![](code.png)`"
        )
        XCTAssertEqual(links.compactMap { MessageFileLink.hostPath(for: $0.destination) }, ["D:/Demo/图 1.png", "b.JPG"])
    }

    func testTableAndCodeRowsOwnHorizontalGestures() {
        let reply = "Intro\n\n| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n\n~~~text\nwide tree\n~~~"
        let blocks = MarkdownBlockParser.parse(reply)
        XCTAssertEqual(blocks.map(\.scrollsHorizontally), [false, true, true])
        XCTAssertFalse(MarkdownBlockParser.parse("A normal reply").contains(where: \.scrollsHorizontally))
    }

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
