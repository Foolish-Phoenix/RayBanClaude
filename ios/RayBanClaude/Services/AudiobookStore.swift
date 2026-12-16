import Foundation
import UniformTypeIdentifiers

/// The phone's side of the audiobooks: the server's list, listening positions (newest wins against the server's),
/// downloaded books for offline listening, and books waiting to go up ("Open in Balaur" without a connection).
///
/// Documents/.audiobooks/positions.json and uploads/ (books + names.json); Documents/Audiobooks/<id>/NNN.mp3 + cover.jpg.
@MainActor
final class AudiobookStore: ObservableObject {
    @Published private(set) var books: [Audiobook] = []
    /// False on a server that is not Linux (or an older one)
    @Published private(set) var available = true
    @Published private(set) var unavailableReason: String?
    /// The last "Check for new books" answer
    @Published var checkMessage: String?
    @Published private(set) var positions: [String: BookPosition] = [:]
    /// Book ids with every playable chapter on this iPhone
    @Published private(set) var downloads: Set<String> = []
    @Published private(set) var downloading: Set<String> = []
    /// File names waiting to go up, in order
    @Published private(set) var pendingUploads: [String] = []
    /// "Uploading Dune.pdf…" while a book goes up
    @Published private(set) var uploadNote: String?
    /// The book last played – "play my book" resumes it
    @Published private(set) var lastPlayed: String?

    nonisolated static let maxUploadBytes = 300 * 1_048_576
    private static let lastPlayedKey = "audiobookLastPlayed"
    private let fileManager = FileManager.default
    private let stateRoot: URL
    private let downloadRoot: URL
    private var uploadsDir: URL { stateRoot.appendingPathComponent("uploads", isDirectory: true) }
    private var namesFile: URL { uploadsDir.appendingPathComponent("names.json") }
    private var positionsFile: URL { stateRoot.appendingPathComponent("positions.json") }
    /// The last list from the server – downloaded books play offline from it
    private var booksFile: URL { stateRoot.appendingPathComponent("books.json") }
    private var uploading = false

    init() {
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        stateRoot = documents.appendingPathComponent(".audiobooks", isDirectory: true)
        downloadRoot = documents.appendingPathComponent("Audiobooks", isDirectory: true)
        try? fileManager.createDirectory(at: stateRoot.appendingPathComponent("uploads", isDirectory: true), withIntermediateDirectories: true)
        #if DEBUG
        Self.selfTest()
        #endif
        load()
    }

    // MARK: From the server

    func apply(list: [Audiobook], available: Bool, reason: String?) {
        self.available = available
        unavailableReason = available ? nil : (reason ?? "Audiobooks need the Linux server")
        // A server that can't make books (or an older one) says nothing about the books on this iPhone
        guard available else { return }
        books = list.filter { Audiobook.isSafe(id: $0.id) }.map(withNewestPosition)
        // A book deleted on the server keeps its download only until the list says it is gone
        let ids = Set(books.map(\.id))
        downloads.subtracting(ids).forEach(removeDownload)
        saveBooks()
    }

    private func saveBooks() {
        if let data = try? JSONEncoder().encode(books) { try? data.write(to: booksFile, options: .atomic) }
    }

    /// One book changed (a chapter was read, it failed or finished)
    func update(_ book: Audiobook) {
        // Shown once chapter 1 plays – or when it failed, so it can be retried or deleted
        guard Audiobook.isSafe(id: book.id), book.chapters.first?.isPlayable == true || book.isFailed else { return }
        let merged = withNewestPosition(book)
        if let index = books.firstIndex(where: { $0.id == book.id }) {
            books[index] = merged
        } else {
            books.insert(merged, at: 0)
        }
        saveBooks()
    }

    func book(_ id: String) -> Audiobook? { books.first { $0.id == id } }

    /// "play the hobbit": the book whose title contains the words, else nil
    func book(matching title: String) -> Audiobook? {
        let wanted = title.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        guard !wanted.isEmpty else { return nil }
        return books.first { $0.title.lowercased().contains(wanted) }
            ?? books.first { wanted.contains($0.title.lowercased()) }
    }

    private func withNewestPosition(_ book: Audiobook) -> Audiobook {
        var copy = book
        copy.position = Self.newer(positions[book.id], book.position)
        return copy
    }

    // MARK: Positions

    nonisolated static func newer(_ a: BookPosition?, _ b: BookPosition?) -> BookPosition? {
        guard let a else { return b }
        guard let b else { return a }
        return a.updated >= b.updated ? a : b
    }

