import Foundation

/// A one-tap button under an answer ("Copy part number", "Remind me", "Add to calendar", "Save contact").
/// The PC only sends kinds from an allowlist; nothing runs until the user taps.
struct ReplyAction: Identifiable, Equatable {
    enum Kind: Equatable {
        case copy(value: String)
        case remind(text: String, date: String?, time: String?)
        case calendar(title: String, date: String, time: String?)
        case contact(name: String, phone: String?, email: String?)
        /// A Google Docs / Drive link (the PC only sends those) – "Open the doc"
        case open(url: URL)
    }

    let id = UUID()
    let label: String
    let kind: Kind

    var icon: String {
        switch kind {
        case .copy: return "doc.on.doc"
        case .remind: return "bell"
        case .calendar: return "calendar.badge.plus"
        case .contact: return "person.crop.circle.badge.plus"
        case .open: return "arrow.up.right.square"
        }
    }

    /// From the PC's JSON – nil for anything unknown or incomplete
    init?(json: [String: Any]) {
        guard let label = json["label"] as? String, !label.isEmpty, let type = json["type"] as? String else { return nil }
        let text = { (key: String) in (json[key] as? String).flatMap { $0.isEmpty ? nil : $0 } }
        switch type {
        case "copy":
            guard let value = text("value") else { return nil }
            kind = .copy(value: value)
        case "remind":
            guard let body = text("text") else { return nil }
            kind = .remind(text: body, date: text("date"), time: text("time"))
        case "calendar":
            guard let title = text("title"), let date = text("date") else { return nil }
            kind = .calendar(title: title, date: date, time: text("time"))
        case "contact":
            guard let name = text("name"), text("phone") != nil || text("email") != nil else { return nil }
            kind = .contact(name: name, phone: text("phone"), email: text("email"))
        case "open":
            // Checked here too, not only on the PC: an https Google Docs / Drive address only
            guard let link = text("url"), let url = URL(string: link), url.scheme == "https",
                  ["docs.google.com", "drive.google.com"].contains(url.host ?? "") else { return nil }
            kind = .open(url: url)
        default:
            return nil
        }
        self.label = label
    }

    static func == (lhs: ReplyAction, rhs: ReplyAction) -> Bool { lhs.id == rhs.id }
}

/// Step-by-step or shopping mode: one item at a time ("next", "back", "repeat")
struct GuideState: Equatable {
    enum Kind: String { case steps, shopping }

    let title: String
    let kind: Kind
    let step: Int
    let total: Int
    let text: String

    /// nil for `{done: true}` or anything invalid
    init?(json: [String: Any]) {
        guard let title = json["title"] as? String, let text = json["text"] as? String,
              let kind = (json["kind"] as? String).flatMap(Kind.init(rawValue:)),
              let step = json["step"] as? Int, let total = json["total"] as? Int,
              step >= 1, total >= step else { return nil }
        self.title = title
        self.kind = kind
        self.step = step
        self.total = total
        self.text = text
    }

    static func isDone(_ json: [String: Any]) -> Bool { json["done"] as? Bool == true }
}

/// A note in the notes folder on the server
struct NoteInfo: Identifiable, Equatable {
    var id: String { folder.isEmpty ? name : "\(folder)/\(name)" }
    let name: String
    let folder: String
    let summary: String
    let updated: Date

    init?(json: [String: Any]) {
        guard let name = json["name"] as? String else { return nil }
        self.name = name
        folder = json["folder"] as? String ?? ""
        summary = json["summary"] as? String ?? ""
        updated = Date(timeIntervalSince1970: (json["updated"] as? Double ?? 0) / 1000)
    }
}
