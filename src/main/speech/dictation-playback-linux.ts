import { runProcess } from '@orca/process-host'
import { setTimeout as delay } from 'node:timers/promises'

type RestorePlayback = () => Promise<void>
type MixerMode = 'duck' | 'mute'

const DEFAULT_SINK = '@DEFAULT_AUDIO_SINK@'
const DUCK_FRACTION = 0.25
const DBUS = 'org.freedesktop.DBus'
const MPRIS = 'org.mpris.MediaPlayer2'
const PAUSE_ACK_WINDOW_MS = 500
const PAUSE_ACK_POLL_MS = 50

async function command(program: string, args: string[]): Promise<string | undefined> {
  try {
    const result = await runProcess({
      program,
      args,
      env: { ...process.env, LC_ALL: 'C' },
      timeoutMs: 1_250,
      maxOutputBytes: 128 * 1024
    })
    if (!result.timedOut && !result.outputTruncated && result.code === 0) {
      return result.stdout.trim()
    }
  } catch {
    // Optional desktop tools may be absent.
  }
}

function wpctl(...args: string[]): Promise<string | undefined> {
  return command('wpctl', args)
}

async function pipeWireCookie(): Promise<string | undefined> {
  // Object serials distinguish reused node IDs within one PipeWire server.
  const info = await command('pw-cli', ['info', '0'])
  return /^\s*cookie: (\d+)$/m.exec(info ?? '')?.[1]
}

async function inspectSink(target: string): Promise<{ id: string; serial: string } | undefined> {
  const info = (await wpctl('inspect', target)) ?? ''
  const id = /^id (\d+), type PipeWire:Interface:Node$/m.exec(info)?.[1]
  const serial = /^\s*\*?\s*object\.serial = "(\d+)"$/m.exec(info)?.[1]
  if (id && serial && /^\s*\*?\s*media\.class = "Audio\/Sink"$/m.test(info)) {
    return { id, serial }
  }
}

async function mixerState(id: string): Promise<{ volume: string; muted: boolean } | undefined> {
  const state = /^Volume: (\d+\.\d+)( \[MUTED\])?$/.exec((await wpctl('get-volume', id)) ?? '')
  if (state && Number.isFinite(Number(state[1]))) {
    return { volume: state[1], muted: Boolean(state[2]) }
  }
}

async function uniformChannelGain(id: string): Promise<number | undefined> {
  const props = await command('pw-cli', ['enum-params', id, 'Props'])
  const channels =
    /Props:channelVolumes[^\n]*\n[^\n]*Spa:Float[^\n]*\n((?:[ \t]+Float [\d.]+\n?)+)/.exec(
      props ?? ''
    )?.[1]
  const gains = channels
    ?.trim()
    .split(/\s*\n\s*/)
    .map((line) => Number(line.slice(6)))
  // wpctl's scalar write sets every channel, so skip sinks with a balance offset.
  if (gains?.length && gains.every((gain) => Number.isFinite(gain) && gain === gains[0])) {
    return gains[0]
  }
}

async function beginMixer(mode: MixerMode): Promise<RestorePlayback | undefined> {
  const cookie = await pipeWireCookie()
  const sink = cookie && (await inspectSink(DEFAULT_SINK))
  if (!sink) {
    return
  }
  const { id, serial } = sink
  const original = await mixerState(id)
  if (!original || original.muted) {
    return
  }
  let originalVolume = original.volume
  if (mode === 'duck') {
    const gain = await uniformChannelGain(id)
    if (gain === undefined || gain === 0) {
      return
    }
    const volume = Math.cbrt(gain)
    // Corroborate the node's linear gain against WirePlumber's rounded mixer state.
    if (volume.toFixed(2) !== original.volume) {
      return
    }
    originalVolume = volume.toFixed(8)
  }
  const ducked = (Number(originalVolume) * DUCK_FRACTION).toFixed(8)

  const isOriginalSink = async (target: string): Promise<boolean> => {
    if ((await pipeWireCookie()) !== cookie) {
      return false
    }
    const current = await inspectSink(target)
    return current?.id === id && current.serial === serial
  }
  if (!(await isOriginalSink(DEFAULT_SINK))) {
    return
  }

  const matchesAppliedState = async (): Promise<boolean> => {
    const current = await mixerState(id)
    if (mode === 'mute') {
      return current?.muted === true
    }
    if (current?.volume !== Number(ducked).toFixed(2)) {
      return false
    }
    const gain = await uniformChannelGain(id)
    const expectedGain = Math.fround(Math.fround(Number(ducked)) ** 3)
    return gain !== undefined && Math.abs(gain - expectedGain) <= 0.0000005
  }
  const setter = mode === 'mute' ? 'set-mute' : 'set-volume'
  const applied = await wpctl(setter, id, mode === 'mute' ? '1' : ducked)
  if (applied === undefined && !(await matchesAppliedState())) {
    return
  }

  return async () => {
    if (!(await matchesAppliedState()) || !(await isOriginalSink(id))) {
      return
    }
    await wpctl(setter, id, mode === 'mute' ? '0' : originalVolume)
  }
}

