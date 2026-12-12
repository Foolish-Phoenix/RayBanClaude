import SwiftUI
import UIKit

/// All photos the glasses took, newest first – search by what is in them, tap one to see it big,
/// pin it for Pin & Compare, send it to the server, share, save to Photos or delete.
struct GalleryView: View {
    @ObservedObject var gallery: GalleryStore
    let viewModel: SessionViewModel
    /// Search text – also set by voice ("show me photos of the oak boards")
    @Binding var query: String
    @State private var selected: GalleryStore.Photo?
    @State private var confirmDeleteAll = false

    private let columns = [GridItem(.adaptive(minimum: 104), spacing: 4)]
    private static let thumbnailSide: CGFloat = 240

    private var results: [GalleryStore.Photo] { gallery.search(query) }

    var body: some View {
        NavigationStack {
            Group {
                if gallery.photos.isEmpty {
                    ContentUnavailableView("No glasses photos yet", systemImage: "photo.on.rectangle",
                                           description: Text("Every photo the glasses take for Balaur shows up here."))
                } else if results.isEmpty {
                    ContentUnavailableView.search(text: query)
                } else {
                    ScrollView {
                        LazyVGrid(columns: columns, spacing: 4) {
                            ForEach(results) { photo in
                                Button { selected = photo } label: { GalleryThumbnail(photo: photo, side: Self.thumbnailSide) }
                                    .accessibilityLabel("\(photo.title), \(photo.date.formatted(date: .abbreviated, time: .shortened))")
                            }
                        }
                        .padding(4)
                    }
                }
            }
            .background(Color.hudBackground)
            .navigationTitle("Gallery")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search: oak boards, receipt, label …")
            .toolbar {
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
                GalleryPhotoView(gallery: gallery, viewModel: viewModel, url: photo.url)
            }
        }
        .onAppear { gallery.reload() }
    }
}

private struct GalleryThumbnail: View {
    let photo: GalleryStore.Photo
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
            .overlay(alignment: .topTrailing) {
                HStack(spacing: 3) {
                    if photo.pinned { badge("pin.fill", .hudGold) }
                    if photo.onServer { badge("externaldrive.fill.badge.checkmark", .hudCyan) }
                }
                .padding(4)
            }
            .overlay(alignment: .bottomLeading) {
                if !photo.caption.isEmpty {
                    Text(photo.caption)
                        .font(.system(size: 9, weight: .medium))
                        .foregroundStyle(Color.hudInk)
                        .lineLimit(1)
                        .padding(.horizontal, 4)
                        .padding(.vertical, 2)
                        .background(Color.hudBackground.opacity(0.75))
                }
            }
            .task(id: photo.url) { image = await GalleryStore.thumbnail(for: photo.url, side: side) }
    }

    private func badge(_ icon: String, _ color: Color) -> some View {
        Image(systemName: icon)
            .font(.system(size: 9, weight: .bold))
            .foregroundStyle(color)
            .padding(3)
            .background(Color.hudBackground.opacity(0.8), in: Circle())
    }
}

private struct GalleryPhotoView: View {
    @ObservedObject var gallery: GalleryStore
    let viewModel: SessionViewModel
    let url: URL
    @Environment(\.dismiss) private var dismiss
    @State private var savedToPhotos = false
    @State private var sending = false

    /// Live copy, so pin and "on the server" update while the sheet is open
    private var photo: GalleryStore.Photo? { gallery.photos.first { $0.url == url } }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Group {
                    if let image = UIImage(contentsOfFile: url.path) {
                        Image(uiImage: image).resizable().scaledToFit()
                    } else {
                        ContentUnavailableView("Photo missing", systemImage: "exclamationmark.triangle")
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                if let photo {
                    actionRow(photo)
                }
            }
            .background(Color.black)
            .navigationTitle(photo?.title ?? "Photo")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                ToolbarItemGroup(placement: .bottomBar) {
                    ShareLink(item: url) { Label("Share", systemImage: "square.and.arrow.up") }
                    Spacer()
                    Button {
                        if let image = UIImage(contentsOfFile: url.path) {
                            UIImageWriteToSavedPhotosAlbum(image, nil, nil, nil)
                            savedToPhotos = true
                        }
                    } label: {
                        Label(savedToPhotos ? "Saved" : "Save to Photos", systemImage: savedToPhotos ? "checkmark" : "square.and.arrow.down")
                    }
                    .disabled(savedToPhotos)
                    Spacer()
                    Button(role: .destructive) {
                        if let photo { gallery.delete(photo) }
                        dismiss()
                    } label: {
                        Label("Delete", systemImage: "trash")
                    }
                }
            }
        }
    }

    private func actionRow(_ photo: GalleryStore.Photo) -> some View {
        HStack(spacing: 10) {
            Button {
                gallery.togglePin(photo)
            } label: {
                Label(photo.pinned ? "Unpin" : "Pin to compare", systemImage: photo.pinned ? "pin.slash" : "pin")
            }
            .tint(.hudGold)
            Button {
                sending = true
                Task {
                    if !(await viewModel.sendToServer(photo)) { viewModel.notice = "Sending to the server needs the PC" }
                    sending = false
                }
            } label: {
                Label(photo.onServer ? "On the server" : "Send to server",
                      systemImage: photo.onServer ? "checkmark.circle" : "externaldrive.badge.plus")
            }
            .disabled(photo.onServer || sending)
            .tint(.hudCyan)
        }
        .buttonStyle(.bordered)
        .font(.system(size: 13, weight: .semibold))
        .padding(.vertical, 10)
    }
}
