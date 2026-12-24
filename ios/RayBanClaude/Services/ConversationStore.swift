import Foundation

/// A reply button as stored with a conversation turn (the PC's JSON, kept as plain strings)
struct ConversationAction: Codable, Equatable {
    var type: String?
    var label: String?
    var value: String?
    var text: String?
    var date: String?
    var time: String?
    var title: String?
    var name: String?
    var phone: String?
    var email: String?
    var url: String?

    var replyAction: ReplyAction? {
        let pairs: [(String, String?)] = [("type", type), ("label", label), ("value", value), ("text", text), ("date", date),
                                          ("time", time), ("title", title), ("name", name), ("phone", phone), ("email", email), ("url", url)]
        let present: [(String, Any)] = pairs.compactMap { pair -> (String, Any)? in
            guard let value = pair.1 else { return nil }
            return (pair.0, value)
        }
        let json: [String: Any] = Dictionary(uniqueKeysWithValues: present)
        return ReplyAction(json: json)
    }
}

/// One message of a saved conversation, as the PC keeps it (lib/conversations.ts)
struct ConversationTurn: Codable, Identifiable, Equatable {
    let id: String
    let at: String
    /// "you" or "claude"
    let author: String
    let text: String
    var head: String?
    /// Photo of this turn, as a path on the PC (shown via /conversation-photo/…)
    var photo: String?
    /// The same photo's file name in this iPhone's Gallery
    var phonePhoto: String?
    var files: [String]?
    var actions: [ConversationAction]?

    var isUser: Bool { author == "you" }
    var replyHead: Head? { head.map { Head(wire: $0) } }
    var replyActions: [ReplyAction] { (actions ?? []).compactMap(\.replyAction) }
    var hasPhoto: Bool { photo != nil || phonePhoto != nil || (files ?? []).contains { Attachment(name: $0, path: $0).isImage } }
}

/// What the lists show for a conversation (the PC's meta.json)
struct ConversationMeta: Codable, Identifiable, Equatable {
    let id: String
    var title: String
    var created: String
    var updated: String
    var preview: String
    var heads: [String: Int]
    var turns: Int

    /// The head that answered most
    var dominantHead: Head? {
        heads.max { $0.value < $1.value || ($0.value == $1.value && $0.key > $1.key) }.map { Head(wire: $0.key) }
    }

    var updatedDate: Date? { CodeConversationLayout.date(updated) }
}

/// The phone's copy of the saved conversations: every row (also those in stasis) and the messages of the ones used lately.
/// Documents/.conversations/index.json (rows + last opened), <id>.json (messages), pending.json (turns the PC has not got yet).
@MainActor
final class ConversationStore: ObservableObject {
    @Published private(set) var metas: [ConversationMeta] = []
    @Published private(set) var threads: [String: [ConversationTurn]] = [:]
    /// Turns made on this iPhone (local answers, phone actions, direct mode) that still have to go to the PC
    @Published private(set) var pending: [String: [ConversationTurn]] = [:]
    /// Deleted on this iPhone while the PC could not be told – sent on the next connection, and kept out of the PC's list until then
    private(set) var pendingDeletes: Set<String> = []
    private var lastOpened: [String: String] = [:]

    static let root = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        .appendingPathComponent(".conversations", isDirectory: true)
    private let fileManager = FileManager.default

    private struct Index: Codable {
        var metas: [ConversationMeta]
        var lastOpened: [String: String]
    }

    init() {
        try? fileManager.createDirectory(at: Self.root, withIntermediateDirectories: true)
        #if DEBUG
        Self.selfTest()
        #endif
        load()
    }

    // MARK: Ids

    /// "c-20261215-0a1b2c3d"
    nonisolated static func newId(now: Date = Date()) -> String {
        let day = DateFormatter()
        day.locale = Locale(identifier: "en_US_POSIX")
        day.timeZone = TimeZone(identifier: "UTC")
        day.dateFormat = "yyyyMMdd"
        return "c-\(day.string(from: now))-\(randomHex(count: 8))"
    }

    /// A turn made on this iPhone: "p-" + time + random
    nonisolated static func newTurnId(now: Date = Date()) -> String {
        "p-\(String(Int(now.timeIntervalSince1970 * 1000), radix: 36))-\(randomHex(count: 4))"
    }

