// NetScan 的 macOS 扫描代理。
//
// macOS 只有在应用拿到“定位服务”授权后，才会把网络名（SSID）和 BSSID 交给 CoreWLAN，
// 所以它被打包成一个小 App（NetScanAgent.app）：
//   - 直接双击 / open 启动：弹出系统的定位授权请求，授权后退出。
//   - 带 --scan [间隔秒数] 启动：循环扫描。
//       加 --out <目录>：把结果写成 <目录>/iface.json、scan.json、error.json（本地服务用这种方式）；
//       不加则按行向标准输出写 JSON（调试用）。
//       加 --parent <进程号>：该进程退出后自己也退出。
// 没有授权时仍然能扫到信道、强度、带宽、加密方式，只是没有名字。
//
// 注意：必须由系统启动（open NetScanAgent.app --args …），定位授权才会算到这个 App 头上。
// 如果被别的程序当作子进程直接执行，系统按那个程序来判断权限，结果就是拿不到网络名。

import AppKit
import CoreLocation
import CoreWLAN

setvbuf(stdout, nil, _IOLBF, 0)

var outDir: URL? = nil

func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
  if let dir = outDir, let type = obj["type"] as? String {
    try? data.write(to: dir.appendingPathComponent(type + ".json"), options: .atomic)
  } else if let line = String(data: data, encoding: .utf8) {
    print(line)
  }
}

let pid = ProcessInfo.processInfo.processIdentifier
func emitError(_ message: String) { emit(["type": "error", "pid": pid, "message": message]) }

func authName(_ status: CLAuthorizationStatus) -> String {
  switch status {
  case .notDetermined: return "notDetermined"
  case .denied, .restricted: return "denied"
  default: return "authorized"
  }
}

func bandName(_ band: CWChannelBand?) -> String {
  switch band {
  case .band2GHz?: return "2.4"
  case .band5GHz?: return "5"
  case .band6GHz?: return "6"
  default: return ""
  }
}

func widthMHz(_ width: CWChannelWidth?) -> Int {
  switch width {
  case .width40MHz?: return 40
  case .width80MHz?: return 80
  case .width160MHz?: return 160
  default: return 20
  }
}

// 当前连接的加密方式是单个精确值，直接查表
let securityTable: [(CWSecurity, String)] = [
  (.wpa3Enterprise, "WPA3 企业级"), (.wpa3Personal, "WPA3"), (.wpa3Transition, "WPA2/WPA3"),
  (.wpa2Enterprise, "WPA2 企业级"), (.wpa2Personal, "WPA2"), (.personal, "WPA/WPA2"),
  (.wpaPersonalMixed, "WPA/WPA2"), (.wpaPersonal, "WPA"), (.enterprise, "企业级"),
  (.wpaEnterpriseMixed, "企业级"), (.wpaEnterprise, "企业级"), (.dynamicWEP, "WEP"), (.WEP, "WEP"),
  (.OWE, "OWE"), (.oweTransition, "OWE"), (.none, "开放"),
]

// supportsSecurity 是“兼容性匹配”，不是精确匹配（macOS 15 实测）：
//   纯 WPA2 网络对 .wpa3Transition 也返回 true；开放网络对 .oweTransition 也返回 true。
// 所以不能按表从高到低取第一个命中的，要看具体的几项组合，且不采信 *Transition。
func securityName(_ net: CWNetwork) -> String {
  let has = net.supportsSecurity
  // 企业级没有样本可测；两项都命中时按较低的报，宁可低报也不虚高
  if has(.wpa2Enterprise) { return "WPA2 企业级" }
  if has(.wpa3Enterprise) { return "WPA3 企业级" }
  if has(.wpa3Personal) { return has(.wpa2Personal) ? "WPA2/WPA3" : "WPA3" }
  if has(.wpa2Personal) { return has(.wpaPersonal) ? "WPA/WPA2" : "WPA2" }
  if has(.wpaPersonal) { return "WPA" }
  if has(.wpaEnterprise) || has(.enterprise) { return "企业级" }
  if has(.WEP) || has(.dynamicWEP) { return "WEP" }
  if has(.OWE) { return "OWE" }
  if has(.none) { return "开放" }
  return "未知"
}

