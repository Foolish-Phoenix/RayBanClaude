import Foundation

/// Things the app answers or does by itself – instantly, and without the PC or the internet.
/// Everything else goes to Claude.
enum LocalIntent: Equatable {
    case time
    case date
    case phoneBattery
    case glassesBattery
    /// "Set a timer for 10 minutes" – seconds
    case timer(seconds: Int)
    /// "Save a photo for later" – into the gallery only
    case snapPhoto
    /// "Show me photos of the oak boards" – opens the gallery with this search
    case searchGallery(query: String)
    /// "Send this to the server"
    case sendPhotoToServer
    /// "Pin this" – the "before" photo for Pin & Compare
    case pinPhoto
    /// "Compare now" – fresh photo against the pinned one
    case compare(question: String)
    /// "Watch the pot and tell me when it boils"
    case startWatch(what: String)
    case stopWatch
    /// "Be my translator for Spanish" / "translate between English and Spanish"
    case startTranslator(language: String)
    case stopTranslator
    /// "Good morning", "brief me"
    case briefing
    /// "I'm going into a meeting, start recording" – records until "stop recording"
    case startRecording
    case stopRecording
    /// "Convert 5 inches to cm" – the answer is worked out right here
    case convert(answer: String)
    /// "Read this" – only without the PC and Claude (they read better), via the iPhone's text recognition
    case readText
    /// "Note: buy screws" – only without the PC and Claude; kept on the iPhone until sent to the server
    case offlineNote(text: String)
    /// "Play my book" (nil: the last one) / "play the book Dune" / "resume Dune"
    case playBook(title: String?)
    /// "Next chapter"
    case nextChapter
    /// "Check for new books" – the books folder on the PC
    case checkForBooks

    /// Complete as soon as it is said – the app need not wait the full speech pause for more words
    var isClosed: Bool {
        switch self {
        case .time, .date, .phoneBattery, .glassesBattery, .timer, .stopRecording, .stopWatch, .stopTranslator, .briefing,
             .convert, .pinPhoto, .snapPhoto, .nextChapter, .checkForBooks:
            return true
        case .playBook(let title):
            return title == nil
        default:
            return false
        }
    }

    /// Short replies and controls that never continue
    private static let closedPhrases: Set<String> = [
        "stop", "next", "previous", "back", "repeat", "again", "cancel", "yes", "no", "yeah", "nope", "okay", "ok",
        "pause", "continue", "go on", "thanks", "thank you", "done", "next step", "say that again", "never mind",
    ]

