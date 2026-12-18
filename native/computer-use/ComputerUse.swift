// The OS calls behind computer use. Every decision (who may act, where a point lands, what is
// still held, when to stop) is made in apps/desktop/src/computerUse; this process only performs
// one call per request and never logs what it captures or types.
import AVFoundation
import Speech
import Vision
import CoreImage
import LocalAuthentication
import AppKit
import ApplicationServices
import Carbon
import CryptoKit
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

struct Failure: Error { let message: String }

let outputLock = NSLock()
func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object) else { return }
    outputLock.lock()
    defer { outputLock.unlock() }
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data([10]))
}

let source = CGEventSource(stateID: .privateState)
var heldButtons: Set<String> = []
var heldKeys: Set<CGKeyCode> = []

func displays() -> [[String: Any]] {
    var count: UInt32 = 0
    guard CGGetActiveDisplayList(0, nil, &count) == .success, count > 0 else { return [] }
    var ids = [CGDirectDisplayID](repeating: 0, count: Int(count))
    guard CGGetActiveDisplayList(count, &ids, &count) == .success else { return [] }
    let names: [CGDirectDisplayID: String] = DispatchQueue.main.sync {
        var names: [CGDirectDisplayID: String] = [:]
        for screen in NSScreen.screens {
            if let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber {
                names[number.uint32Value] = screen.localizedName
            }
        }
        return names
    }
    return ids.prefix(Int(count)).map { id in
        let bounds = CGDisplayBounds(id)
        let pixels = CGDisplayCopyDisplayMode(id).map { Double($0.pixelWidth) } ?? Double(CGDisplayPixelsWide(id))
        return ["id": id, "name": names[id] ?? "Display \(id)", "main": CGDisplayIsMain(id) != 0,
                "x": bounds.origin.x, "y": bounds.origin.y, "width": bounds.width, "height": bounds.height,
                "scale": bounds.width > 0 ? pixels / bounds.width : 1]
    }
}

// All lifecycle changes run on the main queue. The sample queue retains only the latest surface.
@available(macOS 14.0, *)
final class LiveDisplay: NSObject, SCStreamOutput, SCStreamDelegate {
    static var current: LiveDisplay?
    let display: CGDirectDisplayID
    let width: Int
    let height: Int
    let cursor: Bool
    private let queue = DispatchQueue(label: "gustaf.live.frame")
    private var latest: CVPixelBuffer?
    private var lastSample = DispatchTime.now()
    private var completed = DispatchTime.now()
    // Only touched on the serial helper request thread, never on the sample queue.
    var reference: [Int: [UInt8]] = [:]
    private var stream: SCStream?
    let renderer = CIContext(options: [.cacheIntermediates: false])

    init(_ display: CGDirectDisplayID, _ width: Int, _ height: Int, cursor: Bool) {
        self.cursor = cursor
        self.display = display
        self.width = width
        self.height = height
    }

    func start() {
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { [weak self] content, _ in
            DispatchQueue.main.async {
                guard let self, LiveDisplay.current === self else { return }
                guard let target = content?.displays.first(where: { $0.displayID == self.display }) else {
                    LiveDisplay.current = nil
                    return
                }
                let config = SCStreamConfiguration()
                config.width = self.width
                config.height = self.height
                config.queueDepth = 3
                config.minimumFrameInterval = CMTime(value: 1, timescale: 15)
                config.pixelFormat = kCVPixelFormatType_32BGRA
                config.showsCursor = self.cursor
                let stream = SCStream(filter: SCContentFilter(display: target, excludingWindows: content?.windows.filter { $0.owningApplication?.processID == getpid() } ?? []),
                                      configuration: config, delegate: self)
                do {
                    try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: self.queue)
                    self.stream = stream
                    stream.startCapture { [weak self] error in
                        if error != nil { self?.failed() }
                    }
                } catch { self.failed() }
            }
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) { failed() }

    private func failed() {
        DispatchQueue.main.async { [weak self] in
            if let self, LiveDisplay.current === self { self.stop(); LiveDisplay.current = nil }
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard sample.isValid,
              let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let status = attachments.first?[.status] as? Int else { latest = nil; return }
        lastSample = .now()
        if status == SCFrameStatus.idle.rawValue { return }
        latest = status == SCFrameStatus.complete.rawValue ? sample.imageBuffer : nil
        if latest != nil { completed = lastSample }
    }

    func invalidate() {
        queue.sync { latest = nil }
    }

    func sample() -> (CVPixelBuffer, DispatchTime)? {
        queue.sync {
            guard DispatchTime.now() < lastSample + .milliseconds(250), let latest else { return nil }
            return (latest,completed)
        }
    }

    func surface() -> CVPixelBuffer? {
        sample()?.0
    }

    func image() -> CGImage? {
        guard let buffer = surface() else { return nil }
        let image = CIImage(cvPixelBuffer: buffer)
        return renderer.createCGImage(image, from: image.extent)
    }

    func stop() {
        stream?.stopCapture(completionHandler: nil)
        stream = nil
        queue.sync { latest = nil }
    }
}


var liveExpiry: Timer?
var voiceAuth: LAContext?
var voiceTask: SFSpeechRecognitionTask?
var voiceEngine: AVAudioEngine?
var speechRequest: SFSpeechAudioBufferRecognitionRequest?
var transcript = ""
var voiceState = "off"
var voiceGeneration = 0

func stopVoice() {
    voiceGeneration += 1
    voiceAuth?.invalidate()
    voiceAuth = nil
    voiceEngine?.stop()
    voiceEngine?.inputNode.removeTap(onBus: 0)
    voiceEngine = nil
    speechRequest?.endAudio()
    speechRequest = nil
    voiceTask?.cancel()
    voiceTask = nil
    voiceState = "off"
    transcript = ""
}

func stopLive() {
    liveExpiry?.invalidate()
    liveExpiry = nil
    if #available(macOS 14.0, *) {
        LiveDisplay.current?.stop()
        LiveDisplay.current = nil
    }
    stopVoice()
}

func refreshLive() {
    liveExpiry?.invalidate()
    liveExpiry = Timer.scheduledTimer(withTimeInterval: 30, repeats: false) { _ in stopLive() }
}

func toggleVoice(locale: String) {
    let running = voiceEngine != nil || voiceAuth != nil || voiceState == "requesting"
    stopVoice()
    if running { return }
    let auth = LAContext()
    voiceAuth = auth
    voiceState = "authorizing"
    refreshLive()
    let reason = Locale.preferredLanguages.first?.hasPrefix("ru") == true
        ? "Передавать распознанную речь активному агенту Gustaf"
        : "Share on-device speech transcripts with the active Gustaf agent"
    auth.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { [weak auth] allowed, _ in
        DispatchQueue.main.async {
            guard let auth, auth === voiceAuth else { return }
            voiceAuth = nil
            guard allowed else { stopVoice(); return }
            startVoice(locale: locale)
        }
    }
}

