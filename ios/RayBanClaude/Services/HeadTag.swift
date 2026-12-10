import Foundation

/// Direct mode (no PC): Claude starts its answer with a tag like "[atlas]" to name the head that speaks.
/// The tag is stripped before the text is shown or read aloud.
enum HeadTag {
    /// Leading "[atlas]" (any case, spaces inside the brackets) → (.atlas, rest).
    /// No tag or an unknown one → (`Head.fallback`, text unchanged).
    static func parse(_ text: String) -> (head: Head, text: String) {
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
            ("[ Ziggy ]Once", .ziggy, "Once"),
            ("Hello", .sage, "Hello"),
            ("[hydra] Hi", .sage, "[hydra] Hi"),
        ]
        for (input, head, text) in cases {
            let result = parse(input)
            assert(result.head == head && result.text == text, "HeadTag.parse(\(input)) → \(result)")
        }
    }
    #endif
}
