import SwiftUI
import AVFoundation

struct ContentView: View {
    @ObservedObject var viewModel: SessionViewModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var tab: AppTab = .live
    @State private var conversationsPage: ConversationsPage = .conversations
    @State private var galleryQuery = ""
    @State private var textInput = ""
    @State private var hasRequestedPermissions = false
    @State private var showQuickActions = false
    @State private var showTextInput = false
    // The head colors from Settings – read here so the Live screen redraws when one changes
    @AppStorage(HeadColors.key(for: .atlas)) private var atlasColor = ""
    @AppStorage(HeadColors.key(for: .sage)) private var sageColor = ""
    @AppStorage(HeadColors.key(for: .bella)) private var bellaColor = ""

    var body: some View {
        tabContent
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack(spacing: 4) {
                    BookMiniPlayer(viewModel: viewModel)
                    AppTabBarHost(selection: $tab, tint: headTint, conversations: viewModel.conversations)
                }
            }
            .sheet(item: messageDraftBinding) { draft in
                MessageComposeView(draft: draft) { viewModel.phoneActions.messageDraft = nil }
                    .ignoresSafeArea()
            }
            .alert("Pair with PC?", isPresented: pairingBinding) {
                Button("Pair") { viewModel.confirmPairing() }
                Button("Cancel", role: .cancel) { viewModel.pendingPairing = nil }
            } message: {
                Text(pairingMessage)
            }
            .onChange(of: viewModel.modeManager.activeMode.id) { _, _ in showQuickActionsTemporarily() }
            .onChange(of: viewModel.notice) { _, notice in hideNoticeLater(notice) }
            .onAppear {
                // Default: the iPhone may lock – the app keeps listening through the glasses (pocket mode)
                UIApplication.shared.isIdleTimerDisabled = viewModel.config.keepScreenOn
                if DemoMode.showSettings { tab = .settings }
            }
            .onChange(of: viewModel.config.keepScreenOn) { _, on in UIApplication.shared.isIdleTimerDisabled = on }
            .onChange(of: scenePhase) { _, phase in viewModel.scenePhaseChanged(phase) }
            // "Show me photos of …" (voice or the notification): open the gallery with that search
            .onChange(of: viewModel.galleryRequest) { _, request in
                guard let request else { return }
                galleryQuery = request.query
                tab = .gallery
                viewModel.galleryRequest = nil
            }
            // "Open in Balaur" on a PDF: show the Books tab with its upload
            .onChange(of: viewModel.booksRequest) { _, wanted in
                guard wanted else { return }
                tab = .books
                viewModel.booksRequest = false
            }
            .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
            .task { await requestPermissionsAndConnect() }
    }

    // MARK: - Layout

    @ViewBuilder
    private var tabContent: some View {
        switch tab {
        case .live:
            layeredContent
        case .gallery:
            GalleryView(gallery: viewModel.gallery, viewModel: viewModel, query: $galleryQuery)
        case .memory:
            MemoryTab(viewModel: viewModel)
        case .conversations:
            ConversationsTab(viewModel: viewModel, page: $conversationsPage)
        case .books:
            AudiobooksTab(viewModel: viewModel)
        case .settings:
            SettingsView(viewModel: viewModel, rayBanManager: viewModel.rayBanManager, modeManager: viewModel.modeManager,
                         embedded: true)
        }
    }

    private var layeredContent: some View {
        VStack(spacing: 0) {
            liveHeader
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 10)
            ScrollView {
                VStack(spacing: 12) {
                    if !viewModel.canTalk && !viewModel.config.isConfigured && !viewModel.config.hasDirectKey {
                        pairingHint
                    }
                    HeadSelectorCard(chosen: $viewModel.chosenHead, active: viewModel.activeHead,
                                     names: viewModel.bridge.headNames)
                    VoiceOrb(state: viewModel.state, color: headTint, title: orbTitle, subtitle: orbSubtitle,
                             transcription: viewModel.currentTranscription, restingIcon: restingNote?.icon, action: micAction)
                    cameraCard
                    expertModeSection
                    if !viewModel.phoneActions.timers.isEmpty {
                        TimersBar(timers: viewModel.phoneActions.timers) { viewModel.phoneActions.cancel($0) }
                    }
                    modeCards
                    promptCards
                    bannerStack
                    recentFeed
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 16)
            }
            .scrollIndicators(.hidden)
            if showTextInput {
                textInputBar
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            actionDock
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
        }
        .background(HUDBackdrop().ignoresSafeArea())
        .animation(.easeInOut(duration: 0.25), value: viewModel.transcript.count)
        .animation(.easeInOut(duration: 0.2), value: viewModel.state)
        .animation(.easeInOut(duration: 0.2), value: viewModel.errorMessage)
        .animation(.easeInOut(duration: 0.2), value: viewModel.pendingPermission)
        .animation(.easeInOut(duration: 0.2), value: showTextInput)
    }

    /// The color of everything on the Live screen: the head answering, else the one picked, else Sage
    private var headTint: Color {
        // Reading the stored colors makes the screen redraw when they change in Settings
        _ = (atlasColor, sageColor, bellaColor)
        return (viewModel.activeHead ?? viewModel.chosenHead ?? .fallback).color
    }

    private var tintHead: Head { viewModel.activeHead ?? viewModel.chosenHead ?? .fallback }

    private func headName(_ head: Head) -> String { viewModel.bridge.headNames[head] ?? head.name }

    // MARK: - Header

    private var liveHeader: some View {
        VStack(spacing: 10) {
            HStack(spacing: 10) {
                brandMenu
                Spacer(minLength: 0)
                if viewModel.activeFrameSource == .rayBan {
                    BatteryBadge(rayBanManager: viewModel.rayBanManager)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(Color.hudElevated, in: Capsule())
                }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    connectionPill
                    stateChip
                    micPill
                    CodeWorkingPill(conversations: viewModel.conversations) {
                        conversationsPage = .code
                        tab = .conversations
                    }
                }
            }
        }
    }

    /// "BALAUR 3.1" – the menu holds the things the old bottom bar had
    private var brandMenu: some View {
        Menu {
            Button {
                haptic(.medium)
                viewModel.resetConversation()
            } label: {
                Label("New conversation", systemImage: "arrow.counterclockwise")
            }
            Button {
                haptic(.light)
                viewModel.activeFrameSource = viewModel.activeFrameSource == .iPhone ? .rayBan : .iPhone
            } label: {
                Label(viewModel.activeFrameSource == .iPhone ? "Use the glasses camera" : "Use the iPhone camera",
                      systemImage: "arrow.triangle.2.circlepath.camera")
            }
            if viewModel.config.wakeWordEnabled {
                wakeWordPauseMenuItems
            }
        } label: {
            HStack(spacing: 8) {
                TriadMark()
                Text("BALAUR")
                    .font(.system(size: 20, weight: .heavy))
                    .tracking(2)
                    .foregroundStyle(Color.hudInk)
                Text(appVersionShort)
                    .font(.hudMono(10, weight: .semibold))
                    .foregroundStyle(headTint)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(headTint.opacity(0.14), in: Capsule())
                Image(systemName: "chevron.down")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Color.hudMuted)
            }
        }
        .accessibilityLabel("Balaur menu")
    }

    /// "3.1 · 33" – version and build, so the installed build is visible at a glance
    private var appVersionShort: String {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        let short = version.split(separator: ".").prefix(2).joined(separator: ".")
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
        return build.map { "\(short) · \($0)" } ?? short
    }

    /// "Tailscale • PC online" – tapping it reconnects
    private var connectionPill: some View {
        Button {
            haptic(.light)
            Task { await viewModel.connect() }
        } label: {
            StatusPill(icon: routeIcon, text: routeLabel, color: routeColor)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(routeAccessibility)
        .accessibilityHint("Reconnect")
    }

    private var micPill: some View {
        let listening = viewModel.state == .listening || viewModel.state == .standby
        let (icon, color, label): (String, Color, String) = viewModel.glassesPresent
            ? ("eyeglasses", headTint, "Glasses mic")
            : viewModel.listenerPresent && viewModel.config.wakeWordEnabled
            ? ("headphones", headTint, AudioSessionManager.shared.currentRouteLabel)
            : listening ? ("mic.fill", .hudGold, AudioSessionManager.shared.currentRouteLabel) : ("mic.slash", .hudMuted, "Mic off")
        return StatusPill(icon: icon, text: label, color: color)
    }

    // MARK: - Voice orb

    private var orbTitle: String {
        let name = headName(tintHead)
        switch viewModel.state {
        case .disconnected: return "Not connected"
        case .idle, .standby: return restingNote?.label ?? "\(name) is ready"
        case .listening: return viewModel.conversationMode ? "Conversation on" : "Listening …"
        case .thinking: return "\(name) is thinking …"
        case .speaking: return "\(name) is speaking"
        }
    }

    private var orbSubtitle: String {
        switch viewModel.state {
        case .disconnected: return "Tap the orb to connect"
        case .standby: return "Say \"Hey Balaur\" or tap the orb"
        case .idle: return restingNote?.hint ?? (viewModel.config.wakeWordEnabled ? "Tap the orb to talk" : "Tap the orb and ask anything")
        case .listening: return viewModel.conversationMode
            ? "Just talk – it ends after 5 minutes of quiet or with the stop button"
            : "Tap the orb when you are done"
        case .thinking: return viewModel.activeFrameSource == .rayBan ? "Looking and thinking" : "Thinking it over"
        case .speaking: return "Tap the orb or say \"stop\" to interrupt"
        }
    }

    /// Orb and mic button: interrupt, talk or reconnect
    private func micAction() {
        haptic(viewModel.state == .speaking ? .rigid : .medium)
        if viewModel.state == .speaking {
            viewModel.interruptSpeaking()
        } else if viewModel.canTalk {
            viewModel.toggleListening()
        } else {
            Task { await viewModel.connect() }
        }
    }

    // MARK: - Cards

    @ViewBuilder
    private var cameraCard: some View {
        if DemoMode.isActive {
            CameraCard(title: "Demo camera", icon: "camera") { DemoSceneView() }
        } else if viewModel.activeFrameSource == .iPhone {
            CameraCard(title: "iPhone camera", icon: "iphone") {
                CameraPreviewView(session: viewModel.cameraManager.captureSession)
            }
        } else {
            GlassesFeedCard(rayBanManager: viewModel.rayBanManager)
        }
    }

    private var expertModeSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionLabel(text: "Expert mode", detail: viewModel.modeManager.activeMode.name)
            modeSelector
            if showQuickActions {
                quickActionBar.transition(.opacity)
            }
        }
    }

    /// The active conversation (newest first), then the latest saved conversations – tap one to pick it up again
    private var recentFeed: some View {
        VStack(alignment: .leading, spacing: 12) {
            activeConversationFeed
            RecentConversationsCard(viewModel: viewModel, store: viewModel.conversationStore) {
                conversationsPage = .conversations
                tab = .conversations
            }
        }
    }

    @ViewBuilder
    private var activeConversationFeed: some View {
        if !viewModel.transcript.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                SectionLabel(text: activeConversationTitle, detail: "\(viewModel.transcript.count)")
                ForEach(Array(viewModel.transcript.suffix(Self.recentLimit).reversed())) { message in
                    MessageBubble(message: message, fileRequest: viewModel.bridge.fileRequest) { action in
                        Task { await viewModel.runAction(action) }
                    }
                }
            }
            .padding(.top, 4)
        }
    }

    private static let recentLimit = 20

    private var activeConversationTitle: String {
        viewModel.activeConversation.flatMap { viewModel.conversationStore.meta($0)?.title } ?? "Recent"
    }

    /// 75 → "1:15", 3725 → "1:02:05"
    static func clock(_ seconds: TimeInterval) -> String {
        let total = max(0, Int(seconds))
        let hours = total / 3600, minutes = (total % 3600) / 60, rest = total % 60
        return hours > 0 ? String(format: "%d:%02d:%02d", hours, minutes, rest) : String(format: "%d:%02d", minutes, rest)
    }

    /// Guide, pinned photo, watch and translator – what is running right now
    private var modeCards: some View {
        VStack(spacing: 0) {
            if let guide = viewModel.guide {
                GuideCard(guide: guide) { viewModel.guideCommand($0) }
                    .padding(.horizontal, 16).padding(.top, 8)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            if let pinned = viewModel.gallery.pinned {
                PinnedPhotoCard(photo: pinned,
                                onCompare: { Task { await viewModel.compareNow() } },
                                onUnpin: { viewModel.gallery.unpinAll() })
                    .padding(.horizontal, 16).padding(.top, 8)
            }
            if let target = viewModel.watchTarget {
                RunningModeBanner(icon: "eye", color: .hudGold, title: "Watching: \(target)",
                                  detail: viewModel.watchStatus, stopLabel: "Stop") { viewModel.stopWatch() }
                    .padding(.horizontal, 16).padding(.top, 8)
            }
            if let started = viewModel.recordingStarted {
                TimelineView(.periodic(from: started, by: 1)) { context in
                    RunningModeBanner(icon: "record.circle", color: .red,
                                      title: "Recording · \(Self.clock(context.date.timeIntervalSince(started)))",
                                      detail: "Saved on this iPhone, transcribed when you stop", stopLabel: "Stop") {
                        Task { await viewModel.stopMeetingRecording() }
                    }
                }
                .padding(.horizontal, 16).padding(.top, 8)
            } else if viewModel.transcribing {
                RunningModeBanner(icon: "text.bubble", color: .hudCyan, title: "Writing down the recording …",
                                  detail: "", stopLabel: "") {}
                    .padding(.horizontal, 16).padding(.top, 8)
            }
            if let language = viewModel.translatorLanguage {
                RunningModeBanner(icon: "character.bubble", color: .hudMagenta, title: "Translator · \(language)",
                                  detail: "Tap the mic for each sentence", stopLabel: "Stop") { viewModel.stopTranslator() }
                    .padding(.horizontal, 16).padding(.top, 8)
            }
        }
    }

    /// Follow-up questions: call/message/navigation and tool approvals
    private var promptCards: some View {
        VStack(spacing: 0) {
            if let confirmation = viewModel.phoneActions.confirmation {
                ActionConfirmationCard(confirmation: confirmation,
                                       onSelect: { viewModel.confirmAction($0) },
                                       onCancel: { viewModel.dismissAction() })
                    .padding(.horizontal, 16).padding(.top, 8)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            if let request = viewModel.pendingPermission {
                PermissionCard(request: request) { allow in
                    Task { await viewModel.answerPermission(request, allow: allow) }
                }
                .padding(.horizontal, 16).padding(.top, 8)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
    }

    private var bannerStack: some View {
        VStack(spacing: 0) {
            if let code = viewModel.codeToast {
                codeToastBanner(code).padding(.horizontal, 16).padding(.top, 6)
            }
            if let notice = viewModel.notice {
                noticeBanner(notice).padding(.horizontal, 16).padding(.top, 6)
            }
            if let error = viewModel.errorMessage {
                errorBanner(error).padding(.horizontal, 16).padding(.top, 6)
            }
        }
    }

    // MARK: - Bindings and flows

    private var messageDraftBinding: Binding<MessageDraft?> {
        Binding(get: { viewModel.phoneActions.messageDraft }, set: { viewModel.phoneActions.messageDraft = $0 })
    }

    private var pairingBinding: Binding<Bool> {
        Binding(get: { viewModel.pendingPairing != nil }, set: { if !$0 { viewModel.pendingPairing = nil } })
    }

    private var pairingMessage: String {
        let host = viewModel.pendingPairing?.host ?? ""
        let port = viewModel.pendingPairing.map { String($0.port) } ?? ""
        return "Balaur will connect to \(host):\(port). Only confirm if you just scanned the QR code in your own dashboard."
    }

    private func hideNoticeLater(_ notice: String?) {
        guard notice != nil else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
            if viewModel.notice == notice { viewModel.notice = nil }
        }
    }

    private func requestPermissionsAndConnect() async {
        guard !hasRequestedPermissions, !DemoMode.isActive else { return }
        hasRequestedPermissions = true
        if await viewModel.speechManager.requestAuthorization() {
            await viewModel.connect()
        } else {
            viewModel.errorMessage = "Microphone/speech recognition not allowed – enable it in iOS Settings"
        }
    }

    // MARK: - Modes

    private var modeSelector: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(viewModel.modeManager.visibleModes) { mode in
                        modePill(mode).id(mode.id)
                    }
                }
            }
            .onChange(of: viewModel.modeManager.activeMode.id) { _, newId in
                withAnimation(.easeInOut(duration: 0.3)) { proxy.scrollTo(newId, anchor: .center) }
            }
            .onAppear { proxy.scrollTo(viewModel.modeManager.activeMode.id, anchor: .center) }
        }
    }

    private func modePill(_ mode: VisionMode) -> some View {
        let isActive = viewModel.modeManager.activeMode.id == mode.id
        return Button {
            haptic(.light)
            viewModel.modeManager.setActiveMode(mode)
        } label: {
            HStack(spacing: 5) {
                Image(systemName: mode.icon)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(isActive ? Color.hudInk : mode.swiftColor)
                Text(mode.name)
                    .font(.system(size: 12, weight: .semibold))
                    .lineLimit(1)
                    .fixedSize()
            }
            .foregroundStyle(isActive ? Color.hudInk : Color.hudMuted)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(isActive ? mode.swiftColor.opacity(0.2) : Color.hudSurface, in: Capsule())
            .overlay(Capsule().strokeBorder(isActive ? mode.swiftColor.opacity(0.7) : Color.hudLine,
                                            lineWidth: HUDMetrics.hairline))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Mode \(mode.name)\(isActive ? ", active" : "")")
    }

    private var quickActionBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(viewModel.modeManager.activeMode.quickActions, id: \.self) { action in
                    Button {
                        haptic(.light)
                        Task { await viewModel.sendText(action) }
                    } label: {
                        let color = viewModel.modeManager.activeMode.swiftColor
                        Text(action)
                            .font(.hudMono(11, weight: .medium))
                            .foregroundStyle(Color.hudInk)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .hudPanel(border: color.opacity(0.6), tint: color)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func showQuickActionsTemporarily() {
        withAnimation { showQuickActions = true }
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
            withAnimation(.easeOut(duration: 0.5)) { showQuickActions = false }
        }
    }

    // MARK: - Status chip

    /// Status chip; with the wake word on, tapping it pauses "Hey Balaur" so the microphone is free
    @ViewBuilder
    private var stateChip: some View {
        let chip = HStack(spacing: 6) {
            stateChipIcon
                .font(.system(size: 10, weight: .semibold))
            Text(stateChipLabel)
                .font(.system(size: 11, weight: .semibold))
                .lineLimit(1)
                .fixedSize()
        }
        .foregroundStyle(stateChipColor)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(stateChipColor.opacity(0.12), in: Capsule())
        .overlay(Capsule().strokeBorder(stateChipColor.opacity(0.35), lineWidth: HUDMetrics.hairline))

        if viewModel.config.wakeWordEnabled {
            Menu {
                wakeWordPauseMenuItems
            } label: {
                chip
            }
            .accessibilityHint("Pause or resume the wake word")
        } else {
            chip
        }
    }

    /// Shared by the status chip menu
    @ViewBuilder
    private var wakeWordPauseMenuItems: some View {
        if viewModel.wakeWordPause.isPaused {
            Button {
                viewModel.resumeWakeWord()
            } label: {
                Label("Resume wake word", systemImage: "mic")
            }
        } else {
            Section("Pause wake word – frees the microphone") {
                ForEach(WakeWordPauseDuration.allCases) { duration in
                    Button(duration.label) { viewModel.pauseWakeWord(duration) }
                }
            }
        }
    }

    /// Resting with the wake word paused or the microphone lent to another app → say so instead of "Ready"
    /// Why "Hey Balaur" is not listening right now – the same words on the state pill and the orb, which rests grey
    private var restingNote: (label: String, icon: String, hint: String)? {
        guard viewModel.state == .idle, viewModel.config.wakeWordEnabled else { return nil }
        if viewModel.audiobookPlayer.isPlaying { return ("Book playing", "book.fill", "Wake word paused – book playing. Pause the book to talk") }
        if viewModel.wakeWordPause.isPaused { return ("Paused", "mic.slash", "Wake word paused – tap the orb to talk") }
        if viewModel.micYielded { return ("Mic in use", "mic.slash", "Another app has the mic – tap the orb to talk") }
        if viewModel.lowBatteryMode { return ("Low battery", "battery.25", "Wake word off to save battery – tap the orb to talk") }
        if !viewModel.listenerPresent {
            return viewModel.config.wakeWordDevices == .anyHeadset
                ? ("No headset", "headphones", "\"Hey Balaur\" needs a headset – tap the orb for a conversation")
                : ("Glasses off", "eyeglasses", "\"Hey Balaur\" needs the glasses – tap the orb for a conversation")
        }
        return nil
    }

    /// The head that is speaking, or the one called by name while listening/thinking ("Hey Atlas")
    private var chipHead: Head? {
        switch viewModel.state {
        case .speaking, .listening, .thinking: return viewModel.activeHead
        default: return nil
        }
    }

    private var stateChipLabel: String {
        if let note = restingNote { return note.label }
        if let head = chipHead { return "\(head.name) · \(viewModel.state.rawValue)" }
        return viewModel.state.rawValue
    }

    @ViewBuilder
    private var stateChipIcon: some View {
        if let note = restingNote {
            Image(systemName: note.icon)
        } else if let head = chipHead {
            Image(systemName: head.icon)
        } else {
            stateIcon
        }
    }

    private var stateChipColor: Color {
        if restingNote != nil { return .hudWarn }
        return chipHead?.color ?? stateColor
    }

    private var pairingHint: some View {
        HStack(spacing: 12) {
            Image(systemName: "qrcode.viewfinder")
                .font(.system(size: 26))
                .foregroundStyle(Color.hudCyan)
                .hudGlow()
            VStack(alignment: .leading, spacing: 4) {
                Text("Pair with your PC")
                    .font(.hudDisplay(14))
                    .textCase(.uppercase)
                    .foregroundStyle(Color.hudInk)
                Text("Start Claude on the PC, open the dashboard (localhost:18790) and scan the QR code with the iPhone camera.")
                    .font(.caption)
                    .foregroundStyle(Color.hudMuted)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .hudPanel(border: .hudLineStrong, glow: .hudGlow, accent: .hudCyan)
    }

    // MARK: - Banner

    private func codeToastBanner(_ code: DetectedCode) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "qrcode").foregroundStyle(Color.hudOK).hudGlow(.hudOK, radius: 4)
            VStack(alignment: .leading, spacing: 2) {
                Text(code.typeLabel)
                    .font(.hudMono(10, weight: .bold))
                    .tracking(1)
                    .foregroundStyle(Color.hudOK.opacity(0.85))
                Text(code.value).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.hudInk).lineLimit(2)
            }
            Spacer()
            Button { viewModel.copyCodeToClipboard(code) } label: {
                Image(systemName: "doc.on.doc")
                    .foregroundStyle(Color.hudOK)
                    .frame(width: 30, height: 30)
                    .hudPanel(border: Color.hudOK.opacity(0.5))
            }
            .accessibilityLabel("Copy code")
            Button { viewModel.sendCodeToChat(code) } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Color.hudBackground)
                    .frame(width: 30, height: 30)
                    .background(Color.hudOK, in: RoundedRectangle(cornerRadius: HUDMetrics.radius))
                    .hudGlow(.hudOK)
            }
            .accessibilityLabel("Send code to Claude")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .hudPanel(border: Color.hudOK.opacity(0.5), accent: .hudOK)
    }

    private func noticeBanner(_ text: String) -> some View {
        Text(text)
            .font(.hudMono(11, weight: .medium))
            .foregroundStyle(Color.hudInk)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .hudPanel(border: .hudLineStrong)
    }

    private func errorBanner(_ error: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(Color.hudBad)
                .hudGlow(.hudBad, radius: 4)
            Text(error).font(.caption).foregroundStyle(Color.hudInk).lineLimit(3)
            Spacer()
            Button { viewModel.errorMessage = nil } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(Color.hudBad)
                    .frame(width: 22, height: 22)
                    .hudPanel(border: Color.hudBad.opacity(0.6))
            }
            .accessibilityLabel("Dismiss message")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .hudPanel(border: .hudBad, glow: Color.hudBad.opacity(0.35), accent: .hudBad, tint: .hudBad)
    }

    // MARK: - Input

    private var textInputBar: some View {
        HStack(spacing: 8) {
            Text("›")
                .font(.hudMono(17, weight: .bold))
                .foregroundStyle(Color.hudCyan)
                .hudGlow(radius: 4)
                .accessibilityHidden(true)
            TextField("Message", text: $textInput,
                      prompt: Text("Message …").foregroundStyle(Color.hudMuted), axis: .vertical)
                .lineLimit(1...4)
                .textFieldStyle(.plain)
                .foregroundStyle(Color.hudInk)
                .tint(.hudCyan)
                .onSubmit(sendTextInput)
            if !textInput.isEmpty {
                Button(action: sendTextInput) {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Color.hudBackground)
                        .frame(width: 30, height: 30)
                        .background(Color.hudCyan, in: RoundedRectangle(cornerRadius: HUDMetrics.radius))
                        .hudGlow()
                }
                .accessibilityLabel("Send")
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .hudPanel(border: .hudLineStrong)
    }

    private func sendTextInput() {
        let text = textInput
        textInput = ""
        haptic(.light)
        Task { await viewModel.sendText(text) }
    }

    /// Camera · microphone · keyboard
    private var actionDock: some View {
        HStack(spacing: 0) {
            dockButton(icon: "camera", label: "Photo to the gallery") {
                haptic(.light)
                Task { await viewModel.snapPhoto() }
            }
            .frame(maxWidth: .infinity)
            micButton
            dockButton(icon: showTextInput ? "keyboard.chevron.compact.down" : "keyboard",
                       label: showTextInput ? "Hide keyboard" : "Type a message") {
                haptic(.light)
                showTextInput.toggle()
            }
            .frame(maxWidth: .infinity)
        }
        .padding(.vertical, 10)
        .padding(.horizontal, 12)
        .background(Color.hudSurface, in: Capsule())
        .overlay(Capsule().strokeBorder(Color.hudLine, lineWidth: HUDMetrics.hairline))
    }

    private func dockButton(icon: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 18, weight: .medium))
                .foregroundStyle(Color.hudInk)
                .frame(width: 48, height: 48)
                .background(Color.hudElevated, in: Circle())
                .overlay(Circle().strokeBorder(Color.hudLine, lineWidth: HUDMetrics.hairline))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    /// Microphone button in the head color; in standby ("Say 'Hey Balaur'") reactor rings rotate around it
    private var micButton: some View {
        Button(action: micAction) {
            ZStack {
                Circle()
                    .fill(micButtonColor)
                    .shadow(color: micButtonColor.opacity(micIsDimmed ? 0 : 0.5), radius: 14)
                if viewModel.isProcessing && viewModel.state == .thinking {
                    ProgressView().tint(micIconColor)
                } else {
                    Image(systemName: micButtonIcon)
                        .font(.system(size: 24, weight: .semibold))
                        .foregroundStyle(micIconColor)
                        .contentTransition(.symbolEffect(.replace))
                }
            }
            .frame(width: 64, height: 64)
            .background { micHalo }
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(micAccessibilityLabel)
    }

    @ViewBuilder
    private var micHalo: some View {
        switch viewModel.state {
        case .standby:
            ReactorRings(diameter: 92).transition(.opacity)
        case .listening:
            ListeningPulse(color: .hudBad)
        default:
            EmptyView()
        }
    }

    // MARK: - Helpers

    @ViewBuilder
    private var stateIcon: some View {
        switch viewModel.state {
        case .disconnected: Image(systemName: "wifi.slash")
        case .idle: Image(systemName: "checkmark")
        case .standby: Image(systemName: "ear")
        case .listening: Image(systemName: "waveform")
        case .thinking: Image(systemName: "brain")
        case .speaking: Image(systemName: "speaker.wave.2.fill")
        }
    }

    private var stateColor: Color {
        switch viewModel.state {
        case .disconnected: return .hudBad
        case .idle: return .hudOK
        case .standby: return .hudCyan
        case .listening: return .hudBad
        case .thinking: return .hudWarn
        case .speaking: return .hudCyan
        }
    }

    /// Without a connection the button is dimmed (tapping reconnects)
    private var micIsDimmed: Bool {
        switch viewModel.state {
        case .listening, .thinking, .speaking: return false
        default: return !viewModel.canTalk
        }
    }

    private var micButtonColor: Color {
        switch viewModel.state {
        case .listening: return .hudBad
        case .thinking, .speaking: return headTint
        default: return micIsDimmed ? .hudElevated : headTint
        }
    }

    /// Night-blue icon on a glowing button, light one on a dimmed button
    private var micIconColor: Color {
        micIsDimmed ? .hudInk : .hudBackground
    }

    private var micButtonIcon: String {
        if viewModel.conversationMode, viewModel.state != .speaking { return "stop.fill" }
        switch viewModel.state {
        case .listening: return "mic.fill"
        case .thinking: return "ellipsis"
        case .speaking: return "stop.fill"
        case .disconnected: return "wifi.slash"
        case .idle, .standby: return "mic"
        }
    }

    private var micAccessibilityLabel: String {
        if viewModel.conversationMode, viewModel.state != .speaking { return "End the conversation" }
        switch viewModel.state {
        case .listening: return "Stop listening"
        case .speaking: return "Interrupt speech"
        case .disconnected: return "Connect"
        case .standby: return "Speak – or just say \"Hey Balaur\""
        default: return "Speak"
        }
    }

    private var routeColor: Color {
        switch viewModel.route {
        case .pc: return .hudOK
        case .direct: return .hudWarn
        case .none: return .hudBad
        }
    }

    private var routeIcon: String {
        switch viewModel.route {
        case .pc: return "desktopcomputer"
        case .direct: return "antenna.radiowaves.left.and.right"
        case .none: return "wifi.slash"
        }
    }

    private var routeLabel: String {
        switch viewModel.route {
        case .pc: return viewModel.viaTailscale ? "Tailscale • PC online" : "Wi-Fi • PC online"
        case .direct: return "Direct • Claude API"
        case .none: return "Offline"
        }
    }

    private var routeAccessibility: String {
        switch viewModel.route {
        case .pc: return viewModel.viaTailscale ? "Connected to the PC via Tailscale while away" : "Connected to the PC"
        case .direct: return "No PC, connected directly to Claude"
        case .none: return "Not connected"
        }
    }

    private func haptic(_ style: UIImpactFeedbackGenerator.FeedbackStyle) {
        UIImpactFeedbackGenerator(style: style).impactOccurred()
    }
}

