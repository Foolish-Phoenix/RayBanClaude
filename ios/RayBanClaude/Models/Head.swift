import SwiftUI
import AVFoundation

/// Balaur's three heads: one assistant (Claude), three personalities with their own voices.
/// Claude picks the head per answer; a head named in the wake word ("Hey Sage") always wins.
enum Head: String, CaseIterable, Identifiable, Codable {
    case atlas, sage, bella

    /// Used when Claude names no head or an unknown one
    static let fallback: Head = .sage

    var id: String { rawValue }

    /// From the wire ("atlas", "Sage" …); unknown or missing → `fallback`
    init(wire: String?) {
        self = wire.flatMap { Head(rawValue: $0.trimmingCharacters(in: .whitespaces).lowercased()) } ?? Self.fallback
    }

    var name: String {
        switch self {
        case .atlas: return "Atlas"
        case .sage: return "Sage"
        case .bella: return "Bella"
        }
    }

    /// One line for Settings
    var role: String {
        switch self {
        case .atlas: return "The friendly expert – baking, electrical, plumbing, cars and other specialty work"
        case .sage: return "Calm and collected – everyday questions, search and phone tasks"
        case .bella: return "Whimsical – stories, recipes, names, gift ideas and other things to make"
        }
    }

    /// Two or three words under the head's name on the Live screen
    var tagline: String {
        switch self {
        case .atlas: return "Tech & Trades"
        case .sage: return "Calm & General"
        case .bella: return "Creative & Food"
        }
    }

    /// The head's color – the user's pick from Settings → Colors, else the built-in one
    var color: Color { HeadColors.color(for: self) }

    /// Built-in color (amber, green, purple)
    var defaultColor: Color {
        switch self {
        case .atlas: return .hudGold
        case .sage: return .hudCyan
        case .bella: return .hudMagenta
        }
    }

    var icon: String {
        switch self {
        case .atlas: return "graduationcap.fill"
        case .sage: return "leaf.fill"
        case .bella: return "sparkles"
        }
    }

    /// Who the head is – for Claude's instructions in direct mode (same wording as the PC's channel/lib/heads.ts)
    var personality: String {
        switch self {
        case .atlas: return "the seasoned expert: friendly, plain-spoken and practical – gives the answer first and explains the why only when it helps, never lectures or shows off. For specialty work – baking, electrical, plumbing, HVAC, cars, workplace safety, documents."
        case .sage: return "calm and collected: short, steady, reassuring answers, no fuss. For general questions, search, surroundings, translation and phone tasks (timers, reminders, calls)."
        case .bella: return "whimsical: playful, curious, full of ideas – a little silly but still useful. For creating – stories, recipes, names, gift ideas, plans, brainstorming."
        }
    }

    /// Wake word that forces this head
    var wakeWord: String { "Hey \(name)" }

    // MARK: iPhone voice (when the PC sends no audio)

    var speechPitch: Float {
        switch self {
        case .atlas: return 0.95 // lower sounded robotic
        case .sage: return 1.0
        case .bella: return 1.2
        }
    }

    /// Multiplier of the default speaking rate
    var speechRate: Float {
        switch self {
        case .atlas: return 1.0
        case .sage: return 0.95
        case .bella: return 1.08
        }
    }

    var preferredGender: AVSpeechSynthesisVoiceGender {
        switch self {
        case .atlas: return .male
        case .sage, .bella: return .female
        }
    }
}