func startVoice(locale: String) {
    refreshLive()
    let generation = voiceGeneration
    voiceState = "requesting"
    AVCaptureDevice.requestAccess(for: .audio) { allowed in
        DispatchQueue.main.async {
            guard generation == voiceGeneration else { return }
            guard allowed else { voiceState = "microphone-denied"; return }
            SFSpeechRecognizer.requestAuthorization { auth in
                DispatchQueue.main.async {
                    guard generation == voiceGeneration else { return }
                    guard auth == .authorized else { voiceState = "speech-denied"; return }
                    let preferred = SFSpeechRecognizer.supportedLocales().filter {
                        $0.languageCode == locale.split(separator: "-").first.map(String.init)
                    }.sorted { $0.identifier < $1.identifier }
                    let speechLocale = preferred.first(where: { $0.identifier == Locale.current.identifier })
                        ?? preferred.first(where: { $0.identifier == "en_US" || $0.identifier == "ru_RU" })
                        ?? preferred.first ?? Locale.current
                    guard let recognizer = SFSpeechRecognizer(locale: speechLocale),
                          recognizer.supportsOnDeviceRecognition, recognizer.isAvailable else {
                        voiceState = "on-device-speech-unavailable"
                        return
                    }
                    let engine = AVAudioEngine()
                    let node = engine.inputNode
                    let format = node.outputFormat(forBus: 0)
                    guard format.channelCount > 0, format.sampleRate > 0 else { voiceState = "no-input"; return }
                    let request = SFSpeechAudioBufferRecognitionRequest()
                    request.requiresOnDeviceRecognition = true
                    request.shouldReportPartialResults = true
                    speechRequest = request
                    voiceEngine = engine
                    node.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
                        request.append(buffer)
                    }
                    do { try engine.start() } catch { stopVoice(); voiceState = "audio-error"; return }
                    voiceState = "listening"
                    voiceTask = recognizer.recognitionTask(with: request) { result, error in
                        DispatchQueue.main.async {
                            guard generation == voiceGeneration else { return }
                            if let result { transcript = String(result.bestTranscription.formattedString.suffix(2000)) }
                            if result?.isFinal == true || error != nil {
                                let final = transcript
                                stopVoice()
                                transcript = final
                                voiceState = error == nil ? "final" : "speech-error"
                            }
                        }
                    }
                }
            }
        }
    }
}

@available(macOS 14.0, *)
func liveSource(_ display: CGDirectDisplayID, width: Int, height: Int, cursor: Bool) -> LiveDisplay? {
    DispatchQueue.main.sync { () -> LiveDisplay? in
        refreshLive()
        if let current = LiveDisplay.current, current.display == display, current.width == width, current.height == height, (cursor || !current.cursor) {
            return current
        }
        LiveDisplay.current?.stop()
        let next = LiveDisplay(display, width, height, cursor: cursor)
        LiveDisplay.current = next
        next.start()
        return nil
    }
}

// Sample BGRA surfaces in place. No screen pixels cross the helper boundary while waiting.
func regionMatches(_ kind: String, _ bounds: [Int], _ bytes: UnsafePointer<UInt8>, _ stride: Int) -> Bool {
    let size = 40
    let w = bounds[2] - bounds[0], h = bounds[3] - bounds[1]
    var ink = 0, light = 0
    var rows = [UInt64](repeating: 0, count: size)
    for y in 0..<size {
        let row = (bounds[1] + (2*y + 1)*h/(2*size))*stride
        for x in 0..<size {
            let i = row + (bounds[0] + (2*x + 1)*w/(2*size))*4
            let luma = (Int(bytes[i])*29 + Int(bytes[i+1])*150 + Int(bytes[i+2])*77) >> 8
            if luma > 192 { light += 1 }
            if luma < 135 {
                ink += 1
                rows[y] |= UInt64(1) << x
            }
        }
    }
    if kind == "dark" { return ink >= 1568 }
    if kind == "light" { return light >= 1568 }
    guard kind == "cross", light > 800, ink >= 18, ink < 650 else { return false }

    // Fit both strokes independently: a short, off-center stroke need not reach a box corner.
    func line(_ sign: Int) -> (slope: Double, intercept: Double, support: Int) {
        var best = (0.0, 0.0, 0)
        for k in 4...13 {
            let slope = Double(sign * k) / 8
            var votes = [UInt64](repeating: 0, count: 176)
            for y in 0..<size {
                var row = rows[y]
                while row != 0 {
                    let x = row.trailingZeroBitCount
                    row &= row - 1
                    let offset = 72 + Int((Double(y) - slope * Double(x)).rounded())
                    for j in (offset-1)...(offset+1) { votes[j] |= UInt64(1) << x }
                }
            }
            for j in votes.indices where votes[j].nonzeroBitCount > best.2 {
                best = (slope,Double(j-72),votes[j].nonzeroBitCount)
            }
        }
        return best
    }
    let a = line(1), b = line(-1)
    guard min(a.support,b.support) >= 12 else { return false }
    let center = (b.intercept - a.intercept) / (a.slope - b.slope)
    guard center >= 5, center <= 34 else { return false }
    var arms = [UInt64](repeating: 0, count: 4)
    var onLines = 0
    for y in 0..<size {
        var row = rows[y]
        while row != 0 {
            let x = row.trailingZeroBitCount
            row &= row - 1
            let u = Double(x)
            let down = abs(Double(y) - a.slope*u - a.intercept) <= 2.6
            let up = abs(Double(y) - b.slope*u - b.intercept) <= 2.6
            if down || up { onLines += 1 }
            if abs(u-center) < 2 { continue }
            let side = u < center ? 0 : 1
            if down { arms[side] |= UInt64(1) << x }
            if up { arms[2+side] |= UInt64(1) << x }
        }
    }
    return onLines*4 >= ink*3 && arms.allSatisfy { $0.nonzeroBitCount >= 4 }
}

// These stamps share the helper's monotonic clock. They exclude the time waiting for a human.
var matchedFrame: DispatchTime?
var detected: DispatchTime?
var posted: DispatchTime?

func changedPixels(_ b: [Int], _ bytes: UnsafePointer<UInt8>, _ stride: Int) -> [UInt8] {
    var result = [UInt8]()
    result.reserveCapacity(4096)
    for y in 0..<64 {
        let row = (b[1] + (2*y+1)*(b[3]-b[1])/128)*stride
        for x in 0..<64 {
            let i = row + (b[0] + (2*x+1)*(b[2]-b[0])/128)*4
            result.append(UInt8((Int(bytes[i])+2*Int(bytes[i+1])+Int(bytes[i+2]))/4))
        }
    }
    return result
}

