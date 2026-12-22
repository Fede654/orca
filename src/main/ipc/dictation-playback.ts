import { ipcMain } from 'electron'
import type { Store } from '../persistence/loading-store/store'
import { dictationPlayback } from '../speech/dictation-playback'
import { abortWhenRendererGone } from './renderer-requests/renderer-lifetime-abort'

export function registerDictationPlaybackHandlers(store: Store): void {
  const leases = new Map<string, () => void>()

  ipcMain.handle('speech:getDictationPlaybackCapabilities', () => dictationPlayback.capabilities())

  ipcMain.handle('speech:beginDictationPlayback', (event, sessionId: unknown) => {
    if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 128) {
      return
    }
    if (event.sender.isDestroyed()) {
      return
    }
    const key = `${event.sender.id}:${sessionId}`
    if (leases.has(key)) {
      return
    }
    const lifetime = abortWhenRendererGone(event.sender)
    const release = () => {
      leases.delete(key)
      lifetime.dispose()
      return dictationPlayback.end(key)
    }
    lifetime.signal.addEventListener('abort', release, { once: true })
    leases.set(key, release)
    return dictationPlayback.begin(key, store.getSettings().voice?.dictationPlaybackMode ?? 'none')
  })

  ipcMain.handle('speech:endDictationPlayback', (event, sessionId: unknown) => {
    if (typeof sessionId === 'string') {
      return leases.get(`${event.sender.id}:${sessionId}`)?.()
    }
  })
}
