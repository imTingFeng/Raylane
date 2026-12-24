import RaylanePluginUI
import XCTest

final class WorkbenchContractTests: XCTestCase {
    func testCitationFormattedMention() {
        let single = RaylaneWorkbenchCitation(filePath: "apps/server/src/ws.ts", startLine: 42)
        XCTAssertEqual(single.formattedMention, "@apps/server/src/ws.ts:L42")

        let range = RaylaneWorkbenchCitation(filePath: "ios/Package.swift", startLine: 10, endLine: 24)
        XCTAssertEqual(range.formattedMention, "@ios/Package.swift:L10-L24")
    }

    func testHorizontalSurfacesSuppressEdgeSwipeBack() {
        XCTAssertTrue(RaylaneWorkbenchTab.gitDiff.suppressesEdgeSwipeBack)
        XCTAssertTrue(RaylaneWorkbenchTab.terminal.suppressesEdgeSwipeBack)
        XCTAssertTrue(RaylaneWorkbenchTab.browserPreview.suppressesEdgeSwipeBack)
        XCTAssertFalse(RaylaneWorkbenchTab.serverSettings.suppressesEdgeSwipeBack)
    }
}
