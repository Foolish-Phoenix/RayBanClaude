import SwiftUI
import UIKit

// The Live screen of the Balaur redesign: brand mark, status pills, head selector, voice orb and camera cards.
// Everything tints with the head that is answering (or the one picked), like the prototype.

/// Three dots in a triangle – one per head, in the head colors
struct TriadMark: View {
    var size: CGFloat = 22

    var body: some View {
        let dot = size * 0.36
        ZStack {
            Circle().fill(Head.atlas.color).frame(width: dot, height: dot).offset(y: -size * 0.28)
            Circle().fill(Head.sage.color).frame(width: dot, height: dot).offset(x: -size * 0.27, y: size * 0.2)
            Circle().fill(Head.bella.color).frame(width: dot, height: dot).offset(x: size * 0.27, y: size * 0.2)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// Small capsule: icon + text in one color
struct StatusPill: View {
    let icon: String
    let text: String
    let color: Color
    var pulsing = false

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: icon)
                .font(.system(size: 10, weight: .semibold))
                .symbolEffect(.pulse, isActive: pulsing)
            Text(text)
                .font(.system(size: 11, weight: .semibold))
                .lineLimit(1)
                .fixedSize()
        }
        .foregroundStyle(color)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(color.opacity(0.12), in: Capsule())
        .overlay(Capsule().strokeBorder(color.opacity(0.35), lineWidth: HUDMetrics.hairline))
    }
}

