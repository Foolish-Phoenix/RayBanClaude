import Foundation
import Network

/// Connection to the PC:
/// - Channel mode: WebSocket to the Claude Code session (all MCP tools and skills, free with a subscription)
/// - Gateway mode: REST to the standalone gateway server (Anthropic API key)
///
/// The PC can have two addresses: the one on the home Wi-Fi and – for on the go – its Tailscale address.
/// The app tries them in order (without Wi-Fi, only Tailscale) and sticks with the one that responds.
@MainActor
final class ClaudeBridge: NSObject, ObservableObject {
    enum ConnectionState: Equatable {
        case disconnected
        case connecting
        case connected
        case failed(String)
    }

    @Published private(set) var state: ConnectionState = .disconnected
    /// Connected via the on-the-go address (Tailscale) instead of the home Wi-Fi
    @Published private(set) var isRemote = false
    var isConnected: Bool { state == .connected }

    // MARK: Callbacks to the ViewModel

    struct Reply {
        let id: String
        let text: String
        let audioPath: String?
        /// The voice audio itself (MP3), when the PC sent it inside the reply
        let audioData: Data?
        let replyTo: String?
        let attachments: [Attachment]
        /// The head that answers (the PC decides; unknown → Sage)
        let head: Head
        /// The audio covers only the first sentence(s); the rest follows as `onAudioPart`
        var audioMore = false
        /// Short title of what was photographed – becomes the gallery photo's caption
        var caption: String?
        /// One-tap buttons under the answer
        var actions: [ReplyAction] = []
        /// Step-by-step / shopping card; `guideDone` closes it
        var guide: GuideState?
        var guideDone = false
        /// A background job finished: chime before speaking
        var chime = false
        /// Watch mode: nothing to report – show nothing, say nothing
        var silent = false
        /// Watch mode: it happened – alert and stop watching
        var watchDone = false
        /// Council mode: one head's part – plays after the part before it
        var council = false
        /// Answer to a whispered question – played quietly
        var whisper = false
        /// The saved conversation this reply belongs to
        var conversation: String?
    }

    var onReply: ((Reply) -> Void)?
    /// Rest of a reply's voice (`audio` from the PC): its text and, if the PC could voice it, the MP3
    var onAudioPart: ((_ id: String, _ text: String, _ audio: Data?) -> Void)?
    var onEdit: ((_ id: String, _ text: String, _ head: Head?) -> Void)?
    var onAck: ((String) -> Void)?
    var onCaptureRequest: ((_ id: String, _ reason: String?) -> Void)?
    var onPermissionRequest: ((PermissionRequest) -> Void)?
    var onPermissionResolved: ((String) -> Void)?
    var onPhoneAction: ((PhoneAction) -> Void)?
    /// Claude remembered or forgot something (on the PC): op = "add" | "remove"
    var onMemory: ((_ op: String, _ items: [String]) -> Void)?
    var onServerError: ((String) -> Void)?
    /// Start of the server's answer to a message type it does not know
    private static let unknownTypePrefix = "Unknown message type"

    /// Code mode: one project changed on the server (`code_sync`)
    var onCodeSync: ((CodeStore.CodeManifest) -> Void)?
    /// Code mode: every project on the server (answer to `requestCodeProjects`)
    var onCodeProjects: (([CodeStore.CodeManifest]) -> Void)?

    /// Code conversations: a new message in a project's conversation, with its voice when it is read aloud
    var onCodePost: ((_ project: String, _ entry: CodeEntry, _ audio: Data?) -> Void)?
    /// A project's whole conversation (asked for, or after condensing)
    var onCodeThread: ((_ project: String, _ entries: [CodeEntry]) -> Void)?
    /// Saved conversations: the whole list, one conversation's messages, one row changed
    var onConversations: (([ConversationMeta]) -> Void)?
    var onConversationThread: ((_ id: String, _ turns: [ConversationTurn]) -> Void)?
    var onConversationUpdate: ((ConversationMeta) -> Void)?
    /// An opened archive of a condensed conversation
    var onCodeArchive: ((_ project: String, _ archive: String, _ entries: [CodeEntry]) -> Void)?
    /// Kinds of Code messages the PC voices (Settings → Code); sent with every ping
    var codeSpeak: [String] = ["done", "needs_you"] {
        didSet {
            guard codeSpeak != oldValue, state == .connected else { return }
            Task { try? await self.sendJSON(["type": "ping", "recording": self.isRecordingMeeting, "code_speak": self.codeSpeak]) }
        }
    }

