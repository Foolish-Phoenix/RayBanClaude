import CryptoKit
import Foundation

/// Code mode: the phone copy of the projects Claude builds on the server.
///
/// Projects live in Documents/Balaur Projects/<name>/ (visible in the Files app). The server sends a manifest per
/// project (`code_sync` after each change, `code_projects` after connecting); the store downloads files whose
/// sha256 differs and deletes files the server no longer lists. The sync is one-way: server → phone.
/// A project switched to "server only" (or too big) loses its phone files but stays in the list;
/// a project missing on the server is kept and marked "Not on the server" – work is never deleted silently.
@MainActor
final class CodeStore: ObservableObject {
    struct CodeFile: Codable, Equatable {
        let path: String
        let size: Int
        let sha256: String
    }

    struct CodeManifest: Codable, Equatable {
        let project: String
        let phoneCopy: Bool
        let tooBig: Bool
        let summary: String
        let updated: String
        let files: [CodeFile]
    }

    enum CodeProjectState: String, Codable {
        case onPhone, serverOnly, tooBig, notOnServer

        var badge: String {
            switch self {
            case .onPhone: return "On phone"
            case .serverOnly: return "Server only"
            case .tooBig: return "Too big for the phone"
            case .notOnServer: return "Not on the server"
            }
        }
    }

    struct CodeProject: Identifiable, Equatable {
        let name: String
        var summary: String
        var updated: Date?
        var state: CodeProjectState
        let folder: URL
        var id: String { name }

        /// First line of the summary that is not a heading
        var firstLine: String {
            summary.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
                .first { !$0.isEmpty && !$0.hasPrefix("#") } ?? ""
        }
    }

    struct SyncPlan: Equatable {
        var downloads: [CodeFile]
        var deletions: [String]
    }

    /// What is kept per project next to the folders (index.json)
    private struct Info: Codable {
        var summary: String
        var updated: String
        var state: CodeProjectState
    }

    typealias Downloader = (_ project: String, _ path: String) async throws -> Data

    @Published private(set) var projects: [CodeProject] = []
    /// Project names being downloaded right now
    @Published private(set) var syncing: Set<String> = []

    static let root: URL = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Balaur Projects", isDirectory: true)
    private static let indexName = ".index.json"
    private var indexURL: URL { Self.root.appendingPathComponent(Self.indexName) }
    private var index: [String: Info] = [:]
    private let fileManager = FileManager.default
    private static let isoFormat: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    init() {
        try? fileManager.createDirectory(at: Self.root, withIntermediateDirectories: true)
        if let data = try? Data(contentsOf: indexURL), let saved = try? JSONDecoder().decode([String: Info].self, from: data) {
            index = saved
        }
        #if DEBUG
        Self.selfTest()
        #endif
        reload()
    }

    // MARK: Pure planning

    /// Which files to fetch and which to delete so the phone copy matches the manifest
    nonisolated static func plan(manifest: CodeManifest, local: [String: String]) -> SyncPlan {
        guard manifest.phoneCopy, !manifest.tooBig else {
            return SyncPlan(downloads: [], deletions: local.keys.sorted())
        }
        let listed = Set(manifest.files.map(\.path))
        return SyncPlan(
            downloads: manifest.files.filter { local[$0.path] != $0.sha256 },
            deletions: local.keys.filter { !listed.contains($0) }.sorted()
        )
    }

    /// Local projects the server no longer lists – kept, but marked "Not on the server"
    nonisolated static func missing(local: [String], listed: [String]) -> [String] {
        let known = Set(listed.map { $0.lowercased() })
        return local.filter { !known.contains($0.lowercased()) }.sorted()
    }

    /// A relative path from the server is checked again here: no "..", no absolute paths, no empty parts
    nonisolated static func isSafe(path: String) -> Bool {
        let parts = path.split(separator: "/", omittingEmptySubsequences: false)
        return !path.isEmpty && !path.hasPrefix("/") && parts.allSatisfy { !$0.isEmpty && $0 != "." && $0 != ".." }
    }

