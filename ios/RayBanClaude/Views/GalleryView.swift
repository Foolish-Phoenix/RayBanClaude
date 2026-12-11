import SwiftUI
import UIKit

/// All photos the glasses took, newest first – tap one to see it big, share, save to Photos or delete.
struct GalleryView: View {
    @ObservedObject var gallery: GalleryStore
    @Environment(\.dismiss) private var dismiss
    @State private var selected: GalleryStore.Photo?
    @State private var confirmDeleteAll = false

    private let columns = [GridItem(.adaptive(minimum: 104), spacing: 4)]
    private static let thumbnailSide: CGFloat = 240

    var body: some View {
        NavigationStack {
            Group {
                if gallery.photos.isEmpty {
                    ContentUnavailableView("No glasses photos yet", systemImage: "photo.on.rectangle",
                                           description: Text("Every photo the glasses take for Balaur shows up here."))
                } else {
                    ScrollView {
                        LazyVGrid(columns: columns, spacing: 4) {
                            ForEach(gallery.photos) { photo in
                                Button { selected = photo } label: { GalleryThumbnail(url: photo.url, side: Self.thumbnailSide) }
                                    .accessibilityLabel("Photo from \(photo.date.formatted(date: .abbreviated, time: .shortened))")
                            }
                        }
                        .padding(4)
                    }
                }
            }
            .background(Color.hudBackground)
            .navigationTitle("Glasses photos")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                if !gallery.photos.isEmpty {
                    ToolbarItem(placement: .destructiveAction) {
                        Button("Delete all", role: .destructive) { confirmDeleteAll = true }
                    }
                }
            }
            .confirmationDialog("Delete all \(gallery.photos.count) photos?", isPresented: $confirmDeleteAll, titleVisibility: .visible) {
                Button("Delete all", role: .destructive) { gallery.deleteAll() }
            }
            .sheet(item: $selected) { photo in
                GalleryPhotoView(photo: photo) { gallery.delete(photo) }
            }
        }
        .onAppear { gallery.reload() }
    }
}

private struct GalleryThumbnail: View {
    let url: URL
    let side: CGFloat
    @State private var image: UIImage?

    var body: some View {
        Color.hudSurface
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                if let image {
                    Image(uiImage: image).resizable().scaledToFill()
                } else {
                    ProgressView().tint(.hudCyan)
                }
            }
            .clipped()
            .task(id: url) { image = await GalleryStore.thumbnail(for: url, side: side) }
    }
}

private struct GalleryPhotoView: View {
    let photo: GalleryStore.Photo
    let onDelete: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var savedToPhotos = false

    var body: some View {
        NavigationStack {
            Group {
                if let image = UIImage(contentsOfFile: photo.url.path) {
                    Image(uiImage: image).resizable().scaledToFit()
                } else {
                    ContentUnavailableView("Photo missing", systemImage: "exclamationmark.triangle")
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.black)
            .navigationTitle(photo.date.formatted(date: .abbreviated, time: .shortened))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                ToolbarItemGroup(placement: .bottomBar) {
                    ShareLink(item: photo.url) { Label("Share", systemImage: "square.and.arrow.up") }
                    Spacer()
                    Button {
                        if let image = UIImage(contentsOfFile: photo.url.path) {
                            UIImageWriteToSavedPhotosAlbum(image, nil, nil, nil)
                            savedToPhotos = true
                        }
                    } label: {
                        Label(savedToPhotos ? "Saved" : "Save to Photos", systemImage: savedToPhotos ? "checkmark" : "square.and.arrow.down")
                    }
                    .disabled(savedToPhotos)
                    Spacer()
                    Button(role: .destructive) {
                        onDelete()
                        dismiss()
                    } label: {
                        Label("Delete", systemImage: "trash")
                    }
                }
            }
        }
    }
}