    /// Audiobooks on the server: the list (and whether this server can make them)
    var onBooks: ((_ books: [Audiobook], _ available: Bool, _ reason: String?) -> Void)?
    /// One book changed; `ready` = its first chapter just became playable
    var onBookUpdate: ((_ book: Audiobook, _ ready: Bool) -> Void)?
    /// "Check for new books": ids added, how many were already there, or a plain error
    var onBooksCheckResult: ((_ added: [String], _ skipped: Int, _ error: String?) -> Void)?

    /// Notes on the server (answer to `requestNotes`)
    var onNotes: (([NoteInfo]) -> Void)?
    /// "Send this to the server": the photo was saved (or not)
    var onPhotoSaved: ((_ ok: Bool, _ message: String) -> Void)?
    /// "One sec." clips in each head's voice (mp3), made by the PC's local voice server
    var onFillers: (([Head: [Data]]) -> Void)?
    /// The heads' names as set in the dashboard
    @Published private(set) var headNames: [Head: String] = [:]
    /// Which code the PC's server runs ("47766c8 · 2026-12-12"), nil for an older server – shown in Settings → About
    @Published private(set) var serverBuild: String?
    var onConnected: (() -> Void)?
    /// A meeting is being recorded: the PC then keeps Claude's conversation even after an hour of quiet
    var isRecordingMeeting = false {
        didSet {
            guard isRecordingMeeting != oldValue, state == .connected else { return }
            Task { try? await self.sendJSON(["type": "ping", "recording": self.isRecordingMeeting, "code_speak": self.codeSpeak]) }
        }
    }
    var onDisconnected: (() -> Void)?

    private var config: ClaudeConfig
    private var urlSession: URLSession?
    private var webSocket: URLSessionWebSocketTask?
    private var conversationId: String?
    private var reconnectAttempts = 0
    private var reconnectWork: DispatchWorkItem?
    private var isManualDisconnect = false
    /// Set on 401/429 – then do not reconnect endlessly, leave the message in place
    private var authFailure: String?
    private var pingTimer: Timer?
    private let maxReconnectAttempts = 8

    /// Address currently being connected to or connected with
    private var activeHost = ""
    /// Addresses of the current round not yet tried
    private var hostQueue: [String] = []
    /// Does the iPhone currently have Wi-Fi (or a cable)? Without Wi-Fi the PC at home is only reachable via Tailscale.
    private var onLocalNetwork = true
    private var networkReachable = true
    private let pathMonitor = NWPathMonitor()

    init(config: ClaudeConfig) {
        self.config = config
        super.init()
        pathMonitor.pathUpdateHandler = { [weak self] path in
            let local = path.usesInterfaceType(.wifi) || path.usesInterfaceType(.wiredEthernet)
                || path.availableInterfaces.contains { $0.type == .wifi || $0.type == .wiredEthernet }
            let reachable = path.status == .satisfied
            Task { @MainActor [weak self] in self?.networkChanged(local: local, reachable: reachable) }
        }
        pathMonitor.start(queue: .main)
    }

    /// Settings with the address currently in use
    private var activeConfig: ClaudeConfig { config.using(host: activeHost) }

    /// Order of addresses: at home Wi-Fi first, then Tailscale; on mobile data only Tailscale.
    private var candidateHosts: [String] {
        let lan = config.gatewayHost.trimmingCharacters(in: .whitespacesAndNewlines)
        let remote = config.remoteHost.trimmingCharacters(in: .whitespacesAndNewlines)
        guard config.hasRemoteHost else { return [lan] }
        return onLocalNetwork ? [lan, remote] : [remote]
    }

    /// Network changed (Wi-Fi ↔ mobile data, Tailscale on): retry a connection that was given up.
    private func networkChanged(local: Bool, reachable: Bool) {
        let changed = local != onLocalNetwork || reachable != networkReachable
        onLocalNetwork = local
        networkReachable = reachable
        guard changed, reachable, !isManualDisconnect, authFailure == nil, config.connectionMode.usesPC else { return }
        // Wi-Fi gone but still connected via the home address → the connection is dead: go straight to Tailscale
        if state == .connected, !isRemote, !local, config.hasRemoteHost, config.connectionMode == .channel {
            closeSocket()
            hostQueue.removeAll()
            state = .connecting
            openWebSocket()
            return
        }
        guard case .failed = state else { return }
        reconnectAttempts = 0
        reconnectWork?.cancel()
        reconnectWork = nil
        hostQueue.removeAll()
        Task { await connect() }
    }

