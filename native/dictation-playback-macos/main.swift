import AudioToolbox
import CoreAudio
import Foundation

struct OutputState: Codable, Equatable {
    let id: AudioDeviceID
    let uid: String
    let selector: AudioObjectPropertySelector
    let volume: Float32
    let muted: Bool

    func matches(_ other: OutputState) -> Bool {
        id == other.id && uid == other.uid && selector == other.selector && volume == other.volume
    }
}

func address(_ selector: AudioObjectPropertySelector, scope: AudioObjectPropertyScope) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}

func readScalar<T>(_ id: AudioObjectID, _ property: AudioObjectPropertyAddress, into value: inout T) -> Bool {
    var property = property
    var size = UInt32(MemoryLayout<T>.size)
    return withUnsafeMutablePointer(to: &value) {
        AudioObjectGetPropertyData(id, &property, 0, nil, &size, $0) == noErr
    }
}

func defaultOutput() -> AudioDeviceID? {
    var id = AudioDeviceID(kAudioObjectUnknown)
    let property = address(kAudioHardwarePropertyDefaultOutputDevice, scope: kAudioObjectPropertyScopeGlobal)
    return readScalar(AudioObjectID(kAudioObjectSystemObject), property, into: &id) && id != kAudioObjectUnknown ? id : nil
}

func outputUID(_ id: AudioDeviceID) -> String? {
    var uid: Unmanaged<CFString>?
    let property = address(kAudioDevicePropertyDeviceUID, scope: kAudioObjectPropertyScopeGlobal)
    guard readScalar(id, property, into: &uid), let uid = uid else { return nil }
    return uid.takeRetainedValue() as String
}

func volumeAddress(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    address(selector, scope: kAudioDevicePropertyScopeOutput)
}

let volumeSelectors = [kAudioHardwareServiceDeviceProperty_VirtualMainVolume, kAudioDevicePropertyVolumeScalar]

func outputState(_ id: AudioDeviceID, selector: AudioObjectPropertySelector? = nil) -> OutputState? {
    guard let uid = outputUID(id) else { return nil }
    for candidate in selector.map({ [$0] }) ?? volumeSelectors {
        guard volumeSelectors.contains(candidate) else { return nil }
        var property = volumeAddress(candidate)
        var settable = DarwinBoolean(false)
        guard AudioObjectHasProperty(id, &property),
              AudioObjectIsPropertySettable(id, &property, &settable) == noErr,
              settable.boolValue else { continue }
        var volume: Float32 = 0
        guard readScalar(id, property, into: &volume), volume.isFinite,
              (0...1).contains(volume) else { continue }
        var muted: UInt32 = 0
        _ = readScalar(id, volumeAddress(kAudioDevicePropertyMute), into: &muted)
        return OutputState(id: id, uid: uid, selector: candidate, volume: volume, muted: muted != 0)
    }
    return nil
}

func ownedVolume(original: Float32, target: Float32, readback: Float32?) -> Float32? {
    guard let readback = readback, readback != original else { return target }
    // Permit at most half of one percentage point of hardware rounding.
    return abs(readback - target) <= 0.005 ? readback : nil
}

// Compare using the same device and scalar control before writing; the user's mute is never changed.
func replace(_ expected: OutputState, target: Float32, duck: Bool) -> Float32? {
    guard target.isFinite, (0...1).contains(target),
          !duck || defaultOutput() == expected.id,
          let current = outputState(expected.id, selector: expected.selector),
          current.matches(expected), !duck || !current.muted else { return nil }
    var property = volumeAddress(expected.selector)
    var volume = target
    guard outputUID(expected.id) == expected.uid,
          AudioObjectSetPropertyData(expected.id, &property, 0, nil, UInt32(MemoryLayout<Float32>.size), &volume) == noErr else {
        return nil
    }
    // Some devices round their scalar volume. Record what the control reports after the write.
    let applied = outputState(expected.id, selector: expected.selector)
    if let applied = applied, applied.uid != expected.uid { return nil }
    return duck ? ownedVolume(original: expected.volume, target: target, readback: applied?.volume) : applied?.volume
}

func printJSON<T: Encodable>(_ value: T) throws {
    let data = try JSONEncoder().encode(value)
    print(String(decoding: data, as: UTF8.self))
}

let args = Array(CommandLine.arguments.dropFirst())
do {
    switch args.first {
    case "snapshot" where args.count == 1:
        try printJSON(defaultOutput().flatMap { outputState($0) })
    case "duck", "restore":
        guard args.count == 3, let target = Float32(args[2]) else { exit(2) }
        let expected = try JSONDecoder().decode(OutputState.self, from: Data(args[1].utf8))
        try printJSON(replace(expected, target: target, duck: args[0] == "duck"))
    case "--self-test" where args.count == 1:
        let state = OutputState(id: 1, uid: "test\\\"uid", selector: kAudioDevicePropertyVolumeScalar, volume: 0.75, muted: false)
        let decoded = try JSONDecoder().decode(OutputState.self, from: JSONEncoder().encode(state))
        let replaced = OutputState(id: 1, uid: "replacement", selector: state.selector, volume: state.volume, muted: false)
        let changed = OutputState(id: state.id, uid: state.uid, selector: state.selector, volume: 0.5, muted: false)
        let muted = OutputState(id: state.id, uid: state.uid, selector: state.selector, volume: state.volume, muted: true)
        guard decoded == state, state.matches(decoded), !state.matches(replaced),
              !state.matches(changed), state.matches(muted),
              ownedVolume(original: 0.75, target: 0.375, readback: 0.377) == 0.377,
              ownedVolume(original: 0.75, target: 0.375, readback: 0.5) == nil,
              ownedVolume(original: 0.75, target: 0.375, readback: nil) == 0.375 else { exit(1) }
    default:
        exit(2)
    }
} catch {
    exit(2)
}
