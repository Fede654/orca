// @vitest-environment happy-dom

import { Activity, useSyncExternalStore, type RefObject } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { registerDictationTerminalTarget } from './dictation-insertion-target'
import { registerDictationComposerTarget } from './dictation-composer-registry'
import type { DictationSession } from './dictation-session-machine'
import {
  createDictationKeptRecording,
  type DictationKeptRecording
} from './dictation-kept-recording'
import { createDictationTranscriptDelivery } from './dictation-transcript-delivery'
import { useDictationQueuedSend, useSendAfterDictation } from './use-dictation-queued-send'

afterEach(cleanup)

it('sends once the words land even when the chat was hidden after Send', async () => {
  let draft = ''
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  const sent = vi.fn<(text: string) => void>()
  const root = { current: document.createElement('div') }
  const sessionRef: RefObject<DictationSession> = {
    current: { phase: 'listening', run: 1, sessionId: 'session', heardFinalText: false }
  }
  const keptRef: RefObject<DictationKeptRecording | null> = { current: null }
  let release = async (_run: number, _confirmed: boolean): Promise<void> => {}
  let send = (): void => {}

  function Controller(): null {
    release = useDictationQueuedSend(sessionRef, keptRef).release
    return null
  }
  function Composer(): null {
    const text = useSyncExternalStore(subscribe, () => draft)
    send = useSendAfterDictation(root, () => sent(text))
    return null
  }
  const app = (visible: boolean): React.JSX.Element => (
    <>
      <Controller />
      <Activity mode={visible ? 'visible' : 'hidden'}>
        <Composer />
      </Activity>
    </>
  )

  const { rerender } = render(app(true))
  const target = {
    kind: 'composer' as const,
    root: root.current,
    insert: (text: string) => {
      draft = text
      listeners.forEach((listener) => listener())
      return true
    }
  }
  const deliver = createDictationTranscriptDelivery()
  keptRef.current = createDictationKeptRecording(target, deliver, {})
  act(() => send())
  expect(sent).not.toHaveBeenCalled()

  rerender(app(false))
  deliver('Reply only with the word mango.', target)
  await act(() => release(1, true))
  expect(sent.mock.calls).toEqual([['Reply only with the word mango.']])

  rerender(app(true))
  await act(async () => {})
  expect(sent).toHaveBeenCalledTimes(1)
})

it.each([
  { confirmed: true, expected: ['Please review this'] },
  { confirmed: false, expected: [] }
])(
  'lands the whole late-claimed draft and gates sending on confirmation ($confirmed)',
  async ({ confirmed, expected }) => {
    const root = { current: document.createElement('div') }
    const sessionRef: RefObject<DictationSession> = {
      current: { phase: 'listening', run: 1, sessionId: 'session', heardFinalText: true }
    }
    const deliver = createDictationTranscriptDelivery()
    const kept = createDictationKeptRecording(null, deliver, {})
    let draft = 'Please'
    const sent: string[] = []
    const unregister = registerDictationComposerTarget(
      root.current,
      (text) => {
        draft += ` ${text}`
        return true
      },
      'chat'
    )
    let release = async (_run: number, _confirmed: boolean): Promise<void> => {}
    let send = (): void => {}
    function Controller(): null {
      release = useDictationQueuedSend(sessionRef, { current: kept }).release
      send = useSendAfterDictation(root, () => sent.push(draft), 'chat')
      return null
    }
    try {
      render(<Controller />)
      deliver('review', null)
      act(() => send())
      expect(sent).toEqual([])
      deliver('this', kept.target)
      deliver.releaseHeld(undefined, kept.target)
      await act(() => release(1, confirmed))
      expect(draft).toBe('Please review this')
      await act(() => release(1, true))
      expect(sent).toEqual(expected)
    } finally {
      unregister()
    }
  }
)

it.each([true, false])(
  'dispatches a landed terminal Enter at most once (clear while pending: %s)',
  async (cancel) => {
    const pane = document.createElement('div')
    pane.className = 'pane'
    pane.dataset.paneId = '1'
    const textarea = document.createElement('textarea')
    textarea.className = 'xterm-helper-textarea'
    pane.append(textarea)
    const sessionRef: RefObject<DictationSession> = {
      current: { phase: 'listening', run: 1, sessionId: 'session', heardFinalText: true }
    }
    const target = { kind: 'terminal' as const, pane, tabId: 'terminal', paneId: 1 }
    const deliver = createDictationTranscriptDelivery()
    const keptRef = { current: createDictationKeptRecording(target, deliver, {}) }
    const sent: string[] = []
    const ingest = Promise.withResolvers<void>()
    const entering = Promise.withResolvers<void>()
    const unregister = registerDictationTerminalTarget('terminal', {
      insert: async (text) => {
        sent.push(text)
        return true
      },
      pressEnter: async (_, stillQueued) => {
        entering.resolve()
        await ingest.promise
        if (stillQueued()) {
          sent.push('Enter')
        }
      }
    })
    let queue!: ReturnType<typeof useDictationQueuedSend>
    function Controller(): null {
      queue = useDictationQueuedSend(sessionRef, keptRef)
      return null
    }
    try {
      render(<Controller />)
      const pressEnter = (): boolean => {
        let handled = false
        textarea.addEventListener(
          'keydown',
          (event) => {
            handled = queue.handleEnter(event)
          },
          { once: true }
        )
        textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
        return handled
      }
      const beforeStop = new KeyboardEvent('keydown', { key: 'Enter' })
      expect(queue.handleEnter(beforeStop)).toBe(false)
      act(() => {
        expect(pressEnter()).toBe(true)
      })
      deliver('complete prompt', target)
      await act(async () => {
        const firstRelease = queue.release(1, true)
        await entering.promise
        expect(pressEnter()).toBe(true)
        await queue.release(1, true)
        if (cancel) {
          queue.clear()
        }
        ingest.resolve()
        await firstRelease
      })
      expect(sent).toEqual(cancel ? ['complete prompt'] : ['complete prompt', 'Enter'])
    } finally {
      ingest.resolve()
      unregister()
    }
  }
)