// MARK: - Approval card (permission relay)

struct PermissionCard: View {
    let request: PermissionRequest
    let answer: (Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("Claude wants to run \(request.toolName)", systemImage: "lock.shield.fill")
                .font(.hudDisplay(13))
                .textCase(.uppercase)
                .foregroundStyle(Color.hudGold)
                .hudGlow(.hudGold, radius: 4)
            if !request.description.isEmpty {
                Text(request.description).font(.caption).foregroundStyle(Color.hudInk)
            }
            if !request.inputPreview.isEmpty {
                Text(request.inputPreview)
                    .font(.hudMono(11, weight: .regular))
                    .foregroundStyle(Color.hudInk)
                    .lineLimit(4)
                    .padding(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.hudBackground.opacity(0.7), in: RoundedRectangle(cornerRadius: HUDMetrics.radius))
                    .overlay(RoundedRectangle(cornerRadius: HUDMetrics.radius).strokeBorder(Color.hudLine, lineWidth: HUDMetrics.hairline))
            }
            HStack {
                Button(role: .destructive) { answer(false) } label: {
                    Label("Deny", systemImage: "xmark").frame(maxWidth: .infinity)
                }
                .buttonStyle(HUDButtonStyle(color: .hudBad))
                Button { answer(true) } label: {
                    Label("Allow", systemImage: "checkmark").frame(maxWidth: .infinity)
                }
                .buttonStyle(HUDButtonStyle(color: .hudOK, filled: true))
            }
            Text("Or just say \"Yes\" or \"No\".").font(.hudMono(10)).foregroundStyle(Color.hudMuted)
        }
        .padding(14)
        .hudPanel(border: Color.hudGold.opacity(0.7), glow: Color.hudGold.opacity(0.3), accent: .hudGold, tint: .hudGold)
    }
}

