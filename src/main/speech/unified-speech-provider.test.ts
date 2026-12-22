import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type * as Os from 'node:os'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import {
  readEffectiveOpenAiCompatibleSpeechProvider,
  resolveOpenAiCompatibleSpeechProviderInput,
  saveOpenAiCompatibleSpeechProvider
} from './openai-compatible-speech-provider-store'
import { resolveCloudTranscriptionTarget } from './cloud-transcription-target'
import { getRemoteSttEndpointPath } from './remote-stt-endpoint-store'
import { SPEECH_MODEL_CATALOG } from './model-catalog'
import { LEGACY_REMOTE_SPEECH_MODEL_ID } from '../../shared/speech/speech-types'
import { resolveDictationModelId } from './speech-model-pin'
import { getSupportedSpeechModelSelection } from './speech-platform-support'

const home = vi.hoisted(() => ({ dir: '' }))
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof Os>()),
  homedir: () => home.dir
}))

beforeEach(() => {
  home.dir = mkdtempSync(join(tmpdir(), 'orca-speech-provider-'))
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(value),
    decryptString: (value) => value.toString(),
    describeProtectionGap: () => null
  })
})

afterEach(() => {
  _resetSecretStoreForTests()
  vi.unstubAllEnvs()
  rmSync(home.dir, { recursive: true, force: true })
})

it('preserves the legacy endpoint and old pin independently of a saved compatible provider', async () => {
  mkdirSync(join(home.dir, '.orca'))
  writeFileSync(
    getRemoteSttEndpointPath(),
    JSON.stringify({ url: 'https://legacy.example/speech/v1' })
  )
  await saveOpenAiCompatibleSpeechProvider({
    baseUrl: 'https://other.example/v1',
    model: 'other-model',
    apiKey: 'generic-secret'
  })
  expect(
    SPEECH_MODEL_CATALOG.filter((m) => m.provider === 'openai-compatible').map((m) => m.id)
  ).toEqual(['openai-compatible'])
  expect(
    getSupportedSpeechModelSelection(LEGACY_REMOTE_SPEECH_MODEL_ID, SPEECH_MODEL_CATALOG)
  ).toBe(LEGACY_REMOTE_SPEECH_MODEL_ID)
  vi.stubEnv('ORCA_SPEECH_MODEL', LEGACY_REMOTE_SPEECH_MODEL_ID)
  const pinned = resolveDictationModelId(undefined)
  expect(pinned).toBe(LEGACY_REMOTE_SPEECH_MODEL_ID)
  await expect(resolveCloudTranscriptionTarget(pinned!)).resolves.toMatchObject({
    url: 'https://legacy.example/speech/v1/audio/transcriptions',
    model: 'parakeet-tdt-0.6b-v3',
    apiKey: '',
    incremental: true,
    healthBaseUrl: 'https://legacy.example/speech'
  })
  await expect(resolveCloudTranscriptionTarget('openai-compatible')).resolves.toMatchObject({
    url: 'https://other.example/v1/audio/transcriptions',
    model: 'other-model',
    apiKey: 'generic-secret',
    incremental: undefined,
    healthBaseUrl: undefined
  })

  // Even if the prior generic key was saved for the legacy URL, adopting the keyless legacy
  // settings must not send that key to the server.
  const legacy = (await readEffectiveOpenAiCompatibleSpeechProvider(LEGACY_REMOTE_SPEECH_MODEL_ID))!
  await saveOpenAiCompatibleSpeechProvider({ ...legacy, apiKey: 'generic-secret' })
  const adopted = await resolveOpenAiCompatibleSpeechProviderInput(
    legacy,
    LEGACY_REMOTE_SPEECH_MODEL_ID
  )
  expect(adopted.apiKey).toBe('')
  await saveOpenAiCompatibleSpeechProvider(adopted)
  await expect(resolveCloudTranscriptionTarget('openai-compatible')).resolves.toMatchObject({
    url: 'https://legacy.example/speech/v1/audio/transcriptions',
    model: 'parakeet-tdt-0.6b-v3',
    apiKey: '',
    incremental: true,
    healthBaseUrl: 'https://legacy.example/speech'
  })
  await expect(
    readEffectiveOpenAiCompatibleSpeechProvider(LEGACY_REMOTE_SPEECH_MODEL_ID)
  ).resolves.toEqual(legacy)
})
