import type { PasteTerminalTextDetail } from '@/constants/terminal'
import type { PaneManager } from '@/lib/pane-manager/pane-manager'
import { isPtyLocked } from '@/lib/pane-manager/mobile-driver-state'
import { isCodexPaneStale } from '../../pty-connection/input/codex-pane-stale'
import { shouldDropQuarantinedTerminalInput } from '../terminal-input-quarantine'
import type { PtyTransport } from '../../pty-transport/pty-transport-types'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { recordTerminalUserInputForLeaf } from '../terminal-input-activity'
import {
  pasteTextIntoTerminalPane,
  canAwaitTerminalPasteAcceptance,
  protectedPanePasteOptions
} from './terminal-pane-paste-dispatch'
import { resolveTerminalPasteRuntime } from './terminal-paste-runtime'
import { isTerminalPanePasteTargetCurrent } from './terminal-paste-target-state'

type HandleTerminalProgrammaticTextPasteArgs = {
  detail: PasteTerminalTextDetail | undefined
  tabId: string
  worktreeId?: string
  getManager: () => PaneManager | null
  getPaneTransports: () => Map<number, PtyTransport>
  focusAfterPaste?: () => boolean
  awaitAcceptance?: boolean
}

export async function handleTerminalProgrammaticTextPaste({
  detail,
  tabId,
  worktreeId,
  getManager,
  getPaneTransports,
  focusAfterPaste = () => true,
  awaitAcceptance = false
}: HandleTerminalProgrammaticTextPasteArgs): Promise<boolean> {
  if (!detail?.tabId || detail.tabId !== tabId || !detail.text) {
    return false
  }
  const manager = getManager()
  if (!manager) {
    return false
  }
  const panes = manager.getPanes()
  const pane =
    typeof detail.paneId === 'number'
      ? (panes.find((candidate) => candidate.id === detail.paneId) ?? null)
      : (manager.getActivePane() ?? panes[0])
  if (!pane) {
    return false
  }
  const paneTransports = getPaneTransports()
  const transport = paneTransports.get(pane.id)
  const ptyId = transport?.getPtyId() ?? null
  const acknowledged =
    awaitAcceptance && ptyId !== null && canAwaitTerminalPasteAcceptance(transport)
  if (acknowledged && shouldDropQuarantinedTerminalInput(tabId, detail.text)) {
    return false
  }
  const isTargetCurrent = (): boolean =>
    (!acknowledged ||
      (!pane.terminal.options.disableStdin &&
        !isPtyLocked(ptyId) &&
        !isCodexPaneStale({ tabId, worktreeId: worktreeId ?? '', panePtyId: ptyId }))) &&
    isTerminalPanePasteTargetCurrent({
      manager: getManager(),
      paneTransports: getPaneTransports(),
      paneId: pane.id,
      leafId: pane.leafId,
      transport,
      ptyId
    })
  const platform = getShortcutPlatform()
  const planOptions =
    worktreeId && /[\r\n]/.test(detail.text)
      ? protectedPanePasteOptions({
          platform,
          isWindowsClient: platform === 'win32',
          worktreeId,
          tabId,
          leafId: pane.leafId,
          transport
        })
      : undefined
  const result = await pasteTextIntoTerminalPane({
    planOptions,
    pane,
    text: detail.text,
    source: 'programmatic',
    ptyId,
    runtime: resolveTerminalPasteRuntime({
      platform,
      ptyId,
      transport
    }),
    transport,
    inputKind: 'driving',
    awaitAcceptance: acknowledged,
    isTargetCurrent,
    canContinue: isTargetCurrent
  })
  if (result.status !== 'pasted') {
    return false
  }
  recordTerminalUserInputForLeaf(tabId, pane.leafId)
  if (focusAfterPaste()) {
    pane.terminal.focus()
  }
  return true
}
