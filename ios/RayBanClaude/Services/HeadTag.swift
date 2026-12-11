import Foundation

/// Direct mode (no PC): Claude starts its answer with a tag like "[atlas]" to name the head that speaks.
/// The tag is stripped before the text is shown or read aloud.
enum HeadTag {
    /// Leading "[atlas]" (any case, spaces inside the brackets) → (.atlas, rest).
    /// No tag or an unknown one → (`Head.fallback`, text unchanged).
    static func parse(_ text: String) -> (head: Head, text: String) {
        let first = parseLeading(text)
        // After a tool round Claude may tag its next text block again ("[sage] Setting it. [sage] Done.") –
        // those tags must not be read aloud either
        return (first.head, removeTags(from: first.text))
    }

    /// "[atlas]", "[ Sage ]" … anywhere in the text (known heads only)
    private static let anyTag = try? NSRegularExpression(
        pattern: "\\s*\\[\\s*(?:" + Head.allCases.map(\.rawValue).joined(separator: "|") + ")\\s*\\]",
        options: [.caseInsensitive])

    private static func removeTags(from text: String) -> String {
        guard let anyTag else { return text }
        let range = NSRange(text.startIndex..., in: text)
        return anyTag.stringByReplacingMatches(in: text, range: range, withTemplate: "")
    }

    private static func parseLeading(_ text: String) -> (head: Head, text: String) {
        let trimmed = text.drop { $0.isWhitespace }
        guard trimmed.first == "[", let close = trimmed.firstIndex(of: "]") else { return (Head.fallback, text) }
        let name = trimmed[trimmed.index(after: trimmed.startIndex)..<close]
            .trimmingCharacters(in: .whitespaces).lowercased()
        guard let head = Head(rawValue: name) else { return (Head.fallback, text) }
        let rest = trimmed[trimmed.index(after: close)...].drop { $0.isWhitespace }
        return (head, String(rest))
    }

    #if DEBUG
    /// Runs once at launch in debug builds
    static func selfCheck() {
        let cases: [(String, Head, String)] = [
            ("[atlas] Knead it.", .atlas, "Knead it."),
            ("[ Bella ]Once", .bella, "Once"),
            ("Hello", .sage, "Hello"),
            ("[hecate] Hi", .sage, "[hecate] Hi"),
            ("[sage] Setting it. [sage] Timer is running.", .sage, "Setting it. Timer is running."),
        ]
        for (input, head, text) in cases {
            let result = parse(input)
            assert(result.head == head && result.text == text, "HeadTag.parse(\(input)) → \(result)")
        }
    }
    #endif
}
