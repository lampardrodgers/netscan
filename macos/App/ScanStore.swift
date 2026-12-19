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
  private(set) var isDemo: Bool
  /// 已授权但系统仍不给名字：重开一次 App 通常就好
  private(set) var needsRelaunch = false

  struct Sample: Identifiable { let id: Int; let time: Date; let rssi: Int }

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
    let source = source, gen = generation
    let reading = await Task.detached(priority: .userInitiated) { source.interface() }.value
    guard gen == generation else { return }
    if let reading {
      state.apply(interface: reading)
      if state.me != nil {
        sampleID += 1
        signal.append(Sample(id: sampleID, time: Date(), rssi: state.conn.rssi))
        if signal.count > 60 { signal.removeFirst() }
      } else {
        signal = []
      }
      if !reading.power { error = "WiFi 已关闭" } else if error == "WiFi 已关闭" || error == "找不到 WiFi 网卡" { error = nil }
    } else {
      error = "找不到 WiFi 网卡"
    }
    // 窗口完全被挡住或最小化时不扫描，省电；露出来后会立刻补一次
    let visible = state.lastScan == nil || NSApp.occlusionState.contains(.visible)
    if reading?.power == true, !isScanning, visible, Date().timeIntervalSince(lastStart) >= (isDemo ? 3 : Self.interval) { startScan() }
    onUpdate?()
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
