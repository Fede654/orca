import AppKit
import AudioToolbox
import Carbon
import CoreAudio
import Foundation

private struct OutputChange: Codable {
    let device: AudioDeviceID
    let uid: String
    let control: OutputControl
    let before: UInt32
    let applied: UInt32
}

private enum OutputControl: String, Codable {
    case mute, volume, virtualVolume

    var address: AudioObjectPropertyAddress {
        let selector: AudioObjectPropertySelector
        switch self {
        case .mute: selector = kAudioDevicePropertyMute
        case .volume: selector = kAudioDevicePropertyVolumeScalar
        case .virtualVolume: selector = kAudioHardwareServiceDeviceProperty_VirtualMasterVolume
        }
        return AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioDevicePropertyScopeOutput, mElement: 0)
    }

    func read(_ device: AudioDeviceID) -> UInt32? {
        var address = self.address
        var value: UInt32 = 0
        var size = UInt32(MemoryLayout.size(ofValue: value))
        guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, &value) == noErr,
              size == UInt32(MemoryLayout.size(ofValue: value)) else { return nil }
        return value
    }

    func write(_ device: AudioDeviceID, _ value: UInt32) -> Bool {
        var address = self.address
        var value = value
        return AudioObjectSetPropertyData(
            device, &address, 0, nil, UInt32(MemoryLayout.size(ofValue: value)), &value
        ) == noErr
    }

    func isSettable(_ device: AudioDeviceID) -> Bool {
        var address = self.address
        var settable: DarwinBoolean = false
        return AudioObjectIsPropertySettable(device, &address, &settable) == noErr && settable.boolValue
    }
}

private func defaultOutput() -> AudioDeviceID? {
    var address = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyDefaultOutputDevice,
        mScope: kAudioObjectPropertyScopeGlobal, mElement: 0
    )
    var device = AudioDeviceID(kAudioObjectUnknown)
    var size = UInt32(MemoryLayout.size(ofValue: device))
    let status = AudioObjectGetPropertyData(
        AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &device
    )
    return status == noErr && device != kAudioObjectUnknown ? device : nil
}

private func outputUID(_ device: AudioDeviceID) -> String? {
    var address = AudioObjectPropertyAddress(
        mSelector: kAudioDevicePropertyDeviceUID,
        mScope: kAudioObjectPropertyScopeGlobal, mElement: 0
    )
    var uid: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout.size(ofValue: uid))
    guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, &uid) == noErr,
          let uid else { return nil }
    return uid.takeRetainedValue() as String
}

private func changeOutput(mute: Bool) -> OutputChange? {
    guard let device = defaultOutput(), let uid = outputUID(device) else { return nil }
    let muted = OutputControl.mute.read(device)
    guard muted != 1 else { return nil }
    let controls: [OutputControl] = mute && muted == 0
        ? [.mute, .volume, .virtualVolume] : [.volume, .virtualVolume]
    guard let control = controls.first(where: { $0.isSettable(device) }),
          let before = control.read(device) else { return nil }

    let target: UInt32
    if control == .mute {
        target = 1
    } else {
        let level = Float32(bitPattern: before)
        guard level > 0, level <= 1 else { return nil }
        target = (mute ? Float32(0) : level * 0.25).bitPattern
    }
    guard defaultOutput() == device, outputUID(device) == uid,
          OutputControl.mute.read(device) == muted,
          control.read(device) == before, control.write(device, target) else { return nil }

    // Drivers may round the scalar to a hardware step.
    let applied = control.read(device) ?? target
    guard applied != before,
          control == .mute ? applied == target : Float32(bitPattern: applied) < Float32(bitPattern: before)
    else { return nil }
    return OutputChange(device: device, uid: uid, control: control, before: before, applied: applied)
}

private func restoreOutput(_ change: OutputChange) {
    // Restore only the original audio object, even if the default route has moved.
    guard outputUID(change.device) == change.uid,
          change.control.read(change.device) == change.applied else { return }
    _ = change.control.write(change.device, change.before)
}

private struct PausedPlayback: Codable {
    let bundleID: String
    let pid: pid_t
    let launchedAt: TimeInterval
    let track: String
    let position: Double
    let positionTolerance: Double
}

private enum Player: String {
    case spotify = "com.spotify.client"
    case music = "com.apple.Music"

    var eventClass: String { self == .spotify ? "spfy" : "hook" }
    var trackIDProperty: String { self == .spotify ? "spur" : "pPIS" }

    func runningApplication() -> NSRunningApplication? {
        let apps = NSRunningApplication.runningApplications(withBundleIdentifier: rawValue)
        return apps.count == 1 ? apps.first : nil
    }
}

private func code(_ string: String) -> UInt32 {
    string.utf8.reduce(0) { ($0 << 8) | UInt32($1) }
}

private func property(_ name: String, of container: NSAppleEventDescriptor = .null()) -> NSAppleEventDescriptor? {
    let record = NSAppleEventDescriptor.record()
    record.setDescriptor(NSAppleEventDescriptor(typeCode: code("prop")), forKeyword: code("want"))
    record.setDescriptor(NSAppleEventDescriptor(enumCode: code("prop")), forKeyword: code("form"))
    record.setDescriptor(NSAppleEventDescriptor(typeCode: code(name)), forKeyword: code("seld"))
    record.setDescriptor(container, forKeyword: code("from"))
    return record.coerce(toDescriptorType: code("obj "))
}

