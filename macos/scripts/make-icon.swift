// 生成 App 图标（需要 brew install librsvg），在项目根目录运行：
// swift macos/scripts/make-icon.swift macos/App/Assets.xcassets/AppIcon.appiconset
// 源文件是 design/app-icon.svg；32 像素及以下用 app-icon-small.svg（去掉玻璃圆片、放大 WiFi 符号，小图才看得清）
import Foundation
let out = URL(fileURLWithPath: CommandLine.arguments[1])
try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
func render(_ px: Int, to url: URL) throws {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: "/usr/bin/env")
  p.arguments = ["rsvg-convert", "-w", "\(px)", "-h", "\(px)", px <= 32 ? "design/app-icon-small.svg" : "design/app-icon.svg", "-o", url.path]
  try p.run(); p.waitUntilExit()
  guard p.terminationStatus == 0 else { fatalError("rsvg-convert 生成 \(url.lastPathComponent) 失败") }
}
var images: [[String: String]] = []
for s in [16, 32, 128, 256, 512] { for x in [1, 2] {
  let name = "icon_\(s)@\(x)x.png"
  try render(s * x, to: out.appendingPathComponent(name))
  images.append(["idiom": "mac", "size": "\(s)x\(s)", "scale": "\(x)x", "filename": name])
} }
let json = try JSONSerialization.data(withJSONObject: ["images": images, "info": ["author": "xcode", "version": 1]], options: [.prettyPrinted, .sortedKeys])
try json.write(to: out.appendingPathComponent("Contents.json"))
