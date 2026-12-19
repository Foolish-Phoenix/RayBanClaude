import Foundation
import AudioToolbox
import Combine
import SwiftUI
import UIKit
import MWDATCore

enum SessionState: String {
    case disconnected = "Disconnected"
    case idle = "Ready"
    case standby = "Say \"Hey Balaur\""
    case listening = "Listening"
    case thinking = "Thinking"
    case speaking = "Speaking"
}

/// Which route a question is currently taking to Claude
enum Route: Equatable {
    /// PC: Claude Code (channel) or gateway
    case pc
    /// No PC: directly to the Claude API
    case direct
    /// Neither PC reachable nor API key available
    case none
}

@MainActor
final class SessionViewModel: ObservableObject {
    @Published private(set) var state: SessionState = .disconnected
    @Published private(set) var transcript: [TranscriptMessage] = []
    @Published private(set) var currentTranscription: String = ""
    @Published private(set) var isConnected: Bool = false
    @Published private(set) var isProcessing: Bool = false
    /// Red banner on the Live screen; every one also lands in Settings → About → Error log
    @Published var errorMessage: String? {
        didSet {
            if let errorMessage, errorMessage != oldValue { ErrorLog.shared.add(errorMessage, source: "App") }
        }
    }
    @Published var notice: String?

    @Published var config: ClaudeConfig {
        didSet {
            guard config != oldValue else { return }
            applyConfig()
            config.save()
            if config.wakeWordEnabled != oldValue.wakeWordEnabled, state == .idle || state == .standby { goIdle() }
            if config.memoryEnabled != oldValue.memoryEnabled { syncMemory() }
        }
    }

    /// Connected via Tailscale (away) instead of the home Wi-Fi
    @Published private(set) var viaTailscale = false

    @Published var activeFrameSource: FrameSourceType = .iPhone {
        didSet { if activeFrameSource != oldValue { switchFrameSource() } }
    }
    @Published private(set) var frameSourceStatus: FrameSourceStatus = .disconnected

    /// Pairing from QR code – waiting for confirmation
    @Published var pendingPairing: PairingRequest?
    /// Tool approval from Claude Code – waiting for Allow/Deny
    @Published private(set) var pendingPermission: PermissionRequest?

    @Published var codeToast: DetectedCode?

    let modeManager = ModeManager()
    let bridge: ClaudeBridge
    let speechManager = SpeechManager()
    let cameraManager = CameraManager()
    let rayBanManager = RayBanManager()
    /// Every photo the glasses take (Gallery in the top bar)
    let gallery = GalleryStore()
    /// Code mode: the phone copy of the server's code projects
    let code = CodeStore()
    /// Code conversations: the phone's copy of each project's conversation
    let conversations = CodeConversationStore()
    /// Saved conversations: every exchange goes into one (the PC keeps them, this iPhone a copy for lists and offline)
    let conversationStore = ConversationStore()
    /// Audiobooks: the server's books, positions, downloads and waiting uploads
    let audiobookStore = AudiobookStore()
    /// The book being listened to – while it plays the wake word is off
    let audiobookPlayer = AudiobookPlayer()
    /// "Open in Balaur" or "play my book": the Books tab should open
    @Published var booksRequest = false
    /// The conversation new messages go into; nil = the next message starts a new one
    @Published private(set) var activeConversation: String?
    private var conversationLastUse = Date.distantPast
    /// After an hour without a message the next one starts a new conversation (the PC starts a fresh Claude context then too)
    private let conversationIdleLimit: TimeInterval = 60 * 60
    private static let activeConversationKey = "activeConversation"
    private static let activeConversationUseKey = "activeConversationLastUse"
    /// A "Needs you" question that was read aloud: the next thing the user says answers it
    struct CodeQuestion {
        let project: String
        let entry: CodeEntry
        let asked = Date()
        var retried = false
    }
    @Published private(set) var pendingCodeQuestion: CodeQuestion?
    /// The mic in a Code conversation was tapped: the next thing the user says goes to this project
    @Published private(set) var codeListenProject: String?
    private var codeListenStarted = Date.distantPast
    /// The question waiting for an answer went to a Code project – Claude answers it with a code_post, not a reply
    private var awaitingCodeAnswer = false
    private let codeListenLifetime: TimeInterval = 60
    /// Notes said while Claude couldn't be reached
    let offlineNotes = OfflineNotes()
    let phoneActions = PhoneActionHandler()
    let directClient = DirectClaudeClient()
    /// What Claude remembers about you – in demo mode only in memory
    let memory = MemoryStore(persistent: !DemoMode.isActive)
    /// "Pause wake word" (in the app and via Shortcuts)
    let wakeWordPause = WakeWordPause.shared

    /// Glasses on (connected, hinges not folded). Without them the wake word is off, so the app never takes
    /// the audio from AirPods, music or podcasts; the mic button still works.
    @Published private(set) var glassesPresent = false
    /// Something the wake word may listen through right now: the glasses – or, by the setting, any Bluetooth
    /// headset or the iPhone itself
    @Published private(set) var listenerPresent = false

    /// Phone only (no glasses or headset to say "Hey Balaur" through): a tap starts a conversation that keeps the mic open
    /// after every answer, like Claude's voice mode – until the stop button, leaving the app or 5 minutes of silence
    @Published private(set) var conversationMode = false
    private var conversationLastHeard = Date.distantPast
    private var conversationListenStarted = Date.distantPast
    private var conversationQuickStops = 0
    private let conversationSilenceLimit: TimeInterval = 5 * 60
    /// A listen that ends this fast without a word counts as a failed start; three in a row end the conversation
    private let conversationQuickStop: TimeInterval = 2
    private let conversationMaxQuickStops = 3

    /// Another app, a call or iOS has the microphone – the wake word waits and takes it back once it is free
    @Published private(set) var micYielded = false
    private var micResumeTask: Task<Void, Never>?
    private var micResumeAttempt = 0
    /// Backoff for taking the microphone back (seconds), the last value repeats
    private let micResumeDelays: [TimeInterval] = [1, 2, 4, 8, 15, 30, 60]
    /// After an interruption that says "should resume" (call ended, Siri done)
    private let micResumeAfterInterruption: TimeInterval = 0.5
    private var isInBackground = false

    /// The head speaking right now, or the one the user called by name ("Hey Atlas") – shown on the status chip
    @Published private(set) var activeHead: Head?
    /// A head named in the wake word: it answers this exchange, follow-ups included.
    /// Cleared by "Hey Balaur", the mic button, a glasses gesture or when the exchange ends.
    private(set) var forcedHead: Head?
    /// Reply whose voice arrives in two parts; the second part is only played for it
    private var splitReplyId: String?

    /// Head picked in the head picker – nil = Auto (Claude picks). A head named in the wake word wins.
    @Published var chosenHead: Head? = Head(rawValue: UserDefaults.standard.string(forKey: "raybanclaude.chosenHead") ?? "") {
        didSet { UserDefaults.standard.set(chosenHead?.rawValue, forKey: "raybanclaude.chosenHead") }
    }
    /// The head that answers the next message, if one is set
    var effectiveHead: Head? { forcedHead ?? chosenHead }
    /// Step-by-step or shopping card (Claude sends it with the answer)
    @Published private(set) var guide: GuideState?
    /// Notes on the server (Memory tab)
    @Published private(set) var notes: [NoteInfo] = []
    @Published private(set) var notesLoading = false
    /// "Show me photos of …": the gallery tab opens with this search
    @Published var galleryRequest: GalleryRequest?
    /// Watch & alert: what Balaur is watching for (nil = not watching)
    @Published private(set) var watchTarget: String?
    /// What Claude saw on the last watch photo
    @Published private(set) var watchStatus = ""
    /// Live translator: the other language (nil = off)
    @Published private(set) var translatorLanguage: String?
    /// Phone battery low: the wake word is off, tap the mic to talk
    @Published private(set) var lowBatteryMode = false
    /// Meeting recording running since (nil = not recording)
    @Published private(set) var recordingStarted: Date? {
        didSet { bridge.isRecordingMeeting = recordingStarted != nil }
    }
    /// Meeting recordings on the iPhone (Memory tab)
    @Published private(set) var recordings: [MeetingRecordings.Recording] = []
    /// A finished recording is being turned into text
    @Published private(set) var transcribing = false

    /// "Would you like me to open the app?" – a yes opens this link via a notification
    private var pendingOpenApp: URL?
    /// "Sorry – yes or no?" is asked once; a second answer that is neither cancels
    private var confirmationRetried = false
    /// A call, text or route not answered within this time is dropped – a later "yes" means something else
    private let confirmationLifetime: TimeInterval = 120
    /// "Add to it" in the notes list: the next thing said is added to this note
    private var noteToAppend: String?
    /// Glasses photo of the current question – gets Claude's caption for the gallery
    private var photoAwaitingCaption: GalleryStore.Photo?
    /// "Send this to the server": the gallery photo on its way
    private var photoBeingSent: GalleryStore.Photo?
    /// Voice asked to send it: say the result too
    private var announcePhotoSaved = false
    private var watchTask: Task<Void, Never>?
    /// Glasses photo taken while the question is still being spoken ("look at this …") – used if the question wants one
    private var speculativePhoto: (task: Task<Data?, Never>, started: Date)?
    /// An early photo older than this is stale (the user asked something else in between)
    private let speculativePhotoValidity: TimeInterval = 10
    /// "One sec." in each head's voice, from the PC's local voice server
    private var fillerClips: [Head: [Data]] = [:]
    /// Soft pulse every so often while Claude is thinking
    private var thinkingPulse: Task<Void, Never>?
    private let thinkingPulseInterval: UInt64 = 2_000_000_000
    private var recordingURL: URL?
    /// Checks that the recording still has the microphone (another app or a call can take it)
    private var recordingCheck: Task<Void, Never>?
    private let recordingCheckInterval: UInt64 = 2_000_000_000
    /// The server takes up to 8000 characters per message – a longer transcript is cut, the full text stays on the phone
    private let maxTranscriptChars = 7000
    /// Translator: true while the other person is speaking (recognizer in their language)
    private var translatorHearsOther = false
    /// Watch & alert: a photo every … seconds, at most … photos (10 minutes)
    private let watchInterval: UInt64 = 10_000_000_000
    private let watchMaxPhotos = 60
    /// Battery guard: at or below 15 % the wake word turns off, from 20 % (or charging) it comes back
    private let lowBatteryLevel: Float = 0.15
    private let batteryRecoveredLevel: Float = 0.20
    /// iOS "Tink" – played before a finished background job is read out
    private let chimeSoundId: SystemSoundID = 1057

    private var cancellables = Set<AnyCancellable>()
    private var watchdog: Task<Void, Never>?
    private var lastGatewayMode: String?
    /// Gateway conversation already knows the memory
    private var gatewayMemorySent = false
    /// The photo Claude received last (for "Take a photo" → save to the photo library)
    private var lastPhoto: (data: Data, date: Date)?
    /// For this long the last photo still counts as "the photo from just now"
    private let lastPhotoValidity: TimeInterval = 120
    /// Route of the question currently being processed
    private var processingRoute: Route = .none

    /// Without a delivery confirmation, a message counts as lost after this time
    private let ackTimeout: UInt64 = 10_000_000_000
    /// Without a reply from Claude, "Thinking" ends after this time
    private let replyTimeout: UInt64 = 180_000_000_000
    /// After a reply, wait this long for a follow-up, then go back to the wake word
    private let followUpTimeout: TimeInterval = 8
    /// After the double tap, wait this long for the question (as after "Hey Balaur")
    private let gestureListenTimeout: TimeInterval = 7
    /// Question for the capture button – `VisionIntent` recognizes from it that a photo is needed

    init(config: ClaudeConfig = ClaudeConfig.load()) {
        self.config = config
        self.bridge = ClaudeBridge(config: config)
        applyConfig()
        setupBindings()
        setupBridgeCallbacks()
        setupSpeechCallbacks()
        setupPhoneActions()
        memory.onChange = { [weak self] in self?.syncMemory() }
        if DemoMode.isActive {
            loadDemo()
        } else {
            rayBanManager.startMonitoringRegistration()
            // The glasses take priority: if paired, they are the camera (iPhone only as a fallback)
            if rayBanManager.isRegistered { activeFrameSource = .rayBan }
        }
    }