// MARK: - Microphone is listening

/// Pulsing ring while the microphone is open (stands still with "Reduce Motion")
struct ListeningPulse: View {
    let color: Color
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pulse = false

    var body: some View {
        Circle()
            .stroke(color.opacity(0.5), lineWidth: 3)
            .frame(width: 84, height: 84)
            .scaleEffect(pulse ? 1.25 : 1.0)
            .opacity(pulse ? 0 : 1)
            .shadow(color: color, radius: 6)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .onAppear {
                guard !reduceMotion else { return }
                pulse = false
                withAnimation(.easeOut(duration: 1.2).repeatForever(autoreverses: false)) { pulse = true }
            }
    }
}

// MARK: - iPhone camera preview

struct CameraPreviewView: UIViewRepresentable {
    let session: AVCaptureSession

    func makeUIView(context: Context) -> PreviewContainerView {
        let view = PreviewContainerView()
        view.previewLayer.session = session
        view.previewLayer.videoGravity = .resizeAspectFill
        return view
    }

    func updateUIView(_ uiView: PreviewContainerView, context: Context) {}

    final class PreviewContainerView: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var previewLayer: AVCaptureVideoPreviewLayer {
            // layerClass is set to AVCaptureVideoPreviewLayer above
            layer as! AVCaptureVideoPreviewLayer // swiftlint:disable:this force_cast
        }
    }
}