/// "Active persona": the three heads side by side plus the Auto-Route switch.
/// Tapping a head fixes it for every question; tapping it again (or Auto-Route) lets Claude pick.
struct HeadSelectorCard: View {
    @Binding var chosen: Head?
    /// The head answering right now (lights up softly while Auto-Route is on)
    let active: Head?
    let names: [Head: String]

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("ACTIVE PERSONA")
                .font(.system(size: 11, weight: .semibold))
                .tracking(1.2)
                .foregroundStyle(Color.hudMuted)
            HStack(spacing: 8) {
                ForEach(Head.allCases) { head in
                    headButton(head)
                }
            }
            autoRouteButton
        }
        .padding(14)
        .hudPanel()
    }

    /// As wide as the three heads, a third of their height: lit with all three head colors while Claude picks
    private var autoRouteButton: some View {
        let on = chosen == nil
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        let heads = LinearGradient(colors: Head.allCases.map(\.color), startPoint: .leading, endPoint: .trailing)
        return Button {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            withAnimation(.easeInOut(duration: 0.25)) { chosen = nil }
        } label: {
            HStack(spacing: 8) {
                Image(systemName: "wand.and.stars").font(.system(size: 13, weight: .semibold))
                Text("Auto-Route").font(.system(size: 13, weight: .semibold))
                Text(on ? "Claude picks the head" : "Tap to let Claude pick")
                    .font(.system(size: 11))
                    .foregroundStyle(Color.hudMuted)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Spacer(minLength: 4)
                Text(on ? "ON" : "OFF")
                    .font(.hudMono(10, weight: .bold))
                    .foregroundStyle(on ? Color.hudBackground : Color.hudMuted)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(on ? AnyShapeStyle(heads) : AnyShapeStyle(Color.hudElevated), in: Capsule())
            }
            .foregroundStyle(on ? Color.hudInk : Color.hudMuted)
            .padding(.horizontal, 12)
            .frame(maxWidth: .infinity, minHeight: 34)
            .background(on ? Color.hudElevated : Color.hudElevated.opacity(0.4), in: shape)
            .overlay(shape.strokeBorder(on ? AnyShapeStyle(heads) : AnyShapeStyle(Color.hudLine), lineWidth: on ? 1.5 : HUDMetrics.hairline))
            .shadow(color: on ? Color.white.opacity(0.08) : .clear, radius: 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Auto-Route, Claude picks the head, \(on ? "on" : "off")")
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func headButton(_ head: Head) -> some View {
        let picked = chosen == head
        let lit = picked || (chosen == nil && active == head)
        let color = head.color
        return Button {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            withAnimation(.easeInOut(duration: 0.25)) { chosen = picked ? nil : head }
        } label: {
            VStack(spacing: 6) {
                Image(systemName: head.icon)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(lit ? Color.hudBackground : color)
                    .frame(width: 36, height: 36)
                    .background(lit ? color : color.opacity(0.14), in: Circle())
                    .shadow(color: lit ? color.opacity(0.5) : .clear, radius: 10)
                Text(names[head] ?? head.name)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(lit ? Color.hudInk : Color.hudMuted)
                    .lineLimit(1)
                Text(head.tagline)
                    .font(.system(size: 9.5, weight: .medium))
                    .foregroundStyle(Color.hudMuted.opacity(0.8))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 10)
            .background(picked ? color.opacity(0.12) : Color.hudElevated.opacity(0.6),
                        in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(picked ? color.opacity(0.6) : Color.hudLine, lineWidth: picked ? 1 : HUDMetrics.hairline))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(names[head] ?? head.name), \(head.tagline)")
        .accessibilityAddTraits(picked ? .isSelected : [])
    }
}

/// The big voice visual: a rotating dashed ring with a dot per head, an inner ring and an orb with wave bars.
/// Spins slowly while waiting, fast while listening or speaking; still with "Reduce Motion".
struct VoiceOrb: View {
    let state: SessionState
    let color: Color
    let title: String
    let subtitle: String
    let transcription: String
    /// The wake word is off (glasses off, paused, mic in use, low battery): the orb rests – grey, still, this icon inside
    var restingIcon: String?
    let action: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var resting: Bool { restingIcon != nil }
    /// A resting orb is drawn in grey so it does not look ready to listen
    private var tint: Color { resting ? .hudMuted : color }

    private static let size: CGFloat = 176
    private static let barCount = 5

    private var lively: Bool { state == .listening || state == .speaking }

    var body: some View {
        VStack(spacing: 14) {
            Button(action: action) {
                TimelineView(.animation(minimumInterval: 1.0 / 30, paused: reduceMotion)) { context in
                    let time = reduceMotion ? 0 : context.date.timeIntervalSinceReferenceDate
                    orb(time: time)
                }
                .frame(width: Self.size, height: Self.size)
                .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(title)
            .accessibilityHint(subtitle)

            VStack(spacing: 4) {
                Text(title)
                    .font(.system(size: 19, weight: .bold))
                    .foregroundStyle(Color.hudInk)
                    .contentTransition(.opacity)
                Text(transcription.isEmpty ? subtitle : "“\(transcription)”")
                    .font(.system(size: 13, weight: transcription.isEmpty ? .regular : .medium))
                    .foregroundStyle(transcription.isEmpty ? Color.hudMuted : tint)
                    .multilineTextAlignment(.center)
                    .lineLimit(3)
                    .padding(.horizontal, 16)
            }
        }
        .padding(.vertical, 18)
        .frame(maxWidth: .infinity)
        .hudPanel(tint: tint)
    }

    private func orb(time: TimeInterval) -> some View {
        let color = tint
        let outerSpeed = lively ? 40.0 : resting ? 0 : 12.0
        let pulse = lively ? 1 + 0.04 * sin(time * 3) : 1 + 0.015 * sin(time)
        return ZStack {
            // Soft glow
            Circle()
                .fill(RadialGradient(colors: [color.opacity(0.28), .clear], center: .center,
                                     startRadius: 10, endRadius: Self.size / 2))
            // Outer dashed ring with the three head dots
            ZStack {
                Circle()
                    .stroke(color.opacity(0.45), style: StrokeStyle(lineWidth: 1.2, dash: [3, 7]))
                ForEach(Array(Head.allCases.enumerated()), id: \.element) { index, head in
                    Circle()
                        .fill(head.color.opacity(resting ? 0.35 : 1))
                        .frame(width: 7, height: 7)
                        .shadow(color: resting ? .clear : head.color, radius: 4)
                        .offset(y: -Self.size / 2 + 4)
                        .rotationEffect(.degrees(Double(index) * 120))
                }
            }
            .padding(4)
            .rotationEffect(.degrees(time * outerSpeed))
            // Inner ring with a triangle, turning the other way
            ZStack {
                Circle().stroke(color.opacity(0.25), lineWidth: 1)
                OrbTriangle().stroke(color.opacity(0.35), lineWidth: 1)
            }
            .frame(width: Self.size * 0.72, height: Self.size * 0.72)
            .rotationEffect(.degrees(-time * outerSpeed * 0.7))
            .scaleEffect(pulse)
            // Center orb
            Circle()
                .fill(RadialGradient(colors: [color.opacity(resting ? 0.45 : 0.95), color.opacity(resting ? 0.25 : 0.55)],
                                     center: .center, startRadius: 2, endRadius: Self.size * 0.22))
                .frame(width: Self.size * 0.42, height: Self.size * 0.42)
                .shadow(color: resting ? .clear : color.opacity(0.6), radius: lively ? 22 : 12)
            centerContent(time: time)
        }
    }

    @ViewBuilder
    private func centerContent(time: TimeInterval) -> some View {
        switch state {
        case .thinking:
            ProgressView().tint(Color.hudBackground)
        case .disconnected:
            Image(systemName: "wifi.slash").font(.system(size: 22, weight: .semibold)).foregroundStyle(Color.hudBackground)
        case .idle where restingIcon != nil:
            Image(systemName: restingIcon ?? "mic.slash").font(.system(size: 22, weight: .semibold)).foregroundStyle(Color.hudInk)
        default:
            HStack(spacing: 3) {
                ForEach(0..<Self.barCount, id: \.self) { index in
                    Capsule()
                        .fill(Color.hudBackground.opacity(0.85))
                        .frame(width: 4, height: barHeight(index: index, time: time))
                }
            }
        }
    }

    private func barHeight(index: Int, time: TimeInterval) -> CGFloat {
        let base: CGFloat = 6
        guard lively, !reduceMotion else { return base + CGFloat(2 - abs(2 - index)) * 3 }
        let wave = (sin(time * 7 + Double(index) * 0.9) + 1) / 2
        return base + CGFloat(wave) * 22
    }
}

/// Equilateral triangle inside a circle
private struct OrbTriangle: Shape {
    func path(in rect: CGRect) -> Path {
        let radius = min(rect.width, rect.height) / 2
        let center = CGPoint(x: rect.midX, y: rect.midY)
        let points = [-90.0, 30.0, 150.0].map { degrees -> CGPoint in
            let angle = degrees * .pi / 180
            return CGPoint(x: center.x + radius * cos(angle), y: center.y + radius * sin(angle))
        }
        var path = Path()
        path.addLines(points)
        path.closeSubpath()
        return path
    }
}

/// The last glasses photo, shown on the Live screen once one has arrived
struct GlassesFeedCard: View {
    @ObservedObject var rayBanManager: RayBanManager

    var body: some View {
        if rayBanManager.latestImage != nil {
            CameraCard(title: "Glasses camera", icon: "eyeglasses") {
                RayBanVideoView(rayBanManager: rayBanManager)
            }
        }
    }
}

/// Rounded camera window with a small label
struct CameraCard<Content: View>: View {
    let title: String
    let icon: String
    @ViewBuilder let content: () -> Content

    var body: some View {
        content()
            .frame(height: 210)
            .frame(maxWidth: .infinity)
            .clipShape(RoundedRectangle(cornerRadius: HUDMetrics.radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: HUDMetrics.radius, style: .continuous)
                .strokeBorder(Color.hudLine, lineWidth: HUDMetrics.hairline))
            .overlay(alignment: .topLeading) {
                Label(title, systemImage: icon)
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Color.hudInk)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(.black.opacity(0.55), in: Capsule())
                    .padding(10)
            }
    }
}

/// Small section heading ("EXPERT MODE", "RECENT")
struct SectionLabel: View {
    let text: String
    var detail: String?

    var body: some View {
        HStack {
            Text(text.uppercased())
                .font(.system(size: 11, weight: .semibold))
                .tracking(1.2)
                .foregroundStyle(Color.hudMuted)
            Spacer()
            if let detail {
                Text(detail).font(.system(size: 11)).foregroundStyle(Color.hudMuted.opacity(0.8))
            }
        }
    }
}
