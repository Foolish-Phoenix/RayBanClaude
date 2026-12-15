import Foundation
import Speech
import AVFoundation

// MARK: - ElevenLabs voices (optional, paid)

struct ElevenLabsVoice: Identifiable, Hashable {
    let id: String
    let name: String
    let description: String

    /// With the eleven_flash_v2_5 model, all voices also speak German.
    static let allVoices: [ElevenLabsVoice] = [
        ElevenLabsVoice(id: "XB0fDUnXU5powFXDhCwa", name: "Charlotte", description: "Warm, female"),
        ElevenLabsVoice(id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel", description: "Calm, female"),
        ElevenLabsVoice(id: "EXAVITQu4vr4xnSDxMaL", name: "Sarah", description: "Soft, female"),
        ElevenLabsVoice(id: "MF3mGyEYCl7XYWbV9V6O", name: "Elli", description: "Young, female"),
        ElevenLabsVoice(id: "29vD33N1CtxCmqQRPOHJ", name: "Drew", description: "Balanced, male"),
        ElevenLabsVoice(id: "2EiwWnXFnvU5JabPnv8n", name: "Clyde", description: "Deep, male"),
        ElevenLabsVoice(id: "TxGEqnHWrfWFTfGW9XjX", name: "Josh", description: "Young, male"),
        ElevenLabsVoice(id: "pNInz6obpgDQGcFmaJgB", name: "Adam", description: "Clear, male"),
    ]

    static func voice(for id: String) -> ElevenLabsVoice {
        allVoices.first { $0.id == id } ?? allVoices[0]
    }
}

/// Direct ElevenLabs call from the iPhone (gateway mode only; in channel mode the PC generates the audio)
struct ElevenLabsTTSClient {
    let apiKey: String

    func synthesize(text: String, voiceId: String) async throws -> Data {
        guard let url = URL(string: "https://api.elevenlabs.io/v1/text-to-speech/\(voiceId)/stream") else {
            throw URLError(.badURL)
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("audio/mpeg", forHTTPHeaderField: "Accept")
        request.setValue(apiKey, forHTTPHeaderField: "xi-api-key")
        request.timeoutInterval = 15
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "text": String(text.prefix(2500)),
            "model_id": "eleven_flash_v2_5",
            "voice_settings": ["stability": 0.5, "similarity_boost": 0.75],
        ])
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            // Provider error text only goes to the log, not the UI
            print("[Speech] ElevenLabs error: \(String(data: data, encoding: .utf8) ?? "-")")
            throw URLError(.badServerResponse)
        }
        return data
    }
}

// MARK: - MP3 playback

@MainActor
final class AudioDataPlayer: NSObject, AVAudioPlayerDelegate {
    static let shared = AudioDataPlayer()
    private var player: AVAudioPlayer?
    private var completion: (() -> Void)?
    /// Playback volume (0–1); lowered for whispered answers. Normal is a little below full: the Bluetooth call
    /// link to the glasses distorts (crackles) on loud, full-scale voice audio.
    var volume: Float = AudioDataPlayer.normalVolume
    static let normalVolume: Float = 0.8

    /// Wait before the next sound starts – the glasses need a moment to switch to their music link
    var startDelay: TimeInterval = 0

    /// Plays in the voice chat session – or on the music link while "clear voice" switched to it for this answer
    func play(data: Data, completion: @escaping () -> Void) {
        stop()
        do {
            try AudioSessionManager.shared.configureForOutput()
            let player = try AVAudioPlayer(data: data)
            player.delegate = self
            player.volume = volume
            self.player = player
            self.completion = completion
            let delay = startDelay
            startDelay = 0
            if !(delay > 0 ? player.play(atTime: player.deviceCurrentTime + delay) : player.play()) { finish() }
        } catch {
            print("[Audio] Playback failed: \(error)")
            completion()
        }
    }

    /// Cancels without triggering the completion callback (otherwise listening would start twice).
    func stop() {
        completion = nil
        player?.stop()
        player = nil
    }