// MARK: - Glasses preview

struct BatteryBadge: View {
    @ObservedObject var rayBanManager: RayBanManager

    var body: some View {
        if let battery = rayBanManager.batteryLevel {
            Text("\(battery) %")
                .font(.hudMono(11, weight: .medium))
                .foregroundStyle(battery < 15 ? Color.hudBad : Color.hudInk)
                .accessibilityLabel("Glasses battery \(battery) percent")
        }
    }
}

struct RayBanVideoView: UIViewRepresentable {
    @ObservedObject var rayBanManager: RayBanManager

    func makeUIView(context: Context) -> UIImageView {
        let view = UIImageView()
        view.backgroundColor = UIColor(Color.hudBackground)
        view.contentMode = .scaleAspectFill
        view.clipsToBounds = true
        return view
    }

    /// Called on every new frame (this used to run on a display link,
    /// which created a task per screen frame).
    func updateUIView(_ uiView: UIImageView, context: Context) {
        uiView.image = rayBanManager.latestImage
    }
}


// MARK: - Running timers

struct TimersBar: View {
    let timers: [RunningTimer]
    let onCancel: (RunningTimer) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(timers) { timer in
                    Button { onCancel(timer) } label: {
                        HStack(spacing: 5) {
                            Image(systemName: timer.isAlarm ? "alarm.fill" : "timer")
                            Text(timer.label).lineLimit(1)
                            TimelineView(.periodic(from: .now, by: 1)) { context in
                                Text(Self.remaining(until: timer.fireDate, now: context.date, isAlarm: timer.isAlarm))
                                    .monospacedDigit()
                            }
                            Image(systemName: "xmark").font(.system(size: 9, weight: .bold)).opacity(0.6)
                        }
                        .font(.hudMono(12, weight: .semibold))
                        .textCase(.uppercase)
                        .foregroundStyle(Color.hudGold)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .hudPanel(border: Color.hudGold.opacity(0.7), glow: Color.hudGold.opacity(0.25), tint: .hudGold)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(timer.isAlarm ? "Alarm" : "Timer") \(timer.label), tap to delete")
                }
            }
            .padding(.horizontal, 16)
        }
    }

    static func remaining(until date: Date, now: Date, isAlarm: Bool) -> String {
        if isAlarm {
            return date.formatted(date: .omitted, time: .shortened)
        }
        let seconds = max(0, Int(date.timeIntervalSince(now)))
        return seconds >= 3600
            ? String(format: "%d:%02d:%02d", seconds / 3600, (seconds % 3600) / 60, seconds % 60)
            : String(format: "%d:%02d", seconds / 60, seconds % 60)
    }
}

