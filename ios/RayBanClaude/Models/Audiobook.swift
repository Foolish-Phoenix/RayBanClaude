import Foundation

/// A listening position: chapter index and seconds into it, stamped so the newest one wins between phone and server
struct BookPosition: Codable, Equatable {
    var chapter: Int
    var seconds: Double
    /// ISO 8601 with fractional seconds, as JavaScript writes it
    var updated: String
}

/// One chapter as the server keeps it (lib/books.ts); `audio` is set once Kokoro has read it
struct BookChapter: Codable, Equatable {
    let title: String
    let chars: Int
    var audio: String?
    var seconds: Double?

    var isPlayable: Bool { audio != nil }
}

/// An audiobook on the server (`book.json`)
struct Audiobook: Codable, Identifiable, Equatable {
    let id: String
    let title: String
    var author: String?
    let sha256: String
    let added: String
    /// queued, cleaning, rendering, ready or failed
    var status: String
    var chapters: [BookChapter]
    /// The chapter Kokoro stopped at (index)
    var failedAt: Int?
    var error: String?
    var position: BookPosition?
    /// Who reads it ("Lyra"); nil for books voiced before the narrator existed (a head's voice)
    var narrator: String?
    /// While the server voices it: how much of the book is done, 0–100 (nil once ready, or from an older server)
    var progress: Int?

    /// The voiced share for a progress bar, 0…1, or nil when there is nothing to show
    var voicedFraction: Double? {
        guard !isReady, !isFailed, let progress else { return nil }
        return Double(min(max(progress, 0), 100)) / 100
    }

    /// "Read by Lyra" for the player, or nil
    var narratorLine: String? { narrator.map { "Read by \($0)" } }

    /// Chapters that can be played right now
    var playableChapters: Int { chapters.filter(\.isPlayable).count }
    var isFailed: Bool { status == "failed" }
    var isReady: Bool { status == "ready" }

    /// "Reading chapter 7… 42 %", "Stopped at chapter 6 – Retry", or nil when finished
    var progressNote: String? {
        if isFailed {
            // Failed before any chapter could play: the reason ("No text in this PDF …") says what to do
            if playableChapters == 0 { return error ?? "Could not be prepared – Retry" }
            return "Stopped at chapter \((failedAt ?? 0) + 1) – Retry"
        }
        if isReady { return nil }
        let next = chapters.firstIndex { !$0.isPlayable }.map { $0 + 1 } ?? chapters.count
        guard let progress else { return "Reading chapter \(next)…" }
        return "Reading chapter \(next)… \(min(max(progress, 0), 100)) %"
    }

    /// "b-" + 12 hex digits – the only ids the app ever puts into a URL or a path
    static func isSafe(id: String) -> Bool {
        id.range(of: #"^b-[0-9a-f]{12}$"#, options: .regularExpression) != nil
    }

    /// The file name of chapter `index` ("007.mp3")
    static func audioName(_ index: Int) -> String { String(format: "%03d.mp3", index) }
}
