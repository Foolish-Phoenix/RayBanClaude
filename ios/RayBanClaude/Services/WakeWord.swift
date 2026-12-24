import Foundation
import AVFoundation

/// Detects the wake word ("Hey Balaur", or a head: "Hey Atlas" / "Hey Sage" / "Hey Bella") in the speech
/// recognition text and returns the rest of the sentence as the command.
///
/// A name alone is deliberately not enough – "sage" or "atlas" are ordinary words, and every conversation
/// *about* Balaur would trigger it. The lists contain typical mishearings by the speech recognizer.
enum WakeWord {
    struct Match: Equatable {
        /// The actual command starts here in the original text
        let commandStart: String.Index
        /// Head the user named; nil = "Hey Balaur" (Claude picks the head)
        let head: Head?
    }

    /// Greeting that must come first (already normalized: lowercase, no accents)
    static let greetings = ["hey", "hi", "ok", "okay", "hello", "hallo", "oye", "he", "hei", "ey", "ei", "hay"]

    /// Head names are everyday words in some languages (German "sage" = "say", "Atlas") – "Okay, sage ich dir"
    /// or "Hallo, sage mal" must not wake the app. So a head name needs one of these greetings.
    static let headGreetings = ["hey", "hi", "hay", "hei"]

    /// Names and their mishearings → head (nil = Balaur, Claude picks the head). The recognizer often splits
    /// "Balaur" into several words ("bay lore", "bal or"), so an entry may be a phrase; its words must follow the
    /// greeting in order. Longer phrases come first, so "bal or" wins over "bal".
    static let names: [(phrase: String, head: Head?)] = [
        // Balaur – the standard way to say it is "BAY-lore" (also heard as "BAH-la-oor")
        ("bay lore", nil), ("bay lor", nil), ("bae lore", nil), ("bey lore", nil), ("by lore", nil),
        ("bal or", nil), ("ball or", nil), ("bal our", nil), ("ball our", nil), ("bella or", nil),
        ("balaur", nil), ("balor", nil), ("ballor", nil), ("balore", nil), ("ballore", nil), ("balour", nil),
        ("ballour", nil), ("baylore", nil), ("baylor", nil), ("bailor", nil), ("valor", nil),
        // Short forms: "Bal" and "Lore"
        ("bal", nil), ("ball", nil), ("baal", nil),
        ("lore", nil), ("lor", nil), ("laur", nil), ("lour", nil),
        ("atlas", .atlas), ("atlus", .atlas), ("atles", .atlas),
        ("sage", .sage), ("saige", .sage), ("saje", .sage),
        ("bella", .bella), ("bela", .bella), ("bellah", .bella), ("belah", .bella), ("vella", .bella),
    ]

    /// Helps the speech recognizer spell these words correctly
    static let contextualStrings = ["Hey Balaur", "Balaur", "Hey Baylore", "Baylore", "Hey Bal", "Hey Lore", "Hey Atlas", "Hey Sage", "Hey Bella", "Atlas", "Sage", "Bella"]

    /// Display text in the app
    static let displayName = "“Hey Balaur” – said “Bay-lore” (or “Bal”, “Lore”) – or a head: “Hey Atlas”, “Hey Sage”, “Hey Bella”"

