// The only part of the Mac test that touches the pointer, and the part that watches for a person.
//
//   pilot check                     grants, screen and pointer as one JSON line; posts nothing
//   pilot run <deadline-epoch-ms>   watch for real input until stdin closes; drag on command
//   pilot release <x> <y>           mouse up if the left button is down, pointer to x,y
//   pilot poke move|click|esc       one UNMARKED event, as a person would make (rehearsal only)
//
// `run` reads commands from stdin, one a line:
//   drag <plan-file>   lines of "<ms> <x> <y> move|down|drag|up", timed from the command
//   stop               clean up and exit 0
// and writes lines to stdout: "ready <x> <y>", "drag-start <epoch-ms>", "drag-end <epoch-ms>",
// "stopped <reason>".
//
// Every event it posts carries MARK in eventSourceUserData. The event tap sees every event on the
// session: one without the mark came from a person (or anything else), and stops the run at once, as
// does Esc. Whatever ends it (that, stdin closing because the script is gone, the deadline, a
// signal), it lets go of the button it holds and puts the pointer back where it found it.
import ApplicationServices
import CoreGraphics
import Foundation

let MARK: Int64 = 0x5245_5349_5A45  // "RESIZE"
setvbuf(stdout, nil, _IOLBF, 0)

func say(_ s: String) { print(s); fflush(stdout) }
func nowMs() -> Double { Date().timeIntervalSince1970 * 1000 }
func pointer() -> CGPoint { CGEvent(source: nil)?.location ?? .zero }
func leftDown() -> Bool { CGEventSource.buttonState(.combinedSessionState, button: .left) }

let source = CGEventSource(stateID: .privateState)
func post(_ type: CGEventType, _ p: CGPoint) {
  guard let e = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: p, mouseButton: .left) else { return }
  e.setIntegerValueField(.eventSourceUserData, value: MARK)
  e.post(tap: .cghidEventTap)
}

/** Button up where the pointer is, if it is down, then the pointer back to `home`. */
func letGo(_ home: CGPoint) {
  if leftDown() { post(.leftMouseUp, pointer()) }
  CGWarpMouseCursorPosition(home)
  CGAssociateMouseAndMouseCursorPosition(1)
}

let args = CommandLine.arguments
let mode = args.count > 1 ? args[1] : ""

if mode == "check" {
  let d = CGMainDisplayID()
  let m = CGDisplayCopyDisplayMode(d)
  let b = CGDisplayBounds(d)
  let p = pointer()
  say("{\"accessibility\":\(AXIsProcessTrusted()),\"postEvents\":\(CGPreflightPostEventAccess()),\"listenEvents\":\(CGPreflightListenEventAccess()),\"screenCapture\":\(CGPreflightScreenCaptureAccess()),\"display\":{\"w\":\(Int(b.width)),\"h\":\(Int(b.height)),\"hz\":\(m?.refreshRate ?? 0),\"pixelW\":\(m?.pixelWidth ?? 0)},\"pointer\":[\(p.x),\(p.y)],\"leftDown\":\(leftDown())}")
  exit(0)
}

if mode == "release" && args.count == 4, let x = Double(args[2]), let y = Double(args[3]) {
  letGo(CGPoint(x: x, y: y))
  say("released \(leftDown() ? "still-down" : "up") at \(pointer().x) \(pointer().y)")
  exit(0)
}

if mode == "poke" && args.count == 3 {
  // Rehearsal only: what a person's hand would make, with no mark, from the HID state.
  let hid = CGEventSource(stateID: .hidSystemState)
  let p = pointer()
  switch args[2] {
  case "move": CGEvent(mouseEventSource: hid, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: p.x + 40, y: p.y + 30), mouseButton: .left)?.post(tap: .cghidEventTap)
  case "click":
    CGEvent(mouseEventSource: hid, mouseType: .rightMouseDown, mouseCursorPosition: p, mouseButton: .right)?.post(tap: .cghidEventTap)
    CGEvent(mouseEventSource: hid, mouseType: .rightMouseUp, mouseCursorPosition: p, mouseButton: .right)?.post(tap: .cghidEventTap)
  case "esc":
    CGEvent(keyboardEventSource: hid, virtualKey: 53, keyDown: true)?.post(tap: .cghidEventTap)
    CGEvent(keyboardEventSource: hid, virtualKey: 53, keyDown: false)?.post(tap: .cghidEventTap)
  default: exit(64)
  }
  say("poked \(args[2])")
  exit(0)
}

