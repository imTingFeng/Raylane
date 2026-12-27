import RaylaneCore
import Foundation
import SwiftUI

// MARK: - Block-Frozen Markdown AST

public enum MarkdownListKind: Equatable, Hashable, Sendable {
    case bullet
    case numbered(Int)
    case checklist(checked: Bool)
}

public enum MarkdownBlockKind: Equatable, Hashable, Sendable {
    case heading(level: Int, text: String)
    case paragraph(text: String)
    case listItem(kind: MarkdownListKind, text: String)
    case blockquote(text: String)
    case table(headers: [String], rows: [[String]])
    case codeBlock(language: String?, code: String)
    case thematicBreak
}

public struct MarkdownBlock: Identifiable, Equatable, Hashable, Sendable {
    public let id: String
    public let kind: MarkdownBlockKind

    var scrollsHorizontally: Bool {
        switch kind {
        case .table, .codeBlock: return true
        default: return false
        }
    }

    public init(id: String, kind: MarkdownBlockKind) {
        self.id = id
        self.kind = kind
    }
}

/// Fast single-pass GFM block parser producing stable `Equatable` blocks so closed blocks
/// freeze during incremental streaming and avoid unnecessary SwiftUI diffing or layout passes.
public enum MarkdownBlockParser {
    public static func parse(_ source: String) -> [MarkdownBlock] {
        guard !source.isEmpty else { return [] }
        let normalized = source.replacingOccurrences(of: "\r\n", with: "\n")
        let lines = normalized.components(separatedBy: "\n")
        var blocks: [MarkdownBlock] = []
        blocks.reserveCapacity(max(4, lines.count / 3))

        var index = 0
        var blockCounter = 0

        func nextId(_ prefix: String) -> String {
            defer { blockCounter += 1 }
            return "\(prefix)-\(blockCounter)"
        }

        while index < lines.count {
            let line = lines[index]
            let trimmed = line.trimmingCharacters(in: .whitespaces)

            if trimmed.isEmpty {
                index += 1
                continue
            }

            // 1. Fenced code block (``` or ~~~)
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
                let fenceChar = trimmed.first!
                let fencePrefix = String(repeating: fenceChar, count: 3)
                let rawLang = trimmed.dropFirst(3).trimmingCharacters(in: .whitespaces)
                let language = rawLang.isEmpty ? nil : rawLang
                index += 1
                var codeLines: [String] = []
                while index < lines.count {
                    let candidate = lines[index]
                    if candidate.trimmingCharacters(in: .whitespaces).hasPrefix(fencePrefix) {
                        index += 1
                        break
                    }
                    codeLines.append(candidate)
                    index += 1
                }
                blocks.append(
                    MarkdownBlock(
                        id: nextId("code"),
                        kind: .codeBlock(language: language, code: codeLines.joined(separator: "\n"))
                    )
                )
                continue
            }

            // 2. Thematic break
            if isThematicBreak(trimmed) {
                blocks.append(MarkdownBlock(id: nextId("hr"), kind: .thematicBreak))
                index += 1
                continue
            }

            // 3. ATX Heading (# .. ####)
            if let heading = parseHeading(trimmed) {
                blocks.append(
                    MarkdownBlock(
                        id: nextId("h\(heading.level)"),
                        kind: .heading(level: heading.level, text: heading.text)
                    )
                )
                index += 1
                continue
            }

            // 4. GFM Pipe Table
            if index + 1 < lines.count,
               line.contains("|"),
               isTableSeparatorLine(lines[index + 1])
            {
                let headers = splitTableCells(line)
                index += 2
                var rows: [[String]] = []
                while index < lines.count {
                    let rowLine = lines[index]
                    let rowTrimmed = rowLine.trimmingCharacters(in: .whitespaces)
                    if rowTrimmed.isEmpty || !rowLine.contains("|") {
                        break
                    }
                    rows.append(splitTableCells(rowLine))
                    index += 1
                }
                blocks.append(
                    MarkdownBlock(
                        id: nextId("tbl"),
                        kind: .table(headers: headers, rows: rows)
                    )
                )
                continue
            }

            // 5. Blockquote
            if trimmed.hasPrefix(">") {
                var quoteLines: [String] = []
                while index < lines.count {
                    let current = lines[index].trimmingCharacters(in: .whitespaces)
                    guard current.hasPrefix(">") else { break }
                    var stripped = current.dropFirst()
                    if stripped.first == " " {
                        stripped = stripped.dropFirst()
                    }
                    quoteLines.append(String(stripped))
                    index += 1
                }
                blocks.append(
                    MarkdownBlock(
                        id: nextId("quote"),
                        kind: .blockquote(text: quoteLines.joined(separator: "\n"))
                    )
                )
                continue
            }

            // 6. List item (checklist, bullet, numbered)
            if let listItem = parseListItem(trimmed) {
                blocks.append(
                    MarkdownBlock(
                        id: nextId("li"),
                        kind: .listItem(kind: listItem.kind, text: listItem.text)
                    )
                )
                index += 1
                continue
            }

            // 7. Paragraph (coalesce consecutive plain lines)
            var paragraphLines: [String] = [line]
            index += 1
            while index < lines.count {
                let nextLine = lines[index]
                let nextTrimmed = nextLine.trimmingCharacters(in: .whitespaces)
                if nextTrimmed.isEmpty
                    || nextTrimmed.hasPrefix("```")
                    || nextTrimmed.hasPrefix("~~~")
                    || nextTrimmed.hasPrefix(">")
                    || isThematicBreak(nextTrimmed)
                    || parseHeading(nextTrimmed) != nil
                    || parseListItem(nextTrimmed) != nil
                    || (index + 1 < lines.count && nextLine.contains("|") && isTableSeparatorLine(lines[index + 1]))
                {
                    break
                }
                paragraphLines.append(nextLine)
                index += 1
            }
            blocks.append(
                MarkdownBlock(
                    id: nextId("p"),
                    kind: .paragraph(text: paragraphLines.joined(separator: "\n"))
                )
            )
        }

