// guard-keys: posts tagged key events for the swallow-keys live check (../quick-chat-panel-swallow-keys-live.mjs)
// and lets each one reach only a process the check started.
//
// Safe on a Mac someone is using:
//   - Every event it posts comes from a private event source and carries TAG.
//   - Its tap sits where the window server has addressed events to an app (the annotated session
//     tap). A tagged event addressed to any pid not named by `allow` is removed there, so it reaches
//     no app of anyone's. Untagged events are returned untouched and unread.
//   - Before anything else it posts one key-up of F20 with nothing allowed and checks that its tap
//     removed it, at both places it posts from. If not, it posts nothing more and exits 4.
//   - Modifier changes (Command, Fn) are posted past the session taps, so no other app's key helper
//     (an installed Realm's included) ever sees them.
//   - It checks Accessibility without asking, and makes no tap and posts nothing without it.
//   - SIGALRM ends it at 120 s whatever it is doing.
//
// One command per stdin line, one JSON answer each:
//   allow <pid…>                       the pids a tagged event may reach
//   key <keycode> [session|annotated]  a key down and up, no modifiers (session by default)
//   flags <keycode> <flags>            one modifier change, posted past the session taps
//   report                             {"reached":[…],"removed":[…]}, since the last report
//
// Build: swiftc -O -o guard-keys guard-keys.swift     Run: guard-keys <tag>

import ApplicationServices
import CoreGraphics
import Foundation

signal(SIGALRM, SIG_DFL)
alarm(120)

let tag: Int64 = {
  guard let given = CommandLine.arguments.dropFirst().first.flatMap({ Int64($0) }) else {
    print("{\"error\":\"usage: guard-keys <tag>\"}")
    exit(64)
  }
  return given
}()
guard AXIsProcessTrusted(), CGPreflightPostEventAccess() else {
  print("{\"error\":\"not permitted: no tap was made and nothing was posted\"}")
  exit(3)
}

func say(_ line: String) { print(line); fflush(stdout) }

let lock = NSLock()
var allowed: Set<Int64> = []
var reached: [String] = []
var removed: [String] = []
var guardTap: CFMachPort?

func name(_ type: CGEventType, _ event: CGEvent) -> String {
  let code = event.getIntegerValueField(.keyboardEventKeycode)
  switch type {
  case .keyDown: return "keyDown:\(code)"
  case .keyUp: return "keyUp:\(code)"
  case .flagsChanged: return "flagsChanged:\(code)"
  default: return "type\(type.rawValue)"
  }
}

let callback: CGEventTapCallBack = { _, type, event, _ in
  if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
    if let tap = guardTap { CGEvent.tapEnable(tap: tap, enable: true) }
    return Unmanaged.passUnretained(event)
  }
  guard event.getIntegerValueField(.eventSourceUserData) == tag else { return Unmanaged.passUnretained(event) }
  let pid = event.getIntegerValueField(.eventTargetUnixProcessID)
  lock.lock()
  defer { lock.unlock() }
  let entry = "\(name(type, event))@\(pid)"
  if allowed.contains(pid) {
    reached.append(entry)
    return Unmanaged.passUnretained(event)
  }
  removed.append(entry)
  return nil
}

let types: [CGEventType] = [.keyDown, .keyUp, .flagsChanged]
guard let created = CGEvent.tapCreate(tap: .cgAnnotatedSessionEventTap, place: .tailAppendEventTap, options: .defaultTap,
                                      eventsOfInterest: types.reduce(0) { $0 | CGEventMask(1 << $1.rawValue) },
                                      callback: callback, userInfo: nil) else {
  say("{\"error\":\"could not create the guard tap: nothing was posted\"}")
  exit(3)
}
guardTap = created
CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(kCFAllocatorDefault, created, 0), .commonModes)
CGEvent.tapEnable(tap: created, enable: true)

let source = CGEventSource(stateID: .privateState)

func post(_ event: CGEvent, at location: CGEventTapLocation) {
  event.setIntegerValueField(.eventSourceUserData, value: tag)
  event.post(tap: location)
}

func key(_ code: UInt16, at location: CGEventTapLocation) {
  for down in [true, false] {
    guard let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down) else { continue }
    event.flags = []
    post(event, at: location)
    usleep(30_000)
  }
}

func takeReport() -> (reached: [String], removed: [String]) {
  lock.lock()
  defer { reached.removeAll(); removed.removeAll(); lock.unlock() }
  return (reached, removed)
}

func json(_ list: [String]) -> String { "[" + list.map { "\"\($0)\"" }.joined(separator: ",") + "]" }

// The canary, from both places a key is posted from, before anything else.
Thread.detachNewThread {
  for location in [CGEventTapLocation.cgSessionEventTap, .cgAnnotatedSessionEventTap] {
    guard let event = CGEvent(keyboardEventSource: source, virtualKey: 90, keyDown: false) else { exit(4) }
    post(event, at: location)
    usleep(200_000)
    let seen = takeReport()
    guard seen.reached.isEmpty, seen.removed.count == 1 else {
      say("{\"error\":\"the guard tap did not remove its canary: nothing more was posted\",\"removed\":\(json(seen.removed))}")
      exit(4)
    }
  }
  say("{\"ready\":true}")
  while let line = readLine() {
    let parts = line.split(separator: " ").map(String.init)
    switch parts.first {
    case "allow":
      lock.lock()
      allowed = Set(parts.dropFirst().compactMap { Int64($0) })
      lock.unlock()
      say("{\"allowed\":\(parts.count - 1)}")
    case "key":
      guard parts.count >= 2, let code = UInt16(parts[1]) else { say("{\"error\":\"key\"}"); continue }
      key(code, at: parts.count > 2 && parts[2] == "annotated" ? .cgAnnotatedSessionEventTap : .cgSessionEventTap)
      say("{\"posted\":\(code)}")
    case "flags":
      guard parts.count == 3, let code = UInt16(parts[1]), let flags = UInt64(parts[2]),
            let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true) else { say("{\"error\":\"flags\"}"); continue }
      event.type = .flagsChanged
      event.flags = CGEventFlags(rawValue: flags)
      post(event, at: .cgAnnotatedSessionEventTap)
      usleep(30_000)
      say("{\"posted\":\(code),\"flags\":\(flags)}")
    case "report":
      usleep(150_000)
      let seen = takeReport()
      say("{\"reached\":\(json(seen.reached)),\"removed\":\(json(seen.removed))}")
    default:
      say("{\"error\":\"command\"}")
    }
  }
  exit(0)
}

CFRunLoopRun()
