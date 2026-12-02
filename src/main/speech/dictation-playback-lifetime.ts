import type { DictationPlaybackMode } from '../../shared/speech/dictation/dictation-playback-mode'

type ActivePlaybackMode = Exclude<DictationPlaybackMode, 'off'>
type RestorePlayback = () => Promise<void>
type BeginPlayback = (mode: ActivePlaybackMode) => Promise<RestorePlayback | undefined>

export class DictationPlaybackLifetime {
  private readonly captures = new Map<number, { id: string; mode: ActivePlaybackMode }>()
  private pending = Promise.resolve()
  private shutdownRequested = false
  private began = false
  private restore: RestorePlayback | undefined

  constructor(private readonly beginPlayback: BeginPlayback) {}

  begin(owner: number, id: string, mode: ActivePlaybackMode): void {
    if (this.shutdownRequested) {
      return
    }
    const wasIdle = this.captures.size === 0
    this.captures.set(owner, { id, mode })
    if (wasIdle) {
      this.reconcile()
    }
  }

  end(owner: number, id: string): void {
    if (this.captures.get(owner)?.id === id) {
      this.releaseOwner(owner)
    }
  }

  releaseOwner(owner: number): void {
    if (this.captures.delete(owner) && this.captures.size === 0) {
      this.reconcile()
    }
  }

  shutdown(): Promise<void> {
    this.shutdownRequested = true
    this.captures.clear()
    this.reconcile()
    return this.pending
  }

  private reconcile(): void {
    // Recheck ownership after every platform operation before changing playback again.
    this.pending = this.pending
      .then(async () => {
        const capture = this.captures.values().next().value
        if (capture) {
          if (!this.began) {
            this.began = true
            this.restore = await this.beginPlayback(capture.mode)
          }
          return
        }
        this.began = false
        const restore = this.restore
        this.restore = undefined
        await restore?.()
      })
      .catch((error: unknown) => {
        console.warn('[speech] Could not manage dictation playback:', error)
      })
  }
}
