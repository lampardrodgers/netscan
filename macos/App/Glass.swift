import SwiftUI

/// 整个窗口的底：能透出桌面的毛玻璃，再压一层深色，保证文字和发光的画面都清楚
struct WindowBackdrop: View {
  var body: some View {
    BehindWindowBlur().overlay {
      LinearGradient(colors: [Color(red: 0.05, green: 0.07, blue: 0.13).opacity(0.52), Color(red: 0.02, green: 0.02, blue: 0.05).opacity(0.72)], startPoint: .topLeading, endPoint: .bottomTrailing)
    }
  }
}

/// SwiftUI 的材质只模糊窗口内部的内容，要透出窗口后面得用 NSVisualEffectView
private struct BehindWindowBlur: NSViewRepresentable {
  func makeNSView(context: Context) -> NSVisualEffectView {
    let v = NSVisualEffectView()
    v.material = .hudWindow
    v.blendingMode = .behindWindow
    v.state = .active // 窗口不在最前时也保持通透，不变成一块灰
    return v
  }
  func updateNSView(_ v: NSVisualEffectView, context: Context) {}
}

extension View {
  /// 浮在画面上的玻璃面板：新系统用液态玻璃，旧系统用材质加一道受光的边
  @ViewBuilder func glassCard(cornerRadius r: CGFloat) -> some View {
    let shape = RoundedRectangle(cornerRadius: r, style: .continuous)
    if #available(macOS 26, *) {
      glassEffect(.regular, in: shape)
    } else {
      background {
        shape.fill(.ultraThinMaterial)
          .overlay(shape.fill(LinearGradient(colors: [.white.opacity(0.10), .white.opacity(0.02), .clear], startPoint: .top, endPoint: .bottom)))
          .shadow(color: .black.opacity(0.35), radius: 22, y: 10)
      }
      .overlay {
        shape.strokeBorder(LinearGradient(colors: [.white.opacity(0.42), .white.opacity(0.10), .white.opacity(0.18)], startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 0.8)
          .allowsHitTesting(false)
      }
    }
  }

  /// 玻璃面板里的小格子
  func glassTile() -> some View {
    let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
    return background(.white.opacity(0.06), in: shape).overlay(shape.strokeBorder(.white.opacity(0.08), lineWidth: 0.5))
  }
}
