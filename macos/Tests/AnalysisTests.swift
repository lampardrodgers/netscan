import XCTest

private struct Fixture: Decodable {
  struct AP: Decodable {
    var id, ssid, bssid: String
    var named: Bool
    var band: Band
    var ch, w, f, rssi: Int
    var sec40: Int?
    var role: Role
    var overlap, weight, score: Double
    var util: Int?
    var how: String
    var onPrimary, shadow: Bool
  }
  struct Block: Decodable { var label: String; var f, w: Int; var dfs, current, best: Bool; var raw: Double }
  struct Verdict: Decodable { var level, title, text: String }
  struct Sample: Decodable { var ms: Double?; var scan: Bool }
  struct Health: Decodable { var state, title, text: String; var base: Double?; var slow, count: Int }
  struct Conn: Decodable { var rssi, noise: Int }
  var country: String?
  var conn: Conn
  var aps: [AP]
  var blocks: [Block]
  var verdict: Verdict
  var score: Int
  var link: [Sample]
  var health: Health
  var rivals: [String]
}

final class AnalysisTests: XCTestCase {
  /// Swift 版和网页版 data.js 必须逐项一致
  func testMatchesWebVersion() throws {
    let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "fixtures", withExtension: "json"))
    let cases = try JSONDecoder().decode([Fixture].self, from: Data(contentsOf: url))
    XCTAssertEqual(cases.count, 200)
    for (i, c) in cases.enumerated() {
      var nets = c.aps.map { a in
        Network(id: a.id, ssid: a.ssid, named: a.named, bssid: a.bssid, band: a.band, ch: a.ch, width: a.w,
                freq: Analysis.centerFrequency(a.band, ch: a.ch, width: a.w, sec40: a.sec40), rssi: a.rssi, util: a.util)
      }
      Analysis.assignRoles(&nets, me: "me")
      for (n, a) in zip(nets, c.aps) {
        XCTAssertEqual(n.freq, a.f, "第 \(i) 组 \(a.id) 中心频率")
        XCTAssertEqual(n.role, a.role, "第 \(i) 组 \(a.id) 关系")
        XCTAssertEqual(n.overlap, a.overlap, accuracy: 1e-9)
        XCTAssertEqual(n.weight, a.weight, accuracy: 1e-9)
        XCTAssertEqual(n.onPrimary, a.onPrimary)
        XCTAssertEqual(n.shadow, a.shadow)
        XCTAssertEqual(n.how?.rawValue ?? "", a.how, "第 \(i) 组 \(a.id) 怎么干扰")
        XCTAssertEqual(n.score, a.score, accuracy: 1e-9)
      }
      let conn = Connection(rssi: c.conn.rssi, noise: c.conn.noise), me = nets[0]
      let blocks = Analysis.blocks(nets, me: me, country: c.country)
      XCTAssertEqual(blocks.map(\.label), c.blocks.map(\.label), "第 \(i) 组候选信道")
      for (b, e) in zip(blocks, c.blocks) {
        XCTAssertEqual(b.freq, e.f)
        XCTAssertEqual(b.dfs, e.dfs)
        XCTAssertEqual(b.raw, e.raw, accuracy: 1e-9)
        XCTAssertEqual(b.isCurrent, e.current, "第 \(i) 组 \(b.label) 当前")
        XCTAssertEqual(b.isBest, e.best, "第 \(i) 组 \(b.label) 推荐")
      }
      let v = Analysis.verdict(nets, me: me, conn: conn, blocks: blocks)
      XCTAssertEqual([v.level.rawValue, v.title, v.text], [c.verdict.level, c.verdict.title, c.verdict.text], "第 \(i) 组")
      XCTAssertEqual(Analysis.healthScore(nets, conn: conn), c.score, "第 \(i) 组健康分")
      XCTAssertEqual(Analysis.rivals(nets).map(\.id), c.rivals, "第 \(i) 组影响排名")
      let h = Analysis.linkHealth(c.link.map { LinkSample(ms: $0.ms, scan: $0.scan) }, nets, rssi: conn.rssi)
      XCTAssertEqual([h.state.rawValue, h.title, h.text], [c.health.state, c.health.title, c.health.text], "第 \(i) 组延迟结论")
      XCTAssertEqual([h.slow, h.count], [c.health.slow, c.health.count])
      XCTAssertEqual(h.base ?? -1, c.health.base ?? -1, accuracy: 1e-9)
    }
  }

  /// 真机实测的一段：平时 3 ms，扫描时冲到 103 ms，另有一阵 8–15 ms 的变慢
  func testLinkHealthIgnoresOwnScans() {
    let calm = Array(repeating: LinkSample(ms: 3.2), count: 30)
    XCTAssertEqual(Analysis.linkHealth(calm + Array(repeating: LinkSample(ms: 103, scan: true), count: 10), [], rssi: -59).state, .steady)
    let burst = [12.9, 12.0, 7.6, 14.8, 12.5, 11.0, 9.8, 11.3].map { LinkSample(ms: $0) }
    XCTAssertEqual(Analysis.linkHealth(calm + burst, [], rssi: -59).state, .flaky)
    XCTAssertEqual(Analysis.linkHealth(Array(repeating: LinkSample(ms: nil), count: 20), [], rssi: -59).state, .unreachable)
  }
}
