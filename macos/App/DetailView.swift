import SwiftUI

/// 点选网络后从底部弹出的卡片。关闭按钮、Esc、点别的地方都能关
struct DetailCard: View {
  let network: Network
  let close: () -> Void
  @Environment(ScanStore.self) private var store

  var body: some View {
    let n = network
    HStack(alignment: .center, spacing: 22) {
      VStack(alignment: .leading, spacing: 5) {
        HStack(spacing: 8) {
          Circle().fill(n.color).frame(width: 10, height: 10).shadow(color: n.color, radius: 5)
          Text(n.ssid).font(.title3.weight(.semibold)).lineLimit(1).truncationMode(.middle).help(n.ssid)
        }
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          Text("\(n.rssi)").font(.system(size: 34, weight: .semibold, design: .rounded)).monospacedDigit().contentTransition(.numericText())
          Text("dBm · \(n.quality.word)").foregroundStyle(.secondary)
        }
        ProgressView(value: Analysis.norm(n.rssi)).tint(n.color)
        Text(relation).font(.callout).foregroundStyle(.secondary).lineLimit(2)
      }
      .frame(width: 210, alignment: .leading)
      Divider().frame(height: 96)
      LazyVGrid(columns: [GridItem(.adaptive(minimum: 118), spacing: 14, alignment: .leading)], alignment: .leading, spacing: 12) {
        ForEach(facts, id: \.name) { f in
          VStack(alignment: .leading, spacing: 2) {
            Text(f.name).font(.caption).foregroundStyle(.secondary)
            Text(f.value).font(.body.weight(.medium)).foregroundStyle(f.warn ? .orange : .primary).lineLimit(1).minimumScaleFactor(0.7).textSelection(.enabled)
          }
        }
      }
    }
    .padding(.vertical, 16)
    .padding(.leading, 20)
    .padding(.trailing, 46)
    .frame(maxWidth: 860)
    .contentShape(Rectangle()) // 点卡片自己不算“点别处”
    .glassCard(cornerRadius: 22)
    .overlay(alignment: .topTrailing) {
      Button("关闭", systemImage: "xmark", action: close)
        .labelStyle(.iconOnly)
        .font(.system(size: 11, weight: .bold))
        .foregroundStyle(.secondary)
        .frame(width: 26, height: 26)
        .background(.white.opacity(0.10), in: Circle())
        .contentShape(Circle())
        .buttonStyle(.plain)
        .keyboardShortcut(.cancelAction)
        .help("关闭（Esc）")
        .padding(12)
    }
  }

  private struct Fact { let name, value: String; var warn = false }

  private var facts: [Fact] {
    let n = network
    var f = [
      Fact(name: "频段 / 信道", value: "\(n.band.name) · \(n.ch)"),
      Fact(name: "带宽", value: "\(n.width) MHz"),
      Fact(name: "协议", value: n.phy.isEmpty ? "未知" : n.phy),
      Fact(name: "加密", value: n.sec, warn: n.isOpen),
    ]
    if let how = n.how {
      f.append(Fact(name: "对你的影响", value: "可能\(n.impact.word)", warn: n.impact == .high))
      f.append(Fact(name: "怎么影响", value: how.short))
    }
    if !n.kind.isEmpty { f.append(Fact(name: "设备类型", value: n.kind)) }
    if let sta = n.sta { f.append(Fact(name: "接入设备", value: "\(sta) 台")) }
    if let util = n.util { f.append(Fact(name: "信道占用", value: "\(util)%", warn: util >= 50)) }
    if !n.bssid.isEmpty { f.append(Fact(name: "BSSID", value: n.bssid)) }
    let shadows = n.role == .mine ? store.state.networks.filter(\.shadow).count : 0
    if shadows > 0 { f.append(Fact(name: "同机隐藏", value: "\(shadows) 个，已并入")) }
    return f
  }

  private var relation: String {
    switch network.role {
    case .mine: store.state.isGuess ? "当前连接（按信道推测）" : "当前连接"
    case .interfering: "在抢你的信道 · 占了你 \(max(1, Int((network.overlap * 100).rounded())))% 的带宽\(network.onPrimary ? "，压在主信道上" : "")"
    case .sibling: "你的路由器发出的另一个网络，不算干扰"
    case .other: store.state.me == nil ? "你还没有连上 WiFi" : "和你的信道不重叠，互不影响"
    }
  }
}
