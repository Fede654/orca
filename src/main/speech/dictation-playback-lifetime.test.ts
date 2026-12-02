import { setImmediate } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import { DictationPlaybackLifetime } from './dictation-playback-lifetime'

describe('DictationPlaybackLifetime', () => {
  it('restores a pending change when capture closes before the backend returns', async () => {
    const began = Promise.withResolvers<void>()
    const acquired = Promise.withResolvers<() => Promise<void>>()
    let volume = 80
    const playback = new DictationPlaybackLifetime(async () => {
      began.resolve()
      return acquired.promise
    })

    playback.begin(1, 'short-capture', 'mute')
    await began.promise
    playback.end(1, 'short-capture')
    volume = 0
    acquired.resolve(async () => {
      volume = 80
    })
    await setImmediate()
    expect(volume).toBe(80)
  })

  it('holds a single playback change across overlapping captures and restores it at quit', async () => {
    const began = Promise.withResolvers<void>()
    const acquired = Promise.withResolvers<() => Promise<void>>()
    const changes: string[] = []
    const playback = new DictationPlaybackLifetime(async (mode) => {
      changes.push(mode)
      began.resolve()
      return acquired.promise
    })

    playback.begin(1, 'first', 'pause')
    await began.promise
    playback.releaseOwner(1)
    playback.begin(2, 'second', 'duck')
    playback.begin(2, 'third', 'duck')
    playback.end(2, 'second')
    acquired.resolve(async () => {
      changes.push('restore')
    })
    await setImmediate()
    expect(changes).toEqual(['pause'])

    await playback.shutdown()
    expect(changes).toEqual(['pause', 'restore'])
  })
})
