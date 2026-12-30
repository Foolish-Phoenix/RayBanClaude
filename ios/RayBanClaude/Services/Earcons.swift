import AVFoundation
import Foundation

/// Tiny sounds that confirm what is happening while Claude works: a click when the question is sent, a shutter when a
/// photo is taken, a soft pulse while Claude thinks – and, with the PC's local voice, a short "One sec." in the head's
/// own voice while a photo is on its way. All generated here, no sound files.
@MainActor
final class Earcons {
    static let shared = Earcons()

    private var players: [AVAudioPlayer] = []
    // With the glasses' microphone open, sound reaches them over the Bluetooth call link, which only carries about
    // 300–3,400 Hz. Every sound stays inside that band: no noise bursts (they turn into static), nothing very low
    // (it disappears) and nothing very high (it aliases into hiss).
    private let click = Earcons.wav(tones: [(1_200, 0.025, 0.25)], fade: 0.008)
    private let shutter = Earcons.wav(tones: [(1_500, 0.03, 0.25), (0, 0.04, 0), (1_000, 0.04, 0.22)], fade: 0.008)
    /// A slow, soft swell (no hard edge) – not a beep
    private let pulse = Earcons.wav(tones: [(392, 0.5, 0.22)], fade: 0.22, softOctave: true)
    private let clickVolume: Float = 0.5
    private let shutterVolume: Float = 0.6
    private let pulseVolume: Float = 0.12
    private let fillerVolume: Float = AudioDataPlayer.normalVolume

    /// The microphone heard you and the question is on its way
    func playClick() { play(click, volume: clickVolume) }
    /// A photo was taken
    func playShutter() { play(shutter, volume: shutterVolume) }
    /// Claude is still working
    func playPulse() { play(pulse, volume: pulseVolume) }
    /// "One sec." in a head's voice (mp3 from the PC)
    func playFiller(_ mp3: Data) { play(mp3, volume: fillerVolume) }

    private func play(_ data: Data, volume: Float) {
        players.removeAll { !$0.isPlaying }
        guard let player = try? AVAudioPlayer(data: data) else { return }
        player.volume = volume
        player.play()
        players.append(player)
    }

    /// 16-bit mono WAV from (frequency, seconds, loudness) parts; frequency 0 = silence.
    /// - Parameters:
    ///   - fade: seconds of fade-in and fade-out (a raised-cosine curve – a long fade has no attack at all)
    ///   - softOctave: adds a quiet octave above for a rounder, less electronic tone
    private static func wav(tones: [(frequency: Double, seconds: Double, level: Double)],
                            fade fadeSeconds: Double = 0.003, softOctave: Bool = false) -> Data {
        let sampleRate = 44_100.0
        var samples: [Int16] = []
        for tone in tones {
            let count = Int(sampleRate * tone.seconds)
            let fade = max(1, min(count / 2, Int(sampleRate * fadeSeconds)))
            for i in 0..<count {
                let ramp = min(1.0, Double(min(i, count - i)) / Double(fade))
                let envelope = 0.5 - 0.5 * cos(.pi * ramp)
                let phase = 2 * .pi * tone.frequency * Double(i) / sampleRate
                let sine = tone.frequency > 0 ? (softOctave ? 0.8 * sin(phase) + 0.2 * sin(2 * phase) : sin(phase)) : 0
                let value = sine * envelope * tone.level
                samples.append(Int16(value * Double(Int16.max)))
            }
        }
        var data = Data()
        func append<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
        let byteCount = UInt32(samples.count * 2)
        data.append(contentsOf: Array("RIFF".utf8)); append(UInt32(36) + byteCount)
        data.append(contentsOf: Array("WAVEfmt ".utf8)); append(UInt32(16)); append(UInt16(1)); append(UInt16(1))
        append(UInt32(sampleRate)); append(UInt32(sampleRate) * 2); append(UInt16(2)); append(UInt16(16))
        data.append(contentsOf: Array("data".utf8)); append(byteCount)
        samples.forEach { append($0) }
        return data
    }
}