    static func normalize(_ word: String) -> String {
        word.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "en_US")).lowercased()
    }

    /// Earliest wake word in the text, or nil
    static func match(in text: String) -> Match? {
        var words: [(word: String, range: Range<String.Index>)] = []
        text.enumerateSubstrings(in: text.startIndex..<text.endIndex, options: .byWords) { substring, range, _, _ in
            if let substring { words.append((normalize(substring), range)) }
        }
        for index in words.indices.dropFirst() where greetings.contains(words[index - 1].word) {
            for name in names where name.head == nil || headGreetings.contains(words[index - 1].word) {
                let parts = name.phrase.split(separator: " ").map(String.init)
                let end = index + parts.count
                guard end <= words.count, words[index..<end].map(\.word) == parts else { continue }
                return Match(commandStart: words[end - 1].range.upperBound, head: name.head)
            }
        }
        return nil
    }

    /// Head and command after the wake word, without leading punctuation
    /// ("Hey Sage, what's the time?" → (.sage, "what's the time?"))
    static func command(in text: String) -> (head: Head?, command: String)? {
        guard let match = match(in: text) else { return nil }
        let trimSet = CharacterSet.whitespacesAndNewlines.union(.punctuationCharacters)
        return (match.head, String(text[match.commandStart...]).trimmingCharacters(in: trimSet))
    }

    /// A wake word that opens the sentence – "Hey Atlas, ask me a question" said after a tap on the mic, where no
    /// wake word was listened for. A greeting later in the sentence ("I said hey atlas") does not count.
    static func leading(in text: String) -> (head: Head?, command: String)? {
        guard let first = text.split(whereSeparator: { !$0.isLetter }).first,
              greetings.contains(normalize(String(first))),
              let found = command(in: text), !found.command.isEmpty else { return nil }
        return found
    }

    /// A head's name as the first word of a request – "Atlas, do this" (after a mic tap, or after "Hey Balaur") picks
    /// Atlas like "Hey Atlas" would. Only with more words after it: "Atlas" alone stays a question about Atlas.
    static func leadingHead(in text: String) -> (head: Head, command: String)? {
        var first: (word: String, end: String.Index)?
        text.enumerateSubstrings(in: text.startIndex..<text.endIndex, options: .byWords) { substring, range, _, stop in
            if let substring { first = (normalize(substring), range.upperBound) }
            stop = true
        }
        guard let first, let head = names.first(where: { $0.phrase == first.word })?.head else { return nil }
        let trimSet = CharacterSet.whitespacesAndNewlines.union(.punctuationCharacters)
        let rest = String(text[first.end...]).trimmingCharacters(in: trimSet)
        return rest.isEmpty ? nil : (head, rest)
    }

    #if DEBUG
    /// Runs once at launch in debug builds
    static func selfCheck() {
        assert(leadingHead(in: "Atlas, do this")?.head == .atlas)
        assert(leadingHead(in: "Atlas, do this")?.command == "do this")
        assert(leadingHead(in: "bella tell me a story")?.head == .bella)
        assert(leadingHead(in: "Atlas") == nil)
        assert(leadingHead(in: "Balaur, do this") == nil)
        assert(leadingHead(in: "What is an atlas") == nil)
        assert(leading(in: "Hey Atlas, ask me a question")?.head == .atlas)
        assert(leading(in: "Hey Atlas, ask me a question")?.command == "ask me a question")
        assert(leading(in: "Hey Balaur what time is it")?.head == nil && leading(in: "Hey Balaur what time is it") != nil)
        assert(leading(in: "I said hey atlas earlier") == nil)
        assert(leading(in: "Hey Atlas") == nil)
        let cases: [(String, Bool, Head?)] = [
            ("Hey Sage, what's the time?", true, .sage),
            ("Ok Balaur what do you see", true, nil),
            ("Hey bay lore, what's this?", true, nil),
            ("Hey Bal, set a timer", true, nil),
            ("Hey Lore, what am I looking at?", true, nil),
            ("Hey Bella or what's this", true, nil),
            ("Hey Bella, tell me a story", true, .bella),
            ("I said hey atlas earlier", true, .atlas),
            ("Okay, sage ich dir morgen", false, nil),
            ("Hallo, sage mal", false, nil),
            ("He, sage mir", false, nil),
            ("Sage is a herb", false, nil),
        ]
        for (text, wakes, head) in cases {
            let result = match(in: text)
            assert((result != nil) == wakes && (result?.head == head), "WakeWord.match(\(text)) → \(String(describing: result))")
        }
    }
    #endif
}