function busctl(...args: string[]): Promise<string | undefined> {
  return command('busctl', ['--user', '--no-pager', '--auto-start=no', '--timeout=1s', ...args])
}

function dbusCall(method: string, ...args: string[]): Promise<string | undefined> {
  return busctl('call', DBUS, '/org/freedesktop/DBus', DBUS, method, ...args)
}

async function sessionBusId(): Promise<string | undefined> {
  return /^s "[0-9a-f]{32}"$/.exec((await dbusCall('GetId')) ?? '')?.[0]
}

async function listPlayers(): Promise<Map<string, string>> {
  const players = new Map<string, string>()
  const list = await busctl('--acquired', '--json=short', 'list')
  if (list === undefined) {
    return players
  }
  try {
    const names: unknown = JSON.parse(list)
    if (Array.isArray(names)) {
      for (const service of names) {
        const { name, connection } = service ?? {}
        if (
          typeof name === 'string' &&
          /^org\.mpris\.MediaPlayer2\.[\w.-]+$/.test(name) &&
          typeof connection === 'string' &&
          /^:\d+\.\d+$/.test(connection)
        ) {
          players.set(connection, name)
        }
      }
    }
  } catch {
    // Unsupported or incomplete busctl output.
  }
  return players
}

function playerCommand(
  owner: string,
  method: 'CanPause' | 'Metadata' | 'PlaybackStatus' | 'Pause' | 'Play'
): Promise<string | undefined> {
  return busctl(
    ...(method === 'Metadata' ? ['--json=short'] : []),
    method === 'Pause' || method === 'Play' ? 'call' : 'get-property',
    owner,
    '/org/mpris/MediaPlayer2',
    `${MPRIS}.Player`,
    method
  )
}

async function playerTrackId(owner: string): Promise<string | undefined> {
  const metadata = await playerCommand(owner, 'Metadata')
  if (metadata !== undefined) {
    try {
      const trackId: unknown = JSON.parse(metadata)?.data?.['mpris:trackid']?.data
      if (typeof trackId === 'string') {
        return trackId
      }
    } catch {
      // Some players expose playback state without usable track metadata.
    }
  }
}

async function waitForPaused(owner: string, deadline: number): Promise<boolean> {
  let status = await playerCommand(owner, 'PlaybackStatus')
  while ((status === 's "Playing"' || status === undefined) && performance.now() < deadline) {
    await delay(Math.min(PAUSE_ACK_POLL_MS, deadline - performance.now()))
    status = await playerCommand(owner, 'PlaybackStatus')
  }
  return status === 's "Paused"'
}

async function beginPause(): Promise<RestorePlayback | undefined> {
  const busId = await sessionBusId()
  if (!busId) {
    return
  }
  const players = await listPlayers()
  if ((await sessionBusId()) !== busId) {
    return
  }

  const paused = await Promise.all(
    [...players].map(async ([owner, name]) => {
      if ((await playerCommand(owner, 'CanPause')) !== 'b true') {
        return
      }
      const trackId = await playerTrackId(owner)
      if ((await playerCommand(owner, 'PlaybackStatus')) !== 's "Playing"') {
        return
      }
      const result = await playerCommand(owner, 'Pause')
      const ackDeadline = performance.now() + PAUSE_ACK_WINDOW_MS
      const confirmed = (await playerCommand(owner, 'PlaybackStatus')) === 's "Paused"'
      if (result !== undefined || confirmed) {
        return { owner, name, trackId, ackDeadline: confirmed ? 0 : ackDeadline }
      }
    })
  )
  if (paused.every((owner) => owner === undefined)) {
    return
  }

  return async () => {
    if ((await sessionBusId()) !== busId) {
      return
    }
    await Promise.all(
      paused.map(async (player) => {
        if (!player) {
          return
        }
        const { owner, name, trackId, ackDeadline } = player
        // A player can reply to Pause before its playback state changes.
        if (
          (await waitForPaused(owner, ackDeadline)) &&
          (await sessionBusId()) === busId &&
          (await dbusCall('GetNameOwner', 's', name)) === `s "${owner}"` &&
          (trackId === undefined || (await playerTrackId(owner)) === trackId) &&
          (await playerCommand(owner, 'PlaybackStatus')) === 's "Paused"'
        ) {
          await playerCommand(owner, 'Play')
        }
      })
    )
  }
}

export async function beginLinuxDictationPlayback(
  mode: MixerMode | 'pause'
): Promise<RestorePlayback | undefined> {
  if (process.platform !== 'linux') {
    return
  }
  const restore = await (mode === 'pause' ? beginPause() : beginMixer(mode))
  if (restore) {
    let restored = false
    return async () => {
      if (!restored) {
        restored = true
        await restore()
      }
    }
  }
}
