import Foundation

/// 信道、重叠与推荐算法。和网页版 src/data.js 是同一套规则，
/// Tests 里有一份由 data.js 生成的对照数据；改了一边要改另一边，再运行 scripts/make-fixtures.mjs。
enum Analysis {
  static func norm(_ rssi: Int) -> Double { max(0, min(1, Double(rssi + 95) / 60)) }

  // MARK: 频谱几何

  /// 由主信道和带宽推算实际占用频段的中心频率（MHz）。
  /// sec40 拿不到时按信道推断：1–4 只能向上，10 以上只能向下，中间取常见用法。
  static func centerFrequency(_ band: Band, ch: Int, width: Int, sec40: Int? = nil) -> Int {
    let n = max(1, width / 20)
    switch band {
    case .g24:
      let side = sec40 ?? (ch <= 7 ? 1 : -1)
      return band.frequency(ch) + (width >= 40 ? 10 * side : 0)
    case .g5:
      let start = ch >= 149 ? 149 : ch >= 100 ? 100 : 36
      let g = (ch - start) / 4 / n
      return 5000 + 5 * (start + g * n * 4 + (n - 1) * 2)
    case .g6:
      let g = (ch - 1) / 4 / n
      return 5950 + 5 * (1 + g * n * 4 + (n - 1) * 2)
    }
  }

  private static func overlapMHz(_ f1: Int, _ w1: Int, _ f2: Int, _ w2: Int) -> Double {
    let (a, b, c, d) = (Double(f1), Double(w1) / 2, Double(f2), Double(w2) / 2)
    return max(0, min(a + b, c + d) - max(a - b, c - d))
  }
  /// 重叠部分占较窄那一方的比例
  static func overlapFraction(_ f1: Int, _ w1: Int, _ f2: Int, _ w2: Int) -> Double {
    overlapMHz(f1, w1, f2, w2) / Double(min(w1, w2))
  }
  /// 网络 a 占掉了 [f, w] 这段频谱的多大比例
  private static func share(_ a: Network, _ f: Int, _ w: Int) -> Double {
    overlapMHz(a.freq, a.width, f, w) / Double(w)
  }

  // MARK: 谁是谁

  static func baseName(_ ssid: String) -> String {
    let pattern = #"([-_ ]*((2\.4|5(\.\d)?|6)\s?g(hz)?|plus|wi-?fi\s?[4-7]e?))+$"#
    let s = ssid.replacingOccurrences(of: pattern, with: "", options: [.regularExpression, .caseInsensitive]).lowercased()
    return s.isEmpty ? ssid.lowercased() : s
  }

  /// 同一台路由器会用几乎相同的 BSSID 发出多个网络（访客网络、Mesh 回程、另一个频段），它们不算干扰。
  /// 常见派生方式两种：末尾加减一个小数；或把首字节改成“本地管理”地址（0x02 位），有的还顺带改第 4 字节。
  /// 同一批次的邻居光猫前 5 字节也可能一样，所以末尾只允许差 16 以内。
  static func sameDevice(_ a: String, _ b: String) -> Bool {
    let p = a.split(separator: ":").compactMap { Int($0, radix: 16) }
    let q = b.split(separator: ":").compactMap { Int($0, radix: 16) }
    guard p.count == 6, q.count == 6 else { return false }
    let local = (p[0] | q[0]) & 2 != 0
    guard p[1] == q[1], p[2] == q[2], p[0] == q[0] || local else { return false }
    let from = local ? 4 : 3
    let tail = { (m: [Int]) in m[from...].reduce(0) { $0 * 256 + $1 } }
    return abs(tail(p) - tail(q)) <= 16
  }

  static func assignRoles(_ nets: inout [Network], me meID: String?) {
    let me = nets.first { $0.id == meID }
    for i in nets.indices {
      let a = nets[i]
      var role = Role.other, overlap = 0.0, primary = 0.0
      if let me {
        if a.id == me.id {
          role = .mine
        } else {
          overlap = a.band == me.band ? share(a, me.freq, me.width) : 0
          let sibling = sameDevice(a.bssid, me.bssid) || (a.named && me.named && baseName(a.ssid) == baseName(me.ssid))
          role = sibling ? .sibling : overlap > 0 ? .interfering : .other
          // 我的主信道（20 MHz）收发都要先等它空闲，被压住最伤
          if role == .interfering { primary = share(a, me.band.frequency(me.ch), 20) }
        }
      }
      nets[i].role = role
      nets[i].overlap = role == .interfering ? overlap : 0
      nets[i].onPrimary = primary >= 0.5
      nets[i].weight = max(nets[i].overlap, primary)
      nets[i].how = role != .interfering ? nil : primary == 0 ? .part : a.band == .g24 && a.ch != me?.ch ? .noise : primary >= 0.5 ? .wait : .part
      // 信号 × 压住的比例；路由器报了占用率的，再按忙闲加减
      nets[i].score = role != .interfering ? 0 : norm(a.rssi) * nets[i].weight * (a.util.map { 0.6 + 0.008 * Double($0) } ?? 1)
      nets[i].shadow = role == .sibling && !a.named && a.band == me?.band && a.ch == me?.ch
    }
  }