    /// Sample conversation for screenshots (`-demo`): nothing is started or sent
    private func loadDemo() {
        activeFrameSource = .rayBan
        isConnected = true
        frameSourceStatus = .connected
        modeManager.setActiveMode(VisionMode.hvac)
        transcript = [
            TranscriptMessage(role: .user, text: "How old is the boiler and what does F28 mean?"),
            TranscriptMessage(role: .assistant, text: "A Thermavia CondensPro 24 from 2014, so a good twelve years old. F28 means: ignition failed – first check whether the gas valve is open.", head: .atlas),
            TranscriptMessage(role: .user, text: "Set a timer for ten minutes for the pasta."),
            TranscriptMessage(role: .system, text: "📱 Timer \"Pasta\" set for 10 min"),
            TranscriptMessage(role: .assistant, text: "On it – I'll let you know in ten minutes.", head: .sage),
        ]
        var confirmation: ActionConfirmation?
        if DemoMode.showConfirmation {
            transcript.append(TranscriptMessage(role: .user, text: "Call Mom."))
            transcript.append(TranscriptMessage(role: .system, text: "📱 Follow-up on the iPhone: call Mom (mobile)"))
            confirmation = ActionConfirmation(kind: .call, title: "Call Mom?",
                                              options: [.init(label: "Mom (mobile)", value: "+490000000000")])
        }
        phoneActions.showDemo(timerLabel: "Pasta", seconds: 9 * 60 + 41, confirmation: confirmation)
        memory.loadDemo(["Daughter is named Mia, birthday on May 3", "Drinks espresso without sugar", "Works as a heating engineer"])
        state = .standby
    }

    // MARK: - Setup

    private func applyConfig() {
        bridge.updateConfig(config)
        speechManager.setLanguage(config.speechLanguage)
        speechManager.setPauseThreshold(config.speechPauseThreshold)
        speechManager.configureElevenLabs(apiKey: config.elevenLabsAPIKey, voiceId: config.elevenLabsVoiceId)
        updateWakeWordGate()
        phoneActions.memory = config.memoryEnabled ? memory : nil
        phoneActions.useShortcuts = config.callsViaShortcuts
        refreshGlassesPresence() // the wake-word device setting may have changed
        cameraManager.configure(frameInterval: config.videoFrameInterval, jpegQuality: config.videoJPEGQuality)
        rayBanManager.configure(frameInterval: config.videoFrameInterval, jpegQuality: config.videoJPEGQuality)
        rayBanManager.gesturesEnabled = config.glassesGestures
        speechManager.stopByVoiceEnabled = config.stopByVoice && !config.clearVoice
        speechManager.clearVoiceEnabled = config.clearVoice
        RemoteStopControl.shared.enabled = config.stopByGlassesTap
        bridge.codeSpeak = config.codeSpeak.sorted()
    }

    private func setupBindings() {
        // Pass mode and action changes on to the UI. The glasses are deliberately
        // NOT passed on – otherwise every video frame would recompute the whole UI.
        [modeManager.objectWillChange, phoneActions.objectWillChange, memory.objectWillChange,
         wakeWordPause.objectWillChange, gallery.objectWillChange].forEach { publisher in
            publisher.sink { [weak self] _ in self?.objectWillChange.send() }.store(in: &cancellables)
        }
        // Head names from the dashboard (head picker)
        bridge.$headNames
            .sink { [weak self] _ in self?.objectWillChange.send() }
            .store(in: &cancellables)

        // Wake word paused/resumed (button, timer or Shortcut) – after the change has been applied
        wakeWordPause.$state
            .removeDuplicates()
            .dropFirst()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.wakeWordPauseChanged() }
            .store(in: &cancellables)

        bridge.$state
            .sink { [weak self] state in self?.bridgeStateChanged(state) }
            .store(in: &cancellables)

        bridge.$isRemote
            .sink { [weak self] remote in self?.viaTailscale = remote }
            .store(in: &cancellables)

        // Glasses paired later → use the glasses from now on
        rayBanManager.$isRegistered
            .removeDuplicates()
            .dropFirst()
            .filter { $0 }
            .sink { [weak self] _ in self?.activeFrameSource = .rayBan }
            .store(in: &cancellables)

        rayBanManager.$connectionStatus
            .sink { [weak self] status in
                guard let self, self.activeFrameSource == .rayBan else { return }
                self.frameSourceStatus = status
            }
            .store(in: &cancellables)

