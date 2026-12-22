import { describe, expect, it } from 'vitest'
import { DictationPlayback } from './dictation-playback'
import { createMacDictationPlayback, type MacOutputState } from './dictation-playback-macos'

function fixture() {
  const state = { id: 1, uid: 'speaker', selector: 2, volume: 0.75, muted: false }
  let supported = true
  let ambiguous = false
  const control = createMacDictationPlayback(async (args) => {
    if (!supported) {
      return null
    }
    if (args[0] === 'snapshot') {
      return { ...state }
    }
    const expected = JSON.parse(args[1]) as MacOutputState
    if (
      expected.id !== state.id ||
      expected.uid !== state.uid ||
      expected.selector !== state.selector ||
      expected.volume !== state.volume
    ) {
      return null
    }
    state.volume = Number(args[2])
    return ambiguous ? undefined : state.volume
  })
  return {
    state,
    playback: new DictationPlayback(control),
    unsupported: () => (supported = false),
    ambiguous: () => (ambiguous = true)
  }
}

describe('macOS dictation playback', () => {
  it('restores only after the last overlapping capture ends, even after an ambiguous duck', async () => {
    const { state, playback, ambiguous } = fixture()
    ambiguous()
    await Promise.all([playback.begin('a', 'duck'), playback.begin('b', 'duck')])
    expect(state.volume).toBe(0.375)
    await playback.end('a')
    expect(state.volume).toBe(0.375)
    state.muted = true
    await playback.end('b')
    expect(state.volume).toBe(0.75)
    expect(state.muted).toBe(true)
  })

  it('preserves manually changed volume and a replacement device on release', async () => {
    const { state, playback } = fixture()
    await playback.begin('a', 'duck')
    state.volume = 0.5
    await playback.end('a')
    expect(state.volume).toBe(0.5)
    await playback.begin('b', 'duck')
    state.uid = 'replacement'
    await playback.shutdown()
    expect(state.volume).toBe(0.25)
  })

  it('does not change muted or unsupported output devices and never offers global pause', async () => {
    const { state, playback, unsupported } = fixture()
    expect(await playback.capabilities()).toEqual({ duck: true, pause: false })
    await playback.begin('a', 'pause')
    await playback.end('a')
    expect(state.volume).toBe(0.75)
    state.muted = true
    await playback.begin('b', 'duck')
    await playback.end('b')
    expect(state.volume).toBe(0.75)
    unsupported()
    expect(await playback.capabilities()).toEqual({ duck: false, pause: false })
  })
})
