import { runProcess } from '@orca/process-host'
import { describe, expect, it, vi } from 'vitest'
import { beginLinuxDictationPlayback } from './dictation-playback-linux'

vi.mock('@orca/process-host', () => ({ runProcess: vi.fn() }))

function reply(stdout: string, code = 0): Awaited<ReturnType<typeof runProcess>> {
  return { code, stdout, signal: null, stderr: '', timedOut: false }
}

describe.skipIf(process.platform !== 'linux')('Linux dictation playback restoration', () => {
  it('restores precise gain on the original sink and preserves manual gain and identity changes', async () => {
    const sink = { id: '42', serial: '101', gain: 0.387597 }
    let defaultId = sink.id
    vi.mocked(runProcess).mockImplementation(async ({ program, args = [] }) => {
      const [action, id, value] = args
      switch (`${program} ${action}`) {
        case 'pw-cli info':
          return reply('cookie: 123')
        case 'pw-cli enum-params':
          return reply(
            `Prop: key Spa:Pod:Object:Param:Props:channelVolumes (65544), flags 00000000
      Array: child.size 4, child.type Spa:Float
        Float ${sink.gain.toFixed(6)}
        Float ${sink.gain.toFixed(6)}`
          )
        case 'wpctl inspect':
          return reply(`id ${id === '@DEFAULT_AUDIO_SINK@' ? defaultId : id}, type PipeWire:Interface:Node
  * media.class = "Audio/Sink"
  * object.serial = "${sink.serial}"`)
        case 'wpctl get-volume':
          return reply(`Volume: ${Math.cbrt(sink.gain).toFixed(2)}`)
        case 'wpctl set-volume':
          if (id === sink.id) {
            sink.gain = Number(value) ** 3
            return reply('')
          }
      }
      return reply('', 1)
    })

    const restore = await beginLinuxDictationPlayback('duck')
    expect(sink.gain).toBeCloseTo(0.006056, 6)
    defaultId = '57'
    await restore?.()
    expect(sink.gain).toBeCloseTo(0.387597, 6)

    defaultId = sink.id
    const restoreAfterChange = await beginLinuxDictationPlayback('duck')
    sink.gain = 0.0061
    await restoreAfterChange?.()
    expect(sink.gain).toBe(0.0061)

    sink.gain = 0.387597
    const restoreAfterReplacement = await beginLinuxDictationPlayback('duck')
    sink.serial = '102'
    await restoreAfterReplacement?.()
    expect(sink.gain).toBeCloseTo(0.006056, 6)
  })

  it('resumes only the same paused player and track after partial pause failures', async () => {
    const players = [
      { name: 'good', owner: ':1.10', status: 'Playing', track: '/original' },
      { name: 'paused', owner: ':1.20', status: 'Paused', track: '/original' },
      { name: 'failed', owner: ':1.30', status: 'Playing', track: '/original' },
      { name: 'restarted', owner: ':1.40', status: 'Playing', track: '/original' },
      { name: 'changed', owner: ':1.50', status: 'Playing', track: '/original' }
    ]
    let goodPausePending = false
    let goodPauseReads = 0
    vi.mocked(runProcess).mockImplementation(async ({ args = [] }) => {
      const method = args.at(-1)
      const owner = args.at(-4)
      if (method === 'GetId') {
        return reply('s "0123456789abcdef0123456789abcdef"')
      }
      if (method === 'list') {
        return reply(
          JSON.stringify(
            players.map((player) => ({
              name: `org.mpris.MediaPlayer2.${player.name}`,
              connection: player.owner
            }))
          )
        )
      }
      if (args.includes('GetNameOwner')) {
        const player = players.find(({ name }) => method === `org.mpris.MediaPlayer2.${name}`)
        return player ? reply(`s "${player.owner}"`) : reply('', 1)
      }
      const player = players.find((candidate) => candidate.owner === owner)
      if (player) {
        switch (method) {
          case 'CanPause':
            return reply('b true')
          case 'Metadata':
            return reply(JSON.stringify({ data: { 'mpris:trackid': { data: player.track } } }))
          case 'PlaybackStatus':
            if (player.name === 'good' && goodPausePending && ++goodPauseReads === 3) {
              player.status = 'Paused'
              goodPausePending = false
            }
            return reply(`s "${player.status}"`)
          case 'Pause':
            if (player.name === 'good') {
              goodPausePending = true
              return reply('')
            }
            if (player.name !== 'failed') {
              player.status = 'Paused'
              return reply('')
            }
            break
          case 'Play':
            player.status = 'Playing'
            return reply('')
        }
      }
      return reply('', 1)
    })

    const restore = await beginLinuxDictationPlayback('pause')
    expect(players.map(({ status }) => status)).toEqual([
      'Playing',
      'Paused',
      'Playing',
      'Paused',
      'Paused'
    ])
    players[3].owner = ':1.41'
    players[4].track = '/changed'
    await restore?.()
    expect(players.map(({ status }) => status)).toEqual([
      'Playing',
      'Paused',
      'Playing',
      'Paused',
      'Paused'
    ])
    expect(goodPausePending).toBe(false)
  })
})
