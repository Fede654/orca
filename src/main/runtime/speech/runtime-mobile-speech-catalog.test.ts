import { afterEach, describe, expect, it, vi } from 'vitest'
import { SPEECH_MODEL_PIN_ENV } from '../../speech/speech-model-pin'
import { getDefaultVoiceSettings } from '../../../shared/orca-profiles/constants'
import type { SpeechModelState, VoiceSettings } from '../../../shared/speech/speech-types'
import {
  setSpeechServiceFactories,
  type SpeechServiceFactories
} from '../../speech/speech-runtime-service'
import { RuntimeMobileSpeechCatalog } from './runtime-mobile-speech-catalog'
import { partialRuntimeStore } from '../construction/test-context/runtime-store-partial-fixture'
import type { RuntimeStore } from '../construction/runtime-store-contract'

vi.mock('../../speech/stt-worker-paths', () => ({ hasLocalSpeechRecognizer: () => true }))

afterEach(() => {
  setSpeechServiceFactories(null)
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const REMOTE_IDS = ['remote-parakeet-tdt-0.6b-v3']

function host(
  states: SpeechModelState[] = [],
  overrides: Partial<VoiceSettings> = {}
): RuntimeStore {
  const factories = {
    createModelManager: () => ({ getModelStates: async () => states, deleteModel: vi.fn() }),
    createSttService: () => ({ prepareModelForDeletion: vi.fn() })
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these tests call only the members stubbed above.
  setSpeechServiceFactories(factories as unknown as SpeechServiceFactories)
  let voice: VoiceSettings = {
    ...getDefaultVoiceSettings(),
    sttModel: 'whisper-tiny',
    ...overrides
  }
  return partialRuntimeStore({
    getSettings: () => ({ voice }),
    updateSettings: (updates) => {
      voice = updates.voice ?? voice
    }
  })
}

describe('RuntimeMobileSpeechCatalog remote-server models', () => {
  it('does not list a remote-server model while this host has no server URL', async () => {
    expect(REMOTE_IDS.length).toBeGreaterThan(0)
    const store = host(REMOTE_IDS.map((id) => ({ id, status: 'not-downloaded' as const })))
    const setup = await new RuntimeMobileSpeechCatalog(() => store).list()
    const listed = setup.models.map((m) => m.id)
    expect(listed.length).toBeGreaterThan(0)
    expect(listed.filter((id) => REMOTE_IDS.includes(id))).toEqual([])
  })

  it('lists a configured remote-server model as a ready remote row with no size', async () => {
    const store = host(REMOTE_IDS.map((id) => ({ id, status: 'ready' as const })))
    const setup = await new RuntimeMobileSpeechCatalog(() => store).list()
    const remote = setup.models.filter((m) => REMOTE_IDS.includes(m.id))
    expect(remote.map((m) => m.id)).toEqual(REMOTE_IDS)
    for (const model of remote) {
      expect(model).toMatchObject({ provider: 'openai', status: 'ready', sizeBytes: null })
    }
  })

  it('keeps the selected or pinned legacy route when both compatible providers are configured', async () => {
    const states: SpeechModelState[] = [
      { id: REMOTE_IDS[0], status: 'ready' },
      { id: 'openai-compatible', status: 'ready' }
    ]
    const store = host(states, { sttModel: REMOTE_IDS[0] })
    const catalog = new RuntimeMobileSpeechCatalog(() => store)
    const legacy = await catalog.list()
    expect(legacy.selectedModelId).toBe(REMOTE_IDS[0])
    expect(
      legacy.models
        .filter((model) => model.id === REMOTE_IDS[0] || model.id === 'openai-compatible')
        .map((model) => model.id)
    ).toEqual(REMOTE_IDS)
    vi.stubEnv(SPEECH_MODEL_PIN_ENV, REMOTE_IDS[0])
    await expect(catalog.configure({ modelId: 'openai-compatible' })).rejects.toThrow(
      'voice_model_pinned'
    )
  })

  it('refuses to download or delete a remote-server model', async () => {
    const store = host(REMOTE_IDS.map((id) => ({ id, status: 'ready' as const })))
    const catalog = new RuntimeMobileSpeechCatalog(() => store)
    await expect(catalog.download(REMOTE_IDS[0])).rejects.toThrow('voice_model_not_downloadable')
    await expect(catalog.delete(REMOTE_IDS[0])).rejects.toThrow('voice_model_not_deletable')
  })
})

describe('RuntimeMobileSpeechCatalog with a pinned host model', () => {
  const PINNED = 'openai-gpt-transcribe'

  it('reports the pin as the selected model and keeps a configured remote row', async () => {
    vi.stubEnv(SPEECH_MODEL_PIN_ENV, PINNED)
    const store = host(REMOTE_IDS.map((id) => ({ id, status: 'ready' as const })))
    const setup = await new RuntimeMobileSpeechCatalog(() => store).list()
    expect(setup.selectedModelId).toBe(PINNED)
    expect(setup.models.some((m) => REMOTE_IDS.includes(m.id))).toBe(true)
  })

  it('refuses another model, accepts the pin, and still changes enabled and mode', async () => {
    vi.stubEnv(SPEECH_MODEL_PIN_ENV, PINNED)
    const store = host()
    const catalog = new RuntimeMobileSpeechCatalog(() => store)
    await expect(catalog.configure({ modelId: 'whisper-tiny' })).rejects.toThrow(
      'voice_model_pinned'
    )
    const setup = await catalog.configure({ modelId: PINNED, enabled: true, dictationMode: 'hold' })
    expect(setup).toMatchObject({ selectedModelId: PINNED, enabled: true, dictationMode: 'hold' })
    // The pin is never written into settings.
    expect(store.getSettings().voice?.sttModel).toBe('whisper-tiny')
  })

  it('fails closed on an invalid pin and still shows it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.stubEnv(SPEECH_MODEL_PIN_ENV, 'no-such-model')
    const store = host()
    const catalog = new RuntimeMobileSpeechCatalog(() => store)
    await expect(catalog.configure({ enabled: true })).rejects.toThrow('voice_model_pin_invalid')
    expect((await catalog.list()).selectedModelId).toBe('no-such-model')
  })
})

async function recommendedIds(
  voice: Partial<VoiceSettings>,
  locale: string | undefined
): Promise<string[]> {
  const store = host([], { speechGpu: 'off', ...voice })
  const setup = await new RuntimeMobileSpeechCatalog(() => store).list({ locale })
  return setup.models.filter((model) => model.recommended).map((model) => model.id)
}

const hostPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
const hostArch = Object.getOwnPropertyDescriptor(process, 'arch')

describe('RuntimeMobileSpeechCatalog recommended model', () => {
  afterEach(() => {
    Object.defineProperty(process, 'platform', hostPlatform!)
    Object.defineProperty(process, 'arch', hostArch!)
  })

  it('follows the phone language unless the host sets a dictation language', async () => {
    expect(await recommendedIds({}, 'ko-KR')).toEqual(['sense-voice-zh-en-ja-ko-yue'])
    expect(await recommendedIds({ dictationLanguage: 'de' }, 'ko-KR')).toEqual([
      'parakeet-tdt-0.6b-v3-int8'
    ])
  })

  it('keeps the catalog default when it hears the language or the phone sends none', async () => {
    // Apple silicon with the GPU on, where a from-scratch pick would move English off the default.
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    Object.defineProperty(process, 'arch', { value: 'arm64' })
    expect(await recommendedIds({ speechGpu: 'auto' }, 'en-US')).toEqual([
      'parakeet-tdt-0.6b-v3-int8'
    ])
    expect(await recommendedIds({ speechGpu: 'auto' }, undefined)).toEqual([
      'parakeet-tdt-0.6b-v3-int8'
    ])
    expect(await recommendedIds({ speechGpu: 'auto' }, 'ko-KR')).toEqual(['whisper-large-v3-turbo'])
  })
})
