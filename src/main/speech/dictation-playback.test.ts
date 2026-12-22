import { describe, expect, it } from 'vitest'
import { DictationPlayback } from './dictation-playback'
import { createLinuxDictationPlayback } from './dictation-playback-linux'

function fixture() {
  const sink = { serial: '7', volume: 0.8, muted: false }
  const player = { owner: ':1.7', status: 'Playing', track: '/track/1' }
  const changes: string[] = []
  const failures = { volumeReadback: false, volumeTimeout: false, pauseTimeout: false }
  const control = createLinuxDictationPlayback(async (program, args) => {
    if (program === 'wpctl') {
      switch (args[0]) {
        case 'inspect':
          return `id 19, type PipeWire:Interface:Node\n  * object.serial = "${sink.serial}"`
        case 'get-volume':
          if (failures.volumeReadback && changes.length === 1) {
            failures.volumeReadback = false
            return null
          }
          return `Volume: ${sink.volume.toFixed(2)}${sink.muted ? ' [MUTED]' : ''}`
        case 'set-volume':
          const limit = args[3] === '--limit' ? Number(args[4]) : 1
          sink.volume = Math.min(Number(args[2]), limit)
          changes.push(`volume:${sink.volume}`)
          if (failures.volumeTimeout) {
            failures.volumeTimeout = false
            return undefined
          }
          return ''
      }
    }
    switch (args[7]) {
      case 'org.freedesktop.DBus.ListNames':
        return "(['org.mpris.MediaPlayer2.example'],)"
      case 'org.freedesktop.DBus.GetNameOwner':
        return `('${player.owner}',)`
    }
    if (args[3] !== player.owner) {
      return null
    }
    switch (args[7]) {
      case 'org.freedesktop.DBus.Properties.GetAll':
        return `({'PlaybackStatus': <'${player.status}'>, 'Metadata': <{'mpris:trackid': <objectpath '${player.track}'>}>, 'CanPause': <true>},)`
      case 'org.mpris.MediaPlayer2.Player.Pause':
        player.status = 'Paused'
        changes.push('Pause')
        return failures.pauseTimeout ? undefined : '()'
      case 'org.mpris.MediaPlayer2.Player.Play':
        player.status = 'Playing'
        changes.push('Play')
        return '()'
    }
    return null
  })
  return { sink, player, changes, failures, playback: new DictationPlayback(control) }
}

describe('dictation playback leases', () => {
  it('restores the original volume once the final capture stops, including duplicate and queued releases', async () => {
    const { changes, playback } = fixture()
    await Promise.all([
      playback.begin('a', 'duck'),
      playback.begin('b', 'duck'),
      playback.end('a'),
      playback.end('a')
    ])
    expect(changes).toEqual(['volume:0.4'])
    await playback.end('b')
    expect(changes).toEqual(['volume:0.4', 'volume:0.8'])
    await Promise.all([playback.begin('c', 'duck'), playback.end('c')])
    expect(changes).toEqual(['volume:0.4', 'volume:0.8', 'volume:0.4', 'volume:0.8'])
  })

  it('restores a duck after an ambiguous command result and missing readback, preserving a new mute', async () => {
    const { playback, sink, changes, failures } = fixture()
    sink.volume = 1.4
    failures.volumeReadback = true
    failures.volumeTimeout = true
    await playback.begin('a', 'none')
    await playback.begin('b', 'duck')
    expect(changes).toEqual(['volume:0.7'])
    sink.muted = true
    await playback.end('b')
    expect(changes).toEqual(['volume:0.7', 'volume:1.4'])
    expect(sink.muted).toBe(true)
    await playback.end('a')
  })

  it('recovers a timed out Pause that actually took effect', async () => {
    const { playback, changes, failures } = fixture()
    failures.pauseTimeout = true
    await playback.begin('a', 'pause')
    await playback.end('a')
    expect(changes).toEqual(['Pause', 'Play'])
  })

  it('does not overwrite manual volume changes or a replacement sink', async () => {
    const { changes, playback, sink } = fixture()
    await playback.begin('a', 'duck')
    sink.volume = 0.3
    await playback.end('a')
    expect(changes).toEqual(['volume:0.4'])
    await playback.begin('b', 'duck')
    sink.serial = '8'
    await playback.shutdown()
    expect(changes).toEqual(['volume:0.4', 'volume:0.15'])
  })

  it('resumes only the paused track on its original bus owner', async () => {
    const { changes, playback, player } = fixture()
    await playback.begin('a', 'pause')
    await playback.end('a')
    expect(changes).toEqual(['Pause', 'Play'])
    await playback.begin('b', 'pause')
    player.track = '/track/2'
    await playback.end('b')
    player.status = 'Playing'
    await playback.begin('c', 'pause')
    player.owner = ':1.8'
    await playback.shutdown()
    expect(changes).toEqual(['Pause', 'Play', 'Pause', 'Pause'])
  })
})
