import AppIntents

/// Shortcuts / Siri: free the microphone for dictation without opening the app.
enum WakeWordPauseOption: String, AppEnum {
    case fifteenMinutes
    case oneHour
    case untilReopened

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Pause length"
    static let caseDisplayRepresentations: [WakeWordPauseOption: DisplayRepresentation] = [
        .fifteenMinutes: "15 minutes",
        .oneHour: "1 hour",
        .untilReopened: "Until I reopen the app",
    ]

    var duration: WakeWordPauseDuration {
        switch self {
        case .fifteenMinutes: return .fifteenMinutes
        case .oneHour: return .oneHour
        case .untilReopened: return .untilReopened
        }
    }
}

struct PauseWakeWordIntent: AppIntent {
    static let title: LocalizedStringResource = "Pause Wake Word"
    static let description = IntentDescription("Stops listening for \"Hey Claude\" for a while so dictation and other apps can use the microphone.")
    static let openAppWhenRun = false

    @Parameter(title: "For", default: .fifteenMinutes)
    var length: WakeWordPauseOption

    static var parameterSummary: some ParameterSummary {
        Summary("Pause the wake word for \(\.$length)")
    }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        WakeWordPause.shared.pause(length.duration)
        return .result(dialog: "\"Hey Claude\" is paused – the microphone is free.")
    }
}

struct ResumeWakeWordIntent: AppIntent {
    static let title: LocalizedStringResource = "Resume Wake Word"
    static let description = IntentDescription("Starts listening for \"Hey Claude\" again.")
    /// iOS only lets an app start the microphone from the foreground
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        WakeWordPause.shared.resume()
        return .result()
    }
}

struct RayBanClaudeShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: PauseWakeWordIntent(),
            phrases: [
                "Pause wake word in \(.applicationName)",
                "Free the microphone in \(.applicationName)",
            ],
            shortTitle: "Pause Wake Word",
            systemImageName: "mic.slash"
        )
        AppShortcut(
            intent: ResumeWakeWordIntent(),
            phrases: ["Resume wake word in \(.applicationName)"],
            shortTitle: "Resume Wake Word",
            systemImageName: "mic"
        )
    }
}
