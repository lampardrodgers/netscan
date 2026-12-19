// 生成 App 图标：swift macos/scripts/make-icon.swift macos/App/Assets.xcassets/AppIcon.appiconset
import AppKit
let out = URL(fileURLWithPath: CommandLine.arguments[1])
try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
func draw(_ px: Int) -> Data {
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  let k = CGFloat(px) / 1024, c = NSGraphicsContext.current!.cgContext
  c.scaleBy(x: k, y: k)
  let body = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 186, yRadius: 186)
  NSGradient(colors: [NSColor(red: 0.35, green: 0.78, blue: 0.98, alpha: 1), NSColor(red: 0.04, green: 0.52, blue: 1, alpha: 1), NSColor(red: 0.37, green: 0.36, blue: 0.9, alpha: 1)])!.draw(in: body, angle: -65)
  NSColor.white.setStroke(); NSColor.white.setFill()
  let o = NSPoint(x: 512, y: 340)
  for r in [190.0, 340.0] {
    let p = NSBezierPath()
    p.lineWidth = 74; p.lineCapStyle = .round
    p.appendArc(withCenter: o, radius: r, startAngle: 46, endAngle: 134)
    p.stroke()
  }
  NSBezierPath(ovalIn: NSRect(x: o.x - 54, y: o.y - 54, width: 108, height: 108)).fill()
  return rep.representation(using: .png, properties: [:])!
}
var images: [[String: String]] = []
for s in [16, 32, 128, 256, 512] { for x in [1, 2] {
  let name = "icon_\(s)@\(x)x.png"
  try draw(s * x).write(to: out.appendingPathComponent(name))
  images.append(["idiom": "mac", "size": "\(s)x\(s)", "scale": "\(x)x", "filename": name])
} }
let json = try JSONSerialization.data(withJSONObject: ["images": images, "info": ["author": "xcode", "version": 1]], options: [.prettyPrinted, .sortedKeys])
try json.write(to: out.appendingPathComponent("Contents.json"))
