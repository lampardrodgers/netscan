# NetScan

**3D 可视化的 WiFi 环境扫描工具**——看清周围有哪些网络、谁在抢你的信道、该换到哪个信道。

基于原生 Three.js + Node.js 本地服务 + macOS CoreWLAN 扫描代理，无构建步骤，开箱即用。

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
- **灵活筛选与交互**
  - 按频段（全部 / 2.4G / 5G / 6G）筛选、仅看抢信道网络、双排显示、标签显示模式切换。
  - 默认监听 `0.0.0.0:8211`，同一局域网内的手机或平板可直接打开查看。
- **模拟数据模式**
  - 当扫描代理不可用或非 macOS 环境时自动退回模拟数据，也可在地址后加 `?demo` 强制进入演示模式。

## 环境要求

- **Node.js**（推荐 v18+）
- **实时扫描**：macOS 13.0+，且已安装 Xcode Command Line Tools（提供 `swiftc` 与 `codesign`）
- **演示模式**：任意操作系统均可运行

## 快速开始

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
├── server.js           # Node.js 本地服务与 /api/scan、/api/authorize 接口
├── agent/
│   ├── scan.swift      # macOS CoreWLAN + CoreLocation 扫描代理源码
│   └── build.sh        # 编译并打包 NetScanAgent.app 的脚本
└── src/
    ├── main.js         # Three.js 三维渲染与交互主逻辑
    ├── data.js         # 频段、信道拥挤度、干扰重叠与健康分算法
    ├── source.js       # 数据源选择（实时扫描优先，自动回退模拟数据）
    ├── live.js         # 对接本地 /api/scan 实时数据
    ├── sim.js          # 模拟 WiFi 环境数据生成器
    └── styles.css      # 界面样式
```

## 许可证

ISC
