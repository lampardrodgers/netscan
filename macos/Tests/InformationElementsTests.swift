import XCTest

final class InformationElementsTests: XCTestCase {
  func testParse() {
    // SSID "ab"、BSS Load（5 台，50%）、HT Operation（信道 11，副信道在下方）
    let ie = InformationElements(Data([0, 2, 0x61, 0x62, 11, 5, 5, 0, 128, 0, 0, 61, 3, 11, 0x07, 0]))
    XCTAssertEqual(ie.bssLoad?.stations, 5)
    XCTAssertEqual(ie.bssLoad?.utilization, 50)
    XCTAssertEqual(ie.secondaryOffset, -1)
  }
  func testTruncatedDataIsIgnored() {
    XCTAssertNil(InformationElements(Data([11, 200, 1, 2])).bssLoad)
    XCTAssertNil(InformationElements(Data([61])).secondaryOffset)
    XCTAssertNil(InformationElements(nil).bssLoad)
  }
}
