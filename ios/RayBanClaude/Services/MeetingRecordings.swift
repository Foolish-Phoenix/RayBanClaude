import AVFoundation
import Foundation
import Speech

/// Meeting recordings kept on the iPhone (Documents/Recordings) – audio plus a text transcript next to it
enum MeetingRecordings {
    struct Recording: Identifiable, Equatable {
        let url: URL
        let date: Date
        let duration: TimeInterval
        var id: URL { url }
        var name: String { url.deletingPathExtension().lastPathComponent }
        /// The transcript text file, once it exists
        var transcriptURL: URL? {
            let url = MeetingRecordings.transcriptURL(for: self.url)
            return FileManager.default.fileExists(atPath: url.path) ? url : nil
        }
    }

    private static let audioExtension = "m4a"
    private static let transcriptExtension = "txt"

    static var folder: URL {
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let folder = documents.appendingPathComponent("Recordings", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    /// "Meeting 2026-12-12 14.05.m4a"
    static func newURL(at date: Date = Date()) -> URL {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd HH.mm"
        let base = "Meeting \(formatter.string(from: date))"
        let first = folder.appendingPathComponent(base).appendingPathExtension(audioExtension)
        guard FileManager.default.fileExists(atPath: first.path) else { return first }
        // Two recordings in the same minute
        return folder.appendingPathComponent("\(base) \(UUID().uuidString.prefix(4))").appendingPathExtension(audioExtension)
    }

    /// Newest first
    static func all() -> [Recording] {
        let keys: [URLResourceKey] = [.creationDateKey]
        let urls = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: keys)) ?? []
        return urls.filter { $0.pathExtension == audioExtension }
            .map { url in
                let date = (try? url.resourceValues(forKeys: Set(keys)).creationDate) ?? .distantPast
                return Recording(url: url, date: date, duration: duration(of: url))
            }
            .sorted { $0.date > $1.date }
    }

    static func duration(of url: URL) -> TimeInterval {
        guard let file = try? AVAudioFile(forReading: url), file.fileFormat.sampleRate > 0 else { return 0 }
        return Double(file.length) / file.fileFormat.sampleRate
    }

    static func delete(_ recording: Recording) {
        try? FileManager.default.removeItem(at: recording.url)
        if let transcript = recording.transcriptURL { try? FileManager.default.removeItem(at: transcript) }
    }

    static func transcriptURL(for audio: URL) -> URL {
        audio.deletingPathExtension().appendingPathExtension(transcriptExtension)
    }

    static func saveTranscript(_ text: String, for audio: URL) {
        try? text.write(to: transcriptURL(for: audio), atomically: true, encoding: .utf8)
    }

    /// Speech-to-text of a whole recording, on the iPhone when it can (no length limit, nothing leaves the phone).
    /// - Returns: nil when speech recognition is unavailable or failed; "" when nobody spoke
    static func transcribe(_ url: URL, language: String) async -> String? {
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: language)), recognizer.isAvailable else { return nil }
        let request = SFSpeechURLRecognitionRequest(url: url)
        request.shouldReportPartialResults = false
        request.addsPunctuation = true
        if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        let once = ResumeOnce()
        return await withCheckedContinuation { continuation in
            recognizer.recognitionTask(with: request) { result, error in
                if let result, result.isFinal {
                    once.run { continuation.resume(returning: result.bestTranscription.formattedString) }
                } else if error != nil {
                    // "No speech detected" ends with an error too – the caller says nothing was understood
                    once.run { continuation.resume(returning: result?.bestTranscription.formattedString) }
                }
            }
        }
    }

    /// Resumes a continuation only once, whatever the recognizer calls back afterwards
    private final class ResumeOnce: @unchecked Sendable {
        private let lock = NSLock()
        private var done = false
        func run(_ body: () -> Void) {
            lock.lock()
            defer { lock.unlock() }
            guard !done else { return }
            done = true
            body()
        }
    }
}
