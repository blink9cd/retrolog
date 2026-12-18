// The bridge between the page and the host: every message the page posts arrives here, and
// every reply and event leaves through `receive`.
//
// Excluded from coverage as a real-host seam: it writes request files, starts processes,
// opens panels, and copies files. Every decision about what is allowed, what runs, and what
// the page is told is PageAppCore's, tested there; this file wires those decisions to the
// host, and PageAppLiveTests proves it at the process and file boundaries with no web view.
import Foundation
import MenubarKitCore
import PageAppCore

/// Which window a message came from or a reply or event goes to.
public enum WindowRole: Equatable, Sendable {
  /// The app's primary document window.
  case main
  /// The separate Settings window.
  case settings

  /// The peer window for cross-window synchronization.
  public var peer: WindowRole {
    switch self {
    case .main: .settings
    case .settings: .main
    }
  }
}

/// Answers the page's messages: backend actions from the baked allowlist through the runner,
/// native actions through the panels and the file system, refusals with a typed error.
@MainActor
public final class BridgeHandler {
  private let settings: AppSettings
  private let runner: any BackendRunner
  private let requests: RequestFiles
  private let panels: any NativePanels
  private let recents: RecentFolders
  private let isFilePackage: @MainActor (String) -> Bool
  private let showSettings: (@MainActor () -> Void)?
  private let receive: @MainActor (WindowRole, String) -> Void
  private var gate = BusyGate()
  /// The running backend action's handle and spec, or nil when idle.
  private var running: (handle: any RunHandle, spec: ActionSpec)?
  /// Called once the stopped run has reported, for ``stopRunning(then:)``.
  private var afterStop: [@MainActor () -> Void] = []

  /// Called after the recent folders change, so the Open Recent menu can be rebuilt.
  public var recentsChanged: (@MainActor () -> Void)?

  /// A bridge running `settings`' actions through `runner`, writing request files into
  /// `requests`, asking `panels`, keeping `recents`, optionally showing the Settings window via
  /// `showSettings`, and handing every reply and event text with its target window role to
  /// `receive`.
  public init(
    settings: AppSettings, runner: any BackendRunner, requests: RequestFiles,
    panels: any NativePanels, recents: RecentFolders,
    isFilePackage: (@MainActor (String) -> Bool)? = nil,
    showSettings: (@MainActor () -> Void)? = nil,
    receive: @escaping @MainActor (WindowRole, String) -> Void
  ) {
    self.settings = settings
    self.runner = runner
    self.requests = requests
    self.panels = panels
    self.recents = recents
    self.isFilePackage = isFilePackage ?? OpenFile.defaultIsFilePackage
    self.showSettings = showSettings
    self.receive = receive
    // A run cut short by a crash or a force quit leaves its request file behind; no run is
    // in flight while the bridge starts, so every request file there is stale. A folder
    // that is not the user's own is left alone here, and every later write refuses it with
    // that reason, which the page shows as the action's backend error.
    try? requests.removeStale()
  }

  /// Convenience initializer for single-window callers that receive every reply and event
  /// through one closure.
  public convenience init(
    settings: AppSettings, runner: any BackendRunner, requests: RequestFiles,
    panels: any NativePanels, recents: RecentFolders,
    isFilePackage: (@MainActor (String) -> Bool)? = nil,
    showSettings: (@MainActor () -> Void)? = nil,
    receive: @escaping @MainActor (String) -> Void
  ) {
    self.init(
      settings: settings, runner: runner, requests: requests, panels: panels, recents: recents,
      isFilePackage: isFilePackage, showSettings: showSettings,
      receive: { _, text in receive(text) })
  }

  /// Whether a backend action is running.
  public var isRunning: Bool { running != nil }

  /// Answer one posted message, `body` as WebKit hands it over, from `source`.
  public func handle(_ body: Any, from source: WindowRole = .main) {
    switch decodeMessage(body, settings: settings) {
    case .failure(let error):
      receive(source, shapeError(id: messageID(body), error: error))
    case .success(.backend(let id, let action, let request)):
      runBackend(id: id, action: action, request: request, source: source)
    case .success(.native(let id, let action, let request)):
      switch NativeRequest.decode(action, request: request) {
      case .failure(let error): receive(source, shapeError(id: id, error: error))
      case .success(let native): runNative(id: id, native, source: source)
      }
    }
  }

