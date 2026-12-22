import { runProcess } from '@orca/process-host'
import type {
  DictationPlaybackCapabilities,
  DictationPlaybackMode
} from '../../shared/speech/speech-types'

// A missing result means the command timed out after it may have taken effect.
type Command = (program: string, args: string[]) => Promise<string | null | undefined>
type Restore = () => Promise<void>

const command: Command = async (program, args) => {
  try {
    // The current desktop session may differ from the process launcher's inherited environment.
    const result = await runProcess({ program, args, env: { ...process.env }, timeoutMs: 1200 })
    if (result.timedOut || result.signal) {
      return undefined
    }
    return result.code === 0 ? result.stdout : null
  } catch {
    return null
  }
}

const BUS = 'org.freedesktop.DBus'
const PLAYER = 'org.mpris.MediaPlayer2.Player'
const PLAYER_PATH = '/org/mpris/MediaPlayer2'

type SinkIdentity = { id: string; serial: string }

export function createLinuxDictationPlayback(run: Command = command) {
  function wpctl(...args: string[]): ReturnType<Command> {
    return run('wpctl', args)
  }

  async function identifySink(target: string): Promise<SinkIdentity | null> {
    const output = await wpctl('inspect', target)
    const id = output?.match(/^id (\d+), type PipeWire:Interface:Node/m)?.[1]
    const serial = output?.match(/\bobject\.serial = "(\d+)"/)?.[1]
    return id && serial ? { id, serial } : null
  }

  async function getVolume(id: string): Promise<{ volume: number; muted: boolean } | null> {
    const output = await wpctl('get-volume', id)
    const match = output?.match(/^Volume: (\d+(?:\.\d+)?)( \[MUTED\])?\s*$/)
    return match ? { volume: Number(match[1]), muted: Boolean(match[2]) } : null
  }

  function setVolume(id: string, volume: number) {
    const limitArgs = volume > 1 ? ['--limit', String(volume)] : []
    return wpctl('set-volume', id, String(volume), ...limitArgs)
  }

  async function duck(): Promise<Restore | undefined> {
    const sink = await identifySink('@DEFAULT_AUDIO_SINK@')
    if (!sink) {
      return
    }
    const original = await getVolume(sink.id)
    if (!original || original.muted || original.volume === 0) {
      return
    }
    if ((await identifySink(sink.id))?.serial !== sink.serial) {
      return
    }
    const target = original.volume * 0.5
    if ((await setVolume(sink.id, target)) === null) {
      return
    }
    // wpctl reports two decimal places. Remember its actual rounded value.
    const applied = await getVolume(sink.id)
    if (applied && Math.abs(applied.volume - target) > 0.0051) {
      return
    }
    return async () => {
      if ((await identifySink(sink.id))?.serial !== sink.serial) {
        return
      }
      const current = await getVolume(sink.id)
      if (!current) {
        return
      }
      const stillDucked = applied
        ? current.volume === applied.volume
        : Math.abs(current.volume - target) <= 0.0051
      if (stillDucked && (await identifySink(sink.id))?.serial === sink.serial) {
        await setVolume(sink.id, original.volume)
      }
    }
  }

  function dbus(destination: string, path: string, method: string, ...args: string[]) {
    return run('gdbus', [
      'call',
      '--session',
      '--dest',
      destination,
      '--object-path',
      path,
      '--method',
      method,
      ...args
    ])
  }

  function bus(method: string, ...args: string[]) {
    return dbus(BUS, '/org/freedesktop/DBus', `${BUS}.${method}`, ...args)
  }

  function player(owner: string, method: string) {
    return dbus(owner, PLAYER_PATH, `${PLAYER}.${method}`)
  }

  async function playerState(owner: string) {
    const output = await dbus(owner, PLAYER_PATH, `${BUS}.Properties.GetAll`, PLAYER)
    const status = output?.match(/'PlaybackStatus': <'(Playing|Paused|Stopped)'>/)?.[1]
    const track = output?.match(/'mpris:trackid': <(?:objectpath )?'(\/[\w/]*)'>/)?.[1]
    if (!status || !track || track === '/org/mpris/MediaPlayer2/TrackList/NoTrack') {
      return null
    }
    return { status, track, canPause: output?.includes("'CanPause': <true>") }
  }

  async function pause(): Promise<Restore | undefined> {
    const names = await bus('ListNames')
    const players = [...(names?.matchAll(/'(org\.mpris\.MediaPlayer2\.[\w.-]+)'/g) ?? [])]
      .slice(0, 16)
      .map((match) => match[1])
    const owners = await Promise.all(
      players.map(async (name) => (await bus('GetNameOwner', name))?.match(/\('(:[\w.]+)',\)/)?.[1])
    )
    const paused = await Promise.all(
      [...new Set(owners.filter((owner): owner is string => Boolean(owner)))].map(async (owner) => {
        const state = await playerState(owner)
        if (state?.status !== 'Playing' || !state.canPause) {
          return
        }
        const result = await player(owner, 'Pause')
        if (result === null) {
          return
        }
        if (result === undefined) {
          const current = await playerState(owner)
          if (current && (current.status !== 'Paused' || current.track !== state.track)) {
            return
          }
        }
        return { owner, track: state.track }
      })
    )
    return async () => {
      await Promise.all(
        paused.map(async (entry) => {
          if (!entry) {
            return
          }
          const current = await playerState(entry.owner)
          if (current?.status === 'Paused' && current.track === entry.track) {
            await player(entry.owner, 'Play')
          }
        })
      )
    }
  }

  return {
    async capabilities(): Promise<DictationPlaybackCapabilities> {
      const [sink, names] = await Promise.all([
        identifySink('@DEFAULT_AUDIO_SINK@'),
        bus('ListNames')
      ])
      return { duck: Boolean(sink), pause: typeof names === 'string' }
    },
    async begin(mode: DictationPlaybackMode): Promise<Restore | undefined> {
      if (mode === 'duck') {
        return duck()
      }
      if (mode === 'pause') {
        return pause()
      }
      return undefined
    }
  }
}
