import SwiftUI
import WidgetKit

@main
struct RaylaneWidgetBundle: WidgetBundle {
    var body: some Widget {
        StatusSummaryWidget()
        PendingApprovalsWidget()
        QuickActionsWidget()
        if #available(iOS 16.2, *) {
            ProgressCapsuleWidget()
        }
    }
}
