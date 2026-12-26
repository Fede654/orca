import { readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { getMainHttpClient } from '../network/http-client'
import { assertTeamAllowsCloudVoice } from './voice-team-policy'

const REMOTE_STT_ENDPOINT_FILE = 'remote-stt-endpoint.json'
const REMOTE_STT_URL_MAX_LENGTH = 2048
const REMOTE_STT_HEALTH_TIMEOUT_MS = 3000

function getOrcaDir(): string {
  return join(homedir(), '.orca')
}

export function getRemoteSttEndpointPath(): string {
  return join(getOrcaDir(), REMOTE_STT_ENDPOINT_FILE)
}

/** Accepts `host:port`, `http://host:port` or `http://host:port/v1`; returns the server root. */
export function normalizeRemoteSttBaseUrl(input: string): string {
  const trimmed = input.trim()
  if (!trimmed || trimmed.length > REMOTE_STT_URL_MAX_LENGTH) {
    throw new Error('Remote speech server URL is required')
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
  let parsed: URL
  try {
    parsed = new URL(withScheme)
  } catch {
    throw new Error('Remote speech server URL is not valid')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Remote speech server URL must use http or https')
  }
  if (parsed.username || parsed.password) {
    throw new Error('Remote speech server URL must not embed credentials')
  }
  const path = parsed.pathname.replace(/\/+$/, '').replace(/\/v1$/, '')
  return `${parsed.origin}${path}`
}

let endpointOperations: Promise<void> = Promise.resolve()

function queueEndpointOperation<T>(perform: () => Promise<T>): Promise<T> {
  const result = endpointOperations.then(perform)
  endpointOperations = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

export function readRemoteSttBaseUrl(): Promise<string | null> {
  return queueEndpointOperation(async () => {
    try {
      const parsed: unknown = JSON.parse(await readFile(getRemoteSttEndpointPath(), 'utf8'))
      const url = parsed && typeof parsed === 'object' && 'url' in parsed ? parsed.url : null
      return typeof url === 'string' ? normalizeRemoteSttBaseUrl(url) : null
    } catch {
      return null
    }
  })
}

export async function hasRemoteSttEndpoint(): Promise<boolean> {
  return (await readRemoteSttBaseUrl()) !== null
}

export function clearRemoteSttEndpoint(): Promise<void> {
  return queueEndpointOperation(() => rm(getRemoteSttEndpointPath(), { force: true }))
}

export async function checkRemoteSttHealth(
  baseUrl: string,
  signal?: AbortSignal
): Promise<{ ok: true } | { ok: false; error: string }> {
  const timeout = AbortSignal.timeout(REMOTE_STT_HEALTH_TIMEOUT_MS)
  try {
    const response = await getMainHttpClient().fetch(`${baseUrl}/health`, {
      credentials: 'omit',
      beforeSend: assertTeamAllowsCloudVoice,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    await response.body?.cancel()
    return response.ok ? { ok: true } : { ok: false, error: `HTTP ${response.status}` }
  } catch (error) {
    return {
      ok: false,
      error: timeout.aborted
        ? 'timed out'
        : error instanceof Error
          ? error.message
          : 'request failed'
    }
  }
}