// A short label can change less than 1% of a window. Count clustered changes as
// well as large transitions so isolated noise cannot trigger a local decision.
func visiblyChanged(_ pixels: [UInt8], _ reference: [UInt8]) -> Bool {
    var tiles = [Int](repeating: 0, count: 64)
    var count = 0, peak = 0
    for i in pixels.indices where abs(Int(pixels[i])-Int(reference[i])) >= 48 {
        let tile = (i/512)*8 + (i%64)/8
        tiles[tile] += 1
        peak = max(peak,tiles[tile])
        count += 1
        if count >= 48 || (count >= 12 && peak >= 4) { return true }
    }
    return false
}

// Vision reports normalized coordinates with the origin at bottom left. Cropping first
// keeps unrelated text out of recognition and preserves the caller's screenshot scale.
func findLabels(_ image: CGImage, _ labels: [String], _ b: [Int]) throws -> [[Int]] {
    let rect = CGRect(x:b[0], y:b[1], width:b[2]-b[0], height:b[3]-b[1])
    guard let crop = image.cropping(to:rect), !labels.isEmpty else { throw Failure(message:"invalid-region") }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .fast
    request.usesLanguageCorrection = false
    request.recognitionLanguages = ["en-US"]
    try VNImageRequestHandler(cgImage:crop,options:[:]).perform([request])
    var points = Array(repeating: [Int](), count: labels.count)
    for observation in request.results ?? [] {
        guard let candidate = observation.topCandidates(1).first,
              candidate.confidence >= 0.5 else { continue }
        let string = candidate.string.trimmingCharacters(in:.whitespacesAndNewlines)
        guard let index = labels.firstIndex(where: { string.caseInsensitiveCompare($0) == .orderedSame }) else { continue }
        let box = observation.boundingBox
        points[index] = points[index].isEmpty
            ? [b[0]+Int(box.midX*rect.width), b[1]+Int((1-box.midY)*rect.height)] : [-2]
    }
    return points
}

func findLabel(_ image: CGImage, _ text: String, _ b: [Int]) throws -> [Int] {
    try findLabels(image,[text],b)[0]
}

var navigationWindow: AXUIElement?
var navigationID = UUID().uuidString

func navigationText(_ text:String) -> String {
    let normalized = text.replacingOccurrences(of:"\u{00A0}",with:" ").replacingOccurrences(of:"\u{202F}",with:" ")
    if normalized.contains(" "), normalized.range(of:"^-?[0-9]{1,3}( [0-9]{3})+([.,][0-9]+)?$",options:.regularExpression) != nil {
        return normalized.replacingOccurrences(of:" ",with:"")
    }
    return normalized
}

func navigation(_ id:CGDirectDisplayID, _ width:Int, _ height:Int, _ bounds:[Int], _ until:String) throws -> [String:Any] {
    guard let app = NSWorkspace.shared.frontmostApplication, !IsSecureEventInputEnabled() else { throw Failure(message:"no-window") }
    let root = AXUIElementCreateApplication(app.processIdentifier)
    func read(_ e:AXUIElement,_ key:String)->CFTypeRef? {
        var value:CFTypeRef?
        guard AXUIElementCopyAttributeValue(e,key as CFString,&value) == .success else { return nil }
        return value
    }
    guard let raw = read(root,kAXFocusedWindowAttribute), CFGetTypeID(raw) == AXUIElementGetTypeID() else { throw Failure(message:"no-window") }
    let window = unsafeBitCast(raw,to:AXUIElement.self)
    if navigationWindow.map({CFEqual($0,window)}) != true {
        navigationWindow = window
        navigationID = UUID().uuidString
    }
    let target = navigationText(until)
    var buttons:[String] = [], found = false
    var stack = [window], visited = 0
    let deadline = DispatchTime.now() + .milliseconds(1500)
    while let element = stack.popLast() {
        visited += 1
        guard visited <= 600, DispatchTime.now() < deadline else { throw Failure(message:"accessibility-tree-too-large") }
        AXUIElementSetMessagingTimeout(element,0.15)
        let role = read(element,kAXRoleAttribute) as? String
        if role == "AXSheet" || role == "AXDialog" { throw Failure(message:"dialog") }
        if role == "AXButton" || role == "AXStaticText" || role == "AXHeading" {
            let title = read(element,kAXTitleAttribute) as? String
            let description = read(element,kAXDescriptionAttribute) as? String
            let value = role == "AXStaticText" ? read(element,kAXValueAttribute) as? String : nil
            let label = [value,title,description].compactMap{$0}.first{!$0.isEmpty}
            let matches = label.map(navigationText) == target
            if let label, matches || (role == "AXButton" && label.utf16.count <= 120 && read(element,kAXEnabledAttribute) as? Bool == true),
               !elementCenter(element,id,width,height,bounds,readText:matches && role == "AXStaticText").isEmpty {
                if matches { found = true }
                else if role == "AXButton", label == label.trimmingCharacters(in:.whitespacesAndNewlines),
                        (read(element,kAXSubroleAttribute) as? String ?? "AXUnknown") == "AXUnknown" { buttons.append(label) }
            }
        }
        if let children = read(element,kAXChildrenAttribute) as? [AXUIElement] {
            guard children.count + stack.count <= 600 else { throw Failure(message:"accessibility-tree-too-large") }
            stack.append(contentsOf:children.reversed())
        }
    }
    let counts = Dictionary(grouping:buttons,by:{$0})
    return ["visible":found ? [0] : [],"buttons":Array(buttons.filter{counts[$0]?.count == 1}.prefix(64)),"window":navigationID]
}

