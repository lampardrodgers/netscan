import SwiftUI

struct ContentView: View {
  let scene: SceneController
  @Environment(ScanStore.self) private var store
  @Environment(ViewOptions.self) private var options

  var body: some View {
    let list = options.mode == .list
    ZStack {
      WindowBackdrop()
      // 列表模式下画面留着不销毁（已暂停渲染），切回来是即时的
      SceneView(controller: scene).opacity(list ? 0 : 1).allowsHitTesting(!list)
    }
    .ignoresSafeArea()
    // 用 overlay 叠浮层：里面会换行的文字不参与窗口尺寸计算，否则会把内容撑到标题栏下面
    .overlay {
      HStack(spacing: Self.gap) {
        if options.showsSidebar {
          SidebarView().frame(width: Self.sidebarWidth).transition(.move(edge: .leading).combined(with: .opacity))
        }
        VStack(spacing: 10) {
          if list { NetworkListView() } else { NoticeBar(); Spacer(minLength: 0) }
          if let selected {
            DetailCard(network: selected) { options.selection = nil }
              .transition(.move(edge: .bottom).combined(with: .opacity))
          } else if !list { SceneLegend() }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
      }
      .padding([.horizontal, .bottom], Self.gap)
      .padding(.top, 4)
    }
    .overlay {
      if store.state.lastScan == nil && store.error == nil { ProgressView("正在扫描周围的 WiFi…").controlSize(.large).padding(24).glassCard(cornerRadius: 20) }
    }
    .animation(.spring(duration: 0.38, bounce: 0.18), value: selected?.id)
    .animation(.spring(duration: 0.35, bounce: 0.1), value: options.showsSidebar)
    .onChange(of: store.state.bands) { _, bands in
      if let b = options.band, !bands.contains(b) { options.band = nil } // 正在看的频段没有了，回到全部频段
    }
    .toolbar { toolbar }
    .toolbarBackground(.hidden, for: .windowToolbar)
    .navigationTitle("NetScan")
    .navigationSubtitle(subtitle)
    .frame(minWidth: 1000, minHeight: 640)
  }

  static let gap: CGFloat = 12, sidebarWidth: CGFloat = 272

  private var selected: Network? { options.selection.flatMap { id in store.state.networks.first { $0.id == id } } }

  private var subtitle: String {
    let n = store.state.networks.filter(options.shows).count
    return (store.isDemo ? "演示数据" : store.error != nil ? "扫描中断" : "实时扫描") + " · \(n) 个网络"
  }

  @ToolbarContentBuilder private var toolbar: some ToolbarContent {
    @Bindable var options = options
    ToolbarItem(placement: .navigation) {
      Button("侧边栏", systemImage: "sidebar.left") { options.showsSidebar.toggle() }.help("显示或隐藏侧边栏")
    }
    ToolbarItem(placement: .principal) {
      Picker("视图", selection: $options.mode) { ForEach(ViewOptions.Mode.allCases) { Text($0.title).tag($0) } }
        .pickerStyle(.segmented)
        .fixedSize()
    }
    if options.mode == .list {
      ToolbarItem(placement: .primaryAction) { SearchField(text: $options.search).frame(width: 130) } // 再宽的话，窗口最窄时会把中间的页面切换挤歪
    }
    ToolbarItemGroup(placement: .primaryAction) {
      Picker("频段", selection: $options.band) {
        Text("全部频段").tag(Band?.none)
        ForEach(store.state.bands) { Text($0.name).tag(Band?.some($0)) }
      }
      .fixedSize()
      .help("只看某个频段")
      Toggle("只看抢信道", systemImage: "exclamationmark.triangle", isOn: $options.onlyInterfering)
        .help("只显示和你抢信道的网络")
      Menu("显示选项", systemImage: "slider.horizontal.3") {
        Picker("网络名标签", selection: $options.labels) { ForEach(ViewOptions.Labels.allCases) { Text($0.title).tag($0) } }
          .pickerStyle(.inline)
        Picker("频谱画法", selection: $options.look) { ForEach(ViewOptions.Look.allCases) { Text($0.title).tag($0) } }
          .pickerStyle(.inline)
          .disabled(options.mode != .spectrum)
        Toggle("各频段排成两排", isOn: $options.twoRows).disabled(!options.mode.hasRows)
        Button("重置视角", systemImage: "arrow.counterclockwise") { scene.resetCamera() }.disabled(options.mode == .list)
      }
      .help("标签、频谱画法、排列和视角")
      Button("帮助", systemImage: "questionmark.circle") { options.showsHelp.toggle() }
        .help("帮助")
        .popover(isPresented: $options.showsHelp, arrowEdge: .bottom) { HelpView() }
    }
  }
}

/// 帮助：说明哪些数据是真实的，并能打开干扰演示
private struct HelpView: View {
  @Environment(ScanStore.self) private var store
  @Environment(ViewOptions.self) private var options

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text("哪些数据是真实的").font(.headline)
      Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 12, verticalSpacing: 8) {
        row("实测", "网络、信号强度、到路由器的延迟")
        row("推算", "谁可能在影响你、各信道有多挤")
        row("模拟", "下面的干扰演示：同信道的网络怎么排队、撞车")
      }
      Button {
        options.showsHelp = false
        options.setAir(!options.showsAir, me: store.state.me)
      } label: {
        Text(options.showsAir ? "停止演示" : "演示干扰原理（模拟）").frame(maxWidth: .infinity)
      }
      .controlSize(.large)
    }
    .padding(18)
    .frame(width: 340)
  }

  private func row(_ kind: String, _ text: String) -> some View {
    GridRow {
      Text(kind).fontWeight(.semibold)
      Text(text).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

/// 画面底部的图例和说明
private struct SceneLegend: View {
  @Environment(ScanStore.self) private var store
  @Environment(ViewOptions.self) private var options

  var body: some View {
    HStack(spacing: 14) {
      key("我的网络", .mine)
      key("抢信道", .interference)
      ForEach(store.state.bands) { key($0.name, $0.color) }
      Text(options.mode.hint).foregroundStyle(.secondary).lineLimit(1)
    }
    .font(.callout)
    .padding(.horizontal, 16)
    .padding(.vertical, 7)
    .glassCard(cornerRadius: 16)
    .allowsHitTesting(false)
  }

  private func key(_ title: String, _ color: Color) -> some View {
    HStack(spacing: 5) {
      Circle().fill(color).frame(width: 8, height: 8)
      Text(title)
    }
    .fixedSize()
  }
}

/// 出错、缺授权时的提示，取最要紧的一条
struct NoticeBar: View {
  @Environment(ScanStore.self) private var store

  var body: some View {
    if let error = store.error {
      bar(error)
    } else if !store.isDemo {
      switch store.permission {
      case .denied:
        bar("没有定位权限，读不到网络名称", action: "打开系统设置") {
          NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices")!)
        }
      case .undetermined:
        bar("请在系统弹窗里允许定位，才能显示网络名称（不会读取或上传你的位置）")
      case .granted:
        if store.needsRelaunch { bar("已授权，重新打开 NetScan 后会显示网络名称", action: "重新打开", perform: relaunch) }
      }
    }
  }

  private func bar(_ text: String, action: String? = nil, perform: @escaping () -> Void = {}) -> some View {
    HStack(spacing: 10) {
      Text(text).foregroundStyle(.orange)
      if let action { Button(action, action: perform).controlSize(.small) }
    }
    .font(.callout.weight(.medium))
    .padding(.horizontal, 14)
    .padding(.vertical, 6)
    .glassCard(cornerRadius: 15)
  }

  private func relaunch() {
    let c = NSWorkspace.OpenConfiguration()
    c.createsNewApplicationInstance = true
    NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: c) { _, error in
      if error == nil { DispatchQueue.main.async { NSApp.terminate(nil) } }
    }
  }
}

extension Color {
  // 和三维画面里的颜色一致
  static let mine = Color(red: 0x64 / 255, green: 0xd2 / 255, blue: 1)
  static let interference = Color(red: 1, green: 0x45 / 255, blue: 0x3a / 255)
}
extension Band {
  var color: Color {
    switch self {
    case .g24: Color(red: 0xbf / 255, green: 0x5a / 255, blue: 0xf2 / 255)
    case .g5: Color(red: 0x40 / 255, green: 0x9c / 255, blue: 1)
    case .g6: Color(red: 0x30 / 255, green: 0xd1 / 255, blue: 0x58 / 255)
    }
  }
}
extension Network {
  var color: Color {
    switch role {
    case .mine, .sibling: .mine
    case .interfering: .interference
    case .other: band.color
    }
  }
}