func securityName(_ sec: CWSecurity) -> String {
  return securityTable.first { $0.0 == sec }?.1 ?? "未知"
}

func phyName(_ net: CWNetwork, band: String) -> String {
  if net.supportsPHYMode(.mode11ax) { return band == "6" ? "WiFi 6E" : "WiFi 6" }
  // 802.11ac 只存在于 5 GHz；有的路由器在 2.4 GHz 广播非标准的 VHT 能力，系统就只报 ac 不报 n，实际是 WiFi 4
  if net.supportsPHYMode(.mode11ac) { return band == "2.4" ? "WiFi 4" : "WiFi 5" }
  if net.supportsPHYMode(.mode11n) { return "WiFi 4" }
  return "WiFi 3 及更早"
}

func phyName(_ mode: CWPHYMode, band: String) -> String {
  switch mode {
  case .mode11ax: return band == "6" ? "WiFi 6E" : "WiFi 6"
  case .mode11ac: return band == "2.4" ? "WiFi 4" : "WiFi 5" // 理由同上
  case .mode11n: return "WiFi 4"
  case .modeNone: return ""
  default: return "WiFi 3 及更早"
  }
}

// 取信标里某个信息元素（IE）的内容；没有定位授权时系统不给 IE
func element(_ id: UInt8, in net: CWNetwork) -> [UInt8]? {
  guard let data = net.informationElementData else { return nil }
  let b = [UInt8](data)
  var i = 0
  while i + 2 <= b.count {
    let len = Int(b[i + 1])
    if i + 2 + len > b.count { break }
    if b[i] == id { return Array(b[(i + 2)..<(i + 2 + len)]) }
    i += 2 + len
  }
  return nil
}

// 不少路由器会在信标里广播 BSS Load（信息元素 11）：自己挂了几台设备、信道有多忙。
// 这是不抓包就能拿到的、唯一和“接收设备”有关的信息；路由器不广播就没有。
func bssLoad(_ net: CWNetwork) -> (sta: Int, util: Int)? {
  guard let v = element(11, in: net), v.count >= 3 else { return nil }
  return (Int(v[0]) | Int(v[1]) << 8, Int((Double(v[2]) * 100 / 255).rounded()))
}

// 40 MHz 的副信道在主信道上方（1）还是下方（-1），取自 HT Operation（信息元素 61）
func secondaryOffset(_ net: CWNetwork) -> Int? {
  guard let v = element(61, in: net), v.count >= 2 else { return nil }
  switch v[1] & 0x03 {
  case 1: return 1
  case 3: return -1
  default: return nil
  }
}

// ---------- 扫描循环 ----------
func scanOnce() {
  do {
    guard let iface = CWWiFiClient.shared().interface() else { return }
    let nets = try iface.scanForNetworks(withName: nil, includeHidden: true)
    let list: [[String: Any]] = nets.map { n in
      let b = bandName(n.wlanChannel?.channelBand)
      let width = widthMHz(n.wlanChannel?.channelWidth)
      var d: [String: Any] = [
        "ssid": n.ssid ?? NSNull(),
        "bssid": n.bssid ?? NSNull(),
        "rssi": n.rssiValue,
        "noise": n.noiseMeasurement,
        "ch": n.wlanChannel?.channelNumber ?? 0,
        "band": b,
        "width": width,
        "sec": securityName(n),
        "phy": phyName(n, band: b),
      ]
      if b == "2.4" && width == 40, let sec = secondaryOffset(n) { d["sec40"] = sec }
      if let load = bssLoad(n) { d["sta"] = load.sta; d["util"] = load.util }
      return d
    }
    emit(["type": "scan", "networks": list])
  } catch {
    emitError("扫描失败：\(error.localizedDescription)")
  }
}

