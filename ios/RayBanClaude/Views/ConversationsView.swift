import SwiftUI
import UIKit

// The Conversations tab (it took the Code tab's place): saved conversations and the Code projects, one page each.
// Opening a conversation makes it the active one – what is said next, here or on the Live screen, continues it.

enum ConversationsPage: String, CaseIterable, Identifiable {
    case conversations, code

    var id: String { rawValue }
    var title: String { self == .conversations ? "Conversations" : "Code" }
}

struct ConversationsTab: View {
    @ObservedObject var viewModel: SessionViewModel
    @ObservedObject var codeConversations: CodeConversationStore
    @Binding var page: ConversationsPage

    init(viewModel: SessionViewModel, page: Binding<ConversationsPage>) {
        self.viewModel = viewModel
        self.codeConversations = viewModel.conversations
        self._page = page
    }

    var body: some View {
        VStack(spacing: 0) {
            Picker("Page", selection: $page) {
                ForEach(ConversationsPage.allCases) { item in
                    // A gold dot's stand-in: Code questions waiting for an answer
                    Text(item == .code && codeConversations.unansweredCount > 0 ? "Code ●" : item.title).tag(item)
                }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 4)
            switch page {
            case .conversations:
                ConversationListPage(viewModel: viewModel, store: viewModel.conversationStore)
            case .code:
                CodeTab(viewModel: viewModel, store: viewModel.code)
            }
        }
        .background(HUDBackdrop().ignoresSafeArea())
    }
}

// MARK: - The list

struct ConversationListPage: View {
    @ObservedObject var viewModel: SessionViewModel
    @ObservedObject var store: ConversationStore
    @State private var deleting: ConversationMeta?

    var body: some View {
        NavigationStack {
            List {
                Group {
                    Section {
                        if store.metas.isEmpty {
                            Text("No conversations yet. Talk to Balaur – every exchange is saved here.")
                                .foregroundStyle(Color.hudMuted)
                        }
                        ForEach(store.metas) { meta in
                            NavigationLink {
                                ConversationView(viewModel: viewModel, id: meta.id)
                            } label: {
                                ConversationRow(meta: meta, inStasis: store.isInStasis(meta.id),
                                                active: meta.id == viewModel.activeConversation, headNames: viewModel.bridge.headNames)
                            }
                            .swipeActions {
                                Button(role: .destructive) { deleting = meta } label: { Label("Delete", systemImage: "trash") }
                            }
                        }
                    } footer: {
                        Text("Saved on the PC. This iPhone keeps a copy of the ones used lately (Settings → Conversations); older ones download again when you open them.")
                    }
                }
                .hudSection()
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Conversations")
            .hudList()
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { viewModel.newConversation() } label: { Label("New conversation", systemImage: "plus") }
                }
            }
            .refreshable { try? await viewModel.bridge.requestConversations() }
            .confirmationDialog("Delete this conversation?", isPresented: deletingBinding, titleVisibility: .visible, presenting: deleting) { meta in
                Button("Delete", role: .destructive) { viewModel.deleteConversation(meta.id) }
            } message: { meta in
                Text("“\(meta.title)” is removed from this iPhone and the PC.")
            }
        }
    }

    private var deletingBinding: Binding<Bool> {
        Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })
    }
}

/// One conversation in a list: title, last line, time, the head that answered most
struct ConversationRow: View {
    let meta: ConversationMeta
    let inStasis: Bool
    var active = false
    var headNames: [Head: String] = [:]

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Circle()
                .fill(meta.dominantHead?.color ?? Color.hudMuted)
                .frame(width: 9, height: 9)
                .padding(.top, 6)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(meta.title.isEmpty ? "Conversation" : meta.title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.hudInk)
                        .lineLimit(1)
                    if inStasis {
                        Image(systemName: "icloud.and.arrow.down")
                            .font(.caption)
                            .foregroundStyle(Color.hudMuted)
                            .accessibilityLabel("On the PC")
                    }
                    if active {
                        Text("LIVE").font(.system(size: 9, weight: .bold)).foregroundStyle(Color.hudCyan)
                    }
                    Spacer(minLength: 0)
                    Text(Self.when(meta.updated)).font(.caption).foregroundStyle(Color.hudMuted)
                }
                Text(meta.preview)
                    .font(.footnote)
                    .foregroundStyle(Color.hudMuted)
                    .lineLimit(1)
                if let head = meta.dominantHead {
                    Text(headNames[head] ?? head.name)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(head.color)
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    /// "8:14 AM", "Yesterday", "12 Dec"
    static func when(_ iso: String) -> String {
        guard let date = CodeConversationLayout.date(iso) else { return "" }
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return date.formatted(date: .omitted, time: .shortened) }
        if calendar.isDateInYesterday(date) { return "Yesterday" }
        return date.formatted(.dateTime.day().month(.abbreviated))
    }
}

// MARK: - One conversation

struct ConversationView: View {
    @ObservedObject var viewModel: SessionViewModel
    @ObservedObject var store: ConversationStore
    let id: String
    @State private var draft = ""
    @FocusState private var typing: Bool

    init(viewModel: SessionViewModel, id: String) {
        self.viewModel = viewModel
        self.store = viewModel.conversationStore
        self.id = id
    }

