#!/bin/bash
# 把扫描代理编译并打包成 NetScanAgent.app（macOS 需要 App 身份才能申请定位授权）。
set -euo pipefail
cd "$(dirname "$0")"

APP="NetScanAgent.app"
BIN="$APP/Contents/MacOS/netscan-agent"
# 每次重新编译并签名，macOS 都会把它当成一个新 App，定位授权要重新给。
# 所以源码没变就不重编；确实要重编时加 --force。
if [[ "${1:-}" != "--force" && -x "$BIN" && "$BIN" -nt scan.swift && "$BIN" -nt build.sh ]]; then
  echo "代理已是最新，跳过编译（如需强制重编：./agent/build.sh --force）"
  exit 0
fi
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"

cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>local.netscan.agent</string>
  <key>CFBundleName</key><string>NetScan Agent</string>
  <key>CFBundleDisplayName</key><string>NetScan Agent</string>
  <key>CFBundleExecutable</key><string>netscan-agent</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.3.3</string>
  <key>CFBundleVersion</key><string>7</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSLocationWhenInUseUsageDescription</key><string>macOS 要求定位权限才能读取周围 WiFi 的名称。NetScan 不会获取或上传你的位置。</string>
  <key>NSLocationUsageDescription</key><string>macOS 要求定位权限才能读取周围 WiFi 的名称。NetScan 不会获取或上传你的位置。</string>
</dict>
</plist>
PLIST

swiftc -O scan.swift -o "$APP/Contents/MacOS/netscan-agent"
codesign --force --sign - "$APP"
echo "已生成 $(pwd)/$APP"
