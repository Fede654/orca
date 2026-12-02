import type { BrowserWindow } from 'electron'
import {
  DICTATION_PLAYBACK_ACCESSIBILITY_CHANNEL,
  DICTATION_PLAYBACK_CAPTURE_CHANNEL,
  normalizeDictationPlaybackMode
} from '../../shared/speech/dictation/dictation-playback-mode'
import type { VoiceSettings } from '../../shared/speech/speech-types'
import { DictationPlaybackLifetime } from '../speech/dictation-playback-lifetime'

export const dictationPlaybackSupported =
  process.platform === 'linux' || process.platform === 'darwin'

const playback = new DictationPlaybackLifetime(async (mode) => {
  if (process.platform === 'linux') {
    const { beginLinuxDictationPlayback } = await import('../speech/dictation-playback-linux')
    return beginLinuxDictationPlayback(mode)
  }
  if (process.platform === 'darwin') {
    const { beginMacDictationPlayback } = await import('../speech/dictation-playback-macos')
    return beginMacDictationPlayback(mode)
  }
  return undefined
})

export function attachDictationPlaybackWindow(
  window: BrowserWindow,
  readVoice: () => VoiceSettings | undefined
): void {
  const contents = window.webContents
  const owner = contents.id
  const release = (): void => playback.releaseOwner(owner)
  contents.ipc.handle(
    DICTATION_PLAYBACK_CAPTURE_CHANNEL,
    (event, captureId: unknown, active: unknown): void => {
      if (
        !event.senderFrame ||
        event.senderFrame !== contents.mainFrame ||
        typeof captureId !== 'string' ||
        captureId.length === 0 ||
        captureId.length > 64 ||
        typeof active !== 'boolean'
      ) {
        return
      }
      if (!active) {
        playback.end(owner, captureId)
        return
      }
      const voice = readVoice()
      const mode = normalizeDictationPlaybackMode(voice?.dictationPlaybackMode)
      if (voice?.enabled && mode !== 'off') {
        playback.begin(owner, captureId, mode)
      }
    }
  )
  if (process.platform === 'darwin') {
    contents.ipc.handle(DICTATION_PLAYBACK_ACCESSIBILITY_CHANNEL, async (event) => {
      if (
        !event.senderFrame ||
        event.senderFrame !== contents.mainFrame ||
        normalizeDictationPlaybackMode(readVoice()?.dictationPlaybackMode) !== 'pause'
      ) {
        return false
      }
      const { requestMacDictationPlaybackAccessibility } =
        await import('../speech/dictation-playback-macos')
      return requestMacDictationPlaybackAccessibility()
    })
  }
  contents.on('did-navigate', release)
  contents.on('render-process-gone', release)
  contents.once('destroyed', release)
  window.once('closed', release)
}

export function shutdownDictationPlayback(): Promise<void> {
  return playback.shutdown()
}
