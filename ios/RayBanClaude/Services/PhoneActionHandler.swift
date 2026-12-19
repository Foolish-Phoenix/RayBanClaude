import Foundation
import Contacts
import CoreLocation
import EventKit
import MessageUI
import Photos
import SwiftUI
import UIKit
import UserNotifications

// MARK: - Models

/// Action that Claude triggers on the iPhone via the `phone_action` tool
struct PhoneAction: Identifiable {
    enum Kind: String {
        case timer, alarm, cancel_timer, call, message, navigate, reminder, save_photo, location
    }

    let id: String
    let kind: Kind
    var durationSeconds: Int?
    var time: String?
    /// Reminder: day as YYYY-MM-DD
    var date: String?
    var label: String?
    var contact: String?
    var number: String?
    var text: String?
    var destination: String?
}

struct RunningTimer: Identifiable, Equatable {
    let id: String
    let label: String
    let fireDate: Date
    let isAlarm: Bool
}

/// Confirmation before call, message or navigation (never without one). The app asks it aloud and the user
/// answers by voice ("yes", "no", "mobile", "the second one"); the card on screen only mirrors it.
struct ActionConfirmation: Identifiable, Equatable {
    struct Option: Identifiable, Equatable {
        let id = UUID()
        let label: String
        let value: String
        /// Phone type as it is spoken ("mobile", "home") – how the user picks a number by voice
        var detail: String? = nil
    }

    enum Kind: Equatable {
        case call
        case message(text: String)
        case navigate
    }

    let id = UUID()
    let kind: Kind
    let title: String
    let options: [Option]
    /// Who or where, as it is spoken ("John Dickey", "the airport")
    var subject: String = ""
    let created = Date()

    static func == (lhs: ActionConfirmation, rhs: ActionConfirmation) -> Bool { lhs.id == rhs.id }

    private var details: [String] { options.compactMap(\.detail) }

    /// What the app asks aloud. Example: "Call John Dickey, mobile?" · "Call John Dickey – mobile or home?"
    var spokenQuestion: String {
        let who = subject.isEmpty ? (options.first?.label ?? "") : subject
        let choice: String
        if options.count == 1 {
            choice = options[0].detail.map { ", \($0)" } ?? ""
        } else if Set(details).count == options.count {
            choice = " – " + details.joined(separator: ", ").replacingLastOccurrence(of: ", ", with: " or ")
        } else {
            choice = " – the first number or the second?"
        }
        let ask = options.count == 1 ? "?" : (choice.hasSuffix("?") ? "" : "?")
        switch kind {
        case .call: return "Call \(who)\(choice)\(ask)"
        case .message(let text): return "Text \(who)\(choice), saying: \(text). Send it?"
        case .navigate: return "Start the route to \(who)?"
        }
    }

    /// The option the user named: its phone type ("mobile") or its place ("first", "second", "two")
    func choose(_ spoken: String) -> Option? {
        let words = Set(spoken.lowercased().components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty })
        let byDetail = options.filter { option in
            guard let detail = option.detail?.lowercased() else { return false }
            return detail.components(separatedBy: CharacterSet.alphanumerics.inverted).contains { !$0.isEmpty && words.contains($0) }
        }
        if byDetail.count == 1 { return byDetail[0] }
        let ordinals: [[String]] = [["first", "one", "1"], ["second", "two", "2"], ["third", "three", "3"], ["fourth", "four", "4"]]
        let index = ordinals.firstIndex { names in names.contains { words.contains($0) } }
        return index.flatMap { options.indices.contains($0) ? options[$0] : nil }
    }
}

private extension String {
    func replacingLastOccurrence(of target: String, with replacement: String) -> String {
        guard let range = range(of: target, options: .backwards) else { return self }
        return replacingCharacters(in: range, with: replacement)
    }
}

/// What happened after a yes
enum ConfirmOutcome {
    case done
    /// The iPhone is locked or the app is in the background – iOS lets no app call from there; it runs when
    /// the user opens Balaur (the notification) within a couple of minutes
    case waitingForUnlock
}

struct MessageDraft: Identifiable {
    let id = UUID()
    let recipient: String
    let text: String
}

struct ActionResult {
    let ok: Bool
    let message: String
}

// MARK: - Execution

