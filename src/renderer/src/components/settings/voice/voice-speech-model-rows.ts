import {
  LEGACY_REMOTE_SPEECH_MODEL_ID as legacyId,
  type SpeechModelManifest,
  type SpeechModelState
} from '../../../../../shared/speech/speech-types'
import { isOfferedSpeechModel } from '../../../../../shared/speech/models/speech-model-retirement'
import {
  speechModelQuality,
  type SpeechModelQuality
} from '../../../../../shared/speech/models/speech-model-quality'

export const compatibleId = 'openai-compatible'

export async function loadCompatibleProvider(legacySelected: boolean) {
  const [canonical, legacy] = await Promise.all([
    window.api.speech.getOpenAiCompatibleProvider(compatibleId),
    window.api.speech.getOpenAiCompatibleProvider(legacyId)
  ])
  const source = legacySelected || legacy?.managed ? legacyId : compatibleId
  return { source, summary: source === legacyId ? legacy : canonical }
}

export function visibleSpeechModelStates(
  states: SpeechModelState[],
  legacySelected: boolean
): SpeechModelState[] {
  if (!legacySelected) {
    return states
  }
  return states
    .filter((state) => state.id !== compatibleId)
    .map((state) => (state.id === legacyId ? { ...state, id: compatibleId } : state))
}

export type VoiceSpeechModelTab = 'local' | 'cloud'

export type VoiceSpeechModelRowData = {
  manifest: SpeechModelManifest
  state: SpeechModelState | undefined
  /** null for a retired model, which is only listed so its files can be deleted. */
  quality: SpeechModelQuality | null
}

/** True while a model's files are being fetched or unpacked. */
export function isSpeechModelDownloading(state: SpeechModelState | undefined): boolean {
  return state?.status === 'downloading' || state?.status === 'extracting'
}

export function speechModelTab(manifest: SpeechModelManifest): VoiceSpeechModelTab {
  return manifest.provider === 'local' ? 'local' : 'cloud'
}

/** A tab's rows: models for the language first, then ones that can't handle it, then retired downloads. */
export function voiceSpeechModelRows(
  catalog: readonly SpeechModelManifest[],
  modelStates: readonly SpeechModelState[],
  tab: VoiceSpeechModelTab,
  language: string
): VoiceSpeechModelRowData[] {
  const supported: VoiceSpeechModelRowData[] = []
  const unsupported: VoiceSpeechModelRowData[] = []
  const retired: VoiceSpeechModelRowData[] = []
  for (const manifest of catalog) {
    if (speechModelTab(manifest) !== tab) {
      continue
    }
    const state = modelStates.find((s) => s.id === manifest.id)
    if (!isOfferedSpeechModel(manifest)) {
      // Retired models stay listed only while their files are on disk.
      if (manifest.provider === 'local' && (state?.status === 'ready' || state?.needsUpdate)) {
        retired.push({ manifest, state, quality: null })
      }
      continue
    }
    const quality = speechModelQuality(manifest, language)
    ;(quality.kind === 'unsupported' ? unsupported : supported).push({ manifest, state, quality })
  }
  return [...supported, ...unsupported, ...retired]
}
