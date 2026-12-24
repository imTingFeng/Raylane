import SwiftUI
import WidgetKit

@main
struct RaylaneWidgetBundle: WidgetBundle {
    var body: some Widget {
        RaylaneCockpitStatusWidget()
        #if canImport(ActivityKit)
        RaylaneRunLiveActivityWidget()
        #endif
    }
}
