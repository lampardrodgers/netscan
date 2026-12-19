import SwiftUI

struct NetworkListView: View {
  @Environment(ScanStore.self) private var store
  @Environment(ViewOptions.self) private var options
  @State private var sort = [KeyPathComparator(\Network.rssi, order: .reverse)]

  var body: some View {
    @Bindable var options = options
    let rows = rows
    VStack(spacing: 0) {
      VStack(spacing: 8) {
        NoticeBar()
        tiles
      }
      .padding(14)
      .contentShape(Rectangle())
      .onTapGesture { options.selection = nil }
      Table(rows, selection: $options.selection, sortOrder: $sort) {
        TableColumn("网络", value: \.ssid) { n in
          HStack(spacing: 8) {
            Circle().fill(n.color).frame(width: 8, height: 8)
            Text(n.ssid)
          }
        }
        .width(min: 130, ideal: 160)
        TableColumn("频段", value: \.band.rawValue) { Text($0.band.name) }.width(58)
        TableColumn("信道", value: \.ch) { Text("\($0.ch)").monospacedDigit() }.width(44)
        TableColumn("带宽", value: \.width) { Text("\($0.width) MHz").monospacedDigit() }.width(64)
        TableColumn("强度", value: \.rssi) { n in
          HStack(spacing: 8) {
            ProgressView(value: Analysis.norm(n.rssi)).tint(n.color).frame(width: 56)
            Text("\(n.rssi) dBm · \(n.quality.word)").monospacedDigit()
          }
        }
        .width(min: 160, ideal: 165)
        TableColumn("接入设备", value: \.sta, comparator: MissingLast()) { n in
          Text(n.sta.map { "\($0) 台" + (n.util.map { " · 占用 \($0)%" } ?? "") } ?? "—").foregroundStyle(n.sta == nil ? .tertiary : .primary)
        }
        .width(min: 64, ideal: 104)
        TableColumn("协议", value: \.phy).width(min: 50, ideal: 56)
        TableColumn("加密", value: \.sec) { Text($0.sec).foregroundStyle($0.isOpen ? .orange : .primary) }.width(min: 60, ideal: 80)
        TableColumn("关系", value: \.role.order) { Text($0.role.label) }.width(min: 54, ideal: 58)
      }
      .scrollContentBackground(.hidden)
      .alternatingRowBackgrounds(.disabled)
      .overlay { if rows.isEmpty && !options.search.isEmpty { ContentUnavailableView.search(text: options.search) } }
    }
    .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
    .glassCard(cornerRadius: 20)
  }

  private var rows: [Network] {
    let q = options.search.trimmingCharacters(in: .whitespaces)
    return store.state.networks
      .filter { n in options.shows(n) && (q.isEmpty || n.ssid.localizedCaseInsensitiveContains(q) || n.bssid.localizedCaseInsensitiveContains(q) || "\(n.ch)" == q) }
      .sorted(using: sort)
  }

  /// 这几个数是针对整个环境的，不跟随频段筛选：筛 2.4G 时若显示“抢信道 0 个”会误导人
  private var tiles: some View {
    let s = store.state, best = s.blocks.first(where: \.isBest), cur = s.blocks.first(where: \.isCurrent)
    let n = s.interfering.count, open = s.networks.filter(\.isOpen).count
    return HStack(spacing: 10) {
      tile("信号 / 信噪比", s.me == nil ? "--" : "\(s.conn.rssi) dBm / \(s.conn.snr) dB", s.me == nil ? "未连接" : "\(Quality(rssi: s.conn.rssi).word) · \(s.conn.rate) Mbps")
      tile("抢信道的网络", "\(n) 个", n > 0 ? "表格里“关系”一列标了出来" : "信道干净", n > 0 ? .red : .green)
      if let best, let cur {
        tile("建议信道", best == cur ? "保持不变" : best.label, best == cur ? "没有明显更空的" : "干扰少约 \(Analysis.gain(from: cur, to: best))%", .green)
      }
      tile("安全提示", open > 0 ? "\(open) 个开放网络" : "无", open > 0 ? "附近有未加密网络，不要连接" : "附近没有未加密网络", open > 0 ? .orange : .primary)
    }
    .fixedSize(horizontal: false, vertical: true)
  }

  private func tile(_ title: String, _ value: String, _ note: String, _ color: Color = .primary) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(title).font(.callout).foregroundStyle(.secondary)
      Text(value).font(.system(.title3, design: .rounded).weight(.semibold)).foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.8)
      Text(note).font(.caption).foregroundStyle(.secondary).lineLimit(1)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    .padding(.horizontal, 14)
    .padding(.vertical, 10)
    .glassTile()
  }
}

/// 工具栏里的搜索框。不用 .searchable：它固定占最右边，会把其他按钮挤走，和别的页面对不齐
struct SearchField: NSViewRepresentable {
  @Binding var text: String

  func makeNSView(context: Context) -> NSSearchField {
    let f = Field()
    f.placeholderString = "搜索网络"
    f.delegate = context.coordinator
    return f
  }
  func updateNSView(_ f: NSSearchField, context: Context) {
    context.coordinator.text = $text
    if f.stringValue != text { f.stringValue = text }
  }
  func makeCoordinator() -> Coordinator { Coordinator(text: $text) }

  final class Coordinator: NSObject, NSSearchFieldDelegate {
    var text: Binding<String>
    init(text: Binding<String>) { self.text = text }
    func controlTextDidChange(_ n: Notification) { if let f = n.object as? NSSearchField { text.wrappedValue = f.stringValue } }
  }

  private final class Field: NSSearchField {
    override func performKeyEquivalent(with e: NSEvent) -> Bool { // ⌘F 直接开始搜索
      guard e.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command, e.charactersIgnoringModifiers == "f" else { return super.performKeyEquivalent(with: e) }
      return window?.makeFirstResponder(self) ?? false
    }
  }
}

/// 没有数据的不管升序降序都排最后
struct MissingLast: SortComparator {
  var order: SortOrder = .forward
  func compare(_ a: Int?, _ b: Int?) -> ComparisonResult {
    switch (a, b) {
    case (nil, nil): .orderedSame
    case (nil, _): .orderedDescending
    case (_, nil): .orderedAscending
    case let (a?, b?): a == b ? .orderedSame : (a < b) == (order == .forward) ? .orderedAscending : .orderedDescending
    }
  }
}
