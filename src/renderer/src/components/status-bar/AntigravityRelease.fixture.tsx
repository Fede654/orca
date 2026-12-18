import { defineFixture } from '../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { createEmptyRateLimitState } from '../../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { useAppStore } from '../../store'
import { useStatusBarController } from './composition/use-status-bar-controller'
import { StatusBarUsageArea } from './StatusBarUsageArea'

// Sanitized provider-boundary reading: two model pools, each with 5h and weekly quota.
function reading(refreshed = false): ProviderRateLimits {
  return {
    provider: 'antigravity',
    status: 'ok',
    error: null,
    session: null,
    weekly: null,
    updatedAt: 1_800_000_000_000,
    buckets: [
      ['Gemini models', 300, refreshed ? 21 : 11],
      ['Gemini models', 10080, refreshed ? 42 : 32],
      ['Claude/GPT models', 300, refreshed ? 63 : 53],
      ['Claude/GPT models', 10080, refreshed ? 84 : 74]
    ].map(([group, minutes, percent]) => ({
      name: String(group),
      group: String(group),
      windowMinutes: Number(minutes),
      usedPercent: Number(percent),
      resetsAt: null,
      resetDescription: null
    }))
  }
}

function ReleaseUsage(): React.JSX.Element | null {
  const controller = useStatusBarController(false)
  return controller ? <StatusBarUsageArea controller={controller} /> : null
}

async function until(check: () => boolean, message: string): Promise<void> {
  const deadline = performance.now() + 5000
  while (!check()) {
    if (performance.now() > deadline) {
      throw new Error(message)
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  }
}

export const lifecycle = defineFixture({
  width: 1100,
  store: {
    settings: { ...getDefaultSettings('/fixture'), uiLanguage: 'en' },
    statusBarVisible: true,
    statusBarItems: ['antigravity'],
    statusBarUsageMode: 'verbose',
    usagePercentageDisplay: 'used',
    detectedAgentIds: ['antigravity'],
    rateLimits: createEmptyRateLimitState({ antigravity: reading() })
  },
  setup: () => {
    window.api.preflight.detectAgents = async () => ['antigravity']
    window.api.preflight.refreshAgents = async () => ({
      agents: ['antigravity'],
      addedPathSegments: [],
      shellHydrationOk: true,
      pathSource: 'shell_hydrate',
      pathFailureReason: 'none'
    })
    window.api.rateLimits.refresh = async () =>
      createEmptyRateLimitState({ antigravity: reading(true) })
  },
  render: () => <ReleaseUsage />,
  interact: async (frame) => {
    const row = () => frame.querySelector<HTMLElement>('[data-usage-row]')
    const text = () => row()?.innerText ?? ''
    const hasPercentages = (values: number[]) => values.every((n) => text().includes(`${n}%`))
    await until(() => hasPercentages([11, 32, 53, 74]), 'Initial four quotas were not rendered')
    for (const group of ['Gemini models', 'Claude/GPT models']) {
      if (!row()?.querySelector(`[title="${group}"]`)) {
        throw new Error(`Missing rendered model pool: ${group}`)
      }
    }
    frame.querySelector<HTMLButtonElement>('[data-usage-refresh]')?.click()
    await until(() => hasPercentages([21, 42, 63, 84]), 'Refresh did not replace all four quotas')
    if ([11, 32, 53, 74].some((n) => text().includes(`${n}%`))) {
      throw new Error('Refresh retained old quotas')
    }
    useAppStore.setState({ statusBarItems: [] })
    await until(
      () => !frame.querySelector('[data-usage-trigger]'),
      'Disabled toggle kept usage visible'
    )
    useAppStore.setState({ statusBarItems: ['antigravity'] })
    await until(() => hasPercentages([21, 42, 63, 84]), 'Enabled toggle did not restore usage')
    // WSL can report a valid reading even when host PATH detection misses agy.
    useAppStore.setState({
      detectedAgentIds: [],
      rateLimits: createEmptyRateLimitState({ antigravity: reading() })
    })
    await until(() => hasPercentages([11, 32, 53, 74]), 'Host detection hid a valid reading')
    useAppStore.setState({
      rateLimits: createEmptyRateLimitState({
        antigravity: {
          provider: 'antigravity',
          session: null,
          weekly: null,
          updatedAt: 1_800_000_001_000,
          status: 'unavailable',
          error: 'The Antigravity CLI (agy) was not found on this machine.',
          usageMetadata: {
            source: 'cli',
            attemptedSources: ['cli'],
            failureKind: 'cli-unavailable'
          }
        }
      })
    })
    await until(
      () => !frame.querySelector('[data-usage-trigger]'),
      'Missing agy with unavailable usage kept the indicator visible'
    )
    for (const failure of ['unavailable', 'signed-out', 'invalid-payload'] as const) {
      useAppStore.setState({
        detectedAgentIds: ['antigravity'],
        rateLimits: createEmptyRateLimitState({ antigravity: reading(true) })
      })
      await until(() => hasPercentages([21, 42, 63, 84]), 'Missing reading before failure')
      useAppStore.setState({
        detectedAgentIds: ['antigravity'],
        rateLimits: createEmptyRateLimitState({
          antigravity: {
            provider: 'antigravity',
            session: null,
            weekly: null,
            updatedAt: 1_800_000_001_000,
            status: failure === 'invalid-payload' ? 'error' : 'unavailable',
            error: failure
          }
        })
      })
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      if (failure === 'invalid-payload') {
        await until(
          () => Boolean(frame.querySelector('[data-usage-trigger]')),
          'Parse failure lost its error indicator'
        )
      }
      await until(() => !/\d+%/.test(text()), `${failure} displayed stale or invented percentages`)
    }
    useAppStore.setState({ rateLimits: createEmptyRateLimitState({ antigravity: reading(true) }) })
    await until(() => hasPercentages([21, 42, 63, 84]), 'Recovery did not render current quotas')
  }
})