    func updateConfig(_ config: ClaudeConfig) {
        let needsReconnect = config.gatewayHost != self.config.gatewayHost
            || config.remoteHost != self.config.remoteHost
            || config.gatewayPort != self.config.gatewayPort
            || config.channelToken != self.config.channelToken
            || config.connectionMode != self.config.connectionMode
        self.config = config
        if needsReconnect && state != .disconnected { disconnect() }
    }

    // MARK: - Connecting

    func connect() async {
        isManualDisconnect = false
        reconnectAttempts = 0
        hostQueue.removeAll()
        switch config.connectionMode {
        case .channel: openWebSocket()
        case .gateway: await connectGateway()
        case .direct: state = .disconnected // without a PC – no connection needed
        }
    }

    func disconnect() {
        isManualDisconnect = true
        reconnectWork?.cancel()
        reconnectWork = nil
        closeSocket()
        hostQueue.removeAll()
        isRemote = false
        state = .disconnected
        onDisconnected?()
    }

    private func openWebSocket() {
        // New round: all addresses in the current order
        if hostQueue.isEmpty { hostQueue = candidateHosts }
        activeHost = hostQueue.removeFirst()
        guard let wsURL = activeConfig.wsURL else {
            state = .failed("PC address missing – scan the QR code in the dashboard")
            return
        }
        guard !config.channelToken.isEmpty else {
            state = .failed("Token missing – scan the QR code in the dashboard")
            return
        }
        closeSocket()
        authFailure = nil
        state = .connecting
        // Release the old session – previously sessions with their delegate stuck around on every reconnect
        let session = URLSession(configuration: .default, delegate: self, delegateQueue: .main)
        urlSession = session
        var request = URLRequest(url: wsURL)
        request.setValue("Bearer \(config.channelToken)", forHTTPHeaderField: "Authorization")
        // Keep it short: if the PC is not at this address, the next one is tried right away
        request.timeoutInterval = 6
        let task = session.webSocketTask(with: request)
        task.maximumMessageSize = 16 * 1024 * 1024
        webSocket = task
        task.resume()
        receive(on: task)
    }

    private func closeSocket() {
        pingTimer?.invalidate()
        pingTimer = nil
        webSocket?.cancel(with: .goingAway, reason: nil)
        webSocket = nil
        urlSession?.invalidateAndCancel()
        urlSession = nil
    }

    private func connectGateway() async {
        state = .connecting
        var lastError: Error = BridgeError.notConfigured
        for host in candidateHosts {
            activeHost = host
            do {
                try await checkAuthorized()
                isRemote = host != config.gatewayHost
                state = .connected
                onConnected?()
                return
            } catch {
                lastError = error
            }
        }
        isRemote = false
        state = .failed(lastError.localizedDescription)
    }

    // MARK: - Receiving