func sense(_ request: [String: Any]) throws -> Any {
    guard #available(macOS 14.0, *), CGPreflightScreenCaptureAccess(),
          let id = request["display"] as? UInt32, let width = request["width"] as? Int,
          let height = request["height"] as? Int, let regions = request["regions"] as? [[String:Any]],
          (1...12).contains(regions.count) else { throw Failure(message:"invalid-watch") }
    matchedFrame = nil; detected = nil; posted = nil
    // Native controls stay available even when ScreenCaptureKit stops producing idle frames.
    if regions.count == 1, regions[0]["discover"] as? Bool == true || regions[0]["requireButton"] as? Bool == true {
        let region = regions[0]
        guard let b = region["bounds"] as? [Int], b.count == 4, b[0] >= 0, b[1] >= 0,
              b[2] <= width, b[3] <= height, b[2] > b[0], b[3] > b[1] else { throw Failure(message:"invalid-region") }
        if let target = (region["labels"] as? [String])?.first { return try navigation(id,width,height,b,target) }
        guard let label = region["label"] as? String else { throw Failure(message:"invalid-label") }
        let point = try labelCenter(label,id,width,height,b,true)
        if point.count != 2 { return -2 }
        return point
    }
    guard let source = liveSource(id, width: width, height: height, cursor: false) else { return -1 }
    if request["reset"] as? Bool == true { source.reference.removeAll() }
    guard let (buffer,stamp) = source.sample() else { return -1 }
    if regions.count == 1, regions[0]["visual"] as? Bool == true {
        guard let b = regions[0]["bounds"] as? [Int], b.count == 4, b[0] >= 0, b[1] >= 0,
              b[2] <= width, b[3] <= height, b[2] > b[0], b[3] > b[1],
              CVPixelBufferGetWidth(buffer) == width, CVPixelBufferGetHeight(buffer) == height,
              CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_32BGRA,
              CVPixelBufferLockBaseAddress(buffer,.readOnly) == kCVReturnSuccess else { throw Failure(message:"invalid-frame") }
        let digest: String
        do {
            defer { CVPixelBufferUnlockBaseAddress(buffer,.readOnly) }
            guard let base = CVPixelBufferGetBaseAddress(buffer) else { throw Failure(message:"invalid-frame") }
            let stride = CVPixelBufferGetBytesPerRow(buffer)
            var hash = SHA256()
            for y in b[1]..<b[3] {
                hash.update(bufferPointer:UnsafeRawBufferPointer(start:base.advanced(by:y*stride+4*b[0]),count:4*(b[2]-b[0])))
            }
            digest = Data(hash.finalize()).base64EncodedString()
        }
        var result: [String:Any] = ["visible":[Int](),"digest":digest]
        if regions[0]["verify"] as? Bool != true, regions[0]["previous"] as? String != digest {
            let crop = CGRect(x:b[0],y:height-b[3],width:b[2]-b[0],height:b[3]-b[1])
            guard let image = source.renderer.createCGImage(CIImage(cvPixelBuffer:buffer),from:crop) else { throw Failure(message:"invalid-frame") }
            result["png"] = try encodePNG(image)
        }
        return result
    }
    if regions.count == 1, let labels = regions[0]["labels"] as? [String] {
        guard let b = regions[0]["bounds"] as? [Int], b.count == 4, b[0] >= 0, b[1] >= 0,
              b[2] <= width, b[3] <= height, b[2] > b[0], b[3] > b[1], (1...12).contains(labels.count),
              let image = source.image(), image.width == width, image.height == height
              else { throw Failure(message:"invalid-region") }
        let points = try findLabels(image,labels,b)
        var visible: [Int] = []
        for (index,label) in labels.enumerated() {
            let point = try label.utf8.allSatisfy({ $0 < 128 }) ? points[index] : labelCenter(label,id,width,height,b)
            if point.count == 1 { return -2 }
            if point.count == 2 { visible.append(index) }
        }
        return ["visible": visible]
    }
    if regions.count == 1, let text = regions[0]["label"] as? String {
        guard let b = regions[0]["bounds"] as? [Int], b.count == 4, b[0] >= 0, b[1] >= 0,
              b[2] <= width, b[3] <= height, b[2] > b[0], b[3] > b[1],
              let image = source.image(), image.width == width, image.height == height
              else { throw Failure(message:"invalid-region") }
        let point = try text.utf8.allSatisfy({ $0 < 128 })
            ? findLabel(image,text,b)
            : labelCenter(text,id,width,height,b)
        if point.isEmpty { return -1 }
        if point.count != 2 { return -2 }
        matchedFrame = stamp; detected = .now()
        return point
    }
    guard CVPixelBufferGetWidth(buffer) == width, CVPixelBufferGetHeight(buffer) == height,
          CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_32BGRA,
          CVPixelBufferLockBaseAddress(buffer,.readOnly) == kCVReturnSuccess else { throw Failure(message:"invalid-frame") }
    defer { CVPixelBufferUnlockBaseAddress(buffer,.readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(buffer) else { throw Failure(message:"invalid-frame") }
    let bytes = base.assumingMemoryBound(to: UInt8.self)
    var match = -1
    for (index, region) in regions.enumerated() {
        guard let b = region["bounds"] as? [Int], b.count == 4, let kind = region["match"] as? String,
              b[0] >= 0, b[1] >= 0, b[2] <= width, b[3] <= height, b[2] >= b[0], b[3] >= b[1],
              b[2]-b[0] >= 12, b[3]-b[1] >= 12 else { throw Failure(message:"invalid-region") }
        let stride = CVPixelBufferGetBytesPerRow(buffer)
        let found: Bool
        if kind == "changed" {
            let pixels = changedPixels(b, bytes, stride)
            guard let reference = source.reference[index] else {
                source.reference[index] = pixels
                continue
            }
            found = visiblyChanged(pixels,reference)
        } else {
            found = regionMatches(kind,b,bytes,stride)
        }
        if found {
            if match != -1 { return -2 }
            match = index
        }
    }
    if match >= 0 { matchedFrame = stamp; detected = .now() }
    return match
}



func findElement(_ app: NSRunningApplication, _ label:String, _ text:String?, _ focused:Bool, _ buttonOnly:Bool = false) throws -> AXUIElement? {
    let root = AXUIElementCreateApplication(app.processIdentifier)
    let deadline = DispatchTime.now() + .milliseconds(1500)
    func attribute(_ element: AXUIElement, _ name: String) throws -> CFTypeRef? {
        guard DispatchTime.now() < deadline else { throw Failure(message: "accessibility-timeout") }
        var value: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(element, name as CFString, &value)
        if status == .attributeUnsupported || status == .noValue { return nil }
        guard status == .success else { throw Failure(message: "accessibility-unavailable") }
        return value
    }
    AXUIElementSetMessagingTimeout(root, 0.15)
    var stack: [AXUIElement]
    if focused {
        guard let window = try attribute(root,kAXFocusedWindowAttribute),
              CFGetTypeID(window) == AXUIElementGetTypeID() else { return nil }
        stack = [unsafeBitCast(window,to:AXUIElement.self)]
    } else {
        guard let windows = try attribute(root, kAXWindowsAttribute) as? [AXUIElement] else {
            throw Failure(message:"no-window")
        }
        stack = windows
    }
    var match: AXUIElement?
    var visited = 0
    while let element = stack.popLast() {
        visited += 1
        guard visited <= 600 else { throw Failure(message: "accessibility-tree-too-large") }
        AXUIElementSetMessagingTimeout(element, 0.15)
        let role = try attribute(element, kAXRoleAttribute) as? String ?? ""
        let roles = text == nil ? ["AXButton", "AXCheckBox", "AXRadioButton", "AXLink"] : ["AXTextField", "AXTextArea"]
        // Some non-text controls fail AXSubrole queries. Only text entry needs the secure-field check.
        if buttonOnly && role == "AXButton" {
            let title = try attribute(element,kAXTitleAttribute) as? String
            let description = try attribute(element,kAXDescriptionAttribute) as? String
            if let name = [title,description].compactMap({$0}).first(where:{!$0.isEmpty}),
               name.caseInsensitiveCompare(label) == .orderedSame {
                guard match == nil else { return nil }
                match = element
            }
        } else if !buttonOnly && roles.contains(role), try text == nil || attribute(element, kAXSubroleAttribute) as? String != "AXSecureTextField" {
            for name in [kAXTitleAttribute, kAXDescriptionAttribute, kAXPlaceholderValueAttribute] {
                if try attribute(element, name) as? String == label {
                    guard match == nil else { throw Failure(message: "ambiguous-element") }
                    match = element
                    break
                }
            }
        }
        if let children = try attribute(element, kAXChildrenAttribute) as? [AXUIElement] {
            guard children.count + stack.count <= 600 else { throw Failure(message: "accessibility-tree-too-large") }
            stack.append(contentsOf: children)
        }
    }
    guard let target = match else { return nil }
    guard !app.isTerminated, !IsSecureEventInputEnabled(),
          (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool != true,
          try attribute(target, kAXEnabledAttribute) as? Bool == true else { throw Failure(message: "element-unavailable") }
    return target
}

func labelCenter(_ label:String, _ id: CGDirectDisplayID, _ width:Int, _ height:Int, _ bounds:[Int], _ requireButton:Bool = false) throws -> [Int] {
    guard let app = NSWorkspace.shared.frontmostApplication,
          let element = try findElement(app,label,nil,true,requireButton) else { return [] }
    if requireButton {
        var role: CFTypeRef?, title: CFTypeRef?, description: CFTypeRef?, subrole: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element,kAXRoleAttribute as CFString,&role) == .success,
              role as? String == "AXButton" else { return [] }
        AXUIElementCopyAttributeValue(element,kAXTitleAttribute as CFString,&title)
        AXUIElementCopyAttributeValue(element,kAXDescriptionAttribute as CFString,&description)
        guard [title as? String,description as? String].compactMap({$0}).first(where:{!$0.isEmpty})?.caseInsensitiveCompare(label) == .orderedSame else { return [] }
        let status = AXUIElementCopyAttributeValue(element,kAXSubroleAttribute as CFString,&subrole)
        guard status == .noValue || status == .attributeUnsupported ||
              (status == .success && subrole as? String == "AXUnknown") else { return [] }
    }
    return elementCenter(element,id,width,height,bounds)
}

func elementCenter(_ element:AXUIElement,_ id:CGDirectDisplayID,_ width:Int,_ height:Int,_ bounds:[Int],readText:Bool = false)->[Int] {
    func value(_ name:String, _ type: AXValueType, _ output: UnsafeMutableRawPointer) -> Bool {
        var raw: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element,name as CFString,&raw) == .success,
              let raw, CFGetTypeID(raw) == AXValueGetTypeID() else { return false }
        return AXValueGetValue(unsafeBitCast(raw,to:AXValue.self),type,output)
    }
    var origin = CGPoint.zero, size = CGSize.zero
    let display = CGDisplayBounds(id)
    guard value(kAXPositionAttribute,.cgPoint,&origin), value(kAXSizeAttribute,.cgSize,&size),
          size.width>0, size.height>0, display.width>0, display.height>0 else { return [] }
    let center = CGPoint(x:origin.x+size.width/2,y:origin.y+size.height/2)
    guard display.contains(center) else { return [] }
    let x = Int((center.x-display.minX)*CGFloat(width)/display.width)
    let y = Int((center.y-display.minY)*CGFloat(height)/display.height)
    guard x>=bounds[0],y>=bounds[1],x<bounds[2],y<bounds[3] else { return [] }
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(center.x),Float(center.y),&hit) == .success,
          let hit else { return [] }
    if !CFEqual(hit,element) {
        // A scroll area can own the hit for its displayed text. Never accept it for input.
        var parent:CFTypeRef?, role:CFTypeRef?
        guard readText,
              AXUIElementCopyAttributeValue(element,kAXParentAttribute as CFString,&parent) == .success,
              let parent, CFEqual(parent,hit),
              AXUIElementCopyAttributeValue(hit,kAXRoleAttribute as CFString,&role) == .success,
              role as? String == "AXScrollArea" else { return [] }
    }
    return [x,y]
}

