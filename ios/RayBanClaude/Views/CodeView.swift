import SwiftUI
import UIKit

// Code mode: the Code tab – projects Claude built on the server, copied to this iPhone, shown and run here.

struct CodeTab: View {
    @ObservedObject var viewModel: SessionViewModel
    @ObservedObject var store: CodeStore
    @State private var askingName = false
    @State private var newName = ""

    var body: some View {
        NavigationStack {
            List {
                Group {
                    Section {
                        if store.projects.isEmpty {
                            Text("No code projects yet. Say “Hey Balaur, new code project” or tap New project.")
                                .foregroundStyle(Color.hudMuted)
                        }
                        ForEach(store.projects) { project in
                            NavigationLink {
                                CodeProjectView(viewModel: viewModel, store: store, name: project.name)
                            } label: {
                                CodeProjectRow(project: project, syncing: store.syncing.contains(project.name))
                            }
                        }
                    } header: {
                        Text("Projects")
                    } footer: {
                        Text("Claude builds them on the server; a copy is kept on this iPhone (Files → On My iPhone → Balaur) unless you say “keep it on the server only”.")
                    }
                }
                .hudSection()
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Code")
            .hudList()
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        newName = ""
                        askingName = true
                    } label: {
                        Label("New project", systemImage: "plus")
                    }
                    .disabled(!viewModel.isConnected)
                }
            }
            .safeAreaInset(edge: .bottom) {
                if !viewModel.isConnected {
                    Text("New projects need the server.")
                        .font(.footnote)
                        .foregroundStyle(Color.hudMuted)
                        .padding(.bottom, 70)
                }
            }
            .refreshable { try? await viewModel.bridge.requestCodeProjects() }
            .alert("New project", isPresented: $askingName) {
                TextField("Project name", text: $newName)
                Button("Create") {
                    let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !name.isEmpty else { return }
                    Task { await viewModel.sendCodeRequest("[Code] New project: \(name)") }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Claude makes the folder on the server, then tell it what to build.")
            }
        }
    }
}

struct CodeProjectRow: View {
    let project: CodeStore.CodeProject
    let syncing: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                Text(project.name).font(.headline).foregroundStyle(Color.hudInk)
                Spacer()
                if syncing { ProgressView().controlSize(.small).tint(.hudCyan) }
                CodeBadge(state: project.state)
            }
            if !project.firstLine.isEmpty {
                Text(project.firstLine).font(.subheadline).foregroundStyle(Color.hudMuted).lineLimit(2)
            }
            if let updated = project.updated {
                Text("updated \(updated.formatted(.relative(presentation: .named)))")
                    .font(.caption2).foregroundStyle(Color.hudMuted)
            }
        }
        .padding(.vertical, 4)
    }
}

struct CodeBadge: View {
    let state: CodeStore.CodeProjectState

    var body: some View {
        Text(state.badge)
            .font(.caption2.weight(.semibold))
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .foregroundStyle(color)
            .background(color.opacity(0.14), in: Capsule())
    }

    private var color: Color {
        switch state {
        case .onPhone: return .hudOK
        case .serverOnly: return .hudMuted
        case .tooBig: return .hudWarn
        case .notOnServer: return .hudBad
        }
    }
}

// MARK: - One project

/// "Conversation" at the top of a project, with the questions waiting for an answer
struct CodeConversationRow: View {
    @ObservedObject var viewModel: SessionViewModel
    @ObservedObject var store: CodeConversationStore
    let project: String

    var body: some View {
        let waiting = store.unanswered(in: project)
        let last = store.threads[project]?.last
        NavigationLink {
            CodeConversationView(viewModel: viewModel, project: project)
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "bubble.left.and.bubble.right").foregroundStyle(Color.hudCyan)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Conversation").foregroundStyle(Color.hudInk)
                    if let last {
                        Text(last.text).font(.caption).foregroundStyle(Color.hudMuted).lineLimit(1)
                    }
                }
                Spacer()
                if waiting > 0 {
                    Text("\(waiting)")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Color.hudBackground)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(Color.hudGold, in: Capsule())
                        .accessibilityLabel("\(waiting) waiting for your answer")
                }
            }
        }
    }
}

struct CodeProjectView: View {
    @ObservedObject var viewModel: SessionViewModel
    @ObservedObject var store: CodeStore
    let name: String
    @State private var asking = false
    @State private var question = ""
    @State private var running: RunKind?
    @State private var shareURL: URL?

    private var project: CodeStore.CodeProject? { store.projects.first { $0.name == name } }