    private func receive(on task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            Task { @MainActor [weak self] in
                guard let self, task === self.webSocket else { return } // ignore stale connection
                switch result {
                case .success(.string(let text)):
                    self.handle(text)
                    self.receive(on: task)
                case .success(.data(let data)):
                    self.handle(String(decoding: data, as: UTF8.self))
                    self.receive(on: task)
                case .success:
                    self.receive(on: task)
                case .failure(let error):
                    print("[Connection] Receive ended: \(error.localizedDescription)")
                    self.connectionLost()
                }
            }
        }
    }

    private func handle(_ text: String) {
        guard let data = text.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = json["type"] as? String else { return }

        switch type {
        case "status":
            if json["status"] as? String == "connected" {
                isRemote = activeHost != config.gatewayHost.trimmingCharacters(in: .whitespacesAndNewlines)
                let names = json["head_names"] as? [String: String] ?? [:]
                serverBuild = json["server_build"] as? String
                headNames = Dictionary(uniqueKeysWithValues: Head.allCases.compactMap { head in
                    names[head.rawValue].map { (head, $0) }
                })
                hostQueue.removeAll()
                state = .connected
                reconnectAttempts = 0
                startPingTimer()
                // Tell the PC this app plays a reply's voice in parts (faster start)
                Task { try? await self.sendJSON(["type": "ping", "audio_chunks": true, "recording": self.isRecordingMeeting, "code_speak": self.codeSpeak]) }
                onConnected?()
            }
        case "ack":
            if let id = json["id"] as? String { onAck?(id) }
        case "reply":
            let files = (json["files"] as? [[String: Any]] ?? []).compactMap { f -> Attachment? in
                guard let name = f["name"] as? String, let url = f["url"] as? String else { return nil }
                return Attachment(name: name, path: url)
            }
            let guide = json["guide"] as? [String: Any]
            onReply?(Reply(
                id: json["id"] as? String ?? UUID().uuidString,
                text: json["text"] as? String ?? "",
                audioPath: json["audio_url"] as? String,
                audioData: (json["audio_b64"] as? String).flatMap { Data(base64Encoded: $0) },
                replyTo: json["reply_to"] as? String,
                attachments: files,
                head: Head(wire: json["head"] as? String),
                audioMore: json["audio_more"] as? Bool ?? false,
                caption: json["caption"] as? String,
                actions: (json["actions"] as? [[String: Any]] ?? []).compactMap(ReplyAction.init(json:)),
                guide: guide.flatMap(GuideState.init(json:)),
                guideDone: guide.map(GuideState.isDone) ?? false,
                chime: json["chime"] as? Bool ?? false,
                silent: json["silent"] as? Bool ?? false,
                watchDone: json["watch_done"] as? Bool ?? false,
                council: json["council"] as? Bool ?? false,
                whisper: json["whisper"] as? Bool ?? false,
                conversation: json["conversation"] as? String
            ))
        case "conversations":
            if let list = Self.decode([ConversationMeta].self, json["conversations"]) { onConversations?(list) }
        case "conversation_thread":
            if let id = json["id"] as? String, let turns = Self.decode([ConversationTurn].self, json["entries"]) {
                onConversationThread?(id, turns)
            }
        case "conversation_update":
            if let meta = Self.decode(ConversationMeta.self, json["meta"]) { onConversationUpdate?(meta) }
        case "books":
            let list = Self.decode([Audiobook].self, json["books"]) ?? []
            onBooks?(list, json["available"] as? Bool ?? false, json["reason"] as? String)
        case "book_update":
            if let book = Self.decode(Audiobook.self, json["book"]) { onBookUpdate?(book, json["ready"] as? Bool ?? false) }
        case "books_check_result":
            onBooksCheckResult?(json["added"] as? [String] ?? [], json["skipped"] as? Int ?? 0, json["error"] as? String)
        case "notes":
            onNotes?((json["notes"] as? [[String: Any]] ?? []).compactMap(NoteInfo.init(json:)))
        case "code_sync":
            if let manifest = Self.decode(CodeStore.CodeManifest.self, json["manifest"]) { onCodeSync?(manifest) }
        case "code_projects":
            if let list = Self.decode([CodeStore.CodeManifest].self, json["projects"]) { onCodeProjects?(list) }
        case "code_post":
            if let project = json["project"] as? String, let entry = Self.decode(CodeEntry.self, json["entry"]) {
                onCodePost?(project, entry, (json["audio_b64"] as? String).flatMap { Data(base64Encoded: $0) })
            }
        case "code_thread":
            if let project = json["project"] as? String, let entries = Self.decode([CodeEntry].self, json["entries"]) {
                onCodeThread?(project, entries)
            }
        case "code_archive":
            if let project = json["project"] as? String, let archive = json["archive"] as? String,
               let entries = Self.decode([CodeEntry].self, json["entries"]) {
                onCodeArchive?(project, archive, entries)
            }
        case "photo_saved":
            onPhotoSaved?(json["ok"] as? Bool ?? false, json["message"] as? String ?? "")
        case "audio":
            guard let id = json["id"] as? String, let rest = json["text"] as? String else { return }
            onAudioPart?(id, rest, (json["audio_b64"] as? String).flatMap { Data(base64Encoded: $0) })
        case "edit":
            if let id = json["id"] as? String, let newText = json["text"] as? String { onEdit?(id, newText, (json["head"] as? String).map { Head(wire: $0) }) }
        case "capture_request":
            if let id = json["id"] as? String { onCaptureRequest?(id, json["reason"] as? String) }
        case "permission_request":
            if let id = json["request_id"] as? String {
                onPermissionRequest?(PermissionRequest(
                    id: id,
                    toolName: json["tool_name"] as? String ?? "Tool",
                    description: json["description"] as? String ?? "",
                    inputPreview: json["input_preview"] as? String ?? ""
                ))
            }
        case "permission_resolved":
            if let id = json["request_id"] as? String { onPermissionResolved?(id) }
        case "phone_action":
            guard let id = json["id"] as? String,
                  let kind = (json["action"] as? String).flatMap(PhoneAction.Kind.init(rawValue:)) else { return }
            onPhoneAction?(PhoneAction(
                id: id, kind: kind,
                durationSeconds: json["duration_seconds"] as? Int,
                time: json["time"] as? String,
                date: json["date"] as? String,
                label: json["label"] as? String,
                contact: json["contact"] as? String,
                number: json["number"] as? String,
                text: json["text"] as? String,
                destination: json["destination"] as? String
            ))
        case "memory":
            guard let op = json["op"] as? String, let items = json["items"] as? [String] else { return }
            onMemory?(op, items)
        case "fillers":
            let clips = json["clips"] as? [String: [String]] ?? [:]
            onFillers?(Dictionary(uniqueKeysWithValues: Head.allCases.compactMap { head in
                clips[head.rawValue].map { (head, $0.compactMap { Data(base64Encoded: $0) }) }
            }))
        case "error":
            let message = json["message"] as? String ?? "Unknown server error"
            ErrorLog.shared.add(message, source: "Server")
            // An older server does not know a newer background request (e.g. the notes list) – the log is enough
            guard !message.hasPrefix(Self.unknownTypePrefix) else { return }
            onServerError?(message)
        default:
            break
        }
    }

    // MARK: - Reconnecting

    private func connectionLost() {
        let wasConnecting = state == .connecting
        closeSocket()
        if let authFailure {
            state = .failed(authFailure)
            return
        }
        guard state != .disconnected else { return }
        // PC not reachable at this address → immediately try the next one (e.g. Tailscale)
        if wasConnecting, !hostQueue.isEmpty, !isManualDisconnect {
            openWebSocket()
            return
        }
        hostQueue.removeAll()
        isRemote = false
        state = .failed(wasConnecting ? unreachableMessage : "Connection to the PC lost")
        onDisconnected?()
        scheduleReconnect()
    }

    private var unreachableMessage: String {
        if config.hasRemoteHost { return "PC not reachable – is it running, and is Tailscale on on the iPhone?" }
        return onLocalNetwork
            ? "PC not reachable – is Claude Code running with the channel?"
            : "On the go without Tailscale the PC is not reachable – see Settings"
    }

    /// Exponential backoff; the counter used to be reset on every attempt
    /// and two paths triggered reconnects in parallel.
    private func scheduleReconnect() {
        guard !isManualDisconnect, authFailure == nil, config.connectionMode == .channel, reconnectWork == nil else { return }
        guard reconnectAttempts < maxReconnectAttempts else {
            state = .failed(unreachableMessage) // A network change starts a new attempt
            return
        }
        reconnectAttempts += 1
        let delay = min(pow(2.0, Double(reconnectAttempts - 1)), 30.0)
        let work = DispatchWorkItem { [weak self] in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.reconnectWork = nil
                guard !self.isManualDisconnect, self.authFailure == nil else { return }
                self.openWebSocket()
            }
        }
        reconnectWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    private func startPingTimer() {
        pingTimer?.invalidate()
        pingTimer = Timer.scheduledTimer(withTimeInterval: 25, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let socket = self?.webSocket else { return }
                socket.sendPing { error in
                    guard let error else { return }
                    print("[Connection] Ping failed: \(error.localizedDescription)")
                    // Don't leave a dead connection standing (e.g. tunnel gone)
                    Task { @MainActor [weak self] in
                        guard let self, socket === self.webSocket else { return }
                        self.connectionLost()
                    }
                }
            }
        }
    }

    // MARK: - Sending (channel)

    struct Outgoing {
        let id: String
        let text: String
        let source: FrameSourceType
        let mode: VisionMode
        var image: Data?
        var inReplyTo: String?
        /// A head the user named ("Hey Atlas") – the PC must answer as this head
        var head: Head?
        /// Pin & Compare: the pinned "before" photo
        var referenceImage: Data?
        /// Sharp crop of small text in the photo
        var cropImage: Data?
        /// Code conversations: the "Needs you" question this message answers
        var codeReplyTo: String?
        /// Saved conversation this message belongs to, the user turn's id in it, the photo's Gallery file name
        var conversation: String?
        var turnId: String?
        var phonePhoto: String?
    }

    /// Wire fields of a message's saved conversation
    private func conversationFields(_ message: Outgoing) -> [(String, String)] {
        [("conversation", message.conversation), ("turn_id", message.turnId), ("phone_photo", message.phonePhoto)]
            .compactMap { key, value in value.map { (key, $0) } }
    }

    /// Extra photos of a message, with their wire names
    private func extraImages(_ message: Outgoing) -> [(String, Data)] {
        [("reference_image", message.referenceImage), ("crop_image", message.cropImage)].compactMap { name, data in
            data.map { (name, $0) }
        }
    }

    /// Sends over the WebSocket; large images via HTTP upload (avoids Base64 bloat).
    func send(_ original: Outgoing) async throws {
        guard state == .connected else { throw BridgeError.notConnected }
        // Smaller photos → faster upload and a faster first word (the text crop stays full size)
        var message = original
        message.image = message.image.map { ImageDownscaler.downscaled($0, maxEdge: ImageDownscaler.channelEdge) }
        message.referenceImage = message.referenceImage.map { ImageDownscaler.downscaled($0, maxEdge: ImageDownscaler.channelEdge) }
        let totalImageBytes = (message.image?.count ?? 0) + extraImages(message).reduce(0) { $0 + $1.1.count }
        if let image = message.image, totalImageBytes > 100_000 {
            do {
                try await upload(message, image: image)
                return
            } catch {
                print("[Connection] Upload failed, sending via WebSocket: \(error.localizedDescription)")
            }
        }
        var payload: [String: Any] = [
            "type": "message",
            "id": message.id,
            "text": message.text,
            "source": message.source.wireName,
            "mode": message.mode.name,
            "mode_prompt": message.mode.systemPrompt,
            "audio_chunks": true,
        ]
        if let image = message.image { payload["image"] = image.base64EncodedString() }
        if let reply = message.inReplyTo { payload["in_reply_to"] = reply }
        if let head = message.head { payload["head"] = head.rawValue }
        if let question = message.codeReplyTo { payload["code_reply_to"] = question }
        for (key, value) in conversationFields(message) { payload[key] = value }
        for (name, data) in extraImages(message) { payload[name] = data.base64EncodedString() }
        try await sendJSON(payload)
    }

    /// "Send this to the server": the photo goes into the server's photos folder
    func sendSavePhoto(_ image: Data, caption: String?) async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        var payload: [String: Any] = ["type": "save_photo", "id": "ios-\(UUID().uuidString.prefix(8))", "image": image.base64EncodedString()]
        if let caption { payload["caption"] = caption }
        try await sendJSON(payload)
    }

    /// Ask the server for its notes; the answer arrives as `onNotes`
    func requestNotes() async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        try await sendJSON(["type": "notes_list"])
    }

    /// Ask the server for every code project; the answer arrives as `onCodeProjects`
    func requestCodeProjects() async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        try await sendJSON(["type": "code_list"])
    }

    /// A project's conversation; the answer arrives as `onCodeThread`
    func requestCodeThread(project: String) async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        try await sendJSON(["type": "code_thread", "project": project])
    }

    // MARK: Saved conversations

    /// Every conversation's row; the answer arrives as `onConversations`
    func requestConversations() async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        try await sendJSON(["type": "conversation_list"])
    }

    /// One conversation's messages; the answer arrives as `onConversationThread`
    func requestConversationThread(id: String) async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        try await sendJSON(["type": "conversation_thread", "id": id])
    }

    func deleteConversation(id: String) async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        try await sendJSON(["type": "conversation_delete", "id": id])
    }

    /// Turns made on this iPhone; the PC adds the ones it does not have yet
    func appendConversation(id: String, turns: [ConversationTurn]) async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        let data = try JSONEncoder().encode(turns)
        let list = try JSONSerialization.jsonObject(with: data)
        try await sendJSON(["type": "conversation_append", "id": id, "turns": list])
    }

    /// The photo of one conversation turn from the PC (404 when the PC no longer has it)
    func downloadConversationPhoto(id: String, turnId: String) async throws -> Data {
        guard let url = activeConfig.conversationPhotoURL(id: id, turnId: turnId) else { throw BridgeError.notConfigured }
        let (data, response) = try await URLSession.shared.data(for: authorizedRequest(url))
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw BridgeError.http(status) }
        return data
    }

    // MARK: Audiobooks

    /// The server's books; the answer arrives as `onBooks`
    func requestBooks() async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        try await sendJSON(["type": "books_list"])
    }

    /// New PDFs from the books folder on the PC; the answer arrives as `onBooksCheckResult` (then `onBooks`)
    func checkForNewBooks() async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        try await sendJSON(["type": "books_check"])
    }

    func sendBookPosition(id: String, position: BookPosition) async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        try await sendJSON(["type": "book_position", "id": id, "chapter": position.chapter, "seconds": position.seconds, "updated": position.updated])
    }

    func retryBook(id: String) async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        try await sendJSON(["type": "book_retry", "id": id])
    }

    func deleteBook(id: String) async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        try await sendJSON(["type": "book_delete", "id": id])
    }

    /// The server takes PDFs in parts of 8 MB (its request limit is 16 MB)
    private static let bookPartBytes = 8 * 1_048_576

    /// A PDF to the server in parts; the answer is a short line for the Books tab
    func uploadBook(fileURL: URL, name: String) async throws -> String {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        let handle = try FileHandle(forReadingFrom: fileURL)
        defer { try? handle.close() }
        let size = (try? fileURL.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        let upload = String((0..<16).map { _ in "0123456789abcdef".randomElement()! })
        let parts = max(1, (size + Self.bookPartBytes - 1) / Self.bookPartBytes)
        var answer: [String: Any] = [:]
        for part in 0..<parts {
            let chunk = try handle.read(upToCount: Self.bookPartBytes) ?? Data()
            guard let url = activeConfig.bookUploadURL(upload: upload, part: part, last: part == parts - 1) else { throw BridgeError.notConfigured }
            var request = authorizedRequest(url)
            request.httpMethod = "POST"
            request.timeoutInterval = 120
            request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
            // Header values must be ASCII-safe: the name is percent-encoded if it is not
            let plain = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .-_()")
            let safeName = name.unicodeScalars.allSatisfy { $0.isASCII && $0.value >= 32 && $0 != "%" } ? name
                : name.addingPercentEncoding(withAllowedCharacters: plain) ?? "Book.pdf"
            request.setValue(safeName, forHTTPHeaderField: "X-Book-Name")
            let (data, response) = try await URLSession.shared.upload(for: request, from: chunk)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            answer = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
            guard status == 200 else {
                if let error = answer["error"] as? String { throw BookUploadError.refused(error) }
                throw BridgeError.http(status)
            }
        }
        if let error = answer["error"] as? String { throw BookUploadError.refused(error) }
        if answer["skipped"] != nil { return "\(name) is already in your books" }
        return "\(name) is being prepared – it shows up when chapter 1 can play"
    }

    /// Chapter audio from the server, with the token (AVPlayer streams it with byte ranges)
    func bookAudioRequest(id: String, chapter: Int) -> URLRequest? {
        activeConfig.bookURL(id: id, file: "audio/\(Audiobook.audioName(chapter))").map(authorizedRequest)
    }

    func bookCoverRequest(id: String) -> URLRequest? {
        activeConfig.bookURL(id: id, file: "cover.jpg").map(authorizedRequest)
    }

    /// An archive of a condensed conversation; the answer arrives as `onCodeArchive`
    func requestCodeArchive(project: String, archive: String) async throws {
        guard state == .connected, config.connectionMode == .channel else { throw BridgeError.notConnected }
        try await sendJSON(["type": "code_archive", "project": project, "archive": archive])
    }

    /// One file of a code project (phone copy), with the token
    func downloadCodeFile(project: String, path: String) async throws -> Data {
        guard let url = activeConfig.codeFileURL(project: project, path: path) else { throw BridgeError.notConfigured }
        let (data, response) = try await URLSession.shared.data(for: authorizedRequest(url))
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw BridgeError.http(status) }
        return data
    }

    /// A JSON fragment from `JSONSerialization` decoded into a Codable type
    private static func decode<T: Decodable>(_ type: T.Type, _ value: Any?) -> T? {
        guard let value, JSONSerialization.isValidJSONObject(value),
              let data = try? JSONSerialization.data(withJSONObject: value) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    /// Report the result of a phone action back to Claude
    func sendActionResult(id: String, result: ActionResult) async throws {
        try await sendJSON(["type": "action_result", "id": id, "ok": result.ok, "message": result.message])
    }

    func sendPermission(requestId: String, allow: Bool) async throws {
        try await sendJSON(["type": "permission", "request_id": requestId, "behavior": allow ? "allow" : "deny"])
    }

    /// Memory list to the PC – Claude gets it with the next message (only in the PC's memory)
    func sendMemory(_ items: [String], enabled: Bool) async throws {
        guard state == .connected, config.connectionMode == .channel else { return }
        try await sendJSON(["type": "memory_sync", "items": enabled ? items : [], "enabled": enabled])
    }

    private func sendJSON(_ payload: [String: Any]) async throws {
        guard let socket = webSocket else { throw BridgeError.notConnected }
        let data = try JSONSerialization.data(withJSONObject: payload)
        try await socket.send(.string(String(decoding: data, as: UTF8.self)))
    }

    private func upload(_ message: Outgoing, image: Data) async throws {
        guard let url = activeConfig.uploadURL else { throw BridgeError.notConfigured }
        var request = authorizedRequest(url)
        request.httpMethod = "POST"
        request.timeoutInterval = 30
        let boundary = "RayBanClaude-\(UUID().uuidString)"
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")

        var fields: [(String, String)] = [
            ("id", message.id), ("text", message.text), ("source", message.source.wireName),
            ("mode", message.mode.name), ("mode_prompt", message.mode.systemPrompt),
        ]
        if let reply = message.inReplyTo { fields.append(("in_reply_to", reply)) }
        if let head = message.head { fields.append(("head", head.rawValue)) }
        fields += conversationFields(message)

        var body = Data()
        for (key, value) in fields {
            body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(key)\"\r\n\r\n\(value)\r\n".utf8))
        }
        for (name, data) in [("image", image)] + extraImages(message) {
            body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"; filename=\"\(name).jpg\"\r\nContent-Type: image/jpeg\r\n\r\n".utf8))
            body.append(data)
            body.append(Data("\r\n".utf8))
        }
        body.append(Data("--\(boundary)--\r\n".utf8))
        request.httpBody = body

        let (_, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        // The server responds with 202 (previously only 204 was accepted)
        guard (200...299).contains(status) else { throw BridgeError.http(status) }
    }

    // MARK: - Gateway mode (REST)

    func chatREST(text: String, images: [Data]) async throws -> ChatResponse {
        guard let url = activeConfig.chatURL else { throw BridgeError.notConfigured }
        var request = authorizedRequest(url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 120
        request.httpBody = try JSONEncoder().encode(ChatRequest(
            text: text, images: images.map { $0.base64EncodedString() }, conversation_id: conversationId
        ))
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw BridgeError.http(status) }
        let chat = try JSONDecoder().decode(ChatResponse.self, from: data)
        conversationId = chat.conversation_id
        return chat
    }

    func resetConversation() {
        conversationId = nil
    }

    // MARK: - Helpers

    /// Request with token – as Bearer for the channel, additionally as X-Gateway-Key for the gateway.
    func authorizedRequest(_ url: URL) -> URLRequest {
        var request = URLRequest(url: url)
        request.setValue("Bearer \(config.channelToken)", forHTTPHeaderField: "Authorization")
        request.setValue(config.channelToken, forHTTPHeaderField: "X-Gateway-Key")
        return request
    }

    func fileRequest(_ path: String) -> URLRequest? {
        activeConfig.fileURL(path).map(authorizedRequest)
    }

    /// Checks reachability AND token (the public /health endpoint alone is not enough for that).
    func checkAuthorized() async throws {
        guard let url = activeConfig.authCheckURL else { throw BridgeError.notConfigured }
        var request = authorizedRequest(url)
        request.timeoutInterval = 8
        let (_, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw BridgeError.http(status) }
    }
}

