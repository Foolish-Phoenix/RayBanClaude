import SwiftUI
import UniformTypeIdentifiers

// The Books tab: the library, the player and the mini player above the tab bar.

/// The library: every book the server has read (at least its first chapter), newest first
struct AudiobooksTab: View {
    @ObservedObject var viewModel: SessionViewModel
    @ObservedObject var store: AudiobookStore
    @ObservedObject var player: AudiobookPlayer
    @State private var picking = false
    @State private var playerShown = false
    @State private var deleting: Audiobook?

    init(viewModel: SessionViewModel) {
        self.viewModel = viewModel
        self.store = viewModel.audiobookStore
        self.player = viewModel.audiobookPlayer
    }

    var body: some View {
        NavigationStack {
            List {
                Group {
                    if !store.available {
                        Section {
                            Label(store.unavailableReason ?? "Audiobooks need the Linux server", systemImage: "books.vertical")
                                .foregroundStyle(Color.hudMuted)
                        }
                    } else {
                        statusSection
                        Section {
                            if store.books.isEmpty {
                                Text("No books yet. Open a PDF, EPUB or MOBI book and choose “Open in Balaur”, or save it in the books folder on your PC and check for new books.")
                                    .foregroundStyle(Color.hudMuted)
                            }
                            ForEach(store.books) { book in
                                Button {
                                    guard book.playableChapters > 0 else { return }
                                    viewModel.playBook(book)
                                    playerShown = true
                                } label: {
                                    BookRow(book: book, store: store, bridge: viewModel.bridge,
                                            playing: player.book?.id == book.id)
                                }
                                .buttonStyle(.plain)
                                .swipeActions {
                                    Button(role: .destructive) { deleting = book } label: { Label("Delete", systemImage: "trash") }
                                    if book.isFailed {
                                        Button { Task { try? await viewModel.bridge.retryBook(id: book.id) } } label: {
                                            Label("Retry", systemImage: "arrow.clockwise")
                                        }
                                        .tint(Color.hudGold)
                                    }
                                }
                            }
                        } footer: {
                            Text("Claude reads each new book once to find its chapters; Kokoro on the server reads it aloud. The wake word rests while a book plays.")
                        }
                    }
                }
                .hudSection()
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Books")
            .hudList()
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        Task { try? await viewModel.bridge.checkForNewBooks() }
                        store.checkMessage = "Checking the books folder…"
                    } label: {
                        Label("Check for new books", systemImage: "arrow.triangle.2.circlepath")
                    }
                    .disabled(!store.available || !viewModel.bridge.isConnected)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { picking = true } label: { Label("Add a book", systemImage: "plus") }
                        .disabled(!store.available)
                }
            }
            .refreshable { try? await viewModel.bridge.requestBooks() }
            .fileImporter(isPresented: $picking, allowedContentTypes: AudiobookStore.bookContentTypes, allowsMultipleSelection: true) { result in
                guard case .success(let urls) = result else { return }
                urls.forEach { url in
                    do {
                        try store.queueUpload(from: url)
                    } catch {
                        viewModel.errorMessage = error.localizedDescription
                    }
                }
                Task { await store.uploadPending(bridge: viewModel.bridge) }
            }
            .sheet(isPresented: $playerShown) {
                BookPlayerView(viewModel: viewModel, store: store, player: player)
            }
            .confirmationDialog("Delete this book?", isPresented: deletingBinding, titleVisibility: .visible, presenting: deleting) { book in
                Button("Delete", role: .destructive) {
                    if player.book?.id == book.id { player.stop() }
                    store.forget(book.id)
                    Task { try? await viewModel.bridge.deleteBook(id: book.id) }
                }
            } message: { book in
                Text(book.playableChapters > 0
                     ? "“\(book.title)” is removed from this iPhone and the server. Its file stays in the books folder and is not added again."
                     : "“\(book.title)” is removed. You can add the same book again.")
            }
        }
    }

    private var deletingBinding: Binding<Bool> {
        Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })
    }

    @ViewBuilder
    private var statusSection: some View {
        if store.uploadNote != nil || store.checkMessage != nil {
            Section {
                if let note = store.uploadNote {
                    Label(note, systemImage: "arrow.up.circle").foregroundStyle(Color.hudInk)
                }
                if let message = store.checkMessage {
                    Label(message, systemImage: "books.vertical").foregroundStyle(Color.hudMuted)
                }
            }
        }
    }
}