    /// "Stop", "what time is it", "set a timer for 5 minutes" → a short pause is enough
    static func isClosedCommand(_ raw: String) -> Bool {
        let text = raw.lowercased().trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters))
        return closedPhrases.contains(text) || (parse(raw)?.isClosed ?? false)
    }

    /// Handled by the iPhone only when Claude can't be reached
    var onlyOffline: Bool {
        switch self {
        case .readText, .offlineNote: return true
        default: return false
        }
    }

    private static let maxConversionWords = 14
    private static let lastBookPhrases: Set<String> = [
        "play my book", "resume my book", "continue my book", "play the book", "resume the book", "continue the book",
        "play my audiobook", "resume my audiobook", "continue my audiobook", "play my audio book", "resume my audio book",
    ]
    private static let bookTitleOpeners = ["play the book ", "play the audiobook ", "play audiobook ", "play the audio book ", "resume "]

    /// The audiobook commands – "resume <title>" only names a book; the view model hands it to Claude if no book matches
    private static func bookIntent(_ text: String, words: [String]) -> LocalIntent? {
        if lastBookPhrases.contains(text) { return .playBook(title: nil) }
        if words.count <= 5, ["next chapter", "skip to the next chapter", "skip this chapter", "skip the chapter"].contains(where: { text.hasPrefix($0) }) {
            return .nextChapter
        }
        if words.count <= 6, ["check for new books", "check for books", "any new books", "check the books folder", "look for new books"]
            .contains(where: { text.hasPrefix($0) }) {
            return .checkForBooks
        }
        guard words.count <= 10, let opener = bookTitleOpeners.first(where: { text.hasPrefix($0) }) else { return nil }
        let title = String(text.dropFirst(opener.count)).trimmingCharacters(in: .whitespaces)
        return title.isEmpty ? nil : .playBook(title: title)
    }

    private static let noteOpeners = ["note:", "note ", "take a note", "make a note", "write down", "write this down", "jot down"]

    /// "Note: buy screws" → "buy screws"; nil when it is not a note or nothing follows
    private static func noteText(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let opener = noteOpeners.first(where: { trimmed.lowercased().hasPrefix($0) }) else { return nil }
        var rest = String(trimmed.dropFirst(opener.count)).trimmingCharacters(in: .whitespaces.union(CharacterSet(charactersIn: ":,")))
        ["that ", "this: "].forEach { if rest.lowercased().hasPrefix($0) { rest = String(rest.dropFirst($0.count)) } }
        return rest.isEmpty ? nil : rest
    }

    /// nil = not a local command (send it to Claude)
    /// - Parameter ownLanguage: the user's speech language code ("en-US") – the translator picks the other language
    static func parse(_ raw: String, ownLanguage: String = "en-US") -> LocalIntent? {
        let text = raw.lowercased()
            .trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters))
        let words = text.split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init)
        guard !words.isEmpty else { return nil }
        let has = { (phrase: String) in text.contains(phrase) }
        let startsWithAny = { (phrases: [String]) in phrases.contains { text.hasPrefix($0) } }

        if startsWithAny(["stop recording", "stop the recording", "end the recording", "end recording", "finish recording"]) {
            return .stopRecording
        }
        if has("start recording") || has("start a recording") || startsWithAny(["record this meeting", "record the meeting", "record this conversation"]) {
            return .startRecording
        }
        if words.count <= maxConversionWords, let answer = UnitConverter.answer(text) { return .convert(answer: answer) }
        if words.count <= 6, startsWithAny(["read this", "read that", "read it", "read the text", "read the sign", "read the label",
                                             "what does it say", "what does this say", "what does that say"]) {
            return .readText
        }
        if let note = noteText(raw) { return .offlineNote(text: note) }
        // Short questions only – "what time does the store close" is for Claude
        if words.count <= 6, startsWithAny(["what time is it", "what's the time", "whats the time", "what is the time", "time please"]) {
            return .time
        }
        if words.count <= 7, startsWithAny(["what's the date", "whats the date", "what is the date", "what day is it", "what's today", "what is today"]) {
            return .date
        }
        if words.count <= 8, has("battery") {
            if has("glasses") { return .glassesBattery }
            if has("phone") || has("my battery") || text == "battery" { return .phoneBattery }
        }
        if let seconds = timerSeconds(words), startsWithAny(["set a timer", "set timer", "timer for", "start a timer", "start timer"]) {
            return .timer(seconds: seconds)
        }
        if startsWithAny(["save a photo for later", "snap a photo for later", "take a photo for later", "save a picture for later",
                          "take a picture for later", "photo for later"]) {
            return .snapPhoto
        }
        if let query = galleryQuery(text) { return .searchGallery(query: query) }
        if has("to the server") || has("on the server"), has("send") || has("save") || has("upload") || has("put") {
            return .sendPhotoToServer
        }
        if startsWithAny(["pin this", "pin that", "pin the photo", "pin this photo", "pin it"]) { return .pinPhoto }
        if startsWithAny(["compare now", "compare it", "compare this", "compare with the pin", "compare to the pin", "what changed", "what's changed", "what has changed"]) {
            return .compare(question: raw)
        }
        if startsWithAny(["stop watching", "stop the watch", "cancel the watch", "quit watching"]) { return .stopWatch }
        if let what = watchTarget(text) { return .startWatch(what: what) }
        if startsWithAny(["stop translating", "stop the translator", "stop translation", "translator off", "end translation"]) {
            return .stopTranslator
        }
        if let language = translatorLanguage(text, ownLanguage: ownLanguage) { return .startTranslator(language: language) }
        if let book = bookIntent(text, words: words) { return book }
        if words.count <= 4, startsWithAny(["good morning", "morning briefing", "brief me", "my briefing", "daily briefing"]) {
            return .briefing
        }
        return nil
    }

    // MARK: - Pieces

    private static let numberWords: [String: Int] = [
        "a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
        "ten": 10, "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20, "thirty": 30, "forty": 40, "forty-five": 45,
        "fifty": 50, "sixty": 60, "ninety": 90,
    ]
    private static let unitSeconds: [String: Int] = [
        "second": 1, "seconds": 1, "sec": 1, "secs": 1, "minute": 60, "minutes": 60, "min": 60, "mins": 60,
        "hour": 3600, "hours": 3600,
    ]
    /// Longest timer the app sets by itself (24 h)
    private static let maxTimerSeconds = 86_400

    /// "10 minutes", "an hour", "1 hour 30 minutes", "half an hour"
    static func timerSeconds(_ words: [String]) -> Int? {
        if words.joined(separator: " ").contains("half an hour") { return 1800 }
        let pairs = zip(words, words.dropFirst()).compactMap { amount, unit -> Int? in
            guard let seconds = unitSeconds[unit], let count = Int(amount) ?? numberWords[amount] else { return nil }
            return count * seconds
        }
        let total = pairs.reduce(0, +)
        return (1...maxTimerSeconds).contains(total) ? total : nil
    }

    /// "show me photos of …", "find the photo of …", "search my photos for …"
    static func galleryQuery(_ text: String) -> String? {
        let openers = ["show me the photos of ", "show me photos of ", "show me the photo of ", "show me the picture of ",
                       "show me pictures of ", "find the photo of ", "find the picture of ", "find photos of ", "find pictures of ",
                       "find my photo of ", "search my photos for ", "search the gallery for ", "search photos for ",
                       "open the photo of ", "where's the photo of ", "where is the photo of "]
        guard let opener = openers.first(where: { text.hasPrefix($0) }) else {
            if ["open the gallery", "show me the gallery", "open my photos", "show my photos", "show me my photos"].contains(text) { return "" }
            return nil
        }
        let query = String(text.dropFirst(opener.count))
        return query.hasPrefix("the ") ? String(query.dropFirst(4)) : query
    }

    /// "watch the pot and tell me when it boils" → "the pot … when it boils"; "let me know when the kettle boils"
    static func watchTarget(_ text: String) -> String? {
        let openers = ["watch ", "keep an eye on ", "let me know when ", "tell me when ", "alert me when "]
        guard let opener = openers.first(where: { text.hasPrefix($0) }) else { return nil }
        let rest = String(text.dropFirst(opener.count))
        // "watch out" / "watch this video" are not watch jobs; a watch job names when to speak up
        let isJob = (opener != "watch " && opener != "keep an eye on ") || rest.contains(" when ") || rest.contains(" if ")
        guard isJob, rest.count > 3 else { return nil }
        return opener.hasSuffix("when ") ? "when \(rest)" : rest
    }

    /// "be my translator for spanish", "translate between english and spanish", "translator mode spanish"
    static func translatorLanguage(_ text: String, ownLanguage: String) -> String? {
        let triggers = ["be my translator", "translator mode", "live translat", "translate between", "translate a conversation",
                        "start translating", "interpret for me", "be my interpreter"]
        guard triggers.contains(where: { text.contains($0) }) else { return nil }
        let own = TranslatorLanguages.name(for: ownLanguage)?.lowercased() ?? "english"
        let named = TranslationLanguages.all.filter { text.contains($0.lowercased()) }
        // "between English and Spanish": the one that is not the user's own language
        return named.first { $0.lowercased() != own } ?? named.first ?? TranslationLanguages.fallback
    }
}

/// Speech codes for the live translator (recognizer and iPhone voice)
enum TranslatorLanguages {
    static let codes: [String: String] = [
        "English": "en-US", "Spanish": "es-ES", "French": "fr-FR", "German": "de-DE", "Italian": "it-IT", "Portuguese": "pt-BR",
        "Dutch": "nl-NL", "Polish": "pl-PL", "Russian": "ru-RU", "Ukrainian": "uk-UA", "Turkish": "tr-TR", "Arabic": "ar-SA",
        "Hebrew": "he-IL", "Hindi": "hi-IN", "Chinese": "zh-CN", "Japanese": "ja-JP", "Korean": "ko-KR", "Vietnamese": "vi-VN",
        "Thai": "th-TH",
    ]

    /// "es-MX" → "Spanish"
    static func name(for code: String) -> String? {
        codes.first { $0.value.prefix(2) == code.prefix(2) }?.key
    }
}
