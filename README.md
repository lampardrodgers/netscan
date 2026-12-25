# NetScan

**3D 可视化的 WiFi 环境扫描工具**——看清周围有哪些网络、谁在抢你的信道、该换到哪个信道。

有两种用法：

- **macOS App**（`macos/`）：SwiftUI 原生界面 + 内嵌三维画面，扫描、授权都在 App 内完成，不需要 Node 服务。
- **网页版**：Node.js 本地服务 + macOS 扫描代理，同一局域网里的手机、平板也能打开看。

两者共用同一套三维画面（`src/`），信道与干扰算法规则一致。

## 核心功能

- **5 种视图模式**
  - **强度**：按信号强弱直观展示周围接入点。
  - **拥堵**：按频段（2.4G / 5G / 6G）与信道展开，快速识别同频/邻频重叠。
  - **星图**：三维空间中的周围网络分布与信号强弱。
  - **频谱**：随时间演变的频谱历史瀑布图。
  - **列表**：可排序的完整网络清单（SSID、频段、信道、带宽、强度、接入设备数、协议、加密方式、干扰关系）。
- **一句话诊断与换信道建议**
  - 自动评估当前连接健康分，实时监控信号强度（RSSI）、信噪比（SNR）、协商速率、环境噪声及近 30 秒信号趋势。
  - 列出与当前网络抢信道的干扰源，统计各信道拥挤度，给出更空闲的信道建议。
  - 解析路由器信标中的 BSS Load（IE 11），展示路由器广播的接入设备数（视路由器支持情况）。
- **谁在影响你**
  - 每秒测一次到路由器的延迟，判断现在有没有受到影响；自己扫描时的读数会排除。这一项是实测。
  - 按可能的影响大小给抢信道的网络排名。这一项是推算。
  - 想了解干扰是怎么发生的，可以打开模拟演示：App 点窗口右上角的「?」，网页版在底部「帮助」里。演示里谁在发、谁撞车都是模拟的，不是抓包得到的真实数据。
- **灵活筛选与交互**
  - 按频段（全部 / 2.4G / 5G / 6G）筛选、仅看抢信道网络、双排显示、标签显示模式切换。
  - 频谱有三种画法可选：柔光（默认）、炫光、线条。周围网络很多、挤成一团时，线条看得最清楚。
  - 默认监听 `0.0.0.0:8211`，同一局域网内的手机或平板可直接打开查看。
- **模拟数据模式**
  - 当扫描代理不可用或非 macOS 环境时自动退回模拟数据，也可在地址后加 `?demo` 强制进入演示模式。

## 环境要求

- **Node.js**（推荐 v18+）
- **实时扫描**：macOS 13.0+，且已安装 Xcode Command Line Tools（提供 `swiftc` 与 `codesign`）
- **演示模式**：任意操作系统均可运行

## macOS App

需要 macOS 14 或更高版本，编译需要 Xcode 16 或更高版本。

```bash
# 安装 three.js（打包时会复制进 App）
npm install

# 用 Xcode 打开，选 NetScan 直接运行
open macos/NetScan.xcodeproj
```

也可以在命令行编译和测试：

```bash
cd macos
xcodebuild -project NetScan.xcodeproj -scheme NetScan -configuration Release -derivedDataPath build build
xcodebuild -project NetScan.xcodeproj -scheme NetScan -derivedDataPath build test
```

- 整窗毛玻璃，三维画面铺满窗口，面板浮在上面。点任意网络，详情从底部弹出；点关闭按钮、点别的地方或按 `Esc` 都能关掉。
- 首次启动会请求定位权限，允许后才能显示网络名称。
- 首次测延迟时系统会询问是否允许访问本地网络，NetScan 只和你的路由器通信。不允许也能用，只是看不到延迟。
- 默认使用本地临时签名，每次改代码重编后要重新授权；在 `macos/Config/` 新建 `Signing.local.xcconfig` 写上自己的证书即可一直保留授权，写法见 `Signing.xcconfig`。
- 快捷键：`⌘1`–`⌘5` 切换视图，`⌘0` 重置视角，`⌘R` 立即扫描，`⌃⌘S` 显示或隐藏侧边栏；“显示”菜单里可以切到演示数据。
- 改了 `src/data.js` 的算法，要同步改 `macos/Core/Analysis.swift`，再运行 `node macos/scripts/make-fixtures.mjs` 更新对照数据并跑测试。

## 网页版快速开始

```bash
# 1. 安装依赖
npm install

# 2. 编译 macOS 扫描代理（生成 agent/NetScanAgent.app）
npm run build:agent

# 3. 启动本地服务
npm start
```

启动后在浏览器访问：

```text
http://localhost:8211
```

如需查看模拟数据演示：

```text
http://localhost:8211/?demo
```

## 关于 macOS 定位权限

macOS 规定应用必须获得“定位服务”授权后，CoreWLAN 才会返回周围 WiFi 的名称（SSID）与 BSSID。

- `npm run build:agent` 会将 `agent/scan.swift` 编译打包为独立的 `agent/NetScanAgent.app`。
- 未授权时仍可扫描信道、信号强度、带宽与加密方式，仅隐藏网络名称。
- 点击页面顶部提示「**网络名称被系统隐藏 · 点这里授权显示**」（仅本机访问可用），系统会弹出授权框；授权完成后代理会自动重启并显示真实网络名。
- NetScan 仅在本地读取 WiFi 扫描信息，**不会获取或上传你的位置信息**。
- `agent/build.sh` 在源码未改动时会跳过重编，避免签名变化导致需要重新授权；如需强制重编，执行 `./agent/build.sh --force`。

## 配置项

可通过环境变量覆盖服务监听地址与端口：

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8211` | 服务端口（取自 WiFi 标准 802.11） |
| `HOST` | `0.0.0.0` | 监听地址（默认允许局域网设备访问） |

示例：

```bash
PORT=9000 HOST=127.0.0.1 npm start
```

## 项目结构

```text
netscan/
├── index.html          # 前端入口页面
├── macos/              # macOS App
│   ├── Core/           # 信道算法、结果合并、信标解析（不依赖界面，可单独测试）
│   ├── App/            # 扫描引擎、SwiftUI 界面、三维画面容器
│   ├── Tests/          # 单元测试与网页版算法的对照数据
│   └── Config/         # 签名、权限声明
├── server.js           # Node.js 本地服务与 /api/scan、/api/link、/api/authorize 接口
├── agent/
│   ├── scan.swift      # macOS CoreWLAN + CoreLocation 扫描代理源码
│   └── build.sh        # 编译并打包 NetScanAgent.app 的脚本
└── src/
    ├── main.js         # Three.js 三维渲染与交互主逻辑
    ├── data.js         # 频段、信道拥挤度、干扰重叠与健康分算法
    ├── air.js          # 干扰演示的排队动画和时间条
    ├── link.js         # 取到路由器的延迟（/api/link，模拟数据时自己生成）
    ├── source.js       # 数据源选择（App 内由 App 提供；网页版实时扫描优先，自动回退模拟数据）
    ├── native.js       # 对接 macOS App 推送的数据
    ├── live.js         # 对接本地 /api/scan 实时数据
    ├── sim.js          # 模拟 WiFi 环境数据生成器
    └── styles.css      # 界面样式
```

## 许可证

ISC
