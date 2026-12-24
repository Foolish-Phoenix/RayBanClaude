import SwiftUI

// Code conversations: one project's conversation with Claude, like Claude's own apps – what Claude planned, did and needs,
// the user's requests and answers, condensed parts behind a summary card.

struct CodeConversationView: View {
    @ObservedObject var viewModel: SessionViewModel
    @ObservedObject var store: CodeConversationStore
    let project: String
    @State private var draft = ""
    @State private var showArchive: ArchiveRequest?
    @FocusState private var typing: Bool

    init(viewModel: SessionViewModel, project: String) {
        self.viewModel = viewModel
        self.store = viewModel.conversations
        self.project = project
    }

    private var entries: [CodeEntry] { store.threads[project] ?? [] }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    if entries.isEmpty {
                        Text("No messages yet. Ask Claude to change something – its plan, progress and questions show up here.")
                            .font(.subheadline)
                            .foregroundStyle(Color.hudMuted)
                            .padding(.top, 24)
                    }
                    ForEach(CodeConversationLayout.groups(entries)) { group in
                        CodeEntryGroupView(group: group, project: project, viewModel: viewModel) { archive in
                            showArchive = ArchiveRequest(name: archive)
                        }
                        .id(group.id)
                    }
                }
                .padding(16)
            }
            .scrollDismissesKeyboard(.interactively)
            .onAppear { scrollToEnd(reader, animated: false) }
            .onChange(of: entries.count) { _, _ in scrollToEnd(reader, animated: true) }
        }
        .background(HUDBackdrop().ignoresSafeArea())
        .safeAreaInset(edge: .bottom, spacing: 0) { inputBar }
        .navigationTitle(project)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button {
                        Task { await viewModel.sendCodeMessage("[Code: \(project)] condense the conversation") }
                    } label: {
                        Label("Condense conversation", systemImage: "rectangle.compress.vertical")
                    }
                    .disabled(!viewModel.isConnected || entries.count < 2)
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
            }
        }
        .task {
            // A project kept only on this phone is not on the server – asking would only bring an error banner
            guard viewModel.code.projects.first(where: { $0.name == project })?.state != .notOnServer else { return }
            try? await viewModel.bridge.requestCodeThread(project: project)
        }
        .sheet(item: $showArchive) { request in
            CodeArchiveSheet(viewModel: viewModel, store: store, project: project, name: request.name)
        }
    }

    private func scrollToEnd(_ reader: ScrollViewProxy, animated: Bool) {
        guard let last = CodeConversationLayout.groups(entries).last?.id else { return }
        if animated {
            withAnimation(.easeOut(duration: 0.2)) { reader.scrollTo(last, anchor: .bottom) }
        } else {
            reader.scrollTo(last, anchor: .bottom)
        }
    }

    private var inputBar: some View {
        HStack(spacing: 8) {
            TextField("Message Claude about \(project)…", text: $draft, axis: .vertical)
                .lineLimit(1...4)
                .focused($typing)
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background(Color.hudElevated, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .foregroundStyle(Color.hudInk)
            if draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Button {
                    typing = false
                    viewModel.listenForCode(project: project)
                } label: {
                    Image(systemName: viewModel.codeListenProject == project ? "waveform" : "mic.fill")
                        .font(.system(size: 16, weight: .semibold))
                        .frame(width: 38, height: 38)
                        .background(Color.hudElevated, in: Circle())
                        .foregroundStyle(Color.hudCyan)
                }
                .accessibilityLabel("Say a message to Claude about \(project)")
            } else {
                Button(action: send) {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 16, weight: .bold))
                        .frame(width: 38, height: 38)
                        .background(Color.hudCyan, in: Circle())
                        .foregroundStyle(Color.hudBackground)
                }
                .accessibilityLabel("Send")
            }
        }
        .disabled(!viewModel.isConnected)
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background(Color.hudSurface.opacity(0.96))
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        draft = ""
        Task { await viewModel.sendCodeMessage("[Code: \(project)] \(text)") }
    }
}

private struct ArchiveRequest: Identifiable {
    let name: String
    var id: String { name }
}

// MARK: - Grouping

/// Entries as shown: runs of Progress messages fold into one "Working… N steps" group
struct CodeEntryGroup: Identifiable {
    let entries: [CodeEntry]
    var id: String { entries.first?.id ?? "" }
    var isProgress: Bool { entries.first?.kind == "progress" }
}

enum CodeConversationLayout {
    static func groups(_ entries: [CodeEntry]) -> [CodeEntryGroup] {
        entries.reduce(into: [CodeEntryGroup]()) { groups, entry in
            if entry.kind == "progress", let last = groups.last, last.isProgress {
                groups[groups.count - 1] = CodeEntryGroup(entries: last.entries + [entry])
            } else {
                groups.append(CodeEntryGroup(entries: [entry]))
            }
        }
    }

    private static let isoParsers: [ISO8601DateFormatter] = {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return [fractional, ISO8601DateFormatter()]
    }()

    static func date(_ iso: String) -> Date? { isoParsers.lazy.compactMap { $0.date(from: iso) }.first }

    static func shortDate(_ iso: String) -> String {
        date(iso)?.formatted(date: .abbreviated, time: .omitted) ?? ""
    }

    static func time(_ iso: String) -> String {
        date(iso)?.formatted(date: .omitted, time: .shortened) ?? ""
    }
}

// MARK: - Cards

struct CodeEntryGroupView: View {
    let group: CodeEntryGroup
    let project: String
    @ObservedObject var viewModel: SessionViewModel
    var openArchive: ((String) -> Void)?
    @State private var expanded = false