    private func finish() {
        let done = completion
        completion = nil
        player = nil
        done?()
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in self.finish() }
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        Task { @MainActor in self.finish() }
    }
}

// MARK: - Speech input and output

/// Listening mode: standby (waits for “Hey Balaur” or a head’s name), command (records the sentence) or
/// bargeIn (an answer is playing – listens only for "stop" or the wake word).
enum ListenMode: Equatable {
    case standby
    case command
    case bargeIn
}

@MainActor
final class SpeechManager: NSObject, ObservableObject {
    @Published private(set) var transcribedText: String = ""
    @Published private(set) var listenMode: ListenMode?
    @Published private(set) var isSpeaking: Bool = false

    var isListening: Bool { listenMode != nil }

    /// Recognized command after a speech pause
    var onSpeechPause: ((String) -> Void)?
    /// Wake word recognized – the command is now being recorded. The head the user named, or nil for "Hey Balaur".
    var onWakeWord: ((Head?) -> Void)?
    /// Speech output finished naturally (not on cancellation)
    var onSpeechFinished: (() -> Void)?

    /// Peak level (dBFS) of the last thing the user said – below `whisperLevel` it was whispered
    var lastUtterancePeak: Float { sink.peakLevel }
    /// Speech peaks below this were whispered (normal speech into the glasses or iPhone peaks around -25 to -10 dBFS)
    static let whisperLevel: Float = -40
    /// Play answers quietly (a whispered question)
    var quiet = false {
        didSet { AudioDataPlayer.shared.volume = quiet ? Self.quietVolume : AudioDataPlayer.normalVolume }
    }
    static let quietVolume: Float = 0.4
    /// Short diagnostic note when the PC's voice audio could not be used (shown in the transcript)
    var onVoiceNote: ((String) -> Void)?
    /// Command listening ended without a command (error, timeout, nothing said)
    var onListeningStopped: ((String?) -> Void)?
    /// Another app (or a call, or iOS) is using the microphone – standby gave it up and does NOT retry by itself
    var onMicrophoneBusy: (() -> Void)?
    /// The user stopped the answer by voice ("stop", or "Hey Balaur, stop")
    var onSpeechInterrupted: (() -> Void)?

    /// Setting "Say stop to interrupt an answer" – listens during answers (only while the wake word is active)
    var stopByVoiceEnabled = false
    /// Text of the answer being read out – a stop word that is part of it is the app's own voice, not the user
    private var spokenText = ""
    /// A split answer: the PC's MP3 part is playing / the next part waits for it / more is still coming
    private var partPlaying = false
    private var pendingPart: PendingPart?
    private var awaitingMoreAudio = false
    private var moreAudioTimeout: Task<Void, Never>?

    /// Wake word active right now? Then it returns to standby after every command.
    /// The view model turns this off while the wake word is paused or another app has the microphone.
    var wakeWordEnabled = false

    private var speechRecognizer: SFSpeechRecognizer?
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?
    /// Recording runs continuously (also with the iPhone locked) – only the recognition switches.
    /// It used to be stopped after every sentence; in the background iOS then won't let it restart.
    /// Replaced after an audio media-services reset (the old engine is dead then)
    private var audioEngine = AVAudioEngine()
    private var engineObserver: NSObjectProtocol?
    private let sink = RecognitionSink()
    private var tapInstalled = false
    private var languageCode: String = ClaudeConfig.defaultLanguage

    private var elevenLabsClient: ElevenLabsTTSClient?
    private var elevenLabsVoiceId: String = ElevenLabsVoice.allVoices[0].id
    private let appleSynthesizer = AVSpeechSynthesizer()

