import CoreWLAN
import Foundation

/// 数据来源：真实扫描或演示数据。回调可能在任意线程。
protocol ScanSource: AnyObject, Sendable {
  func interface() -> RawInterface?
  func scan() throws -> [RawNetwork]
  /// 到路由器的一次延迟测量
  func ping() -> PingReply
}

/// 用 CoreWLAN 读取网卡状态、扫描周围网络。这几个方法都会阻塞，调用方负责放到后台。
/// 加密、协议、信标的判断规则和网页版的 agent/scan.swift 相同。
final class WiFiScanner: ScanSource, @unchecked Sendable {
  func interface() -> RawInterface? {
    guard let i = CWWiFiClient.shared().interface() else { return nil }
    let ch = i.wlanChannel(), band = Band(ch?.channelBand)
    return RawInterface(
      power: i.powerOn(), ssid: i.ssid(), bssid: i.bssid(), rssi: i.rssiValue(), noise: i.noiseMeasurement(), txRate: i.transmitRate(),
      ch: ch?.channelNumber ?? 0, band: band, width: Self.width(ch?.channelWidth), phy: Self.phy(i.activePHYMode(), band: band),
      sec: Self.security(i.security()), country: i.countryCode())
  }

  func ping() -> PingReply {
    guard let name = CWWiFiClient.shared().interface()?.interfaceName else { return .noRouter }
    return RouterPing.measure(interface: name)
  }

  func scan() throws -> [RawNetwork] {
    guard let i = CWWiFiClient.shared().interface() else { return [] }
    return try i.scanForNetworks(withName: nil, includeHidden: true).compactMap { n in
      guard let ch = n.wlanChannel, let band = Band(ch.channelBand) else { return nil }
      let ies = InformationElements(n.informationElementData), width = Self.width(ch.channelWidth)
      var r = RawNetwork(ssid: n.ssid, bssid: n.bssid, rssi: n.rssiValue, ch: ch.channelNumber, band: band, width: width, sec: Self.security(n), phy: Self.phy(n, band: band))
      if band == .g24, width == 40 { r.sec40 = ies.secondaryOffset }
      if let load = ies.bssLoad { r.sta = load.stations; r.util = load.utilization }
      return r
    }
  }

  private static func width(_ w: CWChannelWidth?) -> Int {
    switch w {
    case .width40MHz?: 40
    case .width80MHz?: 80
    case .width160MHz?: 160
    default: 20
    }
  }

