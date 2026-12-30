import Foundation

/// Notes said while neither the PC nor Claude could be reached – kept on the iPhone until the user sends them to the server
@MainActor
final class OfflineNotes: ObservableObject {
    struct Note: Identifiable, Codable, Equatable {
        let id: UUID
        let text: String
        let date: Date
    }

    @Published private(set) var notes: [Note] = []

    private let key = "raybanclaude.offlineNotes"
    private let maxNotes = 200

    init() {
        if let data = UserDefaults.standard.data(forKey: key),
           let saved = try? JSONDecoder().decode([Note].self, from: data) {
            notes = saved
        }
    }

    func add(_ text: String) {
        notes.insert(Note(id: UUID(), text: text, date: Date()), at: 0)
        notes = Array(notes.prefix(maxNotes))
        save()
    }

    func remove(_ note: Note) {
        notes.removeAll { $0.id == note.id }
        save()
    }

    private func save() {
        if let data = try? JSONEncoder().encode(notes) { UserDefaults.standard.set(data, forKey: key) }
    }
}
