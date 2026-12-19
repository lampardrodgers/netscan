import XCTest

private struct Fixture: Decodable {
  struct AP: Decodable {
    var id, ssid, bssid: String
    var named: Bool
    var band: Band
    var ch, w, f, rssi: Int
    var sec40: Int?
    var role: Role
    var overlap, weight: Double
    var onPrimary, shadow: Bool
  }
  struct Block: Decodable { var label: String; var f, w: Int; var dfs, current, best: Bool; var raw: Double }
  struct Verdict: Decodable { var level, title, text: String }
  struct Conn: Decodable { var rssi, noise: Int }
  var country: String?
  var conn: Conn
  var aps: [AP]
  var blocks: [Block]
  var verdict: Verdict
  var score: Int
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
                freq: Analysis.centerFrequency(a.band, ch: a.ch, width: a.w, sec40: a.sec40), rssi: a.rssi)
      }
      Analysis.assignRoles(&nets, me: "me")
      for (n, a) in zip(nets, c.aps) {
        XCTAssertEqual(n.freq, a.f, "第 \(i) 组 \(a.id) 中心频率")
        XCTAssertEqual(n.role, a.role, "第 \(i) 组 \(a.id) 关系")
        XCTAssertEqual(n.overlap, a.overlap, accuracy: 1e-9)
        XCTAssertEqual(n.weight, a.weight, accuracy: 1e-9)
        XCTAssertEqual(n.onPrimary, a.onPrimary)
        XCTAssertEqual(n.shadow, a.shadow)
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
    }
  }
}