  // MARK: 谁在影响我、影响了多少

  static func rivals(_ nets: [Network]) -> [Network] {
    nets.filter { $0.role == .interfering }.sorted { $0.score != $1.score ? $0.score > $1.score : $0.id < $1.id }
  }

  struct LinkHealth: Equatable, Sendable {
    enum State: String, Sendable { case wait, unreachable = "none", steady, flaky = "some", bad }
    var state = State.wait
    /// 平时的延迟（毫秒）
    var base: Double?
    /// 变慢或没回来的次数
    var slow = 0
    var count = 0
    var title = "正在测…"
    var text = ""
  }

  /// 根据到路由器的延迟判断“现在有没有受影响”。扫描时网卡会离开当前信道，延迟能冲到上百毫秒，那是我们自己造成的，要排除。
  static func linkHealth(_ samples: [LinkSample], _ nets: [Network], rssi: Int) -> LinkHealth {
    let use = samples.filter { !$0.scan }.suffix(60), ok = use.compactMap(\.ms).sorted()
    var h = LinkHealth(count: use.count)
    if use.count < 15 { return h }
    if ok.isEmpty { h.state = .unreachable; h.title = "测不到"; h.text = "路由器没有回应，可能是它关闭了 ping。"; return h }
    let base = ok[(ok.count - 1) / 4], limit = base + max(4, base) // 取靠前四分之一处，不会被一阵阵的变慢带偏
    h.base = base
    h.slow = use.filter { $0.ms.map { $0 > limit } ?? true }.count
    let rate = Double(h.slow) / Double(use.count)
    h.state = rate >= 0.3 || base >= 40 ? .bad : rate >= 0.08 ? .flaky : .steady
    h.title = h.state == .bad ? "明显变慢" : h.state == .flaky ? "偶尔变慢" : "平稳"
    h.text = if h.state == .steady { "现在没有受到明显影响。" }
      else if rssi < -75 { "信号偏弱，更可能是离路由器太远。" }
      else if let top = rivals(nets).first, top.impact != .low { "可能和“\(top.ssid)”抢信道有关。" }
      else { "附近没有明显抢信道的网络，更可能是路由器忙，或者电脑在省电。" }
    return h
  }

  static func guessKind(_ ssid: String) -> String {
    func has(_ p: String) -> Bool { ssid.range(of: p, options: [.regularExpression, .caseInsensitive]) != nil }
    if has("iphone|android|热点|hotspot|的手机|honor|redmi|galaxy") { return "手机热点" }
    if has("^direct-|printer|laserjet|epson|canon") { return "打印机直连" }
    if has("cam|iot|smart|plug|tuya|esp[_-]") { return "IoT 设备" }
    return ""
  }

  // MARK: 信道推荐

  struct Block: Identifiable, Equatable, Sendable {
    var label: String
    var freq: Int
    var width: Int
    var dfs: Bool
    /// 没封顶的拥挤度，比较用
    var raw = 0.0
    var isCurrent = false
    var isBest = false
    var id: Int { freq }
    /// 只用来画条：越挤越接近满格，但不会几个信道都顶满分不出高下
    var load: Double { 1 - exp(-raw) }
  }

  private static let channels5 = Array(stride(from: 36, through: 64, by: 4)) + Array(stride(from: 100, through: 144, by: 4)) + Array(stride(from: 149, through: 165, by: 4))
  private static func isDFS(_ ch: Int) -> Bool { (52...144).contains(ch) }
  private static let full6: Set<String> = ["US", "CA", "KR", "BR"] // 其余开放 6 GHz 的地区大多只到信道 93