    private var silenceTimer: Timer?
    private var noSpeechTimer: Timer?
    private var standbyRefreshTimer: Timer?
    private var pauseThreshold: TimeInterval = 1.5
    private var pauseHandled = false
    /// Command came via the wake word → only the part after it counts
    private var viaWakeWord = false
    /// Every recognition session gets a number – callbacks from old sessions are ignored
    private var generation = 0
    private var standbyRetries = 0
    /// When the current standby started – a standby that ran for a while resets the retry backoff
    private var standbyStartedAt: Date?
    private let stableStandbyDuration: TimeInterval = 10
    /// Backoff for failed standby restarts: 0.5 s, 1 s, 2 s … up to 30 s (used to retry every 0.3 s forever)
    private let standbyRetryBase: TimeInterval = 0.5
    private let standbyRetryMax: TimeInterval = 30

    /// Restart standby regularly: recognition via Apple's servers is limited to about a minute;
    /// on-device the limit doesn't apply – then less often (otherwise the text grows endlessly, and in the
    /// background every restart is more likely to fail)
    private let standbyRefreshInterval: TimeInterval = 50
    private let onDeviceStandbyRefreshInterval: TimeInterval = 240
    /// How long to wait for the command after the wake word
    private let wakeCommandTimeout: TimeInterval = 7

    override init() {
        super.init()
        appleSynthesizer.delegate = self
        setLanguage(languageCode)
        observeEngine()
    }