  /// supportsSecurity 是“兼容性匹配”，不是精确匹配（macOS 15 实测）：
  ///   纯 WPA2 网络对 .wpa3Transition 也返回 true；开放网络对 .oweTransition 也返回 true。
  /// 所以要看具体的几项组合，且不采信 *Transition。
  private static func security(_ n: CWNetwork) -> String {
    let has = n.supportsSecurity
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

  /// 当前连接的加密方式是单个精确值
  private static func security(_ s: CWSecurity) -> String {
    switch s {
    case .wpa3Enterprise: "WPA3 企业级"
    case .wpa2Enterprise: "WPA2 企业级"
    case .wpa3Personal: "WPA3"
    case .wpa3Transition: "WPA2/WPA3"
    case .wpa2Personal: "WPA2"
    case .personal, .wpaPersonalMixed: "WPA/WPA2"
    case .wpaPersonal: "WPA"
    case .enterprise, .wpaEnterprise, .wpaEnterpriseMixed: "企业级"
    case .WEP, .dynamicWEP: "WEP"
    case .OWE, .oweTransition: "OWE"
    case .none: "开放"
    default: "未知"
    }
  }

  private static func phy(_ n: CWNetwork, band: Band) -> String {
    if n.supportsPHYMode(.mode11ax) { return band == .g6 ? "WiFi 6E" : "WiFi 6" }
    // 802.11ac 只存在于 5 GHz；有的路由器在 2.4 GHz 广播非标准的 VHT 能力，系统就只报 ac 不报 n，实际是 WiFi 4
    if n.supportsPHYMode(.mode11ac) { return band == .g24 ? "WiFi 4" : "WiFi 5" }
    if n.supportsPHYMode(.mode11n) { return "WiFi 4" }
    return "WiFi 3 及更早"
  }

  private static func phy(_ m: CWPHYMode, band: Band?) -> String {
    switch m {
    case .mode11ax: band == .g6 ? "WiFi 6E" : "WiFi 6"
    case .mode11ac: band == .g24 ? "WiFi 4" : "WiFi 5" // 理由同上
    case .mode11n: "WiFi 4"
    case .modeNone: ""
    default: "WiFi 3 及更早"
    }
  }
}

private extension Band {
  init?(_ b: CWChannelBand?) {
    switch b {
    case .band2GHz?: self = .g24
    case .band5GHz?: self = .g5
    case .band6GHz?: self = .g6
    default: return nil
    }
  }
}

/// 演示数据：没有 WiFi 网卡，或者只想看看界面时用
final class DemoSource: ScanSource, @unchecked Sendable {
  private let list: [(String, Band, Int, Int, Int, String, String, Int?)] = [
    ("MyHome_5G", .g5, 44, 80, -51, "WPA3", "WiFi 6", 6), ("MyHome", .g24, 6, 20, -46, "WPA2/WPA3", "WiFi 6", 9),
    ("ChinaNet-5G-7f2a", .g5, 36, 80, -68, "WPA2", "WiFi 5", nil), ("TP-LINK_5G_3B90", .g5, 40, 40, -73, "WPA2", "WiFi 5", 7),
    ("隔壁老王_5G", .g5, 48, 20, -77, "WPA2", "WiFi 5", 3), ("CMCC-5G-kd9x", .g5, 52, 80, -70, "WPA2", "WiFi 6", nil),
    ("Xiaomi_5G_A1C2", .g5, 149, 80, -61, "WPA2/WPA3", "WiFi 6", 4), ("HUAWEI_5G", .g5, 157, 20, -69, "WPA2", "WiFi 5", 9),
    ("Office-AX", .g5, 161, 40, -80, "WPA2 企业级", "WiFi 6", nil), ("ChinaNet-7f2a", .g24, 6, 20, -66, "WPA2", "WiFi 4", nil),
    ("TP-LINK_3B90", .g24, 4, 20, -71, "WPA2", "WiFi 4", 6), ("Xiaomi_A1C2", .g24, 1, 40, -59, "WPA2/WPA3", "WiFi 6", nil),
    ("CMCC-kd9x", .g24, 11, 20, -57, "WPA2", "WiFi 6", nil), ("DIRECT-7A-HP LaserJet", .g24, 9, 20, -72, "WPA2", "WiFi 4", nil),
    ("iPhone 热点", .g24, 1, 20, -82, "WPA2/WPA3", "WiFi 4", nil), ("Free-WiFi", .g24, 13, 20, -79, "开放", "WiFi 4", 1),
    ("Smart-Cam-2F", .g24, 11, 20, -64, "WPA2", "WiFi 4", nil),
  ]
  private func level(_ base: Int, _ i: Int) -> Int {
    let t = Date().timeIntervalSinceReferenceDate
    return base + Int((2.4 * sin(t * 0.11 + Double(i) * 1.37) + 1.3 * sin(t * 0.37 + Double(i) * 4.1) + .random(in: -0.7...0.7)).rounded())
  }
  private func bssid(_ i: Int) -> String {
    ([0xa4] + [17, 53, 91, 137, 201].map { (i * $0 + 37) % 256 }).map { String(format: "%02x", $0) }.joined(separator: ":")
  }
  func interface() -> RawInterface? {
    let me = list[0], rssi = level(me.4, 0)
    return RawInterface(ssid: me.0, bssid: bssid(0), rssi: rssi, noise: -93, txRate: 1201 * max(0.1, min(1, Double(rssi + 85) / 36)), ch: me.2, band: me.1, width: me.3, phy: me.6, sec: me.5, country: "CN")
  }
  /// 平时 3 毫秒左右，每隔一阵连续慢上几秒
  func ping() -> PingReply {
    let t = Date().timeIntervalSinceReferenceDate
    return .reply(3.2 + .random(in: -0.2...0.5) + (t.truncatingRemainder(dividingBy: 40) < 6 ? .random(in: 5...12) : 0))
  }
  func scan() -> [RawNetwork] {
    list.enumerated().map { i, n in
      RawNetwork(ssid: n.0, bssid: bssid(i), rssi: level(n.4, i), ch: n.2, band: n.1, width: n.3, sec: n.5, phy: n.6, sta: n.7, util: n.7.map { $0 * 6 })
    }
  }
}
