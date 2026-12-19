import AppKit
import CoreLocation
import Observation

/// 定时扫描、处理定位授权，把结果交给界面。
@MainActor @Observable
final class ScanStore {
  enum Permission { case undetermined, denied, granted }

  private(set) var state = WiFiState()
  private(set) var permission = Permission.undetermined
  private(set) var error: String?
  private(set) var isScanning = false
  /// 最近 60 秒当前连接的信号
  private(set) var signal: [Sample] = []
  /// 最近 60 次到路由器的延迟
  private(set) var link: [LinkPoint] = []
  private(set) var health = Analysis.LinkHealth()
  /// 系统不让测延迟（没有“本地网络”权限）
  private(set) var linkBlocked = false
  private(set) var isDemo: Bool
  /// 已授权但系统仍不给名字：重开一次 App 通常就好
  private(set) var needsRelaunch = false

  struct Sample: Identifiable { let id: Int; let time: Date; let rssi: Int }
  struct LinkPoint: Identifiable { let id: Int; let time: Date; let sample: LinkSample }

  /// 每次有新数据时调用（给 3D 视图推送）
  @ObservationIgnored var onUpdate: (() -> Void)?

  @ObservationIgnored private var source: any ScanSource
  @ObservationIgnored private let location = LocationPermission()
  @ObservationIgnored private var loop: Task<Void, Never>?
  @ObservationIgnored private var lastStart = Date.distantPast
  @ObservationIgnored private var failures = 0
  @ObservationIgnored private var namelessScans = 0
  @ObservationIgnored private var sampleID = 0
  @ObservationIgnored private var generation = 0
  @ObservationIgnored private var isPinging = false
  @ObservationIgnored private var unreachable = 0 // 连续几次发不出去
  @ObservationIgnored private var scanEnd = Date.distantPast
  @ObservationIgnored private var linkNetwork: String?

  /// 仅调试版：启动参数 -background YES，窗口被挡住时也照常扫描和渲染，方便在后台截图检查
  static var runsInBackground: Bool {
    #if DEBUG
    UserDefaults.standard.bool(forKey: "background")
    #else
    false
    #endif
  }

  static var interval: TimeInterval { max(5, UserDefaults.standard.double(forKey: "scanInterval")) }

  init(demo: Bool) {
    isDemo = demo
    source = demo ? DemoSource() : WiFiScanner()
  }

  func start() {
    guard loop == nil else { return }
    if !isDemo { requestPermission() }
    loop = Task { [weak self] in
      while !Task.isCancelled {
        await self?.tick()
        try? await Task.sleep(for: .seconds(1))
      }
    }
  }

  func setDemo(_ on: Bool) {
    guard on != isDemo else { return }
    isDemo = on
    source = on ? DemoSource() : WiFiScanner()
    generation += 1
    state = WiFiState()
    signal = []
    resetLink()
    isPinging = false
    error = nil
    lastStart = .distantPast
    isScanning = false
    if !on { requestPermission() }
  }

  func scanNow() {
    if !isScanning { lastStart = .distantPast }
  }

  private func requestPermission() {
    location.request { [weak self] p in
      guard let self, p != permission else { return }
      permission = p
      if p == .granted { scanNow() } // 马上重扫一次，把名字补上
    }
  }

  private func tick() async {
    // 窗口完全被挡住或最小化时什么都不做，省电；露出来后一秒内会接着读，并立刻补一次扫描
    guard state.lastScan == nil || NSApp.occlusionState.contains(.visible) || Self.runsInBackground else { return }
    expire()
    let source = source, gen = generation
    let reading = await Task.detached(priority: .userInitiated) { source.interface() }.value
    guard gen == generation else { return }
    if let reading {
      state.apply(interface: reading)
      if state.me != nil {
        sampleID += 1
        signal.append(Sample(id: sampleID, time: Date(), rssi: state.conn.rssi))
      } else {
        signal = []
      }
      if !reading.power { error = "WiFi 已关闭" } else if error == "WiFi 已关闭" || error == "找不到 WiFi 网卡" { error = nil }
    } else {
      error = "找不到 WiFi 网卡"
    }
    if reading?.power == true, !isScanning, Date().timeIntervalSince(lastStart) >= (isDemo ? 3 : Self.interval) { startScan() }
    if linkNetwork != state.meID { resetLink() } // 换了网络，旧的延迟不能混着算
    if state.me != nil, !isPinging { measureLink() }
    onUpdate?()
  }

