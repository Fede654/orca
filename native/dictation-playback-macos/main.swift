import AppKit
import ApplicationServices
import AudioToolbox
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

private struct PlaybackIdentity: Codable, Hashable {
    let bundleID: String
    let pid: pid_t
    let launchedAt: Date
    let title: String
    let metadata: [String]
}

private struct PlaybackControl {
    let identity: PlaybackIdentity
    let button: AXUIElement
    let action: PlaybackAction
    let position: Double?
}

private struct PausedPlayback: Codable {
    let identity: PlaybackIdentity
    let position: Double?
}

private enum PlaybackAction {
    case pause, play
}

private final class NowPlayingPanel {
    private let app: AXUIElement
    private let deadline = ProcessInfo.processInfo.systemUptime + 2.75
    private let panelNames: Set<String> = ["Now Playing", "En reproducción", "Ahora suena"]

    init?() {
        guard AXIsProcessTrusted() else { return nil }
        guard AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 0.12) == .success,
              let controlCenter = Self.application("com.apple.controlcenter") else { return nil }
        app = controlCenter
    }

    private static func application(_ bundleID: String) -> AXUIElement? {
        let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
        guard running.count == 1, let process = running.first else { return nil }
        return AXUIElementCreateApplication(process.processIdentifier)
    }

    private var hasTime: Bool { ProcessInfo.processInfo.systemUptime < deadline }

    private func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
        var value: CFTypeRef?
        guard hasTime, AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else {
            return nil
        }
        return value
    }

    private func string(_ element: AXUIElement, _ name: String) -> String? {
        guard let text = attribute(element, name) as? String,
              !text.isEmpty, text.utf8.count <= 256 else { return nil }
        return text
    }

    private func children(_ element: AXUIElement) -> [AXUIElement]? {
        attribute(element, kAXChildrenAttribute) as? [AXUIElement]
    }

    private func role(_ element: AXUIElement) -> String? {
        string(element, kAXRoleAttribute)
    }

    private func isNamedPanel(_ element: AXUIElement) -> Bool {
        [kAXDescriptionAttribute, kAXTitleAttribute, kAXLabelValueAttribute].contains { name in
            string(element, name).map { panelNames.contains($0) } ?? false
        }
    }

    private func menuItem() -> AXUIElement? {
        // Newer macOS versions expose system menu extras through MenuBarAgent.
        let owners = [app, Self.application("com.apple.MenuBarAgent")].compactMap { $0 }
        var matches: [AXUIElement] = []
        for owner in owners {
            for attributeName in [kAXExtrasMenuBarAttribute, kAXMenuBarAttribute] {
                guard let value = attribute(owner, attributeName), CFGetTypeID(value) == AXUIElementGetTypeID(),
                      let items = children(value as! AXUIElement) else { continue }
                for item in items {
                    let candidates = role(item) == kAXGroupRole ? children(item) ?? [] : [item]
                    for candidate in candidates where role(candidate) == kAXMenuBarItemRole && isNamedPanel(candidate) {
                        if !matches.contains(where: { CFEqual($0, candidate) }) { matches.append(candidate) }
                    }
                }
            }
        }
        return matches.count == 1 ? matches.first : nil
    }

    private func perform(
        _ action: String, on element: AXUIElement, afterChecking check: () -> Bool = { true }
    ) -> Bool {
        var actions: CFArray?
        guard AXUIElementCopyActionNames(element, &actions) == .success,
              let names = actions as? [String], names.contains(action), check() else { return false }
        return AXUIElementPerformAction(element, action as CFString) == .success
    }

    private func windows() -> [AXUIElement]? {
        var value: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &value)
        return status == .success ? value as? [AXUIElement] : nil
    }

    private func rootGroup(_ window: AXUIElement) -> AXUIElement? {
        guard role(window) == kAXWindowRole,
              let groups = children(window)?.filter({ role($0) == kAXGroupRole }),
              groups.count == 1 else { return nil }
        return groups.first
    }

    func withPanel<T>(_ work: (AXUIElement, AXUIElement) -> T) -> T? {
        guard let item = menuItem(), let existing = windows(), hasTime else { return nil }
        if !existing.isEmpty {
            guard existing.count == 1, let window = existing.first, let group = rootGroup(window),
                  isNamedPanel(window) || isNamedPanel(group) ||
                    (attribute(item, kAXSelectedAttribute) as? Bool) == true else { return nil }
            return work(window, group)
        }

        guard perform(kAXPressAction, on: item, afterChecking: {
            hasTime && windows()?.isEmpty == true
        }) else { return nil }
        for _ in 0..<8 where hasTime {
            guard let current = windows(), current.count <= 1 else { return nil }
            if let window = current.first, let group = rootGroup(window) {
                if isNamedPanel(window) || isNamedPanel(group) ||
                    (attribute(item, kAXSelectedAttribute) as? Bool) == true ||
                    !controls(group).isEmpty {
                    defer { dismiss(window, group: group) }
                    return work(window, group)
                }
            }
            Thread.sleep(forTimeInterval: 0.035)
        }
        return nil
    }

    private func dismiss(_ window: AXUIElement, group: AXUIElement) {
        var actions: CFArray?
        guard AXUIElementCopyActionNames(window, &actions) == .success,
              let names = actions as? [String] else { return }
        let target = names.contains(kAXCancelAction) ? window : group
        _ = perform(kAXCancelAction, on: target, afterChecking: { isCurrent(window) })
    }

    private func isCurrent(_ window: AXUIElement) -> Bool {
        guard let current = windows(), current.count == 1, let only = current.first else { return false }
        return CFEqual(only, window)
    }

    private func action(_ button: AXUIElement) -> PlaybackAction? {
        guard role(button) == kAXButtonRole else { return nil }
        let labels = Set([kAXTitleAttribute, kAXDescriptionAttribute, kAXLabelValueAttribute].compactMap {
            string(button, $0)
        })
        let pause = !labels.isDisjoint(with: ["Pause", "Pausar", "Pausa"])
        let play = !labels.isDisjoint(with: ["Play", "Reproducir"])
        guard pause != play else { return nil }
        return pause ? .pause : .play
    }

    private func identity(_ card: AXUIElement, applications: [NSRunningApplication]) -> PlaybackIdentity? {
        let identifier = string(card, kAXIdentifierAttribute)
        let description = string(card, kAXDescriptionAttribute)
        let byIdentifier = applications.filter { identifier != nil && $0.bundleIdentifier == identifier }
        let byDescription = applications.filter { description != nil && $0.localizedName == description }
        let matches = byIdentifier.isEmpty ? byDescription : byIdentifier
        let value = string(card, kAXValueAttribute)
        guard matches.count == 1, let player = matches.first, let bundleID = player.bundleIdentifier,
              byDescription.allSatisfy({ $0.processIdentifier == player.processIdentifier }),
              let launchedAt = player.launchDate, !player.isTerminated,
              let title = string(card, kAXTitleAttribute) ?? value,
              title != description, title != player.localizedName else { return nil }
        let metadata = [description, value, string(card, kAXHelpAttribute)].compactMap { $0 }
        return PlaybackIdentity(
            bundleID: bundleID, pid: player.processIdentifier, launchedAt: launchedAt,
            title: title, metadata: metadata
        )
    }

    private func frame(_ element: AXUIElement) -> CGRect? {
        guard let position = attribute(element, kAXPositionAttribute), CFGetTypeID(position) == AXValueGetTypeID(),
              let size = attribute(element, kAXSizeAttribute), CFGetTypeID(size) == AXValueGetTypeID()
        else { return nil }
        var origin = CGPoint.zero
        var dimensions = CGSize.zero
        guard AXValueGetValue(position as! AXValue, .cgPoint, &origin),
              AXValueGetValue(size as! AXValue, .cgSize, &dimensions),
              dimensions.width > 0, dimensions.height > 0 else { return nil }
        return CGRect(origin: origin, size: dimensions)
    }

    private func isSameRow(_ button: AXUIElement, _ card: AXUIElement) -> Bool {
        guard let control = frame(button), let metadata = frame(card) else { return false }
        return !control.intersects(metadata) && control.midY > metadata.minY && control.midY < metadata.maxY
    }

    private func controls(_ group: AXUIElement, nested: Bool = false) -> [PlaybackControl] {
        guard let elements = children(group), elements.count <= 40 else { return [] }
        let applications = NSWorkspace.shared.runningApplications
        let buttons = elements.filter { role($0) == kAXButtonRole }
        let cards = buttons.map { ($0, identity($0, applications: applications)) }
        let transport = cards.compactMap { button, identity -> (AXUIElement, PlaybackAction)? in
            guard identity == nil, let action = action(button) else { return nil }
            return (button, action)
        }
        let metadata = cards.filter { card, _ in
            !transport.contains(where: { CFEqual($0.0, card) })
        }
        let sliders = nested ? elements.filter { role($0) == kAXSliderRole } : []
        let position = sliders.count == 1 ? sliders.first.flatMap {
            (attribute($0, kAXValueAttribute) as? NSNumber)?.doubleValue
        }.flatMap { $0.isFinite ? $0 : nil } : nil
        let rows = transport.compactMap { button, action -> PlaybackControl? in
            let candidates = nested && buttons.count == 2 ? metadata : metadata.filter {
                isSameRow(button, $0.0)
            }
            guard candidates.count == 1, let (card, candidateIdentity) = candidates.first,
                  let identity = candidateIdentity,
                  transport.filter({ CFEqual($0.0, button) || isSameRow($0.0, card) }).count == 1
            else { return nil }
            return PlaybackControl(identity: identity, button: button, action: action, position: position)
        }
        return nested ? rows : rows + elements.filter {
            role($0) == kAXGroupRole
        }.flatMap { controls($0, nested: true) }
    }

    private func uniqueControl(_ identity: PlaybackIdentity, in group: AXUIElement) -> PlaybackControl? {
        let candidates = controls(group).filter { $0.identity == identity }
        return hasTime && candidates.count == 1 ? candidates.first : nil
    }

    private func press(_ control: PlaybackControl, in window: AXUIElement, group: AXUIElement) -> Bool {
        perform(kAXPressAction, on: control.button, afterChecking: {
            guard hasTime, let current = uniqueControl(control.identity, in: group),
                  CFEqual(current.button, control.button), current.action == control.action,
                  control.action == .pause || current.position == control.position else { return false }
            return isCurrent(window) &&
                (attribute(control.button, kAXEnabledAttribute) as? Bool) == true &&
                action(control.button) == control.action
        })
    }

    func pause() -> [PausedPlayback] {
        withPanel { window, group in
            let identities = Set(controls(group).filter { $0.action == .pause }.map(\.identity))
            var paused: [PausedPlayback] = []
            for identity in identities where hasTime {
                guard let control = uniqueControl(identity, in: group), control.action == .pause,
                      press(control, in: window, group: group) else { continue }
                // AXPress can succeed before the panel reflects the new state.
                var position = control.position
                for _ in 0..<4 where hasTime {
                    if let confirmed = uniqueControl(identity, in: group), confirmed.action == .play {
                        position = confirmed.position
                        break
                    }
                    Thread.sleep(forTimeInterval: 0.035)
                }
                paused.append(PausedPlayback(identity: identity, position: position))
            }
            return paused
        } ?? []
    }

    func resume(_ paused: [PausedPlayback]) {
        _ = withPanel { window, group in
            for session in paused where hasTime {
                guard let control = uniqueControl(session.identity, in: group), control.action == .play,
                      control.position == session.position else { continue }
                _ = press(control, in: window, group: group)
            }
        }
    }
}

private func requestAccessibility() {
    let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
    if AXIsProcessTrustedWithOptions(options) { print("granted") }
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
case ["pause"]:
    if let panel = NowPlayingPanel() {
        let paused = panel.pause()
        if !paused.isEmpty { emit(paused) }
    }
case ["request-accessibility"]:
    requestAccessibility()
case let args where args.count == 2:
    switch args[0] {
    case "restore-output":
        if let change = decode(OutputChange.self, args[1]) { restoreOutput(change) }
    case "resume":
        if let paused = decode([PausedPlayback].self, args[1]), !paused.isEmpty {
            NowPlayingPanel()?.resume(paused)
        }
    default:
        break
    }
default:
    break
}
