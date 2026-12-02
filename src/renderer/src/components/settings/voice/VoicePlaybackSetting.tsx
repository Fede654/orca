import { useId, useState } from 'react'
import { toast } from 'sonner'
import { getDictationPlaybackBridge } from '@/components/dictation/dictation-playback-bridge'
import { useTranslate } from '@/i18n/use-translate'
import {
  DICTATION_PLAYBACK_MODES,
  normalizeDictationPlaybackMode
} from '../../../../../shared/speech/dictation/dictation-playback-mode'
import type { VoiceSettings } from '../../../../../shared/speech/speech-types'
import { Button } from '../../ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { SettingsRow } from '../form-controls/SettingsFormControls'

export function VoicePlaybackSetting({
  voiceSettings,
  onUpdateVoiceSettings
}: {
  voiceSettings: VoiceSettings
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const labelId = useId()
  const [permissionPending, setPermissionPending] = useState(false)
  if (!getDictationPlaybackBridge()) {
    return null
  }

  const mode = normalizeDictationPlaybackMode(voiceSettings.dictationPlaybackMode)
  const requestAccessibility = window.api.speech.requestDictationPlaybackAccessibility
  const grantPermission = async (): Promise<void> => {
    setPermissionPending(true)
    const granted = await requestAccessibility?.().catch(() => false)
    setPermissionPending(false)
    if (granted) {
      toast.success(
        t('components.settings.voice.playback.authorized', 'Accessibility access is enabled')
      )
    } else {
      toast.error(
        t(
          'components.settings.voice.playback.authorizationUnavailable',
          'Allow Orca under System Settings → Privacy & Security → Accessibility.'
        )
      )
    }
  }

  const labels = {
    off: t('components.settings.voice.playback.off', 'Off'),
    duck: t('components.settings.voice.playback.duck', 'Lower volume'),
    mute: t('components.settings.voice.playback.mute', 'Mute'),
    pause: t('components.settings.voice.playback.pause', 'Pause and resume')
  }

  return (
    <SettingsRow
      label={t('components.settings.voice.playback.label', 'Playback during dictation')}
      labelId={labelId}
      description={
        window.api.platform.get().platform === 'darwin'
          ? t(
              'components.settings.voice.playback.macDescription',
              'Controls playback on this Mac while the mic is recording. To pause, pin Now Playing to the menu bar and grant Accessibility access.'
            )
          : t(
              'components.settings.voice.playback.linuxDescription',
              'Controls playback on this computer while the mic is recording. Pausing requires a supported media player.'
            )
      }
      control={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {mode === 'pause' && requestAccessibility ? (
            <Button
              variant="outline"
              size="sm"
              disabled={permissionPending}
              onClick={() => void grantPermission()}
            >
              {t('components.settings.voice.playback.authorize', 'Request Accessibility access')}
            </Button>
          ) : null}
          <Select
            value={mode}
            onValueChange={(value) =>
              onUpdateVoiceSettings({
                dictationPlaybackMode: normalizeDictationPlaybackMode(value)
              })
            }
          >
            <SelectTrigger size="sm" className="min-w-32" aria-labelledby={labelId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DICTATION_PLAYBACK_MODES.map((option) => (
                <SelectItem key={option} value={option}>
                  {labels[option]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      }
    />
  )
}
