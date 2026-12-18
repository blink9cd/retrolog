// The app's one window: a web view showing the client's page from the bundle's web folder.
//
// Excluded from coverage as a real-host seam: it builds an NSWindow and a WKWebView and wires
// WebKit's callbacks. PageAppLiveTests proves the message round trip through a real web view.
import AppKit
import PageAppCore
import WebKit

/// The presentation style of a page window.
public enum WindowStyle: Sendable {
  /// The app's primary document window.
  case main
  /// The separate Settings window.
  case settings
}

/// One window holding a `WKWebView` over the page in `webRoot`.
///
/// The web view keeps no data between launches (a non-persistent store) and serves the page
/// as `page-app://app/` through ``PageSchemeHandler``, which reads files from `webRoot` only.
/// No frame may navigate anywhere but that scheme and host, `file:` included, and the main
/// frame nowhere but the page's entry point. That is navigation only: the page's network
/// reach is set by its Content-Security-Policy, the one every response carries as a header
/// and any narrower meta policy of its own, which admits nothing but the page's origin and
/// `data:` images. (A `file://` page cannot run its module scripts in WebKit: its origin is
/// opaque, and modules are fetched in CORS mode.) Messages posted to
/// `window.webkit.messageHandlers.pageApp` from the page's own main frame and origin reach
/// `onMessage`; ``deliver(_:)`` calls the page's `pageApp.receive` with JSON text.
@MainActor
public final class PageWindow: NSObject, WKNavigationDelegate {
  /// The message handler's name, as the page addresses it.
  public static let handlerName = "pageApp"
  /// The main window's size when it first opens, and the smallest it may become.
  static let initialSize = NSSize(width: 1180, height: 820)
  static let minimumSize = NSSize(width: 820, height: 600)
  /// The Settings window's size when it first opens, and the smallest it may become.
  static let settingsInitialSize = NSSize(width: 620, height: 620)
  static let settingsMinimumSize = NSSize(width: 480, height: 440)
  /// Maximum number of pre-load deliveries kept in memory before the oldest is dropped.
  static let maxPendingDeliveries = 64

  /// The window.
  public let window: NSWindow
  /// The web view filling it.
  let webView: WKWebView
  /// The window's presentation style.
  private let style: WindowStyle
  /// Whether the current page load has finished (`webView(_:didFinish:)`).
  private var pageLoaded = false
  /// JSON payloads queued by ``deliver(_:)`` before the page finished loading.
  private var pendingDeliveries: [String] = []
  /// Called with each URL the page tried to leave its folder for, after it was refused.
  public var navigationRefused: (@MainActor (URL) -> Void)?

  /// A window titled `title` over the page in `webRoot`, styled according to `style`, posting
  /// each message's body to `onMessage`.
  public init(
    title: String, webRoot: URL, style: WindowStyle = .main,
    onMessage: @escaping @MainActor (Any) -> Void
  ) {
    self.style = style
    let size = style == .settings ? Self.settingsInitialSize : Self.initialSize
    let minSize = style == .settings ? Self.settingsMinimumSize : Self.minimumSize
    let mask: NSWindow.StyleMask =
      style == .settings
      ? [.titled, .closable, .resizable]
      : [.titled, .closable, .miniaturizable, .resizable]
    let autosave = style == .settings ? "PageAppSettingsWindow" : "PageAppWindow"

    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.setURLSchemeHandler(
      PageSchemeHandler(webRoot: webRoot), forURLScheme: PageScheme.scheme)
    // The content controller keeps its handler strongly; the relay holds only the closure,
    // so the window and the controller do not keep each other alive.
    configuration.userContentController.add(
      MessageRelay(onMessage), name: Self.handlerName)
    webView = WKWebView(
      frame: NSRect(origin: .zero, size: size), configuration: configuration)
    window = NSWindow(
      contentRect: NSRect(origin: .zero, size: size),
      styleMask: mask, backing: .buffered,
      defer: false)
    super.init()
    webView.navigationDelegate = self
    window.title = title
    window.contentMinSize = minSize
    // Closing hides the window: the page and its state stay, and the Dock icon reopens it.
    window.isReleasedWhenClosed = false
    window.contentView = webView
    window.center()
    window.setFrameAutosaveName(autosave)
  }

  /// Load the page's entry URL through its own scheme (or an explicit `url` when given).
  public func load(url: URL? = nil) {
    pageLoaded = false
    let target = url ?? (style == .settings ? PageScheme.settingsURL : PageScheme.indexURL)
    webView.load(URLRequest(url: target))
  }

  /// Hand `json`, one JSON text from PageAppCore, to the page's `pageApp.receive`.
  ///
  /// The text arrives as one string, for the page to parse with `JSON.parse`
  /// (``receiveScript(_:)``). It is never spliced in as an object literal: JSON text read as
  /// JavaScript is not the same value, since a literal's `__proto__` key sets the object's
  /// prototype where `JSON.parse` makes it an own property. Messages sent before the page
  /// finishes loading are buffered in order (up to ``maxPendingDeliveries``) and flushed in
  /// `webView(_:didFinish:)`.
  public func deliver(_ json: String) {
    guard pageLoaded else {
      if pendingDeliveries.count >= Self.maxPendingDeliveries {
        pendingDeliveries.removeFirst()
      }
      pendingDeliveries.append(json)
      return
    }
    webView.evaluateJavaScript(receiveScript(json), completionHandler: nil)
  }

  public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    pageLoaded = true
    let queued = pendingDeliveries
    pendingDeliveries.removeAll()
    for json in queued {
      webView.evaluateJavaScript(receiveScript(json), completionHandler: nil)
    }
  }

  public func webView(
    _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
  ) {
    let request = navigationAction.request
    let url = request.url
    // No target frame means a new window, which would be a main frame of its own.
    let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
    if pageNavigationAllowed(request, isMainFrame: mainFrame) {
      decisionHandler(.allow)
    } else {
      decisionHandler(.cancel)
      if let url { navigationRefused?(url) }
    }
  }
}

/// Forwards each `pageApp` message's body from the page's own main frame to a closure.
@MainActor
private final class MessageRelay: NSObject, WKScriptMessageHandler {
  private let onMessage: @MainActor (Any) -> Void

  init(_ onMessage: @escaping @MainActor (Any) -> Void) {
    self.onMessage = onMessage
  }

  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    // Only the page itself speaks for the app: not a frame inside it, and not a main frame
    // of any other origin.
    let frame = message.frameInfo
    guard frame.isMainFrame,
      PageScheme.isPageOrigin(
        protocol: frame.securityOrigin.protocol, host: frame.securityOrigin.host)
    else { return }
    onMessage(message.body)
  }
}