    nonisolated static func stamp(_ date: Date = Date()) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }

    func position(_ id: String) -> BookPosition? { Self.newer(positions[id], book(id)?.position) }

    func savePosition(id: String, chapter: Int, seconds: Double) -> BookPosition {
        let position = BookPosition(chapter: chapter, seconds: max(0, seconds), updated: Self.stamp())
        positions[id] = position
        lastPlayed = id
        UserDefaults.standard.set(id, forKey: Self.lastPlayedKey)
        if let index = books.firstIndex(where: { $0.id == id }) { books[index].position = position }
        if let data = try? JSONEncoder().encode(positions) { try? data.write(to: positionsFile, options: .atomic) }
        return position
    }

    // MARK: Downloads

    private func downloadDir(_ id: String) -> URL { downloadRoot.appendingPathComponent(id, isDirectory: true) }

    /// The chapter on this iPhone, if downloaded
    func localAudioURL(id: String, chapter: Int) -> URL? {
        guard Audiobook.isSafe(id: id) else { return nil }
        let url = downloadDir(id).appendingPathComponent(Audiobook.audioName(chapter))
        return fileManager.fileExists(atPath: url.path) ? url : nil
    }

    func localCoverURL(id: String) -> URL? {
        guard Audiobook.isSafe(id: id) else { return nil }
        let url = downloadDir(id).appendingPathComponent("cover.jpg")
        return fileManager.fileExists(atPath: url.path) ? url : nil
    }

    /// Every playable chapter (and the cover) onto this iPhone; chapters already here are skipped
    func download(_ book: Audiobook, bridge: ClaudeBridge) async {
        guard Audiobook.isSafe(id: book.id), !downloading.contains(book.id) else { return }
        downloading.insert(book.id)
        defer { downloading.remove(book.id) }
        let dir = downloadDir(book.id)
        try? fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
        if let request = bridge.bookCoverRequest(id: book.id),
           let result = try? await URLSession.shared.data(for: request),
           (result.1 as? HTTPURLResponse)?.statusCode == 200 {
            try? result.0.write(to: dir.appendingPathComponent("cover.jpg"), options: .atomic)
        }
        for (index, chapter) in book.chapters.enumerated() where chapter.isPlayable && localAudioURL(id: book.id, chapter: index) == nil {
            guard let request = bridge.bookAudioRequest(id: book.id, chapter: index) else { return }
            do {
                let (temp, response) = try await URLSession.shared.download(for: request)
                guard (response as? HTTPURLResponse)?.statusCode == 200 else {
                    try? fileManager.removeItem(at: temp)
                    return
                }
                let target = dir.appendingPathComponent(Audiobook.audioName(index))
                try? fileManager.removeItem(at: target)
                try fileManager.moveItem(at: temp, to: target)
            } catch {
                ErrorLog.shared.add("Download of “\(book.title)” stopped: \(error.localizedDescription)", source: "Books")
                return
            }
        }
        if book.chapters.indices.allSatisfy({ !book.chapters[$0].isPlayable || localAudioURL(id: book.id, chapter: $0) != nil }) {
            downloads.insert(book.id)
        }
    }

    func removeDownload(_ id: String) {
        guard Audiobook.isSafe(id: id) else { return }
        try? fileManager.removeItem(at: downloadDir(id))
        downloads.remove(id)
    }

    /// A book deleted on the server: its download and position go too
    func forget(_ id: String) {
        removeDownload(id)
        positions[id] = nil
        books.removeAll { $0.id == id }
        saveBooks()
        if let data = try? JSONEncoder().encode(positions) { try? data.write(to: positionsFile, options: .atomic) }
    }

    // MARK: Uploads ("Open in Balaur")

    enum UploadError: LocalizedError {
        case notBook, tooLarge, unreadable

        var errorDescription: String? {
            switch self {
            case .notBook: return "Only PDF, EPUB or MOBI books can be added"
            case .tooLarge: return "Books up to 300 MB"
            case .unreadable: return "The book could not be read"
            }
        }
    }

    /// File endings the server takes (it checks the bytes too); AZW and AZW3 are Kindle's MOBI without DRM
    nonisolated static let bookExtensions: Set<String> = ["pdf", "epub", "mobi", "azw", "azw3"]

    /// What the "+" picker and "Open in Balaur" offer: PDF, EPUB and MOBI/AZW3 (declared in Info.plist)
    nonisolated static let bookContentTypes: [UTType] = [.pdf, .epub, UTType(importedAs: "com.raybanclaude.mobi")]

    nonisolated static func isAcceptable(name: String, size: Int) -> UploadError? {
        let ext = (name as NSString).pathExtension.lowercased()
        guard bookExtensions.contains(ext), name.count > ext.count + 1 else { return .notBook }
        return size > maxUploadBytes ? .tooLarge : nil
    }

    /// Copies a book into the upload queue (the original stays where it is)
    func queueUpload(from url: URL) throws {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let name = url.lastPathComponent
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        if let problem = Self.isAcceptable(name: name, size: size) { throw problem }
        let file = "\(UUID().uuidString).\((name as NSString).pathExtension.lowercased())"
        do {
            try fileManager.copyItem(at: url, to: uploadsDir.appendingPathComponent(file))
        } catch {
            throw UploadError.unreadable
        }
        var names = uploadNames()
        names[file] = name
        saveUploadNames(names)
        pendingUploads.append(file)
        uploadNote = "Waiting to upload \(name)"
    }

    /// Sends every waiting book, oldest first; one that fails stays for the next connection
    func uploadPending(bridge: ClaudeBridge) async {
        guard !uploading, bridge.isConnected, available else { return }
        uploading = true
        defer { uploading = false }
        var names = uploadNames()
        while let file = pendingUploads.first {
            let name = names[file] ?? "Book.pdf"
            uploadNote = "Uploading \(name)…"
            do {
                let answer = try await bridge.uploadBook(fileURL: uploadsDir.appendingPathComponent(file), name: name)
                checkMessage = answer
            } catch {
                ErrorLog.shared.add("Upload of \(name) failed: \(error.localizedDescription)", source: "Books")
                uploadNote = "Upload of \(name) waits for the next connection"
                return
            }
            try? fileManager.removeItem(at: uploadsDir.appendingPathComponent(file))
            pendingUploads.removeFirst()
            names[file] = nil
            saveUploadNames(names)
        }
        uploadNote = nil
    }

    private func uploadNames() -> [String: String] {
        guard let data = try? Data(contentsOf: namesFile) else { return [:] }
        return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
    }

    private func saveUploadNames(_ names: [String: String]) {
        if let data = try? JSONEncoder().encode(names) { try? data.write(to: namesFile, options: .atomic) }
    }

    // MARK: Loading

    private func load() {
        if let data = try? Data(contentsOf: positionsFile),
           let saved = try? JSONDecoder().decode([String: BookPosition].self, from: data) {
            positions = saved
        }
        lastPlayed = UserDefaults.standard.string(forKey: Self.lastPlayedKey)
        if let data = try? Data(contentsOf: booksFile), let saved = try? JSONDecoder().decode([Audiobook].self, from: data) {
            books = saved.filter { Audiobook.isSafe(id: $0.id) }
        }
        let names = uploadNames()
        pendingUploads = names.keys.filter { fileManager.fileExists(atPath: uploadsDir.appendingPathComponent($0).path) }.sorted()
        let ids = (try? fileManager.contentsOfDirectory(atPath: downloadRoot.path)) ?? []
        downloads = Set(ids.filter(Audiobook.isSafe(id:)))
    }

    #if DEBUG
    nonisolated static func selfTest() {
        let old = BookPosition(chapter: 1, seconds: 30, updated: "2026-12-15T10:00:00.000Z")
        let new = BookPosition(chapter: 2, seconds: 5, updated: "2026-12-15T11:00:00.000Z")
        assert(newer(old, new) == new)
        assert(newer(new, old) == new)
        assert(newer(nil, old) == old)
        assert(isAcceptable(name: "notes.txt", size: 10) == .notBook)
        assert(isAcceptable(name: ".mobi", size: 10) == .notBook)
        assert(isAcceptable(name: "Trailer Park Elves 1.mobi", size: 10) == nil)
        assert(isAcceptable(name: "Dune.EPUB", size: 10) == nil)
        assert(isAcceptable(name: "Dune.pdf", size: maxUploadBytes + 1) == .tooLarge)
        assert(isAcceptable(name: "Dune.PDF", size: 10) == nil)
        assert(Audiobook.isSafe(id: "b-abababababab"))
        assert(!Audiobook.isSafe(id: "../x"))
        assert(Audiobook.audioName(7) == "007.mp3")
    }
    #endif
}