guard mode == "run" && args.count == 3, let deadline = Double(args[2]) else {
  FileHandle.standardError.write("usage: pilot check | run <deadline-epoch-ms> | release <x> <y> | poke move|click|esc\n".data(using: .utf8)!)
  exit(64)
}

let home = pointer()
let lock = NSLock()
var stopping = false
var holding = false

func finish(_ reason: String, _ code: Int32) -> Never {
  lock.lock()
  stopping = true
  letGo(home)
  holding = false
  lock.unlock()
  say("stopped \(reason)")
  exit(code)
}

// The tap: listen only, on the whole session.
let watched: [CGEventType] = [.mouseMoved, .leftMouseDown, .leftMouseUp, .leftMouseDragged, .rightMouseDown, .rightMouseUp,
                              .rightMouseDragged, .otherMouseDown, .otherMouseUp, .otherMouseDragged, .scrollWheel, .keyDown, .flagsChanged]
var mask: CGEventMask = 0
for t in watched { mask |= CGEventMask(1) << CGEventMask(t.rawValue) }
var tapRef: CFMachPort?
let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly, eventsOfInterest: mask,
  callback: { _, type, event, _ in
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
      if let t = tapRef { CGEvent.tapEnable(tap: t, enable: true) }
      return Unmanaged.passUnretained(event)
    }
    if type == .keyDown && event.getIntegerValueField(.keyboardEventKeycode) == 53 { finish("esc", 3) }
    if event.getIntegerValueField(.eventSourceUserData) != MARK { finish("real-input \(type.rawValue)", 3) }
    return Unmanaged.passUnretained(event)
  }, userInfo: nil)
guard let tap = tap else { say("stopped cannot-watch-input"); exit(4) }
tapRef = tap
CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes)
CGEvent.tapEnable(tap: tap, enable: true)

var signalSources: [DispatchSourceSignal] = []
for sig in [SIGTERM, SIGINT, SIGHUP] {
  signal(sig, SIG_IGN)
  let s = DispatchSource.makeSignalSource(signal: sig, queue: .main)
  s.setEventHandler { finish("signal \(sig)", 5) }
  s.resume()
  signalSources.append(s)
}
let left = max(0, deadline - nowMs()) / 1000
DispatchQueue.main.asyncAfter(deadline: .now() + left) { finish("deadline", 6) }

func runDrag(_ file: String) {
  guard let text = try? String(contentsOfFile: file, encoding: .utf8) else { say("drag-error unreadable"); return }
  var plan: [(Double, CGPoint, String)] = []
  for line in text.split(separator: "\n") {
    let p = line.split(separator: " ")
    guard p.count == 4, let ms = Double(p[0]), let x = Double(p[1]), let y = Double(p[2]) else { continue }
    plan.append((ms, CGPoint(x: x, y: y), String(p[3])))
  }
  let t0 = DispatchTime.now().uptimeNanoseconds
  say("drag-start \(nowMs())")
  for (ms, at, kind) in plan {
    let target = Double(t0) + ms * 1e6
    while true {
      let wait = (target - Double(DispatchTime.now().uptimeNanoseconds)) / 1e9
      if wait <= 0 { break }
      if wait > 0.002 { Thread.sleep(forTimeInterval: wait - 0.001) }
    }
    lock.lock()
    if stopping { lock.unlock(); return }
    let type: CGEventType = kind == "down" ? .leftMouseDown : kind == "up" ? .leftMouseUp : kind == "drag" ? .leftMouseDragged : .mouseMoved
    post(type, at)
    if kind == "down" { holding = true }
    if kind == "up" { holding = false }
    lock.unlock()
  }
  say("drag-end \(nowMs())")
}

// Commands on a thread of their own; stdin closing means the script is gone.
Thread.detachNewThread {
  while let line = readLine() {
    if line == "stop" { DispatchQueue.main.async { finish("asked", 0) }; return }
    if line.hasPrefix("drag ") { runDrag(String(line.dropFirst(5))) }
  }
  DispatchQueue.main.async { finish("script-gone", 7) }
}

say("ready \(home.x) \(home.y)")
CFRunLoopRun()
