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
                // Swipe left and right through the photos shown in the grid (the search results), starting at the tapped one
                GalleryPhotoView(gallery: gallery, viewModel: viewModel, urls: results.map(\.url), start: photo.url)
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

/// One photo big; swipe left for the next (older) one, right for the previous (newer) one
private struct GalleryPhotoView: View {
    @ObservedObject var gallery: GalleryStore
    let viewModel: SessionViewModel
    @State private var urls: [URL]
    @State private var url: URL
    @Environment(\.dismiss) private var dismiss
    @State private var savedToPhotos = false
    @State private var sending = false
    /// "Sure you want to delete?" is showing
    @State private var confirmingDelete = false
    /// "Group delete" was chosen: further deletes skip the question until the viewer closes (a new viewer starts off)
    @State private var groupDelete = false

    init(gallery: GalleryStore, viewModel: SessionViewModel, urls: [URL], start: URL) {
        self.gallery = gallery
        self.viewModel = viewModel
        _urls = State(initialValue: urls.contains(start) ? urls : [start])
        _url = State(initialValue: start)
    }

    /// Live copy, so pin and "on the server" update while the sheet is open
    private var photo: GalleryStore.Photo? { gallery.photos.first { $0.url == url } }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                TabView(selection: $url) {
                    ForEach(urls, id: \.self) { pageURL in
                        GalleryFullImage(url: pageURL).tag(pageURL)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .onChange(of: url) { savedToPhotos = false }
                if let photo {
                    actionRow(photo)
                }
            }
            .background(Color.black)
            .navigationTitle(photo?.title ?? "Photo")
            .toolbar {
                if urls.count > 1, let index = urls.firstIndex(of: url) {
                    ToolbarItem(placement: .cancellationAction) {
                        Text("\(index + 1) of \(urls.count)").font(.hudMono(11)).foregroundStyle(Color.hudMuted)
                    }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .alert("Sure you want to delete this photo?", isPresented: $confirmingDelete) {
                Button("Delete", role: .destructive) { deleteCurrent() }
                Button("Group delete") {
                    groupDelete = true
                    deleteCurrent()
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Group delete removes this one and every photo you delete next without asking, until you leave the photo viewer.")
            }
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
                        if groupDelete { deleteCurrent() } else { confirmingDelete = true }
                    } label: {
                        Label(groupDelete ? "Delete (group)" : "Delete", systemImage: "trash")
                    }
                }
            }
        }
    }

    /// Delete and stay in the pager: show the next photo (or the previous one at the end); close after the last
    private func deleteCurrent() {
        guard let index = urls.firstIndex(of: url) else { return dismiss() }
        if let photo { gallery.delete(photo) }
        urls.remove(at: index)
        guard !urls.isEmpty else { return dismiss() }
        url = urls[min(index, urls.count - 1)]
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

/// A full-size photo, loaded off the main thread so swiping stays smooth
private struct GalleryFullImage: View {
    let url: URL
    @State private var image: UIImage?
    @State private var missing = false

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFit()
            } else if missing {
                ContentUnavailableView("Photo missing", systemImage: "exclamationmark.triangle")
            } else {
                ProgressView().tint(.hudCyan)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task(id: url) {
            let path = url.path
            let loaded = await Task.detached(priority: .userInitiated) { UIImage(contentsOfFile: path) }.value
            image = loaded
            missing = loaded == nil
        }
    }
}
