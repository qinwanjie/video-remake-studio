import Foundation
import CoreGraphics
import ImageIO

// Read the primary still, applying the camera's rotation before rendering to sRGB.
func convert(_ input: URL, _ output: URL) -> Bool {
    guard let source = CGImageSourceCreateWithURL(input as CFURL, nil),
          CGImageSourceGetCount(source) > 0 else { return false }
    let index = CGImageSourceGetPrimaryImageIndex(source)
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 4096
    ]
    guard let photo = CGImageSourceCreateThumbnailAtIndex(source, index, options as CFDictionary),
          let space = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(data: nil, width: photo.width, height: photo.height,
            bitsPerComponent: 8, bytesPerRow: 0, space: space,
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return false }
    let rect = CGRect(x: 0, y: 0, width: photo.width, height: photo.height)
    context.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
    context.fill(rect)
    context.draw(photo, in: rect)
    guard let image = context.makeImage(),
          let dest = CGImageDestinationCreateWithURL(output as CFURL, "public.jpeg" as CFString, 1, nil)
          else { return false }
    // No EXIF or GPS dictionary from the original is copied into the reference.
    CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: 0.94] as CFDictionary)
    return CGImageDestinationFinalize(dest)
}
let args = CommandLine.arguments
guard args.count == 3, convert(URL(fileURLWithPath: args[1]), URL(fileURLWithPath: args[2])) else { exit(1) }