/// Executes phone actions. Contacts are only searched locally – phone numbers are
/// never sent to Claude, only name and type (“Mom (Mobile)”).
@MainActor
final class PhoneActionHandler: NSObject, ObservableObject {
    @Published private(set) var timers: [RunningTimer] = []
    @Published var confirmation: ActionConfirmation?
    @Published var messageDraft: MessageDraft?

    /// Timer/alarm expired while the app is open → announce it
    var onTimerFired: ((RunningTimer) -> Void)?
    /// Returns the photo Claude just saw (or takes a new one) – for save_photo
    var latestPhoto: (() async -> Data?)?
    /// Memory for “Remember where I parked”
    weak var memory: MemoryStore?
    /// A tapped “Open Balaur” notification carries a link into the app (e.g. the gallery with a search)
    var onOpenLink: ((URL) -> Void)?

    private let center = UNUserNotificationCenter.current()
    private let contactStore = CNContactStore()
    private let eventStore = EKEventStore()
    private let locator = LocationProvider()
    private var fallbackTasks: [String: Task<Void, Never>] = [:]
    private static let idPrefix = "raybanclaude.timer."

    override init() {
        super.init()
        center.delegate = self
        Task { await refreshTimers() }
    }

    func handle(_ action: PhoneAction) async -> ActionResult {
        switch action.kind {
        case .timer:
            guard let seconds = action.durationSeconds, seconds > 0 else { return ActionResult(ok: false, message: "Duration missing") }
            return await schedule(label: action.label ?? "Timer", fireDate: Date().addingTimeInterval(TimeInterval(seconds)),
                                  trigger: UNTimeIntervalNotificationTrigger(timeInterval: TimeInterval(seconds), repeats: false),
                                  isAlarm: false)
        case .alarm:
            guard let next = Self.nextOccurrence(of: action.time) else {
                return ActionResult(ok: false, message: "Time not understood")
            }
            return await schedule(label: action.label ?? "Alarm", fireDate: next.date,
                                  trigger: UNCalendarNotificationTrigger(dateMatching: next.components, repeats: false),
                                  isAlarm: true)
        case .cancel_timer:
            return await cancelTimers(matching: action.label)
        case .call:
            return await prepareContactAction(action, kind: .call, verb: "Call")
        case .message:
            guard let text = action.text, !text.isEmpty else { return ActionResult(ok: false, message: "Message text missing") }
            return await prepareContactAction(action, kind: .message(text: text), verb: "Message")
        case .navigate:
            guard let destination = action.destination, !destination.isEmpty else {
                return ActionResult(ok: false, message: "Destination missing")
            }
            confirmation = ActionConfirmation(kind: .navigate, title: "Start route to “\(destination)”?",
                                              options: [.init(label: "Start route", value: destination)], subject: destination)
            return ActionResult(ok: true, message: Self.askingMessage("route to \(destination)"))
        case .reminder:
            guard let text = action.text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else {
                return ActionResult(ok: false, message: "What should I remind you of?")
            }
            return await addReminder(title: text, date: action.date, time: action.time)
        case .save_photo:
            return await savePhoto()
        case .location:
            return await locate(label: action.label)
        }
    }

    // MARK: Reminders (Reminders app)

