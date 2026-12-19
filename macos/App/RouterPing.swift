import Darwin
import Foundation
import SystemConfiguration

enum PingReply: Equatable, Sendable {
  case reply(Double) // 毫秒
  case lost
  /// 系统明确拒绝
  case blocked
  /// 发不出去：没有“本地网络”权限时是这样，切换网络的一瞬间也会这样，单独一次分不清
  case unreachable
  case noRouter
}

/// 测电脑到路由器的一来一回要多久。用系统允许普通程序使用的 ICMP 套接字，不需要管理员权限。
enum RouterPing {
  /// 开着 VPN 时默认路由指向隧道，所以按网卡找它自己的路由器
  private static func router(of interface: String) -> String? {
    guard let store = SCDynamicStoreCreate(nil, "NetScan" as CFString, nil, nil),
      let keys = SCDynamicStoreCopyKeyList(store, "State:/Network/Service/.*/IPv4" as CFString) as? [String] else { return nil }
    for k in keys {
      if let d = SCDynamicStoreCopyValue(store, k as CFString) as? [String: Any], d["InterfaceName"] as? String == interface, let r = d["Router"] as? String { return r }
    }
    return nil
  }

  /// 会阻塞，最多 timeout 秒
  static func measure(interface: String, timeout: TimeInterval = 1) -> PingReply {
    var to = sockaddr_in()
    to.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    to.sin_family = sa_family_t(AF_INET)
    guard let ip = router(of: interface), inet_pton(AF_INET, ip, &to.sin_addr) == 1 else { return .noRouter }
    let fd = socket(AF_INET, SOCK_DGRAM, IPPROTO_ICMP)
    guard fd >= 0 else { return .blocked }
    defer { close(fd) }
    var index = if_nametoindex(interface)
    setsockopt(fd, IPPROTO_IP, IP_BOUND_IF, &index, socklen_t(MemoryLayout<UInt32>.size))

    // ICMP 回显请求：类型 8，校验和，标识，序号
    let token = (0..<4).map { _ in UInt8.random(in: 0...255) }
    var packet: [UInt8] = [8, 0, 0, 0] + token + Array(repeating: 0x4e, count: 48)
    var sum = stride(from: 0, to: packet.count, by: 2).reduce(UInt32(0)) { $0 + UInt32(packet[$1]) << 8 + UInt32(packet[$1 + 1]) }
    while sum >> 16 != 0 { sum = sum & 0xffff + sum >> 16 }
    let check = ~UInt16(sum)
    packet[2] = UInt8(check >> 8)
    packet[3] = UInt8(check & 0xff)

    let start = DispatchTime.now().uptimeNanoseconds
    let sent = withUnsafePointer(to: &to) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { sendto(fd, packet, packet.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
    }
    guard sent == packet.count else { 
      switch errno {
      case EPERM, EACCES: return .blocked
      case EHOSTUNREACH: return .unreachable
      default: return .lost
      }
    }

    var buffer = [UInt8](repeating: 0, count: 256)
    while true {
      let used = Double(DispatchTime.now().uptimeNanoseconds - start) / 1e9
      if used >= timeout { return .lost }
      var wait = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
      guard poll(&wait, 1, Int32(((timeout - used) * 1000).rounded(.up))) > 0 else { return .lost }
      let n = recv(fd, &buffer, buffer.count, 0)
      let elapsed = Double(DispatchTime.now().uptimeNanoseconds - start) / 1e6
      if n <= 0 { return .lost }
      let head = buffer[0] >> 4 == 4 ? Int(buffer[0] & 0x0f) * 4 : 0 // 收到的内容前面带着 IP 头
      if n >= head + 8, buffer[head] == 0, Array(buffer[(head + 4)..<(head + 8)]) == token { return .reply(elapsed) }
    }
  }
}