func background(_ request: [String: Any]) throws {
    guard AXIsProcessTrusted(), let bundle = request["bundle"] as? String,
          let label = request["label"] as? String, !label.isEmpty else { throw Failure(message: "invalid-target") }
    let apps = NSRunningApplication.runningApplications(withBundleIdentifier: bundle).filter { $0.bundleIdentifier == bundle }
    guard apps.count == 1, let app = apps.first else { throw Failure(message: "app-not-unique") }
    let text = request["text"] as? String
    guard let target = try findElement(app,label,text,false) else { throw Failure(message:"element-unavailable") }
    let result: AXError
    if let text {
        result = AXUIElementSetAttributeValue(target, kAXValueAttribute as CFString, text as CFString)
    } else {
        result = AXUIElementPerformAction(target, kAXPressAction as CFString)
    }
    guard result == .success else { throw Failure(message: "background-action-failed") }
    if #available(macOS 14.0, *) { DispatchQueue.main.async { AgentPreview.current?.follow(app.processIdentifier) } }
}

func visionCheck() throws -> [String: Any] {
    let code = String(Int.random(in: 10000...99999))
    guard let bitmap = CGContext(data: nil, width: 320, height: 100, bitsPerComponent: 8,
                                 bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                 bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
        throw Failure(message: "image-failed")
    }
    bitmap.setFillColor(CGColor(gray: 1, alpha: 1))
    bitmap.fill(CGRect(x: 0, y: 0, width: 320, height: 100))
    let font = CTFontCreateWithName("Menlo-Bold" as CFString, 56, nil)
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: code, attributes: [
        .font: font, .foregroundColor: CGColor(gray: 0, alpha: 1)
    ]))
    bitmap.textPosition = CGPoint(x: 75, y: 30)
    CTLineDraw(line, bitmap)
    guard let image = bitmap.makeImage() else { throw Failure(message: "image-failed") }
    return ["code": code, "png": try encodePNG(image)]
}

