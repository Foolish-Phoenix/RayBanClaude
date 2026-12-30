import Foundation
import UniformTypeIdentifiers
import WebKit

/// What can be run from a project on the iPhone
enum RunKind: Identifiable, Hashable {
    /// A web page (index.html at the project root)
    case web(entry: String)
    /// A Python file, run with Pyodide
    case python(file: String)

    var id: String {
        switch self {
        case .web(let entry): return "web:\(entry)"
        case .python(let file): return "py:\(file)"
        }
    }

    var title: String {
        switch self {
        case .web: return "Run the web page"
        case .python(let file): return "Run \(file)"
        }
    }

    var icon: String {
        switch self {
        case .web: return "safari"
        case .python: return "play.fill"
        }
    }
}

/// Code mode: running projects on the iPhone.
///
/// Everything is served to a `WKWebView` through the custom scheme `balaur-run://local/…` (one origin):
/// `/project/<path>` from the project folder, `/pyodide/<file>` from the cached Pyodide, `/app/runner.html` (the Python
/// runner page). WKWebView will not `fetch()` file:// URLs, which web pages loading data and Pyodide's .wasm need.
/// The web view gets no script message handler: project code cannot reach the app.
enum CodeRunner {
    static let scheme = "balaur-run"
    static let host = "local"
    static var base: String { "\(scheme)://\(host)" }