    var body: some View {
        List {
            Group {
                Section {
                    CodeConversationRow(viewModel: viewModel, store: viewModel.conversations, project: name)
                }
                if let project {
                    Section("Summary") {
                        if project.summary.isEmpty {
                            Text("No summary yet.").foregroundStyle(Color.hudMuted)
                        } else {
                            Text(Self.markdown(project.summary)).foregroundStyle(Color.hudInk).textSelection(.enabled)
                        }
                    }
                    let kinds = CodeRunner.runKinds(in: project.folder)
                    if project.state == .onPhone || project.state == .notOnServer, !kinds.isEmpty {
                        Section("Run") {
                            ForEach(kinds) { kind in
                                Button { running = kind } label: { Label(kind.title, systemImage: kind.icon) }
                                    .tint(.hudCyan)
                            }
                        }
                    }
                    Section("Files") {
                        switch project.state {
                        case .serverOnly:
                            Text("Kept on the server only – say “copy it to my phone” to get the files here.").foregroundStyle(Color.hudMuted)
                        case .tooBig:
                            Text("Too big for the phone (over 500 files or 25 MB) – it stays on the server.").foregroundStyle(Color.hudMuted)
                        case .onPhone, .notOnServer:
                            CodeFileTree(folder: project.folder)
                        }
                    }
                }
            }
            .hudSection()
        }
        .listStyle(.insetGrouped)
        .navigationTitle(name)
        .navigationBarTitleDisplayMode(.inline)
        .hudList()
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button { asking = true } label: { Label("Ask Claude…", systemImage: "bubble.left") }
                    .disabled(!viewModel.isConnected)
                if project?.state == .onPhone || project?.state == .notOnServer {
                    Button { shareURL = project.flatMap { CodeRunner.zip(folder: $0.folder) } } label: {
                        Label("Share", systemImage: "square.and.arrow.up")
                    }
                }
            }
        }
        .alert("Ask Claude about \(name)", isPresented: $asking) {
            TextField("e.g. make the buttons bigger", text: $question)
            Button("Send") {
                let text = question.trimmingCharacters(in: .whitespacesAndNewlines)
                question = ""
                guard !text.isEmpty else { return }
                Task { await viewModel.sendCodeRequest("[Code: \(name)] \(text)") }
            }
            Button("Cancel", role: .cancel) { question = "" }
        }
        .fullScreenCover(item: $running) { kind in
            if let project { CodeRunView(folder: project.folder, kind: kind) }
        }
        .sheet(item: Binding(get: { shareURL.map(ShareItem.init) }, set: { shareURL = $0?.url })) { item in
            ActivitySheet(items: [item.url])
        }
    }

    static func markdown(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
            ?? AttributedString(text)
    }
}

private struct ShareItem: Identifiable {
    let url: URL
    var id: URL { url }
}

/// The iOS share sheet
struct ActivitySheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

// MARK: - Files

/// A folder's files and subfolders (subfolders expand); .balaur.json is hidden
struct CodeFileTree: View {
    let folder: URL

    var body: some View {
        let entries = Self.entries(in: folder)
        if entries.isEmpty {
            Text("No files yet.").foregroundStyle(Color.hudMuted)
        }
        ForEach(entries, id: \.self) { url in
            if Self.isFolder(url) {
                DisclosureGroup {
                    CodeFileTree(folder: url)
                } label: {
                    Label(url.lastPathComponent, systemImage: "folder").foregroundStyle(Color.hudInk)
                }
            } else {
                NavigationLink {
                    CodeFileView(url: url)
                } label: {
                    Label(url.lastPathComponent, systemImage: CodeFileView.isImage(url) ? "photo" : "doc.text")
                        .foregroundStyle(Color.hudInk)
                }
            }
        }
    }

    static func isFolder(_ url: URL) -> Bool {
        (try? url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
    }

    static func entries(in folder: URL) -> [URL] {
        let items = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.isDirectoryKey])) ?? []
        return items
            .filter { $0.lastPathComponent != ".balaur.json" }
            .sorted { (isFolder($0) ? 0 : 1, $0.lastPathComponent.lowercased()) < (isFolder($1) ? 0 : 1, $1.lastPathComponent.lowercased()) }
    }
}

/// One file, read-only: text with line numbers, images as images
struct CodeFileView: View {
    let url: URL
    private static let imageExtensions: Set<String> = ["png", "jpg", "jpeg", "gif", "webp"]
    private static let maxBytes = 2 * 1_048_576

    static func isImage(_ url: URL) -> Bool { imageExtensions.contains(url.pathExtension.lowercased()) }

    var body: some View {
        Group {
            if Self.isImage(url), let image = UIImage(contentsOfFile: url.path) {
                ScrollView { Image(uiImage: image).resizable().scaledToFit().padding() }
            } else if let text = Self.text(of: url) {
                ScrollView([.vertical, .horizontal]) {
                    Text(Self.numbered(text))
                        .font(.system(.footnote, design: .monospaced))
                        .foregroundStyle(Color.hudInk)
                        .textSelection(.enabled)
                        .padding()
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                Text("Can't show this file – share it to open it elsewhere.")
                    .foregroundStyle(Color.hudMuted)
                    .padding()
            }
        }
        .background(Color.hudBackground)
        .navigationTitle(url.lastPathComponent)
        .navigationBarTitleDisplayMode(.inline)
    }

    static func text(of url: URL) -> String? {
        guard let data = try? Data(contentsOf: url), data.count <= maxBytes else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func numbered(_ text: String) -> String {
        let lines = text.components(separatedBy: "\n")
        let width = String(lines.count).count
        return lines.enumerated().map { index, line in
            let number = String(index + 1)
            return String(repeating: " ", count: width - number.count) + number + "  " + line
        }.joined(separator: "\n")
    }
}