  /// Tell `target` that the menu item `item` (a fixed item's id or a declared one's) was
  /// chosen.
  public func postMenu(_ item: String, to target: WindowRole = .main) {
    receive(target, shapeEvent(.menu(item: item)))
  }

  /// File > Open Recent chose `path`: tell the page to open it, or, when the folder is gone,
  /// drop it from the list and tell the page that instead.
  public func chooseRecent(_ path: String) {
    guard Self.isFolder(path) else {
      dropMissing(path)
      return
    }
    recents.note(path)
    recentsChanged?()
    receive(.main, shapeEvent(.recentChosen(path: path)))
  }

  /// Stop the running backend action, whether or not the page may: the app is quitting.
  ///
  /// The kill happens on the runner's thread, so `then` is called only once the run has
  /// reported (at once when nothing runs): a quitting app waits for it rather than exiting
  /// and leaving the process group behind.
  public func stopRunning(then: (@MainActor () -> Void)? = nil) {
    guard let running else {
      then?()
      return
    }
    if let then { afterStop.append(then) }
    running.handle.cancel()
  }

  // MARK: - Backend actions

  /// Run the allowlisted `action` with `request`, unless another runs or the interpreter is
  /// gone; the reply arrives at `source` when the run ends.
  private func runBackend(id: String, action: String, request: Data, source: WindowRole) {
    // decodeMessage admitted the action, so its spec is present.
    guard let spec = settings.actions[action] else { return }
    if let busy = gate.begin(action) {
      receive(source, shapeError(id: id, error: busy))
      return
    }
    guard FileManager.default.isExecutableFile(atPath: settings.python) else {
      finishEarly(id: id, detail: Self.missingInterpreter(settings.python), source: source)
      return
    }
    let file: URL
    do {
      file = try requests.write(request)
    } catch {
      finishEarly(id: id, detail: error.description, source: source)
      return
    }
    start(id: id, spec: spec, file: file, source: source)
  }

  /// Spawn the run for `spec` over the request `file`, and answer `id` at `source` when it ends.
  private func start(id: String, spec: ActionSpec, file: URL, source: WindowRole) {
    let argv = buildArgv(spec, python: settings.python, requestPath: file.path)
    let command = Command(
      executable: argv[0], arguments: Array(argv.dropFirst()), timeoutSeconds: spec.timeoutSeconds)
    let requests = requests
    let handle = runner.start(command) { [weak self] outcome in
      requests.remove(file)
      // The runner reports on a later main-actor turn, so `running` is set by now, and the
      // handle's flag already holds when a cancel ended the run.
      let canceled = self?.running?.handle.isCanceled ?? false
      let facts = outcomeFacts(outcome, canceled: canceled, timeoutSeconds: spec.timeoutSeconds)
      self?.finish(id: id, facts: facts, source: source)
    }
    running = (handle, spec)
  }

  /// Release the gate and send the run's reply to `source`.
  private func finish(id: String, facts: OutcomeFacts, source: WindowRole) {
    running = nil
    gate.end()
    receive(source, shapeReply(id: id, outcome: facts))
    let waiting = afterStop
    afterStop = []
    for done in waiting { done() }
  }

  /// Release the gate taken for a run that could not start, and send a `backend` error.
  private func finishEarly(id: String, detail: String, source: WindowRole) {
    gate.end()
    receive(source, shapeError(id: id, error: .backend(detail)))
  }

  /// The `backend` detail when the baked interpreter is gone.
  static func missingInterpreter(_ path: String) -> String {
    "the interpreter \(path) is missing or cannot run; reinstall the app"
  }

  // MARK: - Native actions

