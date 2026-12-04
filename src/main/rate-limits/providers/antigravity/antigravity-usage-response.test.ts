import { expect, it } from 'vitest'
import sample from '../../../../../fork/fixtures/antigravity-usage.json'
import { parseAntigravityUsageStdout } from './antigravity-usage-response'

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
