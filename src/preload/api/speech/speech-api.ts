import type { SecretAtRestProtection } from '../../../shared/secure-storage/secret-at-rest-protection'
import type { DictationCleanupResult } from '../../../shared/speech/dictation/dictation-cleanup'
import type {
  DictationContext,
  DictationPlaybackCapabilities,
  OpenAiCompatibleSpeechProvider,
  OpenAiCompatibleSpeechProviderSummary,
  SpeechErrorEvent,
  SpeechLifecycleEvent,
  SpeechModelManifest,
  SpeechModelState,
  SpeechPendingEvent,
  SpeechSegmentProgressEvent,
  SpeechTranscriptEvent
} from '../../../shared/speech/speech-types'

export type SpeechApi = {
  getCatalog: () => Promise<SpeechModelManifest[]>
  getModelStates: (waitForModel?: string) => Promise<SpeechModelState[]>
  getOpenAiApiKeyStatus: () => Promise<{
    configured: boolean
    protection: SecretAtRestProtection | null
  }>
  saveOpenAiApiKey: (apiKey: string) => Promise<{ configured: boolean }>
  clearOpenAiApiKey: () => Promise<{ configured: boolean }>
  /** Never returns the saved key. */
  getOpenAiCompatibleProvider: (
    modelId?: string
  ) => Promise<OpenAiCompatibleSpeechProviderSummary | null>
  /** A blank key keeps the saved one while the same provider reaches the same endpoint. */
  saveOpenAiCompatibleProvider: (
    provider: OpenAiCompatibleSpeechProvider,
    modelId?: string
  ) => Promise<void>
  clearOpenAiCompatibleProvider: (modelId?: string) => Promise<void>
  checkOpenAiCompatibleProvider: (
    modelId?: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>
  downloadModel: (modelId: string) => Promise<void>
  cancelDownload: (modelId: string) => Promise<void>
  deleteModel: (modelId: string) => Promise<void>
  getDictationPlaybackCapabilities?: () => Promise<DictationPlaybackCapabilities>
  beginDictationPlayback?: (sessionId: string) => Promise<void>
  endDictationPlayback?: (sessionId: string) => Promise<void>
  startDictation: (
    modelId: string,
    context: DictationContext | undefined,
    sessionId: string
  ) => Promise<void>
  /** Resolves true when this chunk filled a cloud session's upload cap. */
  feedAudio: (samples: Float32Array, sampleRate: number, sessionId?: string) => Promise<boolean>
  stopDictation: (sessionId?: string) => Promise<void>
  /** Drops the session's audio and any text it hasn't returned yet, without transcribing the rest. */
  cancelDictation: (sessionId: string) => Promise<void>
  /** Absent in the paired web client: its host cleans up inside `speech.dictation.finish`. */
  cleanUpDictation?: (
    text: string,
    context: DictationContext | undefined,
    requestId: string
  ) => Promise<DictationCleanupResult>
  cancelDictationCleanup?: (requestId: string) => Promise<void>
  onPartialTranscript: (callback: (data: SpeechTranscriptEvent) => void) => () => void
  onFinalTranscript: (callback: (data: SpeechTranscriptEvent) => void) => () => void
  onSpeechPending: (callback: (data: SpeechPendingEvent) => void) => () => void
  onSegmentProgress: (callback: (data: SpeechSegmentProgressEvent) => void) => () => void
  onDownloadProgress: (
    callback: (data: { modelId: string; progress: number }) => void
  ) => () => void
  onReady: (callback: (data: SpeechLifecycleEvent) => void) => () => void
  onStopped: (callback: (data: SpeechLifecycleEvent) => void) => () => void
  onError: (callback: (data: SpeechErrorEvent) => void) => () => void
}
