import Foundation

/// How the app talks to Claude.
enum ConnectionMode: String, Codable, CaseIterable, Identifiable {
    /// Claude Code + Channel on the PC – free with the Claude subscription, all MCP tools and skills
    case channel
    /// Standalone gateway server on the PC with an Anthropic API key (pay per use)
    case gateway
    /// No PC: the iPhone calls the Claude API directly (your own API key, pay per question)
    case direct

    var id: String { rawValue }

    var label: String {
        switch self {
        case .channel: return "PC: Claude Code (free)"
        case .gateway: return "PC: Gateway (API-Key)"
        case .direct: return "No PC (API key)"
        }
    }

    var usesPC: Bool { self != .direct }
}

struct ClaudeConfig: Codable, Equatable {
    var gatewayHost: String = ""
    /// PC address for when you are away (Tailscale) – the app tries it when the home Wi-Fi is not available
    var remoteHost: String = ""
    var gatewayPort: Int = ClaudeConfig.defaultPort
    var connectionMode: ConnectionMode = .channel
    var videoFrameInterval: TimeInterval = 1.0
    var videoJPEGQuality: Double = 0.85
    var speechPauseThreshold: TimeInterval = 1.0
    /// Settings written before the 1.0 s default kept the old 1.5 s; moved to 1.0 s once (`pauseDefaultUpdated`)
    var pauseDefaultUpdated: Bool = true
    static let oldDefaultPause: TimeInterval = 1.5
    var elevenLabsVoiceId: String = "XB0fDUnXU5powFXDhCwa" // Charlotte (multilingual)
    /// Language for speech recognition and voice, e.g. "de-DE"
    var speechLanguage: String = ClaudeConfig.defaultLanguage
    /// Automatically listen again after Claude's reply (hands-free with the glasses)
    var autoListen: Bool = true
    /// Wake word "Hey Balaur" – the app waits hands-free for you
    var wakeWordEnabled: Bool = true
    /// No PC: model for the direct Claude API
    var directModel: String = DirectClaudeClient.defaultModel
    /// PC unreachable → automatically ask directly (only with an API key)
    var directFallback: Bool = true
    /// Web search in direct mode (weather, opening hours …; costs extra per search)
    var webSearchEnabled: Bool = true
    /// Memory: Claude remembers what you tell it about yourself (stored only on this iPhone)
    var memoryEnabled: Bool = true
    /// Pocket mode: listen for "Hey Balaur" even when the iPhone is locked (like Meta AI)
    var listenWhenLocked: Bool = true
    /// Don't auto-lock the display while the app is open (uses more battery)
    var keepScreenOn: Bool = false
    /// Glasses gestures: double tap = listen, capture button = "What do you see?" (keeps the session open).
    /// Off by default – experimental until tested on real glasses.
    var glassesGestures: Bool = false
    /// Say "stop" (or "Hey Balaur …") while an answer is being read out → it stops at once
    var stopByVoice: Bool = false
    /// Answers play over the glasses' music link – no call-link static, but no "stop" by voice while one plays
    var clearVoice: Bool = true
    /// Where "Hey Balaur" listens: only with the glasses (default), with any Bluetooth headset, or always
    var wakeWordDevices: WakeWordDevices = .glassesOnly
    /// Calls and texts through the user's Shortcuts "Balaur Call" / "Balaur Text" – no iOS pop-up, no Send tap
    var callsViaShortcuts: Bool = false
    /// A single tap on the glasses (the tap that pauses music) stops an answer
    var stopByGlassesTap: Bool = true
    /// What a double tap on the touchpad does (with gestures on)
    var doubleTapAction: GestureAction = .listen
    /// What a short press of the capture button does (with gestures on) – "gallery only" says nothing
    var captureButtonAction: GestureAction = .describe
    /// Target language of "Photo – translate the text"
    var translationLanguage: String = TranslationLanguages.fallback
    /// Show a technical line after each glasses photo (camera start, size, brightness) – for troubleshooting
    /// No longer shown (failed photos go to the error log); kept so older saved settings still load
    var showPhotoDiagnostics: Bool = false
    /// A whispered question gets a short answer played quietly
    var whisperReplies: Bool = true
    /// Click when a question is sent, shutter on a photo, soft pulse while Claude thinks, "One sec." while a photo goes out
    var soundCues: Bool = true
    /// Code conversations: which kinds of Claude's messages are read aloud (all are shown) – Settings → Code
    var codeSpeak: Set<String> = ["done", "needs_you"]
    /// "Read this" is read by the iPhone itself (about half a second) even with Claude reachable – Claude reads fancy
    /// fonts and handwriting better
    var fastReadAloud: Bool = false
    /// Conversations: how long the phone keeps a conversation's messages after it was last used (then only its row stays)
    var conversationKeep: ConversationKeep = .week

