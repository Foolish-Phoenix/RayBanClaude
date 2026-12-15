import SwiftUI
import UIKit

// Pieces of the Balaur design: tab bar, guide card, pinned photo, running-mode banner, reply buttons, Memory tab.

enum AppTab: String, CaseIterable, Identifiable {
    case live, gallery, memory, conversations, books, settings

    var id: String { rawValue }

    var title: String {
        switch self {
        case .live: return "Live"
        case .gallery: return "Gallery"
        case .memory: return "Memory"
        case .conversations: return "Conversations"
        case .books: return "Books"
        case .settings: return "Settings"
        }
    }

    var icon: String {
        switch self {
        case .live: return "waveform"
        case .gallery: return "photo.on.rectangle"
        case .memory: return "brain"
        case .conversations: return "bubble.left.and.bubble.right"
        case .books: return "books.vertical"
        case .settings: return "gearshape"
        }
    }
}

/// Floating tab bar; the active tab is lit in the head color
struct AppTabBar: View {
    @Binding var selection: AppTab
    var tint: Color = .hudCyan
    /// Code questions waiting for an answer – a dot on the Conversations tab (its Code page)
    var codeBadge: Int = 0

    var body: some View {
        HStack(spacing: 4) {
            ForEach(AppTab.allCases) { tab in
                let active = selection == tab
                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    selection = tab
                } label: {
                    VStack(spacing: 3) {
                        Image(systemName: tab.icon).font(.system(size: 17, weight: active ? .semibold : .regular))
                            .overlay(alignment: .topTrailing) {
                                if tab == .conversations, codeBadge > 0 {
                                    Circle().fill(Color.hudGold).frame(width: 8, height: 8).offset(x: 6, y: -3)
                                }
                            }
                        Text(tab.title).font(.system(size: 10, weight: .semibold))
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                    }
                    .foregroundStyle(active ? tint : Color.hudMuted)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .background(active ? tint.opacity(0.14) : Color.clear,
                                in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tab == .conversations && codeBadge > 0 ? "\(tab.title), \(codeBadge) waiting" : tab.title)
                .accessibilityAddTraits(active ? .isSelected : [])
            }
        }
        .padding(6)
        .background(Color.hudSurface.opacity(0.96), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous)
            .strokeBorder(Color.hudLine, lineWidth: HUDMetrics.hairline))
        .shadow(color: .black.opacity(0.5), radius: 16, y: 6)
        .padding(.horizontal, 16)
        .padding(.bottom, 4)
        .animation(.easeInOut(duration: 0.2), value: selection)
    }
}

/// The tab bar with the Code badge, redrawn when a Code conversation changes
struct AppTabBarHost: View {
    @Binding var selection: AppTab
    var tint: Color
    @ObservedObject var conversations: CodeConversationStore

    var body: some View {
        AppTabBar(selection: $selection, tint: tint, codeBadge: conversations.unansweredCount)
    }
}

/// "Code: Tip Calc – working…" on the Live screen while Claude works on a project; tapping it opens the Code page
struct CodeWorkingPill: View {
    @ObservedObject var conversations: CodeConversationStore
    var open: () -> Void

    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            if let project = conversations.workingProject(now: context.date) {
                Button(action: open) {
                    StatusPill(icon: "chevron.left.forwardslash.chevron.right", text: "Code: \(project) – working…", color: .hudCyan)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens the Code tab")
            }
        }
    }
}

/// Step-by-step / shopping: one item at a time
struct GuideCard: View {
    let guide: GuideState
    let onCommand: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: guide.kind == .shopping ? "cart" : "list.number").foregroundStyle(Color.hudCyan)
                Text(guide.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.hudInk).lineLimit(1)
                Spacer()
                Text("\(guide.step) / \(guide.total)").font(.hudMono(11, weight: .semibold)).foregroundStyle(Color.hudMuted)
            }
            ProgressView(value: Double(guide.step), total: Double(guide.total)).tint(.hudCyan)
            Text(guide.text).font(.subheadline).foregroundStyle(Color.hudInk).lineLimit(4)
            HStack(spacing: 8) {
                guideButton("Back", icon: "chevron.left", command: "back")
                guideButton("Repeat", icon: "arrow.counterclockwise", command: "repeat")
                guideButton(guide.kind == .shopping ? "Got it" : "Next", icon: "chevron.right",
                            command: guide.kind == .shopping ? "got it" : "next", primary: true)
                Spacer()
                Button { onCommand("stop") } label: { Image(systemName: "xmark").foregroundStyle(Color.hudMuted) }
                    .accessibilityLabel("Stop the guide")
            }
        }
        .padding(14)
        .hudPanel(border: .hudLineStrong, accent: .hudCyan)
    }

    private func guideButton(_ title: String, icon: String, command: String, primary: Bool = false) -> some View {
        Button { onCommand(command) } label: {
            Label(title, systemImage: icon)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(primary ? Color.hudBackground : Color.hudInk)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(primary ? Color.hudCyan : Color.hudSurface, in: RoundedRectangle(cornerRadius: HUDMetrics.radius))
        }
        .buttonStyle(.plain)
    }
}

