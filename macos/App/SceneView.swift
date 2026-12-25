import SwiftUI
import WebKit

/// 工具栏和菜单里的选项；3D 视图跟着它走
@MainActor @Observable
final class ViewOptions {
  enum Mode: String, CaseIterable, Identifiable {
    case strength, crowd, radar, spectrum, list
    var id: String { rawValue }
    var title: String {
      switch self {
      case .strength: "强度"
      case .crowd: "拥堵"
      case .radar: "星图"
      case .spectrum: "频谱"
      case .list: "列表"
      }
    }
    var hint: String {
      switch self {
      case .strength: "柱子越高，信号越强"
      case .crowd: "每根柱子是一个信道 · 占用它的网络一块块叠上去，越高越挤"
      case .radar: "离中心越近、越高，信号越强 · 角度是信道 · 红线是在抢你的信道"
      case .spectrum: "高度是强度 · 宽度是占用带宽 · 最前面是现在，往后是最近 120 秒"
      case .list: ""
      }
    }
    var hasRows: Bool { self == .crowd || self == .spectrum }
  }
  enum Labels: String, CaseIterable, Identifiable {
    case auto, mine, none
    var id: String { rawValue }
    var title: String {
      switch self {
      case .auto: "自动"
      case .mine: "只显示我的"
      case .none: "全部隐藏"
      }
    }
  }

  /// 频谱的画法，对应 main.js 里的 LOOKS
  enum Look: String, CaseIterable, Identifiable {
    case soft, glow, line
    var id: String { rawValue }
    var title: String {
      switch self {
      case .soft: "柔光"
      case .glow: "炫光"
      case .line: "线条"
      }
    }
  }

  var mode = Mode.strength {
    didSet {
      if mode != .radar { showsAir = false }
      if mode != .list { search = "" }
    }
  }
  /// 列表页的搜索词
  var search = ""
  var showsHelp = false
  /// 帮助菜单里的干扰演示：在星图里模拟同信道的网络怎么轮流占用
  private(set) var showsAir = false
  var band: Band?
  var onlyInterfering = false
  var twoRows = false
  var labels = Labels(rawValue: UserDefaults.standard.string(forKey: "labels") ?? "") ?? .auto {
    didSet { UserDefaults.standard.set(labels.rawValue, forKey: "labels") }
  }
  var look = Look(rawValue: UserDefaults.standard.string(forKey: "look") ?? "") ?? .soft {
    didSet { UserDefaults.standard.set(look.rawValue, forKey: "look") }
  }
  var selection: Network.ID?
  var showsSidebar = UserDefaults.standard.object(forKey: "showsSidebar") as? Bool ?? true {
    didSet { UserDefaults.standard.set(showsSidebar, forKey: "showsSidebar") }
  }

  func setAir(_ on: Bool, me: Network?) {
    if on {
      mode = .radar
      if let me, band != nil, band != me.band { band = nil } // 我的频段得看得见
    }
    showsAir = on
  }

  func shows(_ n: Network) -> Bool {
    !n.shadow && (band == nil || n.band == band) && (!onlyInterfering || n.role == .mine || n.role == .interfering)
  }
}

/// 管理承载 3D 画面的网页视图：往里推数据和选项，从里面收点选事件。
/// 画面代码就是网页版的 src/，打包时复制进来。
@MainActor
final class SceneController: NSObject {
  let webView: WKWebView
  private let store: ScanStore
  private let options: ViewOptions
  private var isListening = false // 页面已经能收数据
  private var isLoaded = false // 三维场景已经建好

  init(store: ScanStore, options: ViewOptions) {
    self.store = store
    self.options = options
    let config = WKWebViewConfiguration()
    config.setURLSchemeHandler(BundleSchemeHandler(), forURLScheme: BundleSchemeHandler.scheme)
    webView = SceneWebView(frame: .zero, configuration: config)
    super.init()
    config.userContentController.add(WeakHandler(self), name: "netscan")
    webView.navigationDelegate = self
    webView.setValue(false, forKey: "drawsBackground") // 网页底色透明，露出窗口的毛玻璃（没有公开接口，只能这样设）
    #if DEBUG
    webView.isInspectable = true
    if ScanStore.runsInBackground { webView.setValue(false, forKey: "windowOcclusionDetectionEnabled") }
    #endif
    webView.load(URLRequest(url: URL(string: "\(BundleSchemeHandler.scheme)://app/index.html")!))
    store.onUpdate = { [weak self] in self?.pushData() }
    observeOptions()
  }

  func resetCamera() { run("window.netscanView.resetCamera()") }

  // MARK: 推送

  private struct Payload: Encodable {
    struct Net: Encodable {
      let id, ssid, band, role, how: String
      let named, shadow: Bool
      let ch, w, f, rssi: Int
      let overlap, weight, score: Double
    }
    struct Block: Encodable { let label: String; let f, w: Int; let best, current: Bool }
    let country: String?
    let me: String?
    let networks: [Net]
    let blocks: [Block]
  }

