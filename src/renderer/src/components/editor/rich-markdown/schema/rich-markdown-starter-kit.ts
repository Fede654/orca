import { Node } from '@tiptap/core'
import { starterKitWithEmphasisShortcuts } from './rich-markdown-emphasis-shortcuts'

const RichMarkdownDocument = Node.create({
  name: 'doc',
  topNode: true,
  content: 'block+',
  renderMarkdown(node, helpers) {
    const markdown = helpers.renderChildren(node.content ?? [], '\n\n')
    // Preserve the upstream margins for a standalone table without inserting phantom paragraphs between blocks.
    return markdown && node.content?.length === 1 && node.content[0].type === 'table'
      ? `\n${markdown}\n`
      : markdown
  }
})

export function createRichMarkdownStarterKit() {
  return [
    ...starterKitWithEmphasisShortcuts({
      link: false,
      code: false,
      document: false,
      codeBlock: false,
      orderedList: false,
      listItem: false,
      listKeymap: false,
      heading: false,
      paragraph: false,
      trailingNode: false
    }),
    RichMarkdownDocument
  ]
}
