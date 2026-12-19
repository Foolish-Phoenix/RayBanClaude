import Foundation
import AVFoundation

/// Manages the audio session for speaking and listening.
///
/// Important for Ray-Ban Meta Gen 2: the session is configured only ONCE as
/// `.playAndRecord` + Bluetooth HFP and is not switched constantly afterwards –
/// Meta advises against reconfiguring the AVAudioSession while a glasses session
/// is open (otherwise it results in “Device unavailable”).
///
/// Sharing the microphone: the session is deliberately NOT `.mixWithOthers` – a mixable session is
/// never interrupted, so the app would never learn that dictation or another app wants the microphone.
/// Instead the app gives the microphone up on an interruption and takes it back only when it is free.
final class AudioSessionManager {
    static let shared = AudioSessionManager()

    private let options: AVAudioSession.CategoryOptions = [.defaultToSpeaker, .allowBluetoothHFP, .allowBluetoothA2DP]

    /// True while this app holds an active session (between activation and deactivation/interruption).
    /// Only then may a route change move the audio – otherwise re-routing would switch AirPods to their
    /// microphone and pause someone else's music or podcast.
    private(set) var isHoldingSession = false

    private init() {
        setupNotifications()
        // Setting the category does NOT interrupt other apps (only activation does), and it lets
        // `availableInputs` list the glasses so the app can tell whether they are there.
        let session = AVAudioSession.sharedInstance()
        if session.category != .playAndRecord {
            try? session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
        }
    }

    /// "Clear voice": an answer is playing over the glasses' music link (A2DP) – the microphone is off meanwhile
    private(set) var isClearVoice = false