  /// Answer one native action from `source`.
  private func runNative(id: String, _ request: NativeRequest, source: WindowRole) {
    switch request {
    case .chooseFolder:
      panels.chooseFolder(from: source) { [weak self] in self?.replyPath(id: id, $0, to: source) }
    case .chooseFile(let extensions):
      panels.chooseFile(extensions: extensions, from: source) { [weak self] in
        self?.replyPath(id: id, $0, to: source)
      }
    case .saveFile(let sourcePath, let suggestedName):
      saveFile(id: id, source: sourcePath, suggestedName: suggestedName, from: source)
    case .reveal(let path):
      reveal(id: id, path: path, to: source)
    case .openRecent(let path):
      openRecent(id: id, path: path, to: source)
    case .cancel:
      cancel(id: id, to: source)
    case .confirm(let words):
      // Like every native action, outside the busy gate: it may be asked while a run goes on.
      panels.confirm(words, from: source) { [weak self] in
        self?.receive(source, shapeNativeReply(id: id, reply: .confirmed($0)))
      }
    case .openFile(let path):
      openFile(id: id, path: path, to: source)
    case .openSettings(let target):
      showSettings?()
      receive(.settings, shapeEvent(.menu(item: MenuItem.settings.rawValue, target: target)))
      replyDone(id: id, to: source)
    case .syncWindow(let state):
      receive(source.peer, shapeEvent(.windowSync(stateJSON: state)))
      replyDone(id: id, to: source)
    }
  }

  private func replyPath(id: String, _ path: String?, to target: WindowRole) {
    receive(target, shapeNativeReply(id: id, reply: .path(path)))
  }

  private func replyDone(id: String, to target: WindowRole) {
    receive(target, shapeNativeReply(id: id, reply: .done))
  }

  private func replyNative(id: String, _ detail: String, to target: WindowRole) {
    receive(target, shapeError(id: id, error: .native(detail)))
  }

  /// Ask where to save a copy of `source`, a regular file, then copy it there: the copy is
  /// made beside the destination and renamed into place, so what was there is replaced only
  /// once the whole copy exists (``SaveCopy``).
  private func saveFile(
    id: String, source: String, suggestedName: String, from role: WindowRole
  ) {
    if let problem = SaveCopy.sourceProblem(source) {
      return replyNative(id: id, problem, to: role)
    }
    panels.chooseDestination(suggestedName: suggestedName, from: role) { [weak self] destination in
      guard let self else { return }
      guard let destination else { return replyPath(id: id, nil, to: role) }
      do throws(SaveCopy.Failure) {
        try SaveCopy.copy(source, to: destination)
        replyPath(id: id, destination, to: role)
      } catch {
        replyNative(id: id, error.description, to: role)
      }
    }
  }

  private func reveal(id: String, path: String, to target: WindowRole) {
    guard FileManager.default.fileExists(atPath: path) else {
      replyNative(id: id, "\(path) is gone", to: target)
      return
    }
    panels.reveal(path)
    replyDone(id: id, to: target)
  }

  /// Open a regular, non-executable file of an allowed extension with its default application.
  private func openFile(id: String, path: String, to target: WindowRole) {
    let resolved = OpenFile.resolveForOpen(
      path, allowedExtensions: settings.openFileExtensions, isFilePackage: isFilePackage)
    switch resolved {
    case .failure(let problem):
      replyNative(id: id, problem.description, to: target)
    case .success(let url):
      guard panels.openFile(at: url) else {
        replyNative(id: id, "could not open \(path)", to: target)
        return
      }
      replyDone(id: id, to: target)
    }
  }

  /// The page opened the project at `path`: keep it first in Open Recent, or, when the
  /// folder is gone, drop it and tell the page.
  private func openRecent(id: String, path: String, to target: WindowRole) {
    if Self.isFolder(path) {
      recents.note(path)
      recentsChanged?()
    } else {
      dropMissing(path)
    }
    replyDone(id: id, to: target)
  }

  /// Stop the running action when the page may; nothing running is no failure.
  private func cancel(id: String, to target: WindowRole) {
    guard let running else { return replyDone(id: id, to: target) }
    guard running.spec.cancelable else {
      replyNative(id: id, "\(gate.running ?? "the action") cannot be stopped", to: target)
      return
    }
    running.handle.cancel()
    replyDone(id: id, to: target)
  }

  private func dropMissing(_ path: String) {
    recents.drop(path)
    recentsChanged?()
    receive(.main, shapeEvent(.recentMissing(path: path)))
  }

  /// Whether `path` is a folder that exists.
  private static func isFolder(_ path: String) -> Bool {
    var isDirectory: ObjCBool = false
    return FileManager.default.fileExists(atPath: path, isDirectory: &isDirectory)
      && isDirectory.boolValue
  }
}
