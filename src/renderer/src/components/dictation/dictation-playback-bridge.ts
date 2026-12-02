import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'

export function getDictationPlaybackBridge() {
  return window.opener || isWebClientLocation()
    ? undefined
    : window.api.speech?.setDictationPlaybackCapture
}

export function beginCapturePlaybackControl(): (() => void) | undefined {
  const setPlaybackCapture = getDictationPlaybackBridge()
  if (!setPlaybackCapture) {
    return
  }
  const captureId = createNonSecureContextUuid()
  const setActive = async (active: boolean): Promise<void> => {
    await setPlaybackCapture(captureId, active)
  }
  void setActive(true).catch(() => undefined)
  return () => void setActive(false).catch(() => undefined)
}