    var body: some View {
        if group.isProgress {
            DisclosureGroup(isExpanded: $expanded) {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(group.entries) { entry in
                        HStack(alignment: .top, spacing: 6) {
                            Text("•").foregroundStyle(Color.hudMuted)
                            Text(entry.text).font(.subheadline).foregroundStyle(Color.hudInk)
                        }
                    }
                }
                .padding(.top, 6)
            } label: {
                Label("Working… \(group.entries.count) \(group.entries.count == 1 ? "step" : "steps")",
                      systemImage: "hammer")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.hudMuted)
            }
            .tint(Color.hudMuted)
            .padding(12)
            .background(Color.hudSurface, in: RoundedRectangle(cornerRadius: HUDMetrics.radius, style: .continuous))
        } else if let entry = group.entries.first {
            CodeEntryCard(entry: entry, project: project, viewModel: viewModel, openArchive: openArchive)
        }
    }
}

struct CodeEntryCard: View {
    let entry: CodeEntry
    let project: String
    @ObservedObject var viewModel: SessionViewModel
    var openArchive: ((String) -> Void)?

    var body: some View {
        if entry.author == "you" {
            HStack {
                Spacer(minLength: 48)
                VStack(alignment: .trailing, spacing: 3) {
                    Text(entry.text)
                        .font(.body)
                        .foregroundStyle(Color.hudInk)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 9)
                        .background(Color.hudElevated, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    Text(CodeConversationLayout.time(entry.at)).font(.caption2).foregroundStyle(Color.hudMuted)
                }
            }
        } else {
            claudeCard
        }
    }

    private var head: Head { Head(wire: entry.head) }

    private var style: (icon: String, title: String, color: Color) {
        switch entry.kind {
        case "plan": return ("list.bullet", "Plan", head.color)
        case "done": return ("checkmark.circle", "Done", .hudOK)
        case "problem": return ("exclamationmark.triangle", "Problem", .hudBad)
        case "needs_you": return ("hand.raised", entry.answered == true ? "Answered" : "Needs you", .hudGold)
        case "summary": return ("text.append", "Summary", .hudMuted)
        default: return ("bubble.left", entry.kind.capitalized, head.color)
        }
    }

    private var claudeCard: some View {
        let shape = RoundedRectangle(cornerRadius: HUDMetrics.radius, style: .continuous)
        let open = entry.isOpenQuestion
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: style.icon).font(.system(size: 12, weight: .semibold))
                Text(style.title.uppercased()).font(.hudMono(10, weight: .bold))
                Spacer()
                Text(CodeConversationLayout.time(entry.at)).font(.caption2).foregroundStyle(Color.hudMuted)
            }
            .foregroundStyle(style.color)
            if entry.kind == "summary" {
                summaryBody
            } else {
                Text(entry.text).font(.body).foregroundStyle(Color.hudInk).textSelection(.enabled)
            }
            if entry.kind == "needs_you" {
                answerButtons(enabled: open)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(style.color.opacity(open ? 0.14 : 0.06), in: shape)
        .overlay(shape.strokeBorder(style.color.opacity(open ? 0.7 : 0.25), lineWidth: HUDMetrics.hairline))
        .opacity(entry.kind == "needs_you" && !open ? 0.7 : 1)
    }

    @ViewBuilder
    private var summaryBody: some View {
        Text(entry.text).font(.subheadline).foregroundStyle(Color.hudInk)
        if let archive = entry.archive {
            Text("Condensed \(entry.count ?? 0) messages · \(CodeConversationLayout.shortDate(entry.at))")
                .font(.caption).foregroundStyle(Color.hudMuted)
            Button("Show full history") { openArchive?(archive) }
                .font(.subheadline.weight(.semibold))
                .tint(.hudCyan)
        }
    }

    private func answerButtons(enabled: Bool) -> some View {
        let options = (entry.options?.isEmpty == false ? entry.options : nil) ?? ["Yes", "No"]
        return HStack(spacing: 8) {
            ForEach(options, id: \.self) { option in
                Button(option) {
                    Task { await viewModel.sendCodeMessage("[Code: \(project)] \(option)", replyTo: entry.id) }
                }
                .font(.subheadline.weight(.semibold))
                .buttonStyle(.bordered)
                .tint(.hudGold)
            }
        }
        .disabled(!enabled || !viewModel.isConnected)
    }
}

// MARK: - Archive

/// The older part of a condensed conversation, loaded from the phone or fetched from the PC once
struct CodeArchiveSheet: View {
    @ObservedObject var viewModel: SessionViewModel
    @ObservedObject var store: CodeConversationStore
    let project: String
    let name: String
    /// The archive shown – a summary inside it opens the older archive it points to in its place
    @State private var shown: String?
    @State private var entries: [CodeEntry]?
    @Environment(\.dismiss) private var dismiss

    private var current: String { shown ?? name }

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    if let loaded = entries {
                        ForEach(CodeConversationLayout.groups(loaded)) { group in
                            CodeEntryGroupView(group: group, project: project, viewModel: viewModel) { older in
                                shown = older
                                entries = nil
                                Task { await load() }
                            }
                        }
                    } else if viewModel.isConnected {
                        ProgressView("Loading the history…").frame(maxWidth: .infinity).padding(.top, 40)
                    } else {
                        Text("This part is on the server – connect to see it.")
                            .foregroundStyle(Color.hudMuted).padding(.top, 40)
                    }
                }
                .padding(16)
            }
            .background(HUDBackdrop().ignoresSafeArea())
            .navigationTitle("Full history")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Done") { dismiss() } }
            }
        }
        .task { await load() }
        .onReceive(store.$archivesLoaded) { _ in
            if entries == nil { entries = store.archive(project: project, name: current) }
        }
    }

    private func load() async {
        entries = store.archive(project: project, name: current)
        if entries == nil { try? await viewModel.bridge.requestCodeArchive(project: project, archive: current) }
    }
}
