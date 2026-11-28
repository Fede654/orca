import { createMarkdownFenceTracker } from '../../../../../../shared/markdown/markdown-fence-scanner'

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
      sanitized += line.includes('`') ? line.replace(/`+[^`\n]*`+/g, '') : line
    }

    if (index < content.length) {
      sanitized += '\n'
    }
    lineStart = index + 1
  }

  return sanitized
}