@available(macOS 14.0, *)
final class AgentPreview: NSObject {
    static var current: AgentPreview?
    private let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 390, height: 266),
                                styleMask: [.nonactivatingPanel, .borderless, .resizable],
                                backing: .buffered, defer: false)
    private let image = NSImageView()
    private let title = NSTextField(labelWithString: "Gustaf")
    private let collapse = NSButton()
    private let marker = NSView()
    private var timer: Timer?
    private var busy = false
    private var expanded: NSSize?
    private var target: pid_t?
    private var backgroundUntil = Date.distantPast
    private var bounds = CGRect.zero
    private var generation = 0
    private var click = 0
    private var typingUntil = Date.distantPast

    init(locale: String) {
        super.init()
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.isMovableByWindowBackground = true
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.sharingType = .none
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        panel.minSize = NSSize(width: 250, height: 155)
        let root = NSVisualEffectView(frame: panel.contentView!.bounds)
        root.material = .hudWindow
        root.state = .active
        root.appearance = NSAppearance(named: .darkAqua)
        root.wantsLayer = true
        root.layer?.cornerRadius = 16
        root.layer?.masksToBounds = true
        panel.contentView = root
        title.font = .systemFont(ofSize: 13, weight: .semibold)
        title.lineBreakMode = .byTruncatingTail
        image.imageScaling = .scaleProportionallyUpOrDown
        let stop = NSButton()
        let russian = locale == "ru"
        for (button, symbol, label, action) in [
            (collapse, "chevron.down", russian ? "Свернуть или развернуть" : "Collapse or expand", #selector(toggle)),
            (stop, "stop.circle.fill", russian ? "Остановить управление" : "Stop control", #selector(end))
        ] {
            button.isBordered = false
            button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)
            button.toolTip = label
            button.target = self
            button.action = action
            button.imageScaling = .scaleProportionallyUpOrDown
        }
        stop.contentTintColor = .systemRed
        for view in [image, title, collapse, stop] {
            view.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(view)
        }
        NSLayoutConstraint.activate([
            title.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 14),
            title.centerYAnchor.constraint(equalTo: stop.centerYAnchor),
            title.trailingAnchor.constraint(lessThanOrEqualTo: collapse.leadingAnchor, constant: -6),
            stop.topAnchor.constraint(equalTo: root.topAnchor, constant: 6),
            stop.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -9),
            collapse.trailingAnchor.constraint(equalTo: stop.leadingAnchor, constant: -5),
            collapse.centerYAnchor.constraint(equalTo: stop.centerYAnchor),
            stop.widthAnchor.constraint(equalToConstant: 28), stop.heightAnchor.constraint(equalToConstant: 28),
            collapse.widthAnchor.constraint(equalToConstant: 26), collapse.heightAnchor.constraint(equalToConstant: 26),
            image.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 5),
            image.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -5),
            image.topAnchor.constraint(equalTo: root.topAnchor, constant: 40),
            image.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -4)
        ])
        marker.wantsLayer = true
        marker.layer?.cornerRadius = 9
        marker.layer?.borderWidth = 2
        marker.layer?.borderColor = NSColor.white.cgColor
        marker.layer?.backgroundColor = NSColor.systemBlue.withAlphaComponent(0.7).cgColor
        marker.isHidden = true
        image.addSubview(marker)
        if let area = NSScreen.main?.visibleFrame {
            panel.setFrameOrigin(NSPoint(x: area.maxX - 410, y: area.minY + 20))
        }
        panel.orderFrontRegardless()
        timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in self?.refresh() }
    }

    func hideContent() {
        clear()
        title.stringValue = "Gustaf"
    }

    @objc private func end() {
        timer?.invalidate()
        clear()
        panel.orderOut(nil)
        stopLive()
        emit(["id": 0, "error": "stop-control"])
    }

    private func clear() {
        generation += 1
        image.image = nil
        marker.isHidden = true
        bounds = .zero
    }

    @objc private func toggle() {
        clear()
        let old = panel.frame
        let size = expanded ?? NSSize(width: old.width, height: 44)
        expanded = expanded == nil ? old.size : nil
        panel.minSize = NSSize(width: 250, height: expanded == nil ? 155 : 44)
        panel.maxSize = NSSize(width: 8000, height: expanded == nil ? 8000 : 44)
        collapse.image = NSImage(systemSymbolName: expanded == nil ? "chevron.down" : "chevron.up", accessibilityDescription: collapse.toolTip)
        panel.setFrame(NSRect(x: old.minX, y: old.maxY - size.height, width: size.width, height: size.height), display: true)
        refresh()
    }

    func follow(_ pid: pid_t) {
        if target != pid { clear() }
        target = pid
        backgroundUntil = Date().addingTimeInterval(4)
        refresh()
    }

    func beforeInput(_ kind: String, point: CGPoint) {
        backgroundUntil = .distantPast
        if kind == "key" || kind == "text" {
            typingUntil = Date().addingTimeInterval(0.8)
            return
        }
        // Agent screenshots exclude the floating panel. Keep it out of the way of the real click.
        guard let primary = NSScreen.screens.first, let area = panel.screen?.visibleFrame else { return }
        let position = NSPoint(x: point.x, y: primary.frame.maxY - point.y)
        guard panel.frame.contains(position) else { return }
        let x = position.x > area.midX ? area.minX + 12 : area.maxX - panel.frame.width - 12
        let y = position.y > area.midY ? area.minY + 12 : area.maxY - panel.frame.height - 12
        panel.setFrameOrigin(NSPoint(x: x, y: y))
    }

    func mark(_ point: CGPoint) {
        guard bounds.contains(point), !image.isHidden else { return }
        let box = image.bounds
        let scale = min(box.width / bounds.width, box.height / bounds.height)
        marker.frame = CGRect(x: box.midX + (point.x - bounds.midX) * scale - 9,
                              y: box.midY - (point.y - bounds.midY) * scale - 9, width: 18, height: 18)
        marker.isHidden = false
        click += 1
        let id = click
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.55) { [weak self] in
            if self?.click == id { self?.marker.isHidden = true }
        }
    }

    private func refresh() {
        guard expanded == nil, !busy else { return }
        let locked = (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool
        guard locked == false || locked == nil, !IsSecureEventInputEnabled(), CGPreflightScreenCaptureAccess(),
              let front = NSWorkspace.shared.frontmostApplication,
              !["com.apple.SecurityAgent","com.apple.loginwindow","com.apple.UserNotificationCenter"].contains(front.bundleIdentifier ?? "") else {
            clear()
            title.stringValue = "Gustaf"
            return
        }
        let pid = Date() < backgroundUntil ? target ?? front.processIdentifier : front.processIdentifier
        if target != pid { clear(); target = pid }
        let revision = generation
        busy = true
        Task { @MainActor in
            defer { busy = false }
            do {
                let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false)
                guard revision == generation else { return }
                guard let window = content.windows.first(where: {
                    $0.owningApplication?.processID == pid && $0.windowLayer == 0 &&
                    $0.frame.width > 60 && $0.frame.height > 40 && ($0.isOnScreen || Date() < backgroundUntil)
                }) else { clear(); return }
                title.stringValue = (Date() < typingUntil ? "⌨  " : "") + (window.owningApplication?.applicationName ?? "Gustaf")
                let config = SCStreamConfiguration()
                let scale = min(1, 840 / max(window.frame.width,window.frame.height))
                config.width = max(1, Int(window.frame.width * scale))
                config.height = max(1, Int(window.frame.height * scale))
                config.showsCursor = true
                config.ignoreShadowsSingleWindow = true
                let frame = try await SCScreenshotManager.captureImage(
                    contentFilter: SCContentFilter(desktopIndependentWindow: window), configuration: config)
                guard revision == generation, !IsSecureEventInputEnabled() else { return }
                bounds = window.frame
                image.image = NSImage(cgImage: frame, size: .zero)
            } catch { clear() }
        }
    }
}