    /// Glasses connected/disconnected, phone call, etc.: the input format changes, the recording must be set up again
    private func observeEngine() {
        if let engineObserver { NotificationCenter.default.removeObserver(engineObserver) }
        engineObserver = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: audioEngine, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.engineConfigurationChanged() }
        }
    }

    /// Audio media services were reset: build a new engine; the view model restarts listening afterwards.
    func rebuildAfterMediaReset() {
        stopListening()
        stopSpeaking()
        tapInstalled = false
        audioEngine = AVAudioEngine()
        observeEngine()
    }

    // MARK: Settings

    /// Language for recognition and voice (used to be fixed to English – German was not understood).
    func setLanguage(_ code: String) {
        languageCode = code
        speechRecognizer = SFSpeechRecognizer(locale: Locale(identifier: code))
    }

    func configureElevenLabs(apiKey: String, voiceId: String) {
        elevenLabsClient = apiKey.isEmpty ? nil : ElevenLabsTTSClient(apiKey: apiKey)
        elevenLabsVoiceId = voiceId
    }

    func setPauseThreshold(_ threshold: TimeInterval) {
        pauseThreshold = threshold
    }

    func requestAuthorization() async -> Bool {
        let speech = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
        }
        let mic = await AVAudioApplication.requestRecordPermission()
        return speech == .authorized && mic
    }

    // MARK: Listening (Apple speech recognition, on-device when possible)

    /// Waits for the wake word. Without the wake word setting, it just stops.
    func enterStandby() {
        guard wakeWordEnabled, !isSpeaking else {
            stopListening()
            return
        }
        do {
            try startListening(mode: .standby)
            standbyStartedAt = Date()
        } catch SpeechError.microphoneBusy {
            // Someone else has the microphone: let go completely and let the view model decide when to retry
            print("[Speech] Microphone busy – standby gives it up")
            releaseMicrophone(deactivateSession: true)
            onMicrophoneBusy?()
        } catch {
            scheduleStandbyRestart()
        }
    }

    /// - Parameter noSpeechTimeout: If no word comes within this time, listening ends (e.g. after an answer).
    func startListening(mode: ListenMode = .command, noSpeechTimeout: TimeInterval? = nil) throws {
        if isSpeaking && mode != .bargeIn { stopSpeaking() }
        stopListening()

        guard let recognizer = speechRecognizer, recognizer.isAvailable else {
            throw SpeechError.recognizerUnavailable(languageCode)
        }
        try ensureEngineRunning()

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        request.contextualStrings = WakeWord.contextualStrings
        if recognizer.supportsOnDeviceRecognition {
            request.requiresOnDeviceRecognition = true // Privacy: speech does not leave the iPhone
        }
        recognitionRequest = request
        sink.set(request)

        generation += 1
        let session = generation
        pauseHandled = false
        viaWakeWord = false
        transcribedText = ""
        listenMode = mode

        if mode == .standby {
            let interval = request.requiresOnDeviceRecognition ? onDeviceStandbyRefreshInterval : standbyRefreshInterval
            standbyRefreshTimer = Timer.scheduledTimer(withTimeInterval: interval, repeats: false) { [weak self] _ in
                Task { @MainActor in
                    guard let self, self.generation == session, self.listenMode == .standby else { return }
                    self.enterStandby()
                }
            }
        } else if let noSpeechTimeout {
            startNoSpeechTimer(noSpeechTimeout, session: session)
        }

        recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
            let text = result?.bestTranscription.formattedString
            let isFinal = result?.isFinal ?? false
            let failed = error != nil
            Task { @MainActor [weak self] in
                guard let self, self.generation == session, self.listenMode != nil else { return }
                if let text { self.handleTranscript(text, isFinal: isFinal) }
                if failed && !self.pauseHandled { self.handleRecognitionEnd() }
            }
        }
    }

    func stopListening() {
        generation += 1 // discard in-flight callbacks
        silenceTimer?.invalidate()
        silenceTimer = nil
        noSpeechTimer?.invalidate()
        noSpeechTimer = nil
        standbyRefreshTimer?.invalidate()
        standbyRefreshTimer = nil
        sink.set(nil) // recording continues but no longer goes to any recognition
        recognitionRequest?.endAudio()
        recognitionRequest = nil
        recognitionTask?.cancel()
        recognitionTask = nil
        listenMode = nil
        transcribedText = ""
    }

    // MARK: Recording (runs continuously while listening)

    /// Start recording if it isn't running yet – with the format of the active route
    /// (iPhone 48 kHz, glasses/HFP 8–16 kHz).
    private func ensureEngineRunning() throws {
        try AudioSessionManager.shared.configureForVoiceChat()
        if !tapInstalled {
            let inputNode = audioEngine.inputNode
            let format = inputNode.outputFormat(forBus: 0)
            guard format.channelCount > 0, format.sampleRate > 0 else {
                throw SpeechError.inputNotReady
            }
            inputNode.installTap(onBus: 0, bufferSize: 4096, format: format) { [sink] buffer, _ in
                sink.append(buffer)
            }
            tapInstalled = true
        }
        if !audioEngine.isRunning {
            audioEngine.prepare()
            do {
                try audioEngine.start()
            } catch {
                throw AudioSessionManager.isMicrophoneBusy(error) ? SpeechError.microphoneBusy : error
            }
        }
    }

    /// A meeting is being recorded (the microphone stays on even without the wake word)
    private(set) var isRecording = false

    /// Record the microphone into an .m4a file until `stopRecording`
    func startRecording(to url: URL) throws {
        try ensureEngineRunning()
        let format = audioEngine.inputNode.outputFormat(forBus: 0)
        let settings: [String: Any] = [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: format.sampleRate,
                                       AVNumberOfChannelsKey: format.channelCount]
        let file = try AVAudioFile(forWriting: url, settings: settings, commonFormat: .pcmFormatFloat32,
                                   interleaved: format.isInterleaved)
        sink.setRecording(file)
        isRecording = true
    }

    /// - Returns: false when part of the recording could not be written (the microphone route changed)
    @discardableResult
    func stopRecording() -> Bool {
        guard isRecording else { return true }
        isRecording = false
        return !sink.setRecording(nil)
    }

    /// Release the microphone completely (no wake word, pause, other app, app disconnected) – the orange dot
    /// disappears too.
    /// - Parameter deactivateSession: also deactivate the audio session so other apps (dictation, Voice Memos)
    ///   definitely get the microphone. Only when freeing it is the point – Meta advises against touching the
    ///   session while the glasses are connected, so it is not done on every normal stop.
    func releaseMicrophone(deactivateSession: Bool = false) {
        stopListening()
        // A meeting recording keeps the microphone – unless it really has to go (another app, a call)
        if isRecording && !deactivateSession { return }
        if isRecording { stopRecording() }
        let wasHolding = audioEngine.isRunning || tapInstalled
        if audioEngine.isRunning { audioEngine.stop() }
        if tapInstalled {
            audioEngine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        // While speaking the session is still needed for playback
        if deactivateSession && wasHolding && !isSpeaking { AudioSessionManager.shared.deactivate() }
    }

    /// Route or format changed – set up recording again and continue where we left off
    private func engineConfigurationChanged() {
        let mode = listenMode
        if tapInstalled {
            audioEngine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        if audioEngine.isRunning { audioEngine.stop() }
        switch mode {
        case .standby: enterStandby()
        case .command: handleRecognitionEnd()
        case .bargeIn:
            stopListening()
            startBargeIn()
        case nil: break
        }
        // Keep a meeting recording going even when nothing else listens (a new format is flagged by the sink)
        if isRecording && !audioEngine.isRunning { try? ensureEngineRunning() }
    }

    private func handleTranscript(_ text: String, isFinal: Bool) {
        switch listenMode {
        case .standby:
            standbyRetries = 0
            // Nothing is shown in standby – only listening for the wake word
            guard let wake = WakeWord.command(in: text) else { return }
            acceptWakeWord(wake)
        case .bargeIn:
            // An answer is playing: "Hey Balaur …" interrupts and starts a new question, "stop" just stops
            if let wake = WakeWord.command(in: text) {
                haltPlayback()
                acceptWakeWord(wake)
            } else if StopPhrase.endsWithStop(text, answer: spokenText) {
                haltPlayback()
                stopListening()
                onSpeechInterrupted?()
            }
        case .command:
            noSpeechTimer?.invalidate()
            noSpeechTimer = nil
            transcribedText = viaWakeWord ? (WakeWord.command(in: text)?.command ?? text) : text
            guard !transcribedText.isEmpty else { return }
            resetSilenceTimer()
            if isFinal { handlePause() }
        case nil:
            break
        }
    }

    /// Recognition ended (error, silence, Apple's time limit)
    private func handleRecognitionEnd() {
        if listenMode == .bargeIn {
            stopListening() // the answer keeps playing; only the listening for "stop" ends
            return
        }
        if listenMode == .standby {
            if let started = standbyStartedAt, Date().timeIntervalSince(started) > stableStandbyDuration { standbyRetries = 0 }
            scheduleStandbyRestart()
            return
        }
        let heard = transcribedText
        stopListening()
        onListeningStopped?(heard.isEmpty ? nil : heard)
    }

    /// Restart standby with a growing pause if recognition fails repeatedly
    private func scheduleStandbyRestart() {
        stopListening()
        standbyRetries += 1
        let delay = min(standbyRetryBase * pow(2, Double(standbyRetries - 1)), standbyRetryMax)
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, self.listenMode == nil, !self.isSpeaking, self.wakeWordEnabled else { return }
            self.enterStandby()
        }
    }

    private func startNoSpeechTimer(_ timeout: TimeInterval, session: Int) {
        noSpeechTimer?.invalidate()
        noSpeechTimer = Timer.scheduledTimer(withTimeInterval: timeout, repeats: false) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.generation == session, self.transcribedText.isEmpty else { return }
                self.stopListening()
                self.onListeningStopped?(nil)
            }
        }
    }

    /// Wake word heard: record the command that follows it
    private func acceptWakeWord(_ wake: (head: Head?, command: String)) {
        listenMode = .command
        viaWakeWord = true
        standbyRefreshTimer?.invalidate()
        standbyRefreshTimer = nil
        Chime.shared.play()
        onWakeWord?(wake.head)
        transcribedText = wake.command
        if wake.command.isEmpty {
            startNoSpeechTimer(wakeCommandTimeout, session: generation)
        } else {
            resetSilenceTimer()
        }
    }

    /// Pause after a short closed command ("stop", "what time is it") – nothing more is coming
    private let closedCommandPause: TimeInterval = 0.5

    private func resetSilenceTimer() {
        silenceTimer?.invalidate()
        let session = generation
        let pause = LocalIntent.isClosedCommand(transcribedText) ? min(closedCommandPause, pauseThreshold) : pauseThreshold
        silenceTimer = Timer.scheduledTimer(withTimeInterval: pause, repeats: false) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.generation == session else { return }
                self.handlePause()
            }
        }
    }

    /// Pause or final result – passed on only ONCE per utterance (used to be doubled at times).
    private func handlePause() {
        guard !pauseHandled, listenMode == .command else { return }
        let text = transcribedText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        pauseHandled = true
        stopListening()
        // "Hey Balaur, stop" is not a question for Claude
        if StopPhrase.isStop(text) {
            onSpeechInterrupted?()
            return
        }
        onSpeechPause?(text)
    }

    // MARK: Speaking

    /// Local speech output: ElevenLabs (if key set), otherwise the free iPhone voice in the head's style.
    func speak(_ text: String, head: Head? = nil) {
        stopSpeaking()
        beginSpeaking(text)
        if let client = elevenLabsClient {
            Task {
                do {
                    let audio = try await client.synthesize(text: text, voiceId: elevenLabsVoiceId)
                    guard isSpeaking else { return }
                    AudioDataPlayer.shared.play(data: audio) { [weak self] in self?.finishSpeaking() }
                } catch {
                    guard isSpeaking else { return }
                    speakWithApple(text, head: head)
                }
            }
        } else {
            speakWithApple(text, head: head)
        }
    }

    /// Play voice audio (MP3) that arrived inside the PC's reply.
    /// - Parameter moreComing: The audio is only the first part; `appendAudio` brings the rest.
    func playAudioData(_ data: Data, text: String = "", moreComing: Bool = false) {
        stopSpeaking()
        beginSpeaking(text)
        awaitingMoreAudio = moreComing
        playPart(data)
    }

    /// The rest of a split answer. Without audio (the PC's voice failed) the iPhone voice reads `text`.
    func appendAudio(_ data: Data?, text: String, head: Head?) {
        guard isSpeaking, awaitingMoreAudio else { return }
        awaitingMoreAudio = false
        moreAudioTimeout?.cancel()
        let part: PendingPart = data.map { .audio($0) } ?? .apple(text, head)
        if partPlaying {
            pendingPart = part
        } else {
            play(part)
        }
    }

    private enum PendingPart {
        case audio(Data)
        case apple(String, Head?)
    }

    /// Longest wait for the rest of a split answer once the first part has finished
    private let moreAudioWait: UInt64 = 10_000_000_000 // 10 s

    private func play(_ part: PendingPart) {
        switch part {
        case .audio(let data): playPart(data)
        case .apple(let text, let head): speakWithApple(text, head: head)
        }
    }

    private func playPart(_ data: Data) {
        partPlaying = true
        AudioDataPlayer.shared.play(data: data) { [weak self] in self?.partFinished() }
        appleStartDelay = 0
    }

    private func partFinished() {
        partPlaying = false
        guard isSpeaking else { return }
        if let next = pendingPart {
            pendingPart = nil
            play(next)
        } else if awaitingMoreAudio {
            // Rest not here yet – keep the answer open briefly (barge-in and the glasses tap still work)
            moreAudioTimeout?.cancel()
            moreAudioTimeout = Task { [weak self, moreAudioWait] in
                try? await Task.sleep(nanoseconds: moreAudioWait)
                guard !Task.isCancelled else { return }
                self?.finishSpeaking()
            }
        } else {
            finishSpeaking()
        }
    }

    /// Play audio generated by the PC (channel mode, with token header).
    func playRemoteAudio(request: URLRequest, fallbackText: String, head: Head? = nil) {
        stopSpeaking()
        beginSpeaking(fallbackText)
        Task {
            do {
                let (data, response) = try await URLSession.shared.data(for: request)
                guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
                guard isSpeaking else { return }
                AudioDataPlayer.shared.play(data: data) { [weak self] in self?.finishSpeaking() }
            } catch {
                print("[Speech] Audio from the PC could not be played (\(error.localizedDescription)) – iPhone voice")
                onVoiceNote?("Voice audio from the PC failed (\(error.localizedDescription)) – using the iPhone voice")
                guard isSpeaking else { return }
                speakWithApple(fallbackText, head: head)
            }
        }
    }

    func stopSpeaking() {
        haltPlayback()
        endBargeIn()
    }

    /// "Clear voice on the glasses": answers play over the music link (clean sound), the mic is off meanwhile
    var clearVoiceEnabled = false
    /// Whether switching the audio link is safe right now (no glasses camera or gesture session open)
    var canSwitchAudioLink: () -> Bool = { false }
    /// The glasses need about this long to bring up their music link – without it the first word is cut off
    private let clearVoiceSwitchDelay: TimeInterval = 0.6

    /// Called before an answer starts – an audiobook pauses then, so the two never play over each other
    var onWillSpeak: (() -> Void)?

    /// An answer starts: listen for "stop" and the glasses tap while it plays
    private func beginSpeaking(_ text: String) {
        // isSpeaking first: pausing the book brings the view model back to rest, which must not open the mic now
        isSpeaking = true
        onWillSpeak?()
        spokenText = text
        if !enterClearVoiceIfWanted() { startBargeIn() }
        RemoteStopControl.shared.activate()
    }

    /// Switch to the glasses' music link for this answer. The microphone goes off until the next listen.
    /// - Returns: true when the answer plays on the music link (then there is no "stop" by voice)
    private func enterClearVoiceIfWanted() -> Bool {
        let session = AudioSessionManager.shared
        if session.isClearVoice { return true }
        guard clearVoiceEnabled, !isRecording, session.isOutputOnCallLink, canSwitchAudioLink() else { return false }
        stopListening()
        if audioEngine.isRunning { audioEngine.stop() }
        if tapInstalled {
            audioEngine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        do {
            try session.configureForClearVoice()
        } catch {
            print("[Audio] Clear voice not possible: \(error.localizedDescription)")
            try? session.configureForVoiceChat()
            return false
        }
        AudioDataPlayer.shared.startDelay = clearVoiceSwitchDelay
        appleStartDelay = clearVoiceSwitchDelay
        return true
    }

    /// Same wait for the iPhone voice
    private var appleStartDelay: TimeInterval = 0

    /// Stop the sound only – listening (e.g. the command after "Hey Balaur") continues
    private func haltPlayback() {
        AudioDataPlayer.shared.stop()
        partPlaying = false
        pendingPart = nil
        awaitingMoreAudio = false
        moreAudioTimeout?.cancel()
        moreAudioTimeout = nil
        if appleSynthesizer.isSpeaking { appleSynthesizer.stopSpeaking(at: .immediate) }
        isSpeaking = false
        spokenText = ""
        RemoteStopControl.shared.deactivate()
    }

    /// Listen for "stop" while the answer plays – only with the wake word active (paused or lent mic: no)
    private func startBargeIn() {
        // Standby (waiting for "Hey Balaur" while Claude thinks) is replaced; a command being spoken is not
        guard stopByVoiceEnabled, wakeWordEnabled, isSpeaking, listenMode != .command else { return }
        do {
            try startListening(mode: .bargeIn)
        } catch {
            print("[Speech] Listening for \"stop\" not possible: \(error.localizedDescription)")
        }
    }

    private func endBargeIn() {
        if listenMode == .bargeIn { stopListening() }
    }

    private func finishSpeaking() {
        guard isSpeaking else { return }
        haltPlayback()
        endBargeIn()
        onSpeechFinished?()
    }

    /// iPhone voice; each head sounds a little different (voice gender, pitch, rate)
    private func speakWithApple(_ text: String, head: Head? = nil) {
        try? AudioSessionManager.shared.configureForOutput()
        // The name is said "Bay-lore" (the user's pronunciation); the screen keeps "Balaur"
        let spoken = text.replacingOccurrences(of: "\\bBalaur\\b", with: "Bay-lore", options: [.regularExpression, .caseInsensitive])
        let utterance = AVSpeechUtterance(string: spoken)
        utterance.preUtteranceDelay = appleStartDelay
        appleStartDelay = 0
        AudioDataPlayer.shared.startDelay = 0
        utterance.volume = quiet ? Self.quietVolume : AudioDataPlayer.normalVolume
        utterance.voice = Self.bestVoice(for: languageCode, gender: head?.preferredGender)
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate * (head?.speechRate ?? 1)
        utterance.pitchMultiplier = head?.speechPitch ?? 1
        appleSynthesizer.speak(utterance)
    }

    /// Best installed voice for the language (Premium > Enhanced > Standard), preferring the gender if one is installed
    private static func bestVoice(for code: String, gender: AVSpeechSynthesisVoiceGender? = nil) -> AVSpeechSynthesisVoice? {
        let all = AVSpeechSynthesisVoice.speechVoices().filter { $0.language == code }
        let matching = all.filter { $0.gender == gender }
        let voices = matching.isEmpty ? all : matching
        return voices.first { $0.quality == .premium }
            ?? voices.first { $0.quality == .enhanced }
            ?? matching.first
            ?? AVSpeechSynthesisVoice(language: code)
    }
}