    // Secrets are stored in the Keychain, not in UserDefaults
    var channelToken: String = ""
    var elevenLabsAPIKey: String = ""
    var anthropicAPIKey: String = ""

    /// Direct mode usable? (API key present)
    var hasDirectKey: Bool { anthropicAPIKey.hasPrefix("sk-ant-") && anthropicAPIKey.count >= 20 }

    static let defaultPort = 18790
    static let supportedLanguages: [(code: String, name: String)] = [
        ("de-DE", "Deutsch"), ("de-AT", "Deutsch (Österreich)"), ("de-CH", "Deutsch (Schweiz)"),
        ("en-US", "English (US)"), ("en-GB", "English (UK)"), ("fr-FR", "French"),
        ("es-MX", "Spanish (Mexico)"), ("es-US", "Spanish (US)"), ("es-ES", "Spanish (Spain)"),("it-IT", "Italian"), ("tr-TR", "Turkish"), ("pl-PL", "Polish"),
    ]

    static var defaultLanguage: String {
        let preferred = Locale.preferredLanguages.first ?? "en-US"
        return supportedLanguages.first { preferred.hasPrefix($0.code) }?.code
            ?? supportedLanguages.first { preferred.hasPrefix(String($0.code.prefix(2))) }?.code
            ?? "en-US"
    }

    private enum CodingKeys: String, CodingKey {
        case gatewayHost, remoteHost, gatewayPort, connectionMode, videoFrameInterval, videoJPEGQuality
        case speechPauseThreshold, pauseDefaultUpdated, elevenLabsVoiceId, speechLanguage, autoListen, wakeWordEnabled
        case directModel, directFallback, webSearchEnabled, memoryEnabled, listenWhenLocked, keepScreenOn
        case glassesGestures, stopByVoice, stopByGlassesTap, clearVoice, callsViaShortcuts, wakeWordDevices
        case doubleTapAction, captureButtonAction, translationLanguage, showPhotoDiagnostics, whisperReplies, soundCues, fastReadAloud
        case codeSpeak, conversationKeep
    }

    var isConfigured: Bool { baseURL != nil && !channelToken.isEmpty }

    // MARK: - URLs (never force-unwrapped – invalid input must not crash)

    private func url(scheme: String, path: String) -> URL? {
        let host = gatewayHost.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !host.isEmpty, (1...65535).contains(gatewayPort) else { return nil }
        var comps = URLComponents()
        comps.scheme = scheme
        comps.host = host
        comps.port = gatewayPort
        comps.path = path
        return comps.url
    }

    var baseURL: URL? { url(scheme: "http", path: "") }
    var wsURL: URL? { url(scheme: "ws", path: "/ws") }
    var chatURL: URL? { url(scheme: "http", path: "/chat") }
    var healthURL: URL? { url(scheme: "http", path: "/health") }
    var uploadURL: URL? { url(scheme: "http", path: "/upload") }
    /// Endpoint that requires a valid token – used to test pairing
    var authCheckURL: URL? {
        url(scheme: "http", path: connectionMode == .channel ? "/api/status" : "/health/details")
    }

    func fileURL(_ path: String) -> URL? {
        guard path.hasPrefix("/files/") else { return nil }
        return url(scheme: "http", path: path)
    }

    /// A file of a code project: /code/<project>/<path>, each segment percent-encoded ("hero 1.png" → "hero%201.png")
    func codeFileURL(project: String, path: String) -> URL? {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/?#;")
        let segments = ([project] + path.split(separator: "/").map(String.init))
            .compactMap { $0.addingPercentEncoding(withAllowedCharacters: allowed) }
        guard var comps = url(scheme: "http", path: "").flatMap({ URLComponents(url: $0, resolvingAgainstBaseURL: false) }) else { return nil }
        comps.percentEncodedPath = "/code/" + segments.joined(separator: "/")
        return comps.url
    }

