import Foundation

/// One message of a Code project's conversation, as the PC keeps it (code-threads.ts)
struct CodeEntry: Codable, Identifiable, Equatable {
    let id: String
    let at: String
    /// "you" or "claude"
    let author: String
    /// plan, progress, done, needs_you, problem (Claude) · request, answer (you) · summary (condensed)
    let kind: String
    let text: String
    var head: String?
    var options: [String]?
    var replyTo: String?
    var answered: Bool?
    /// summary only: the zipped archive with the older part, and how many messages it holds
    var archive: String?
    var count: Int?

    var isOpenQuestion: Bool { kind == "needs_you" && answered != true }
}

/// The phone's copy of every Code conversation, so the user can pick up where they left off (also offline).
/// Stored in Documents/Balaur Projects/.conversations/<project>.json; opened archives in .conversations/<project>.archives/<name>.json.
@MainActor
final class CodeConversationStore: ObservableObject {
    @Published private(set) var threads: [String: [CodeEntry]] = [:]
    /// Goes up whenever an archive arrives, so an open history sheet can load it
    @Published private(set) var archivesLoaded = 0

    static let root = CodeStore.root.appendingPathComponent(".conversations", isDirectory: true)
    private let fileManager = FileManager.default

    init() {
        try? fileManager.createDirectory(at: Self.root, withIntermediateDirectories: true)
        #if DEBUG
        Self.selfTest()
        #endif
        load()
    }

    /// Unanswered "Needs you" questions in every project (tab badge)
    var unansweredCount: Int { threads.values.reduce(0) { $0 + $1.filter(\.isOpenQuestion).count } }

    func unanswered(in project: String) -> Int { threads[project]?.filter(\.isOpenQuestion).count ?? 0 }

    /// The whole conversation from the PC (after connecting or condensing)
    func replace(project: String, entries: [CodeEntry]) {
        guard CodeStore.isSafe(name: project) else { return }
        threads[project] = entries
        save(project)
    }

    /// One new message; an answer marks its question answered
    func append(project: String, entry: CodeEntry) {
        guard CodeStore.isSafe(name: project) else { return }
        threads[project] = Self.appending(entry, to: threads[project] ?? [])
        save(project)
    }

    /// A condensed part, if it was opened before
    func archive(project: String, name: String) -> [CodeEntry]? {
        guard let url = archiveURL(project: project, name: name), let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode([CodeEntry].self, from: data)
    }

    func storeArchive(project: String, name: String, entries: [CodeEntry]) {
        guard let url = archiveURL(project: project, name: name), let data = try? JSONEncoder().encode(entries) else { return }
        try? fileManager.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: url, options: .atomic)
        archivesLoaded += 1
    }

    /// The project Claude is working on right now: its newest message is a Plan or Progress from the last few minutes
    func workingProject(now: Date = Date()) -> String? {
        threads.compactMap { project, entries -> (String, Date)? in
            guard let last = entries.last, last.kind == "plan" || last.kind == "progress",
                  let at = CodeConversationLayout.date(last.at), now.timeIntervalSince(at) < Self.workingWindow else { return nil }
            return (project, at)
        }
        .max { $0.1 < $1.1 }?.0
    }

    private static let workingWindow: TimeInterval = 10 * 60

    // MARK: Pure

    nonisolated static func appending(_ entry: CodeEntry, to entries: [CodeEntry]) -> [CodeEntry] {
        guard !entries.contains(where: { $0.id == entry.id }) else { return entries }
        var updated = entries
        if entry.kind == "answer", let question = entry.replyTo, let index = updated.firstIndex(where: { $0.id == question }) {
            updated[index].answered = true
        }
        updated.append(entry)
        return updated
    }

    // MARK: Files

    private func threadURL(_ project: String) -> URL { Self.root.appendingPathComponent("\(project).json") }

    private func archiveURL(project: String, name: String) -> URL? {
        guard CodeStore.isSafe(name: project), CodeStore.isSafe(path: name), !name.contains("/") else { return nil }
        return Self.root.appendingPathComponent("\(project).archives", isDirectory: true).appendingPathComponent("\(name).json")
    }

    private func save(_ project: String) {
        guard let data = try? JSONEncoder().encode(threads[project] ?? []) else { return }
        try? data.write(to: threadURL(project), options: .atomic)
    }

    private func load() {
        let files = (try? fileManager.contentsOfDirectory(at: Self.root, includingPropertiesForKeys: nil)) ?? []
        threads = Dictionary(uniqueKeysWithValues: files.filter { $0.pathExtension == "json" }.compactMap { url in
            let project = url.deletingPathExtension().lastPathComponent
            guard CodeStore.isSafe(name: project), let data = try? Data(contentsOf: url),
                  let entries = try? JSONDecoder().decode([CodeEntry].self, from: data) else { return nil }
            return (project, entries)
        })
    }

    // MARK: Self-check (DEBUG builds; the project has no unit-test target)

    #if DEBUG
    static func selfTest() {
        let question = CodeEntry(id: "c-1", at: "2026-12-14T10:00:00Z", author: "claude", kind: "needs_you", text: "Keep the colours?")
        let answer = CodeEntry(id: "c-2", at: "2026-12-14T10:01:00Z", author: "you", kind: "answer", text: "yes", replyTo: "c-1")
        let asked = appending(question, to: [])
        assert(asked.filter(\.isOpenQuestion).count == 1)
        let answered = appending(answer, to: asked)
        assert(answered.filter(\.isOpenQuestion).isEmpty && answered.count == 2)
        assert(appending(answer, to: answered).count == 2) // the same message twice is kept once
    }
    #endif
}
