import Foundation

/// Markdown images with empty alt text disappear in SwiftUI Text. Give each one
/// a visible label and route host paths separately from web URLs.
struct MessageFileLink {
    let title: String
    let destination: URL
    let isImage: Bool

    private static let scheme = "raylane-message-file"
    private static let inline = try! NSRegularExpression(
        pattern: #"(`+)[^`\n]*\1|(?<!\\)(!?)\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|((?:[^()\n]|\([^()\n]*\))+?))\s*\)"#
    )

    static func standalone(_ text: String) -> MessageFileLink? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let range = NSRange(trimmed.startIndex..., in: trimmed)
        if trimmed.contains("]("), let match = inline.firstMatch(in: trimmed, range: range),
           match.range == range {
            return link(match, in: trimmed)
        }
        // A reply may consist of just a host file path, optionally in backticks.
        let path = trimmed.trimmingCharacters(in: CharacterSet(charactersIn: "`"))
        guard !path.contains("\n"), !path.contains("]("),
              path.range(of: #"^(?:/?[A-Za-z]:[/\\]|/|\./|file:/).+\.[\w-]{1,12}$"#, options: .regularExpression) != nil
        else { return nil }
        return make(label: "", target: path, image: false)
    }

    static func attributed(_ text: String) -> AttributedString {
        var markdown = text
        if text.contains("](") {
            let matches = inline.matches(in: text, range: NSRange(text.startIndex..., in: text))
            let output = NSMutableString(string: text)
            for match in matches.reversed() {
                guard let link = link(match, in: text) else { continue }
                let label = link.title.replacingOccurrences(of: "\\", with: "\\\\")
                    .replacingOccurrences(of: "[", with: "\\[")
                    .replacingOccurrences(of: "]", with: "\\]")
                output.replaceCharacters(in: match.range, with: "[\(label)](<\(link.destination.absoluteString)>)")
            }
            markdown = output as String
        }
        return (try? AttributedString(
            markdown: markdown,
            options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        )) ?? AttributedString(text)
    }

    static func hostPath(for url: URL) -> String? {
        guard url.scheme == scheme else { return nil }
        return String(url.absoluteString.dropFirst(scheme.count + 1)).removingPercentEncoding
    }

    static func workspaceImages(in text: String) -> [MessageFileLink] {
        guard text.contains("](") else { return [] }
        var seen = Set<URL>()
        return inline.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { match in
            guard let item = link(match, in: text), item.isImage, item.destination.scheme == scheme,
                  seen.insert(item.destination).inserted else { return nil }
            return item
        }
    }

    private static func link(_ match: NSTextCheckingResult, in text: String) -> MessageFileLink? {
        guard match.range(at: 1).location == NSNotFound,
              let label = Range(match.range(at: 3), in: text),
              let path = Range(match.range(at: 4), in: text) ?? Range(match.range(at: 5), in: text)
        else { return nil }
        let target = String(text[path]).trimmingCharacters(in: .whitespaces)
            .replacingOccurrences(of: #"\s+("[^"]*"|'[^']*')$"#, with: "", options: .regularExpression)
        return make(label: String(text[label]), target: target, image: match.range(at: 2).length > 0)
    }

    private static func make(label: String, target: String, image: Bool) -> MessageFileLink? {
        guard !target.isEmpty, !target.hasPrefix("#"), !target.hasPrefix("?") else { return nil }
        let destination: URL
        let filename: String
        if let url = URL(string: target), let protocolName = url.scheme?.lowercased(),
           ["https", "http"].contains(protocolName),
           let host = url.host, !host.isEmpty {
            guard image else { return nil } // Preserve ordinary Markdown links and their formatting.
            destination = url
            filename = url.lastPathComponent.isEmpty ? host : url.lastPathComponent
        } else {
            var path = target.prefix { $0 != "#" && $0 != "?" }.description
            if path.lowercased().hasPrefix("file://") {
                path = String(path.dropFirst(7))
                guard path.hasPrefix("/") else { return nil }
            }
            path = (path.removingPercentEncoding ?? path).replacingOccurrences(of: "\\", with: "/")
            path = path.replacingOccurrences(of: #":L?\d+(?::\d+|-L?\d+)?$"#, with: "", options: .regularExpression)
            guard !path.isEmpty, !path.hasPrefix("//"),
                  path.range(of: #"^(?!/?[a-zA-Z]:/)[a-zA-Z][a-zA-Z0-9+.-]*:"#, options: .regularExpression) == nil,
                  let escaped = path.addingPercentEncoding(withAllowedCharacters: .alphanumerics),
                  let url = URL(string: "\(scheme):\(escaped)") else { return nil }
            destination = url
            filename = (path as NSString).lastPathComponent
        }
        let caption = label.trimmingCharacters(in: .whitespacesAndNewlines)
        let title = caption.isEmpty ? filename : caption
        let ext = (filename as NSString).pathExtension.lowercased()
        return MessageFileLink(
            title: title.isEmpty ? target : title,
            destination: destination,
            isImage: image || ["png", "jpg", "jpeg", "gif", "webp", "heic", "avif", "svg"].contains(ext)
        )
    }
}