// 扫描会阻塞好几秒，放到后台队列里跑；主循环每秒写一次 iface.json，服务端靠它判断代理是否还活着
func runScanLoop(interval: Int, parent: pid_t?) -> Never {
  let location = CLLocationManager()
  let client = CWWiFiClient.shared()
  let scanQueue = DispatchQueue(label: "netscan.scan")
  let idle = DispatchSemaphore(value: 1)
  var sinceScan = interval
  while true {
    if let parent = parent, kill(parent, 0) != 0, errno == ESRCH { exit(0) }
    guard let iface = client.interface() else {
      emitError("找不到 WiFi 网卡")
      Thread.sleep(forTimeInterval: 3)
      continue
    }
    let ch = iface.wlanChannel()
    let band = bandName(ch?.channelBand)
    emit([
      "type": "iface",
      "pid": pid,
      "auth": authName(location.authorizationStatus),
      "power": iface.powerOn(),
      "ssid": iface.ssid() ?? NSNull(),
      "bssid": iface.bssid() ?? NSNull(),
      "rssi": iface.rssiValue(),
      "noise": iface.noiseMeasurement(),
      "txRate": iface.transmitRate(),
      "ch": ch?.channelNumber ?? 0,
      "band": band,
      "width": widthMHz(ch?.channelWidth),
      "phy": phyName(iface.activePHYMode(), band: band),
      "sec": securityName(iface.security()),
      "country": iface.countryCode() ?? NSNull(),
    ])

    // 上一次扫描还没回来就跳过，绝不叠加
    if sinceScan >= interval, idle.wait(timeout: .now()) == .success {
      sinceScan = 0
      scanQueue.async {
        scanOnce()
        idle.signal()
      }
    }
    sinceScan += 1
    Thread.sleep(forTimeInterval: 1)
  }
}

// ---------- 授权流程 ----------
final class AuthFlow: NSObject, NSApplicationDelegate, CLLocationManagerDelegate {
  let manager = CLLocationManager()
  var done = false

  func applicationDidFinishLaunching(_ notification: Notification) {
    manager.delegate = self
    if manager.authorizationStatus == .notDetermined {
      manager.requestWhenInUseAuthorization()
    } else {
      finish()
    }
  }

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    if manager.authorizationStatus != .notDetermined { finish() }
  }

  func finish() {
    if done { return }
    done = true
    let ok = authName(manager.authorizationStatus) == "authorized"
    let alert = NSAlert()
    alert.messageText = ok ? "NetScan 已获得授权" : "NetScan 没有定位权限"
    alert.informativeText = ok
      ? "现在可以读取周围 WiFi 的名称了，回到 NetScan 页面即可。"
      : "没有权限时只能看到信道和强度，看不到网络名称。\n可以在“系统设置 › 隐私与安全性 › 定位服务”里为 NetScan Agent 打开开关。"
    alert.addButton(withTitle: "好")
    NSApp.activate(ignoringOtherApps: true)
    alert.runModal()
    NSApp.terminate(nil)
  }
}

let args = Array(CommandLine.arguments.dropFirst())
func option(_ name: String) -> String? {
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}
if args.first == "--scan" {
  let interval = max(4, args.count > 1 ? Int(args[1]) ?? 8 : 8)
  if let dir = option("--out") {
    outDir = URL(fileURLWithPath: dir, isDirectory: true)
    try? FileManager.default.createDirectory(at: outDir!, withIntermediateDirectories: true)
  }
  runScanLoop(interval: interval, parent: option("--parent").flatMap { pid_t($0) })
} else {
  let app = NSApplication.shared
  let flow = AuthFlow()
  app.delegate = flow
  app.setActivationPolicy(.accessory)
  app.run()
}