/// One book in the library: cover, title, author, progress and what the server is doing with it
struct BookRow: View {
    let book: Audiobook
    @ObservedObject var store: AudiobookStore
    let bridge: ClaudeBridge
    var playing = false

    var body: some View {
        HStack(spacing: 12) {
            BookCover(book: book, store: store, bridge: bridge)
                .frame(width: 52, height: 72)
            VStack(alignment: .leading, spacing: 3) {
                Text(book.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.hudInk)
                    .lineLimit(2)
                if let author = book.author {
                    Text(author).font(.caption).foregroundStyle(Color.hudMuted).lineLimit(1)
                }
                Text(progress).font(.caption).foregroundStyle(playing ? Color.hudCyan : Color.hudMuted)
                if let note = book.progressNote {
                    Text(note).font(.caption2.weight(.semibold))
                        .foregroundStyle(book.isFailed ? Color.hudGold : Color.hudMuted)
                }
                if let voiced = book.voicedFraction {
                    ProgressView(value: voiced)
                        .tint(Color.hudCyan)
                        .frame(maxWidth: 160)
                        .accessibilityLabel("Voiced so far")
                        .accessibilityValue("\(Int(voiced * 100)) percent")
                }
            }
            Spacer(minLength: 0)
            if store.downloading.contains(book.id) {
                ProgressView()
            } else if store.downloads.contains(book.id) {
                Image(systemName: "arrow.down.circle.fill").foregroundStyle(Color.hudMuted).accessibilityLabel("Downloaded")
            }
        }
        .contentShape(Rectangle())
    }

    private var progress: String {
        let chapter = (store.position(book.id)?.chapter ?? 0) + 1
        return "Chapter \(chapter) of \(book.chapters.count)"
    }
}

/// The cover from this iPhone (downloaded) or the server (with the token)
struct BookCover: View {
    let book: Audiobook
    @ObservedObject var store: AudiobookStore
    let bridge: ClaudeBridge
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Color.hudSurface)
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Image(systemName: "book.closed").font(.title2).foregroundStyle(Color.hudMuted)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .task(id: book.id) { await load() }
    }

    private func load() async {
        if let url = store.localCoverURL(id: book.id), let local = UIImage(contentsOfFile: url.path) {
            image = local
            return
        }
        guard let request = bridge.bookCoverRequest(id: book.id),
              let result = try? await URLSession.shared.data(for: request),
              (result.1 as? HTTPURLResponse)?.statusCode == 200 else { return }
        image = UIImage(data: result.0)
    }
}

/// The player: cover, chapter, scrubber, −15 / play⇄pause / +15, chapters, speed, sleep timer, download, delete
struct BookPlayerView: View {
    @ObservedObject var viewModel: SessionViewModel
    @ObservedObject var store: AudiobookStore
    @ObservedObject var player: AudiobookPlayer
    @Environment(\.dismiss) private var dismiss
    @State private var scrubbing: Double?
    @State private var chaptersShown = false
    @State private var confirmDelete = false