/// Pin & Compare: the pinned "before" photo with a "Compare now" button
struct PinnedPhotoCard: View {
    let photo: GalleryStore.Photo
    let onCompare: () -> Void
    let onUnpin: () -> Void
    @State private var thumbnail: UIImage?

    private static let side: CGFloat = 48

    var body: some View {
        HStack(spacing: 10) {
            Color.hudSurface
                .frame(width: Self.side, height: Self.side)
                .overlay { if let thumbnail { Image(uiImage: thumbnail).resizable().scaledToFill() } }
                .clipShape(RoundedRectangle(cornerRadius: HUDMetrics.radius / 2))
            VStack(alignment: .leading, spacing: 2) {
                Label("Pinned", systemImage: "pin.fill").font(.hudMono(10, weight: .bold)).foregroundStyle(Color.hudGold)
                Text(photo.title).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.hudInk).lineLimit(1)
            }
            Spacer()
            Button(action: onCompare) {
                Text("Compare now")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Color.hudBackground)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(Color.hudGold, in: RoundedRectangle(cornerRadius: HUDMetrics.radius))
            }
            .buttonStyle(.plain)
            Button(action: onUnpin) { Image(systemName: "pin.slash").foregroundStyle(Color.hudMuted) }
                .accessibilityLabel("Unpin")
        }
        .padding(10)
        .hudPanel(border: Color.hudGold.opacity(0.5), accent: .hudGold)
        .task(id: photo.url) { thumbnail = await GalleryStore.thumbnail(for: photo.url, side: Self.side * 2) }
    }
}

/// Watch & alert or translator running – with a stop button
struct RunningModeBanner: View {
    let icon: String
    let color: Color
    let title: String
    let detail: String
    let stopLabel: String
    let onStop: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: icon).foregroundStyle(color).symbolEffect(.pulse, isActive: true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.hudInk).lineLimit(1)
                if !detail.isEmpty { Text(detail).font(.caption).foregroundStyle(Color.hudMuted).lineLimit(2) }
            }
            Spacer()
            if !stopLabel.isEmpty {
                Button(stopLabel, action: onStop)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(color)
            }
        }
        .padding(12)
        .hudPanel(border: color.opacity(0.5), accent: color)
    }
}

/// One-tap buttons under an answer
struct ReplyActionButtons: View {
    let actions: [ReplyAction]
    let onTap: (ReplyAction) -> Void

    var body: some View {
        HStack(spacing: 6) {
            ForEach(actions) { action in
                Button { onTap(action) } label: {
                    Label(action.label, systemImage: action.icon)
                        .font(.system(size: 11, weight: .semibold))
                        .lineLimit(1)
                        .foregroundStyle(Color.hudCyan)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 5)
                        .background(Color.hudCyan.opacity(0.12), in: Capsule())
                        .overlay(Capsule().strokeBorder(Color.hudCyan.opacity(0.4), lineWidth: HUDMetrics.hairline))
                }
                .buttonStyle(.plain)
            }
        }
    }
}

/// One meeting recording: play/share the audio and the transcript
struct RecordingRow: View {
    let recording: MeetingRecordings.Recording

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Image(systemName: "waveform").foregroundStyle(Color.hudCyan)
                Text(recording.name).font(.headline).foregroundStyle(Color.hudInk).lineLimit(1)
                Spacer()
                Text(ContentView.clock(recording.duration)).font(.caption).monospacedDigit().foregroundStyle(Color.hudMuted)
            }
            HStack(spacing: 8) {
                ShareLink(item: recording.url) { Label("Audio", systemImage: "square.and.arrow.up") }
                if let transcript = recording.transcriptURL {
                    ShareLink(item: transcript) { Label("Transcript", systemImage: "doc.text") }
                }
            }
            .buttonStyle(.bordered)
            .font(.caption)
            .tint(.hudCyan)
        }
        .padding(.vertical, 4)
    }
}

