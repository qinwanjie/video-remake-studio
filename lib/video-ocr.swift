import Foundation
import Vision

struct Reading: Encodable {
    let index: Int
    let text: String
}

let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let count = Int(CommandLine.arguments[2]) ?? 0
var readings: [Reading] = []
for index in 0..<count {
    let file = folder.appendingPathComponent("frame-\(index).jpg")
    let request = VNRecognizeTextRequest()
    request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]
    request.recognitionLevel = .accurate
    do {
        try VNImageRequestHandler(url: file).perform([request])
        let lines = (request.results ?? []).compactMap { item -> String? in
            guard let reading = item.topCandidates(1).first, reading.confidence >= 0.3 else { return nil }
            return reading.string
        }
        if !lines.isEmpty {
            readings.append(Reading(index: index, text: String(lines.joined(separator: " / ").prefix(360))))
        }
    } catch { continue }
}
FileHandle.standardOutput.write(try JSONEncoder().encode(readings))
