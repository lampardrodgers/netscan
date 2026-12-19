import Foundation

enum Band: String, CaseIterable, Codable, Identifiable, Sendable {
  case g24 = "2.4", g5 = "5", g6 = "6"
  var id: String { rawValue }
  var name: String { rawValue + " GHz" }

  /// 信道中心频率（MHz）
  func frequency(_ ch: Int) -> Int {
    switch self {
    case .g24: ch == 14 ? 2484 : 2407 + 5 * ch
    case .g5: 5000 + 5 * ch
    case .g6: 5950 + 5 * ch
    }
  }
}

/// 一个网络和“我”的关系
enum Role: String, Codable, Sendable {
  case mine, interfering = "int", sibling = "sib", other = "oth"
  var label: String {
    switch self {
    case .mine: "当前连接"
    case .interfering: "抢信道"
    case .sibling: "同一路由"
    case .other: "—"
    }
  }
  /// 列表按“关系”排序时的先后
  var order: Int {
    switch self {
    case .mine: 0
    case .interfering: 1
    case .sibling: 2
    case .other: 3
    }
  }
}

/// 把 dBm 翻译成人话
enum Quality: Int, Sendable {
  case poor, fair, good, excellent
  init(rssi: Int) { self = rssi >= -55 ? .excellent : rssi >= -67 ? .good : rssi >= -75 ? .fair : .poor }
  var word: String { ["很弱", "一般", "良好", "很强"][rawValue] }
}

/// 扫描引擎给出的原始记录，还没合并
struct RawNetwork: Codable, Sendable {
  var ssid: String?
  var bssid: String?
  var rssi: Int
  var ch: Int
  var band: Band
  var width: Int
  var sec: String
  var phy: String
  /// 2.4 GHz 40 MHz 的副信道方向：1 在上方，-1 在下方
  var sec40: Int? = nil
  var sta: Int? = nil
  var util: Int? = nil
}

/// 网卡当前状态
struct RawInterface: Sendable {
  var power = true
  var ssid: String?
  var bssid: String?
  var rssi: Int
  var noise: Int
  var txRate: Double
  var ch: Int
  var band: Band?
  var width: Int
  var phy: String
  var sec: String
  var country: String?
}

struct Network: Identifiable, Equatable, Sendable {
  var id: String
  var ssid: String
  var named: Bool
  var bssid: String
  var band: Band
  var ch: Int
  var width: Int
  var freq: Int
  var rssi: Int
  var sec: String = ""
  var phy: String = ""
  var kind: String = ""
  var sta: Int? = nil
  var util: Int? = nil
  var seen: Date = .distantPast

  // 以下由 Analysis.assignRoles 填写
  var role: Role = .other
  /// 占了我多少带宽（0–1）
  var overlap: Double = 0
  /// 干扰权重（0–1）：压在主信道上的最伤
  var weight: Double = 0
  var onPrimary = false
  var how: Interference?
  /// 影响可能有多大：不小于 0，越大越严重
  var score: Double = 0
  /// 我的路由器自己的附属信号（Mesh 回程、管理用等），不单独显示
  var shadow = false

  var isOpen: Bool { sec == "开放" }
  var quality: Quality { Quality(rssi: rssi) }
  var impact: Impact { score >= 0.4 ? .high : score >= 0.2 ? .medium : .low }
}

/// 同信道的网络是怎么干扰我的
enum Interference: String, Codable, Sendable {
  /// 听得懂对方，要轮流发
  case wait
  /// 只压住我的副信道，逼我用更窄的带宽
  case part
  /// 压到我的主信道但频率错开一点（只有 2.4 GHz 会这样），听起来就是噪声
  case noise
  var short: String {
    switch self {
    case .wait: "要排队轮流发"
    case .part: "占你一段带宽"
    case .noise: "像噪声"
    }
  }
  var text: String {
    switch self {
    case .wait: "和你轮流发，它忙时你要等"
    case .part: "占住你一部分带宽，它忙时你的路变窄"
    case .noise: "频率和你错开一点，听起来像噪声"
    }
  }
}

enum Impact: Int, Sendable {
  case low, medium, high
  var word: String { ["较小", "中等", "较大"][rawValue] }
}

/// 到路由器的一次延迟测量
struct LinkSample: Equatable, Sendable {
  /// 毫秒；nil 表示没有回来
  var ms: Double?
  /// 当时正在扫描：网卡离开了当前信道，这个读数不算数
  var scan = false
}

struct Connection: Equatable, Sendable {
  var rssi = -60
  var noise = -94
  var rate = 0
  var snr: Int { rssi - noise }
}