// MARK: - WebSocket delegate

extension ClaudeBridge: URLSessionWebSocketDelegate {
    nonisolated func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask,
                                didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        Task { @MainActor [weak self] in
            guard let self, webSocketTask === self.webSocket else { return }
            self.connectionLost()
        }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let response = task.response as? HTTPURLResponse, response.statusCode == 401 || response.statusCode == 429 else { return }
        let status = response.statusCode
        Task { @MainActor [weak self] in
            guard let self else { return }
            let message = BridgeError.http(status).localizedDescription
            self.authFailure = message // wrong token: don't retry endlessly
            self.reconnectWork?.cancel()
            self.reconnectWork = nil
            self.state = .failed(message)
        }
    }
}

/// The server refused a book (its own plain sentence, e.g. "Only PDF books")
enum BookUploadError: LocalizedError {
    case refused(String)

    var errorDescription: String? {
        switch self {
        case .refused(let message): return message
        }
    }
}

enum BridgeError: LocalizedError {
    case notConnected
    case notConfigured
    case http(Int)

    var errorDescription: String? {
        switch self {
        case .notConnected: return "Not connected to the PC"
        case .notConfigured: return "PC address missing – scan the QR code in the dashboard"
        case .http(401): return "Wrong token – rescan the QR code in the dashboard"
        case .http(429): return "Too many failed attempts – wait 15 minutes"
        case .http(503): return "Claude is currently overloaded – try again in a moment"
        case .http(let code): return "PC responded with error \(code)"
        }
    }
}