    /// A project name from the server, checked the way the server does (letters, digits, space, _ and -)
    nonisolated static func isSafe(name: String) -> Bool {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: " _-"))
        return !name.isEmpty && name.count <= 40 && !name.hasPrefix(" ")
            && name.unicodeScalars.allSatisfy(allowed.contains)
    }

    // MARK: Applying manifests

    /// Syncs per project, chained: a newer manifest waits until the one before it is done (no two at once)
    private var chains: [String: Task<Void, Never>] = [:]
    private var pending: [String: Int] = [:]

    /// One project changed on the server (`code_sync`). Manifests for the same project are applied one after
    /// another, in the order they arrived, so the last one the server sent always wins (files, summary and badge).
    func apply(_ manifest: CodeManifest, download: @escaping Downloader) async {
        guard Self.isSafe(name: manifest.project) else { return }
        let name = manifest.project
        let previous = chains[name]
        pending[name, default: 0] += 1
        syncing.insert(name)
        let task = Task { @MainActor in
            await previous?.value
            await self.run(manifest, download: download)
            self.pending[name, default: 1] -= 1
            if self.pending[name] == 0 {
                self.pending[name] = nil
                self.chains[name] = nil
                self.syncing.remove(name)
            }
        }
        chains[name] = task
        await task.value
    }

    private func run(_ manifest: CodeManifest, download: Downloader) async {
        let name = manifest.project
        let folder = Self.root.appendingPathComponent(name, isDirectory: true)
        let plan = Self.plan(manifest: manifest, local: localHashes(in: folder))
        plan.deletions.filter(Self.isSafe(path:)).forEach { try? fileManager.removeItem(at: folder.appendingPathComponent($0)) }
        var failed = false
        for file in plan.downloads where Self.isSafe(path: file.path) {
            do {
                let data = try await download(name, file.path)
                let target = folder.appendingPathComponent(file.path)
                try fileManager.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                try data.write(to: target, options: .atomic)
            } catch {
                failed = true
                ErrorLog.shared.add("Code project “\(name)”: \(file.path) not downloaded (\(error.localizedDescription))", source: "Code")
            }
        }
        removeEmptyFolders(in: folder)
        let state: CodeProjectState = manifest.tooBig ? .tooBig : manifest.phoneCopy ? .onPhone : .serverOnly
        // A failed file keeps the old sha locally, so the next sync tries it again
        if failed { ErrorLog.shared.add("Code project “\(name)” is not complete on the phone – it retries on the next sync", source: "Code") }
        index[name] = Info(summary: manifest.summary, updated: manifest.updated, state: state)
        save()
        reload()
    }

    /// Everything the server has (`code_projects`, after connecting)
    func applyAll(_ manifests: [CodeManifest], download: @escaping Downloader) async {
        for manifest in manifests { await apply(manifest, download: download) }
        let gone = Self.missing(local: Array(index.keys), listed: manifests.map(\.project))
        gone.forEach { index[$0]?.state = .notOnServer }
        if !gone.isEmpty { save() }
        reload()
    }

    /// Rebuilds the list from the index and the folders on disk, newest first
    func reload() {
        // Hidden folders (.conversations) are not projects
        let folders = (try? fileManager.contentsOfDirectory(at: Self.root, includingPropertiesForKeys: [.isDirectoryKey],
                                                             options: [.skipsHiddenFiles])) ?? []
        let onDisk = folders.filter { (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true }
            .map(\.lastPathComponent)
        let names = Set(onDisk).union(index.keys)
        projects = names.map { name in
            let info = index[name]
            return CodeProject(
                name: name,
                summary: info?.summary ?? "",
                updated: info.flatMap { Self.isoFormat.date(from: $0.updated) },
                state: info?.state ?? .notOnServer,
                folder: Self.root.appendingPathComponent(name, isDirectory: true)
            )
        }
        .sorted { ($0.updated ?? .distantPast) > ($1.updated ?? .distantPast) }
    }

    // MARK: Files on disk

    /// path → sha256 of every file in a project folder (relative paths with /)
    private func localHashes(in folder: URL) -> [String: String] {
        guard let walker = fileManager.enumerator(at: folder, includingPropertiesForKeys: [.isRegularFileKey]) else { return [:] }
        let base = folder.standardizedFileURL.path + "/"
        var result: [String: String] = [:]
        for case let url as URL in walker {
            guard (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true,
                  let data = try? Data(contentsOf: url) else { continue }
            let path = String(url.standardizedFileURL.path.dropFirst(base.count))
            result[path] = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        }
        return result
    }

    private func removeEmptyFolders(in folder: URL) {
        guard let walker = fileManager.enumerator(at: folder, includingPropertiesForKeys: [.isDirectoryKey]) else { return }
        let dirs = walker.compactMap { $0 as? URL }
            .filter { (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true }
            .sorted { $0.path.count > $1.path.count }
        dirs.filter { ((try? fileManager.contentsOfDirectory(atPath: $0.path)) ?? ["x"]).isEmpty }
            .forEach { try? fileManager.removeItem(at: $0) }
    }

    private func save() {
        guard let data = try? JSONEncoder().encode(index) else { return }
        try? data.write(to: indexURL, options: .atomic)
    }

    // MARK: Self-check (DEBUG builds; the project has no unit-test target)

    #if DEBUG
    static func selfTest() {
        let a = CodeFile(path: "index.html", size: 3, sha256: "aaa")
        let b = CodeFile(path: "js/app.js", size: 3, sha256: "bbb")
        func manifest(_ files: [CodeFile], phone: Bool = true, big: Bool = false) -> CodeManifest {
            CodeManifest(project: "Game", phoneCopy: phone, tooBig: big, summary: "", updated: "", files: files)
        }
        assert(plan(manifest: manifest([a]), local: ["index.html": "aaa"]) == SyncPlan(downloads: [], deletions: []))
        assert(plan(manifest: manifest([a]), local: ["index.html": "old"]) == SyncPlan(downloads: [a], deletions: []))
        assert(plan(manifest: manifest([a]), local: ["index.html": "aaa", "extra.txt": "x"]) == SyncPlan(downloads: [], deletions: ["extra.txt"]))
        assert(plan(manifest: manifest([a, b], phone: false), local: ["index.html": "aaa", "js/app.js": "bbb"])
               == SyncPlan(downloads: [], deletions: ["index.html", "js/app.js"]))
        assert(plan(manifest: manifest([], big: true), local: ["index.html": "aaa"]) == SyncPlan(downloads: [], deletions: ["index.html"]))
        assert(missing(local: ["A", "B"], listed: ["a"]) == ["B"])
        assert(isSafe(path: "sprites/hero 1.png") && !isSafe(path: "../x") && !isSafe(path: "/etc/x") && !isSafe(path: "a//b"))
        assert(isSafe(name: "Tip Calc") && !isSafe(name: "../x") && !isSafe(name: ".hidden"))
    }
    #endif
}
