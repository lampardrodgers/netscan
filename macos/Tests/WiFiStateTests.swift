import XCTest

final class WiFiStateTests: XCTestCase {
  private let t0 = Date(timeIntervalSince1970: 1_000_000)
  private let dup = "aa:11:22:33:44:55"

  private func iface(ssid: String? = "me-5G", bssid: String? = "62:b7:05:c4:25:07", rssi: Int = -50, noise: Int = -94, ch: Int = 149) -> RawInterface {
    RawInterface(ssid: ssid, bssid: bssid, rssi: rssi, noise: noise, txRate: 100, ch: ch, band: .g5, width: 80, phy: "WiFi 6", sec: "WPA2", country: "CN")
  }
  private func net(_ ssid: String?, _ bssid: String?, rssi: Int = -60, ch: Int = 149, sta: Int? = nil) -> RawNetwork {
    RawNetwork(ssid: ssid, bssid: bssid, rssi: rssi, ch: ch, band: .g5, width: 80, sec: "WPA2", phy: "WiFi 6", sta: sta)
  }
  private var mine: RawNetwork { net("me-5G", "62:b7:05:c4:25:07", rssi: -50) }

  func testDuplicatesKeepRealNameAndExtras() {
    var s = WiFiState()
    s.apply(interface: iface())
    s.apply(scan: [mine, net("Neighbor", dup, rssi: -61, sta: 3), net(nil, dup, rssi: -60)], at: t0)
    let n = s.networks.first { $0.bssid == dup }
    XCTAssertEqual(s.networks.count, 2)
    XCTAssertEqual(n?.ssid, "Neighbor")
    XCTAssertEqual(n?.sta, 3)
    XCTAssertEqual(n?.role, .interfering)
    // 后面某次扫描没报名字，也不能丢
    s.apply(scan: [mine, net("\u{0}\u{200b}", dup)], at: t0 + 10)
    XCTAssertEqual(s.networks.first { $0.bssid == dup }?.ssid, "Neighbor")
  }

  func testZeroReadingsWhileRoamingAreIgnored() {
    var s = WiFiState()
    s.apply(scan: [mine], at: t0)
    s.apply(interface: iface())
    let score = s.score
    s.apply(interface: iface(rssi: 0, noise: 0))
    XCTAssertEqual(s.conn.snr, 44)
    XCTAssertEqual(s.score, score)
  }

  func testNetworkMissingFromScanStillShowsUp() {
    var s = WiFiState()
    s.apply(scan: [mine], at: t0)
    s.apply(interface: iface(ssid: "S1", bssid: "02:00:00:00:00:01", ch: 36))
    XCTAssertEqual(s.me?.ssid, "S1")
    s.apply(interface: iface(ssid: "S2", bssid: "02:00:00:00:00:02", ch: 52))
    XCTAssertEqual(s.me?.ssid, "S2")
    XCTAssertEqual(s.networks.count, 2)
  }

  func testStaleNetworksAreRemovedAfter30Seconds() {
    var s = WiFiState()
    s.apply(scan: [mine, net("N", dup)], at: t0)
    s.apply(scan: [mine], at: t0 + 20)
    XCTAssertEqual(s.networks.count, 2)
    s.apply(scan: [mine], at: t0 + 31)
    XCTAssertEqual(s.networks.count, 1)
  }

  func testGrantingPermissionReplacesAnonymousEntries() {
    var s = WiFiState()
    s.apply(scan: [net(nil, nil)], at: t0)
    s.apply(interface: iface(ssid: nil, bssid: nil))
    XCTAssertTrue(s.namesHidden)
    XCTAssertTrue(s.isGuess)
    XCTAssertEqual(s.me?.ssid, "你的 WiFi")
    s.apply(scan: [mine], at: t0 + 8)
    s.apply(interface: iface())
    XCTAssertFalse(s.namesHidden)
    XCTAssertFalse(s.isGuess)
    XCTAssertEqual(s.networks.map(\.ssid), ["me-5G"])
  }

  func testDisconnected() {
    var s = WiFiState()
    s.apply(scan: [net("N", dup)], at: t0)
    s.apply(interface: iface(ssid: nil, bssid: nil, rssi: 0, ch: 0))
    XCTAssertNil(s.me)
    XCTAssertEqual(s.verdict.title, "还没有连上 WiFi")
  }
}