private struct PlayerConnection {
    let app: NSRunningApplication

    private var target: NSAppleEventDescriptor {
        NSAppleEventDescriptor(processIdentifier: app.processIdentifier)
    }

    func authorized(ask: Bool) -> Bool {
        let descriptor = target
        guard !app.isTerminated, let address = descriptor.aeDesc else { return false }
        return withExtendedLifetime(descriptor) {
            AEDeterminePermissionToAutomateTarget(
                address, AEEventClass(typeWildCard), AEEventID(typeWildCard), ask
            ) == noErr
        }
    }

    func send(_ eventClass: String, _ eventID: String,
              object: NSAppleEventDescriptor? = nil) -> NSAppleEventDescriptor? {
        guard !app.isTerminated else { return nil }
        // Use the apps' AppleScript terminology with PID-addressed events to prevent auto-launch.
        let event = NSAppleEventDescriptor(
            eventClass: code(eventClass), eventID: code(eventID), targetDescriptor: target,
            returnID: AEReturnID(kAutoGenerateReturnID), transactionID: AETransactionID(kAnyTransactionID)
        )
        if let object { event.setParam(object, forKeyword: AEKeyword(keyDirectObject)) }
        guard let reply = try? event.sendEvent(options: [.waitForReply, .neverInteract], timeout: 0.35),
              (reply.paramDescriptor(forKeyword: AEKeyword(keyErrorNumber))?.int32Value ?? 0) == 0
        else { return nil }
        return reply
    }

    func read(_ name: String, of container: NSAppleEventDescriptor = .null()) -> NSAppleEventDescriptor? {
        guard let object = property(name, of: container) else { return nil }
        return send("core", "getd", object: object)?.paramDescriptor(forKeyword: AEKeyword(keyDirectObject))
    }

    func state(_ state: String) -> Bool {
        read("pPlS")?.enumCodeValue == code(state)
    }

    func track(_ player: Player) -> String? {
        guard let current = property("pTrk"), let id = read(player.trackIDProperty, of: current)?.stringValue,
              !id.isEmpty else { return nil }
        return id
    }

    func position() -> Double? {
        guard let position = read("pPos")?.coerce(toDescriptorType: DescType(typeIEEE64BitFloatingPoint))?.doubleValue,
              position.isFinite, position >= 0 else { return nil }
        return position
    }
}

private func pause(_ player: Player) -> PausedPlayback? {
    guard let app = player.runningApplication(), let launchedAt = app.launchDate?.timeIntervalSince1970
    else { return nil }
    let connection = PlayerConnection(app: app)
    guard connection.authorized(ask: false), connection.state("kPSP"),
          let track = connection.track(player), let position = connection.position(),
          connection.state("kPSP") else { return nil }
    let accepted = connection.send(player.eventClass, "Paus") != nil
    let pausedAt = connection.state("kPSp") && connection.track(player) == track
        ? connection.position() : nil
    guard accepted || pausedAt != nil else { return nil }
    return PausedPlayback(
        bundleID: player.rawValue, pid: app.processIdentifier, launchedAt: launchedAt,
        track: track, position: pausedAt ?? position, positionTolerance: pausedAt == nil ? 1 : 0
    )
}

private func resume(_ playback: PausedPlayback) {
    guard let player = Player(rawValue: playback.bundleID),
          let app = player.runningApplication(), app.processIdentifier == playback.pid,
          app.launchDate?.timeIntervalSince1970 == playback.launchedAt else { return }
    let connection = PlayerConnection(app: app)
    guard connection.authorized(ask: false) else { return }
    if playback.positionTolerance > 0 && connection.state("kPSP") {
        Thread.sleep(forTimeInterval: 0.15)
    }
    guard connection.state("kPSp"),
          connection.track(player) == playback.track,
          let position = connection.position(),
          abs(position - playback.position) <= playback.positionTolerance,
          connection.state("kPSp") else { return }
    _ = connection.send(player.eventClass, "Play")
}

private func emit<T: Encodable>(_ value: T?) {
    guard let value, let data = try? JSONEncoder().encode(value) else { return }
    print(data.base64EncodedString())
}

private func decode<T: Decodable>(_ type: T.Type, _ token: String) -> T? {
    guard let data = Data(base64Encoded: token) else { return nil }
    return try? JSONDecoder().decode(type, from: data)
}

switch Array(CommandLine.arguments.dropFirst()) {
case ["duck"]:
    emit(changeOutput(mute: false))
case ["mute"]:
    emit(changeOutput(mute: true))
case let args where args.count == 2:
    switch args[0] {
    case "restore-output":
        if let change = decode(OutputChange.self, args[1]) { restoreOutput(change) }
    case "pause":
        if let player = Player(rawValue: args[1]) { emit(pause(player)) }
    case "resume":
        if let playback = decode(PausedPlayback.self, args[1]) { resume(playback) }
    case "authorize":
        if let app = Player(rawValue: args[1])?.runningApplication(),
           PlayerConnection(app: app).authorized(ask: true) {
            print("granted")
        }
    default:
        break
    }
default:
    break
}