    /// Run options for a project: index.html first, then Python files (main.py first)
    static func runKinds(in folder: URL) -> [RunKind] {
        let fm = FileManager.default
        var kinds: [RunKind] = []
        if fm.fileExists(atPath: folder.appendingPathComponent("index.html").path) { kinds.append(.web(entry: "index.html")) }
        let base = folder.standardizedFileURL.path + "/"
        let walker = fm.enumerator(at: folder, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])
        let python = (walker?.allObjects as? [URL] ?? [])
            .filter { $0.pathExtension.lowercased() == "py" }
            .map { String($0.standardizedFileURL.path.dropFirst(base.count)) }
            .sorted { ($0 == "main.py" ? 0 : 1, $0) < ($1 == "main.py" ? 0 : 1, $1) }
        return kinds + python.map { RunKind.python(file: $0) }
    }

    /// The start URL for a run
    static func startURL(for kind: RunKind) -> URL? {
        switch kind {
        case .web(let entry):
            return URL(string: "\(base)/project/\(entry)")
        case .python(let file):
            var comps = URLComponents(string: "\(base)/app/runner.html")
            comps?.queryItems = [URLQueryItem(name: "file", value: file)]
            return comps?.url
        }
    }

    /// The project folder zipped for the share sheet (a temporary file)
    static func zip(folder: URL) -> URL? {
        var result: URL?
        var coordinationError: NSError?
        NSFileCoordinator().coordinate(readingItemAt: folder, options: .forUploading, error: &coordinationError) { zipped in
            let target = FileManager.default.temporaryDirectory.appendingPathComponent("\(folder.lastPathComponent).zip")
            try? FileManager.default.removeItem(at: target)
            if (try? FileManager.default.copyItem(at: zipped, to: target)) != nil { result = target }
        }
        return result
    }

    static func mimeType(for url: URL) -> String {
        switch url.pathExtension.lowercased() {
        case "wasm": return "application/wasm"
        case "mjs", "js": return "text/javascript"
        case "html", "htm": return "text/html"
        case "json": return "application/json"
        case "css": return "text/css"
        case "zip": return "application/zip"
        default: return UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        }
    }

    // MARK: The Python runner page

    static let runnerHTML = #"""
    <!doctype html>
    <html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      body { margin: 0; background: #050507; color: #F4F4F5; font: 14px ui-monospace, Menlo, monospace; }
      header { padding: 12px 16px; color: #A1A1AA; border-bottom: 1px solid rgba(255,255,255,.08); }
      pre { margin: 0; padding: 16px; white-space: pre-wrap; word-break: break-word; }
      .err { color: #F87171; } .done { color: #10B981; }
    </style></head>
    <body><header id="title">Starting Python…</header><pre id="out"></pre>
    <script type="module">
      const out = document.getElementById('out')
      const title = document.getElementById('title')
      const write = (text, cls) => { const s = document.createElement('span'); if (cls) s.className = cls; s.textContent = text; out.appendChild(s); window.scrollTo(0, document.body.scrollHeight) }
      const file = new URLSearchParams(location.search).get('file') || 'main.py'
      try {
        const { loadPyodide } = await import('/pyodide/pyodide.mjs')
        const pyodide = await loadPyodide({ indexURL: '/pyodide/' })
        pyodide.setStdout({ batched: s => write(s + '\n') })
        pyodide.setStderr({ batched: s => write(s + '\n', 'err') })
        pyodide.setStdin({ stdin: () => { const v = window.prompt('Input'); return v === null ? '' : v } })
        const files = await (await fetch('/project/.files.json')).json()
        pyodide.FS.mkdirTree('/project')
        for (const path of files) {
          const data = new Uint8Array(await (await fetch('/project/' + path.split('/').map(encodeURIComponent).join('/'))).arrayBuffer())
          const dir = '/project/' + path.split('/').slice(0, -1).join('/')
          pyodide.FS.mkdirTree(dir)
          pyodide.FS.writeFile('/project/' + path, data)
        }
        pyodide.runPython("import os, sys; os.chdir('/project'); sys.path.insert(0, '/project')")
        title.textContent = 'Running ' + file
        const code = new TextDecoder().decode(pyodide.FS.readFile('/project/' + file))
        await pyodide.runPythonAsync(code, { filename: file })
        write('\n— finished —\n', 'done')
        title.textContent = file + ' finished'
      } catch (e) {
        write(String(e && e.message ? e.message : e) + '\n', 'err')
        title.textContent = file + ' stopped with an error'
      }
    </script></body></html>
    """#
}

/// Serves `balaur-run://local/…` to the run screen's web view
final class CodeSchemeHandler: NSObject, WKURLSchemeHandler {
    private let projectFolder: URL
    private let pyodideFolder: URL
    private static let maxListedFiles = 500

    init(projectFolder: URL, pyodideFolder: URL) {
        self.projectFolder = projectFolder.standardizedFileURL
        self.pyodideFolder = pyodideFolder.standardizedFileURL
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == CodeRunner.host else { return fail(task) }
        let path = url.path // percent-decoded
        if path == "/app/runner.html" {
            return respond(task, url: url, data: Data(CodeRunner.runnerHTML.utf8), mime: "text/html")
        }
        if path == "/project/.files.json" {
            let data = (try? JSONSerialization.data(withJSONObject: listFiles())) ?? Data("[]".utf8)
            return respond(task, url: url, data: data, mime: "application/json")
        }
        if let rel = path.stripping(prefix: "/project/"), let file = inside(projectFolder, rel) {
            return serve(task, url: url, file: file)
        }
        if let rel = path.stripping(prefix: "/pyodide/"), let file = inside(pyodideFolder, rel) {
            return serve(task, url: url, file: file)
        }
        fail(task)
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    /// A file inside the folder, or nil (no "..", no absolute paths, no symlinks pointing out)
    private func inside(_ folder: URL, _ rel: String) -> URL? {
        guard CodeStore.isSafe(path: rel) else { return nil }
        let candidate = folder.appendingPathComponent(rel).resolvingSymlinksInPath().standardizedFileURL
        let root = folder.resolvingSymlinksInPath().standardizedFileURL.path + "/"
        var isDir: ObjCBool = false
        guard candidate.path.hasPrefix(root), FileManager.default.fileExists(atPath: candidate.path, isDirectory: &isDir), !isDir.boolValue
        else { return nil }
        return candidate
    }

    /// Every file of the project (relative paths), for the Python runner
    private func listFiles() -> [String] {
        let base = projectFolder.path + "/"
        let walker = FileManager.default.enumerator(at: projectFolder, includingPropertiesForKeys: [.isRegularFileKey],
                                                    options: [.skipsHiddenFiles])
        return (walker?.allObjects as? [URL] ?? [])
            .filter { (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true }
            .map { String($0.standardizedFileURL.path.dropFirst(base.count)) }
            .prefix(Self.maxListedFiles)
            .map { $0 }
    }

    private func serve(_ task: WKURLSchemeTask, url: URL, file: URL) {
        guard let data = try? Data(contentsOf: file) else { return fail(task) }
        respond(task, url: url, data: data, mime: CodeRunner.mimeType(for: file))
    }

    private func respond(_ task: WKURLSchemeTask, url: URL, data: Data, mime: String) {
        let headers = ["Content-Type": mime, "Content-Length": String(data.count), "Cache-Control": "no-store"]
        guard let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) else {
            return fail(task)
        }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    private func fail(_ task: WKURLSchemeTask) {
        let url = task.request.url ?? URL(string: "\(CodeRunner.base)/")!
        if let response = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/plain"]) {
            task.didReceive(response)
            task.didReceive(Data("Not found".utf8))
        }
        task.didFinish()
    }
}

private extension String {
    func stripping(prefix: String) -> String? {
        hasPrefix(prefix) ? String(dropFirst(prefix.count)) : nil
    }
}

/// Pyodide (Python for the web view), downloaded once and kept in Application Support
@MainActor
final class PyodideCache: ObservableObject {
    enum State: Equatable {
        case missing
        case downloading(Double)
        case ready
        case failed(String)
    }

    static let version = "0.27.8"
    private static let source = "https://cdn.jsdelivr.net/pyodide/v\(version)/full/"
    private static let files = ["pyodide.mjs", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"]

    static let shared = PyodideCache()

    @Published private(set) var state: State = .missing

    let folder: URL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Pyodide", isDirectory: true)
        .appendingPathComponent(version, isDirectory: true)

    private init() {
        state = isComplete ? .ready : .missing
    }

    private var isComplete: Bool {
        Self.files.allSatisfy { FileManager.default.fileExists(atPath: folder.appendingPathComponent($0).path) }
    }

    /// Downloads every file into a temporary folder and moves it in place only when all arrived (no partial copies)
    func download() async {
        guard state != .ready, !isDownloading else { return }
        state = .downloading(0)
        let fm = FileManager.default
        let staging = fm.temporaryDirectory.appendingPathComponent("pyodide-\(UUID().uuidString)", isDirectory: true)
        do {
            try fm.createDirectory(at: staging, withIntermediateDirectories: true)
            for (index, name) in Self.files.enumerated() {
                guard let url = URL(string: Self.source + name) else { throw URLError(.badURL) }
                let (temp, response) = try await URLSession.shared.download(from: url)
                guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
                try fm.moveItem(at: temp, to: staging.appendingPathComponent(name))
                state = .downloading(Double(index + 1) / Double(Self.files.count))
            }
            try fm.createDirectory(at: folder.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? fm.removeItem(at: folder)
            try fm.moveItem(at: staging, to: folder)
            state = .ready
        } catch {
            try? fm.removeItem(at: staging)
            ErrorLog.shared.add("Python download failed: \(error.localizedDescription)", source: "Code")
            state = .failed("Python could not be downloaded – check the internet connection and try again.")
        }
    }

    private var isDownloading: Bool {
        if case .downloading = state { return true }
        return false
    }
}