        return blocks
    }

    private static func isThematicBreak(_ trimmed: String) -> Bool {
        let compact = trimmed.replacingOccurrences(of: " ", with: "")
        guard compact.count >= 3 else { return false }
        return compact.allSatisfy { $0 == "-" }
            || compact.allSatisfy { $0 == "*" }
            || compact.allSatisfy { $0 == "_" }
    }

    private static func parseHeading(_ trimmed: String) -> (level: Int, text: String)? {
        var hashes = 0
        for ch in trimmed {
            if ch == "#" {
                hashes += 1
            } else {
                break
            }
        }
        guard (1...4).contains(hashes) else { return nil }
        let rest = trimmed.dropFirst(hashes)
        guard rest.first == " " else { return nil }
        return (hashes, rest.trimmingCharacters(in: .whitespaces))
    }

    private static func parseListItem(_ trimmed: String) -> (kind: MarkdownListKind, text: String)? {
        if trimmed.hasPrefix("- [ ] ") || trimmed.hasPrefix("* [ ] ") {
            return (.checklist(checked: false), String(trimmed.dropFirst(6)))
        }
        if trimmed.hasPrefix("- [x] ") || trimmed.hasPrefix("- [X] ")
            || trimmed.hasPrefix("* [x] ") || trimmed.hasPrefix("* [X] ")
        {
            return (.checklist(checked: true), String(trimmed.dropFirst(6)))
        }
        if trimmed.hasPrefix("- ") || trimmed.hasPrefix("* ") || trimmed.hasPrefix("+ ") {
            return (.bullet, String(trimmed.dropFirst(2)))
        }
        if let dotIndex = trimmed.firstIndex(of: ".") {
            let prefix = trimmed[..<dotIndex]
            let afterDot = trimmed.index(after: dotIndex)
            if !prefix.isEmpty,
               prefix.count <= 4,
               let num = Int(prefix),
               afterDot < trimmed.endIndex,
               trimmed[afterDot] == " "
            {
                let rest = String(trimmed[trimmed.index(after: afterDot)...])
                return (.numbered(num), rest)
            }
        }
        return nil
    }

    private static func isTableSeparatorLine(_ line: String) -> Bool {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard trimmed.contains("|") && trimmed.contains("-") else { return false }
        let cells = splitTableCells(trimmed)
        guard !cells.isEmpty else { return false }
        return cells.allSatisfy { cell in
            let c = cell.trimmingCharacters(in: .whitespaces)
            guard !c.isEmpty else { return false }
            return c.allSatisfy { $0 == "-" || $0 == ":" } && c.contains("-")
        }
    }

    private static func splitTableCells(_ line: String) -> [String] {
        var working = line.trimmingCharacters(in: .whitespaces)
        if working.hasPrefix("|") {
            working.removeFirst()
        }
        if working.hasSuffix("|") {
            working.removeLast()
        }
        return working.split(separator: "|", omittingEmptySubsequences: false)
            .map { $0.trimmingCharacters(in: .whitespaces) }
    }
}

