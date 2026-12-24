import Contacts
import EventKit
import Foundation
import UIKit

/// Runs a one-tap button under an answer. Only after the user tapped it – never by itself.
@MainActor
enum ReplyActionRunner {
    private static let eventStore = EKEventStore()
    /// A calendar entry without an end time lasts an hour
    private static let defaultEventLength: TimeInterval = 3600

    static func run(_ action: ReplyAction, phoneActions: PhoneActionHandler) async -> ActionResult {
        switch action.kind {
        case .copy(let value):
            UIPasteboard.general.string = value
            return ActionResult(ok: true, message: "Copied “\(value)”")
        case .remind(let text, let date, let time):
            let reminder = PhoneAction(id: UUID().uuidString, kind: .reminder, durationSeconds: nil, time: time, date: date,
                                       label: nil, contact: nil, number: nil, text: text, destination: nil)
            return await phoneActions.handle(reminder)
        case .calendar(let title, let date, let time):
            return await addEvent(title: title, date: date, time: time)
        case .contact(let name, let phone, let email):
            return await saveContact(name: name, phone: phone, email: email)
        case .open(let url):
            // The Google Docs app if installed (it handles these links), otherwise Safari
            let opened = await UIApplication.shared.open(url)
            return ActionResult(ok: opened, message: opened ? "Opened" : "Could not open the link")
        }
    }

    private static func addEvent(title: String, date: String, time: String?) async -> ActionResult {
        let granted = (try? await eventStore.requestWriteOnlyAccessToEvents()) ?? false
        guard granted else { return ActionResult(ok: false, message: "No access to Calendar – allow it in iOS Settings for Balaur") }
        guard let start = PhoneActionHandler.dueDate(date: date, time: time) else {
            return ActionResult(ok: false, message: "Date not understood")
        }
        let event = EKEvent(eventStore: eventStore)
        event.title = String(title.prefix(200))
        event.calendar = eventStore.defaultCalendarForNewEvents
        event.isAllDay = time == nil
        event.startDate = start
        event.endDate = start.addingTimeInterval(defaultEventLength)
        do {
            try eventStore.save(event, span: .thisEvent, commit: true)
        } catch {
            print("[Action] Event not saved: \(error.localizedDescription)")
            return ActionResult(ok: false, message: "The calendar entry could not be saved")
        }
        return ActionResult(ok: true, message: "“\(event.title ?? title)” added to your calendar")
    }

    private static func saveContact(name: String, phone: String?, email: String?) async -> ActionResult {
        let store = CNContactStore()
        let granted = (try? await store.requestAccess(for: .contacts)) ?? false
        guard granted else { return ActionResult(ok: false, message: "No access to Contacts – allow it in iOS Settings for Balaur") }
        let contact = CNMutableContact()
        let parts = name.split(separator: " ", maxSplits: 1).map(String.init)
        contact.givenName = parts.first ?? name
        if parts.count > 1 { contact.familyName = parts[1] }
        if let phone { contact.phoneNumbers = [CNLabeledValue(label: CNLabelPhoneNumberMain, value: CNPhoneNumber(stringValue: phone))] }
        if let email { contact.emailAddresses = [CNLabeledValue(label: CNLabelWork, value: email as NSString)] }
        let request = CNSaveRequest()
        request.add(contact, toContainerWithIdentifier: nil)
        do {
            try store.execute(request)
        } catch {
            print("[Action] Contact not saved: \(error.localizedDescription)")
            return ActionResult(ok: false, message: "The contact could not be saved")
        }
        return ActionResult(ok: true, message: "\(name) saved to your contacts")
    }
}

/// Morning briefing: what the iPhone knows about today, handed to Claude (who adds the weather)
@MainActor
enum BriefingCollector {
    private static let eventStore = EKEventStore()
    private static let maxItems = 8

    static func collect(timers: [RunningTimer], glassesBattery: Int?) async -> String {
        var parts: [String] = []
        let now = Date()
        parts.append("now \(now.formatted(date: .complete, time: .shortened))")
        let events = await todaysEvents()
        if let events { parts.append(events.isEmpty ? "calendar: nothing today" : "calendar: \(events.joined(separator: "; "))") }
        let reminders = await dueReminders()
        if let reminders, !reminders.isEmpty { parts.append("reminders due: \(reminders.joined(separator: "; "))") }
        if !timers.isEmpty {
            parts.append("timers: " + timers.map { "\($0.label) at \($0.fireDate.formatted(date: .omitted, time: .shortened))" }.joined(separator: "; "))
        }
        if let glassesBattery { parts.append("glasses battery \(glassesBattery)%") }
        UIDevice.current.isBatteryMonitoringEnabled = true
        let phone = UIDevice.current.batteryLevel
        if phone >= 0 { parts.append("phone battery \(Int((phone * 100).rounded()))%") }
        return parts.joined(separator: " | ")
    }

    /// nil = no access (then the briefing just leaves the calendar out)
    private static func todaysEvents() async -> [String]? {
        guard (try? await eventStore.requestFullAccessToEvents()) == true else { return nil }
        let calendar = Calendar.current
        let start = calendar.startOfDay(for: Date())
        guard let end = calendar.date(byAdding: .day, value: 1, to: start) else { return nil }
        let predicate = eventStore.predicateForEvents(withStart: start, end: end, calendars: nil)
        return eventStore.events(matching: predicate)
            .sorted { $0.startDate < $1.startDate }
            .prefix(maxItems)
            .map { event in
                let title = event.title ?? "Event"
                return event.isAllDay ? "\(title) (all day)" : "\(title) at \(event.startDate.formatted(date: .omitted, time: .shortened))"
            }
    }

    private static func dueReminders() async -> [String]? {
        guard (try? await eventStore.requestFullAccessToReminders()) == true else { return nil }
        let calendar = Calendar.current
        guard let endOfDay = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: Date())) else { return nil }
        let predicate = eventStore.predicateForIncompleteReminders(withDueDateStarting: nil, ending: endOfDay, calendars: nil)
        let reminders: [EKReminder] = await withCheckedContinuation { continuation in
            eventStore.fetchReminders(matching: predicate) { continuation.resume(returning: $0 ?? []) }
        }
        return reminders.prefix(maxItems).compactMap(\.title)
    }
}
