import AppKit
import WebKit

// WebWindow is the one window: remuda's page in a WKWebView that keeps living while the window is hidden.
final class WebWindow: NSObject {
    let window: NSWindow
    let webView: WKWebView
    private(set) var server: Server
    var onBridge: ((Bridge, Any) -> Void)?
    var onOpenSettings: (() -> Void)?
    private var reloadDelay: TimeInterval = 1
    private var pendingReload: DispatchWorkItem?
    private var failures = 0 // loads in a row the server did not answer; the third puts the notice in the window

    // init makes the window; the cookie jar is the app's own and persists, or a throwaway one for a probe.
    init(server: Server, persistent: Bool = true) {
        self.server = server
        let config = WKWebViewConfiguration()
        config.websiteDataStore = persistent ? .default() : .nonPersistent()
        config.applicationNameForUserAgent = "remuda-mac/\(appVersion)"
        let announce = "window.remudaShell = Object.assign(window.remudaShell || {}, {native: true, version: \(jsLiteral(appVersion))});"
        config.userContentController.addUserScript(WKUserScript(source: announce, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820), configuration: config)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        super.init()
        config.userContentController.add(WeakScriptHandler(self), name: "remuda")
        window.title = "remuda"
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 360, height: 400)
        window.contentView = webView
        window.delegate = self
        if !window.setFrameUsingName("remuda") {
            window.center()
        }
        window.setFrameAutosaveName("remuda")
        webView.navigationDelegate = self
        webView.uiDelegate = self
    }

    // use points the window at another remuda and loads it.
    func use(server: Server) {
        self.server = server
        reloadDelay = 1
        failures = 0
        load()
    }

    // showUnreachable says in the window what the retries behind it cannot: the remuda the app points at does not
    // answer, and where to point it when the cockpit moved to another machine. The page replaces it once it answers.
    private func showUnreachable(_ reason: String) {
        let address = htmlEscaped(server.base.absoluteString)
        let html = """
        <!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark">
        <body style="font: 14px -apple-system, sans-serif; display: grid; place-items: center; height: 100vh; margin: 0">
        <div style="max-width: 460px; line-height: 1.5; padding: 24px">
        <h2 style="font-size: 18px; margin: 0 0 8px">remuda at \(address) does not answer</h2>
        <p>\(htmlEscaped(reason)). The app keeps trying and shows the page the moment it answers.</p>
        <p>If your cockpit runs on another machine now, paste its sign-in link (its address with <code>?token=…</code>) in <a href="remuda://settings">Settings</a>; the notifications follow it.</p>
        </div></body>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    // load opens the page signed in: the pairing token goes once and the server strips it after setting the cookie.
    func load() {
        pendingReload?.cancel()
        pendingReload = nil
        webView.load(URLRequest(url: server.signInURL))
    }

    // reloadLater loads the page again after a pause that grows while it keeps failing: remuda not up yet at login, the web process gone.
    private func reloadLater() {
        guard pendingReload == nil else { return }
        let delay = reloadDelay
        reloadDelay = min(reloadDelay * 2, 30)
        let reload = DispatchWorkItem { [weak self] in self?.load() }
        pendingReload = reload
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: reload)
    }

    func show() {
        window.makeKeyAndOrderFront(nil)
        activateApp()
    }

    func hide() {
        window.orderOut(nil)
    }

    // toggle hides the window when it is in front, else brings it up.
    func toggle() {
        if window.isVisible && NSApp.isActive && window.isKeyWindow {
            hide()
        } else {
            show()
        }
    }

    func select(machine: String, pane: String) { call("select", [machine, pane]) }
    func openPanel(_ name: String) { call("openPanel", [name]) }
    func openMode(_ mode: String) { call("openMode", [mode]) }

    private func call(_ function: String, _ args: [String]) {
        let list = args.map(jsLiteral).joined(separator: ", ")
        let source = "window.remudaShell && typeof window.remudaShell.\(function) === 'function' && window.remudaShell.\(function)(\(list)); undefined"
        webView.evaluateJavaScript(source) { _, _ in }
    }

    // signOut revokes the device the page signed in as, through the page itself so its cookie carries: a probe leaves none behind.
    func signOut(then done: @escaping () -> Void) {
        let source = """
        const list = await (await fetch('/api/devices')).json();
        const me = Array.isArray(list) ? list.find((d) => d.this) : null;
        if (me) await fetch('/api/devices/' + encodeURIComponent(me.id), {method: 'DELETE'});
        return Boolean(me);
        """
        webView.callAsyncJavaScript(source, arguments: [:], in: nil, in: .page) { _ in done() }
    }

    // received answers the page's own bridge only: a preview, the editor or a skillshare dashboard framed inside the
    // page runs on another origin, and must not reach what the app does with the owner's token (its alert switches).
    fileprivate func received(_ message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, isOurs(message.frameInfo.securityOrigin) else { return }
        guard let bridge = Bridge(message.body) else { return }
        onBridge?(bridge, message.body)
    }

    // isOurs says whether a frame is the page itself: the server's scheme, host and port, as the navigation rules read.
    private func isOurs(_ origin: WKSecurityOrigin) -> Bool {
        let scheme = (server.base.scheme ?? "http").lowercased()
        let host = (server.base.host ?? "").lowercased()
        let port = server.base.port ?? defaultPort(server.base.scheme)
        // WebKit reports a default port left out of the address as 0: normalize both sides to the scheme's own.
        let originPort = origin.port == 0 ? defaultPort(origin.protocol) : origin.port
        return origin.protocol.lowercased() == scheme && origin.host.lowercased() == host && originPort == port
    }

    // isOurs says whether the address is the server's; WebKit hands the host over lowercased, the pairing link may not be.
    private func isOurs(_ url: URL) -> Bool {
        url.host?.lowercased() == server.base.host?.lowercased() && (url.port ?? defaultPort(url.scheme)) == (server.base.port ?? defaultPort(server.base.scheme))
    }

    // isPage says whether the address is the page itself rather than another of the server's routes (the editor, a file).
    private func isPage(_ url: URL) -> Bool {
        isOurs(url) && (url.path.isEmpty || url.path == "/")
    }

    private func defaultPort(_ scheme: String?) -> Int { scheme == "https" ? 443 : 80 }
}

// WeakScriptHandler breaks the cycle WebKit would make by holding the window as its message handler.
private final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WebWindow?

    init(_ target: WebWindow) { self.target = target }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.received(message)
    }
}

extension WebWindow: NSWindowDelegate {
    // windowShouldClose hides the window instead: the app lives on in the menu bar.
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        hide()
        return false
    }
}

extension WebWindow: WKNavigationDelegate, WKDownloadDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.allow) }
        if url.scheme == "remuda" {
            if url.host == "settings" { onOpenSettings?() }
            return decisionHandler(.cancel)
        }
        if action.shouldPerformDownload || url.scheme == "blob" {
            return decisionHandler(.download)
        }
        let external = (url.scheme == "http" || url.scheme == "https") && !isOurs(url)
        if external && action.targetFrame?.isMainFrame != false {
            NSWorkspace.shared.open(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }

    // didFailProvisionalNavigation tries the page again when the server could not be reached; a cancelled load is left alone.
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let failure = error as NSError
        guard failure.domain == NSURLErrorDomain, failure.code != NSURLErrorCancelled else { return }
        failures += 1
        if failures == 3 { showUnreachable(failure.localizedDescription) }
        reloadLater()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView.url?.host == server.base.host else { return } // the notice is no sign the server answered
        reloadDelay = 1
        failures = 0
    }

    // webViewWebContentProcessDidTerminate brings the page back: the view would stay blank, and this window has no reload.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        reloadLater()
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    // decideDestinationUsing puts a file the page saves into Downloads under a name not taken yet.
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let downloads = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first!
        completionHandler(freeName(in: downloads, for: suggestedFilename))
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        NSLog("remuda: download failed: %@", error.localizedDescription)
    }

    private func freeName(in folder: URL, for name: String) -> URL {
        let stem = (name as NSString).deletingPathExtension
        let ext = (name as NSString).pathExtension
        var candidate = folder.appendingPathComponent(name)
        var n = 2
        while FileManager.default.fileExists(atPath: candidate.path) {
            let numbered = ext.isEmpty ? "\(stem) \(n)" : "\(stem) \(n).\(ext)"
            candidate = folder.appendingPathComponent(numbered)
            n += 1
        }
        return candidate
    }
}

extension WebWindow: WKUIDelegate {
    // createWebViewWith handles window.open: the page itself stays here, anything else — the editor's own tab too — goes to
    // the browser, since this window has no way back from a page that is not remuda's.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = action.request.url else { return nil }
        if isPage(url) {
            webView.load(action.request)
        } else {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    // runOpenPanelWith answers a file input, the composer's attach button: without it WebKit acts as if the person cancelled.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        panel.beginSheetModal(for: window) { response in completionHandler(response == .OK ? panel.urls : nil) }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.runModal()
        completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }
}

// activateApp brings the app in front, the way the running macOS allows.
func activateApp() {
    if #available(macOS 14, *) {
        NSApp.activate()
    } else {
        NSApp.activate(ignoringOtherApps: true)
    }
}
