# 更新日志

## V0.2.0 - 2026-12-19

### 新增
- 新增原生 macOS App（`macos/`）：基于 SwiftUI 的毛玻璃悬浮界面与内嵌三维场景，内置 CoreWLAN 扫描与定位授权，支持独立运行及单元测试（含与网页版算法的对照数据）
- 新增前端原生桥接层（`src/native.js`）及三维场景控制接口，支持 App 与 WebView 双向同步视角、筛选、选中详情与省电暂停
- 新增总览仪表盘页面（`dashboard.html`、`src/dash.js`、`src/dash.css`）及 `/api/link` 接口，每秒探测物理网卡默认网关的延迟与丢包情况
- 更新 `README.md` 补充 macOS App 编译运行、签名配置与快捷键说明

### 优化
- 优化三维场景在原生窗口侧栏/面板偏移时的镜头取景、标签避让与过渡动画
- 更新 `.gitignore`，忽略 `macos/build/`、`xcuserdata/` 与 `Signing.local.xcconfig`

## V0.1.0 - 2026-12-19

- 初始版本发布：Three.js 3D WiFi 环境可视化（强度 / 拥堵 / 星图 / 频谱 / 列表五种视图）、Node.js 本地服务与 macOS CoreWLAN 扫描代理
- 支持信号健康分、主信道干扰权重计算、信道拥挤度与换信道建议、BSS Load 接入设备数解析及模拟演示模式