    private func addReminder(title: String, date: String?, time: String?) async -> ActionResult {
        let granted = (try? await eventStore.requestFullAccessToReminders()) ?? false
        guard granted else {
            return ActionResult(ok: false, message: "No access to Reminders – allow it in iOS Settings for Balaur")
        }
        guard let list = eventStore.defaultCalendarForNewReminders() else {
            return ActionResult(ok: false, message: "No reminders list found")
        }
        let reminder = EKReminder(eventStore: eventStore)
        reminder.title = String(title.prefix(200))
        reminder.calendar = list
        let due = Self.dueDate(date: date, time: time)
        if let due {
            reminder.dueDateComponents = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: due)
            reminder.addAlarm(EKAlarm(absoluteDate: due))
        }
        do {
            try eventStore.save(reminder, commit: true)
        } catch {
            print("[Action] Reminder not saved: \(error.localizedDescription)")
            return ActionResult(ok: false, message: "Reminder could not be saved")
        }
        let when = due.map { " for \(Self.dueFormatter.string(from: $0))" } ?? ""
        return ActionResult(ok: true, message: "Reminder “\(reminder.title ?? title)”\(when) saved")
    }

    /// Due date from “YYYY-MM-DD” and/or “HH:MM” (date only → 9 a.m., time only → next occurrence)
    static func dueDate(date: String?, time: String?) -> Date? {
        let clock = (time ?? "").split(separator: ":").compactMap { Int($0) }
        let hasTime = clock.count == 2 && (0...23).contains(clock[0]) && (0...59).contains(clock[1])
        guard let date, !date.isEmpty else {
            return hasTime ? nextOccurrence(of: time)?.date : nil
        }
        let day = date.split(separator: "-").compactMap { Int($0) }
        guard day.count == 3 else { return nil }
        let components = DateComponents(year: day[0], month: day[1], day: day[2],
                                        hour: hasTime ? clock[0] : 9, minute: hasTime ? clock[1] : 0)
        return Calendar.current.date(from: components)
    }

    private static let dueFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US")
        f.dateFormat = "EEEE, MMMM d, HH:mm"
        return f
    }()

    // MARK: Save photo to the photo library

    private func savePhoto() async -> ActionResult {
        guard let data = await latestPhoto?() else {
            return ActionResult(ok: false, message: "No photo available – is the camera ready?")
        }
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else {
            return ActionResult(ok: false, message: "No access to Photos – allow it in iOS Settings for Balaur")
        }
        do {
            try await PHPhotoLibrary.shared().performChanges {
                PHAssetCreationRequest.forAsset().addResource(with: .photo, data: data, options: nil)
            }
            return ActionResult(ok: true, message: "Photo saved to the photo library")
        } catch {
            print("[Action] Photo not saved: \(error.localizedDescription)")
            return ActionResult(ok: false, message: "Photo could not be saved")
        }
    }

    // MARK: Location (“Where am I?”, “Remember where I parked”)

    private func locate(label: String?) async -> ActionResult {
        let place: String
        do {
            place = try await locator.currentAddress()
        } catch {
            return ActionResult(ok: false, message: error.localizedDescription)
        }
        guard let label = label?.trimmingCharacters(in: .whitespacesAndNewlines), !label.isEmpty else {
            return ActionResult(ok: true, message: "Current location: \(place)")
        }
        let stamp = Self.stampFormatter.string(from: Date())
        guard memory?.add("\(label): \(place) (\(stamp))") != nil else {
            return ActionResult(ok: true, message: "Location: \(place) – memory is off, not saved")
        }
        return ActionResult(ok: true, message: "Remembered – \(label): \(place)")
    }

    private static let stampFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US")
        f.dateFormat = "M/d, HH:mm"
        return f
    }()

    // MARK: Timers and alarms

    private func schedule(label: String, fireDate: Date, trigger: UNNotificationTrigger, isAlarm: Bool) async -> ActionResult {
        let id = Self.idPrefix + UUID().uuidString
        let timer = RunningTimer(id: id, label: label, fireDate: fireDate, isAlarm: isAlarm)
        let allowed = (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
        if allowed {
            let content = UNMutableNotificationContent()
            content.title = isAlarm ? "⏰ \(label)" : "⏱ \(label)"
            content.body = isAlarm ? "It is \(Self.timeFormatter.string(from: fireDate))." : "The timer has expired."
            content.sound = .default
            content.interruptionLevel = .timeSensitive
            do {
                try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
            } catch {
                return ActionResult(ok: false, message: "Timer could not be set")
            }
        } else {
            // Without notifications: only while the app is open
            fallbackTasks[id] = Task { [weak self] in
                try? await Task.sleep(nanoseconds: UInt64(max(0, fireDate.timeIntervalSinceNow) * 1_000_000_000))
                guard !Task.isCancelled else { return }
                self?.fire(id: id)
            }
        }
        timers.append(timer)
        timers.sort { $0.fireDate < $1.fireDate }
        let when = isAlarm ? "at \(Self.timeFormatter.string(from: fireDate))" : Self.describe(duration: fireDate.timeIntervalSinceNow)
        let note = allowed ? "" : " (notifications are off – only rings while the app is open)"
        return ActionResult(ok: true, message: "\(isAlarm ? "Alarm" : "Timer") “\(label)” set \(when)\(note)")
    }

    func cancelTimers(matching label: String?) async -> ActionResult {
        let query = label?.trimmingCharacters(in: .whitespaces).lowercased() ?? ""
        let matching = timers.filter { query.isEmpty || $0.label.lowercased().contains(query) }
        guard !matching.isEmpty else { return ActionResult(ok: false, message: "No matching timer is running") }
        let ids = matching.map(\.id)
        center.removePendingNotificationRequests(withIdentifiers: ids)
        ids.forEach { fallbackTasks.removeValue(forKey: $0)?.cancel() }
        timers.removeAll { ids.contains($0.id) }
        return ActionResult(ok: true, message: "\(matching.count) timer(s)/alarm(s) deleted")
    }

    /// “Would you like me to open the app?” – yes: a notification that opens the app at `link` when tapped
    /// (iOS does not let an app bring itself to the front)
    func postOpenAppNotification(body: String, link: URL) async -> Bool {
        let settings = await center.notificationSettings()
        if settings.authorizationStatus == .notDetermined {
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
        }
        let content = UNMutableNotificationContent()
        content.title = "Balaur"
        content.body = body
        content.sound = .default
        content.userInfo = [Self.linkKey: link.absoluteString]
        let request = UNNotificationRequest(identifier: "raybanclaude.open.\(UUID().uuidString)", content: content, trigger: nil)
        return (try? await center.add(request)) != nil
    }

    nonisolated static let linkKey = "raybanclaude.link"

    /// Delete a specific timer (tap on the timer in the app)
    func cancel(_ timer: RunningTimer) {
        center.removePendingNotificationRequests(withIdentifiers: [timer.id])
        fallbackTasks.removeValue(forKey: timer.id)?.cancel()
        timers.removeAll { $0.id == timer.id }
    }

    private func fire(id: String) {
        guard let timer = timers.first(where: { $0.id == id }) else { return }
        timers.removeAll { $0.id == id }
        fallbackTasks.removeValue(forKey: id)
        onTimerFired?(timer)
    }

    /// Remove expired entries (e.g. after the app was in the background)
    func refreshTimers() async {
        guard !DemoMode.isActive else { return }
        let pending = Set(await center.pendingNotificationRequests().map(\.identifier))
        timers.removeAll { !pending.contains($0.id) && fallbackTasks[$0.id] == nil }
    }

    /// Next occurrence of a time “HH:MM” (today or tomorrow)
    static func nextOccurrence(of time: String?) -> (components: DateComponents, date: Date)? {
        let parts = (time ?? "").split(separator: ":").compactMap { Int($0) }
        guard parts.count == 2, (0...23).contains(parts[0]), (0...59).contains(parts[1]) else { return nil }
        let components = DateComponents(hour: parts[0], minute: parts[1])
        guard let date = Calendar.current.nextDate(after: Date(), matching: components, matchingPolicy: .nextTime) else { return nil }
        return (components, date)
    }

    static func describe(duration: TimeInterval) -> String {
        let total = Int(duration.rounded())
        let hours = total / 3600, minutes = (total % 3600) / 60, seconds = total % 60
        let parts = [
            hours > 0 ? "\(hours) hr" : nil,
            minutes > 0 ? "\(minutes) min" : nil,
            hours == 0 && seconds > 0 ? "\(seconds) sec" : nil,
        ].compactMap { $0 }
        return "for " + (parts.isEmpty ? "0 sec" : parts.joined(separator: " "))
    }

    private static let timeFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US")
        f.dateFormat = "HH:mm"
        return f
    }()

    // MARK: Call and message

    private func prepareContactAction(_ action: PhoneAction, kind: ActionConfirmation.Kind, verb: String) async -> ActionResult {
        if let number = action.number, !number.isEmpty {
            confirmation = ActionConfirmation(kind: kind, title: "\(verb) \(number)?", options: [.init(label: number, value: number)],
                                              subject: number)
            return ActionResult(ok: true, message: Self.askingMessage("\(verb) the given number"))
        }
        guard let name = action.contact, !name.isEmpty else { return ActionResult(ok: false, message: "Contact missing") }

        let granted = (try? await contactStore.requestAccess(for: .contacts)) ?? false
        guard granted else {
            return ActionResult(ok: false, message: "No access to Contacts – allow it in iOS Settings for Balaur")
        }
        let options = await Self.findNumbers(for: name, in: contactStore)
        guard !options.isEmpty else { return ActionResult(ok: false, message: "No contact “\(name)” with a phone number found") }

        let spokenName = options.first.map { $0.label.components(separatedBy: " (").first ?? $0.label } ?? name
        confirmation = ActionConfirmation(kind: kind, title: "\(verb) \(spokenName)?", options: options, subject: spokenName)
        // Only names and number type go to Claude – no phone numbers
        let summary = options.count == 1 ? options[0].label : "\(options.count) numbers to choose from"
        return ActionResult(ok: true, message: Self.askingMessage("\(verb) \(summary)"))
    }

    /// Contact search off the main thread (CNContactStore blocks)
    private static func findNumbers(for name: String, in store: CNContactStore) async -> [ActionConfirmation.Option] {
        await Task.detached(priority: .userInitiated) {
            let keys: [CNKeyDescriptor] = [
                CNContactFormatter.descriptorForRequiredKeys(for: .fullName),
                CNContactNicknameKey as CNKeyDescriptor,
                CNContactPhoneNumbersKey as CNKeyDescriptor,
            ]
            let contacts = (try? store.unifiedContacts(matching: CNContact.predicateForContacts(matchingName: name), keysToFetch: keys)) ?? []
            return contacts.prefix(5).flatMap { contact -> [ActionConfirmation.Option] in
                let display = CNContactFormatter.string(from: contact, style: .fullName) ?? contact.nickname
                return contact.phoneNumbers.prefix(4).map { labeled in
                    let kind = labeled.label.map { CNLabeledValue<NSString>.localizedString(forLabel: $0) } ?? "Phone"
                    return ActionConfirmation.Option(label: "\(display) (\(kind))", value: labeled.value.stringValue,
                                                     detail: kind.lowercased())
                }
            }
        }.value
    }

    // MARK: Asking

    /// The result Claude gets: the iPhone asks aloud and handles the answer itself
    private static func askingMessage(_ what: String) -> String {
        "The iPhone is asking the user aloud now (\(what)) and handles their yes or no itself – do not reply or ask again."
    }

    // MARK: Confirming

    /// Calls and texts through the user's own Shortcuts ("Balaur Call", "Balaur Text"): no iOS pop-up, no Send tap
    var useShortcuts = false
    static let callShortcut = "Balaur Call"
    static let textShortcut = "Balaur Text"
    /// How long a yes waits for the user to unlock the iPhone
    private static let unlockWait: TimeInterval = 120
    private var waitingForUnlock: (option: ActionConfirmation.Option, kind: ActionConfirmation.Kind, since: Date)?
    /// What to do if a shortcut is missing: the normal way (iOS pop-up / Send tap)
    private var shortcutFallback: (option: ActionConfirmation.Option, kind: ActionConfirmation.Kind)?

    @discardableResult
    func confirm(_ option: ActionConfirmation.Option) async -> ConfirmOutcome {
        guard let pending = confirmation else { return .done }
        confirmation = nil
        guard UIApplication.shared.applicationState == .active else {
            waitingForUnlock = (option, pending.kind, Date())
            let verb: String
            switch pending.kind {
            case .call: verb = "call"
            case .message: verb = "send the message to"
            case .navigate: verb = "start the route to"
            }
            _ = await postOpenAppNotification(body: "Tap to \(verb) \(pending.subject.isEmpty ? option.label : pending.subject)",
                                              link: Self.confirmedLink)
            return .waitingForUnlock
        }
        run(option, kind: pending.kind)
        return .done
    }

    static let confirmedLink = URL(string: "raybanclaude://confirmed")!

    /// The app came to the front (unlocked, or the notification was tapped): run a yes that waited
    func runWaitingAction() {
        guard let waiting = waitingForUnlock else { return }
        waitingForUnlock = nil
        guard Date().timeIntervalSince(waiting.since) < Self.unlockWait else { return }
        run(waiting.option, kind: waiting.kind)
    }

    private func run(_ option: ActionConfirmation.Option, kind: ActionConfirmation.Kind) {
        let digits = option.value.filter { $0.isNumber || $0 == "+" }
        switch kind {
        case .call:
            if useShortcuts, runShortcut(Self.callShortcut, input: digits) {
                shortcutFallback = (option, kind)
                return
            }
            if let url = URL(string: "tel://\(digits)") { UIApplication.shared.open(url) }
        case .message(let text):
            let payload = (try? JSONSerialization.data(withJSONObject: ["to": digits, "text": text])).flatMap { String(data: $0, encoding: .utf8) }
            if useShortcuts, let payload, runShortcut(Self.textShortcut, input: payload) {
                shortcutFallback = (option, kind)
                return
            }
            composeMessage(to: option.value, text: text)
        case .navigate:
            var comps = URLComponents(string: "https://maps.apple.com/")
            comps?.queryItems = [URLQueryItem(name: "daddr", value: option.value)]
            if let url = comps?.url { UIApplication.shared.open(url) }
        }
    }

    private func composeMessage(to recipient: String, text: String) {
        if MFMessageComposeViewController.canSendText() {
            messageDraft = MessageDraft(recipient: recipient, text: text)
        } else if let url = URL(string: "sms:\(recipient.filter { $0.isNumber || $0 == "+" })") {
            UIApplication.shared.open(url)
        }
    }

    /// shortcuts://x-callback-url/run-shortcut – Shortcuts comes back to Balaur afterwards (or with an error)
    private func runShortcut(_ name: String, input: String) -> Bool {
        var comps = URLComponents()
        comps.scheme = "shortcuts"
        comps.host = "x-callback-url"
        comps.path = "/run-shortcut"
        comps.queryItems = [
            URLQueryItem(name: "name", value: name),
            URLQueryItem(name: "input", value: "text"),
            URLQueryItem(name: "text", value: input),
            URLQueryItem(name: "x-success", value: "raybanclaude://shortcut-done"),
            URLQueryItem(name: "x-cancel", value: "raybanclaude://shortcut-done"),
            URLQueryItem(name: "x-error", value: "raybanclaude://shortcut-failed"),
        ]
        guard let url = comps.url, UIApplication.shared.canOpenURL(url) else { return false }
        UIApplication.shared.open(url)
        return true
    }

    /// Shortcuts reported an error (usually: the shortcut is not set up) → the normal way, with the iOS pop-up
    func shortcutFailed() -> String? {
        guard let fallback = shortcutFallback else { return nil }
        shortcutFallback = nil
        let name: String
        switch fallback.kind {
        case .call: name = Self.callShortcut
        case .message: name = Self.textShortcut
        case .navigate: return nil
        }
        useShortcuts = false
        run(fallback.option, kind: fallback.kind)
        useShortcuts = true
        return name
    }

    func shortcutFinished() {
        shortcutFallback = nil
    }

    func dismissConfirmation() {
        confirmation = nil
    }

    /// For demo mode only (screenshots)
    func showDemo(timerLabel: String, seconds: TimeInterval, confirmation: ActionConfirmation?) {
        timers = [RunningTimer(id: "demo", label: timerLabel, fireDate: Date().addingTimeInterval(seconds), isAlarm: false)]
        self.confirmation = confirmation
    }
}