extension SpeechManager: AVSpeechSynthesizerDelegate {
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in self.finishSpeaking() }
    }
}

/// Passes the audio buffers of the continuous recording on to the currently active recognition.
/// Called from the audio thread – hence a lock instead of the main actor.
final class RecognitionSink: @unchecked Sendable {
    private let lock = NSLock()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    /// Loudest buffer (dBFS) since the last request started – a whisper stays far below normal speech
    private var peak: Float = RecognitionSink.silence
    /// Meeting recording: every microphone buffer is also written here (the wake word keeps working)
    private var recording: AVAudioFile?
    private var recordingFailed = false

    static let silence: Float = -160

    /// A new request starts a new utterance; nil only stops feeding (the level of the last utterance stays readable)
    func set(_ request: SFSpeechAudioBufferRecognitionRequest?) {
        lock.lock()
        self.request = request
        if request != nil { peak = Self.silence }
        lock.unlock()
    }

    var peakLevel: Float {
        lock.lock()
        defer { lock.unlock() }
        return peak
    }

    func append(_ buffer: AVAudioPCMBuffer) {
        let level = Self.level(of: buffer)
        lock.lock()
        let current = request
        if current != nil { peak = max(peak, level) }
        let file = recording
        lock.unlock()
        current?.append(buffer)
        if let file {
            do {
                try file.write(from: buffer)
            } catch {
                // A route change (glasses ↔ iPhone) changes the format mid-recording – the rest is lost, say so once
                lock.lock()
                recordingFailed = true
                lock.unlock()
            }
        }
    }

    /// Start (file) or stop (nil) writing the microphone to a file; returns whether writing failed on the way
    @discardableResult
    func setRecording(_ file: AVAudioFile?) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        let failed = recordingFailed
        recording = file
        recordingFailed = false
        return failed
    }

    /// RMS level of the first channel in dBFS
    private static func level(of buffer: AVAudioPCMBuffer) -> Float {
        guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return silence }
        let count = Int(buffer.frameLength)
        var sum: Float = 0
        for index in 0..<count { sum += samples[index] * samples[index] }
        let rms = (sum / Float(count)).squareRoot()
        return rms > 0 ? 20 * log10(rms) : silence
    }
}

enum SpeechError: LocalizedError {
    case recognizerUnavailable(String)
    case inputNotReady
    case microphoneBusy

    var errorDescription: String? {
        switch self {
        case .recognizerUnavailable(let code):
            return "Speech recognition for \(code) is not available – check the language in Settings"
        case .inputNotReady:
            return "Microphone not ready yet – please tap again"
        case .microphoneBusy:
            return "Another app is using the microphone right now"
        }
    }
}
