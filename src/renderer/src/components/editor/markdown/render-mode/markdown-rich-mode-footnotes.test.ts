import { afterEach, describe, expect, it, vi } from 'vitest'
import * as roundTrip from './markdown-round-trip'
import {
  getMarkdownRichModeEligibilityDecision,
  getMarkdownRichModeUnsupportedReason
} from './markdown-rich-mode'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('rich Markdown footnote eligibility', () => {
  it('keeps footnotes protected if serialization loses a definition or reference', () => {
    vi.spyOn(roundTrip, 'getRichMarkdownRoundTripOutput').mockReturnValue('Text.')
    expect(getMarkdownRichModeUnsupportedReason('Text[^lost].\n\n[^lost]: Keep this note.')).toBe(
      'footnotes'
    )
  })

  it.each(['\n', '\r\n'])('allows supported footnotes with %j endings', (newline) => {
    const content = [
      'Price in USD.[^fx-1]',
      '',
      '[^fx-1]: Original amount and exchange rate.'
    ].join(newline)

    expect(
      getMarkdownRichModeEligibilityDecision({ content, sizeOverridden: false }).unsupportedReason
    ).toBeNull()
    expect(getMarkdownRichModeUnsupportedReason(content)).toBeNull()
  })

  it.each([
    '\ufeff[^id]: note\n\nUses [^id].',
    '> [^id]: note\n\nUses [^id].',
    '- [^id]: note\n\nUses [^id].',
    '> 1. > [^id]: note\n\nUses [^id].',
    '[^direct]: Safe.\n\n> [^nested]: Keep.\n\nUses [^direct] and [^nested].'
  ])('keeps footnote definitions outside the rich parser in Source mode: %j', (content) => {
    expect(getMarkdownRichModeUnsupportedReason(content)).toBe(
      'footnotes'
    )
  })

  it.each(['[^id with spaces]: /x', '[^]: /x'])(
    'keeps caret reference definitions in Source mode: %j',
    (content) => {
      expect(getMarkdownRichModeUnsupportedReason(content)).toBe(
        'reference-links'
      )
    }
  )

  it.each(['    [^id]: note', '> ```md\n> [^id]: note\n> ```'])(
    'keeps code examples eligible: %j',
    (content) => {
      expect(getMarkdownRichModeUnsupportedReason(content)).toBeNull()
    }
  )

  it('keeps a nested definition protected above the parser size bound', () => {
    const content = `[^direct]: Safe.\n\n> [^nested]: Keep.\n\n${'x'.repeat(50_001)}`
    expect(getMarkdownRichModeUnsupportedReason(content)).toBe(
      'footnotes'
    )
  })

  it.each([
    '[source]: https://example.com\n\n[^fx-1]: Exchange rate.',
    '[^fx-1]: Exchange rate.\n\n[source]: https://example.com',
    '[exchange^rate]: https://example.com'
  ])('still identifies reference links in %j', (content) => {
    expect(
      getMarkdownRichModeEligibilityDecision({ content, sizeOverridden: false }).unsupportedReason
    ).toBe('reference-links')
  })

  it.each(['`[^fx-1]: Example note.`', '```md\n[^fx-1]: Example note.\n```'])(
    'ignores footnote examples inside code in %j',
    (content) => {
      expect(getMarkdownRichModeUnsupportedReason(content)).toBeNull()
    }
  )
})
