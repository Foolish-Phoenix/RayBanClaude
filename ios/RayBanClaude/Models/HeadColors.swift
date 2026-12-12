import SwiftUI
import UIKit

/// Colors the user picked for the heads (Settings → Colors), stored as hex ("#10B981") in UserDefaults.
/// Views that read `@AppStorage(HeadColors.key(for:))` redraw when a color changes.
enum HeadColors {
    static func key(for head: Head) -> String { "raybanclaude.headColor.\(head.rawValue)" }

    static func color(for head: Head) -> Color {
        guard let hex = UserDefaults.standard.string(forKey: key(for: head)), let color = Color(hex: hex) else {
            return head.defaultColor
        }
        return color
    }

    static func set(_ color: Color, for head: Head) {
        UserDefaults.standard.set(color.hexString, forKey: key(for: head))
    }

    static func reset() {
        Head.allCases.forEach { UserDefaults.standard.removeObject(forKey: key(for: $0)) }
    }
}

extension Color {
    /// From "#RRGGBB" (nil for anything else)
    init?(hex: String) {
        let digits = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
        guard digits.count == 6, let value = UInt32(digits, radix: 16) else { return nil }
        self.init(rgb: value)
    }

    /// "#RRGGBB" of this color (opacity dropped)
    var hexString: String {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        UIColor(self).getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        let byte = { (component: CGFloat) in Int((min(max(component, 0), 1) * 255).rounded()) }
        return String(format: "#%02X%02X%02X", byte(red), byte(green), byte(blue))
    }
}
