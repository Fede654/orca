import type { MutableRefObject } from 'react'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'

type PlaybackLease = (() => void) | null

export function beginPlaybackLease(): PlaybackLease {
  const speech = window.api.speech
  if (!speech.beginDictationPlayback || !speech.endDictationPlayback) {
    return null
  }
  const leaseId = createNonSecureContextUuid()
  void speech.beginDictationPlayback(leaseId).catch(() => undefined)
  return () => {
    void speech.endDictationPlayback?.(leaseId).catch(() => undefined)
  }
}

export function endPlaybackLease(ref: MutableRefObject<PlaybackLease>): void {
  const release = ref.current
  ref.current = null
  release?.()
}