// MARK: - Notifications in the foreground

extension PhoneActionHandler: UNUserNotificationCenterDelegate {
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        let id = notification.request.identifier
        Task { @MainActor in self.fire(id: id) }
        completionHandler([.banner, .sound])
    }

    /// Notification tapped: open the link it carries
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler completionHandler: @escaping () -> Void) {
        let link = (response.notification.request.content.userInfo[Self.linkKey] as? String).flatMap(URL.init(string:))
        Task { @MainActor in
            if let link { self.onOpenLink?(link) }
        }
        completionHandler()
    }
}

// MARK: - Message sheet

/// System sheet for sending an SMS/iMessage – the user taps “Send” themselves.
struct MessageComposeView: UIViewControllerRepresentable {
    let draft: MessageDraft
    let onFinish: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onFinish: onFinish) }

    func makeUIViewController(context: Context) -> MFMessageComposeViewController {
        let controller = MFMessageComposeViewController()
        controller.recipients = [draft.recipient]
        controller.body = draft.text
        controller.messageComposeDelegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ uiViewController: MFMessageComposeViewController, context: Context) {}

    final class Coordinator: NSObject, MFMessageComposeViewControllerDelegate {
        let onFinish: () -> Void
        init(onFinish: @escaping () -> Void) { self.onFinish = onFinish }

        func messageComposeViewController(_ controller: MFMessageComposeViewController, didFinishWith result: MessageComposeResult) {
            onFinish()
        }
    }
}