    var body: some View {
        NavigationStack {
            if let book = player.book {
                ScrollView {
                    VStack(spacing: 18) {
                        BookCover(book: book, store: store, bridge: viewModel.bridge)
                            .frame(width: 200, height: 280)
                            .padding(.top, 8)
                        VStack(spacing: 4) {
                            Text(player.chapterTitle).font(.headline).foregroundStyle(Color.hudInk).multilineTextAlignment(.center)
                            Text(book.title).font(.subheadline).foregroundStyle(Color.hudMuted)
                            if let line = book.narratorLine {
                                Text(line).font(.caption).foregroundStyle(Color.hudMuted)
                            }
                            if let note = player.note {
                                Text(note).font(.caption.weight(.semibold)).foregroundStyle(Color.hudGold)
                            }
                        }
                        scrubber
                        controls
                        settingsRow(book)
                    }
                    .padding(.horizontal, 20)
                    .padding(.bottom, 24)
                }
                .background(HUDBackdrop().ignoresSafeArea())
                .navigationTitle("Chapter \(player.chapter + 1) of \(book.chapters.count)")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Done") { dismiss() }
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu {
                            if store.downloads.contains(book.id) {
                                Button { store.removeDownload(book.id) } label: { Label("Remove download", systemImage: "trash") }
                            } else {
                                Button { Task { await store.download(book, bridge: viewModel.bridge) } } label: {
                                    Label("Download", systemImage: "arrow.down.circle")
                                }
                            }
                            Button(role: .destructive) { confirmDelete = true } label: { Label("Delete book", systemImage: "trash") }
                        } label: {
                            Image(systemName: "ellipsis.circle")
                        }
                    }
                }
                .sheet(isPresented: $chaptersShown) { chapterList(book) }
                .confirmationDialog("Delete this book?", isPresented: $confirmDelete, titleVisibility: .visible) {
                    Button("Delete", role: .destructive) {
                        player.stop()
                        store.forget(book.id)
                        Task { try? await viewModel.bridge.deleteBook(id: book.id) }
                        dismiss()
                    }
                } message: {
                    Text("“\(book.title)” is removed from this iPhone and the server. Its file stays in the books folder and is not added again.")
                }
            } else {
                Text("No book loaded").foregroundStyle(Color.hudMuted)
            }
        }
    }

    private var scrubber: some View {
        VStack(spacing: 2) {
            Slider(value: Binding(get: { scrubbing ?? player.seconds }, set: { scrubbing = $0 }),
                   in: 0...max(player.duration, 1),
                   onEditingChanged: { editing in
                       if !editing, let target = scrubbing {
                           player.seek(to: target)
                           scrubbing = nil
                       }
                   })
            .tint(Color.hudCyan)
            HStack {
                Text(Self.clock(scrubbing ?? player.seconds))
                Spacer()
                Text("−" + Self.clock(max(0, player.duration - (scrubbing ?? player.seconds))))
            }
            .font(.caption.monospacedDigit())
            .foregroundStyle(Color.hudMuted)
        }
    }

    private var controls: some View {
        HStack(spacing: 28) {
            Button { player.previous() } label: { Image(systemName: "backward.end.fill").font(.title3) }
                .accessibilityLabel("Previous chapter")
            Button { player.skip(by: -AudiobookPlayer.skipSeconds) } label: { Image(systemName: "gobackward.15").font(.title) }
                .accessibilityLabel("Back 15 seconds")
            Button { player.toggle() } label: {
                Image(systemName: player.isPlaying ? "pause.circle.fill" : "play.circle.fill").font(.system(size: 64))
            }
            .accessibilityLabel(player.isPlaying ? "Pause" : "Play")
            Button { player.skip(by: AudiobookPlayer.skipSeconds) } label: { Image(systemName: "goforward.15").font(.title) }
                .accessibilityLabel("Forward 15 seconds")
            Button { player.next() } label: { Image(systemName: "forward.end.fill").font(.title3) }
                .accessibilityLabel("Next chapter")
        }
        .foregroundStyle(Color.hudCyan)
        .buttonStyle(.plain)
    }

    private func settingsRow(_ book: Audiobook) -> some View {
        HStack {
            Menu {
                ForEach(AudiobookPlayer.rates, id: \.self) { rate in
                    Button { player.rate = rate } label: {
                        if rate == player.rate { Label(Self.rateLabel(rate), systemImage: "checkmark") } else { Text(Self.rateLabel(rate)) }
                    }
                }
            } label: {
                Label(Self.rateLabel(player.rate), systemImage: "speedometer")
            }
            Spacer()
            Button { chaptersShown = true } label: { Label("Chapters", systemImage: "list.bullet") }
            Spacer()
            Menu {
                ForEach(AudiobookPlayer.sleepChoices, id: \.label) { choice in
                    Button(choice.label) { player.setSleepTimer(choice) }
                }
                if player.sleepTimer != nil {
                    Button("Off", role: .destructive) { player.setSleepTimer(nil) }
                }
            } label: {
                Label(player.sleepTimer?.label ?? "Sleep", systemImage: "moon.zzz")
            }
        }
        .font(.subheadline)
        .foregroundStyle(Color.hudInk)
    }

    private func chapterList(_ book: Audiobook) -> some View {
        NavigationStack {
            List(Array(book.chapters.enumerated()), id: \.offset) { item in
                let index = item.offset
                let chapter = item.element
                Button {
                    if chapter.isPlayable {
                        player.go(to: index)
                        if !player.isPlaying { player.resume() }
                        chaptersShown = false
                    }
                } label: {
                    HStack {
                        Text("\(index + 1). \(chapter.title.isEmpty ? "Chapter \(index + 1)" : chapter.title)")
                            .foregroundStyle(chapter.isPlayable ? Color.hudInk : Color.hudMuted)
                        Spacer()
                        if index == player.chapter {
                            Image(systemName: "speaker.wave.2.fill").foregroundStyle(Color.hudCyan)
                        } else if !chapter.isPlayable {
                            Text("Being read…").font(.caption).foregroundStyle(Color.hudMuted)
                        } else if let seconds = chapter.seconds {
                            Text(Self.clock(seconds)).font(.caption.monospacedDigit()).foregroundStyle(Color.hudMuted)
                        }
                    }
                }
            }
            .navigationTitle("Chapters")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { chaptersShown = false } } }
        }
    }

    static func rateLabel(_ rate: Float) -> String {
        rate == 1 ? "1×" : String(format: "%g×", rate)
    }

    /// 754 → "12:34", 4000 → "1:06:40"
    static func clock(_ seconds: Double) -> String {
        let total = Int(seconds.isFinite ? max(0, seconds) : 0)
        let hours = total / 3600, minutes = (total % 3600) / 60, rest = total % 60
        return hours > 0 ? String(format: "%d:%02d:%02d", hours, minutes, rest) : String(format: "%d:%02d", minutes, rest)
    }
}

