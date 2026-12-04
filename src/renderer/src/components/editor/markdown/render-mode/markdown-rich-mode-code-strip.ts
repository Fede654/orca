import { createMarkdownFenceTracker } from '../../../../../../shared/markdown/markdown-fence-scanner'
import { replaceInlineCodeSpans } from '../../../../../../shared/markdown/markdown-inline-code-spans'

export function stripMarkdownCode(content: string): string {
  if (!content.includes('`') && !content.includes('~')) {
    return content
  }
  const tracker = createMarkdownFenceTracker()
  let sanitized = ''
  let lineStart = 0

  while (lineStart <= content.length) {
    const newlineIndex = content.indexOf('\n', lineStart)
    const index = newlineIndex === -1 ? content.length : newlineIndex
    const lineEnd = index > lineStart && content.charCodeAt(index - 1) === 13 ? index - 1 : index
    const wasInside = tracker.insideFence
    const isFenceLine = tracker.consumeRange(content, lineStart, lineEnd)
    if (!wasInside && !isFenceLine) {
      const line = content.slice(lineStart, lineEnd)
      // Keep the line's own `\r\n`: the round trip keeps it inside a multi-line comment.
      sanitized += stripInlineCode(line) + content.slice(lineEnd, index + 1)
    } else if (index < content.length) {
      sanitized += '\n'
    }
    lineStart = index + 1
  }

  return sanitized
}

export function stripInlineCodeByLine(text: string): string {
  if (!text.includes('`')) {
    return text
  }
  return text
    .split(/(?<=\n)/)
    .map(stripInlineCode)
    .join('')
}

function stripInlineCode(line: string): string {
  if (!line.includes('`')) {
    return line
  }
  // With only single-backtick runs this regex pairs spans exactly as CommonMark does.
  return line.includes('``')
    ? replaceInlineCodeSpans(line, () => '')
    : line.replace(/`[^`\n]*`/g, '')
}