func encodePNG(_ image: CGImage) throws -> String {
    let data = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else {
        throw Failure(message: "encode-failed")
    }
    CGImageDestinationAddImage(destination, image, nil)
    guard CGImageDestinationFinalize(destination) else { throw Failure(message: "encode-failed") }
    return (data as Data).base64EncodedString()
}

func capture(_ display: CGDirectDisplayID, width: Int, height: Int, previous: String?, live: Bool) throws -> [String: Any] {
    guard #available(macOS 14.0, *) else { throw Failure(message: "capture-requires-macos-14") }
    guard CGPreflightScreenCaptureAccess() else { throw Failure(message: "screen-recording-denied") }
    if live, let image = liveSource(display, width: width, height: height, cursor: true)?.image() {
        return try encodeFrame(image, previous: previous)
    }
    var captured: CGImage?
    var failure: String?
    let done = DispatchSemaphore(value: 0)
    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { content, error in
        guard let target = content?.displays.first(where: { $0.displayID == display }) else {
            failure = error == nil ? "display-not-found" : "capture-failed"
            done.signal()
            return
        }
        let configuration = SCStreamConfiguration()
        configuration.width = width
        configuration.height = height
        configuration.showsCursor = true
        SCScreenshotManager.captureImage(contentFilter: SCContentFilter(display: target, excludingWindows: content?.windows.filter { $0.owningApplication?.processID == getpid() } ?? []),
                                         configuration: configuration) { image, _ in
            captured = image
            if image == nil { failure = "capture-failed" }
            done.signal()
        }
    }
    guard done.wait(timeout: .now() + 15) == .success else { throw Failure(message: "capture-timed-out") }
    guard let image = captured else { throw Failure(message: failure ?? "capture-failed") }
    return try encodeFrame(image, previous: previous)
}

func encodeFrame(_ image: CGImage, previous: String?) throws -> [String: Any] {
    guard let pixels = image.dataProvider?.data else { throw Failure(message: "capture-failed") }
    let digest = Data(SHA256.hash(data: pixels as Data)).base64EncodedString()
    let data = digest == previous ? "" : try encodePNG(image)
    return ["data": data, "digest": digest, "width": image.width, "height": image.height]
}

func context() -> [String: Any] {
    let session = CGSessionCopyCurrentDictionary() as? [String: Any]
    var result: [String: Any] = [
        "screenLocked": session?["CGSSessionScreenIsLocked"] as? Bool ?? false,
        "secureInput": IsSecureEventInputEnabled(),
    ]
    if let app = NSWorkspace.shared.frontmostApplication {
        result["app"] = ["name": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? "", "pid": app.processIdentifier]
        if AXIsProcessTrusted() {
            let element = AXUIElementCreateApplication(app.processIdentifier)
            AXUIElementSetMessagingTimeout(element, 0.2)
            var window: CFTypeRef?
            var title: CFTypeRef?
            if AXUIElementCopyAttributeValue(element, kAXFocusedWindowAttribute as CFString, &window) == .success,
               let window, CFGetTypeID(window) == AXUIElementGetTypeID(),
               AXUIElementCopyAttributeValue(unsafeBitCast(window, to: AXUIElement.self), kAXTitleAttribute as CFString, &title) == .success,
               let title = title as? String {
                result["windowTitle"] = String(title.prefix(500))
            }
        }
    }
    return result
}

func post(_ event: CGEvent?) throws {
    guard AXIsProcessTrusted() else { throw Failure(message: "accessibility-denied") }
    guard let event else { throw Failure(message: "event-failed") }
    event.post(tap: .cghidEventTap)
}

func mouseTypes(_ button: String) -> (down: CGEventType, up: CGEventType, drag: CGEventType, button: CGMouseButton) {
    switch button {
    case "right": return (.rightMouseDown, .rightMouseUp, .rightMouseDragged, .right)
    case "middle": return (.otherMouseDown, .otherMouseUp, .otherMouseDragged, .center)
    default: return (.leftMouseDown, .leftMouseUp, .leftMouseDragged, .left)
    }
}

func input(_ request: [String: Any]) throws {
    let point = CGPoint(x: request["x"] as? Double ?? 0, y: request["y"] as? Double ?? 0)
    if #available(macOS 14.0, *), let kind = request["kind"] as? String {
        DispatchQueue.main.sync { AgentPreview.current?.beforeInput(kind, point: point) }
    }
    switch request["kind"] as? String {
    case "move":
        if let button = request["dragging"] as? String {
            let types = mouseTypes(button)
            try post(CGEvent(mouseEventSource: source, mouseType: types.drag, mouseCursorPosition: point, mouseButton: types.button))
        } else {
            try post(CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left))
        }
    case "button":
        let button = request["button"] as? String ?? "left"
        let down = request["down"] as? Bool == true
        let types = mouseTypes(button)
        let event = CGEvent(mouseEventSource: source, mouseType: down ? types.down : types.up, mouseCursorPosition: point, mouseButton: types.button)
        event?.setIntegerValueField(.mouseEventClickState, value: Int64(request["clicks"] as? Int ?? 1))
        try post(event)
        if down && detected != nil && posted == nil { posted = .now() }
        if down, #available(macOS 14.0, *) { DispatchQueue.main.async { AgentPreview.current?.mark(point) } }
        if down { heldButtons.insert(button) } else { heldButtons.remove(button) }
    case "scroll":
        try post(CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 2,
                         wheel1: Int32(request["dy"] as? Int ?? 0), wheel2: Int32(request["dx"] as? Int ?? 0), wheel3: 0))
    case "key":
        let code = CGKeyCode(request["code"] as? Int ?? 0)
        let down = request["down"] as? Bool == true
        let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
        event?.flags = CGEventFlags(rawValue: UInt64(request["flags"] as? Int ?? 0))
        try post(event)
        if down { heldKeys.insert(code) } else { heldKeys.remove(code) }
    case "text":
        let units = Array((request["text"] as? String ?? "").utf16)
        for down in [true, false] {
            let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)
            event?.flags = []
            event?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
            try post(event)
        }
    default: throw Failure(message: "unknown-input")
    }
    // Apps drop synthetic events that arrive faster than they read them.
    usleep(request["kind"] as? String == "move" ? 4_000 : 12_000)
}

func applicationURL(_ name: String) -> URL? {
    if let running = NSWorkspace.shared.runningApplications.first(where: {
        $0.bundleIdentifier == name || $0.localizedName == name
    }), let url = running.bundleURL { return url }
    if name.contains("."), let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: name) { return url }
    let home = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications").path
    for folder in ["/Applications", "/System/Applications", "/System/Applications/Utilities", home] {
        let url = URL(fileURLWithPath: folder).appendingPathComponent("\(name).app")
        if FileManager.default.fileExists(atPath: url.path) { return url }
    }
    return nil
}

