import {
  LEGACY_REMOTE_SPEECH_MODEL_ID,
  type SpeechModelProvider,
  type SpeechModelState
} from '../../shared/speech/speech-types'
import { hasRemoteSttEndpoint } from './remote-stt-endpoint-store'
import { getCatalogModel, replaceRetiredSpeechModelId } from './model-catalog'
import {
  canReadOpenAiSpeechApiKey,
  hasOpenAiSpeechApiKey,
  readOpenAiSpeechApiKey
} from './openai-api-key-store'
import {
  canReadOpenAiCompatibleSpeechProvider,
  hasOpenAiCompatibleSpeechProvider,
  readEffectiveOpenAiCompatibleSpeechProvider
} from './openai-compatible-speech-provider-store'
import { assertTeamAllowsCloudVoice } from './voice-team-policy'
import { openAiCompatibleTranscriptionUrl } from '../../shared/speech/openai-compatible-endpoint'

export const OPENAI_TRANSCRIPTION_URL = 'https://api.openai.com/v1/audio/transcriptions'

const OPENAI_TRANSCRIPTION_MODEL_BY_ID: Record<string, string> = {
  'openai-gpt-transcribe': 'gpt-transcribe'
}

export type CloudTranscriptionTarget = {
  url: string
  model: string
  /** Empty when the server takes no key. */
  apiKey: string
  /** Names the service in errors. */
  label: string
  /** Only built-in OpenAI gpt-transcribe targets accept `keywords[]`; compatible servers keep their existing form. */
  supportsKeywords?: boolean
  incremental?: boolean
  healthBaseUrl?: string
}

export async function cloudModelState(
  { id, provider }: { id: string; provider: SpeechModelProvider },
  hasCredentials: typeof hasCloudSpeechCredentials
): Promise<SpeechModelState> {
  const ready =
    id === LEGACY_REMOTE_SPEECH_MODEL_ID
      ? await hasRemoteSttEndpoint()
      : await hasCredentials(provider)
  return { id, status: ready ? 'ready' : 'not-downloaded' }
}

export async function hasCloudSpeechCredentials(provider: SpeechModelProvider): Promise<boolean> {
  return provider === 'openai-compatible'
    ? await hasOpenAiCompatibleSpeechProvider()
    : await hasOpenAiSpeechApiKey()
}

/** Headless hosts can't raise keychain prompts, so their readiness verifies decryption. */
export async function canReadCloudSpeechCredentials(
  provider: SpeechModelProvider
): Promise<boolean> {
  return provider === 'openai-compatible'
    ? await canReadOpenAiCompatibleSpeechProvider()
    : await canReadOpenAiSpeechApiKey()
}

/** Resolves the selected service and its bundled credentials. */
export async function resolveCloudTranscriptionTarget(
  modelId: string
): Promise<CloudTranscriptionTarget> {
  // The team can turn cloud voice off mid-recording; nothing uploads after that.
  assertTeamAllowsCloudVoice()
  if (getCatalogModel(modelId)?.provider === 'openai-compatible') {
    const provider = await readEffectiveOpenAiCompatibleSpeechProvider(modelId)
    if (!provider) {
      throw new Error('The OpenAI-compatible speech provider is not set up')
    }
    const url = openAiCompatibleTranscriptionUrl(provider.baseUrl)
    const healthUrl = new URL(url)
    healthUrl.pathname = healthUrl.pathname
      .replace(/\/audio\/transcriptions$/, '')
      .replace(/\/v1$/, '')
    healthUrl.search = ''
    healthUrl.hash = ''
    return {
      url,
      model: provider.model,
      apiKey: provider.apiKey,
      label: new URL(url).host,
      incremental: provider.incremental,
      healthBaseUrl: provider.healthCheck ? healthUrl.toString().replace(/\/$/, '') : undefined
    }
  }
  // Settings load already moves retired ids; this catches a caller still holding one.
  const model = OPENAI_TRANSCRIPTION_MODEL_BY_ID[replaceRetiredSpeechModelId(modelId)]
  if (!model) {
    throw new Error(`Unknown OpenAI transcription model: ${modelId}`)
  }
  return {
    url: OPENAI_TRANSCRIPTION_URL,
    model,
    apiKey: await readOpenAiSpeechApiKey(),
    label: 'OpenAI',
    supportsKeywords: /^gpt-(live-)?transcribe/.test(model)
  }
}
