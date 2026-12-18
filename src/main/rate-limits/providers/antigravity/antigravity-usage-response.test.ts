import { expect, it } from 'vitest'
import sample from '../../../../../fork/fixtures/antigravity-usage.json'
import {
  parseAntigravityUsageEnvelope,
  parseAntigravityUsageStdout,
  stdoutShowsModelTurn
} from './antigravity-usage-response'

it('reads agy zero-value reset times on unused windows as no reset time', () => {
  const bucket = (id: string, window: string, reset_time: string) => ({
    id,
    name: window === '5h' ? 'Five Hour Limit Remaining' : 'Weekly Limit Remaining',
    window,
    remaining_fraction: 1,
    reset_time
  })
  const reading = parseAntigravityUsageEnvelope({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Claude and GPT models',
            buckets: [
              bucket('3p-weekly', 'weekly', '2026-12-10T12:00:00Z'),
              bucket('3p-5h', '5h', '1970-01-01T00:00:00Z')
            ]
          },
          { name: 'Gemini Models', buckets: [bucket('gemini-5h', '5h', '0001-01-01T00:00:00Z')] }
        ]
      }
    }
  })

  expect(reading?.buckets.map(({ id, resetsAt }) => ({ id, resetsAt }))).toEqual([
    { id: '3p-weekly', resetsAt: Date.UTC(2026, 11, 10, 12) },
    { id: '3p-5h', resetsAt: null },
    { id: 'gemini-5h', resetsAt: null }
  ])
  expect(reading?.session?.resetsAt).toBeNull()
})

it('treats denied_actions envelopes as a billed model turn (#13023)', () => {
  expect(
    stdoutShowsModelTurn(
      'jetski: auto-denied\n{"status":"SUCCESS","response":"","denied_actions":[{"action":"command","display_name":"RunCommand"}]}\n'
    )
  ).toBe(true)
  expect(stdoutShowsModelTurn('{"status":"SUCCESS","denied_actions":[]}\n')).toBe(false)
})

it('preserves four model-window quotas and rejects a later invalid reading', () => {
  const result = parseAntigravityUsageStdout(JSON.stringify(sample))
  expect(
    result?.buckets.map(({ group, windowMinutes, usedPercent }) => [
      group,
      windowMinutes,
      usedPercent
    ])
  ).toEqual([
    ['Gemini models', 300, 11],
    ['Gemini models', 10080, 32],
    ['Claude/GPT models', 300, 53],
    ['Claude/GPT models', 10080, 74]
  ])
  const invalid = structuredClone(sample)
  for (const group of invalid.command.data.groups) {
    for (const bucket of group.buckets) {
      bucket.remaining_fraction = Number.NaN
    }
  }
  expect(parseAntigravityUsageStdout(JSON.stringify(invalid))).toBeNull()
})
