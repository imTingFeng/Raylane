import RaylaneCore
import Foundation
import WebKit

/// Owns one ephemeral WebKit data channel. Never shares a page or message handler with the workbench.
@MainActor
public final class WebKitRTCPeer: NSObject, WebRTCPeer, WKNavigationDelegate {
    private typealias Frames = AsyncThrowingStream<Data, Error>

    /// A bounded reply or event stream with a deadline for the first response.
    private struct Pending {
        let sink: Frames.Continuation
        let timeout: TimeInterval
        var timer: Task<Void, Never>?
    }

    /// WKUserContentController retains its handlers; avoid retaining the peer through its own view.
    @MainActor
    private final class Handler: NSObject, WKScriptMessageHandler {
        weak var owner: WebKitRTCPeer?

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any] else { return }
            owner?.receive(body)
        }
    }

    private let onClose: @MainActor () -> Void
    private var view: WKWebView?
    private var closed = false
    private var nextID = 0
    private var pending: [Int: Pending] = [:]
    private var allowPrivate = false
    private var initialNavigation = true

    /// Create a single-use peer. The owner removes the route synchronously on closure.
    public init(onClose: @escaping @MainActor () -> Void) {
        self.onClose = onClose
        super.init()
    }

    public func offer(allowPrivatePeers: Bool) async throws -> String {
        guard !closed, view == nil,
              let url = Bundle.module.url(forResource: "ios-rtc", withExtension: "js", subdirectory: "RTC")
                ?? Bundle.module.url(forResource: "ios-rtc", withExtension: "js")
        else { throw URLError(.unsupportedURL) }
        let source = try String(contentsOf: url, encoding: .utf8)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let handler = Handler()
        handler.owner = self
        config.userContentController.add(handler, name: "raylaneRtc")
        config.userContentController.addUserScript(
            WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
        )
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        view = webView
        allowPrivate = allowPrivatePeers
        let frames = try listen(id: 0, timeout: 6)
        // A secure base origin for WebRTC. The document and its only script both come from the app.
        webView.loadHTMLString(
            #"<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'">"#,
            baseURL: URL(string: "https://localhost/")
        )
        return String(decoding: try await first(frames), as: UTF8.self)
    }

    public func accept(answer: String) async throws {
        let frames = try listen(id: 0, timeout: 10)
        send(["type": "rtc.answer", "gen": 1, "sdp": answer])
        _ = try await first(frames)
    }

    public func exchange(_ wire: RemoteRequest, timeout: TimeInterval) async throws -> RelayHTTPResponse {
        let frames = try request(wire, route: "exchange", timeout: timeout)
        return RelayHTTPResponse(statusCode: 200, body: try await first(frames))
    }

    public func events(_ wire: RemoteRequest, idleTimeout: TimeInterval) async throws -> AsyncThrowingStream<Data, Error> {
        try request(wire, route: "events", timeout: idleTimeout)
    }

    private func request(_ wire: RemoteRequest, route: String, timeout: TimeInterval) throws -> Frames {
        let payload = try JSONSerialization.jsonObject(with: JSONEncoder().encode(wire))
        nextID += 1
        let frames = try listen(id: nextID, timeout: timeout)
        send(["type": "rtc.request", "gen": 1, "id": nextID, "route": route, "wire": payload])
        return frames
    }

    private func first(_ frames: Frames) async throws -> Data {
        for try await data in frames { return data }
        try Task.checkCancellation()
        throw URLError(.networkConnectionLost)
    }

    private func listen(id: Int, timeout: TimeInterval) throws -> Frames {
        try Task.checkCancellation()
        guard !closed, pending[id] == nil, pending.count < 12 else {
            throw URLError(.networkConnectionLost)
        }
        let (stream, sink) = Frames.makeStream(bufferingPolicy: .bufferingOldest(32))
        pending[id] = Pending(sink: sink, timeout: timeout)
        resetTimer(id)
        sink.onTermination = { [weak self] reason in
            guard case .cancelled = reason else { return }
            Task { @MainActor in self?.cancel(id) }
        }
        return stream
    }

    private func resetTimer(_ id: Int) {
        guard let entry = pending[id] else { return }
        entry.timer?.cancel()
        let timeout = entry.timeout
        pending[id]?.timer = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(timeout)) } catch { return }
            self?.cancel(id, error: URLError(.timedOut))
        }
    }

    private func cancel(_ id: Int, error: Error = CancellationError()) {
        guard let entry = pending.removeValue(forKey: id) else { return }
        entry.timer?.cancel()
        entry.sink.finish(throwing: error)
        if id > 0 { send(["type": "rtc.cancel", "id": id]) }
    }

    private func send(_ notice: [String: Any]) {
        view?.callAsyncJavaScript("window.raylaneRtc(notice)", arguments: ["notice": notice],
                                  in: nil, in: .page) { [weak self] result in
            if case .failure = result { self?.close() }
        }
    }

    private func receive(_ message: [String: Any]) {
        guard !closed, let type = message["type"] as? String else { return }
        if type == "rtc.ready" {
            send(["type": "rtc.connect", "gen": 1, "allowPrivatePeers": allowPrivate])
            return
        }
        if type == "rtc.state", message["state"] as? String == "closed" {
            close()
            return
        }
        let id = message["id"] as? Int ?? 0
        guard let entry = pending[id] else { return }
        switch type {
        case "rtc.offer":
            guard let sdp = message["sdp"] as? String, !sdp.isEmpty else { close(); return }
            entry.sink.yield(Data(sdp.utf8))
        case "rtc.state":
            guard message["state"] as? String == "open" else { close(); return }
            entry.sink.yield(Data())
        case "rtc.response":
            guard let body = message["body"] as? [String: String],
                  let data = try? JSONSerialization.data(withJSONObject: body) else {
                fail(id, status: message["status"] as? Int)
                return
            }
            entry.sink.yield(data)
        case "rtc.started":
            // The data channel has no SSE comment keepalives. Encrypted heartbeats check it instead.
            entry.timer?.cancel()
            return
        case "rtc.chunk":
            guard let text = message["text"] as? String else { close(); return }
            if case .dropped = entry.sink.yield(Data(text.utf8)) { close(); return }
            return
        case "rtc.end":
            if message["error"] != nil {
                fail(id, status: message["status"] as? Int)
                return
            }
        default:
            return
        }
        pending.removeValue(forKey: id)?.timer?.cancel()
        entry.sink.finish()
    }

    private func fail(_ id: Int, status: Int?) {
        guard let status, status >= 400 else { cancel(id, error: URLError(.networkConnectionLost)); return }
        let error: RelayClientConnectorError = status == 403 ? .forbidden : .httpError(statusCode: status, message: nil)
        cancel(id, error: error)
    }

    public func close() {
        guard !closed else { return }
        closed = true
        send(["type": "rtc.close", "gen": 1])
        view?.configuration.userContentController.removeScriptMessageHandler(forName: "raylaneRtc")
        view?.stopLoading()
        view = nil
        for id in Array(pending.keys) { cancel(id, error: URLError(.networkConnectionLost)) }
        onClose()
    }

    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { close() }

    public func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allowed = initialNavigation && action.targetFrame?.isMainFrame == true
        initialNavigation = false
        decisionHandler(allowed ? .allow : .cancel)
    }
}
