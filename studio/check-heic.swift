import Foundation
import ImageIO
let src = CGImageSourceCreateWithURL(URL(fileURLWithPath:CommandLine.arguments[1]) as CFURL,nil)!
let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath:CommandLine.arguments[2]) as CFURL,"public.heic" as CFString,1,nil)!
CGImageDestinationAddImage(dest,CGImageSourceCreateImageAtIndex(src,0,nil)!,[kCGImagePropertyOrientation:6] as CFDictionary)
precondition(CGImageDestinationFinalize(dest))
