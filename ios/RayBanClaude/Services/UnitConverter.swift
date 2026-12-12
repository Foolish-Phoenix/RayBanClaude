import Foundation

/// "Convert 5 inches to centimeters", "how many cups in a liter", "350 fahrenheit in celsius" –
/// answered on the iPhone at once, without the PC or the internet.
enum UnitConverter {
    private struct Named {
        let unit: Dimension
        let singular: String
        let plural: String
    }

    private static func named(_ unit: Dimension, _ singular: String, _ plural: String? = nil) -> Named {
        Named(unit: unit, singular: singular, plural: plural ?? singular + "s")
    }

    /// Spoken names → unit. "ounce" is both a weight and a volume; the other unit decides which one is meant.
    private static let table: [(aliases: [String], unit: Named)] = [
        (["mm", "millimeter", "millimeters", "millimetre", "millimetres"], named(UnitLength.millimeters, "millimeter")),
        (["cm", "centimeter", "centimeters", "centimetre", "centimetres"], named(UnitLength.centimeters, "centimeter")),
        (["m", "meter", "meters", "metre", "metres"], named(UnitLength.meters, "meter")),
        (["km", "kilometer", "kilometers", "kilometre", "kilometres"], named(UnitLength.kilometers, "kilometer")),
        (["inch", "inches"], named(UnitLength.inches, "inch", "inches")),
        (["ft", "foot", "feet"], named(UnitLength.feet, "foot", "feet")),
        (["yd", "yard", "yards"], named(UnitLength.yards, "yard")),
        (["mile", "miles"], named(UnitLength.miles, "mile")),
        (["g", "gram", "grams", "gramme", "grammes"], named(UnitMass.grams, "gram")),
        (["kg", "kilo", "kilos", "kilogram", "kilograms"], named(UnitMass.kilograms, "kilogram")),
        (["oz", "ounce", "ounces"], named(UnitMass.ounces, "ounce")),
        (["lb", "lbs", "pound", "pounds"], named(UnitMass.pounds, "pound")),
        (["stone", "stones"], named(UnitMass.stones, "stone")),
        (["ml", "milliliter", "milliliters", "millilitre", "millilitres"], named(UnitVolume.milliliters, "milliliter")),
        (["l", "liter", "liters", "litre", "litres"], named(UnitVolume.liters, "liter")),
        (["cup", "cups"], named(UnitVolume.cups, "cup")),
        (["tbsp", "tablespoon", "tablespoons"], named(UnitVolume.tablespoons, "tablespoon")),
        (["tsp", "teaspoon", "teaspoons"], named(UnitVolume.teaspoons, "teaspoon")),
        (["fl oz", "fluid ounce", "fluid ounces", "oz", "ounce", "ounces"], named(UnitVolume.fluidOunces, "fluid ounce")),
        (["pint", "pints"], named(UnitVolume.pints, "pint")),
        (["quart", "quarts"], named(UnitVolume.quarts, "quart")),
        (["gallon", "gallons"], named(UnitVolume.gallons, "gallon")),
        (["celsius", "centigrade", "c", "°c"], named(UnitTemperature.celsius, "degree Celsius", "degrees Celsius")),
        (["fahrenheit", "f", "°f"], named(UnitTemperature.fahrenheit, "degree Fahrenheit", "degrees Fahrenheit")),
        (["kelvin"], named(UnitTemperature.kelvin, "kelvin", "kelvin")),
        (["mph", "miles per hour", "miles an hour"], named(UnitSpeed.milesPerHour, "mile per hour", "miles per hour")),
        (["km/h", "kph", "kilometers per hour", "kilometres per hour", "kilometers an hour"],
         named(UnitSpeed.kilometersPerHour, "kilometer per hour", "kilometers per hour")),
    ]

    private static let numberWords: [String: Double] = [
        "a": 1, "an": 1, "one": 1, "half a": 0.5, "half an": 0.5, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
        "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "a dozen": 12,
    ]

    private static let number = #"(-?\d+(?:\.\d+)?|half an?|a dozen|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)"#
    private static let unitWords = #"([a-z°/. ]+?)"#
    /// "convert 5 inches to cm", "what is 350 fahrenheit in celsius", "2 cups in ml"
    private static let amountFirst = try! NSRegularExpression(
        pattern: #"^(?:convert |what(?:'s| is) |how much is )?"# + number + " " + unitWords + #" (?:to|in|into|as) "# + unitWords + "$")
    /// "how many cups in a liter", "how many grams is 3 ounces", "how many feet are in 2 miles"
    private static let howMany = try! NSRegularExpression(
        pattern: #"^how many "# + unitWords + #" (?:are |is )?(?:in|is|are|make|per) "# + number + " " + unitWords + "$")

    /// The spoken answer, or nil when this is not a unit conversion the iPhone can do
    static func answer(_ raw: String) -> String? {
        let text = raw.lowercased()
            .replacingOccurrences(of: #"(\d),(\d)"#, with: "$1$2", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: "?!.")))
        if let groups = match(amountFirst, text), let value = amount(groups[0]) {
            return convert(value, from: groups[1], to: groups[2])
        }
        if let groups = match(howMany, text), let value = amount(groups[1]) {
            return convert(value, from: groups[2], to: groups[0])
        }
        return nil
    }

    private static func convert(_ value: Double, from fromWords: String, to toWords: String) -> String? {
        let fromOptions = units(fromWords), toOptions = units(toWords)
        // The first pair of the same kind (an ounce next to cups is a fluid ounce)
        let pairs = fromOptions.flatMap { from in toOptions.map { (from, $0) } }
        guard let pair = pairs.first(where: { type(of: $0.0.unit) == type(of: $0.1.unit) && $0.0.unit != $0.1.unit }) else {
            return nil
        }
        let (from, to) = pair
        let result = Measurement(value: value, unit: from.unit).converted(to: to.unit).value
        let shown = format(result)
        let exact = abs((Double(shown.replacingOccurrences(of: ",", with: "")) ?? result) - result) < exactTolerance
        return "\(format(value)) \(value == 1 ? from.singular : from.plural) is \(exact ? "" : "about ")\(shown) \(result == 1 ? to.singular : to.plural)."
    }

    private static let exactTolerance = 1e-9

    private static func units(_ words: String) -> [Named] {
        var key = words.trimmingCharacters(in: .whitespaces)
        ["degrees ", "degree ", "the ", "a ", "an "].forEach { prefix in
            if key.hasPrefix(prefix) { key = String(key.dropFirst(prefix.count)) }
        }
        return table.filter { $0.aliases.contains(key) }.map(\.unit)
    }

    private static func amount(_ words: String) -> Double? {
        Double(words) ?? numberWords[words]
    }

    private static func match(_ regex: NSRegularExpression, _ text: String) -> [String]? {
        let range = NSRange(text.startIndex..., in: text)
        guard let found = regex.firstMatch(in: text, range: range) else { return nil }
        return (1..<found.numberOfRanges).map { index in
            Range(found.range(at: index), in: text).map { String(text[$0]) } ?? ""
        }
    }

    /// 2.54 → "2.54", 85.0486 → "85", 1609.344 → "1,609"
    private static func format(_ value: Double) -> String {
        let formatter = NumberFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.numberStyle = .decimal
        let size = abs(value)
        formatter.maximumFractionDigits = size < 10 ? 2 : size < 100 ? 1 : 0
        return formatter.string(from: NSNumber(value: value)) ?? String(value)
    }
}