        // Glasses put on / taken off or folded → wake word on / off
        rayBanManager.$hingesOpen
            .removeDuplicates()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.refreshGlassesPresence() }
            .store(in: &cancellables)
        NotificationCenter.default.publisher(for: .audioDevicesChanged)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.refreshGlassesPresence() }
            .store(in: &cancellables)
        refreshGlassesPresence()

        // Battery guard: low phone battery → wake word off, tap to talk
        UIDevice.current.isBatteryMonitoringEnabled = true
        Publishers.Merge(NotificationCenter.default.publisher(for: UIDevice.batteryLevelDidChangeNotification),
                         NotificationCenter.default.publisher(for: UIDevice.batteryStateDidChangeNotification))
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.checkBattery() }
            .store(in: &cancellables)

        // A tapped "open the app" notification (gallery search asked while the phone was in the pocket)
        phoneActions.onOpenLink = { [weak self] link in self?.handleIncomingURL(link) }

        // Touchpad and capture button of the glasses (like Meta AI)
        rayBanManager.onGesture = { [weak self] gesture in self?.handleGlassesGesture(gesture) }

        cameraManager.$connectionStatus
            .sink { [weak self] status in
                guard let self, self.activeFrameSource == .iPhone else { return }
                self.frameSourceStatus = status
            }
            .store(in: &cancellables)

        speechManager.$transcribedText
            .sink { [weak self] text in
                guard let self else { return }
                self.currentTranscription = text
                // Wake the camera while the question is still being spoken ("What does it say on the …") – saves waiting time
                if self.speechManager.listenMode == .command, VisionIntent.needsImage(text) {
                    self.activeSource.prepareCapture()
                    self.startSpeculativePhoto()
                }
            }
            .store(in: &cancellables)

        cameraManager.$lastDetectedCode
            .compactMap { $0 }
            .sink { [weak self] code in self?.handleDetectedCode(code) }
            .store(in: &cancellables)

        // Dictation, a call, Siri or another app wants the microphone → give it up completely
        NotificationCenter.default.publisher(for: .audioInterruptionBegan)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                self?.speechManager.stopSpeaking()
                self?.yieldMicrophone()
            }
            .store(in: &cancellables)

        // Interruption over → take the microphone back (right away if iOS says so, otherwise once it is free)
        NotificationCenter.default.publisher(for: .audioInterruptionEnded)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] note in
                let shouldResume = note.userInfo?[AudioSessionManager.shouldResumeKey] as? Bool ?? false
                self?.microphoneInterruptionEnded(shouldResume: shouldResume)
            }
            .store(in: &cancellables)

        // The audio system restarted: rebuild the recording and listen again
        NotificationCenter.default.publisher(for: .audioMediaServicesReset)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                guard let self else { return }
                self.speechManager.rebuildAfterMediaReset()
                if self.state == .listening || self.state == .speaking || self.state == .standby { self.state = self.restingState }
                DispatchQueue.main.asyncAfter(deadline: .now() + self.micResumeAfterInterruption) { [weak self] in self?.goIdle() }
            }
            .store(in: &cancellables)
    }

    private func bridgeStateChanged(_ bridgeState: ClaudeBridge.ConnectionState) {
        isConnected = bridgeState == .connected
        switch bridgeState {
        case .connected:
            errorMessage = nil
        case .failed(let message):
            if route == .direct {
                notice = "PC unreachable – asking directly"
            } else {
                errorMessage = message
            }
            fallthrough
        case .disconnected, .connecting:
            if processingRoute == .pc { finishProcessing() }
            pendingPermission = nil
            if route == .direct {
                activateDirect()
            } else if state != .disconnected {
                speechManager.releaseMicrophone()
                state = .disconnected
            }
        }
    }

    private func setupBridgeCallbacks() {
        restoreConversation()
        bridge.onBooks = { [weak self] list, available, reason in
            guard let self else { return }
            self.audiobookStore.apply(list: list, available: available, reason: reason)
            if let id = self.audiobookPlayer.book?.id, let fresh = self.audiobookStore.book(id) { self.audiobookPlayer.refresh(fresh) }
        }
        bridge.onBookUpdate = { [weak self] book, ready in
            guard let self else { return }
            self.audiobookStore.update(book)
            self.audiobookPlayer.refresh(book)
            if ready { self.announceBookReady(book) }
        }
        bridge.onBooksCheckResult = { [weak self] added, skipped, error in
            let message = Self.booksCheckMessage(added: added.count, skipped: skipped, error: error)
            self?.audiobookStore.checkMessage = message
            self?.notice = message
        }
        audiobookPlayer.onPlayingChanged = { [weak self] playing in self?.bookPlayingChanged(playing) }
        speechManager.onWillSpeak = { [weak self] in self?.audiobookPlayer.pauseForAnswer() }
        bridge.onConversations = { [weak self] list in self?.conversationStore.merge(metas: list) }
        bridge.onConversationThread = { [weak self] id, turns in self?.conversationArrived(id: id, turns: turns) }
        bridge.onConversationUpdate = { [weak self] meta in self?.conversationStore.update(meta: meta) }
        bridge.onConnected = { [weak self] in
            guard let self else { return }
            // Only with something to listen through: otherwise activating the session would pause the user's music
            // …and never under a playing book (it would drop to the call link mid-listen)
            if self.listenerPresent && !self.audiobookPlayer.isPlaying { try? AudioSessionManager.shared.configureForVoiceChat() }
            self.syncMemory() // Claude on the PC gets the memory list with the first message
            Task { try? await self.bridge.requestCodeProjects() } // catch up on code projects changed while away
            Task {
                try? await self.bridge.requestBooks()
                await self.audiobookStore.uploadPending(bridge: self.bridge)
            }
            Task {
                await self.sendPendingDeletes()
                try? await self.bridge.requestConversations()
                await self.uploadPendingTurns()
            }
            if !self.activeSource.isRunning { self.startActiveFrameSource() }
            self.goIdle()
        }
        bridge.onMemory = { [weak self] op, items in self?.applyMemoryFromPC(op: op, items: items) }
        bridge.onNotes = { [weak self] notes in
            self?.notes = notes
            self?.notesLoading = false
        }
        bridge.onPhotoSaved = { [weak self] ok, message in self?.photoSaved(ok: ok, message: message) }
        bridge.onCodeSync = { [weak self] manifest in
            guard let self else { return }
            Task { await self.code.apply(manifest, download: { [bridge = self.bridge] project, path in try await bridge.downloadCodeFile(project: project, path: path) }) }
        }
        bridge.onCodeProjects = { [weak self] manifests in
            guard let self else { return }
            Task { await self.code.applyAll(manifests, download: { [bridge = self.bridge] project, path in try await bridge.downloadCodeFile(project: project, path: path) }) }
            // Catch up on every conversation, including messages that came while the phone was away
            Task { [bridge = self.bridge] in
                for manifest in manifests { try? await bridge.requestCodeThread(project: manifest.project) }
            }
        }
        bridge.onCodePost = { [weak self] project, entry, audio in self?.handleCodePost(project: project, entry: entry, audio: audio) }
        bridge.onCodeThread = { [weak self] project, entries in self?.conversations.replace(project: project, entries: entries) }
        bridge.onCodeArchive = { [weak self] project, archive, entries in
            self?.conversations.storeArchive(project: project, name: archive, entries: entries)
        }
        bridge.onFillers = { [weak self] clips in self?.fillerClips = clips }
        bridge.onReply = { [weak self] reply in self?.handleReply(reply) }
        bridge.onAudioPart = { [weak self] id, text, audio in
            guard let self, id == self.splitReplyId else { return }
            self.splitReplyId = nil
            self.speechManager.appendAudio(audio, text: text, head: self.activeHead)
        }
        bridge.onEdit = { [weak self] id, text, head in
            guard let self, let index = self.transcript.firstIndex(where: { $0.id == id }) else { return }
            self.transcript[index].text = text
            if let head { self.transcript[index].head = head }
        }
        bridge.onAck = { [weak self] id in
            guard let self, let index = self.transcript.firstIndex(where: { $0.id == id }) else { return }
            self.transcript[index].delivered = true
            self.armWatchdog(replyTimeout: true)
        }
        bridge.onCaptureRequest = { [weak self] id, reason in
            Task { await self?.handleCaptureRequest(id: id, reason: reason) }
        }
        bridge.onPermissionRequest = { [weak self] request in self?.handlePermissionRequest(request) }
        bridge.onPermissionResolved = { [weak self] id in
            if self?.pendingPermission?.id == id { self?.pendingPermission = nil }
        }
        bridge.onPhoneAction = { [weak self] action in
            Task { await self?.handlePhoneAction(action) }
        }
        bridge.onServerError = { [weak self] message in
            self?.errorMessage = message
            self?.finishProcessing()
            self?.endExchange()
        }
    }

    private func setupSpeechCallbacks() {
        // Meta warns against switching the audio session while a glasses camera or gesture session is open
        speechManager.canSwitchAudioLink = { [weak self] in
            guard let self else { return false }
            return !self.rayBanManager.isRunning && !self.config.glassesGestures
        }
        speechManager.onSpeechPause = { [weak self] text in
            if self?.config.soundCues == true { Earcons.shared.playClick() }
            Task { await self?.handleUserSpeech(text) }
        }
        speechManager.onVoiceNote = { [weak self] note in
            self?.transcript.append(TranscriptMessage(role: .system, text: "🔈 [build \(Self.buildNumber)] \(note)"))
        }
        speechManager.onWakeWord = { [weak self] head in
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            self?.discardSpeculativePhoto()
            self?.codeListenProject = nil // "Hey Balaur" is a new question, not the Code conversation's mic
            // "Hey Atlas" forces Atlas; "Hey Balaur" lets Claude pick again
            self?.forcedHead = head
            self?.activeHead = head
            self?.state = .listening
        }
        speechManager.onSpeechFinished = { [weak self] in
            guard let self, self.state == .speaking else { return }
            // Council mode: the next head's turn
            if !self.councilQueue.isEmpty {
                self.handleReply(self.councilQueue.removeFirst(), queued: true)
                return
            }
            self.speechManager.quiet = false
            if self.continueConversation() { return }
            // canTalk instead of isConnected – otherwise there was never a follow-up without a PC (direct)
            // A call, text or route waiting for yes or no: always listen for the answer
            if (self.config.autoListen || self.phoneActions.confirmation != nil) && self.canTalk {
                // Wait briefly for a follow-up – with the wake word, return to standby afterwards
                self.startListening(noSpeechTimeout: self.config.wakeWordEnabled ? self.followUpTimeout : nil)
            } else {
                self.endExchange()
                self.goIdle()
            }
        }
        // Listening ended without a command (silence, error) → back to standby
        speechManager.onListeningStopped = { [weak self] heard in
            if heard == nil { self?.codeListenProject = nil } // the Code conversation's mic heard nothing
            guard let self, self.state == .listening else { return }
            self.endExchange()
            self.goIdle()
        }
        // Standby found the microphone taken (another app is recording) → back off instead of fighting for it
        speechManager.onMicrophoneBusy = { [weak self] in self?.yieldMicrophone() }
        // "Stop" said during an answer, or a single tap on the glasses → quiet, back to waiting for the wake word
        speechManager.onSpeechInterrupted = { [weak self] in self?.answerStoppedByUser() }
        RemoteStopControl.shared.onStop = { [weak self] in
            guard let self, self.speechManager.isSpeaking else { return }
            self.speechManager.stopSpeaking()
            self.answerStoppedByUser()
        }
    }

    /// The user cut the answer short (voice or glasses tap) – no follow-up listening, just rest
    private func answerStoppedByUser() {
        councilQueue.removeAll()
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        endExchange()
        goIdle()
    }

    private func setupPhoneActions() {
        phoneActions.latestPhoto = { [weak self] in
            guard let self else { return nil }
            if let recent = self.lastPhoto, Date().timeIntervalSince(recent.date) < self.lastPhotoValidity {
                return recent.data
            }
            return await self.takePhoto()
        }
        phoneActions.onTimerFired = { [weak self] timer in
            UINotificationFeedbackGenerator().notificationOccurred(.warning)
            let text = timer.isAlarm ? "Alarm: \(timer.label)." : "Your timer \(timer.label) has finished."
            self?.transcript.append(TranscriptMessage(role: .system, text: "⏱ \(text)"))
            self?.speak(text, audioPath: nil)
        }
    }

    /// PC connected → PC; otherwise (if allowed and API key present) direct; otherwise nothing
    var route: Route {
        if config.connectionMode == .direct { return config.hasDirectKey ? .direct : .none }
        if isConnected { return .pc }
        return config.directFallback && config.hasDirectKey ? .direct : .none
    }

    /// Can a question be asked right now (PC or direct)?
    var canTalk: Bool { route != .none }

    /// Resting state without active recording: with wake word "Say Hey Balaur", otherwise "Ready"
    private var restingState: SessionState {
        guard canTalk else { return .disconnected }
        return wakeWordActive ? .standby : .idle
    }

    /// Should the app listen for "Hey Balaur" right now? Not while paused, while another app has the
    /// microphone, or in the background when "Release mic when app is in background" is on.
    var wakeWordActive: Bool {
        config.wakeWordEnabled && listenerPresent && !lowBatteryMode && !wakeWordPause.isPaused && !micYielded
            && !(isInBackground && !config.listenWhenLocked) && !audiobookPlayer.isPlaying
    }

    /// Glasses connected over Bluetooth and not folded up (in the case the hinges report closed).
    private func refreshGlassesPresence() {
        let present = AudioSessionManager.shared.isGlassesAvailable && rayBanManager.hingesOpen != false
        let listener: Bool
        switch config.wakeWordDevices {
        case .glassesOnly: listener = present
        case .anyHeadset: listener = present || AudioSessionManager.shared.isHeadsetAvailable
        case .always: listener = true
        }
        guard present != glassesPresent || listener != listenerPresent else { return }
        glassesPresent = present
        listenerPresent = listener
        print("[Audio] Glasses \(present ? "on" : "away"), wake word \(listener ? "can listen" : "off – audio left alone")")
        if state == .idle || state == .standby { goIdle() }
    }

    private func updateWakeWordGate() {
        speechManager.wakeWordEnabled = wakeWordActive
    }

    /// Back to the resting state – with the wake word, the app listens for "Hey Balaur" again.
    func goIdle() {
        if !isProcessing, !speechManager.isSpeaking, continueConversation() { return }
        updateWakeWordGate()
        guard !speechManager.isSpeaking else { return }
        if canTalk && wakeWordActive {
            speechManager.enterStandby()
        } else {
            // Without the wake word nobody needs the microphone. Paused, lent to another app or released for
            // the background: also let go of the audio session so dictation and other apps can record.
            // A playing book holds the session itself – deactivating it would stop the book
            let freeForOthers = !audiobookPlayer.isPlaying && (!listenerPresent || lowBatteryMode
                || (config.wakeWordEnabled && (wakeWordPause.isPaused || micYielded || isInBackground)))
            speechManager.releaseMicrophone(deactivateSession: freeForOthers)
        }
        state = isProcessing ? .thinking : restingState
    }

    // MARK: - Audiobooks

    /// A book started or stopped playing. Playing: the wake word lets go of the mic before the book takes the music
    /// link. Paused or stopped: "Hey Balaur" comes back right away.
    private func bookPlayingChanged(_ playing: Bool) {
        objectWillChange.send() // the Live screen shows "Book playing"
        if playing {
            conversationMode = false
            if speechManager.listenMode == .command {
                speechManager.stopListening()
                endExchange()
            }
            if speechManager.isSpeaking { speechManager.stopSpeaking() }
            updateWakeWordGate()
            speechManager.releaseMicrophone(deactivateSession: false)
            if state == .standby || state == .listening || state == .speaking { state = isProcessing ? .thinking : restingState }
        } else if state == .idle || state == .standby || state == .disconnected {
            goIdle()
        }
    }

    /// Plays a book (or resumes the last one); used by the Books tab and "play my book"
    func playBook(_ book: Audiobook, chapter: Int? = nil) {
        audiobookPlayer.play(book, store: audiobookStore, bridge: bridge, chapter: chapter)
    }

    /// "<title> is ready. Lyra will read it to you." – a chime and the iPhone voice; only a notice while another book plays
    private func announceBookReady(_ book: Audiobook) {
        let line = book.narrator.map { "\(book.title) is ready. \($0) will read it to you." } ?? "\(book.title) is ready to listen."
        transcript.append(TranscriptMessage(role: .system, text: "📚 \(line)"))
        // Never over a playing book or in the middle of a question
        guard !audiobookPlayer.isPlaying, state == .idle || state == .standby else {
            notice = line
            return
        }
        AudioServicesPlaySystemSound(chimeSoundId)
        speak(line, audioPath: nil)
    }

    /// "Play my book" → the last one; "resume Dune" → that book, or false so Claude takes "resume …" if no book matches
    private func playBookByVoice(title: String?, said: String) -> Bool {
        let store = audiobookStore
        let book = title.map { store.book(matching: $0) } ?? (store.lastPlayed.flatMap { store.book($0) } ?? store.books.first)
        guard let book else {
            if title != nil { return false }
            answerLocally(said, store.available ? "You have no audiobooks yet." : (store.unavailableReason ?? "Audiobooks need the Linux server."))
            return true
        }
        // No spoken answer: it would pause the book it starts
        transcript.append(TranscriptMessage(role: .user, text: said))
        transcript.append(TranscriptMessage(role: .system, text: "📚 Playing \(book.title)"))
        playBook(book)
        return true
    }

    nonisolated static func booksCheckMessage(added: Int, skipped: Int, error: String?) -> String {
        if let error { return error }
        switch added {
        case 0: return skipped > 0 ? "No new books in the folder" : "The books folder is empty"
        case 1: return "1 new book – it shows up when chapter 1 can play"
        default: return "\(added) new books – they show up when chapter 1 can play"
        }
    }

    // MARK: - Sharing the microphone

    /// Pause the wake word: the microphone is released right away (dictation, Voice Memos … work again)
    func pauseWakeWord(_ duration: WakeWordPauseDuration) {
        wakeWordPause.pause(duration)
    }

    func resumeWakeWord() {
        wakeWordPause.resume()
    }

    private func wakeWordPauseChanged() {
        updateWakeWordGate()
        // A running question/answer finishes first; goIdle() afterwards applies the pause
        if state == .idle || state == .standby || state == .disconnected { goIdle() }
    }

    /// Give the microphone up completely and try again later with growing pauses.
    private func yieldMicrophone() {
        micYielded = true
        endExchange() // a call or dictation ends the exchange – no forced head afterwards
        updateWakeWordGate()
        speechManager.releaseMicrophone(deactivateSession: true)
        if state == .standby || state == .listening || state == .speaking {
            state = isProcessing ? .thinking : restingState
        }
        // Without the wake word nobody needs the microphone back – nothing to wait for
        guard config.wakeWordEnabled else {
            micYielded = false
            updateWakeWordGate()
            return
        }
        scheduleMicResume(after: nextMicResumeDelay())
    }

    private func microphoneInterruptionEnded(shouldResume: Bool) {
        guard micYielded else {
            if state == .idle || state == .standby { goIdle() }
            return
        }
        micResumeAttempt = 0
        if shouldResume {
            scheduleMicResume(after: micResumeAfterInterruption, force: true)
        } else {
            // iOS did not say "resume" (e.g. music took over) – only come back once nothing else is playing
            scheduleMicResume(after: nextMicResumeDelay())
        }
    }

    private func nextMicResumeDelay() -> TimeInterval {
        let delay = micResumeDelays[min(micResumeAttempt, micResumeDelays.count - 1)]
        micResumeAttempt += 1
        return delay
    }

    private func scheduleMicResume(after delay: TimeInterval, force: Bool = false) {
        micResumeTask?.cancel()
        micResumeTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            guard !Task.isCancelled else { return }
            self?.tryReclaimMicrophone(force: force)
        }
    }

    /// Take the microphone back – unless something else is still playing or recording.
    /// If the microphone is still taken, standby reports it again (`onMicrophoneBusy`) and the backoff continues.
    private func tryReclaimMicrophone(force: Bool) {
        guard micYielded else { return }
        if !force && AudioSessionManager.shared.isOtherAudioActive {
            scheduleMicResume(after: nextMicResumeDelay())
            return
        }
        micResumeTask?.cancel()
        micYielded = false
        goIdle()
        if speechManager.listenMode == .standby {
            micResumeAttempt = 0
            print("[Audio] Microphone taken back – listening for the wake word again")
        }
    }

    // MARK: - Foreground / Background

    /// Locked or in your pocket: with pocket mode the app keeps listening through the glasses
    /// (background audio), otherwise it releases the microphone. Back in the foreground it resumes.
    func scenePhaseChanged(_ phase: ScenePhase) {
        switch phase {
        case .background:
            isInBackground = true
            conversationMode = false // leaving the app ends a phone-only conversation
            if !config.listenWhenLocked { endExchange() }
            wakeWordPause.appDidEnterBackground()
            updateWakeWordGate()
            if !config.listenWhenLocked {
                speechManager.releaseMicrophone(deactivateSession: true)
                // End the glasses session cleanly before the app is suspended – otherwise the glasses can get stuck
                rayBanManager.releaseCamera()
                if state == .standby || state == .listening { state = .idle }
            }
        case .active:
            isInBackground = false
            // "Pause until reopened" ends here; a timed pause that ran out while suspended too
            wakeWordPause.appDidBecomeActive()
            Task { await phoneActions.refreshTimers() }
            // Said yes while the iPhone was locked – do it now that it is open
            phoneActions.runWaitingAction()
            // If the glasses were released before suspending, the gestures come back now
            if activeFrameSource == .rayBan, canTalk { rayBanManager.restoreGestureSession() }
            if micYielded {
                // In the foreground the app may take the microphone back right away
                micResumeAttempt = 0
                tryReclaimMicrophone(force: true)
            } else if !speechManager.isSpeaking, !speechManager.isListening, state != .disconnected {
                goIdle()
            }
        default:
            break
        }
    }

    // MARK: - Connection

    func connect() async {
        errorMessage = nil
        if config.connectionMode.usesPC {
            if config.baseURL != nil, !config.channelToken.isEmpty {
                await bridge.connect()
            } else if !config.hasDirectKey {
                errorMessage = "Not paired yet – scan the QR code in the PC dashboard or set up \"No PC\" in Settings"
            }
        }
        if route == .direct { activateDirect() }
        if route == .none && config.connectionMode == .direct {
            errorMessage = DirectError.missingKey.localizedDescription
        }
    }

    /// Get going without a PC: start the camera and listen for the wake word
    private func activateDirect() {
        if !activeSource.isRunning { startActiveFrameSource() }
        if state == .disconnected || state == .idle || state == .standby { goIdle() }
    }

    func disconnect() {
        endExchange()
        speechManager.releaseMicrophone()
        speechManager.stopSpeaking()
        cameraManager.stop()
        rayBanManager.stop()
        bridge.disconnect()
        frameSourceStatus = .disconnected
        state = .disconnected
    }

    /// Links into the app: pairing (`raybanclaude://pair?…`) or callback from the Meta AI app.
    func handleIncomingURL(_ url: URL) {
        // "Open in Balaur" on a PDF, EPUB or MOBI book: into the upload queue, then up to the server
        if url.isFileURL {
            do {
                try audiobookStore.queueUpload(from: url)
                booksRequest = true
                Task { await audiobookStore.uploadPending(bridge: bridge) }
            } catch {
                errorMessage = error.localizedDescription
            }
            return
        }
        if let pairing = PairingRequest(url: url) {
            pendingPairing = pairing
            return
        }
        // A yes that waited for the unlock (notification tapped) and the answers from Shortcuts
        if url.scheme == "raybanclaude" {
            switch url.host {
            case "confirmed":
                phoneActions.runWaitingAction()
                return
            case "shortcut-done":
                phoneActions.shortcutFinished()
                return
            case "shortcut-failed":
                if let name = phoneActions.shortcutFailed() {
                    ErrorLog.shared.add("The shortcut “\(name)” did not run – set it up in Settings → Calls and texts. Used the normal way instead.",
                                        source: "Shortcuts")
                }
                return
            default:
                break
            }
        }
        // raybanclaude://gallery?q=oak%20boards – from the "open the app" notification
        if url.scheme == "raybanclaude", url.host == "gallery" {
            let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "q" }?.value ?? ""
            galleryRequest = GalleryRequest(query: query)
            return
        }
        guard URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?
            .contains(where: { $0.name == "metaWearablesAction" }) == true else {
            if url.host == PairingRequest.urlHost {
                errorMessage = "Invalid pairing code – generate a new one in the dashboard"
            }
            return
        }
        Task {
            do {
                _ = try await Wearables.shared.handleUrl(url)
            } catch {
                errorMessage = "Meta AI callback failed: \(error.localizedDescription)"
            }
        }
    }

    func confirmPairing() {
        guard let pairing = pendingPairing else { return }
        pendingPairing = nil
        var updated = config
        updated.gatewayHost = pairing.host
        updated.remoteHost = pairing.remote ?? ""
        updated.gatewayPort = pairing.port
        updated.channelToken = pairing.token
        updated.connectionMode = .channel
        config = updated
        notice = pairing.remote == nil
            ? "Paired with \(pairing.host)"
            : "Paired – via Wi-Fi at home, via Tailscale when away"
        Task { await connect() }
    }

    func connectGlasses() async {
        await rayBanManager.register()
    }

    // MARK: - Frame source

    private func switchFrameSource() {
        cameraManager.stop()
        rayBanManager.stop()
        frameSourceStatus = .disconnected
        if canTalk { startActiveFrameSource() }
    }

    private func startActiveFrameSource() {
        do {
            switch activeFrameSource {
            case .iPhone: try cameraManager.start()
            case .rayBan: try rayBanManager.start()
            }
        } catch {
            frameSourceStatus = .error(error.localizedDescription)
            errorMessage = error.localizedDescription
        }
    }

    private var activeSource: any FrameSource {
        switch activeFrameSource {
        case .iPhone: return cameraManager
        case .rayBan: return rayBanManager
        }
    }

    // MARK: - QR codes / barcodes

    private func handleDetectedCode(_ code: DetectedCode) {
        if modeManager.activeMode.id == VisionMode.qrScanner.id {
            Task { await sendText("I scanned a \(code.typeLabel) code: \(code.value). What is this?") }
            return
        }
        codeToast = code
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
            if self?.codeToast?.timestamp == code.timestamp { self?.codeToast = nil }
        }
    }

    func sendCodeToChat(_ code: DetectedCode) {
        codeToast = nil
        Task { await sendText("I scanned a \(code.typeLabel) code: \(code.value). What is this?") }
    }

    func copyCodeToClipboard(_ code: DetectedCode) {
        UIPasteboard.general.string = code.value
        codeToast = nil
        notice = "Copied"
    }

    // MARK: - Speech

    /// Microphone button: listen immediately in standby or idle, cancel while listening
    func toggleListening() {
        if conversationMode {
            endConversation()
            return
        }
        if speechManager.listenMode == .command {
            speechManager.stopListening()
            endExchange()
            goIdle()
        } else {
            endExchange() // the mic button lets Claude pick the head
            if !listenerPresent {
                // Only the phone: an open conversation instead of a single question
                conversationMode = true
                conversationLastHeard = Date()
                conversationQuickStops = 0
                conversationListenStarted = Date()
            }
            startListening()
        }
    }

    /// The stop button (or leaving the app): the conversation's mic closes
    func endConversation() {
        guard conversationMode else { return }
        conversationMode = false
        if speechManager.listenMode == .command { speechManager.stopListening() }
        endExchange()
        goIdle()
    }

    /// In a phone-only conversation: listen again and return true – false when there is no conversation (any more)
    private func continueConversation() -> Bool {
        guard conversationMode, canTalk else { return false }
        guard !isInBackground, Date().timeIntervalSince(conversationLastHeard) <= conversationSilenceLimit else {
            conversationMode = false
            return false
        }
        // A microphone that stops right away again and again would loop – give up after a few tries
        let quick = Date().timeIntervalSince(conversationListenStarted) < conversationQuickStop
        conversationQuickStops = quick ? conversationQuickStops + 1 : 0
        guard conversationQuickStops < conversationMaxQuickStops else {
            conversationMode = false
            notice = "Conversation ended – the microphone kept stopping"
            return false
        }
        conversationListenStarted = Date()
        startListening()
        return conversationMode
    }

    func startListening(noSpeechTimeout: TimeInterval? = nil) {
        // Talking to Balaur pauses the book (the mic and the music link can't be used at once)
        if audiobookPlayer.isPlaying { audiobookPlayer.pause() }
        do {
            try speechManager.startListening(mode: .command, noSpeechTimeout: noSpeechTimeout)
            state = .listening
            errorMessage = nil
        } catch {
            conversationMode = false // no endless retry when the mic cannot start
            errorMessage = error.localizedDescription
            goIdle()
        }
    }

    func interruptSpeaking() {
        councilQueue.removeAll()
        speechManager.stopSpeaking()
        state = restingState
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
            self?.startListening()
        }
    }

    // MARK: - Glasses gestures

    /// Like Meta AI: double tap → listen immediately (no wake word, even in the middle of an answer),
    /// capture button → photo and "What do you see?", back → cancel.
    private func handleGlassesGesture(_ gesture: GlassesGesture) {
        guard activeFrameSource == .rayBan else { return }
        guard canTalk else {
            notice = "Not connected – pair with the PC or set up \"No PC\""
            return
        }
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        // A glasses gesture takes the call link (photo, listening) – the book pauses first
        if audiobookPlayer.isPlaying { audiobookPlayer.pause() }
        endExchange() // like "Hey Balaur": Claude picks the head
        switch gesture {
        case .listen:
            perform(config.doubleTapAction)
        case .photo:
            perform(config.captureButtonAction)
        case .cancel:
            speechManager.stopSpeaking()
            speechManager.stopListening()
            goIdle()
        }
    }

    /// Run what the user chose for a gesture (Settings → Ray-Ban Meta)
    private func perform(_ action: GestureAction) {
        switch action {
        case .listen:
            startListening(noSpeechTimeout: gestureListenTimeout)
        case .photoOnly:
            Task { await snapToGallery() }
        case .describe, .translate, .readText:
            guard let question = action.question(translatingInto: config.translationLanguage) else { return }
            speechManager.stopSpeaking()
            rayBanManager.prepareCapture() // Wake the camera before the question goes out
            Task { await sendText(question) }
        }
    }

    /// Images Claude made on the server (a schematic, a diagram, a picture) land in the gallery too
    private func addMadeImages(_ reply: ClaudeBridge.Reply) async {
        for (offset, file) in reply.attachments.filter(\.isImage).enumerated() {
            guard let request = bridge.fileRequest(file.path),
                  let (data, response) = try? await URLSession.shared.data(for: request),
                  (response as? HTTPURLResponse)?.statusCode == 200,
                  let jpeg = UIImage(data: data)?.jpegData(compressionQuality: Self.madeImageQuality) else {
                ErrorLog.shared.add("Could not add \(file.name) to the gallery", source: "Gallery")
                continue
            }
            // One second apart: gallery file names are per second
            guard let photo = gallery.save(jpeg, at: Date().addingTimeInterval(TimeInterval(offset))) else { continue }
            gallery.setCaption("Made by Balaur: \(reply.caption ?? file.name)", for: photo)
        }
    }

    private static let madeImageQuality: CGFloat = 0.9

    /// Camera button on the Live screen: a photo straight into the gallery
    func snapPhoto() async {
        await snapToGallery()
    }

    /// Photo into the gallery only – nothing goes to Claude, nothing is said
    private func snapToGallery() async {
        rayBanManager.prepareCapture()
        if await takePhoto(forClaude: false) != nil {
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            notice = "Photo saved to the gallery"
        } else {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            notice = "The glasses could not take a photo"
        }
    }

    // MARK: - Sending

    func sendText(_ text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        // Typed text, quick actions and gestures are a fresh exchange: Claude picks the head
        endExchange()
        await handleUserSpeech(trimmed)
    }

    /// Code tab: "[Code] New project: …" / "[Code: <name>] …" goes straight to Claude (no local commands, no yes/no answers)
    /// A message from a project's conversation ("[Code: <name>] …"); replyTo = the "Needs you" question it answers
    func sendCodeMessage(_ text: String, replyTo: String? = nil) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        endExchange()
        await ask(trimmed, shownAs: trimmed, codeReplyTo: replyTo)
    }

    /// A message in a Code conversation: kept on the phone, read aloud when its kind is switched on in Settings → Code
    private func handleCodePost(project: String, entry: CodeEntry, audio: Data?) {
        conversations.append(project: project, entry: entry)
        // Answered in the Code tab (or on another device) – nothing left to answer by voice
        if entry.kind == "answer", entry.replyTo == pendingCodeQuestion?.entry.id { pendingCodeQuestion = nil }
        guard entry.author == "claude" else { return }
        // Claude answers Code requests in the conversation, not with a reply – that question is answered
        // (only a Code one: a post from work in the background must not end an unrelated Live question)
        if isProcessing, awaitingCodeAnswer { finishProcessing() }
        guard config.codeSpeak.contains(entry.kind) else { return }
        let head = Head(wire: entry.head)
        if entry.kind == "needs_you" {
            AudioServicesPlaySystemSound(chimeSoundId) // it needs the user – a chime first
            pendingCodeQuestion = CodeQuestion(project: project, entry: entry)
        }
        speak(entry.text, audioPath: nil, audioData: audio, head: head)
    }

    /// The answer in what the user said: a named option, "the second", yes/no – or, with no options, all of it
    static func codeAnswer(_ spoken: String, options: [String]) -> String? {
        let text = spoken.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        guard !options.isEmpty else { return text }
        let lower = text.lowercased()
        if let named = options.first(where: { lower.contains($0.lowercased()) }) { return named }
        let ordinals = ["first", "second", "third", "fourth"]
        if let index = ordinals.firstIndex(where: { lower.contains($0) }), index < options.count { return options[index] }
        return interpretYesNo(text).map { $0 ? "yes" : "no" }
    }

    /// The mic button of a Code conversation: listen now, send what is said to that project
    func listenForCode(project: String) {
        if codeListenProject == project, speechManager.listenMode == .command {
            codeListenProject = nil
            toggleListening() // a second tap cancels
            return
        }
        codeListenProject = project
        codeListenStarted = Date()
        endExchange()
        startListening()
    }

    /// True when what the user said was meant for a Code conversation's mic
    private func answerCodeListen(_ spoken: String) async -> Bool {
        guard let project = codeListenProject else { return false }
        codeListenProject = nil
        guard Date().timeIntervalSince(codeListenStarted) <= codeListenLifetime else { return false }
        await sendCodeMessage("[Code: \(project)] \(spoken)")
        return true
    }

    /// True when what the user said went to a waiting "Needs you" question
    private func answerCodeQuestion(_ spoken: String) async -> Bool {
        guard var question = pendingCodeQuestion else { return false }
        guard Date().timeIntervalSince(question.asked) <= confirmationLifetime else {
            pendingCodeQuestion = nil // too old – this is something new
            return false
        }
        if let answer = Self.codeAnswer(spoken, options: question.entry.options ?? []) {
            pendingCodeQuestion = nil
            await sendCodeMessage("[Code: \(question.project)] \(answer)", replyTo: question.entry.id)
            return true
        }
        guard !question.retried else {
            pendingCodeQuestion = nil
            return false
        }
        question.retried = true
        pendingCodeQuestion = question
        speak("Sorry – which one?", audioPath: nil, head: Head(wire: question.entry.head))
        return true
    }

    func sendCodeRequest(_ text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        endExchange()
        await ask(trimmed, shownAs: trimmed)
    }

    private func handleUserSpeech(_ spoken: String) async {
        if conversationMode {
            conversationLastHeard = Date()
            conversationQuickStops = 0
        }
        // Open approval or follow-up question? Then "yes"/"no" is the answer to it.
        if let request = pendingPermission, let allow = Self.interpretYesNo(spoken) {
            await answerPermission(request, allow: allow)
            goIdle()
            return
        }
        if let pending = phoneActions.confirmation {
            if Date().timeIntervalSince(pending.created) > confirmationLifetime {
                phoneActions.dismissConfirmation() // too old – this is something new
            } else if await answerConfirmation(pending, spoken: spoken) {
                return
            }
        }
        // "Would you like me to open the app?" – yes/no
        if let link = pendingOpenApp, let yes = Self.interpretYesNo(spoken) {
            pendingOpenApp = nil
            await answerOpenApp(link, yes: yes)
            return
        }
        pendingOpenApp = nil
        // A "Needs you" question from a Code project was read aloud – this is its answer
        if await answerCodeListen(spoken) { return }
        if await answerCodeQuestion(spoken) { return }
        var request = spoken
        // "Hey Atlas, …" after a tap on the mic: no wake word was listened for, so pick the head here
        // Not while translating or adding to a note – there the words are the content
        let picksHead = translatorLanguage == nil && noteToAppend == nil
        if picksHead, let lead = WakeWord.leading(in: request) {
            forcedHead = lead.head
            if let head = lead.head { activeHead = head }
            request = lead.command
        }
        // "Atlas, do this" – also after "Hey Balaur" – picks Atlas like "Hey Atlas" would
        if picksHead, let named = WakeWord.leadingHead(in: request) {
            forcedHead = named.head
            activeHead = named.head
            request = named.command
        }
        // Time, timers, gallery, watch, translator … – answered on the iPhone, also without the PC
        if !isProcessing, let intent = LocalIntent.parse(request, ownLanguage: config.speechLanguage), await runLocal(intent, said: request) {
            return
        }
        var text = request
        if let note = noteToAppend {
            noteToAppend = nil
            text = "Add this to my note “\(note)”: \(request)"
        } else if let language = translatorLanguage {
            text = "[Translate: \(ownLanguageName) ⇄ \(language)] \(request)"
        } else if wasWhispered {
            text = "[Whispered] \(request)"
        }
        await ask(text, shownAs: request)
    }

    /// The last thing the user said was whispered (Settings → voice, "Answer softly when I whisper")
    private var wasWhispered: Bool {
        let peak = speechManager.lastUtterancePeak
        // No level at all (no audio buffers) is not a whisper. Only a headset or the glasses count: the iPhone's own
        // mic hears a normal voice faintly from arm's length, so every question there sounded whispered
        return config.whisperReplies && AudioSessionManager.shared.isBluetoothInputActive
            && peak > RecognitionSink.silence && peak < SpeechManager.whisperLevel
    }

    /// Send a question to Claude (PC, direct or gateway)
    /// - Parameters:
    ///   - shown: what the transcript shows (the user's own words, without app prefixes)
    ///   - forcePhoto: attach a photo even if the words don't sound visual
    ///   - reference: Pin & Compare – the pinned "before" photo (PC only)
    private func ask(_ text: String, shownAs shown: String, forcePhoto: Bool = false, reference: Data? = nil,
                     codeReplyTo: String? = nil) async {
        guard !isProcessing else {
            notice = "Claude is still answering – wait a moment"
            endExchange()
            goIdle()
            return
        }
        // This used to be "guard isConnected" – that completely blocked the no-PC (direct) route
        let currentRoute = route
        guard currentRoute != .none else {
            errorMessage = "Not connected – pair with the PC or set up \"No PC\". Offline I can still tell the time, set timers and take photos."
            return
        }

        let id = "ios-\(UUID().uuidString.prefix(8))"
        awaitingCodeAnswer = text.hasPrefix("[Code")
        let viaChannel = currentRoute == .pc && config.connectionMode == .channel
        // Saved conversations: everything but Code messages, meeting transcripts and the translator
        let excluded = text.hasPrefix("[Code") || text.hasPrefix("[Meeting recording") || translatorLanguage != nil
        let conversation = !excluded && (viaChannel || currentRoute == .direct) ? conversationForMessage() : nil
        let turnId = conversation.map { _ in ConversationStore.newTurnId() }
        transcript.append(TranscriptMessage(id: id, role: .user, text: shown, delivered: !viaChannel))
        if let conversation, let turnId {
            conversationStore.append(id: conversation, turn: ConversationTurn(id: turnId, at: ConversationStore.stamp(), author: "you", text: shown),
                                     upload: currentRoute == .direct)
        }
        currentTranscription = ""
        isProcessing = true
        processingRoute = currentRoute
        errorMessage = nil
        goIdle() // while Claude is thinking, the app keeps responding to "Hey Balaur"
        // Like Meta AI: photo only if the question needs one – otherwise the camera stays off (never while translating)
        // Code conversation messages never take a photo ("[Code: Game] make the sky look nicer" is not a visual question)
        let wantsPhoto = translatorLanguage == nil && !text.hasPrefix("[Code") && (forcePhoto || VisionIntent.needsImage(shown))
        if !wantsPhoto { discardSpeculativePhoto() }
        startThinkingPulse()
        // The photo takes a moment to go out – "One sec." in the head's own voice fills the gap
        if wantsPhoto, viaChannel, config.soundCues, let clip = fillerClips[effectiveHead ?? .sage]?.randomElement() {
            Earcons.shared.playFiller(clip)
        }
        let image = wantsPhoto ? await photoForQuestion() : nil
        // Small text (serial numbers, fine print): a sharp crop helps Claude read it
        var crop: Data?
        if viaChannel, let image, SmallTextIntent.matches(shown) { crop = await PhotoAnalyzer.analyze(image)?.smallTextCrop }
        if translatorLanguage != nil { switchTranslatorTurn() }

        if currentRoute == .direct {
            await sendDirect(text: text, image: image, conversation: conversation)
        } else if viaChannel {
            do {
                armWatchdog(replyTimeout: false)
                try await bridge.send(.init(id: id, text: text, source: activeFrameSource, mode: modeManager.activeMode,
                                            image: image, head: effectiveHead, referenceImage: reference, cropImage: crop,
                                            codeReplyTo: codeReplyTo, conversation: conversation, turnId: turnId))
            } catch {
                errorMessage = error.localizedDescription
                finishProcessing()
                endExchange()
            }
        } else {
            await sendViaGateway(text: text, image: image)
        }
    }

    /// Photo for a question: iPhone viewfinder → current frame; glasses → briefly turn the camera on, take a photo, turn it off again
    private func photoForQuestion() async -> Data? {
        if let early = speculativePhoto {
            speculativePhoto = nil
            if Date().timeIntervalSince(early.started) < speculativePhotoValidity, let photo = await early.task.value {
                return acceptPhoto(photo, fromGlasses: true, forClaude: true)
            }
        }
        if activeFrameSource == .iPhone, let frame = activeSource.consumeFrame() {
            lastPhoto = (frame, Date())
            return frame
        }
        let photo = await takePhoto()
        if photo == nil {
            notice = activeFrameSource == .rayBan
                ? "Glasses could not take a photo – asking without an image"
                : "No camera image – asking without an image"
        }
        return photo
    }

    /// Take a fresh photo and remember it as "the photo from just now". Glasses first – if they can't right now,
    /// the iPhone camera steps in (if the app is open).
    /// - Parameter forClaude: false = a photo for the gallery only: no iPhone stand-in, no "sent to Claude" line
    private func takePhoto(forClaude: Bool = true) async -> Data? {
        var captured = await activeSource.capturePhoto()
        let fromGlasses = activeFrameSource == .rayBan && captured != nil
        if activeFrameSource == .rayBan, captured == nil, !rayBanManager.lastCaptureReport.isEmpty {
            // Why a glasses photo is missing – Settings → About → Error log
            ErrorLog.shared.add(rayBanManager.lastCaptureReport, source: "Glasses photo")
        }
        if forClaude, captured == nil, activeFrameSource == .rayBan, let fallback = await iPhoneFallbackPhoto() {
            notice = "Glasses not ready – photo with the iPhone camera"
            captured = fallback
        }
        guard let photo = captured else { return nil }
        return acceptPhoto(photo, fromGlasses: fromGlasses, forClaude: forClaude)
    }

    /// A photo is used: glasses photos go to the gallery, and it becomes "the photo from just now"
    private func acceptPhoto(_ photo: Data, fromGlasses: Bool, forClaude: Bool) -> Data {
        if config.soundCues { Earcons.shared.playShutter() }
        if fromGlasses { photoAwaitingCaption = gallery.save(photo) }
        lastPhoto = (photo, Date())
        if forClaude { transcript.append(TranscriptMessage(role: .system, text: "📸 Photo sent to Claude")) }
        return photo
    }

    /// A soft pulse while Claude works, so a slow answer never feels like a dropped connection
    private func startThinkingPulse() {
        thinkingPulse?.cancel()
        guard config.soundCues else { return }
        thinkingPulse = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: self?.thinkingPulseInterval ?? 0)
                guard let self, !Task.isCancelled, self.isProcessing else { return }
                if !self.speechManager.isSpeaking { Earcons.shared.playPulse() }
            }
        }
    }

    /// "Look at this …" while still talking: the glasses take the photo now instead of after the speech pause.
    /// Nothing is kept unless the question uses it.
    private func startSpeculativePhoto() {
        guard activeFrameSource == .rayBan, translatorLanguage == nil, !isProcessing else { return }
        if let early = speculativePhoto, Date().timeIntervalSince(early.started) < speculativePhotoValidity { return }
        let source = activeSource
        speculativePhoto = (Task { await source.capturePhoto() }, Date())
    }

    private func discardSpeculativePhoto() {
        speculativePhoto?.task.cancel()
        speculativePhoto = nil
    }

    /// Fallback photo with the iPhone camera (only when the app is in the foreground – otherwise iOS blocks the camera)
    private func iPhoneFallbackPhoto() async -> Data? {
        guard UIApplication.shared.applicationState == .active else { return nil }
        let wasRunning = cameraManager.isRunning
        if !wasRunning {
            guard (try? cameraManager.start()) != nil else { return nil }
            // Let the camera start up and expose briefly (max. 2 s)
            for _ in 0..<20 where !cameraManager.isRunning {
                try? await Task.sleep(nanoseconds: 100_000_000)
            }
            try? await Task.sleep(nanoseconds: 500_000_000)
        }
        let photo = await cameraManager.capturePhoto()
        if !wasRunning { cameraManager.stop() }
        return photo
    }

    /// No PC: directly to the Claude API; phone actions and photos run locally
    /// - Parameter conversation: the conversation the question was asked in – the answer goes there even if the user switched meanwhile
    private func sendDirect(text: String, image: Data?, conversation: String?) async {
        do {
            let answer = try await directClient.ask(text, image: image, mode: modeManager.activeMode, config: config,
                                                    memory: config.memoryEnabled ? memory.texts : nil,
                                                    head: effectiveHead) { [weak self] name, input in
                await self?.executeDirectTool(name: name, input: input)
                    ?? DirectClaudeClient.ToolOutput(text: "App not available", isError: true)
            }
            if conversation == nil || conversation == activeConversation {
                transcript.append(TranscriptMessage(role: .assistant, text: answer.text, toolCalls: answer.toolsUsed, head: answer.head))
            }
            if let conversation { recordPhoneTurn(answer.text, head: answer.head, in: conversation) }
            finishProcessing()
            speak(answer.text, audioPath: nil, head: answer.head)
        } catch {
            errorMessage = error.localizedDescription
            finishProcessing()
            endExchange()
        }
    }

    private func executeDirectTool(name: String, input: [String: Any]) async -> DirectClaudeClient.ToolOutput {
        switch name {
        case "take_photo":
            guard let photo = await takePhoto() else {
                return DirectClaudeClient.ToolOutput(text: "No camera image available (glasses not ready or iPhone camera off)", isError: true)
            }
            return DirectClaudeClient.ToolOutput(text: "Current photo", imageJPEG: photo)
        case "phone_action":
            guard let kind = (input["action"] as? String).flatMap(PhoneAction.Kind.init(rawValue:)) else {
                return DirectClaudeClient.ToolOutput(text: "Unknown action", isError: true)
            }
            let action = PhoneAction(
                id: UUID().uuidString, kind: kind,
                durationSeconds: input["duration_seconds"] as? Int,
                time: input["time"] as? String,
                date: input["date"] as? String,
                label: input["label"] as? String,
                contact: input["contact"] as? String,
                number: input["number"] as? String,
                text: input["text"] as? String,
                destination: input["destination"] as? String
            )
            let result = await phoneActions.handle(action)
            transcript.append(TranscriptMessage(role: .system, text: (result.ok ? "📱 " : "⚠️ ") + result.message))
            return DirectClaudeClient.ToolOutput(text: result.message, isError: !result.ok)
        case "remember":
            guard config.memoryEnabled, let saved = memory.add(input["fact"] as? String ?? "") else {
                return DirectClaudeClient.ToolOutput(text: "Nothing saved (empty or memory off)", isError: true)
            }
            directClient.acknowledgeMemory(memory.texts)
            transcript.append(TranscriptMessage(role: .system, text: "🧠 Remembered: \(saved)"))
            return DirectClaudeClient.ToolOutput(text: "Remembered – \(memory.items.count) entries in memory.")
        case "forget":
            let removed = memory.forget(matching: input["fact"] as? String ?? "")
            guard !removed.isEmpty else { return DirectClaudeClient.ToolOutput(text: "Nothing is saved about that.") }
            directClient.acknowledgeMemory(memory.texts)
            transcript.append(TranscriptMessage(role: .system, text: "🧠 Forgotten: \(removed.joined(separator: ", "))"))
            return DirectClaudeClient.ToolOutput(text: "Deleted: \(removed.joined(separator: " | "))")
        default:
            return DirectClaudeClient.ToolOutput(text: "Unknown tool \(name)", isError: true)
        }
    }

    private func sendViaGateway(text: String, image: Data?) async {
        let mode = modeManager.activeMode
        // Only send the mode context when it changes (the conversation remembers it)
        var prefix = lastGatewayMode == mode.id ? "" : "[Mode \"\(mode.name)\": \(mode.systemPrompt)]\n\n"
        lastGatewayMode = mode.id
        // Memory once per conversation (the gateway remembers the history); remembering only works in the app there
        if config.memoryEnabled, !gatewayMemorySent, !memory.items.isEmpty {
            prefix = MemoryStore.promptBlock(memory.texts) + "\n" + prefix
        }
        gatewayMemorySent = true
        do {
            let response = try await bridge.chatREST(text: prefix + text, images: image.map { [$0] } ?? [])
            // The gateway has no heads (yet): it always answers as Sage
            transcript.append(TranscriptMessage(role: .assistant, text: response.text, toolCalls: response.tool_calls.map(\.name),
                                                head: .fallback))
            finishProcessing()
            speak(response.text, audioPath: nil, head: .fallback)
        } catch {
            errorMessage = error.localizedDescription
            finishProcessing()
            endExchange()
        }
    }

    /// Council mode: the heads' parts that wait for the one speaking now
    private var councilQueue: [ClaudeBridge.Reply] = []

    /// - Parameter queued: a council part whose turn has come (it is not queued again)
    private func handleReply(_ reply: ClaudeBridge.Reply, queued: Bool = false) {
        // Council mode: Atlas, Bella and Sage speak one after another instead of cutting each other off
        if reply.council, !queued, state == .speaking || !councilQueue.isEmpty {
            councilQueue.append(reply)
            finishProcessing()
            return
        }
        // Watch & alert: "not yet" stays quiet; "it happened" alerts and ends the watch
        if reply.silent {
            if watchTarget != nil { watchStatus = reply.text }
            return
        }
        if reply.watchDone {
            stopWatch()
            UINotificationFeedbackGenerator().notificationOccurred(.warning)
            AudioServicesPlaySystemSound(chimeSoundId)
            transcript.append(TranscriptMessage(id: reply.id, role: .assistant, text: reply.text, head: reply.head))
            splitReplyId = reply.audioMore ? reply.id : nil
            speak(reply.text, audioPath: reply.audioPath, audioData: reply.audioData, head: reply.head, moreAudio: reply.audioMore)
            return
        }
        transcript.append(TranscriptMessage(id: reply.id, role: .assistant, text: reply.text, attachments: reply.attachments,
                                            head: reply.head, actions: reply.actions))
        if let conversation = reply.conversation {
            // Shown at once; the PC already has it (with its own id – the next download replaces this copy)
            conversationStore.append(id: conversation, turn: ConversationTurn(id: "r-\(reply.id)", at: ConversationStore.stamp(), author: "claude",
                                                                         text: reply.text, head: reply.head.rawValue), upload: false)
        }
        finishProcessing()
        if reply.attachments.contains(where: \.isImage) {
            Task { await addMadeImages(reply) }
        }
        if let caption = reply.caption, let photo = photoAwaitingCaption {
            gallery.setCaption(caption, for: photo)
            photoAwaitingCaption = nil
        }
        if reply.guideDone {
            guide = nil
        } else if let next = reply.guide {
            guide = next
        }
        if reply.chime {
            // A background job finished – a chime first, so it does not come out of nowhere
            AudioServicesPlaySystemSound(chimeSoundId)
        }
        if translatorLanguage != nil {
            // The PC's voice speaks English only – the iPhone voice speaks the translation's language
            splitReplyId = nil
            speak(reply.text, audioPath: nil, head: nil)
            return
        }
        if reply.audioPath == nil && reply.audioData == nil {
            transcript.append(TranscriptMessage(role: .system, text: "🔈 [build \(Self.buildNumber)] The PC sent no voice audio – using the iPhone voice"))
        }
        speechManager.quiet = reply.whisper
        splitReplyId = reply.audioMore ? reply.id : nil
        speak(reply.text, audioPath: reply.audioPath, audioData: reply.audioData, head: reply.head, moreAudio: reply.audioMore)
    }

    // MARK: - Heads

    /// The exchange is over (no follow-up came) or a fresh one starts without a name: Claude picks the head again
    private func endExchange() {
        forcedHead = nil
        activeHead = nil
    }

    private static var buildNumber: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?"
    }

    /// - Parameter head: The head that speaks (nil = app notices such as timers – default voice)
    private func speak(_ text: String, audioPath: String?, audioData: Data? = nil, head: Head? = nil, moreAudio: Bool = false) {
        speechManager.stopListening()
        if let head { activeHead = head }
        state = .speaking
        if let audioData {
            // A split reply: the audio is only its start, the rest follows via `onAudioPart`
            speechManager.playAudioData(audioData, text: text, moreComing: moreAudio)
        } else if let audioPath, let request = bridge.fileRequest(audioPath) {
            speechManager.playRemoteAudio(request: request, fallbackText: text, head: head)
        } else {
            if let audioPath {
                transcript.append(TranscriptMessage(role: .system, text: "🔈 Could not build the voice audio address (\(audioPath)) – using the iPhone voice"))
            }
            speechManager.speak(text, head: head)
        }
    }

    private func finishProcessing() {
        watchdog?.cancel()
        watchdog = nil
        thinkingPulse?.cancel()
        thinkingPulse = nil
        isProcessing = false
        if state == .thinking { state = restingState }
    }

    /// The app used to get stuck on "Thinking" forever without a reply.
    private func armWatchdog(replyTimeout: Bool) {
        watchdog?.cancel()
        let delay = replyTimeout ? self.replyTimeout : ackTimeout
        watchdog = Task { [weak self] in
            try? await Task.sleep(nanoseconds: delay)
            guard !Task.isCancelled, let self, self.isProcessing else { return }
            self.errorMessage = replyTimeout
                ? "No reply from Claude – is Claude Code still running? Check the terminal for approvals."
                : "Message did not arrive – is Claude Code running with the channel?"
            self.finishProcessing()
            self.endExchange()
        }
    }

    // MARK: - Photo on request (tool request_photo)

    private func handleCaptureRequest(id: String, reason: String?) async {
        notice = "📸 Claude is taking a photo" + (reason.map { ": \($0)" } ?? "")
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        let photo = await takePhoto()
        if photo == nil { notice = "Photo not possible – glasses ready?" }
        do {
            // Reply even without a photo – otherwise Claude waits in vain
            // The photo belongs to the conversation Claude asked for it in, so its answer lands there too
            let conversation = currentConversation()
            try await bridge.send(.init(id: "photo-\(UUID().uuidString.prefix(8))",
                                        text: photo == nil ? "(Photo not possible – camera not ready)" : "",
                                        source: activeFrameSource, mode: modeManager.activeMode, image: photo, inReplyTo: id,
                                        head: effectiveHead, conversation: conversation,
                                        turnId: conversation.map { _ in ConversationStore.newTurnId() }))
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    // MARK: - Phone actions (tool phone_action)

    private func handlePhoneAction(_ action: PhoneAction) async {
        let result = await phoneActions.handle(action)
        if let pending = phoneActions.confirmation {
            // Asked aloud – answered with yes or no through the glasses
            confirmationRetried = false
            transcript.append(TranscriptMessage(role: .system, text: "📱 \(pending.title) – say yes or no"))
            UINotificationFeedbackGenerator().notificationOccurred(.warning)
            speak(pending.spokenQuestion, audioPath: nil, head: activeHead ?? .sage)
        } else {
            transcript.append(TranscriptMessage(role: .system, text: (result.ok ? "📱 " : "⚠️ ") + result.message))
            if currentConversation() != nil { recordPhoneTurn(result.message, head: nil) }
        }
        do {
            try await bridge.sendActionResult(id: action.id, result: result)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func confirmAction(_ option: ActionConfirmation.Option) {
        transcript.append(TranscriptMessage(role: .system, text: "✅ \(option.label)"))
        Task {
            switch await phoneActions.confirm(option) {
            case .done:
                goIdle()
            case .waitingForUnlock:
                speak("Unlock your phone and I'll do it – or tap the notification.", audioPath: nil, head: activeHead ?? .sage)
            }
        }
    }

    func dismissAction() {
        phoneActions.dismissConfirmation()
        transcript.append(TranscriptMessage(role: .system, text: "⛔ Cancelled"))
    }

    /// A spoken answer to a waiting call, text or route. False = not an answer (the speech goes on as a new question).
    private func answerConfirmation(_ pending: ActionConfirmation, spoken: String) async -> Bool {
        let yesNo = Self.interpretYesNo(spoken)
        // A named number ("mobile", "the second one") wins – "call the mobile" also contains a yes word
        if pending.options.count > 1, let picked = pending.choose(spoken) {
            confirmAction(picked)
            return true
        }
        switch yesNo {
        case false?:
            dismissAction()
            speak("Okay, cancelled.", audioPath: nil, head: activeHead ?? .sage)
            return true
        case true? where pending.options.count == 1:
            confirmAction(pending.options[0])
            return true
        case true?:
            speak(pending.spokenQuestion, audioPath: nil, head: activeHead ?? .sage)
            return true
        case nil:
            guard !confirmationRetried else {
                dismissAction()
                return false
            }
            confirmationRetried = true
            speak("Sorry – yes or no?", audioPath: nil, head: activeHead ?? .sage)
            return true
        }
    }

    // MARK: - Memory

    /// Send the memory list to Claude on the PC (channel only; direct and gateway get it with the question)
    private func syncMemory() {
        gatewayMemorySent = false
        Task {
            do {
                try await bridge.sendMemory(memory.texts, enabled: config.memoryEnabled)
            } catch {
                print("[Memory] Sync with the PC failed: \(error.localizedDescription)")
            }
        }
    }

    /// Claude on the PC remembered or forgot something
    private func applyMemoryFromPC(op: String, items: [String]) {
        guard config.memoryEnabled else { return }
        switch op {
        case "add":
            items.forEach { memory.add($0, notify: false) }
            transcript.append(TranscriptMessage(role: .system, text: "🧠 Remembered: \(items.joined(separator: ", "))"))
        case "remove":
            memory.remove(texts: items, notify: false)
            transcript.append(TranscriptMessage(role: .system, text: "🧠 Forgotten: \(items.joined(separator: ", "))"))
        default:
            break
        }
    }

    // MARK: - Approvals (permission relay)

    private func handlePermissionRequest(_ request: PermissionRequest) {
        pendingPermission = request
        UINotificationFeedbackGenerator().notificationOccurred(.warning)
        // Hands-free: read the question aloud, then answer with "yes"/"no"
        let question = "Claude wants to run \(request.toolName). \(request.description). Allow?"
        speak(question, audioPath: nil)
    }

    func answerPermission(_ request: PermissionRequest, allow: Bool) async {
        pendingPermission = nil
        do {
            try await bridge.sendPermission(requestId: request.id, allow: allow)
            transcript.append(TranscriptMessage(role: .system, text: allow ? "✅ \(request.toolName) allowed" : "⛔ \(request.toolName) denied"))
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private static let yesWords = ["ja", "jawohl", "jo", "erlauben", "erlaube", "okay", "ok", "klar", "mach", "yes", "gerne", "anrufen", "senden", "los", "yeah", "yep", "sure", "allow", "approve", "go", "call", "send", "please", "sí", "si", "dale", "claro", "listo", "permitir", "permito", "aprobar", "llamar", "enviar", "manda", "mandá", "vale", "adelante", "bueno"]
    private static let noWords = ["nein", "nö", "ne", "nicht", "ablehnen", "lehne", "stopp", "stop", "no", "abbrechen", "nope", "deny", "reject", "cancel", "never", "nop", "nunca", "cancelar", "cancela", "cancelá", "rechazar", "rechaza", "detente", "basta"]

    /// Read "yes"/"no" from a spoken answer (nil = unclear)
    static func interpretYesNo(_ text: String) -> Bool? {
        let words = text.lowercased()
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }
        let saysNo = words.contains { noWords.contains($0) }
        let saysYes = words.contains { yesWords.contains($0) }
        if saysNo { return false } // when in doubt, deny
        return saysYes ? true : nil
    }

    // MARK: - History

    func resetConversation() {
        endExchange()
        newConversation()
        transcript.removeAll()
        bridge.resetConversation()
        directClient.reset()
        lastGatewayMode = nil
        gatewayMemorySent = false
        errorMessage = nil
    }
}

// MARK: - Saved conversations

extension SessionViewModel {
    /// The active conversation, if it was used within the last hour
    func currentConversation(now: Date = Date()) -> String? {
        guard let active = activeConversation, now.timeIntervalSince(conversationLastUse) < conversationIdleLimit else { return nil }
        return active
    }

    /// The conversation this message goes into: the active one, or a new one (the Live screen then starts empty)
    fileprivate func conversationForMessage(now: Date = Date()) -> String {
        if let active = currentConversation(now: now) {
            touchConversation(now)
            return active
        }
        let id = ConversationStore.newId(now: now)
        activeConversation = id
        transcript.removeAll()
        directClient.reset()
        touchConversation(now)
        return id
    }

    /// Pick a conversation (Live list or the Conversations tab): what is said next continues it
    func openConversation(_ id: String) {
        guard ConversationStore.isSafe(id: id) else { return }
        activeConversation = id
        touchConversation(Date())
        conversationStore.markOpened(id)
        showConversationInLive(id)
        directClient.resume(from: conversationStore.turns(id))
        Task { try? await bridge.requestConversationThread(id: id) }
    }

    /// "+" – the next message starts a new conversation
    func newConversation() {
        activeConversation = nil
        UserDefaults.standard.removeObject(forKey: Self.activeConversationKey)
        transcript.removeAll()
        directClient.reset()
    }

    /// Dictation in a conversation: one spoken message goes into it
    func dictateInConversation(_ id: String) {
        endConversation()
        openConversation(id)
        endExchange()
        startListening()
    }

    /// The conversation button: a spoken back-and-forth in this conversation (the mic opens again after every answer)
    func talkInConversation(_ id: String) {
        if conversationMode {
            endConversation()
            return
        }
        openConversation(id)
        endExchange()
        conversationMode = true
        conversationLastHeard = Date()
        conversationQuickStops = 0
        conversationListenStarted = Date()
        startListening()
    }

    func deleteConversation(_ id: String) {
        if id == activeConversation { newConversation() }
        conversationStore.delete(id)
        Task { await sendPendingDeletes() }
    }

    /// Deletes the PC has not heard of yet (made offline) – until it has, its list does not bring them back
    func sendPendingDeletes() async {
        for id in conversationStore.pendingDeletes {
            do {
                try await bridge.deleteConversation(id: id)
                conversationStore.deleteConfirmed(id)
            } catch {
                return // offline – tried again with the next connection
            }
        }
    }

    /// Settings changed or the app started: old conversations leave the phone (their rows stay)
    func sweepConversations() {
        conversationStore.sweep(keep: config.conversationKeep, active: activeConversation)
    }

    /// A turn the iPhone made itself (a local answer, a phone action, a direct-mode answer) – it goes to the PC too
    /// - Parameter conversation: where it belongs; nil = the active conversation, if any
    fileprivate func recordPhoneTurn(_ text: String, head: Head?, in conversation: String? = nil) {
        guard let conversation = conversation ?? currentConversation() else { return }
        if conversation == activeConversation { touchConversation(Date()) }
        conversationStore.append(id: conversation, turn: ConversationTurn(id: ConversationStore.newTurnId(), at: ConversationStore.stamp(),
                                                                          author: "claude", text: text, head: head?.rawValue), upload: true)
        Task { await uploadPendingTurns() }
    }

    func uploadPendingTurns() async {
        for (id, turns) in conversationStore.pending {
            do {
                try await bridge.appendConversation(id: id, turns: turns)
                conversationStore.uploaded(id: id, turnIds: Set(turns.map(\.id)))
            } catch {
                return // offline – they stay pending and go with the next connection
            }
        }
    }

    fileprivate func conversationArrived(id: String, turns: [ConversationTurn]) {
        let wasEmpty = conversationStore.turns(id).isEmpty
        conversationStore.replace(id: id, turns: turns)
        guard id == activeConversation, !isProcessing else { return }
        showConversationInLive(id)
        if wasEmpty { directClient.resume(from: conversationStore.turns(id)) }
    }

    /// The Live transcript shows the active conversation
    private func showConversationInLive(_ id: String) {
        transcript = conversationStore.turns(id).map { turn in
            TranscriptMessage(id: turn.id, role: turn.isUser ? .user : .assistant, text: turn.text,
                              head: turn.isUser ? nil : (turn.replyHead ?? .fallback), actions: turn.replyActions)
        }
    }

    private func touchConversation(_ now: Date) {
        conversationLastUse = now
        UserDefaults.standard.set(activeConversation, forKey: Self.activeConversationKey)
        UserDefaults.standard.set(now, forKey: Self.activeConversationUseKey)
    }

    /// After an app restart: the active conversation and when it was last used
    fileprivate func restoreConversation() {
        let defaults = UserDefaults.standard
        if let id = defaults.string(forKey: Self.activeConversationKey), ConversationStore.isSafe(id: id) {
            activeConversation = id
            conversationLastUse = defaults.object(forKey: Self.activeConversationUseKey) as? Date ?? .distantPast
            if currentConversation() != nil { showConversationInLive(id) }
        }
        sweepConversations()
    }
}

/// "Show me photos of …": open the gallery tab with this search
struct GalleryRequest: Identifiable, Equatable {
    let id = UUID()
    let query: String
}

/// Questions about small text – the iPhone adds a sharp crop of it to the photo
enum SmallTextIntent {
    private static let phrases = [
        "serial", "model number", "part number", "fine print", "small print", "small text", "tiny text", "label", "sticker",
        "what does it say", "what does that say", "what does this say", "read", "nameplate", "rating plate", "data plate",
        "barcode", "ingredients", "expiration", "expiry", "best before", "price",
    ]

    static func matches(_ text: String) -> Bool {
        let lower = text.lowercased()
        return phrases.contains { lower.contains($0) }
    }
}

// MARK: - Balaur 3.1: local commands, gallery, notes, watch, translator, battery guard

extension SessionViewModel {
    /// The user's own language by name ("English"), for the translator
    private var ownLanguageName: String { TranslatorLanguages.name(for: config.speechLanguage) ?? TranslationLanguages.fallback }

    /// true = handled here (also when it only explains why it can't be done)
    private func runLocal(_ intent: LocalIntent, said: String) async -> Bool {
        // Claude reads text and keeps notes better – the iPhone only steps in without it
        // …unless "Read text with the iPhone (faster)" is on
        let iPhoneReads = intent == .readText && config.fastReadAloud
        if intent.onlyOffline && canTalk && !iPhoneReads { return false }
        currentTranscription = ""
        switch intent {
        case .time:
            answerLocally(said, "It's \(Date().formatted(date: .omitted, time: .shortened)).")
        case .date:
            answerLocally(said, "Today is \(Date().formatted(date: .complete, time: .omitted)).")
        case .phoneBattery:
            let level = UIDevice.current.batteryLevel
            answerLocally(said, level < 0 ? "I can't read the phone battery right now." : "Your phone is at \(Int((level * 100).rounded())) percent.")
        case .glassesBattery:
            answerLocally(said, rayBanManager.batteryLevel.map { "Your glasses are at \($0) percent." }
                ?? "I can't see the glasses' battery right now – are they connected?")
        case .timer(let seconds):
            let action = PhoneAction(id: UUID().uuidString, kind: .timer, durationSeconds: seconds, time: nil, date: nil,
                                     label: "Timer", contact: nil, number: nil, text: nil, destination: nil)
            let result = await phoneActions.handle(action)
            answerLocally(said, result.ok ? "Timer set for \(Self.spoken(seconds: seconds))." : result.message)
        case .snapPhoto:
            transcript.append(TranscriptMessage(role: .user, text: said))
            await snapToGallery()
            goIdle()
        case .searchGallery(let query):
            await searchGalleryByVoice(query, said: said)
        case .sendPhotoToServer:
            guard let photo = await photoForThis() else {
                answerLocally(said, "I couldn't get a photo – are the glasses ready?")
                return true
            }
            transcript.append(TranscriptMessage(role: .user, text: said))
            announcePhotoSaved = true
            if !(await sendToServer(photo)) { speak("Sending photos to the server needs the PC – it isn't connected right now.", audioPath: nil, head: .sage) }
        case .pinPhoto:
            guard let photo = await photoForThis() else {
                answerLocally(said, "I couldn't get a photo to pin – are the glasses ready?")
                return true
            }
            if !photo.pinned { gallery.togglePin(photo) }
            answerLocally(said, "Pinned. Say “compare now” later and I'll tell you what changed.")
        case .compare(let question):
            guard gallery.pinned != nil else {
                answerLocally(said, "Nothing is pinned yet – say “pin this” first.")
                return true
            }
            guard route == .pc, config.connectionMode == .channel else {
                answerLocally(said, "Comparing needs the PC – it isn't connected right now.")
                return true
            }
            await compareNow(question: question)
        case .startWatch(let what):
            startWatch(what, said: said)
        case .stopWatch:
            let wasWatching = watchTarget != nil
            stopWatch()
            answerLocally(said, wasWatching ? "Okay, I stopped watching." : "I wasn't watching anything.")
        case .startTranslator(let language):
            guard canTalk else {
                answerLocally(said, "The translator needs Claude – I can't reach it right now.")
                return true
            }
            startTranslator(language)
            answerLocally(said, "Translator on: \(ownLanguageName) and \(language). Tap the mic or keep talking; say “stop translating” to end.")
        case .stopTranslator:
            stopTranslator()
            answerLocally(said, "Translator off.")
        case .briefing:
            guard canTalk else {
                answerLocally(said, "Good morning! It's \(Date().formatted(date: .omitted, time: .shortened)). I can't reach Claude for the full briefing right now.")
                return true
            }
            let data = await BriefingCollector.collect(timers: phoneActions.timers, glassesBattery: rayBanManager.batteryLevel)
            await ask("[Briefing data: \(data)] \(said)", shownAs: said)
        case .convert(let answer):
            answerLocally(said, answer)
        case .readText:
            var photo: Data?
            if let early = speculativePhoto {
                speculativePhoto = nil
                if Date().timeIntervalSince(early.started) < speculativePhotoValidity, let data = await early.task.value {
                    photo = acceptPhoto(data, fromGlasses: true, forClaude: false)
                }
            }
            if photo == nil {
                rayBanManager.prepareCapture()
                photo = await takePhoto(forClaude: false)
            }
            guard let photo else {
                answerLocally(said, "I couldn't get a photo – are the glasses ready?")
                return true
            }
            let text = await PhotoAnalyzer.readText(photo) ?? ""
            if text.isEmpty && canTalk {
                // Handwriting or a fancy font the iPhone can't read – Claude takes over
                await ask(said, shownAs: said, forcePhoto: true)
                return true
            }
            answerLocally(said, text.isEmpty ? "I can't see any text – try holding it closer." : "It says: \(text)")
        case .playBook(let title):
            return playBookByVoice(title: title, said: said)
        case .nextChapter:
            guard audiobookPlayer.isLoaded else {
                answerLocally(said, "No book is playing.")
                return true
            }
            guard audiobookPlayer.next() else {
                answerLocally(said, "The next chapter is still being read.")
                return true
            }
            transcript.append(TranscriptMessage(role: .user, text: said))
            audiobookPlayer.resume()
        case .checkForBooks:
            guard bridge.isConnected else {
                answerLocally(said, "I can't reach the server right now.")
                return true
            }
            try? await bridge.checkForNewBooks()
            answerLocally(said, "Checking the books folder on your PC.")
        case .offlineNote(let text):
            offlineNotes.add(text)
            answerLocally(said, "Noted on the phone. You can send it to the server from the Memory tab later.")
        case .startRecording:
            startMeetingRecording(said: said)
        case .stopRecording:
            guard recordingStarted != nil else {
                answerLocally(said, "I wasn't recording.")
                return true
            }
            transcript.append(TranscriptMessage(role: .user, text: said))
            await stopMeetingRecording()
        }
        return true
    }

    /// An answer the iPhone gives itself (no PC needed)
    private func answerLocally(_ said: String, _ answer: String) {
        let conversation = conversationForMessage()
        conversationStore.append(id: conversation, turn: ConversationTurn(id: ConversationStore.newTurnId(), at: ConversationStore.stamp(),
                                                                          author: "you", text: said), upload: true)
        transcript.append(TranscriptMessage(role: .user, text: said))
        recordPhoneTurn(answer, head: .sage)
        transcript.append(TranscriptMessage(role: .assistant, text: answer, head: .sage))
        speak(answer, audioPath: nil, head: .sage)
    }

    /// 600 → "10 minutes", 5400 → "1 hour and 30 minutes"
    private static func spoken(seconds: Int) -> String {
        let hours = seconds / 3600, minutes = (seconds % 3600) / 60, rest = seconds % 60
        let unit = { (count: Int, name: String) in count == 1 ? "1 \(name)" : "\(count) \(name)s" }
        let parts = [hours > 0 ? unit(hours, "hour") : nil, minutes > 0 ? unit(minutes, "minute") : nil,
                     rest > 0 ? unit(rest, "second") : nil].compactMap { $0 }
        return parts.joined(separator: " and ")
    }

    // MARK: Gallery by voice

    private static func galleryLink(_ query: String) -> URL {
        var components = URLComponents()
        components.scheme = "raybanclaude"
        components.host = "gallery"
        components.queryItems = [URLQueryItem(name: "q", value: query)]
        return components.url ?? URL(fileURLWithPath: "/")
    }

    /// Open if the app is in front; "unlock first" if locked; otherwise offer to open it
    private func searchGalleryByVoice(_ query: String, said: String) async {
        let app = UIApplication.shared
        guard app.isProtectedDataAvailable else {
            answerLocally(said, "Unlock your phone first, then ask me again.")
            return
        }
        let found = gallery.search(query).count
        let summary: String
        if query.isEmpty {
            summary = "Here's your gallery."
        } else if found == 0 {
            summary = "I found no photos of \(query)."
        } else {
            summary = "I found \(found) photo\(found == 1 ? "" : "s") of \(query)."
        }
        if app.applicationState == .active {
            galleryRequest = GalleryRequest(query: query)
            answerLocally(said, summary)
        } else {
            pendingOpenApp = Self.galleryLink(query)
            answerLocally(said, "\(summary) Would you like me to open the app?")
        }
    }

    private func answerOpenApp(_ link: URL, yes: Bool) async {
        guard yes else {
            speak("Okay.", audioPath: nil, head: .sage)
            return
        }
        if UIApplication.shared.applicationState == .active {
            handleIncomingURL(link)
            speak("Here it is.", audioPath: nil, head: .sage)
        } else if await phoneActions.postOpenAppNotification(body: "Tap to open your glasses photos", link: link) {
            speak("Okay – tap the notification on your phone to open it.", audioPath: nil, head: .sage)
        } else {
            speak("I can't open it from here – notifications are off for Balaur.", audioPath: nil, head: .sage)
        }
    }

    // MARK: Pin & Compare, send to server

    /// The photo "this" means: the one from just now, else a fresh one (kept in the gallery)
    private func photoForThis() async -> GalleryStore.Photo? {
        let isRecent = { (date: Date) in Date().timeIntervalSince(date) < self.lastPhotoValidity }
        if let latest = gallery.latest, isRecent(latest.date) { return latest }
        if let recent = lastPhoto, isRecent(recent.date) { return gallery.save(recent.data, at: recent.date) }
        guard let data = await takePhoto(forClaude: false) else { return nil }
        if let latest = gallery.latest, isRecent(latest.date) { return latest }
        return gallery.save(data)
    }

    /// Fresh photo against the pinned one – Claude says what changed
    func compareNow(question: String = "Compare now – what changed?") async {
        guard let pinned = gallery.pinned, let reference = gallery.data(of: pinned) else {
            notice = "Pin a photo first (gallery → pin)"
            return
        }
        await ask("[Compare with the pinned photo] \(question)", shownAs: question, forcePhoto: true, reference: reference)
    }

    /// "Send to server" (gallery button or voice) – false if the PC isn't there
    @discardableResult
    func sendToServer(_ photo: GalleryStore.Photo) async -> Bool {
        guard route == .pc, config.connectionMode == .channel, let data = gallery.data(of: photo) else { return false }
        photoBeingSent = photo
        do {
            try await bridge.sendSavePhoto(data, caption: photo.caption.isEmpty ? nil : photo.caption)
            return true
        } catch {
            photoBeingSent = nil
            errorMessage = error.localizedDescription
            return false
        }
    }

    private func photoSaved(ok: Bool, message: String) {
        if ok, let photo = photoBeingSent { gallery.markOnServer(photo) }
        photoBeingSent = nil
        notice = message
        if announcePhotoSaved {
            announcePhotoSaved = false
            speak(ok ? "Saved on the server." : message, audioPath: nil, head: .sage)
        }
    }

    // MARK: Notes (Memory tab)

    func requestNotes() {
        guard route == .pc, config.connectionMode == .channel else {
            notes = []
            return
        }
        notesLoading = true
        Task {
            do {
                try await bridge.requestNotes()
            } catch {
                notesLoading = false
            }
        }
    }

    func readNote(_ note: NoteInfo) {
        Task { await sendText("Read me my note “\(note.name)”.") }
    }

    /// The next thing said is added to this note
    func addToNote(_ note: NoteInfo) {
        noteToAppend = note.name
        notice = "Say what to add to “\(note.name)”"
        startListening()
    }

    // MARK: Buttons and guide

    func runAction(_ action: ReplyAction) async {
        let result = await ReplyActionRunner.run(action, phoneActions: phoneActions)
        transcript.append(TranscriptMessage(role: .system, text: (result.ok ? "✅ " : "⚠️ ") + result.message))
        notice = result.message
    }

    /// Guide card buttons: "next", "back", "repeat", "stop"
    func guideCommand(_ command: String) {
        if command == "stop" { guide = nil }
        Task { await sendText(command == "stop" ? "Stop the guide." : command) }
    }

    // MARK: Watch & alert

    private func startWatch(_ what: String, said: String) {
        guard route == .pc, config.connectionMode == .channel else {
            answerLocally(said, "Watching needs the PC – it isn't connected right now.")
            return
        }
        stopWatch()
        watchTarget = what
        answerLocally(said, "Okay, I'm watching. I'll tell you when it happens.")
        watchTask = Task { [weak self] in await self?.runWatch(what) }
    }

    private func runWatch(_ what: String) async {
        for n in 1...watchMaxPhotos {
            try? await Task.sleep(nanoseconds: watchInterval)
            guard !Task.isCancelled, watchTarget != nil, isConnected else { break }
            guard let photo = await activeSource.capturePhoto() else { continue }
            try? await bridge.send(.init(id: "watch-\(UUID().uuidString.prefix(8))", text: "[Watch: \(what) – photo \(n) of \(watchMaxPhotos)]",
                                         source: activeFrameSource, mode: modeManager.activeMode, image: photo))
        }
        guard !Task.isCancelled, watchTarget != nil else { return }
        let reason = isConnected ? "nothing happened in ten minutes" : "the PC went away"
        stopWatch()
        speak("I stopped watching – \(reason).", audioPath: nil, head: .sage)
    }

    func stopWatch() {
        watchTask?.cancel()
        watchTask = nil
        watchTarget = nil
        watchStatus = ""
    }

    // MARK: Meeting recording

    private func startMeetingRecording(said: String) {
        guard recordingStarted == nil else {
            answerLocally(said, "I'm already recording.")
            return
        }
        let url = MeetingRecordings.newURL()
        do {
            try speechManager.startRecording(to: url)
        } catch {
            ErrorLog.shared.add("Recording could not start: \(error.localizedDescription)", source: "Recording")
            answerLocally(said, "I couldn't start recording – the microphone is busy.")
            return
        }
        recordingURL = url
        recordingStarted = Date()
        answerLocally(said, "Recording. Say “Hey Balaur, stop recording” or tap Stop.")
        recordingCheck = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: self?.recordingCheckInterval ?? 0)
                guard let self, !Task.isCancelled, self.recordingStarted != nil else { return }
                if !self.speechManager.isRecording {
                    self.transcript.append(TranscriptMessage(role: .system, text: "🎙 Recording stopped – another app or a call took the microphone"))
                    await self.stopMeetingRecording()
                    return
                }
            }
        }
    }

    /// Stop button and "stop recording": saves the audio, writes a transcript and gives it to Claude to summarise
    func stopMeetingRecording() async {
        guard let url = recordingURL, let started = recordingStarted else { return }
        recordingCheck?.cancel()
        recordingCheck = nil
        let complete = speechManager.stopRecording()
        recordingURL = nil
        recordingStarted = nil
        let length = Self.spoken(seconds: max(1, Int(Date().timeIntervalSince(started))))
        speak(complete ? "Recording saved, \(length). I'm writing it down now." : "Recording saved, but part of it was lost when the microphone changed.",
              audioPath: nil, head: .sage)
        transcribing = true
        let text = await MeetingRecordings.transcribe(url, language: config.speechLanguage)
        transcribing = false
        refreshRecordings()
        guard let text, !text.isEmpty else {
            ErrorLog.shared.add("No transcript for \(url.lastPathComponent)", source: "Recording")
            speak("I couldn't make out any words. The audio is in the Memory tab.", audioPath: nil, head: .sage)
            return
        }
        MeetingRecordings.saveTranscript(text, for: url)
        guard canTalk else {
            speak("The transcript is in the Memory tab. Claude can summarise it once the PC is connected.", audioPath: nil, head: .sage)
            return
        }
        let cut = text.count > maxTranscriptChars
        let body = cut ? String(text.prefix(maxTranscriptChars)) + " …" : text
        let date = started.formatted(date: .abbreviated, time: .shortened)
        await ask("[Meeting recording transcript, \(length)\(cut ? ", cut short" : "")] \(body)\n\nSave it as a note called “Meeting \(date)” with a short summary and the action items at the top, then tell me the summary in two sentences.",
                  shownAs: "🎙 Meeting recording (\(length))")
    }

    /// Memory tab: a note taken offline goes to the server's notes
    func sendOfflineNote(_ note: OfflineNotes.Note) {
        guard isConnected else {
            notice = "Connect to the PC first"
            return
        }
        offlineNotes.remove(note)
        let date = note.date.formatted(date: .abbreviated, time: .shortened)
        Task { await sendText("Save this note I took offline on \(date) with note_save, then just say “Saved”: \(note.text)") }
    }

    func refreshRecordings() {
        recordings = MeetingRecordings.all()
    }

    func deleteRecording(_ recording: MeetingRecordings.Recording) {
        MeetingRecordings.delete(recording)
        refreshRecordings()
    }

    // MARK: Live translator

    func startTranslator(_ language: String) {
        translatorLanguage = language
        translatorHearsOther = false
        speechManager.setLanguage(config.speechLanguage)
    }

    func stopTranslator() {
        translatorLanguage = nil
        translatorHearsOther = false
        speechManager.setLanguage(config.speechLanguage)
    }

    /// After each sentence the other person speaks: recognizer and voice switch to the other language
    private func switchTranslatorTurn() {
        guard let language = translatorLanguage else { return }
        translatorHearsOther.toggle()
        let otherCode = TranslatorLanguages.codes[language] ?? config.speechLanguage
        speechManager.setLanguage(translatorHearsOther ? otherCode : config.speechLanguage)
    }

    // MARK: Battery guard

    private func checkBattery() {
        let level = UIDevice.current.batteryLevel
        guard level >= 0 else { return }
        let charging = [.charging, .full].contains(UIDevice.current.batteryState)
        if !lowBatteryMode, !charging, level <= lowBatteryLevel {
            lowBatteryMode = true
            let percent = Int((level * 100).rounded())
            transcript.append(TranscriptMessage(role: .system, text: "🔋 Phone at \(percent) % – wake word off, tap the mic to talk"))
            if state == .standby || state == .idle {
                speak("Your phone is at \(percent) percent. I'll stop listening for my name – tap the mic when you need me.", audioPath: nil, head: .sage)
            }
            goIdle()
        } else if lowBatteryMode, charging || level >= batteryRecoveredLevel {
            lowBatteryMode = false
            goIdle()
        }
    }
}
