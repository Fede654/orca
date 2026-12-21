import { expect, it } from 'vitest'
import { createPtyInputWriteQueue } from '../../pty-transport/input/pty-input-write-queue'
import { pasteTextIntoTerminalPane } from './terminal-pane-paste-dispatch'
import { markTerminalBracketedPasteInterrupted } from './terminal-bracketed-paste'

const start = '\x1b[200~'
const end = '\x1b[201~'

it.each([true, false])(
  'waits for host acceptance of a short dictation paste (accepted: %s)',
  async (accepted) => {
    const closeStarted = Promise.withResolvers<void>()
    const closeAccepted = Promise.withResolvers<boolean>()
    const writes: string[] = []
    const queue = createPtyInputWriteQueue({
      isWritable: () => true,
      write: (_id, data) => writes.push(data),
      writeAccepted: async (_id, data) => {
        writes.push(data)
        if (data === end) {
          closeStarted.resolve()
          return closeAccepted.promise
        }
        return true
      }
    })
    const sendInput = (data: string) => queue.enqueue('pty', data, 'driving')
    const transport = {
      sendInput,
      sendInputAccepted: (data: string) => queue.enqueueAccepted('pty', data, 'driving')
    }
    const terminal = {
      modes: { bracketedPasteMode: true },
      options: {},
      input: sendInput,
      paste: (text: string) => sendInput(start + text + end)
    }
    const result = pasteTextIntoTerminalPane({
      pane: { id: 1, leafId: 'leaf', terminal },
      text: 'spoken prompt',
      source: 'programmatic',
      ptyId: 'pty',
      runtime: { platform: 'linux', runtimeKey: 'local', kind: 'local' },
      transport,
      inputKind: 'driving',
      isTargetCurrent: () => true,
      canContinue: () => true,
      awaitAcceptance: true
    }).then((paste) => {
      if (paste.status === 'pasted') {
        sendInput('\r')
      }
      return paste
    })

    try {
      const first = await Promise.race([
        closeStarted.promise.then(() => 'awaiting paste acknowledgement'),
        result.then(() => 'paste finished')
      ])
      expect(first).toBe('awaiting paste acknowledgement')
      expect(writes).toEqual([start, 'spoken prompt', end])
    } finally {
      closeAccepted.resolve(accepted)
      await result
      await queue.waitForDrain()
    }
    expect(writes).toEqual(
      accepted ? [start, 'spoken prompt', end, '\r'] : [start, 'spoken prompt', end]
    )
  }
)

it('retains a held dictation paste as one entry until the terminal reconnects', async () => {
  const held: string[] = []
  const sendInput = (data: string) => {
    held.push(data)
    return true
  }
  const transport = {
    sendInput,
    sendInputAccepted: async (data: string) => sendInput(data),
    isHoldingInput: () => true
  }
  const terminal = {
    modes: { bracketedPasteMode: true },
    options: {},
    input: sendInput,
    paste: (text: string) => sendInput(start + text + end)
  }
  const result = await pasteTextIntoTerminalPane({
    pane: { id: 1, leafId: 'leaf', terminal },
    text: 'held spoken prompt',
    source: 'programmatic',
    ptyId: 'pty',
    runtime: { platform: 'linux', runtimeKey: 'local', kind: 'local' },
    transport,
    inputKind: 'driving',
    isTargetCurrent: () => true,
    canContinue: () => true,
    awaitAcceptance: true
  })

  expect(result.status).toBe('pasted')
  expect(held).toEqual([`${start}held spoken prompt${end}`])
})

it.each([
  { text: 'spoken\x1b[201~prompt', expected: ['spoken␛[201~prompt'] },
  { text: 'spoken\r\nprompt\nnext\x1b[201~', expected: [start, 'spoken\rprompt\rnext␛[201~', end] }
])('preserves interrupted bracketed-paste encoding ($text)', async ({ text, expected }) => {
  const writes: string[] = []
  const sendInput = (data: string) => {
    writes.push(data)
    return true
  }
  const terminal = {
    modes: { bracketedPasteMode: true },
    options: {},
    input: sendInput,
    paste: sendInput
  }
  markTerminalBracketedPasteInterrupted(terminal)
  const result = await pasteTextIntoTerminalPane({
    pane: { id: 1, leafId: 'leaf', terminal },
    text,
    source: 'programmatic',
    ptyId: 'pty',
    runtime: { platform: 'linux', runtimeKey: 'local', kind: 'local' },
    transport: { sendInput, sendInputAccepted: async (data) => sendInput(data) },
    inputKind: 'driving',
    isTargetCurrent: () => true,
    canContinue: () => true,
    awaitAcceptance: true
  })
  expect(result.status).toBe('pasted')
  expect(writes).toEqual(expected)
})
