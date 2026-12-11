import Foundation
import AVFoundation

/// Detects the wake word ("Hey Hecate", or a head: "Hey Atlas" / "Hey Sage" / "Hey Bella") in the speech
/// recognition text and returns the rest of the sentence as the command.
///
/// A name alone is deliberately not enough – "sage" or "atlas" are ordinary words, and every conversation
/// *about* Hecate would trigger it. The lists contain typical mishearings by the speech recognizer.
enum WakeWord {
    struct Match: Equatable {
        /// The actual command starts here in the original text
        let commandStart: String.Index
        /// Head the user named; nil = "Hey Hecate" (Claude picks the head)
        let head: Head?
    }

    /// Greeting that must come first (already normalized: lowercase, no accents)
    static let greetings = ["hey", "hi", "ok", "okay", "hello", "hallo", "oye", "he", "hei", "ey", "ei", "hay"]

    /// Head names are everyday words in some languages (German "sage" = "say", "Atlas") – "Okay, sage ich dir"
    /// or "Hallo, sage mal" must not wake the app. So a head name needs one of these greetings.
    static let headGreetings = ["hey", "hi", "hay", "hei"]

    /// Names and their mishearings → head (nil = Hecate). The recognizer often splits "Hecate" into
    /// several words ("heck a tee"), so an entry may be a phrase; its words must follow the greeting in order.
    static let names: [(phrase: String, head: Head?)] = [
        ("hecate", nil), ("hekate", nil), ("hecati", nil), ("hekati", nil), ("hecatee", nil), ("heckety", nil),
        ("hecuti", nil), ("heckaty", nil), ("hecka tee", nil), ("hecka tea", nil), ("heck a tee", nil),
        ("heck a tea", nil), ("heck at e", nil), ("hack a tee", nil), ("hack a tea", nil), ("heckle tea", nil), ("hector", nil), ("hecktor", nil),
        ("atlas", .atlas), ("atlus", .atlas), ("atles", .atlas),
        ("sage", .sage), ("saige", .sage), ("saje", .sage),
        ("bella", .bella), ("bela", .bella), ("bellah", .bella), ("belah", .bella), ("vella", .bella),
    ]

    /// Helps the speech recognizer spell these words correctly
    static let contextualStrings = ["Hey Hecate", "Hecate", "Hey Atlas", "Hey Sage", "Hey Bella", "Atlas", "Sage", "Bella"]

    /// Display text in the app
    static let displayName = "“Hey Hecate” – or a head: “Hey Atlas”, “Hey Sage”, “Hey Bella”"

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

    #if DEBUG
    /// Runs once at launch in debug builds
    static func selfCheck() {
        let cases: [(String, Bool, Head?)] = [
            ("Hey Sage, what's the time?", true, .sage),
            ("Ok Hecate what do you see", true, nil),
            ("Hey heck a tee, what's this?", true, nil),
            ("Hey Hector, what am I looking at?", true, nil),
            ("hey hekate turn it off", true, nil),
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
