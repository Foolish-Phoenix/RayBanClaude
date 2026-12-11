import SwiftUI
import UIKit

// Pieces of the Balaur 3.1 design: tab bar, head picker, mic badge and the cards on the Live screen.

enum AppTab: String, CaseIterable, Identifiable {
    case live, gallery, memory, settings

    var id: String { rawValue }

    var title: String {
        switch self {
        case .live: return "Live"
        case .gallery: return "Gallery"
        case .memory: return "Memory"
        case .settings: return "Settings"
        }
    }

    var icon: String {
        switch self {
        case .live: return "waveform"
        case .gallery: return "photo.on.rectangle"
        case .memory: return "brain"
        case .settings: return "gearshape"
        }
    }
}

struct AppTabBar: View {
    @Binding var selection: AppTab

    var body: some View {
        HStack(spacing: 0) {
            ForEach(AppTab.allCases) { tab in
                let active = selection == tab
                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    selection = tab
                } label: {
                    VStack(spacing: 3) {
                        Image(systemName: tab.icon).font(.system(size: 17, weight: active ? .semibold : .regular))
                        Text(tab.title).font(.system(size: 10, weight: .medium))
                    }
                    .foregroundStyle(active ? Color.hudCyan : Color.hudMuted)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tab.title)
                .accessibilityAddTraits(active ? .isSelected : [])
            }
        }
        .padding(.horizontal, 8)
        .background(Color.hudBackground.opacity(0.96))
        .overlay(alignment: .top) { Rectangle().fill(Color.hudLine).frame(height: HUDMetrics.hairline) }
    }
}

/// Auto (Claude picks) or one fixed head for every question
struct HeadPicker: View {
    @Binding var chosen: Head?
    /// Names from the dashboard; the built-in ones otherwise
    let names: [Head: String]

    var body: some View {
        Menu {
            Picker("Who answers", selection: $chosen) {
                Label("Auto – Claude picks", systemImage: "wand.and.stars").tag(Head?.none)
                ForEach(Head.allCases) { head in
                    Label(names[head] ?? head.name, systemImage: head.icon).tag(Head?.some(head))
                }
            }
        } label: {
            let color = chosen?.color ?? Color.hudCyan
            HStack(spacing: 5) {
                Image(systemName: chosen?.icon ?? "wand.and.stars").font(.system(size: 12, weight: .semibold))
                Text(chosen.map { names[$0] ?? $0.name } ?? "Auto")
                    .font(.system(size: 12, weight: .semibold))
                    .lineLimit(1)
                    .fixedSize()
            }
            .foregroundStyle(color)
            .padding(.horizontal, 10)
            .frame(height: 36)
            .hudPanel(border: color.opacity(0.5))
        }
        .accessibilityLabel("Who answers: \(chosen.map { names[$0] ?? $0.name } ?? "Auto")")
    }
}

/// Where the microphone is: glasses, iPhone/AirPods, or off
struct MicRouteBadge: View {
    let glassesOn: Bool
    let listening: Bool

    var body: some View {
        let (icon, color, label): (String, Color, String) = glassesOn
            ? ("eyeglasses", .hudCyan, "Glasses mic")
            : listening ? ("mic.fill", .hudGold, AudioSessionManager.shared.currentRouteLabel) : ("mic.slash", .hudMuted, "Mic off")
        Image(systemName: icon)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(color)
            .frame(width: 36, height: 36)
            .hudPanel(border: .hudLineStrong)
            .accessibilityLabel(label)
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
            Button(stopLabel, action: onStop)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(color)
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
            .refreshable { viewModel.requestNotes() }
            .onAppear { viewModel.requestNotes() }
        }
    }
}
