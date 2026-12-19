import SwiftUI

@main
struct NetScanApp: App {
  @NSApplicationDelegateAdaptor private var delegate: AppDelegate
  @State private var store: ScanStore
  @State private var options: ViewOptions
  @State private var scene: SceneController

  init() {
    UserDefaults.standard.register(defaults: ["scanInterval": 8.0])
    let store = ScanStore(demo: UserDefaults.standard.bool(forKey: "demo")) // 启动参数 -demo YES 可直接看演示数据
    let options = ViewOptions()
    if let m = UserDefaults.standard.string(forKey: "mode").flatMap(ViewOptions.Mode.init) { options.mode = m }
    if UserDefaults.standard.bool(forKey: "air") { options.setAir(true, me: nil) } // 启动参数 -air YES 直接打开干扰演示
    _store = State(initialValue: store)
    _options = State(initialValue: options)
    _scene = State(initialValue: SceneController(store: store, options: options))
  }

  var body: some Scene {
    Window("NetScan", id: "main") {
      ContentView(scene: scene)
        .environment(store)
        .environment(options)
        .preferredColorScheme(.dark)
        .task { store.start() }
    }
    .defaultSize(width: 1280, height: 800)
    .windowToolbarStyle(.unified)
    .commands {
      CommandGroup(replacing: .newItem) {}
      CommandGroup(before: .toolbar) {
        ForEach(Array(ViewOptions.Mode.allCases.enumerated()), id: \.element) { i, mode in
          Button(mode.title) { options.mode = mode }.keyboardShortcut(KeyEquivalent(Character("\(i + 1)")))
        }
        Divider()
        Button(options.showsSidebar ? "隐藏侧边栏" : "显示侧边栏") { options.showsSidebar.toggle() }.keyboardShortcut("s", modifiers: [.command, .control])
        Button("重置视角") { scene.resetCamera() }.keyboardShortcut("0").disabled(options.mode == .list)
        Button("立即扫描") { store.scanNow() }.keyboardShortcut("r")
        Toggle("演示数据", isOn: Binding(get: { store.isDemo }, set: { store.setDemo($0); options.selection = nil }))
        Divider()
      }
      CommandGroup(replacing: .help) {
        Button("NetScan 帮助") { options.showsHelp = true }
        Button(options.showsAir ? "停止干扰演示" : "演示干扰原理（模拟）") { options.setAir(!options.showsAir, me: store.state.me) }
      }
    }

    Settings { SettingsView().environment(options).preferredColorScheme(.dark) }
  }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

struct SettingsView: View {
  @Environment(ViewOptions.self) private var options
  @AppStorage("scanInterval") private var interval = 8.0

  var body: some View {
    @Bindable var options = options
    Form {
      Picker("扫描间隔", selection: $interval) {
        Text("5 秒").tag(5.0)
        Text("8 秒").tag(8.0)
        Text("15 秒").tag(15.0)
        Text("30 秒").tag(30.0)
      }
      Picker("网络名标签", selection: $options.labels) { ForEach(ViewOptions.Labels.allCases) { Text($0.title).tag($0) } }
      Text("扫描越频繁，列表越新，但扫描期间网卡会短暂离开当前信道，可能让网速有轻微波动。")
        .font(.callout).foregroundStyle(.secondary)
    }
    .formStyle(.grouped)
    .frame(width: 420)
    .fixedSize()
  }
}
