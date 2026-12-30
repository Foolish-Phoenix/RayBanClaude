import SwiftUI
import UIKit

/// The last errors, kept on the iPhone only (Settings → About → Error log).
/// Background problems land here instead of in a red banner; errors the user can act on show both.
@MainActor
final class ErrorLog: ObservableObject {
    static let shared = ErrorLog()

    struct Entry: Codable, Identifiable, Equatable {
        let id: UUID
        let date: Date
        /// Where it came from: "Server", "App", "Glasses photo" …
        let source: String
        let message: String
    }

    @Published private(set) var entries: [Entry] = []

    private static let storageKey = "raybanclaude.errorLog"
    private static let maxEntries = 100
    private static let maxMessageLength = 500
    /// The same error again within this many seconds only counts once
    private static let repeatWindow: TimeInterval = 5

    private init() {
        if let data = UserDefaults.standard.data(forKey: Self.storageKey),
           let saved = try? JSONDecoder().decode([Entry].self, from: data) {
            entries = saved
        }
    }

    func add(_ message: String, source: String) {
        let trimmed = String(message.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.maxMessageLength))
        guard !trimmed.isEmpty else { return }
        if let last = entries.first, last.message == trimmed, last.source == source,
           Date().timeIntervalSince(last.date) < Self.repeatWindow { return }
        entries.insert(Entry(id: UUID(), date: Date(), source: source, message: trimmed), at: 0)
        if entries.count > Self.maxEntries { entries.removeLast(entries.count - Self.maxEntries) }
        save()
    }

    func clear() {
        entries = []
        save()
    }

    /// Plain text for "Copy log": app version first, then one line per entry
    var text: String {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "–"
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "–"
        let formatter = ISO8601DateFormatter()
        formatter.timeZone = .current
        let lines = entries.map { "\(formatter.string(from: $0.date)) [\($0.source)] \($0.message)" }
        return (["Balaur \(version) (build \(build)) – \(entries.count) entries"] + lines).joined(separator: "\n")
    }

    private func save() {
        if let data = try? JSONEncoder().encode(entries) {
            UserDefaults.standard.set(data, forKey: Self.storageKey)
        }
    }
}

/// Settings → About → Error log
struct ErrorLogView: View {
    @ObservedObject var log = ErrorLog.shared
    @State private var copied = false

    var body: some View {
        List {
            Group {
                Section {
                    if log.entries.isEmpty {
                        Text("No errors so far.").foregroundStyle(Color.hudMuted)
                    }
                    ForEach(log.entries) { entry in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text(entry.source).font(.caption.weight(.semibold)).foregroundStyle(Color.hudWarn)
                                Spacer()
                                Text(entry.date.formatted(date: .abbreviated, time: .standard))
                                    .font(.caption2)
                                    .foregroundStyle(Color.hudMuted)
                            }
                            Text(entry.message)
                                .font(.footnote)
                                .foregroundStyle(Color.hudInk)
                                .textSelection(.enabled)
                        }
                        .padding(.vertical, 2)
                    }
                } footer: {
                    Text("Kept on this iPhone only, the last 100 errors. Copy the log and paste it into a chat when something keeps failing.")
                }
            }
            .hudSection()
        }
        .listStyle(.insetGrouped)
        .hudList()
        .navigationTitle("Error log")
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button(copied ? "Copied" : "Copy log") {
                    UIPasteboard.general.string = log.text
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                    copied = true
                }
                .disabled(log.entries.isEmpty)
                Button("Clear", role: .destructive) { log.clear() }
                    .disabled(log.entries.isEmpty)
            }
        }
    }
}