// MARK: - Confirmation before call, message, navigation

struct ActionConfirmationCard: View {
    let confirmation: ActionConfirmation
    let onSelect: (ActionConfirmation.Option) -> Void
    let onCancel: () -> Void

    private var icon: String {
        switch confirmation.kind {
        case .call: return "phone.fill"
        case .message: return "message.fill"
        case .navigate: return "map.fill"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(confirmation.title, systemImage: icon)
                .font(.hudDisplay(14))
                .textCase(.uppercase)
                .foregroundStyle(Color.hudOK)
                .hudGlow(.hudOK, radius: 4)
            if case .message(let text) = confirmation.kind {
                Text("“\(text)”").font(.caption).foregroundStyle(Color.hudInk).lineLimit(3)
            }
            ForEach(confirmation.options) { option in
                Button { onSelect(option) } label: {
                    Label(option.label, systemImage: icon).frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(HUDButtonStyle(color: .hudOK, filled: true))
            }
            Button(role: .cancel, action: onCancel) {
                Text("Cancel").frame(maxWidth: .infinity)
            }
            .buttonStyle(HUDButtonStyle(color: .hudMuted))
            Text(confirmation.options.count == 1 ? "Just say \"yes\" or \"no\" – no need to tap."
                                                 : "Say which one (\"mobile\", \"the second\") or \"no\" – no need to tap.")
                .font(.hudMono(10)).foregroundStyle(Color.hudMuted)
        }
        .padding(14)
        .hudPanel(border: Color.hudOK.opacity(0.7), glow: Color.hudOK.opacity(0.25), accent: .hudOK, tint: .hudOK)
    }
}
