import SwiftUI
import WebKit

/// Code mode: a project running full screen – a web page, or a Python file in the Pyodide runner page
struct CodeRunView: View {
    let folder: URL
    let kind: RunKind
    @ObservedObject private var python = PyodideCache.shared
    @Environment(\.dismiss) private var dismiss
    @State private var askDownload = false

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.hudBackground.ignoresSafeArea()
            content
            Button { dismiss() } label: {
                Image(systemName: "xmark.circle.fill")
                    .font(.system(size: 30))
                    .symbolRenderingMode(.palette)
                    .foregroundStyle(Color.hudInk, Color.hudSurface.opacity(0.9))
            }
            .padding(12)
            .accessibilityLabel("Close")
        }
        .onAppear { if needsPython && python.state == .missing { askDownload = true } }
        .alert("Download Python (about 10 MB)?", isPresented: $askDownload) {
            Button("Download") { Task { await python.download() } }
            Button("Not now", role: .cancel) { dismiss() }
        } message: {
            Text("It's needed once, then Python runs offline.")
        }
    }

    private var needsPython: Bool {
        if case .python = kind { return true }
        return false
    }

    @ViewBuilder
    private var content: some View {
        if !needsPython || python.state == .ready {
            CodeWebView(folder: folder, pyodideFolder: python.folder, start: CodeRunner.startURL(for: kind))
                .ignoresSafeArea(edges: .bottom)
        } else {
            VStack(spacing: 14) {
                switch python.state {
                case .downloading(let progress):
                    ProgressView(value: progress).tint(.hudCyan).frame(maxWidth: 240)
                    Text("Downloading Python…").foregroundStyle(Color.hudMuted)
                case .failed(let message):
                    Text(message).foregroundStyle(Color.hudBad).multilineTextAlignment(.center)
                    Button("Try again") { Task { await python.download() } }.buttonStyle(.bordered).tint(.hudCyan)
                case .missing, .ready:
                    Text("Python is not downloaded yet.").foregroundStyle(Color.hudMuted)
                    Button("Download Python") { Task { await python.download() } }.buttonStyle(.bordered).tint(.hudCyan)
                }
            }
            .padding(32)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

/// The web view: project files and Pyodide through `balaur-run://`, no native bridge, prompt() shown as an alert
struct CodeWebView: UIViewRepresentable {
    let folder: URL
    let pyodideFolder: URL
    let start: URL?

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(CodeSchemeHandler(projectFolder: folder, pyodideFolder: pyodideFolder),
                                   forURLScheme: CodeRunner.scheme)
        let view = WKWebView(frame: .zero, configuration: config)
        view.uiDelegate = context.coordinator
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = .clear
        if let start { view.load(URLRequest(url: start)) }
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKUIDelegate, WKNavigationDelegate {
        /// The page may load anything into frames and fetch the internet, but the screen itself never leaves the project
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            let mainFrame = action.targetFrame?.isMainFrame ?? true
            let local = action.request.url?.scheme == CodeRunner.scheme && action.request.url?.host == CodeRunner.host
            decisionHandler(!mainFrame || local ? .allow : .cancel)
        }

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
            present(on: webView, title: message, field: false) { _ in completionHandler() }
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            present(on: webView, title: message, field: false, cancel: true) { completionHandler($0 != nil) }
        }

        func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
            present(on: webView, title: prompt, field: true, cancel: true, text: defaultText, done: completionHandler)
        }

        private func present(on webView: WKWebView, title: String, field: Bool, cancel: Bool = false, text: String? = nil,
                             done: @escaping (String?) -> Void) {
            let alert = UIAlertController(title: title, message: nil, preferredStyle: .alert)
            if field { alert.addTextField { $0.text = text } }
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done(alert.textFields?.first?.text ?? "") })
            if cancel { alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done(nil) }) }
            guard let presenter = Self.topController(from: webView.window?.rootViewController) else { return done(nil) }
            presenter.present(alert, animated: true)
        }

        private static func topController(from root: UIViewController?) -> UIViewController? {
            var top = root
            while let next = top?.presentedViewController { top = next }
            return top
        }
    }
}
