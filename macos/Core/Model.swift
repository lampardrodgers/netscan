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
  /// 我的路由器自己的附属信号（Mesh 回程、管理用等），不单独显示
  var shadow = false

  var isOpen: Bool { sec == "开放" }
  var quality: Quality { Quality(rssi: rssi) }
}

struct Connection: Equatable, Sendable {
  var rssi = -60
  var noise = -94
  var rate = 0
  var snr: Int { rssi - noise }
}
