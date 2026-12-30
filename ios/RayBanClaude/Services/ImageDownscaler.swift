import UIKit

/// Smaller photos for Claude: the upload is faster and Claude reads fewer image tokens, so the answer starts sooner.
/// Fine print is not lost – small text goes along as a separate sharp crop.
enum ImageDownscaler {
    /// Long edge for photos sent to the PC – plenty for a scene, labels and wiring
    static let channelEdge: CGFloat = 1024
    private static let quality: CGFloat = 0.8

    /// - Returns: the photo as it is when it is already small enough or can't be read
    static func downscaled(_ jpeg: Data, maxEdge: CGFloat) -> Data {
        guard let image = UIImage(data: jpeg) else { return jpeg }
        let longEdge = max(image.size.width, image.size.height)
        guard longEdge > maxEdge else { return jpeg }
        let scale = maxEdge / longEdge
        let size = CGSize(width: (image.size.width * scale).rounded(), height: (image.size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
        return resized.jpegData(compressionQuality: quality) ?? jpeg
    }
}
