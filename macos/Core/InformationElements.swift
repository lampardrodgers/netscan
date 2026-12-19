import Foundation

/// 信标帧里的信息元素（IE）。没有定位授权时系统不给这些数据。
struct InformationElements {
  private var elements: [UInt8: [UInt8]] = [:]

  init(_ data: Data?) {
    let b = [UInt8](data ?? Data())
    var i = 0
    while i + 2 <= b.count {
      let end = i + 2 + Int(b[i + 1])
      if end > b.count { break }
      if elements[b[i]] == nil { elements[b[i]] = Array(b[(i + 2)..<end]) }
      i = end
    }
  }

  /// BSS Load（11）：路由器自己挂了几台设备、信道有多忙（%）。不少路由器不广播
  var bssLoad: (stations: Int, utilization: Int)? {
    guard let v = elements[11], v.count >= 3 else { return nil }
    return (Int(v[0]) | Int(v[1]) << 8, Int((Double(v[2]) * 100 / 255).rounded()))
  }

  /// HT Operation（61）：40 MHz 的副信道在主信道上方（1）还是下方（-1）
  var secondaryOffset: Int? {
    guard let v = elements[61], v.count >= 2 else { return nil }
    return switch v[1] & 0x03 {
    case 1: 1
    case 3: -1
    default: nil
    }
  }
}
