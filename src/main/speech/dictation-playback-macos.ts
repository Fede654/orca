import { dirname, join } from 'node:path'
import { runProcess } from '@orca/process-host'
import type {
  DictationPlaybackCapabilities,
  DictationPlaybackMode
} from '../../shared/speech/speech-types'

export type MacOutputState = {
  id: number
  uid: string
  selector: number
  volume: number
  muted: boolean
}

type Command = (args: string[]) => Promise<unknown>

const command: Command = async (args) => {
  try {
    const result = await runProcess({
      program: join(dirname(process.execPath), 'orca-dictation-playback'),
      args,
      env: { ...process.env },
      timeoutMs: 1200,
      maxOutputBytes: 16 * 1024
    })
    if (result.timedOut || result.signal || result.outputTruncated) {
      return undefined
    }
    return result.code === 0 ? JSON.parse(result.stdout) : null
  } catch {
    return undefined
  }
}

function isVolume(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

function isOutputState(value: unknown): value is MacOutputState {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    Number.isInteger(value.id) &&
    'uid' in value &&
    typeof value.uid === 'string' &&
    value.uid.length > 0 &&
    'selector' in value &&
    Number.isInteger(value.selector) &&
    'volume' in value &&
    isVolume(value.volume) &&
    'muted' in value &&
    typeof value.muted === 'boolean'
  )
}

export function createMacDictationPlayback(run: Command = command) {
  return {
    async capabilities(): Promise<DictationPlaybackCapabilities> {
      return { duck: isOutputState(await run(['snapshot'])), pause: false }
    },
    async begin(mode: DictationPlaybackMode): Promise<(() => Promise<void>) | undefined> {
      if (mode !== 'duck') {
        return
      }
      const original = await run(['snapshot'])
      if (!isOutputState(original) || original.muted || original.volume === 0) {
        return
      }
      const target = Math.fround(original.volume * 0.5)
      const result = await run(['duck', JSON.stringify(original), String(target)])
      if (result === null || (result !== undefined && !isVolume(result))) {
        return
      }
      const applied = isVolume(result) ? result : target
      if (applied === original.volume) {
        return
      }
      return async () => {
        await run([
          'restore',
          JSON.stringify({ ...original, volume: applied }),
          String(original.volume)
        ])
      }
    }
  }
}
