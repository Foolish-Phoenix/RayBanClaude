import Foundation

/// What a glasses gesture (double tap, capture button) does – chosen in Settings → Ray-Ban Meta.
enum GestureAction: String, Codable, CaseIterable, Identifiable {
    /// Listen for a question right away, no "Hey Balaur"
    case listen
    /// Photo, and Claude says what it sees
    case describe
    /// Photo, and Claude translates the text in it into the chosen language
    case translate
    /// Photo, and Claude reads the text in it out loud
    case readText
    /// Photo into the gallery only – nothing is sent, nothing is said
    case photoOnly

    var id: String { rawValue }

    var label: String {
        switch self {
        case .listen: return "Listen for a question"
        case .describe: return "Photo – describe it"
        case .translate: return "Photo – translate the text"
        case .readText: return "Photo – read the text aloud"
        case .photoOnly: return "Photo to the gallery only"
        }
    }

    /// The question that goes to Claude with the photo (nil: no question – listen or gallery only).
    /// Each one names the photo, so `VisionIntent` attaches it.
    func question(translatingInto language: String) -> String? {
        switch self {
        case .listen, .photoOnly: return nil
        case .describe: return "What do you see in this photo?"
        case .translate: return "Translate the text in this photo into \(language). Say only the translation."
        case .readText: return "Read the text in this photo aloud, word for word."
        }
    }
}

/// Languages offered for "Photo – translate the text"
enum TranslationLanguages {
    static let all = [
        "English", "Spanish", "French", "German", "Italian", "Portuguese", "Dutch", "Polish", "Russian",
        "Ukrainian", "Turkish", "Arabic", "Hebrew", "Hindi", "Chinese", "Japanese", "Korean", "Vietnamese", "Thai",
    ]
    static let fallback = "English"
}
