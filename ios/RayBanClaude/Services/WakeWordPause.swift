import Foundation
import UIKit
import UserNotifications

/// How long the wake word stays paused
enum WakeWordPauseDuration: String, CaseIterable, Identifiable, Codable {
    case fifteenMinutes
    case oneHour
    case untilReopened

    var id: String { rawValue }

    var label: String {
        switch self {
        case .fifteenMinutes: return "15 minutes"
        case .oneHour: return "1 hour"
        case .untilReopened: return "Until I reopen the app"
        }
    }

    /// nil = no fixed end (ends when the app is opened again)
    var seconds: TimeInterval? {
        switch self {
        case .fifteenMinutes: return 15 * 60
        case .oneHour: return 60 * 60
        case .untilReopened: return nil
        }
    }
}

/// Pauses the wake word so the microphone is free for dictation and other apps.
///
/// Shared by the app and the Shortcuts actions (`PauseWakeWordIntent`), stored in UserDefaults
/// so a pause set from Shortcuts while the app was not running still applies on the next start.
@MainActor
final class WakeWordPause: ObservableObject {
    static let shared = WakeWordPause()

    struct State: Codable, Equatable {
        var duration: WakeWordPauseDuration
        /// End of a timed pause
        var until: Date?
        /// "Until reopened": the app has been in the background since the pause started
        var sawBackground: Bool
    }

    @Published private(set) var state: State?

    var isPaused: Bool { state != nil }

    private var expiryTimer: Timer?
    private let storageKey = "RayBanClaudeWakeWordPause"
    private static let notificationId = "raybanclaude.wakeword.resume"

    private init() {
        if let data = UserDefaults.standard.data(forKey: storageKey),
           let saved = try? JSONDecoder().decode(State.self, from: data) {
            state = saved
        }
        expireIfNeeded()
        scheduleExpiry()
    }

    func pause(_ duration: WakeWordPauseDuration) {
        let inBackground = UIApplication.shared.applicationState != .active
        state = State(duration: duration,
                      until: duration.seconds.map { Date().addingTimeInterval($0) },
                      sawBackground: inBackground)
        persist()
        scheduleExpiry()
        scheduleResumeNotification()
    }

    func resume() {
        guard state != nil else { return }
        state = nil
        persist()
        expiryTimer?.invalidate()
        expiryTimer = nil
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [Self.notificationId])
    }

    /// Short text for the UI, e.g. "Paused · 12 min left"
    var statusText: String? {
        guard let state else { return nil }
        guard let until = state.until else { return "Wake word paused until you reopen the app" }
        let minutes = max(1, Int((until.timeIntervalSinceNow / 60).rounded(.up)))
        return "Wake word paused · \(minutes) min left"
    }

    // MARK: Called by the app

    func appDidEnterBackground() {
        guard var current = state, current.duration == .untilReopened, !current.sawBackground else { return }
        current.sawBackground = true
        state = current
        persist()
    }

    func appDidBecomeActive() {
        if let state, state.duration == .untilReopened, state.sawBackground {
            resume()
            return
        }
        expireIfNeeded()
    }

    // MARK: Private

    private func expireIfNeeded() {
        if let until = state?.until, until <= Date() { resume() }
    }

    /// Only fires while the app is awake. If the app was suspended (the microphone is free, so iOS
    /// may suspend it), the pause ends the next time the app runs – and a notification reminds you.
    private func scheduleExpiry() {
        expiryTimer?.invalidate()
        expiryTimer = nil
        guard let until = state?.until else { return }
        expiryTimer = Timer.scheduledTimer(withTimeInterval: max(0, until.timeIntervalSinceNow), repeats: false) { _ in
            Task { @MainActor in WakeWordPause.shared.expireIfNeeded() }
        }
    }

    /// Reminder at the end of a timed pause: iOS does not let a suspended app start the microphone by itself.
    private func scheduleResumeNotification() {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [Self.notificationId])
        guard let seconds = state?.duration.seconds else { return }
        Task {
            let settings = await center.notificationSettings()
            guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
            let content = UNMutableNotificationContent()
            content.title = "Wake word pause is over"
            content.body = "Open RayBan Claude if \"Hey Claude\" is not listening again yet."
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false)
            try? await center.add(UNNotificationRequest(identifier: Self.notificationId, content: content, trigger: trigger))
        }
    }

    private func persist() {
        if let state, let data = try? JSONEncoder().encode(state) {
            UserDefaults.standard.set(data, forKey: storageKey)
        } else {
            UserDefaults.standard.removeObject(forKey: storageKey)
        }
    }
}
