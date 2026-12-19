import Foundation

/// 把一次次扫描结果和网卡读数合并成稳定的网络列表，并算出结论。纯数据，不碰系统接口，方便测试。
struct WiFiState: Sendable {
  private(set) var networks: [Network] = []
  private(set) var meID: String?
  /// “我连的是哪一个”是按信道和强度推测的（没有定位授权时读不到名字）
  private(set) var isGuess = false
  private(set) var conn = Connection()
  private(set) var country: String?
  private(set) var blocks: [Analysis.Block] = []
  private(set) var verdict = Analysis.Verdict(level: .warn, title: "正在分析…", text: "")
  private(set) var score = 0
  private(set) var lastScan: Date?

  private var scanned: [Network] = []
  private var iface: RawInterface?

  /// 一次扫描漏掉某个网络很常见，30 秒没再出现才移除
  private static let staleAfter: TimeInterval = 30
  private static let meKey = "__me__"

  /// 附近有哪些频段的网络；2.4 和 5 GHz 总是列出来，6 GHz 真有才列（中国大陆没有）
  var bands: [Band] { Band.allCases.filter { b in b != .g6 || networks.contains { $0.band == .g6 } } }
  var me: Network? { networks.first { $0.id == meID } }
  /// 影响可能最大的排在前面
  var interfering: [Network] { Analysis.rivals(networks) }
  /// 有网络但一个 BSSID 都没有：系统没给名字
  var namesHidden: Bool { !scanned.isEmpty && scanned.allSatisfy { $0.bssid.isEmpty } }

  mutating func apply(interface: RawInterface) {
    iface = interface
    recompute()
  }

  mutating func apply(scan raw: [RawNetwork], at now: Date = Date()) {
    lastScan = now
    // 授权前后同一批网络的标识方式不同（授权后才有 BSSID），切换时清掉旧的，免得同一个网络出现两次
    if !raw.isEmpty, !scanned.isEmpty, raw.contains(where: { $0.bssid != nil }) == namesHidden { scanned = [] }

    var order: [String] = [], merged: [String: RawNetwork] = [:]
    for var n in raw where n.ch > 0 {
      n.ssid = Self.clean(n.ssid)
      let k = Self.key(n)
      guard let old = merged[k] else { merged[k] = n; order.append(k); continue }
      // 同一个 BSSID 一次会报好几条：有名字的优先，其次取信号强的；两条各自带的信息互相补上
      let takeNew = (n.ssid != nil) != (old.ssid != nil) ? n.ssid != nil : n.rssi > old.rssi
      var win = takeNew ? n : old
      let lose = takeNew ? old : n
      win.sta = win.sta ?? lose.sta
      win.util = win.util ?? lose.util
      win.sec40 = win.sec40 ?? lose.sec40
      merged[k] = win
    }
    for k in order {
      let n = merged[k]!, i = scanned.firstIndex { $0.id == k }
      let known = i.flatMap { scanned[$0].named && n.bssid != nil ? scanned[$0].ssid : nil } // 这次没报名字，但以前见过
      let name = n.ssid ?? known
      let net = Network(
        id: k, ssid: name ?? (n.bssid != nil ? "（隐藏网络）" : "未命名网络 · 信道 \(n.ch)"), named: name != nil, bssid: n.bssid ?? "",
        band: n.band, ch: n.ch, width: n.width, freq: Analysis.centerFrequency(n.band, ch: n.ch, width: n.width, sec40: n.sec40),
        rssi: n.rssi, sec: n.sec, phy: n.phy, kind: Analysis.guessKind(name ?? ""),
        sta: n.sta, util: n.util == 0 ? nil : n.util, seen: now) // 有的路由器占用率恒为 0，当作没报
      if let i { scanned[i] = net } else { scanned.append(net) }
    }
    scanned.removeAll { now.timeIntervalSince($0.seen) >= Self.staleAfter }
    recompute()
  }

  // MARK: 内部

  private mutating func recompute() {
    networks = scanned
    meID = nil
    isGuess = false
    if let f = iface {
      country = f.country ?? (TimeZone.current.identifier == "Asia/Shanghai" ? "CN" : nil)
      if f.power, f.ch > 0, let band = f.band { locateMe(f, band: band) }
    }
    Analysis.assignRoles(&networks, me: meID)
    blocks = Analysis.blocks(networks, me: me, country: country)
    verdict = Analysis.verdict(networks, me: me, conn: conn, blocks: blocks)
    score = me == nil ? 0 : Analysis.healthScore(networks, conn: conn)
  }

  /// 找出“我连的是哪一个”
  private mutating func locateMe(_ f: RawInterface, band: Band) {
    // 漫游或刚连上的瞬间网卡会报 0，那不是真实读数，沿用上一次的
    if f.rssi != 0 { conn.rssi = f.rssi }
    if f.noise != 0 { conn.noise = f.noise }
    conn.rate = Int(f.txRate.rounded())

    var i = f.bssid.flatMap { b in networks.firstIndex { $0.bssid == b } }
      ?? f.ssid.flatMap { s in networks.firstIndex { $0.named && $0.ssid == s && $0.band == band && $0.ch == f.ch } }
    if i == nil {
      // 没有名字可对：取同信道里加密方式一致、强度最接近的那个
      i = networks.indices
        .filter { networks[$0].band == band && networks[$0].ch == f.ch && abs(networks[$0].rssi - conn.rssi) < 15 }
        .min { p, q in
          let (a, b) = (networks[p], networks[q])
          return (a.sec == f.sec ? 0 : 1, abs(a.rssi - conn.rssi)) < (b.sec == f.sec ? 0 : 1, abs(b.rssi - conn.rssi))
        }
      isGuess = i != nil
    }
    if let i {
      meID = networks[i].id
      networks[i].rssi = conn.rssi // 网卡读数比扫描结果更新得快
      if !networks[i].named { networks[i].ssid = f.ssid ?? "你的 WiFi"; networks[i].named = f.ssid != nil }
    } else {
      networks.append(Network(
        id: Self.meKey, ssid: f.ssid ?? "你的 WiFi", named: f.ssid != nil, bssid: f.bssid ?? "", band: band, ch: f.ch, width: f.width,
        freq: Analysis.centerFrequency(band, ch: f.ch, width: f.width), rssi: conn.rssi, sec: f.sec, phy: f.phy, seen: Date()))
      meID = Self.meKey
    }
  }

  /// 没有名字也没有 BSSID 时，只能按“频段+信道+带宽+加密+协议”把结果归并成一条
  private static func key(_ n: RawNetwork) -> String {
    n.bssid ?? n.ssid.map { "\($0)|\(n.band.rawValue)|\(n.ch)" } ?? "?|\(n.band.rawValue)|\(n.ch)|\(n.width)|\(n.sec)|\(n.phy)"
  }

  /// 有的隐藏网络会报一串不可见字符当名字
  private static func clean(_ s: String?) -> String? {
    guard let s else { return nil }
    let scalars = s.unicodeScalars.filter { $0.value >= 0x20 && $0.value != 0x7f && !(0x200b...0x200f).contains($0.value) && $0.value != 0xfeff }
    let t = String(String.UnicodeScalarView(scalars)).trimmingCharacters(in: .whitespacesAndNewlines)
    return t.isEmpty ? nil : t
  }
}
