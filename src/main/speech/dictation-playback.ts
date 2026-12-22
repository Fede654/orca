import type { DictationPlaybackMode } from '../../shared/speech/speech-types'
import { createLinuxDictationPlayback } from './dictation-playback-linux'
import { createMacDictationPlayback } from './dictation-playback-macos'

type PlaybackControl = ReturnType<typeof createLinuxDictationPlayback>

export class DictationPlayback {
  private sessions = new Set<string>()
  private pending = Promise.resolve()
  private restore: (() => Promise<void>) | undefined
  private shuttingDown = false

  constructor(private control?: PlaybackControl) {}

  capabilities() {
    return this.control?.capabilities() ?? Promise.resolve({ duck: false, pause: false })
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    this.pending = this.pending.then(operation).catch(() => {})
    return this.pending
  }

  begin(key: string, mode: DictationPlaybackMode): Promise<void> {
    return this.enqueue(async () => {
      if (this.shuttingDown || (mode !== 'duck' && mode !== 'pause') || this.sessions.has(key)) {
        return
      }
      this.sessions.add(key)
      if (this.sessions.size === 1) {
        this.restore = await this.control?.begin(mode)
      }
    })
  }

  end(key: string): Promise<void> {
    return this.enqueue(async () => {
      if (this.sessions.delete(key) && this.sessions.size === 0) {
        await this.restorePlayback()
      }
    })
  }

  shutdown(): Promise<void> {
    this.shuttingDown = true
    return this.enqueue(async () => {
      this.sessions.clear()
      await this.restorePlayback()
    })
  }

  private async restorePlayback() {
    const restore = this.restore
    this.restore = undefined
    await restore?.()
  }
}

export const dictationPlayback = new DictationPlayback(
  process.platform === 'linux'
    ? createLinuxDictationPlayback()
    : process.platform === 'darwin'
      ? createMacDictationPlayback()
      : undefined
)
