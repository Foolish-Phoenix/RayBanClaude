import Foundation
import UIKit

/// Every photo the glasses take, kept in the app (Documents/Glasses Photos) – like the Meta AI gallery.
/// Photos stay on this iPhone unless the user says "send this to the server".
/// Each photo gets a caption (from Claude's answer or the iPhone's own look at it) so the gallery can be searched.
@MainActor
final class GalleryStore: ObservableObject {
    struct Photo: Identifiable, Hashable {
        let url: URL
        let date: Date
        var caption = ""
        /// What the iPhone recognized in the photo, for search
        var labels: [String] = []
        /// Text read from the photo, for search
        var text = ""
        /// Pin & Compare: the "before" photo
        var pinned = false
        /// Also saved in the server's photos folder
        var onServer = false
        var id: URL { url }

        /// Caption to show: Claude's, else the first recognized things
        var title: String {
            if !caption.isEmpty { return caption }
            if !labels.isEmpty { return labels.prefix(2).joined(separator: ", ").capitalized }
            return date.formatted(date: .abbreviated, time: .shortened)
        }
    }

    /// What is kept per photo next to the JPEGs (index.json)
    private struct Info: Codable {
        var caption = ""
        var labels: [String] = []
        var text = ""
        var pinned = false
        var onServer = false
        var analyzed = false
    }

    @Published private(set) var photos: [Photo] = []
    var pinned: Photo? { photos.first(where: \.pinned) }
    var latest: Photo? { photos.first }

    private let folder: URL
    private let indexURL: URL
    private var index: [String: Info] = [:]
    private let fileManager = FileManager.default
    private static let fileExtension = "jpg"
    private static let maxCaptionChars = 120
    /// File name = time taken, sortable: 20261211-101512-347.jpg
    private static let nameFormat: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyyMMdd-HHmmss-SSS"
        return f
    }()

    init() {
        let documents = fileManager.urls(for: .documentDirectory, in: .userDomainMask)[0]
        folder = documents.appendingPathComponent("Glasses Photos", isDirectory: true)
        indexURL = folder.appendingPathComponent("index.json")
        try? fileManager.createDirectory(at: folder, withIntermediateDirectories: true)
        if let data = try? Data(contentsOf: indexURL), let saved = try? JSONDecoder().decode([String: Info].self, from: data) {
            index = saved
        }
        reload()
        analyzeMissing()
    }

    // MARK: - Adding and changing

    /// Keep a photo from the glasses (JPEG); the iPhone then looks at it for the search
    @discardableResult
    func save(_ jpeg: Data, at date: Date = Date()) -> Photo? {
        let url = folder.appendingPathComponent(Self.nameFormat.string(from: date)).appendingPathExtension(Self.fileExtension)
        do {
            try jpeg.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } catch {
            print("[Gallery] Saving failed: \(error.localizedDescription)")
            return nil
        }
        let photo = Photo(url: url, date: date)
        photos.insert(photo, at: 0)
        Task { await analyze(url: url, jpeg: jpeg) }
        return photo
    }

    /// Claude's short title for what was photographed
    func setCaption(_ caption: String, for photo: Photo) {
        let clean = String(caption.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.maxCaptionChars))
        guard !clean.isEmpty else { return }
        update(photo.url) { $0.caption = clean }
    }

    /// Only one photo is pinned at a time; pinning the pinned one unpins it
    func togglePin(_ photo: Photo) {
        let pin = !photo.pinned
        photos.filter(\.pinned).forEach { other in update(other.url) { $0.pinned = false } }
        if pin { update(photo.url) { $0.pinned = true } }
    }

    func unpinAll() {
        photos.filter(\.pinned).forEach { photo in update(photo.url) { $0.pinned = false } }
    }

    func markOnServer(_ photo: Photo) {
        update(photo.url) { $0.onServer = true }
    }

    func delete(_ photo: Photo) {
        try? fileManager.removeItem(at: photo.url)
        photos.removeAll { $0.url == photo.url }
        index[photo.url.lastPathComponent] = nil
        saveIndex()
    }

    func deleteAll() {
        photos.forEach { try? fileManager.removeItem(at: $0.url) }
        photos = []
        index = [:]
        saveIndex()
    }

    func data(of photo: Photo) -> Data? { try? Data(contentsOf: photo.url) }

    // MARK: - Search

    /// Photos whose caption, recognized things, text or date match every word of the query
    func search(_ query: String) -> [Photo] {
        let words = query.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
        guard !words.isEmpty else { return photos }
        return photos.filter { photo in
            let haystack = [photo.caption, photo.labels.joined(separator: " "), photo.text,
                            photo.date.formatted(date: .complete, time: .omitted)].joined(separator: " ").lowercased()
            return words.allSatisfy { haystack.contains($0) }
        }
    }

    // MARK: - Loading

    func reload() {
        let urls = (try? fileManager.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        photos = urls
            .filter { $0.pathExtension == Self.fileExtension }
            .compactMap { url in
                Self.nameFormat.date(from: url.deletingPathExtension().lastPathComponent).map { date in
                    let info = index[url.lastPathComponent] ?? Info()
                    return Photo(url: url, date: date, caption: info.caption, labels: info.labels, text: info.text,
                                 pinned: info.pinned, onServer: info.onServer)
                }
            }
            .sorted { $0.date > $1.date }
    }

    /// Photos from before the search existed get looked at once, in the background
    private func analyzeMissing() {
        let missing = photos.filter { index[$0.url.lastPathComponent]?.analyzed != true }.map(\.url)
        guard !missing.isEmpty else { return }
        Task {
            for url in missing {
                guard let jpeg = try? Data(contentsOf: url) else { continue }
                await analyze(url: url, jpeg: jpeg)
            }
        }
    }

    private func analyze(url: URL, jpeg: Data) async {
        guard let result = await PhotoAnalyzer.analyze(jpeg) else { return }
        update(url) { info in
            info.labels = result.labels
            info.text = result.text
            info.analyzed = true
        }
    }

    private func update(_ url: URL, _ change: (inout Info) -> Void) {
        let key = url.lastPathComponent
        var info = index[key] ?? Info()
        change(&info)
        index[key] = info
        if let i = photos.firstIndex(where: { $0.url == url }) {
            photos[i].caption = info.caption
            photos[i].labels = info.labels
            photos[i].text = info.text
            photos[i].pinned = info.pinned
            photos[i].onServer = info.onServer
        }
        saveIndex()
    }

    private func saveIndex() {
        guard let data = try? JSONEncoder().encode(index) else { return }
        try? data.write(to: indexURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// Small preview for the grid (decoded off the main thread)
    nonisolated static func thumbnail(for url: URL, side: CGFloat) async -> UIImage? {
        await Task.detached(priority: .userInitiated) {
            guard let image = UIImage(contentsOfFile: url.path), image.size.width > 0, image.size.height > 0 else { return nil }
            // Fill the square cell: the shorter edge becomes `side`, the aspect ratio stays
            let scale = side / min(image.size.width, image.size.height)
            return image.preparingThumbnail(of: CGSize(width: image.size.width * scale, height: image.size.height * scale))
        }.value
    }
}
