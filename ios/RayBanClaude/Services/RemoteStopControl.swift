import Foundation
import MediaPlayer

/// Stops an answer with a single tap on the glasses (or the play/pause button of a headset).
///
/// While an answer is read out, the app registers as "now playing", so the tap that normally pauses music
/// is sent to it as a pause command. Outside an answer it registers nothing, so music apps keep their controls.
/// Whether Ray-Ban Meta passes the tap on during a voice connection still has to be tried on real glasses.
@MainActor
final class RemoteStopControl {
    static let shared = RemoteStopControl()

    /// Setting "Tap the glasses to stop an answer"
    var enabled = false
    /// Called on the main actor when the tap arrives
    var onStop: (() -> Void)?
    private var active = false
    /// An audiobook is loaded: it owns the play/pause buttons and the lock screen, so answers register nothing
    var suspended = false {
        didSet { if suspended { deactivate() } }
    }

    private var commands: [MPRemoteCommand] {
        let center = MPRemoteCommandCenter.shared()
        return [center.pauseCommand, center.togglePlayPauseCommand, center.stopCommand]
    }

    /// An answer started playing
    func activate() {
        guard enabled, !active, !suspended else { return }
        active = true
        for command in commands {
            command.isEnabled = true
            command.addTarget { [weak self] _ in
                Task { @MainActor in self?.onStop?() }
                return .success
            }
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
            MPMediaItemPropertyTitle: "Answer",
            MPMediaItemPropertyArtist: "Balaur",
            MPNowPlayingInfoPropertyPlaybackRate: 1.0,
        ]
    }

    /// The answer ended or was stopped
    func deactivate() {
        guard active else { return }
        active = false
        for command in commands {
            command.removeTarget(nil)
            command.isEnabled = false
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }
}
