import Foundation
import UIKit
import Vision

/// On-device look at a photo (Apple Vision, nothing leaves the iPhone):
/// what is in it (for the gallery search) and where small text is (for a sharp crop Claude can read).
enum PhotoAnalyzer {
    struct Result {
        /// Things recognized in the photo, most certain first ("wood", "tool", "outdoor")
        let labels: [String]
        /// Text read from the photo
        let text: String
        /// Sharp crop around small text, if there is any worth enlarging
        let smallTextCrop: Data?
    }

    /// Labels below this confidence are left out
    private static let minLabelConfidence: Float = 0.3
    private static let maxLabels = 6
    /// A line of text lower than this share of the photo's height counts as "small"
    private static let smallTextHeight: CGFloat = 0.035
    /// The crop must be clearly smaller than the photo, otherwise it adds nothing
    private static let maxCropArea: CGFloat = 0.45
    private static let cropPadding: CGFloat = 0.04
    private static let maxTextChars = 600
    private static let cropJPEGQuality: CGFloat = 0.9

    /// Runs off the main thread; nil if the image cannot be read
    static func analyze(_ jpeg: Data) async -> Result? {
        await Task.detached(priority: .utility) { analyzeNow(jpeg) }.value
    }

    private static func analyzeNow(_ jpeg: Data) -> Result? {
        guard let image = UIImage(data: jpeg), let cgImage = image.cgImage else { return nil }
        let classify = VNClassifyImageRequest()
        let read = VNRecognizeTextRequest()
        read.recognitionLevel = .accurate
        read.usesLanguageCorrection = true
        let handler = VNImageRequestHandler(cgImage: cgImage, orientation: cgOrientation(image.imageOrientation))
        guard (try? handler.perform([classify, read])) != nil else { return nil }

        let labels = (classify.results ?? [])
            .filter { $0.confidence >= minLabelConfidence }
            .prefix(maxLabels)
            .map { $0.identifier.replacingOccurrences(of: "_", with: " ") }
        let lines = read.results ?? []
        let text = lines.compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ")
        return Result(labels: Array(labels), text: String(text.prefix(maxTextChars)),
                      smallTextCrop: crop(image, around: lines.filter { $0.boundingBox.height < smallTextHeight }))
    }

    /// All text in a photo, in reading order – for "read this" without the PC
    static func readText(_ jpeg: Data) async -> String? {
        await Task.detached(priority: .userInitiated) { () -> String? in
            guard let image = UIImage(data: jpeg), let cgImage = image.cgImage else { return nil }
            let read = VNRecognizeTextRequest()
            read.recognitionLevel = .accurate
            read.usesLanguageCorrection = true
            let handler = VNImageRequestHandler(cgImage: cgImage, orientation: cgOrientation(image.imageOrientation))
            guard (try? handler.perform([read])) != nil else { return nil }
            let text = (read.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
            return String(text.prefix(maxReadAloudChars))
        }.value
    }

    /// Reading a whole page aloud takes too long – longer text is cut
    private static let maxReadAloudChars = 1500

    /// Crop around all small text lines (Vision boxes are normalized, origin bottom-left)
    private static func crop(_ image: UIImage, around lines: [VNRecognizedTextObservation]) -> Data? {
        guard let first = lines.first else { return nil }
        let box = lines.dropFirst().reduce(first.boundingBox) { $0.union($1.boundingBox) }
            .insetBy(dx: -cropPadding, dy: -cropPadding)
            .intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
        guard box.width * box.height < maxCropArea, box.width > 0, box.height > 0 else { return nil }
        // Draw the photo upright first, so the box matches what the user sees
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1 // one pixel per point – the screen's scale would triple the memory
        let upright = UIGraphicsImageRenderer(size: image.size, format: format).image { _ in image.draw(at: .zero) }
        guard let cg = upright.cgImage else { return nil }
        let width = CGFloat(cg.width), height = CGFloat(cg.height)
        let rect = CGRect(x: box.minX * width, y: (1 - box.maxY) * height, width: box.width * width, height: box.height * height)
        guard let cropped = cg.cropping(to: rect.integral) else { return nil }
        return UIImage(cgImage: cropped).jpegData(compressionQuality: cropJPEGQuality)
    }

    private static func cgOrientation(_ orientation: UIImage.Orientation) -> CGImagePropertyOrientation {
        switch orientation {
        case .up: return .up
        case .down: return .down
        case .left: return .left
        case .right: return .right
        case .upMirrored: return .upMirrored
        case .downMirrored: return .downMirrored
        case .leftMirrored: return .leftMirrored
        case .rightMirrored: return .rightMirrored
        @unknown default: return .up
        }
    }
}