  /// 我所在频段里，按我当前带宽划分的可选信道组及其拥挤度
  static func blocks(_ nets: [Network], me: Network?, country: String?) -> [Block] {
    guard let me else { return [] }
    var cands: [Block] = []
    if me.band == .g24 {
      // 40 MHz 时要连副信道一起算。1 只能向上、11 只能向下，6 沿用我现在的方向
      let w = me.width >= 40 ? 40 : 20, side = (me.freq - Band.g24.frequency(me.ch)).signum()
      cands = [1, 6, 11].map { Block(label: "\($0)", freq: centerFrequency(.g24, ch: $0, width: w, sec40: $0 == 6 && side != 0 ? side : nil), width: w, dfs: false) }
    } else {
      let five = me.band == .g5, n = max(1, me.width / 20), mid = 100...144
      let chs = five
        ? channels5.filter { country != "CN" || !mid.contains($0) || mid.contains(me.ch) } // 中国大陆不开放 100–144，除非路由器已经在用
        : Array(stride(from: 1, through: full6.contains(country ?? "") || me.ch > 93 ? 233 : 93, by: 4))
      var groups: [(freq: Int, chs: [Int])] = []
      for ch in chs {
        let f = centerFrequency(me.band, ch: ch, width: me.width)
        if let i = groups.firstIndex(where: { $0.freq == f }) { groups[i].chs.append(ch) } else { groups.append((f, [ch])) }
      }
      for g in groups where g.chs.count >= n { // 凑不满这个带宽的尾巴不能选（例如 160 MHz 的 149–165）
        let label = n == 1 ? "\(g.chs[0])" : "\(g.chs[0])–\(g.chs.last!)"
        cands.append(Block(label: label, freq: g.freq, width: me.width, dfs: five && g.chs.contains(where: isDFS)))
      }
    }
    if cands.isEmpty { return [] }

    let others = nets.filter { $0.band == me.band && $0.id != me.id && $0.role != .sibling }
    for i in cands.indices {
      cands[i].raw = others.reduce(0) { $0 + norm($1.rssi) * share($1, cands[i].freq, cands[i].width) }
    }
    let mine = cands.map { overlapFraction(me.freq, me.width, $0.freq, $0.width) }
    var cur = 0
    for i in cands.indices.dropFirst() {
      let nearer = abs(cands[i].freq - me.freq) < abs(cands[cur].freq - me.freq)
      if mine[i] > mine[cur] || (mine[i] == mine[cur] && nearer) { cur = i }
    }
    // 差不多空时优先非 DFS（DFS 遇雷达会断开让出，开机还要先静听）
    let cost = cands.indices.map { cands[$0].raw + (cands[$0].dfs && $0 != cur ? 0.15 : 0) }
    var best = 0
    for i in cands.indices.dropFirst() where cost[i] < cost[best] { best = i }
    if cands[cur].raw - cost[best] < max(0.1, cands[cur].raw * 0.15) { best = cur } // 差别不大就不折腾
    cands[cur].isCurrent = true
    cands[best].isBest = true
    if cands.count > 6 {
      let quietest = cands.indices.sorted { (cands[$0].raw, $0) < (cands[$1].raw, $1) }.prefix(4)
      let keep = Set(quietest).union([cur, best])
      cands = cands.indices.filter(keep.contains).map { cands[$0] }
    }
    return cands
  }

  /// 换过去能少多少干扰（%）
  static func gain(from cur: Block, to best: Block) -> Int { Int(((1 - best.raw / cur.raw) * 100).rounded()) }

  static func onlyBlockText(_ width: Int) -> String { "\(width) MHz 在这个频段只有这一段可用，嫌挤可以把路由器的带宽调小一档。" }

  static func advice(_ blocks: [Block], me: Network) -> String? {
    guard let best = blocks.first(where: \.isBest), let cur = blocks.first(where: \.isCurrent) else { return nil }
    if blocks.count == 1 { return onlyBlockText(me.width) }
    if best == cur { return "其他信道没有明显更空的，不用调整。" }
    return "建议把路由器换到信道 \(best.label)，干扰比现在少约 \(gain(from: cur, to: best))%\(best.dfs ? "（DFS 信道，遇雷达会自动避让）" : "")。"
  }

  // MARK: 结论

  struct Verdict: Equatable, Sendable {
    enum Level: String, Sendable { case good, warn, bad }
    var level: Level
    var title: String
    var text: String
  }

  static func verdict(_ nets: [Network], me: Network?, conn: Connection, blocks: [Block]) -> Verdict {
    guard let me else { return Verdict(level: .warn, title: "还没有连上 WiFi", text: "周围发现 \(nets.count) 个网络。") }
    let q = Quality(rssi: conn.rssi)
    let n = nets.filter { $0.role == .interfering }.count
    if q == .poor { return Verdict(level: .bad, title: "信号很弱", text: "离路由器太远或隔墙太多。靠近一些，或者加一台中继 / Mesh 节点。") }
    if n > 0, let best = blocks.first(where: \.isBest), !best.isCurrent {
      return Verdict(level: .warn, title: "信号\(q.word)，但信道拥挤", text: "有 \(n) 个邻居的 WiFi 和你挤在同一段信道，把路由器换到信道 \(best.label) 会更清净。")
    }
    if q == .fair { return Verdict(level: .warn, title: "信号一般", text: "位置离路由器稍远，靠近一些会更稳。") }
    if n > 0, blocks.count == 1 { return Verdict(level: .good, title: "信号\(q.word)", text: "有 \(n) 个邻居和你共用信道。\(onlyBlockText(me.width))") }
    if n > 0 { return Verdict(level: .good, title: "信号\(q.word)", text: "有 \(n) 个邻居和你共用信道，但其他信道也不更空，保持现状即可。") }
    return Verdict(level: .good, title: "信号\(q.word)，信道也干净", text: "当前不需要调整。")
  }

  static func healthScore(_ nets: [Network], conn: Connection) -> Int {
    let snr = max(0, min(1, Double(conn.snr - 10) / 35))
    let penalty = min(0.35, nets.filter { $0.role == .interfering }.reduce(0) { $0 + norm($1.rssi) * $1.weight * 0.15 })
    return max(0, Int((100 * (0.25 + 0.75 * snr) - 100 * penalty + 0.5).rounded(.down)))
  }
}