/// A slim bar above the tab bar on every tab while a book is loaded: title, play⇄pause, tap to open the player
struct BookMiniPlayer: View {
    @ObservedObject var viewModel: SessionViewModel
    @ObservedObject var player: AudiobookPlayer
    @State private var playerShown = false

    init(viewModel: SessionViewModel) {
        self.viewModel = viewModel
        self.player = viewModel.audiobookPlayer
    }

    var body: some View {
        if let book = player.book {
            HStack(spacing: 10) {
                Image(systemName: "book.fill").foregroundStyle(Color.hudCyan)
                VStack(alignment: .leading, spacing: 1) {
                    Text(book.title).font(.caption.weight(.semibold)).foregroundStyle(Color.hudInk).lineLimit(1)
                    Text(player.note ?? player.chapterTitle).font(.caption2).foregroundStyle(Color.hudMuted).lineLimit(1)
                }
                Spacer(minLength: 0)
                Button { player.skip(by: -AudiobookPlayer.skipSeconds) } label: { Image(systemName: "gobackward.15") }
                    .accessibilityLabel("Back 15 seconds")
                Button { player.toggle() } label: { Image(systemName: player.isPlaying ? "pause.fill" : "play.fill").font(.title3) }
                    .accessibilityLabel(player.isPlaying ? "Pause" : "Play")
                Button { player.stop() } label: { Image(systemName: "xmark") }
                    .accessibilityLabel("Close the book")
            }
            .foregroundStyle(Color.hudCyan)
            .buttonStyle(.plain)
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .background(Color.hudSurface.opacity(0.96), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.hudLine, lineWidth: HUDMetrics.hairline))
            .padding(.horizontal, 16)
            .padding(.bottom, 4)
            .contentShape(Rectangle())
            .onTapGesture { playerShown = true }
            .sheet(isPresented: $playerShown) {
                BookPlayerView(viewModel: viewModel, store: viewModel.audiobookStore, player: player)
            }
        }
    }
}
