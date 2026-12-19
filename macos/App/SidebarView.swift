import Charts
import SwiftUI

struct SidebarView: View {
  @Environment(ScanStore.self) private var store
  @Environment(ViewOptions.self) private var options

  var body: some View {
    let s = store.state
    ScrollView {
      VStack(alignment: .leading, spacing: 22) {
        section("当前连接") {
          if let me = s.me { connection(me, s) } else if s.lastScan != nil { VerdictRow(verdict: s.verdict) }
        }
        if s.me != nil { section("到路由器的延迟") { link } }
        section("谁可能在影响你") {
          if s.interfering.isEmpty {
            Text(s.me == nil ? "—" : "没有，你的信道很干净").foregroundStyle(.secondary)
          }
          ForEach(s.interfering.prefix(5)) { n in
            Button { options.selection = n.id } label: { row(n) }.buttonStyle(.plain)
          }
        }
        if let me = s.me, !s.blocks.isEmpty {
          section("\(me.band.name) 各信道有多挤") {
            ForEach(s.blocks) { blockRow($0) }
            if let advice = Analysis.advice(s.blocks, me: me) { Text(advice).font(.callout).foregroundStyle(.secondary).lineLimit(nil).fixedSize(horizontal: false, vertical: true).padding(.top, 2) }
          }
        }
      }
      .padding(18)
      .frame(maxWidth: .infinity, alignment: .topLeading)
    }
    .contentShape(Rectangle())
    .onTapGesture { options.selection = nil } // 点空白处关掉详情
    .scrollIndicators(.never)
    .scrollBounceBehavior(.basedOnSize)
    .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
    .glassCard(cornerRadius: 20)
  }