  /// 按时间清掉旧读数。窗口藏起来或电脑休眠过，以前的读数就不代表现在了
  private func expire(_ now: Date = Date()) {
    signal.removeAll { now.timeIntervalSince($0.time) > 61 }
    let n = link.count
    link.removeAll { now.timeIntervalSince($0.time) > 90 } // 除掉扫描时的，够凑 60 次有效读数
    if link.count != n { health = Analysis.linkHealth(link.map(\.sample), state.networks, rssi: state.conn.rssi) }
  }

  private func resetLink() {
    link = []
    health = Analysis.LinkHealth()
    linkBlocked = false
    unreachable = 0
    linkNetwork = state.meID
  }

  /// 每秒测一次到路由器的延迟。正在扫描或刚扫完时的读数单独标出来，不算数
  private func measureLink() {
    isPinging = true
    let source = source, gen = generation, network = linkNetwork, at = Date(), duringScan = isScanning || at.timeIntervalSince(scanEnd) < 0.3
    Task {
      let reply = await Task.detached(priority: .userInitiated) { source.ping() }.value
      guard gen == generation else { return }
      isPinging = false
      guard network == linkNetwork else { return }
      let ms: Double?
      switch reply {
      case .reply(let v): ms = v
      case .lost: ms = nil
      case .blocked: linkBlocked = true; return
      case .unreachable:
        unreachable += 1
        if unreachable >= 5 { linkBlocked = true } // 断网的一瞬间也会这样，连续几次才当作没有权限
        guard !linkBlocked, link.contains(where: { $0.sample.ms != nil }) else { return }
        ms = nil // 刚才还通着，算这一次没回来
      case .noRouter: return
      }
      if reply != .unreachable { unreachable = 0; linkBlocked = false }
      sampleID += 1
      link.append(LinkPoint(id: sampleID, time: at, sample: LinkSample(ms: ms, scan: duringScan || isScanning || scanEnd > at)))
      health = Analysis.linkHealth(link.map(\.sample), state.networks, rssi: state.conn.rssi)
    }
  }

  /// 扫描会阻塞好几秒，放到后台；isScanning 保证同时只有一次
  private func startScan() {
    isScanning = true
    lastStart = Date()
    let source = source, gen = generation
    Task {
      let result = await Task.detached(priority: .utility) { Result { try source.scan() } }.value
      guard gen == generation else { return }
      isScanning = false
      scanEnd = Date()
      switch result {
      case .success(let nets):
        failures = 0
        error = nil
        state.apply(scan: nets)
        namelessScans = permission == .granted && state.namesHidden ? namelessScans + 1 : 0
        needsRelaunch = namelessScans >= 3
        onUpdate?()
      case .failure(let e):
        failures += 1 // 偶尔一次失败很正常，连续失败才提示
        if failures >= 3 { error = "扫描失败：\(e.localizedDescription)" }
      }
    }
  }
}

/// macOS 只有在拿到“定位服务”授权后才会给出网络名（SSID）和 BSSID
@MainActor
private final class LocationPermission: NSObject, CLLocationManagerDelegate {
  private let manager = CLLocationManager()
  private var handler: ((ScanStore.Permission) -> Void)?

  func request(_ handler: @escaping (ScanStore.Permission) -> Void) {
    self.handler = handler
    manager.delegate = self
    if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() }
    report()
  }

  nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    MainActor.assumeIsolated { report() }
  }

  private func report() {
    let p: ScanStore.Permission = switch manager.authorizationStatus {
    case .notDetermined: .undetermined
    case .denied, .restricted: .denied
    default: .granted
    }
    handler?(p)
  }
}
