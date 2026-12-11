import Foundation
import UIKit

/// Every photo the glasses take, kept in the app (Documents/Glasses Photos) – like the Meta AI gallery.
/// Photos stay on this iPhone; nothing is uploaded from here.
@MainActor
final class GalleryStore: ObservableObject {
    struct Photo: Identifiable, Hashable {
        let url: URL
        let date: Date
        var id: URL { url }
    }

    @Published private(set) var photos: [Photo] = []

    private let folder: URL
    private let fileManager = FileManager.default
    private static let fileExtension = "jpg"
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
        try? fileManager.createDirectory(at: folder, withIntermediateDirectories: true)
        reload()
    }

    /// Keep a photo from the glasses (JPEG)
    func save(_ jpeg: Data, at date: Date = Date()) {
        let url = folder.appendingPathComponent(Self.nameFormat.string(from: date)).appendingPathExtension(Self.fileExtension)
        do {
            try jpeg.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            photos.insert(Photo(url: url, date: date), at: 0)
        } catch {
            print("[Gallery] Saving failed: \(error.localizedDescription)")
        }
    }

    func delete(_ photo: Photo) {
        try? fileManager.removeItem(at: photo.url)
        photos.removeAll { $0 == photo }
    }

    func deleteAll() {
        photos.forEach { try? fileManager.removeItem(at: $0.url) }
        photos = []
    }

    func reload() {
        let urls = (try? fileManager.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        photos = urls
            .filter { $0.pathExtension == Self.fileExtension }
            .compactMap { url in
                Self.nameFormat.date(from: url.deletingPathExtension().lastPathComponent).map { Photo(url: url, date: $0) }
            }
            .sorted { $0.date > $1.date }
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