    /// Answers sound clean on the glasses: the music link instead of the call link. Only while nothing listens –
    /// the next listen switches back via `configureForVoiceChat`.
    func configureForClearVoice() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .spokenAudio, options: [])
        try session.setActive(true)
        isHoldingSession = true
        isClearVoice = true
    }

    /// An audiobook: the music link at full quality, no microphone (the wake word is off while a book plays)
    func configureForBook() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .spokenAudio, options: [])
        try session.setActive(true)
        isHoldingSession = true
        isClearVoice = false
    }

    /// For playing sound: keeps the clear-voice link while it is on, otherwise the voice chat session
    func configureForOutput() throws {
        if !isClearVoice { try configureForVoiceChat() }
    }

    /// The glasses are heard over their call link right now (the microphone is open)
    var isOutputOnCallLink: Bool {
        AVAudioSession.sharedInstance().currentRoute.outputs.contains { $0.portType == .bluetoothHFP }
    }

    /// Voice chat with Bluetooth microphone (glasses). Idempotent: changes nothing if already suitable.
    func configureForVoiceChat() throws {
        isClearVoice = false
        let session = AVAudioSession.sharedInstance()
        let alreadyConfigured = session.category == .playAndRecord
            && session.mode == .voiceChat
            && session.categoryOptions.isSuperset(of: options)
        if !alreadyConfigured {
            try session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
        }
        do {
            try session.setActive(true)
            isHoldingSession = true
        } catch {
            throw Self.isMicrophoneBusy(error) ? SpeechError.microphoneBusy : error
        }
        routeToBluetoothMicIfAvailable()
    }

    /// Activation failed because another app (or a call) is using the audio hardware right now,
    /// or iOS does not let a background app start recording.
    static func isMicrophoneBusy(_ error: Error) -> Bool {
        let busyCodes: [AVAudioSession.ErrorCode] = [.cannotInterruptOthers, .insufficientPriority, .cannotStartRecording, .isBusy, .siriIsRecording]
        let code = (error as NSError).code
        return busyCodes.contains { $0.rawValue == code }
    }

    /// Something else is playing or recording (music, a call, dictation) – then the app waits
    /// before taking the microphone back after an interruption without "should resume".
    var isOtherAudioActive: Bool {
        let session = AVAudioSession.sharedInstance()
        return session.isOtherAudioPlaying || session.secondaryAudioShouldBeSilencedHint
    }

    /// Order for microphone and speaker: Ray-Ban Meta → other Bluetooth headset → iPhone.
    /// With Bluetooth voice connections (HFP), the speaker automatically follows the microphone.
    func routeToBluetoothMicIfAvailable() {
        let session = AVAudioSession.sharedInstance()
        guard let inputs = session.availableInputs else { return }
        let current = session.currentRoute.inputs.first

        // 1. The glasses always take priority – also over car, AirPods & co.
        if let glasses = inputs.first(where: Self.isMetaGlasses) {
            if current?.uid != glasses.uid { setPreferred(glasses, in: session) }
            return
        }
        // 2. Otherwise another Bluetooth headset, if one is already active or available
        if let current, Self.isBluetooth(current) { return }
        if let headset = inputs.first(where: { $0.portType == .bluetoothHFP }) ?? inputs.first(where: { $0.portType == .bluetoothLE }) {
            setPreferred(headset, in: session)
            return
        }
        print("[Audio] No glasses and no Bluetooth microphone – using the iPhone")
        routeToSpeakerIfOnEarpiece()
    }

    /// With only the iPhone, the voice comes from the loudspeaker. In voice-chat mode iOS ignores
    /// `.defaultToSpeaker` and plays through the earpiece at the top, as on a phone call. Wired headphones and
    /// Bluetooth headsets are not the earpiece, so they keep the voice; iOS drops the override when one connects.
    func routeToSpeakerIfOnEarpiece() {
        let session = AVAudioSession.sharedInstance()
        guard session.category == .playAndRecord,
              session.currentRoute.outputs.contains(where: { $0.portType == .builtInReceiver }) else { return }
        do {
            try session.overrideOutputAudioPort(.speaker)
        } catch {
            print("[Audio] Switching to the loudspeaker failed: \(error)")
        }
    }

    private func setPreferred(_ input: AVAudioSessionPortDescription, in session: AVAudioSession) {
        do {
            try session.setPreferredInput(input)
            print("[Audio] Microphone and speaker: \(input.portName)")
        } catch {
            print("[Audio] Switching to \(input.portName) failed: \(error)")
        }
    }

    private static func isBluetooth(_ port: AVAudioSessionPortDescription) -> Bool {
        port.portType == .bluetoothHFP || port.portType == .bluetoothLE
    }

    /// Ray-Ban Meta / Oakley Meta is recognized by the Bluetooth device name
    static func isMetaGlasses(_ port: AVAudioSessionPortDescription) -> Bool {
        guard isBluetooth(port) else { return false }
        return hasMetaName(port)
    }

    private static func hasMetaName(_ port: AVAudioSessionPortDescription) -> Bool {
        let name = port.portName.lowercased()
        return ["ray-ban", "rayban", "ray ban", "meta", "oakley"].contains { name.contains($0) }
    }

    /// Are Ray-Ban Meta glasses connected over Bluetooth right now (in use or available)?
    var isGlassesAvailable: Bool {
        let session = AVAudioSession.sharedInstance()
        return (session.availableInputs ?? []).contains(where: Self.isMetaGlasses)
            || session.currentRoute.inputs.contains(where: Self.isMetaGlasses)
            // During a clear-voice answer the glasses are a music output, not a microphone
            || (isClearVoice && session.currentRoute.outputs.contains { $0.portType == .bluetoothA2DP && Self.hasMetaName($0) })
    }

    /// Is any Bluetooth headset with a microphone connected (AirPods, earbuds, the glasses, a car)?
    var isHeadsetAvailable: Bool {
        let session = AVAudioSession.sharedInstance()
        return (session.availableInputs ?? []).contains(where: Self.isBluetooth)
            || session.currentRoute.inputs.contains(where: Self.isBluetooth)
            // During a clear-voice answer the headset is a music output, not a microphone
            || (isClearVoice && session.currentRoute.outputs.contains { $0.portType == .bluetoothA2DP })
    }

    var isBluetoothInputActive: Bool {
        AVAudioSession.sharedInstance().currentRoute.inputs.contains(where: Self.isBluetooth)
    }

    /// For display: what are the microphone and voice currently routed through?
    var currentRouteLabel: String {
        let route = AVAudioSession.sharedInstance().currentRoute
        guard let input = route.inputs.first else { return "–" }
        if Self.isMetaGlasses(input) { return "Glasses (\(input.portName))" }
        return Self.isBluetooth(input) ? input.portName : "iPhone"
    }

    func deactivate() {
        isHoldingSession = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func setupNotifications() {
        NotificationCenter.default.addObserver(
            self, selector: #selector(handleInterruption),
            name: AVAudioSession.interruptionNotification, object: nil
        )
        NotificationCenter.default.addObserver(
            self, selector: #selector(handleRouteChange),
            name: AVAudioSession.routeChangeNotification, object: nil
        )
        NotificationCenter.default.addObserver(
            self, selector: #selector(handleMediaServicesReset),
            name: AVAudioSession.mediaServicesWereResetNotification, object: nil
        )
    }

    /// The audio daemon crashed and restarted: every audio object is invalid and must be set up again.
    @objc private func handleMediaServicesReset(notification: Notification) {
        NotificationCenter.default.post(name: .audioMediaServicesReset, object: nil)
    }

    @objc private func handleRouteChange(notification: Notification) {
        guard let raw = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              let reason = AVAudioSession.RouteChangeReason(rawValue: raw) else { return }
        // Glasses put on or taken off: the view model decides whether to listen for the wake word
        if reason == .newDeviceAvailable || reason == .oldDeviceUnavailable {
            NotificationCenter.default.post(name: .audioDevicesChanged, object: nil)
        }
        // Glasses (back) or route changed externally → take the glasses back, but only while the app is
        // using the audio itself – never touch the route of another app's music.
        guard isHoldingSession, !isClearVoice else { return }
        // A headset taken off: the voice would fall back to the earpiece – the loudspeaker takes it.
        // A category change too: leaving an audiobook (or clear voice) for voice chat moves the voice to the earpiece
        // only after `configureForVoiceChat` has looked at the route, so the loudspeaker check must run again here.
        if reason == .newDeviceAvailable || reason == .oldDeviceUnavailable || reason == .override
            || reason == .routeConfigurationChange || reason == .categoryChange {
            routeToBluetoothMicIfAvailable()
        }
    }

    @objc private func handleInterruption(notification: Notification) {
        guard let raw = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        switch type {
        case .began:
            isHoldingSession = false
            NotificationCenter.default.post(name: .audioInterruptionBegan, object: nil)
        case .ended:
            // Do NOT reactivate here – the view model decides when the microphone is free again (with backoff)
            let optionsRaw = notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            let shouldResume = AVAudioSession.InterruptionOptions(rawValue: optionsRaw).contains(.shouldResume)
            NotificationCenter.default.post(name: .audioInterruptionEnded, object: nil,
                                            userInfo: [Self.shouldResumeKey: shouldResume])
        @unknown default:
            break
        }
    }
}

extension AudioSessionManager {
    /// userInfo key of `.audioInterruptionEnded` (Bool)
    static let shouldResumeKey = "shouldResume"
}

extension Notification.Name {
    static let audioInterruptionBegan = Notification.Name("audioInterruptionBegan")
    static let audioInterruptionEnded = Notification.Name("audioInterruptionEnded")
    static let audioMediaServicesReset = Notification.Name("audioMediaServicesReset")
    /// A Bluetooth device (e.g. the glasses) appeared or went away
    static let audioDevicesChanged = Notification.Name("audioDevicesChanged")
}