/// Words that stop an answer while it is being read out ("stop", "be quiet", "that's enough" …).
enum StopPhrase {
    /// Normalized (lowercase, straight apostrophes); the longest phrases come first
    static let phrases = [
        "that's enough", "thats enough", "stop talking", "okay stop", "ok stop", "be quiet", "never mind",
        "stop it", "shut up", "nevermind", "enough", "silence", "cancel", "quiet", "hush", "stop", "stopp",
    ]

    static func words(_ text: String) -> [String] {
        var result: [String] = []
        let straight = text.replacingOccurrences(of: "\u{2019}", with: "'")
        straight.enumerateSubstrings(in: straight.startIndex..<straight.endIndex, options: .byWords) { substring, _, _, _ in
            if let substring { result.append(WakeWord.normalize(substring)) }
        }
        return result
    }

    /// The whole utterance is a stop phrase ("Stop." / "Okay, stop")
    static func isStop(_ text: String) -> Bool {
        phrases.contains(words(text).joined(separator: " "))
    }

    /// While an answer plays: the newest words heard are a stop phrase. A phrase that also occurs in the answer
    /// itself is ignored – that is most likely the app hearing its own voice ("stop the water first …").
    static func endsWithStop(_ heard: String, answer: String) -> Bool {
        let heardWords = words(heard)
        let answerText = " " + words(answer).joined(separator: " ") + " "
        return phrases.contains { phrase in
            let parts = phrase.split(separator: " ").map(String.init)
            return Array(heardWords.suffix(parts.count)) == parts && !answerText.contains(" \(phrase) ")
        }
    }

    #if DEBUG
    /// Runs once at launch in debug builds
    static func selfCheck() {
        assert(isStop("Stop."))
        assert(isStop("Okay, stop"))
        assert(!isStop("Stop the timer"))
        assert(endsWithStop("blah blah stop", answer: "Bake it for thirty minutes."))
        assert(endsWithStop("That\u{2019}s enough", answer: "Bake it for thirty minutes."))
        assert(!endsWithStop("first stop", answer: "First stop the water, then open the valve."))
        assert(!endsWithStop("stop the water", answer: "Bake it for thirty minutes."))
    }
    #endif
}

/// Short two-tone chime as “I'm listening” feedback – generated in memory
/// and played over the active audio route (so also through the glasses).
@MainActor
final class Chime {
    static let shared = Chime()
    private var player: AVAudioPlayer?
    private let wav = Chime.makeWAV()

    func play() {
        do {
            let player = try AVAudioPlayer(data: wav)
            player.volume = 0.7
            player.play()
            self.player = player
        } catch {
            print("[Chime] Playback failed: \(error)")
        }
    }

    /// 16-bit mono WAV with two short sine tones (G5, D6) and soft edges
    private static func makeWAV() -> Data {
        let sampleRate = 44_100.0
        let tones: [(frequency: Double, seconds: Double)] = [(784, 0.09), (1175, 0.13)]
        var samples: [Int16] = []
        for tone in tones {
            let count = Int(sampleRate * tone.seconds)
            let fade = Int(sampleRate * 0.012)
            for i in 0..<count {
                let envelope = min(1.0, Double(min(i, count - i)) / Double(fade))
                let value = sin(2 * .pi * tone.frequency * Double(i) / sampleRate) * envelope * 0.45
                samples.append(Int16(value * Double(Int16.max)))
            }
        }
        var data = Data()
        func append<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
        let byteCount = UInt32(samples.count * 2)
        data.append(contentsOf: Array("RIFF".utf8)); append(UInt32(36) + byteCount)
        data.append(contentsOf: Array("WAVEfmt ".utf8)); append(UInt32(16)); append(UInt16(1)); append(UInt16(1))
        append(UInt32(sampleRate)); append(UInt32(sampleRate) * 2); append(UInt16(2)); append(UInt16(16))
        data.append(contentsOf: Array("data".utf8)); append(byteCount)
        samples.forEach { append($0) }
        return data
    }
}