    nonisolated static func isSafe(id: String) -> Bool {
        id.range(of: #"^c-\d{8}-[0-9a-f]{8}$"#, options: .regularExpression) != nil
    }

    nonisolated static func stamp(_ date: Date = Date()) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }

    private nonisolated static func randomHex(count: Int) -> String {
        String((0..<count).map { _ in "0123456789abcdef".randomElement()! })
    }

    // MARK: Reading

    func meta(_ id: String) -> ConversationMeta? { metas.first { $0.id == id } }

    /// Listed, but its messages are only on the PC – opening it downloads them
    func isInStasis(_ id: String) -> Bool { meta(id) != nil && threads[id] == nil }

    func turns(_ id: String) -> [ConversationTurn] { threads[id] ?? [] }

    // MARK: From the PC

    /// The PC's list; conversations only this iPhone knows (made offline) stay
    func merge(metas incoming: [ConversationMeta]) {
        let listed = incoming.filter { !pendingDeletes.contains($0.id) }
        let known = Set(listed.map(\.id))
        let localOnly = metas.filter { !known.contains($0.id) && pending[$0.id] != nil }
        metas = Self.sorted(listed + localOnly)
        saveIndex()
    }

    func update(meta: ConversationMeta) {
        guard !pendingDeletes.contains(meta.id) else { return }
        metas = Self.sorted(metas.filter { $0.id != meta.id } + [meta])
        saveIndex()
    }

    /// The PC's messages are the source; turns it has not got yet stay
    func replace(id: String, turns: [ConversationTurn]) {
        guard Self.isSafe(id: id) else { return }
        let known = Set(turns.map(\.id))
        let waiting = (pending[id] ?? []).filter { !known.contains($0.id) }
        threads[id] = (turns + waiting).sorted { $0.at < $1.at }
        saveThread(id)
    }

    // MARK: From this iPhone

    /// A turn shown at once; `upload` = the PC does not have it (a local answer, a phone action, direct mode)
    func append(id: String, turn: ConversationTurn, upload: Bool) {
        guard Self.isSafe(id: id) else { return }
        var thread = threads[id] ?? []
        guard !thread.contains(where: { $0.id == turn.id }) else { return }
        thread.append(turn)
        threads[id] = thread
        if upload {
            pending[id, default: []].append(turn)
            savePending()
        }
        var row = meta(id) ?? ConversationMeta(id: id, title: Self.fallbackTitle(turn.text), created: turn.at, updated: turn.at,
                                               preview: "", heads: [:], turns: 0)
        row.updated = turn.at
        row.preview = String(turn.text.prefix(120))
        row.turns += 1
        if let head = turn.head, !turn.isUser { row.heads[head, default: 0] += 1 }
        update(meta: row)
        lastOpened[id] = turn.at
        saveThread(id)
    }

    /// The PC took these turns
    func uploaded(id: String, turnIds: Set<String>) {
        pending[id] = (pending[id] ?? []).filter { !turnIds.contains($0.id) }
        if pending[id]?.isEmpty == true { pending[id] = nil }
        savePending()
    }

    func markOpened(_ id: String, now: Date = Date()) {
        lastOpened[id] = Self.stamp(now)
        saveIndex()
    }

    func delete(_ id: String) {
        pendingDeletes.insert(id)
        saveDeletes()
        metas.removeAll { $0.id == id }
        threads[id] = nil
        pending[id] = nil
        lastOpened[id] = nil
        try? fileManager.removeItem(at: threadURL(id))
        saveIndex()
        savePending()
    }

    /// The PC has deleted it too
    func deleteConfirmed(_ id: String) {
        guard pendingDeletes.remove(id) != nil else { return }
        saveDeletes()
    }

    /// Stasis: messages not used within `keep` leave the phone; the row stays. Never the active one or one with unsent turns.
    func sweep(keep: ConversationKeep, active: String?, now: Date = Date()) {
        guard let interval = keep.interval else { return }
        let dropped = threads.keys.filter { id in
            guard id != active, pending[id] == nil else { return false }
            return Self.isStale(updated: meta(id)?.updated, opened: lastOpened[id], interval: interval, now: now)
        }
        for id in dropped {
            threads[id] = nil
            try? fileManager.removeItem(at: threadURL(id))
        }
    }

    // MARK: Pure

