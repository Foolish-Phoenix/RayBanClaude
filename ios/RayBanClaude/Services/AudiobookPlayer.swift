import AVFoundation
import MediaPlayer
import UIKit

/// Plays an audiobook chapter by chapter: from this iPhone when downloaded, otherwise streamed from the server with the
/// token (AVPlayer asks for byte ranges). Keeps the position (every 10 s, on pause and on chapter change), shows the book
/// on the lock screen and takes the headset/glasses buttons while a book is loaded.
///
/// While a book plays the wake word is off (`onPlayingChanged` tells the session view model before the audio session
/// switches to `.playback`/`.spokenAudio`), so the book plays at full quality over the music link.
@MainActor
final class AudiobookPlayer: ObservableObject {
    enum SleepTimer: Equatable {
        case minutes(Int)
        case endOfChapter

        var label: String {
            switch self {
            case .minutes(let m): return "\(m) min"
            case .endOfChapter: return "End of chapter"
            }
        }
    }

    static let rates: [Float] = [0.75, 1, 1.25, 1.5, 1.75, 2]
    static let sleepChoices: [SleepTimer] = [.minutes(15), .minutes(30), .minutes(45), .minutes(60), .endOfChapter]
    static let skipSeconds: Double = 15
    /// "Previous" more than this far into a chapter restarts it
    private static let restartThreshold: Double = 5
    private static let saveInterval: TimeInterval = 10
    private static let rateKey = "audiobookRate"

    @Published private(set) var book: Audiobook?
    @Published private(set) var chapter = 0
    @Published private(set) var seconds: Double = 0
    @Published private(set) var duration: Double = 0
    @Published private(set) var isPlaying = false
    @Published private(set) var sleepTimer: SleepTimer?
    /// "Next chapter is still being read", "Paused for Balaur" …
    @Published private(set) var note: String?
    @Published var rate: Float = 1 {
        didSet {
            UserDefaults.standard.set(rate, forKey: Self.rateKey)
            if isPlaying { player?.rate = rate }
            updateNowPlaying()
        }
    }

    /// Called right after `isPlaying` changes – before the audio session switches when it starts
    var onPlayingChanged: ((Bool) -> Void)?

    private var player: AVPlayer?
    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    private var failObserver: NSObjectProtocol?
    private var statusObservation: NSKeyValueObservation?
    private var sessionObservers: [NSObjectProtocol] = []
    private var sleepTask: Task<Void, Never>?
    private var lastSaved = Date.distantPast
    private var artwork: MPMediaItemArtwork?
    private weak var store: AudiobookStore?
    private weak var bridge: ClaudeBridge?
    private var commandsRegistered = false

    init() {
        let saved = UserDefaults.standard.float(forKey: Self.rateKey)
        rate = Self.rates.contains(saved) ? saved : 1
    }

    var isLoaded: Bool { book != nil }
    var chapterTitle: String { book.flatMap { $0.chapters.indices.contains(chapter) ? $0.chapters[chapter].title : nil } ?? "" }

    // MARK: Starting

    /// Plays `book` from its saved position (or the given chapter)
    func play(_ book: Audiobook, store: AudiobookStore, bridge: ClaudeBridge, chapter wanted: Int? = nil) {
        self.store = store
        self.bridge = bridge
        if self.book?.id != book.id { artwork = nil }
        self.book = book
        let saved = store.position(book.id)
        let start = wanted ?? saved?.chapter ?? 0
        let index = book.chapters.indices.contains(start) && book.chapters[start].isPlayable ? start : 0
        let at = (wanted == nil && saved?.chapter == index) ? saved?.seconds ?? 0 : 0
        guard load(index, at: at) else {
            note = "This chapter is not ready yet"
            return
        }
        loadArtwork(book)
        resume()
    }

    /// The server sent a newer copy of the loaded book (more chapters read)
    func refresh(_ updated: Audiobook) {
        guard book?.id == updated.id else { return }
        book = updated
        if note == Self.waitingNote, updated.chapters.indices.contains(chapter), updated.chapters[chapter].isPlayable {
            note = nil
        }
    }

    private static let waitingNote = "Next chapter is still being read"