// MARK: - Block-Frozen Markdown Renderer

/// Full-width, 120Hz block-frozen Markdown view. Each parsed block renders via `.equatable()`
/// so finished blocks never re-render when new tokens append to the trailing block.
public struct BlockFrozenMarkdownView: View {
    @ObservedObject private var appLanguage = AppLanguageController.shared

    public let markdown: String
    private let blocks: [MarkdownBlock]
    public let onCiteCode: ((String?, String) -> Void)?

    public init(
        markdown: String,
        onCiteCode: ((String?, String) -> Void)? = nil
    ) {
        self.init(markdown: markdown, blocks: MarkdownBlockParser.parse(markdown), onCiteCode: onCiteCode)
    }

    init(markdown: String, blocks: [MarkdownBlock], onCiteCode: ((String?, String) -> Void)?) {
        self.markdown = markdown
        self.blocks = blocks
        self.onCiteCode = onCiteCode
    }

    public var body: some View {
        let locale = appLanguage.resolvedLocale
        VStack(alignment: .leading, spacing: 10) {
            ForEach(blocks) { block in
                FrozenMarkdownBlockRow(block: block, locale: locale, onCiteCode: onCiteCode)
                    .equatable()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct FrozenMarkdownBlockRow: View, Equatable {
    @Environment(\.workspaceImageContext) private var imageContext
    let block: MarkdownBlock
    let locale: ResolvedAppLocale
    let onCiteCode: ((String?, String) -> Void)?

    static func == (lhs: FrozenMarkdownBlockRow, rhs: FrozenMarkdownBlockRow) -> Bool {
        lhs.block == rhs.block && lhs.locale == rhs.locale
    }

    var body: some View {
        switch block.kind {
        case .heading(let level, let text):
            inlineMarkdownText(text)
                .font(headingFont(for: level))
                .fontWeight(.semibold)
                .padding(.top, level <= 2 ? 4 : 2)
                .textSelection(.enabled)

        case .paragraph(let text):
            if let link = MessageFileLink.standalone(text) {
                if let image = imageContext?.image(for: link) {
                    WorkspaceImageThumbnail(image: image, link: link, connector: imageContext?.connector, showTitle: true)
                        .id(image)
                } else {
                    Link(destination: link.destination) {
                        Label(link.title, systemImage: link.isImage ? "photo" : "doc")
                            .multilineTextAlignment(.leading)
                            .lineLimit(3)
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.bordered)
                }
            } else {
                inlineMarkdownText(text)
                    .font(.body)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                inlineImages(text)
            }

        case .listItem(let kind, let text):
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                switch kind {
                case .bullet:
                    Text("•")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(.secondary)
                case .numbered(let number):
                    Text("\(number).")
                        .font(.callout.monospacedDigit().weight(.medium))
                        .foregroundStyle(.secondary)
                case .checklist(let checked):
                    Image(systemName: checked ? "checkmark.square.fill" : "square")
                        .font(.subheadline)
                        .foregroundStyle(checked ? Color.green : .secondary)
                }
                inlineMarkdownText(text)
                    .font(.body)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }
            .padding(.leading, 4)
            inlineImages(text)

        case .blockquote(let text):
            HStack(alignment: .top, spacing: 10) {
                RoundedRectangle(cornerRadius: 2)
                    .fill(Color.accentColor.opacity(0.6))
                    .frame(width: 3)
                inlineMarkdownText(text)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }
            .padding(.vertical, 2)

        case .table(let headers, let rows):
            MarkdownTableView(headers: headers, rows: rows)

        case .codeBlock(let language, let code):
            MarkdownCodeBlockView(
                language: language,
                code: code,
                onCiteCode: onCiteCode
            )

        case .thematicBreak:
            Divider()
                .padding(.vertical, 4)
        }
    }

    private func headingFont(for level: Int) -> Font {
        switch level {
        case 1: return .title2
        case 2: return .title3
        case 3: return .headline
        default: return .subheadline
        }
    }

    @ViewBuilder
    private func inlineImages(_ text: String) -> some View {
        if let imageContext {
            ForEach(MessageFileLink.workspaceImages(in: text), id: \.destination) { link in
                if let image = imageContext.image(for: link) {
                    WorkspaceImageThumbnail(image: image, link: link, connector: imageContext.connector, showTitle: false)
                        .id(image)
                }
            }
        }
    }

    private func inlineMarkdownText(_ raw: String) -> Text {
        Text(MessageFileLink.attributed(raw))
    }
}

// MARK: - Horizontally Scrollable Table

struct MarkdownTableView: View {
    let headers: [String]
    let rows: [[String]]
    @Environment(\.workspaceImageContext) private var imageContext
    @ScaledMetric(relativeTo: .caption) private var unit: CGFloat = 12

    init(headers: [String], rows: [[String]]) {
        self.headers = headers
        self.rows = rows
    }

    static func widths(headers: [String], rows: [[String]], unit: CGFloat) -> [CGFloat] {
        let count = max(headers.count, rows.map(\.count).max() ?? 0)
        var units = Array(repeating: 8, count: count)
        for cells in [headers] + rows {
            for (index, cell) in cells.enumerated() where units[index] < 20 {
                let length = cell.unicodeScalars.prefix(40).reduce(0) { $0 + ($1.isASCII ? 1 : 2) }
                units[index] = min(20, max(units[index], (length + 1) / 2))
            }
        }
        return units.map { CGFloat($0) * unit }
    }

    var body: some View {
        let widths = Self.widths(headers: headers, rows: rows, unit: unit)
        ScrollView(.horizontal, showsIndicators: true) {
            VStack(alignment: .leading, spacing: 0) {
                row(headers, widths: widths, header: true)
                    .background(RaylaneTheme.surfaceSecondary)
                ForEach(Array(rows.enumerated()), id: \.offset) { index, cells in
                    row(cells, widths: widths, header: false)
                        .background(index.isMultiple(of: 2) ? Color.clear : RaylaneTheme.surfaceSecondary.opacity(0.45))
                        .overlay(alignment: .top) { Divider() }
                }
            }
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(RaylaneTheme.separator.opacity(0.55), lineWidth: 0.8))
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    // Propose the final column width before measuring wrapped text. The tallest cell sizes its row.
    private func row(_ cells: [String], widths: [CGFloat], header: Bool) -> some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(widths.indices, id: \.self) { column in
                let cell = column < cells.count ? cells[column] : ""
                VStack(alignment: .leading, spacing: 4) {
                    Text(MessageFileLink.attributed(cell))
                        .font(header ? .caption.weight(.semibold) : .caption)
                        .lineLimit(nil)
                        .fixedSize(horizontal: false, vertical: true)
                    if let imageContext {
                        ForEach(MessageFileLink.workspaceImages(in: cell), id: \.destination) { link in
                            if let image = imageContext.image(for: link) {
                                WorkspaceImageThumbnail(image: image, link: link, connector: imageContext.connector, showTitle: false)
                                    .id(image)
                            }
                        }
                    }
                }
                .frame(width: widths[column], alignment: .topLeading)
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}

// MARK: - Code Block with Syntax Tinting, Line Numbers, Copy & @Cite

private struct MarkdownCodeBlockView: View {
    @ObservedObject private var appLanguage = AppLanguageController.shared

    let language: String?
    let code: String
    let onCiteCode: ((String?, String) -> Void)?

    @State private var copied = false

    private var lines: [String] {
        code.components(separatedBy: "\n")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Sticky Header
            HStack(spacing: 8) {
                Text((language?.isEmpty == false ? language! : "code").lowercased())
                    .font(.caption2.monospaced().weight(.semibold))
                    .foregroundStyle(.secondary)

                Spacer()

                if let onCiteCode {
                    Button {
                        RaylaneHaptics.selection()
                        onCiteCode(language, code)
                    } label: {
                        Label(L10n.tr("Cite", zh: "引用"), systemImage: "at")
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 7)
                            .padding(.vertical, 3)
                            .background(Capsule().fill(Color.accentColor.opacity(0.14)))
                            .foregroundStyle(Color.accentColor)
                    }
                    .buttonStyle(.plain)
                }

                Button {
                    RaylaneClipboard.copy(code)
                    RaylaneHaptics.lightImpact()
                    copied = true
                    Task { @MainActor in
                        try? await Task.sleep(nanoseconds: 1_400_000_000)
                        copied = false
                    }
                } label: {
                    Label(
                        copied ? L10n.tr("Copied", zh: "已复制") : L10n.tr("Copy", zh: "复制"),
                        systemImage: copied ? "checkmark" : "doc.on.doc"
                    )
                    .font(.caption2.weight(.semibold))
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(Capsule().fill(RaylaneTheme.surfacePrimary))
                    .foregroundStyle(copied ? .green : .primary)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(RaylaneTheme.surfaceSecondary)

            Divider()

            // Non-wrapping horizontally scrollable code with line numbers
            ScrollView(.horizontal, showsIndicators: true) {
                HStack(alignment: .top, spacing: 10) {
                    VStack(alignment: .trailing, spacing: 2) {
                        ForEach(Array(lines.enumerated()), id: \.offset) { idx, _ in
                            Text("\(idx + 1)")
                                .font(.system(size: 12, design: .monospaced))
                                .foregroundStyle(.tertiary)
                                .monospacedDigit()
                        }
                    }
                    .padding(.leading, 8)

                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                            Text(LightweightSyntaxHighlighter.highlight(line: line))
                                .font(.system(size: 13, design: .monospaced))
                                .fixedSize(horizontal: true, vertical: false)
                        }
                    }
                    .padding(.trailing, 12)
                    .textSelection(.enabled)
                }
                .fixedSize(horizontal: true, vertical: true)
                .padding(.vertical, 10)
            }
            .background(RaylaneTheme.codeSurface)
        }
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .strokeBorder(RaylaneTheme.separator.opacity(0.55), lineWidth: 0.8)
        )
    }
}

/// Zero-dependency O(n) single-line syntax highlighter for Swift, TypeScript, Python, Rust, Bash, and JSON.
private enum LightweightSyntaxHighlighter {
    private static let keywords: Set<String> = [
        "func", "let", "var", "struct", "class", "enum", "actor", "protocol", "extension",
        "import", "return", "if", "else", "guard", "switch", "case", "default", "for", "while",
        "in", "async", "await", "try", "catch", "throw", "throws", "public", "private", "internal",
        "static", "final", "const", "function", "export", "from", "type", "interface", "def",
        "true", "false", "nil", "null", "undefined", "self", "Self", "mut", "fn", "pub", "match",
    ]

    static func highlight(line: String) -> AttributedString {
        guard !line.isEmpty else { return AttributedString(" ") }
        var result = AttributedString()
        let chars = Array(line)
        var i = 0

        while i < chars.count {
            let ch = chars[i]

            // Line comments (// or #)
            if (ch == "/" && i + 1 < chars.count && chars[i + 1] == "/")
                || (ch == "#" && (i == 0 || chars[i - 1] == " "))
            {
                let rest = String(chars[i...])
                var token = AttributedString(rest)
                token.foregroundColor = .secondary
                result.append(token)
                break
            }

            // String literals ("..." or '...')
            if ch == "\"" || ch == "'" {
                let quote = ch
                var end = i + 1
                var escaped = false
                while end < chars.count {
                    if escaped {
                        escaped = false
                    } else if chars[end] == "\\" {
                        escaped = true
                    } else if chars[end] == quote {
                        end += 1
                        break
                    }
                    end += 1
                }
                var token = AttributedString(String(chars[i..<end]))
                token.foregroundColor = .orange
                result.append(token)
                i = end
                continue
            }

            // Identifiers & keywords
            if ch.isLetter || ch == "_" || ch == "@" {
                var end = i + 1
                while end < chars.count && (chars[end].isLetter || chars[end].isNumber || chars[end] == "_") {
                    end += 1
                }
                let word = String(chars[i..<end])
                var token = AttributedString(word)
                if word.hasPrefix("@") || keywords.contains(word) {
                    token.foregroundColor = .purple
                } else if let first = word.first, first.isUppercase {
                    token.foregroundColor = .teal
                }
                result.append(token)
                i = end
                continue
            }

            // Numeric literals
            if ch.isNumber {
                var end = i + 1
                while end < chars.count && (chars[end].isNumber || chars[end] == "." || chars[end] == "_") {
                    end += 1
                }
                var token = AttributedString(String(chars[i..<end]))
                token.foregroundColor = .blue
                result.append(token)
                i = end
                continue
            }

            result.append(AttributedString(String(ch)))
            i += 1
        }

        return result
    }
}