    nonisolated static func isStale(updated: String?, opened: String?, interval: TimeInterval, now: Date) -> Bool {
        let last = [updated, opened].compactMap { $0.flatMap(CodeConversationLayout.date) }.max()
        guard let last else { return false }
        return now.timeIntervalSince(last) > interval
    }

    nonisolated static func fallbackTitle(_ text: String) -> String {
        String(text.split(whereSeparator: \.isWhitespace).prefix(5).joined(separator: " ").prefix(40))
    }

    nonisolated static func sorted(_ metas: [ConversationMeta]) -> [ConversationMeta] {
        metas.sorted { $0.updated > $1.updated }
    }

    // MARK: Files

    private func threadURL(_ id: String) -> URL { Self.root.appendingPathComponent("\(id).json") }
    private var indexURL: URL { Self.root.appendingPathComponent("index.json") }
    private var pendingURL: URL { Self.root.appendingPathComponent("pending.json") }
    private var deletesURL: URL { Self.root.appendingPathComponent("deletes.json") }

    private func saveDeletes() {
        guard let data = try? JSONEncoder().encode(Array(pendingDeletes).sorted()) else { return }
        try? data.write(to: deletesURL, options: .atomic)
    }

    private func saveThread(_ id: String) {
        guard let data = try? JSONEncoder().encode(threads[id] ?? []) else { return }
        try? data.write(to: threadURL(id), options: .atomic)
    }

    private func saveIndex() {
        guard let data = try? JSONEncoder().encode(Index(metas: metas, lastOpened: lastOpened)) else { return }
        try? data.write(to: indexURL, options: .atomic)
    }

    private func savePending() {
        guard let data = try? JSONEncoder().encode(pending) else { return }
        try? data.write(to: pendingURL, options: .atomic)
    }

    private func load() {
        if let data = try? Data(contentsOf: indexURL), let index = try? JSONDecoder().decode(Index.self, from: data) {
            metas = Self.sorted(index.metas)
            lastOpened = index.lastOpened
        }
        if let data = try? Data(contentsOf: pendingURL), let saved = try? JSONDecoder().decode([String: [ConversationTurn]].self, from: data) {
            pending = saved
        }
        if let data = try? Data(contentsOf: deletesURL), let saved = try? JSONDecoder().decode([String].self, from: data) {
            pendingDeletes = Set(saved.filter(Self.isSafe(id:)))
        }
        let files = (try? fileManager.contentsOfDirectory(at: Self.root, includingPropertiesForKeys: nil)) ?? []
        threads = Dictionary(uniqueKeysWithValues: files.compactMap { url in
            let id = url.deletingPathExtension().lastPathComponent
            guard Self.isSafe(id: id), let data = try? Data(contentsOf: url),
                  let turns = try? JSONDecoder().decode([ConversationTurn].self, from: data) else { return nil }
            return (id, turns)
        })
    }

    // MARK: Self-check (DEBUG builds; the project has no unit-test target)

    #if DEBUG
    nonisolated static func selfTest() {
        assert(isSafe(id: newId(now: Date(timeIntervalSince1970: 1_765_800_000))))
        assert(!isSafe(id: "../etc"))
        assert(newTurnId().hasPrefix("p-"))
        let now = Date(timeIntervalSince1970: 1_765_800_000)
        let week: TimeInterval = 7 * 24 * 60 * 60
        let tenDaysAgo = stamp(now.addingTimeInterval(-10 * 24 * 60 * 60))
        let yesterday = stamp(now.addingTimeInterval(-24 * 60 * 60))
        assert(isStale(updated: tenDaysAgo, opened: nil, interval: week, now: now))
        assert(!isStale(updated: tenDaysAgo, opened: yesterday, interval: week, now: now)) // opened lately keeps it
        assert(fallbackTitle("How long do I bake sourdough?") == "How long do I bake")
        let older = ConversationMeta(id: "c-20261214-00000000", title: "a", created: "", updated: "2026-12-14T10:00:00Z",
                                     preview: "", heads: ["bella": 2, "sage": 1], turns: 3)
        let newer = ConversationMeta(id: "c-20261215-00000000", title: "b", created: "", updated: "2026-12-15T10:00:00Z",
                                     preview: "", heads: [:], turns: 1)
        assert(sorted([older, newer]).map(\.id) == [newer.id, older.id])
        assert(older.dominantHead == .bella)
    }
    #endif
}