  private func pushData() {
    let s = store.state
    guard isListening, s.lastScan != nil else { return } // 等第一次扫描结果，画面要靠它决定画哪些频段
    let payload = Payload(
      country: s.country, me: s.meID,
      networks: s.networks.map { .init(id: $0.id, ssid: $0.ssid, band: $0.band.rawValue, role: $0.role.rawValue, how: $0.how?.rawValue ?? "", named: $0.named, shadow: $0.shadow, ch: $0.ch, w: $0.width, f: $0.freq, rssi: $0.rssi, overlap: $0.overlap, weight: $0.weight, score: $0.score) },
      blocks: s.blocks.map { .init(label: $0.label, f: $0.freq, w: $0.width, best: $0.isBest, current: $0.isCurrent) })
    run("window.netscanView.push", payload)
  }

  private struct Inset: Encodable { let l, t, b: Double }
  private struct Options: Encodable { let inset: Inset; let mode, band, labels, look: String; let onlyInt, paused, air: Bool; let airBottom: Double; let rows: Int; let sel: String? }

  private func pushOptions() {
    guard isLoaded else { return }
    let o = options, list = o.mode == .list
    let bottom = o.selection != nil ? 172.0 : o.mode == .radar ? 96 : 58
    let inset = Inset(l: o.showsSidebar ? ContentView.sidebarWidth + ContentView.gap : 0, t: 52, b: o.showsAir ? bottom + 84 : bottom) // 被玻璃面板挡住的边
    let value = Options(inset: inset, mode: list ? "" : o.mode.rawValue, band: o.band?.rawValue ?? "all", labels: o.labels.rawValue, look: o.look.rawValue, onlyInt: o.onlyInterfering, paused: list, air: o.showsAir, airBottom: o.selection != nil ? 184 : 62, rows: o.twoRows ? 2 : 1, sel: o.selection)
    run("window.netscanView.set", value)
  }

  private func observeOptions() {
    withObservationTracking {
      _ = (options.mode, options.band, options.labels, options.look, options.onlyInterfering, options.twoRows, options.selection, options.showsSidebar, options.showsAir)
    } onChange: { [weak self] in
      Task { @MainActor in
        self?.pushOptions()
        self?.observeOptions()
      }
    }
  }

  private func run(_ function: String, _ argument: some Encodable) {
    // 网络名是别人起的，一律走 JSON 编码，不拼进脚本
    guard let data = try? JSONEncoder().encode(argument), let json = String(data: data, encoding: .utf8) else { return }
    run("\(function)(\(json))")
  }
  private func run(_ script: String) {
    webView.evaluateJavaScript(script + "; undefined") { _, error in
      if let error { NSLog("3D 视图脚本出错：%@", "\(error)") }
    }
  }

  fileprivate func receive(_ body: Any) {
    guard let m = body as? [String: Any], let type = m["type"] as? String else { return }
    switch type {
    case "ready":
      isListening = true
      isLoaded = false
      pushData()
    case "loaded":
      isLoaded = true
      pushOptions()
      #if DEBUG
      NSLog("3D 场景已载入")
      if UserDefaults.standard.bool(forKey: "pick") { options.selection = store.state.interfering.first?.id } // 启动参数 -pick YES：直接点开影响最大的网络
      #endif
    case "airOff": options.setAir(false, me: nil) // 点了时间条上的 ×
    case "select":
      let id = m["id"] as? String
      if options.selection != id { options.selection = id }
    case "error":
      NSLog("3D 视图出错：%@", m["message"] as? String ?? "")
    #if DEBUG
    case "settled": NSLog("3D 视图已就绪") // 镜头停稳，截图检查时用
    #endif
    default: break
    }
  }
}

extension SceneController: WKNavigationDelegate {
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    action.request.url?.scheme == BundleSchemeHandler.scheme ? .allow : .cancel
  }
  /// 网页进程被系统回收后重新载入，否则画面会一直空白
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    isListening = false
    isLoaded = false
    webView.reload()
  }
}

/// userContentController 会强引用处理者，隔一层避免循环引用
private final class WeakHandler: NSObject, WKScriptMessageHandler {
  weak var target: SceneController?
  init(_ target: SceneController) { self.target = target }
  func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) { target?.receive(message.body) }
}

private final class SceneWebView: WKWebView {
  override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) { menu.removeAllItems() } // 右键用来平移
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// 从 App 包内的 web 目录提供页面文件（ES 模块不能用 file:// 载入）
private final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
  static let scheme = "netscan-app"
  private let root = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true).standardizedFileURL

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    let url = task.request.url!
    let file = root.appendingPathComponent(url.path).standardizedFileURL
    guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
      task.didFailWithError(URLError(.fileDoesNotExist))
      return
    }
    let type = ["html": "text/html", "js": "text/javascript", "css": "text/css"][file.pathExtension] ?? "application/octet-stream"
    task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": type + "; charset=utf-8", "Content-Length": "\(data.count)"])!)
    task.didReceive(data)
    task.didFinish()
  }
  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

struct SceneView: NSViewRepresentable {
  let controller: SceneController
  func makeNSView(context: Context) -> WKWebView { controller.webView }
  func updateNSView(_ view: WKWebView, context: Context) {}
}