  private func section(_ title: String, @ViewBuilder content: () -> some View) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(title).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
      content()
    }
  }

  @ViewBuilder private func connection(_ me: Network, _ s: WiFiState) -> some View {
    let tint: Color = s.score >= 75 ? .green : s.score >= 50 ? .orange : .red
    HStack(spacing: 12) {
      Gauge(value: Double(s.score), in: 0...100) { Text("健康分") } currentValueLabel: { Text("\(s.score)") }
        .gaugeStyle(.accessoryCircularCapacity)
        .tint(tint)
        .help("健康分：由信噪比和干扰算出，满分 100")
      VStack(alignment: .leading, spacing: 3) {
        Text(me.ssid).font(.headline).lineLimit(1).truncationMode(.middle)
        Text("信道 \(me.ch) · \(me.width) MHz").font(.callout).foregroundStyle(.secondary)
        Text([me.phy, me.sec].filter { !$0.isEmpty }.joined(separator: " · ")).font(.callout).foregroundStyle(.secondary)
      }
    }
    .padding(.vertical, 2)
    if s.lastScan != nil { VerdictRow(verdict: s.verdict) }
    Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 8) {
      GridRow { stat("信号强度", s.conn.rssi, "dBm"); stat("信噪比", s.conn.snr, "dB") }
      GridRow { stat("协商速率", s.conn.rate, "Mbps"); stat("环境噪声", s.conn.noise, "dBm") }
    }
    SignalChart(samples: store.signal).frame(height: 64)
  }

  @ViewBuilder private var link: some View {
    let h = store.health, tint: Color = h.state == .steady ? .green : h.state == .flaky ? .orange : h.state == .bad ? .red : .secondary
    if store.linkBlocked {
      Text("要测延迟，请允许 NetScan 访问本地网络。").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      Button("打开系统设置") { NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork")!) }
    } else {
      HStack(alignment: .firstTextBaseline, spacing: 3) {
        if let ms = store.link.last(where: { !$0.sample.scan && $0.sample.ms != nil })?.sample.ms {
          Text(ms, format: .number.precision(.fractionLength(ms < 10 ? 1 : 0))).font(.system(.title3, design: .rounded).weight(.semibold)).monospacedDigit()
          Text("ms").font(.caption).foregroundStyle(.secondary)
        }
        Spacer()
        Text(h.title).font(.callout.weight(.semibold)).foregroundStyle(tint)
      }
      .help("每秒测一次。自己扫描时的读数不算在内")
      LinkChart(points: store.link).frame(height: 52)
      if !h.text.isEmpty { Text(h.text).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
    }
  }

  private func stat(_ title: String, _ value: Int, _ unit: String) -> some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(title).font(.caption).foregroundStyle(.secondary)
      HStack(alignment: .firstTextBaseline, spacing: 3) {
        Text("\(value)").font(.system(.title3, design: .rounded).weight(.semibold)).monospacedDigit()
        Text(unit).font(.caption).foregroundStyle(.secondary)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func row(_ n: Network) -> some View {
    VStack(spacing: 4) {
      HStack {
        Text(n.ssid).lineLimit(1)
        Spacer()
        Text("\(n.rssi) dBm").foregroundStyle(.secondary).monospacedDigit()
        Text("影响\(n.impact.word)").foregroundStyle(n.impact == .high ? Color.interference : n.impact == .medium ? .orange : .secondary)
      }
      .font(.callout)
      ProgressView(value: min(1, n.score)).tint(.interference)
    }
    .contentShape(Rectangle())
    .help("条越长，可能的影响越大（按信号强弱和重叠推算）\n\(n.how?.text ?? "")")
  }

  /// ProgressView 和 Gauge 的中性色会被系统混得比底槽还暗，看不出长短，所以这里自己画
  private func loadBar(_ value: Double, _ color: Color) -> some View {
    Capsule().fill(.quaternary).frame(height: 6).overlay {
      GeometryReader { g in Capsule().fill(color).frame(width: g.size.width * min(1, max(0.03, value))) }
    }
    .accessibilityElement()
    .accessibilityValue("\(Int((value * 100).rounded()))%")
  }

  private func blockRow(_ b: Analysis.Block) -> some View {
    HStack(spacing: 8) {
      Text(b.label).fontWeight(b.isCurrent ? .semibold : .regular).monospacedDigit().frame(width: 62, alignment: .leading)
      loadBar(b.load, b.isCurrent ? .mine : b.isBest ? .green : Color(red: 0.72, green: 0.75, blue: 0.8))
      Text(b.isCurrent ? "你在这" : b.isBest ? "推荐" : b.dfs ? "DFS" : "可用")
        .font(.caption.weight(.medium))
        .foregroundStyle(b.isCurrent ? Color.mine : b.isBest ? .green : .secondary)
        .frame(width: 42, alignment: .trailing)
    }
    .font(.callout)
  }
}

/// 一句话结论：现在好不好，要不要动
private struct VerdictRow: View {
  let verdict: Analysis.Verdict

  var body: some View {
    let tint: Color = verdict.level == .good ? .green : verdict.level == .warn ? .orange : .red
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Image(systemName: verdict.level == .good ? "checkmark.circle.fill" : "exclamationmark.circle.fill").foregroundStyle(tint)
      VStack(alignment: .leading, spacing: 2) {
        Text(verdict.title).fontWeight(.semibold)
        if !verdict.text.isEmpty { Text(verdict.text).font(.callout).foregroundStyle(.secondary) }
      }
      .fixedSize(horizontal: false, vertical: true)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 11)
    .padding(.vertical, 9)
    .glassTile()
    .accessibilityElement(children: .combine)
  }
}

/// 最近 60 秒的信号。纵轴至少跨 20 dB：一两个 dB 的正常抖动看起来就该是平的
private struct SignalChart: View {
  let samples: [ScanStore.Sample]

  var body: some View {
    let values = samples.map(\.rssi), lo = values.min() ?? -60, hi = values.max() ?? -60
    let pad = max(4, (20 - (hi - lo)) / 2), floor = lo - pad, top = hi + pad
    let now = samples.last?.time ?? .now
    Chart(samples) {
      AreaMark(x: .value("时间", $0.time), yStart: .value("底", floor), yEnd: .value("信号", $0.rssi)).foregroundStyle(Color.mine.opacity(0.15))
      LineMark(x: .value("时间", $0.time), y: .value("信号", $0.rssi)).foregroundStyle(Color.mine)
    }
    .chartXScale(domain: now.addingTimeInterval(-60)...now)
    .chartYScale(domain: floor...top)
    .chartXAxis(.hidden)
    .chartYAxis {
      AxisMarks(position: .trailing, values: [floor, top]) { AxisGridLine(); AxisValueLabel() }
    }
    .chartPlotStyle { $0.clipped() } // 刚滑出 60 秒的那一点别画到框外
    .accessibilityLabel("最近 60 秒信号强度")
  }
}

/// 最近 60 秒到路由器的延迟：柱子突然变高就是那一下变慢了，红色是没有回来
private struct LinkChart: View {
  let points: [ScanStore.LinkPoint]

  var body: some View {
    let valid = points.filter { !$0.sample.scan }, now = points.last?.time ?? .now
    let top = max(15, (valid.suffix(60).compactMap(\.sample.ms).max() ?? 0) * 1.1)
    Chart(valid) { p in
      BarMark(x: .value("时间", p.time), y: .value("延迟", p.sample.ms ?? top), width: 2.5)
        .foregroundStyle(p.sample.ms == nil ? Color.interference : .mine)
    }
    .chartXScale(domain: now.addingTimeInterval(-60)...now)
    .chartYScale(domain: 0...top)
    .chartXAxis(.hidden)
    .chartYAxis { AxisMarks(position: .trailing, values: [0, top]) { AxisGridLine(); AxisValueLabel(format: FloatingPointFormatStyle<Double>.number.precision(.fractionLength(0))) } }
    .chartPlotStyle { $0.clipped() }
    .accessibilityLabel("最近 60 秒到路由器的延迟")
  }
}
