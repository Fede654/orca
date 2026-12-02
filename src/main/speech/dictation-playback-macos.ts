import { dirname, join } from 'node:path'
import { runProcess } from '@orca/process-host'

const PLAYERS = ['com.spotify.client', 'com.apple.Music']
const PLAYBACK_TIMEOUT_MS = 4_000

let playbackActive = false

async function runPlaybackHelper(args: string[], timeoutMs = PLAYBACK_TIMEOUT_MS): Promise<string> {
  try {
    const result = await runProcess({
      program: join(dirname(process.execPath), 'orca-dictation-playback'),
      args,
      timeoutMs,
      maxOutputBytes: 8192,
      killOnOutputLimit: true
    })
    if (result.code === 0 && !result.timedOut && !result.outputTruncated) {
      return result.stdout.trim()
    }
  } catch {
    // Builds without the helper leave playback alone.
  }
  return ''
}

export async function beginMacDictationPlayback(
  mode: 'duck' | 'mute' | 'pause'
): Promise<(() => Promise<void>) | undefined> {
  if (process.platform !== 'darwin' || playbackActive) {
    return undefined
  }
  playbackActive = true

  const restoreCommand = mode === 'pause' ? 'resume' : 'restore-output'
  const tokens =
    mode === 'pause'
      ? await Promise.all(PLAYERS.map((player) => runPlaybackHelper(['pause', player])))
      : [await runPlaybackHelper([mode])]
  const changes = tokens.filter(Boolean)
  if (changes.length === 0) {
    playbackActive = false
    return undefined
  }

  let restoration: Promise<void> | undefined
  return () =>
    (restoration ??= Promise.all(
      changes.map((token) => runPlaybackHelper([restoreCommand, token]))
    ).then(() => {
      playbackActive = false
    }))
}

// Call from an explicit settings action. Dictation startup only checks existing grants.
export async function requestMacDictationPlaybackAutomationPermission(): Promise<boolean> {
  if (process.platform !== 'darwin') {
    return false
  }
  let granted = false
  for (const player of PLAYERS) {
    if ((await runPlaybackHelper(['authorize', player], 20_000)) === 'granted') {
      granted = true
    }
  }
  return granted
}
