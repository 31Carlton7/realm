import AVFoundation
import Foundation

guard CommandLine.arguments.count == 2 else { exit(64) }
let file = URL(fileURLWithPath: CommandLine.arguments[1])
let asset = AVURLAsset(url: file)
guard let duration = try? await asset.load(.duration),
  duration.seconds.isFinite, duration.seconds > 0 else { exit(1) }
print(duration.seconds)
