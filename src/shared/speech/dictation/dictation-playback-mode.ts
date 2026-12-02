import type { VoiceSettings } from '../speech-types'

export const DICTATION_PLAYBACK_MODES = ['off', 'duck', 'mute', 'pause'] as const
export type DictationPlaybackMode = (typeof DICTATION_PLAYBACK_MODES)[number]

export const DICTATION_PLAYBACK_CAPTURE_CHANNEL = 'speech:setDictationPlaybackCapture'
export const DICTATION_PLAYBACK_ACCESSIBILITY_CHANNEL =
  'speech:requestDictationPlaybackAccessibility'
export const DICTATION_PLAYBACK_WINDOW_ARGUMENT = '--orca-dictation-playback'

export function normalizeDictationPlaybackMode(value: unknown): DictationPlaybackMode {
  return value === 'duck' || value === 'mute' || value === 'pause' ? value : 'off'
}

export function normalizeVoiceDictationPlayback(voice: VoiceSettings): VoiceSettings {
  return {
    ...voice,
    dictationPlaybackMode: normalizeDictationPlaybackMode(voice.dictationPlaybackMode)
  }
}