    private var turns: [ConversationTurn] { store.turns(id) }
    private var talking: Bool { viewModel.conversationMode && viewModel.activeConversation == id }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    if store.isInStasis(id) {
                        Text(viewModel.isConnected ? "Downloading from the PC…" : "On the PC – connect to open.")
                            .font(.subheadline)
                            .foregroundStyle(Color.hudMuted)
                            .padding(.top, 24)
                    }
                    ForEach(turns) { turn in
                        ConversationTurnView(turn: turn, conversation: id, viewModel: viewModel)
                            .id(turn.id)
                    }
                }
                .padding(16)
            }
            .scrollDismissesKeyboard(.interactively)
            .onAppear { scrollToEnd(reader, animated: false) }
            .onChange(of: turns.count) { _, _ in scrollToEnd(reader, animated: true) }
        }
        .background(HUDBackdrop().ignoresSafeArea())
        .safeAreaInset(edge: .bottom, spacing: 0) { inputBar }
        .navigationTitle(store.meta(id)?.title ?? "Conversation")
        .navigationBarTitleDisplayMode(.inline)
        // Opening it makes it the active conversation: back on Live, it is still there
        .task { viewModel.openConversation(id) }
    }

    private func scrollToEnd(_ reader: ScrollViewProxy, animated: Bool) {
        guard let last = turns.last?.id else { return }
        if animated {
            withAnimation(.easeOut(duration: 0.2)) { reader.scrollTo(last, anchor: .bottom) }
        } else {
            reader.scrollTo(last, anchor: .bottom)
        }
    }

    /// Text field, then the mic (dictate one message) or send, then the conversation button (talk back and forth)
    private var inputBar: some View {
        HStack(spacing: 8) {
            TextField("Message Balaur…", text: $draft, axis: .vertical)
                .lineLimit(1...4)
                .focused($typing)
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background(Color.hudElevated, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .foregroundStyle(Color.hudInk)
            if draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                circleButton(icon: viewModel.state == .listening && !talking ? "waveform" : "mic.fill", filled: false) {
                    typing = false
                    viewModel.dictateInConversation(id)
                }
                .accessibilityLabel("Dictate a message")
            } else {
                circleButton(icon: "arrow.up", filled: true, action: send)
                    .accessibilityLabel("Send")
            }
            circleButton(icon: talking ? "stop.fill" : "waveform.circle", filled: talking) {
                typing = false
                viewModel.talkInConversation(id)
            }
            .accessibilityLabel(talking ? "End the spoken conversation" : "Talk with Balaur")
        }
        .disabled(!viewModel.canTalk)
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background(Color.hudSurface.opacity(0.96))
    }

    private func circleButton(icon: String, filled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 16, weight: .semibold))
                .frame(width: 38, height: 38)
                .background(filled ? Color.hudCyan : Color.hudElevated, in: Circle())
                .foregroundStyle(filled ? Color.hudBackground : Color.hudCyan)
        }
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        draft = ""
        viewModel.openConversation(id)
        Task { await viewModel.sendText(text) }
    }
}

/// One turn: its photo (from the PC) above the message, reply buttons below
struct ConversationTurnView: View {
    let turn: ConversationTurn
    let conversation: String
    @ObservedObject var viewModel: SessionViewModel

    private var showsPhoto: Bool {
        turn.photo != nil || (turn.files ?? []).contains { Attachment(name: $0, path: $0).isImage }
    }

    var body: some View {
        VStack(alignment: turn.isUser ? .trailing : .leading, spacing: 6) {
            if showsPhoto {
                ConversationPhoto(conversation: conversation, turnId: turn.id, bridge: viewModel.bridge)
            }
            MessageBubble(message: TranscriptMessage(id: turn.id, role: turn.isUser ? .user : .assistant, text: turn.text,
                                                     head: turn.isUser ? nil : (turn.replyHead ?? .fallback), actions: turn.replyActions),
                          fileRequest: viewModel.bridge.fileRequest) { action in
                Task { await viewModel.runAction(action) }
            }
        }
        .frame(maxWidth: .infinity, alignment: turn.isUser ? .trailing : .leading)
    }
}

/// A turn's photo, downloaded from the PC; a grey tile when the PC no longer has it
struct ConversationPhoto: View {
    let conversation: String
    let turnId: String
    let bridge: ClaudeBridge
    @State private var image: UIImage?
    @State private var missing = false

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Color.hudElevated
                if missing {
                    Label("Photo no longer on the PC", systemImage: "photo")
                        .font(.caption)
                        .foregroundStyle(Color.hudMuted)
                        .padding(8)
                } else {
                    ProgressView()
                }
            }
        }
        .frame(width: 180, height: 135)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .task {
            do {
                let data = try await bridge.downloadConversationPhoto(id: conversation, turnId: turnId)
                image = UIImage(data: data)
                missing = image == nil
            } catch {
                missing = true
            }
        }
    }
}

// MARK: - Live: the latest conversations under everything

struct RecentConversationsCard: View {
    @ObservedObject var viewModel: SessionViewModel
    @ObservedObject var store: ConversationStore
    var seeAll: () -> Void

    static let limit = 6

    var body: some View {
        if !store.metas.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 12) {
                    SectionLabel(text: "Conversations")
                    Button { viewModel.newConversation() } label: {
                        Image(systemName: "plus").font(.system(size: 13, weight: .semibold))
                    }
                    .accessibilityLabel("New conversation")
                    Button("See all", action: seeAll).font(.system(size: 12, weight: .semibold))
                }
                .foregroundStyle(Color.hudCyan)
                ForEach(store.metas.prefix(Self.limit)) { meta in
                    Button { viewModel.openConversation(meta.id) } label: {
                        ConversationRow(meta: meta, inStasis: store.isInStasis(meta.id),
                                        active: meta.id == viewModel.activeConversation, headNames: viewModel.bridge.headNames)
                            .padding(10)
                            .background(Color.hudElevated, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.top, 4)
        }
    }
}