    /// The photo of a saved conversation's turn: /conversation-photo/<id>/<turn> (both ids are plain letters, digits and "-")
    func conversationPhotoURL(id: String, turnId: String) -> URL? {
        let safe = { (part: String) in part.range(of: #"^[a-z0-9-]{1,40}$"#, options: .regularExpression) != nil }
        guard safe(id), safe(turnId) else { return nil }
        return url(scheme: "http", path: "/conversation-photo/\(id)/\(turnId)")
    }

    /// An audiobook file: /books/<id>/cover.jpg or /books/<id>/audio/NNN.mp3 (only these shapes)
    func bookURL(id: String, file: String) -> URL? {
        guard id.range(of: #"^b-[0-9a-f]{12}$"#, options: .regularExpression) != nil,
              file == "cover.jpg" || file.range(of: #"^audio/\d{3}\.mp3$"#, options: .regularExpression) != nil else { return nil }
        return url(scheme: "http", path: "/books/\(id)/\(file)")
    }

    /// One part of a PDF going up: /books/upload?upload=<16 hex>&part=<n>[&last=1]
    func bookUploadURL(upload: String, part: Int, last: Bool) -> URL? {
        guard var comps = url(scheme: "http", path: "/books/upload").flatMap({ URLComponents(url: $0, resolvingAgainstBaseURL: false) }) else { return nil }
        comps.queryItems = [URLQueryItem(name: "upload", value: upload), URLQueryItem(name: "part", value: String(part))]
            + (last ? [URLQueryItem(name: "last", value: "1")] : [])
        return comps.url
    }

    /// The same settings, but with a different PC address (Wi-Fi or Tailscale)
    func using(host: String) -> ClaudeConfig {
        guard !host.isEmpty else { return self }
        var copy = self
        copy.gatewayHost = host
        return copy
    }

    /// Is a second address (Tailscale) stored for when you are away?
    var hasRemoteHost: Bool {
        let remote = remoteHost.trimmingCharacters(in: .whitespacesAndNewlines)
        return !remote.isEmpty && remote != gatewayHost.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: - Saving / Loading

    private static let storageKey = "RayBanClaudeConfig"

    func save() {
        if let data = try? JSONEncoder().encode(self) {
            UserDefaults.standard.set(data, forKey: Self.storageKey)
        }
        KeychainStore.set(channelToken, for: .channelToken)
        KeychainStore.set(elevenLabsAPIKey, for: .elevenLabsAPIKey)
        KeychainStore.set(anthropicAPIKey, for: .anthropicAPIKey)
    }

    static func load() -> ClaudeConfig {
        var config = UserDefaults.standard.data(forKey: storageKey)
            .flatMap { try? JSONDecoder().decode(ClaudeConfig.self, from: $0) } ?? ClaudeConfig()
        config.channelToken = KeychainStore.get(.channelToken)
        config.elevenLabsAPIKey = KeychainStore.get(.elevenLabsAPIKey)
        config.anthropicAPIKey = KeychainStore.get(.anthropicAPIKey)
        return config
    }
}

extension ClaudeConfig {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let defaults = ClaudeConfig()
        gatewayHost = try c.decodeIfPresent(String.self, forKey: .gatewayHost) ?? defaults.gatewayHost
        remoteHost = try c.decodeIfPresent(String.self, forKey: .remoteHost) ?? defaults.remoteHost
        gatewayPort = try c.decodeIfPresent(Int.self, forKey: .gatewayPort) ?? defaults.gatewayPort
        connectionMode = try c.decodeIfPresent(ConnectionMode.self, forKey: .connectionMode) ?? defaults.connectionMode
        videoFrameInterval = try c.decodeIfPresent(TimeInterval.self, forKey: .videoFrameInterval) ?? defaults.videoFrameInterval
        videoJPEGQuality = try c.decodeIfPresent(Double.self, forKey: .videoJPEGQuality) ?? defaults.videoJPEGQuality
        speechPauseThreshold = try c.decodeIfPresent(TimeInterval.self, forKey: .speechPauseThreshold) ?? defaults.speechPauseThreshold
        // Saved before build 32: the old default 1.5 s becomes the new 1.0 s once; a value the user picked stays
        if try c.decodeIfPresent(Bool.self, forKey: .pauseDefaultUpdated) != true, speechPauseThreshold == Self.oldDefaultPause {
            speechPauseThreshold = defaults.speechPauseThreshold
        }
        pauseDefaultUpdated = true
        elevenLabsVoiceId = try c.decodeIfPresent(String.self, forKey: .elevenLabsVoiceId) ?? defaults.elevenLabsVoiceId
        speechLanguage = try c.decodeIfPresent(String.self, forKey: .speechLanguage) ?? defaults.speechLanguage
        autoListen = try c.decodeIfPresent(Bool.self, forKey: .autoListen) ?? defaults.autoListen
        wakeWordEnabled = try c.decodeIfPresent(Bool.self, forKey: .wakeWordEnabled) ?? defaults.wakeWordEnabled
        directModel = try c.decodeIfPresent(String.self, forKey: .directModel) ?? defaults.directModel
        directFallback = try c.decodeIfPresent(Bool.self, forKey: .directFallback) ?? defaults.directFallback
        webSearchEnabled = try c.decodeIfPresent(Bool.self, forKey: .webSearchEnabled) ?? defaults.webSearchEnabled
        memoryEnabled = try c.decodeIfPresent(Bool.self, forKey: .memoryEnabled) ?? defaults.memoryEnabled
        listenWhenLocked = try c.decodeIfPresent(Bool.self, forKey: .listenWhenLocked) ?? defaults.listenWhenLocked
        keepScreenOn = try c.decodeIfPresent(Bool.self, forKey: .keepScreenOn) ?? defaults.keepScreenOn
        glassesGestures = try c.decodeIfPresent(Bool.self, forKey: .glassesGestures) ?? defaults.glassesGestures
        stopByVoice = try c.decodeIfPresent(Bool.self, forKey: .stopByVoice) ?? defaults.stopByVoice
        clearVoice = try c.decodeIfPresent(Bool.self, forKey: .clearVoice) ?? defaults.clearVoice
        callsViaShortcuts = try c.decodeIfPresent(Bool.self, forKey: .callsViaShortcuts) ?? defaults.callsViaShortcuts
        wakeWordDevices = (try? c.decodeIfPresent(WakeWordDevices.self, forKey: .wakeWordDevices)) ?? defaults.wakeWordDevices
        stopByGlassesTap = try c.decodeIfPresent(Bool.self, forKey: .stopByGlassesTap) ?? defaults.stopByGlassesTap
        // An unknown action (from a newer build) falls back instead of wiping all settings
        doubleTapAction = (try? c.decodeIfPresent(GestureAction.self, forKey: .doubleTapAction)) ?? defaults.doubleTapAction
        captureButtonAction = (try? c.decodeIfPresent(GestureAction.self, forKey: .captureButtonAction)) ?? defaults.captureButtonAction
        translationLanguage = try c.decodeIfPresent(String.self, forKey: .translationLanguage) ?? defaults.translationLanguage
        showPhotoDiagnostics = try c.decodeIfPresent(Bool.self, forKey: .showPhotoDiagnostics) ?? defaults.showPhotoDiagnostics
        whisperReplies = try c.decodeIfPresent(Bool.self, forKey: .whisperReplies) ?? defaults.whisperReplies
        soundCues = try c.decodeIfPresent(Bool.self, forKey: .soundCues) ?? defaults.soundCues
        fastReadAloud = try c.decodeIfPresent(Bool.self, forKey: .fastReadAloud) ?? defaults.fastReadAloud
        codeSpeak = (try? c.decodeIfPresent(Set<String>.self, forKey: .codeSpeak)) ?? defaults.codeSpeak
        conversationKeep = (try? c.decodeIfPresent(ConversationKeep.self, forKey: .conversationKeep)) ?? defaults.conversationKeep
    }
}

/// How long a conversation's messages stay on this iPhone after it was last used; older ones go into stasis
/// (the row stays, opening it downloads the messages from the PC again)
enum ConversationKeep: Int, Codable, CaseIterable, Identifiable {
    case day = 1, week = 7, month = 30, always = 0

    var id: Int { rawValue }

    var label: String {
        switch self {
        case .day: return "1 day"
        case .week: return "7 days"
        case .month: return "30 days"
        case .always: return "Always"
        }
    }

    /// nil = never put into stasis
    var interval: TimeInterval? { rawValue == 0 ? nil : TimeInterval(rawValue) * 24 * 60 * 60 }
}

/// Which microphones "Hey Balaur" listens through
enum WakeWordDevices: String, Codable, CaseIterable, Identifiable {
    /// Only while the Ray-Ban Meta are on – AirPods and music are left alone otherwise
    case glassesOnly
    /// The glasses or any Bluetooth headset (AirPods, earbuds, car, …)
    case anyHeadset
    /// Always – with no headset, the iPhone's own microphone
    case always

    var id: String { rawValue }

    var label: String {
        switch self {
        case .glassesOnly: return "Only with the glasses"
        case .anyHeadset: return "Glasses or any Bluetooth headset"
        case .always: return "Always (also the iPhone mic)"
        }
    }
}
