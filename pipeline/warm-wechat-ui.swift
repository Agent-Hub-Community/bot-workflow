import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

struct GroupTask: Decodable {
  let id: String
  let name: String
  let imgDir: String
  let hashes: [String]
  let maxScrolls: Int?
}

struct InputPayload: Decodable {
  let bundleId: String?
  let prompt: Bool?
  let groups: [GroupTask]
}

struct GroupResult: Encodable {
  let id: String
  let name: String
  let targets: Int
  let before: Int
  let after: Int
  let upgraded: Int
  let scrolls: Int
}

struct OutputPayload: Encodable {
  let ok: Bool
  let reason: String?
  let results: [GroupResult]
}

func emit(_ payload: OutputPayload) {
  let enc = JSONEncoder()
  enc.outputFormatting = [.prettyPrinted]
  if let data = try? enc.encode(payload), let str = String(data: data, encoding: .utf8) {
    print(str)
  }
}

func sleepMs(_ ms: UInt32) {
  usleep(ms * 1000)
}

func countUpgraded(imgDir: String, hashes: [String]) -> Int {
  let fm = FileManager.default
  var count = 0
  for h in hashes {
    let std = (imgDir as NSString).appendingPathComponent("\(h).dat")
    let hd = (imgDir as NSString).appendingPathComponent("\(h)_h.dat")
    if fm.fileExists(atPath: std) || fm.fileExists(atPath: hd) {
      count += 1
    }
  }
  return count
}

func postKey(_ keyCode: CGKeyCode, flags: CGEventFlags = []) {
  guard let src = CGEventSource(stateID: .hidSystemState),
        let down = CGEvent(keyboardEventSource: src, virtualKey: keyCode, keyDown: true),
        let up = CGEvent(keyboardEventSource: src, virtualKey: keyCode, keyDown: false) else { return }
  down.flags = flags
  up.flags = flags
  down.post(tap: .cghidEventTap)
  sleepMs(25)
  up.post(tap: .cghidEventTap)
}

func moveMouse(to point: CGPoint) {
  guard let src = CGEventSource(stateID: .hidSystemState),
        let ev = CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left) else { return }
  ev.post(tap: .cghidEventTap)
}

func scrollWheel(at point: CGPoint, lines: Int32) {
  moveMouse(to: point)
  guard let src = CGEventSource(stateID: .hidSystemState),
        let ev = CGEvent(scrollWheelEvent2Source: src, units: .line, wheelCount: 1, wheel1: lines, wheel2: 0, wheel3: 0) else { return }
  ev.post(tap: .cghidEventTap)
}

func findMainWindow(pid: pid_t) -> CGRect? {
  let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else { return nil }
  var best: CGRect? = nil
  var bestArea: CGFloat = 0
  for w in list {
    guard (w[kCGWindowOwnerPID as String] as? Int32) == pid,
          (w[kCGWindowLayer as String] as? Int) == 0,
          let bounds = w[kCGWindowBounds as String] as? [String: Any],
          let x = bounds["X"] as? CGFloat,
          let y = bounds["Y"] as? CGFloat,
          let width = bounds["Width"] as? CGFloat,
          let height = bounds["Height"] as? CGFloat,
          width >= 400 && height >= 300 else { continue }
    let area = width * height
    if area > bestArea {
      bestArea = area
      best = CGRect(x: x, y: y, width: width, height: height)
    }
  }
  return best
}

let stdinData = FileHandle.standardInput.readDataToEndOfFile()
guard let input = try? JSONDecoder().decode(InputPayload.self, from: stdinData) else {
  emit(OutputPayload(ok: false, reason: "invalid_input", results: []))
  exit(1)
}

let trusted: Bool
if input.prompt == true {
  let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
  trusted = AXIsProcessTrustedWithOptions(opts)
} else {
  trusted = AXIsProcessTrusted()
}

if !trusted {
  emit(OutputPayload(ok: false, reason: "accessibility_denied", results: []))
  exit(0)
}

let bundleId = input.bundleId ?? "com.tencent.xinWeChat"
let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId)
guard let wechat = running.first else {
  emit(OutputPayload(ok: false, reason: "wechat_not_running", results: []))
  exit(0)
}

let previousApp = NSWorkspace.shared.frontmostApplication
let pasteboard = NSPasteboard.general
let savedClipboard = pasteboard.string(forType: .string)

defer {
  if let saved = savedClipboard {
    pasteboard.clearContents()
    pasteboard.setString(saved, forType: .string)
  }
  if let prev = previousApp, prev.processIdentifier != wechat.processIdentifier {
    prev.activate(options: [])
  }
}

wechat.activate(options: [.activateIgnoringOtherApps])
sleepMs(350)

guard let rect = findMainWindow(pid: wechat.processIdentifier) else {
  emit(OutputPayload(ok: false, reason: "wechat_window_not_found", results: []))
  exit(0)
}

// Key codes on US/ANSI macOS keyboard: F=3, V=9, A=0, Return=36, Escape=53
let kKeyF: CGKeyCode = 3
let kKeyV: CGKeyCode = 9
let kKeyA: CGKeyCode = 0
let kKeyReturn: CGKeyCode = 36
let kKeyEscape: CGKeyCode = 53

let chatPoint = CGPoint(x: rect.origin.x + rect.size.width * 0.68, y: rect.origin.y + rect.size.height * 0.55)
var results: [GroupResult] = []

for group in input.groups {
  let before = countUpgraded(imgDir: group.imgDir, hashes: group.hashes)
  if before >= group.hashes.count {
    results.append(GroupResult(id: group.id, name: group.name, targets: group.hashes.count, before: before, after: before, upgraded: 0, scrolls: 0))
    continue
  }

  // Focus global search (Cmd+F), select all, paste exact group name, press Enter.
  pasteboard.clearContents()
  pasteboard.setString(group.name, forType: .string)
  postKey(kKeyF, flags: .maskCommand)
  sleepMs(220)
  postKey(kKeyA, flags: .maskCommand)
  sleepMs(60)
  postKey(kKeyV, flags: .maskCommand)
  sleepMs(500)
  postKey(kKeyReturn)
  sleepMs(450)

  // Start near bottom, wait briefly so visible bottom images trigger download.
  scrollWheel(at: chatPoint, lines: -20)
  sleepMs(300)

  let maxScrolls = min(max(group.maxScrolls ?? 20, 4), 45)
  var doneScrolls = 0
  var current = countUpgraded(imgDir: group.imgDir, hashes: group.hashes)

  while current < group.hashes.count && doneScrolls < maxScrolls {
    scrollWheel(at: chatPoint, lines: 8)
    doneScrolls += 1
    sleepMs(280)
    current = countUpgraded(imgDir: group.imgDir, hashes: group.hashes)
  }

  // Give WeChat a brief grace window for in-flight CDN downloads to finish writing .dat.
  if current < group.hashes.count {
    sleepMs(900)
    current = countUpgraded(imgDir: group.imgDir, hashes: group.hashes)
  }

  // Return chat view to bottom cleanly and dismiss any search popover.
  for _ in 0..<4 {
    scrollWheel(at: chatPoint, lines: -30)
    sleepMs(40)
  }
  postKey(kKeyEscape)
  sleepMs(120)

  results.append(GroupResult(
    id: group.id, name: group.name,
    targets: group.hashes.count, before: before, after: current,
    upgraded: max(0, current - before), scrolls: doneScrolls
  ))
}

emit(OutputPayload(ok: true, reason: nil, results: results))
