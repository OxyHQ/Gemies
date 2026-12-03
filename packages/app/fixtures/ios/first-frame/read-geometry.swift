import AVFoundation
import CoreVideo
import Foundation

struct Geometry {
  let distance: Int
  let scale: Double
}

// Three samples across both six-point stripes rule out colored artwork or text.
func geometry(_ image: CVPixelBuffer) -> Geometry? {
  CVPixelBufferLockBaseAddress(image, .readOnly)
  defer { CVPixelBufferUnlockBaseAddress(image, .readOnly) }
  guard let base = CVPixelBufferGetBaseAddress(image)?.assumingMemoryBound(to: UInt8.self) else { return nil }
  let width = CVPixelBufferGetWidth(image)
  let columns = [width / 4, width / 2, 3 * width / 4]
  let stride = CVPixelBufferGetBytesPerRow(image)
  var topFirst: Int?, topLast = 0, bottomFirst: Int?
  for y in 0..<CVPixelBufferGetHeight(image) {
    let row = base.advanced(by: y * stride)
    if columns.allSatisfy({ let p = row.advanced(by: $0 * 4); return p[2] > 195 && p[1] < 60 && p[0] < 125 }) {
      if topFirst == nil { topFirst = y }
      topLast = y
    } else if topFirst != nil && columns.allSatisfy({ let p = row.advanced(by: $0 * 4); return p[2] < 60 && p[1] > 155 && p[0] > 185 }) {
      bottomFirst = y
      break
    }
  }
  guard let topFirst, let bottomFirst else { return nil }
  return Geometry(distance: bottomFirst - topFirst, scale: max(1, (Double(topLast - topFirst + 1) / 6).rounded()))
}

func check(_ url: URL, calibration: Bool) async throws {
  let asset = AVURLAsset(url: url)
  guard let track = try await asset.loadTracks(withMediaType: .video).first else {
    throw Failure("The simulator recording has no video track")
  }
  let reader = try AVAssetReader(asset: asset)
  let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
  ])
  output.alwaysCopiesSampleData = false
  reader.add(output)
  guard reader.startReading() else { throw Failure("The simulator recording cannot be decoded") }
  var samples: [Geometry] = []
  while let sample = output.copyNextSampleBuffer() {
    guard let image = CMSampleBufferGetImageBuffer(sample) else { continue }
    if let value = geometry(image) { samples.append(value) }
  }
  guard reader.status == .completed, samples.count >= 2, let first = samples.first, let last = samples.last,
        last.distance > Int(last.scale * 24), last.scale >= 0.8 else {
    throw Failure("Could not observe the mounted card across frames in \(url.lastPathComponent)")
  }
  let delta = samples.map { abs(Double($0.distance - last.distance)) / last.scale }.max()!
  print("\(url.lastPathComponent)  first=\(first.distance)px  final=\(last.distance)px  max shift=\(delta)pt  frames=\(samples.count)")
  if calibration ? delta < 45 : delta > 1.25 {
    throw Failure(calibration ? "The control's deliberate 56-point shift was missed" : "The card shifted after it became visible")
  }
}

struct Failure: Error, CustomStringConvertible {
  let description: String
  init(_ message: String) { description = message }
}

do {
  try await check(URL(fileURLWithPath: CommandLine.arguments[1]), calibration: CommandLine.arguments.contains("--calibration"))
} catch {
  FileHandle.standardError.write(Data("\(error)\n".utf8))
  exit(1)
}
