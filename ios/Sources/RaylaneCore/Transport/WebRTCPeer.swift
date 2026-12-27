import Foundation

/// One ordered data channel for one paired host. Only sealed wire messages cross this boundary.
@MainActor
public protocol WebRTCPeer: AnyObject, Sendable {
    /// Gather an offer without advertising private addresses when LAN is disabled.
    func offer(allowPrivatePeers: Bool) async throws -> String
    /// Apply the authenticated answer and wait until the channel opens.
    func accept(answer: String) async throws
    /// Return the sealed response or the gateway status for a single encrypted request.
    func exchange(_ wire: RemoteRequest, timeout: TimeInterval) async throws -> RelayHTTPResponse
    /// Deliver bounded SSE chunks until cancellation, timeout or channel loss.
    func events(_ wire: RemoteRequest, idleTimeout: TimeInterval) async throws -> AsyncThrowingStream<Data, Error>
    /// Cancel outstanding operations and notify the route owner once.
    func close()
}

/// Main-actor publication keeps host switches and channel closure atomic with the UI.
@MainActor
final class WebRTCRoute {
    nonisolated init() {}
    var peer: (any WebRTCPeer)?
    var onLanLoss: (@MainActor () -> Void)?

    func notifyLanLoss() { onLanLoss?() }
}