/// Notes taken while Claude couldn't be reached – shown only when there are some
struct OfflineNotesSection: View {
    @ObservedObject var notes: OfflineNotes
    let canSend: Bool
    let onSend: (OfflineNotes.Note) -> Void

    var body: some View {
        if !notes.notes.isEmpty {
            Section {
                ForEach(notes.notes) { note in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(note.text).foregroundStyle(Color.hudInk)
                        HStack {
                            Text(note.date.formatted(.relative(presentation: .named))).font(.caption2).foregroundStyle(Color.hudMuted)
                            Spacer()
                            Button { onSend(note) } label: { Label("Send to server", systemImage: "arrow.up.circle") }
                                .buttonStyle(.bordered).font(.caption).tint(.hudCyan)
                                .disabled(!canSend)
                        }
                    }
                    .padding(.vertical, 4)
                    .swipeActions {
                        Button(role: .destructive) { notes.remove(note) } label: { Label("Delete", systemImage: "trash") }
                    }
                }
            } header: {
                Text("Notes on this iPhone")
            } footer: {
                Text("Taken while the PC was away. Send them to the server's notes once it is connected.")
            }
        }
    }
}

/// Memory tab: notes on the server and what Claude remembers about you
struct MemoryTab: View {
    @ObservedObject var viewModel: SessionViewModel

    var body: some View {
        NavigationStack {
            List {
                Group {
                    Section {
                        if viewModel.notesLoading && viewModel.notes.isEmpty {
                            ProgressView().tint(.hudCyan)
                        } else if viewModel.notes.isEmpty {
                            Text(viewModel.isConnected ? "No notes yet – say “Hey Balaur, note: …”" : "Notes live on the server – connect to the PC to see them.")
                                .foregroundStyle(Color.hudMuted)
                        }
                        ForEach(viewModel.notes) { note in
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text(note.name).font(.headline).foregroundStyle(Color.hudInk)
                                    if !note.folder.isEmpty {
                                        Text(note.folder).font(.caption).foregroundStyle(Color.hudMuted)
                                    }
                                    Spacer()
                                    Text(note.updated.formatted(.relative(presentation: .named))).font(.caption2).foregroundStyle(Color.hudMuted)
                                }
                                if !note.summary.isEmpty {
                                    Text(note.summary).font(.subheadline).foregroundStyle(Color.hudMuted).lineLimit(2)
                                }
                                HStack(spacing: 8) {
                                    Button { viewModel.readNote(note) } label: { Label("Read it to me", systemImage: "speaker.wave.2") }
                                    Button { viewModel.addToNote(note) } label: { Label("Add to it", systemImage: "plus.bubble") }
                                }
                                .buttonStyle(.bordered)
                                .font(.caption)
                                .tint(.hudCyan)
                            }
                            .padding(.vertical, 4)
                        }
                    } header: {
                        Text("Notes on the server")
                    } footer: {
                        Text("Say “note: …” or “write down …” to add one, “what notes do I have?” to hear them.")
                    }

                    OfflineNotesSection(notes: viewModel.offlineNotes, canSend: viewModel.isConnected) { viewModel.sendOfflineNote($0) }

                    Section {
                        if viewModel.recordings.isEmpty {
                            Text("No recordings yet – say “Hey Balaur, record this meeting”.")
                                .foregroundStyle(Color.hudMuted)
                        }
                        ForEach(viewModel.recordings) { recording in
                            RecordingRow(recording: recording)
                                .swipeActions {
                                    Button(role: .destructive) { viewModel.deleteRecording(recording) } label: {
                                        Label("Delete", systemImage: "trash")
                                    }
                                }
                        }
                    } header: {
                        Text("Meeting recordings")
                    } footer: {
                        Text("Kept on this iPhone only. When you stop, Balaur writes it down and Claude saves a summary as a note.")
                    }

                    Section {
                        NavigationLink {
                            MemoryView(memory: viewModel.memory, enabled: $viewModel.config.memoryEnabled)
                                .navigationTitle("What Claude remembers")
                        } label: {
                            Label("What Claude remembers (\(viewModel.memory.items.count))", systemImage: "brain")
                        }
                    }
                }
                .hudSection()
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Memory")
            .hudList()
            .refreshable { viewModel.requestNotes(); viewModel.refreshRecordings() }
            .onAppear { viewModel.requestNotes(); viewModel.refreshRecordings() }
        }
    }
}