func activate(_ name: String) throws {
    guard let url = applicationURL(name) else { throw Failure(message: "app-not-found") }
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.activates = true
    var failed = false
    let done = DispatchSemaphore(value: 0)
    // Launch Services activates the app even though this helper is never the active app.
    NSWorkspace.shared.openApplication(at: url, configuration: configuration) { _, error in
        failed = error != nil
        done.signal()
    }
    guard done.wait(timeout: .now() + 15) == .success, !failed else { throw Failure(message: "activate-failed") }
}

func openSettings(_ permission: String) {
    if permission == "screen-recording" {
        _ = CGRequestScreenCaptureAccess()
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")!)
    } else {
        _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
    }
}

func invalidateFrame() {
    if #available(macOS 14.0, *) {
        DispatchQueue.main.sync { LiveDisplay.current?.invalidate() }
    }
}

func handle(_ request: [String: Any]) throws -> Any {
    switch request["op"] as? String {
    case "vision": return try visionCheck()
    case "preview":
        if #available(macOS 14.0, *) {
            DispatchQueue.main.sync {
                if AgentPreview.current == nil { AgentPreview.current = AgentPreview(locale: request["locale"] as? String ?? "") }
            }
        }
        return NSNull()
    case "permissions":
        return ["screenRecording": CGPreflightScreenCaptureAccess(), "accessibility": AXIsProcessTrusted()]
    case "open-settings": openSettings(request["permission"] as? String ?? ""); return NSNull()
    case "displays": return displays()
    case "context":
        let info = context()
        if info["screenLocked"] as? Bool == true || info["secureInput"] as? Bool == true {
            DispatchQueue.main.sync { stopLive() }
        }
        return info
    case "background": try background(request); invalidateFrame(); return NSNull()
    case "voice":
        guard AXIsProcessTrusted(), CGPreflightScreenCaptureAccess() else { throw Failure(message: "accessibility-denied") }
        DispatchQueue.main.sync { toggleVoice(locale: request["locale"] as? String ?? "") }
        return NSNull()
    case "sense": return try sense(request)
    case "capture":
        defer { matchedFrame = nil; detected = nil; posted = nil }
        let live = request["live"] as? Bool == true
        if !live { DispatchQueue.main.sync { stopLive() } }
        var result = try capture(CGDirectDisplayID(request["display"] as? Int ?? 0),
                           width: request["width"] as? Int ?? 0, height: request["height"] as? Int ?? 0,
                           previous: request["previous"] as? String, live: live)
        DispatchQueue.main.sync {
            if IsSecureEventInputEnabled() { stopLive() }
            if live && voiceState != "off" {
                result["voiceState"] = voiceState
                if !transcript.isEmpty { result["transcript"] = transcript }
            }
        }
        if let first = matchedFrame, let match = detected {
            var timing: [String:Double] = ["frameToMatchMs": Double(match.uptimeNanoseconds-first.uptimeNanoseconds)/1e6]
            if let input = posted {
                timing["matchToInputMs"] = Double(input.uptimeNanoseconds-match.uptimeNanoseconds)/1e6
            }
            result["timing"] = timing
        }
        return result
    case "input": try input(request); invalidateFrame(); return NSNull()
    case "activate": try activate(request["app"] as? String ?? ""); invalidateFrame(); return NSNull()
    default: throw Failure(message: "unknown-op")
    }
}

/// The shell went away without stopping: leave nothing pressed.
func releaseHeld() {
    for button in heldButtons {
        let types = mouseTypes(button)
        let location = CGEvent(source: nil)?.location ?? .zero
        CGEvent(mouseEventSource: source, mouseType: types.up, mouseCursorPosition: location, mouseButton: types.button)?.post(tap: .cghidEventTap)
    }
    for key in heldKeys {
        CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: false)?.post(tap: .cghidEventTap)
    }
}

/// `--hold-lock <path>`: one owner of the Mac per user, across every Gustaf build and instance.
/// Reads the holder record from stdin, answers one line, then holds an exclusive flock until stdin
/// closes. The kernel drops the lock however this process ends, so a crash never leaves the Mac
/// claimed; the record only explains a refusal.
func holdLock(_ path: String) -> Never {
    let record = readLine() ?? "{}"
    try? FileManager.default.createDirectory(atPath: (path as NSString).deletingLastPathComponent,
                                             withIntermediateDirectories: true)
    let fd = open(path, O_RDWR | O_CREAT | O_CLOEXEC, 0o600)
    guard fd >= 0 else { emit(["error": "lock-failed"]); exit(1) }
    if flock(fd, LOCK_EX | LOCK_NB) != 0 {
        guard errno == EWOULDBLOCK else { emit(["error": "lock-failed"]); exit(1) }
        let holder = FileHandle(fileDescriptor: fd).readDataToEndOfFile()
        emit(["busy": (try? JSONSerialization.jsonObject(with: holder)) ?? NSNull()])
        exit(0)
    }
    let data = Array(record.utf8)
    guard ftruncate(fd, 0) == 0, pwrite(fd, data, data.count, 0) == data.count else {
        emit(["error": "lock-failed"])
        exit(1)
    }
    emit(["held": true])
    while readLine() != nil {}
    // Clearing the record stops a later reader naming an owner that is gone.
    ftruncate(fd, 0)
    exit(0)
}

if CommandLine.arguments.count == 3 && CommandLine.arguments[1] == "--hold-lock" {
    holdLock(CommandLine.arguments[2])
}

NSApplication.shared.setActivationPolicy(.accessory)
for notification in [NSWorkspace.sessionDidResignActiveNotification, NSWorkspace.willSleepNotification] {
    NSWorkspace.shared.notificationCenter.addObserver(forName: notification, object: nil, queue: .main) { _ in
        stopLive()
        if #available(macOS 14.0, *) { AgentPreview.current?.hideContent() }
    }
}
DistributedNotificationCenter.default().addObserver(forName: Notification.Name("com.apple.screenIsLocked"), object: nil, queue: .main) { _ in
        stopLive()
        if #available(macOS 14.0, *) { AgentPreview.current?.hideContent() }
    }
Thread.detachNewThread {
    while let line = readLine() {
        guard line.utf8.count <= 64 * 1024, let data = line.data(using: .utf8),
              let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = request["id"] as? UInt64 else { continue }
        do { emit(["id": id, "result": try handle(request)]) }
        catch let failure as Failure { emit(["id": id, "error": failure.message]) }
        catch { emit(["id": id, "error": "failed"]) }
    }
    releaseHeld()
    exit(0)
}
NSApplication.shared.run()