    @discardableResult
    private func load(_ index: Int, at start: Double) -> Bool {
        guard let book, book.chapters.indices.contains(index), book.chapters[index].isPlayable,
              let asset = asset(for: book, chapter: index) else { return false }
        removeItemObservers()
        let item = AVPlayerItem(asset: asset)
        if let player {
            player.replaceCurrentItem(with: item)
        } else {
            let fresh = AVPlayer(playerItem: item)
            fresh.automaticallyWaitsToMinimizeStalling = true
            player = fresh
            observeSession()
        }
        chapter = index
        seconds = max(0, start)
        duration = book.chapters[index].seconds ?? 0
        note = nil
        if start > 0 { player?.seek(to: CMTime(seconds: start, preferredTimescale: 600)) }
        timeObserver = player?.addPeriodicTimeObserver(forInterval: CMTime(seconds: 1, preferredTimescale: 600), queue: .main) { [weak self] time in
            MainActor.assumeIsolated { self?.tick(time) }
        }
        endObserver = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.chapterEnded() }
        }
        // The server can't be reached (no Tailscale, channel restarting …): stop as paused, so the wake word comes back
        failObserver = NotificationCenter.default.addObserver(forName: AVPlayerItem.failedToPlayToEndTimeNotification, object: item, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.streamFailed() }
        }
        statusObservation = item.observe(\.status, options: [.new]) { [weak self] item, _ in
            guard item.status == .failed else { return }
            DispatchQueue.main.async { self?.streamFailed() }
        }
        updateNowPlaying()
        return true
    }

    /// Downloaded → the file; otherwise the server with the token in the request headers
    private func asset(for book: Audiobook, chapter index: Int) -> AVURLAsset? {
        if let local = store?.localAudioURL(id: book.id, chapter: index) { return AVURLAsset(url: local) }
        guard let request = bridge?.bookAudioRequest(id: book.id, chapter: index), let url = request.url else { return nil }
        return AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": request.allHTTPHeaderFields ?? [:]])
    }

    // MARK: Controls

    func resume() {
        guard let player, book != nil else { return }
        isPlaying = true
        note = nil
        onPlayingChanged?(true)
        RemoteStopControl.shared.suspended = true
        do {
            try AudioSessionManager.shared.configureForBook()
        } catch {
            print("[Book] Audio session: \(error.localizedDescription)")
        }
        registerCommands()
        player.playImmediately(atRate: rate)
        updateNowPlaying()
    }

    func pause() {
        guard isPlaying else { return }
        player?.pause()
        isPlaying = false
        savePosition()
        updateNowPlaying()
        onPlayingChanged?(false)
    }

    /// A Balaur answer is about to play: the book pauses so the two never talk over each other
    func pauseForAnswer() {
        guard isPlaying else { return }
        pause()
        note = "Paused for Balaur"
    }

    func toggle() {
        isPlaying ? pause() : resume()
    }

    /// ±15 s, kept inside the chapter
    func skip(by delta: Double) {
        let limit = duration > 0 ? duration : seconds + max(delta, 0)
        seek(to: min(max(0, seconds + delta), limit))
    }

    func seek(to target: Double) {
        seconds = max(0, target)
        player?.seek(to: CMTime(seconds: seconds, preferredTimescale: 600))
        savePosition()
        updateNowPlaying()
    }

    /// False when there is no next chapter or it is not read yet
    @discardableResult
    func next() -> Bool {
        guard let book else { return false }
        let target = chapter + 1
        guard book.chapters.indices.contains(target), book.chapters[target].isPlayable else { return false }
        return go(to: target)
    }

    /// More than 5 s in: back to the chapter's start, otherwise the chapter before
    func previous() {
        if seconds > Self.restartThreshold || chapter == 0 {
            seek(to: 0)
        } else {
            go(to: chapter - 1)
        }
    }

    @discardableResult
    func go(to index: Int) -> Bool {
        let wasPlaying = isPlaying
        guard load(index, at: 0) else {
            note = Self.waitingNote
            return false
        }
        savePosition()
        if wasPlaying { player?.playImmediately(atRate: rate) }
        return true
    }

    func setSleepTimer(_ timer: SleepTimer?) {
        sleepTask?.cancel()
        sleepTask = nil
        sleepTimer = timer
        guard case .minutes(let minutes) = timer else { return }
        sleepTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(minutes) * 60 * 1_000_000_000)
            guard !Task.isCancelled else { return }
            self?.sleepTimer = nil
            self?.pause()
        }
    }

    /// Unloads the book: position saved, lock screen cleared, buttons back to Balaur
    func stop() {
        pause()
        setSleepTimer(nil)
        removeItemObservers()
        sessionObservers.forEach(NotificationCenter.default.removeObserver)
        sessionObservers.removeAll()
        player?.replaceCurrentItem(with: nil)
        player = nil
        unregisterCommands()
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        RemoteStopControl.shared.suspended = false
        book = nil
        artwork = nil
        note = nil
    }

    // MARK: Progress

    private func tick(_ time: CMTime) {
        guard time.isNumeric else { return }
        seconds = time.seconds
        if let itemDuration = player?.currentItem?.duration, itemDuration.isNumeric, itemDuration.seconds > 0 {
            duration = itemDuration.seconds
        }
        if isPlaying, Date().timeIntervalSince(lastSaved) >= Self.saveInterval { savePosition() }
    }

    private func chapterEnded() {
        guard let book else { return }
        let target = chapter + 1
        if sleepTimer == .endOfChapter {
            setSleepTimer(nil)
            moveToStart(of: target, in: book)
            pause()
            return
        }
        guard book.chapters.indices.contains(target) else {
            // The end of the book
            pause()
            note = "The end"
            return
        }
        if load(target, at: 0) {
            savePosition()
            player?.playImmediately(atRate: rate)
        } else {
            pause()
            moveToStart(of: target, in: book)
            note = Self.waitingNote
        }
    }

    /// The next listen starts at the following chapter (once it is read)
    private func moveToStart(of target: Int, in book: Audiobook) {
        guard book.chapters.indices.contains(target), let store else { return }
        let position = store.savePosition(id: book.id, chapter: target, seconds: 0)
        Task { try? await bridge?.sendBookPosition(id: book.id, position: position) }
    }

    private func savePosition() {
        guard let book, let store else { return }
        lastSaved = Date()
        let position = store.savePosition(id: book.id, chapter: chapter, seconds: seconds)
        Task { try? await bridge?.sendBookPosition(id: book.id, position: position) }
    }

    private func removeItemObservers() {
        if let timeObserver { player?.removeTimeObserver(timeObserver) }
        timeObserver = nil
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        endObserver = nil
        if let failObserver { NotificationCenter.default.removeObserver(failObserver) }
        failObserver = nil
        statusObservation?.invalidate()
        statusObservation = nil
    }

    private func streamFailed() {
        pause()
        note = "Can't reach the server – download the book to listen offline"
    }

    /// A call or Siri interrupts, or the headphones come out: AVPlayer pauses itself – mark it paused and save
    private func observeSession() {
        let center = NotificationCenter.default
        sessionObservers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            let began = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue
            MainActor.assumeIsolated { if began { self?.pause() } }
        })
        sessionObservers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
            let reason = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue
            MainActor.assumeIsolated { if reason { self?.pause() } }
        })
    }

    // MARK: Lock screen

    private var remoteCommands: [MPRemoteCommand] {
        let center = MPRemoteCommandCenter.shared()
        return [center.playCommand, center.pauseCommand, center.togglePlayPauseCommand, center.skipForwardCommand,
                center.skipBackwardCommand, center.nextTrackCommand, center.previousTrackCommand, center.changePlaybackPositionCommand]
    }

    private func registerCommands() {
        guard !commandsRegistered else { return }
        commandsRegistered = true
        let center = MPRemoteCommandCenter.shared()
        center.skipForwardCommand.preferredIntervals = [NSNumber(value: Self.skipSeconds)]
        center.skipBackwardCommand.preferredIntervals = [NSNumber(value: Self.skipSeconds)]
        let actions: [(MPRemoteCommand, (MPRemoteCommandEvent) -> Void)] = [
            (center.playCommand, { [weak self] _ in self?.resume() }),
            (center.pauseCommand, { [weak self] _ in self?.pause() }),
            (center.togglePlayPauseCommand, { [weak self] _ in self?.toggle() }),
            (center.skipForwardCommand, { [weak self] _ in self?.skip(by: Self.skipSeconds) }),
            (center.skipBackwardCommand, { [weak self] _ in self?.skip(by: -Self.skipSeconds) }),
            (center.nextTrackCommand, { [weak self] _ in _ = self?.next() }),
            (center.previousTrackCommand, { [weak self] _ in self?.previous() }),
            (center.changePlaybackPositionCommand, { [weak self] event in
                if let position = event as? MPChangePlaybackPositionCommandEvent { self?.seek(to: position.positionTime) }
            }),
        ]
        for (command, action) in actions {
            command.isEnabled = true
            command.addTarget { event in
                MainActor.assumeIsolated { action(event) }
                return .success
            }
        }
    }

    private func unregisterCommands() {
        guard commandsRegistered else { return }
        commandsRegistered = false
        for command in remoteCommands {
            command.removeTarget(nil)
            command.isEnabled = false
        }
    }

    private func updateNowPlaying() {
        guard let book else { return }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: chapterTitle.isEmpty ? book.title : chapterTitle,
            MPMediaItemPropertyAlbumTitle: book.title,
            MPMediaItemPropertyPlaybackDuration: duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: seconds,
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? Double(rate) : 0,
            MPNowPlayingInfoPropertyChapterNumber: chapter,
            MPNowPlayingInfoPropertyChapterCount: book.chapters.count,
        ]
        if let author = book.author { info[MPMediaItemPropertyArtist] = author }
        if let artwork { info[MPMediaItemPropertyArtwork] = artwork }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    /// The cover for the lock screen: the downloaded one, else from the server
    private func loadArtwork(_ book: Audiobook) {
        guard artwork == nil else { return }
        if let url = store?.localCoverURL(id: book.id), let image = UIImage(contentsOfFile: url.path) {
            setArtwork(image)
            return
        }
        guard let request = bridge?.bookCoverRequest(id: book.id) else { return }
        Task { [weak self] in
            guard let result = try? await URLSession.shared.data(for: request),
                  (result.1 as? HTTPURLResponse)?.statusCode == 200, let image = UIImage(data: result.0) else { return }
            guard self?.book?.id == book.id else { return }
            self?.setArtwork(image)
        }
    }

    private func setArtwork(_ image: UIImage) {
        artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
        updateNowPlaying()
    }
}
