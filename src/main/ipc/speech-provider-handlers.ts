import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import {
  LEGACY_REMOTE_SPEECH_MODEL_ID,
  type OpenAiCompatibleSpeechProvider
} from '../../shared/speech/speech-types'
import {
  clearOpenAiSpeechApiKey,
  getOpenAiSpeechApiKeyProtection,
  hasOpenAiSpeechApiKey
} from '../speech/openai-api-key-store'
import {
  saveVerifiedOpenAiCompatibleSpeechProvider,
  saveVerifiedOpenAiSpeechApiKey
} from '../speech/openai-api-key-verification'
import {
  clearOpenAiCompatibleSpeechProvider,
  summarizeOpenAiCompatibleSpeechProvider
} from '../speech/openai-compatible-speech-provider-store'
import { checkRemoteSttHealth, clearRemoteSttEndpoint } from '../speech/remote-stt-endpoint-store'
import { pinnedSpeechModelId } from '../speech/speech-model-pin'
import { resolveCloudTranscriptionTarget } from '../speech/cloud-transcription-target'

function providerModelId(modelId?: string): string {
  const pin = pinnedSpeechModelId()
  return pin.kind === 'pinned' && pin.id === LEGACY_REMOTE_SPEECH_MODEL_ID
    ? pin.id
    : (modelId ?? 'openai-compatible')
}

function legacyProviderManaged(): boolean {
  const pin = pinnedSpeechModelId()
  return pin.kind === 'pinned' && pin.id === LEGACY_REMOTE_SPEECH_MODEL_ID
}

export function registerSpeechProviderHandlers(ipc: IpcHandleRegistrar): void {
  ipc.handle('speech:getOpenAiApiKeyStatus', async () => {
    return {
      configured: await hasOpenAiSpeechApiKey(),
      protection: await getOpenAiSpeechApiKeyProtection()
    }
  })

  ipc.handle('speech:saveOpenAiApiKey', async (_event, apiKey: string) => {
    await saveVerifiedOpenAiSpeechApiKey(apiKey)
    return { configured: true, protection: await getOpenAiSpeechApiKeyProtection() }
  })

  ipc.handle('speech:clearOpenAiApiKey', async () => {
    await clearOpenAiSpeechApiKey()
    return { configured: false, protection: null }
  })

  ipc.handle('speech:getOpenAiCompatibleProvider', async (_event, modelId?: string) => {
    try {
      const summary = await summarizeOpenAiCompatibleSpeechProvider(providerModelId(modelId))
      return summary && legacyProviderManaged() ? { ...summary, managed: true } : summary
    } catch {
      return null
    }
  })

  ipc.handle(
    'speech:saveOpenAiCompatibleProvider',
    async (_event, input: OpenAiCompatibleSpeechProvider, modelId?: string) => {
      if (legacyProviderManaged()) {
        throw new Error('The remote speech provider is managed by the host')
      }
      await saveVerifiedOpenAiCompatibleSpeechProvider(input, modelId)
    }
  )

  ipc.handle('speech:clearOpenAiCompatibleProvider', async (_event, modelId?: string) => {
    if (legacyProviderManaged()) {
      throw new Error('The remote speech provider is managed by the host')
    }
    await (providerModelId(modelId) === LEGACY_REMOTE_SPEECH_MODEL_ID
      ? clearRemoteSttEndpoint()
      : clearOpenAiCompatibleSpeechProvider())
  })

  ipc.handle('speech:checkOpenAiCompatibleProvider', async (_event, modelId?: string) => {
    try {
      const target = await resolveCloudTranscriptionTarget(providerModelId(modelId))
      return target.healthBaseUrl
        ? await checkRemoteSttHealth(target.healthBaseUrl)
        : { ok: false as const, error: 'health checks disabled' }
    } catch {
      return { ok: false as const, error: 'not configured' }
    }
  })
}
