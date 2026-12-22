import { useEffect, useId, useState } from 'react'
import type {
  DictationPlaybackCapabilities,
  DictationPlaybackMode,
  VoiceSettings
} from '../../../../../shared/speech/speech-types'
import { useTranslate } from '@/i18n/use-translate'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { VOICE_SETTING_ANCHORS } from './voice-pane-search'

type VoiceDictationPlaybackSettingProps = {
  voiceSettings: VoiceSettings
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
}

export function VoiceDictationPlaybackSetting({
  voiceSettings,
  onUpdateVoiceSettings
}: VoiceDictationPlaybackSettingProps): React.JSX.Element {
  const t = useTranslate()
  const labelId = useId()
  const [capabilities, setCapabilities] = useState<DictationPlaybackCapabilities | null>(null)
  useEffect(() => {
    let cancelled = false
    const request = window.api.speech.getDictationPlaybackCapabilities?.()
    void (request ?? Promise.resolve({ duck: false, pause: false }))
      .catch(() => ({ duck: false, pause: false }))
      .then((result) => {
        if (!cancelled) {
          setCapabilities(result)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const configured = voiceSettings.dictationPlaybackMode
  const mode = configured === 'duck' || configured === 'pause' ? configured : 'none'
  const available = capabilities?.duck || capabilities?.pause
  const currentUnavailable = mode !== 'none' && capabilities !== null && !capabilities[mode]
  const options: { value: DictationPlaybackMode; label: string }[] = [
    { value: 'none', label: t('components.settings.voice.playback.none', 'Leave playing') },
    { value: 'duck', label: t('components.settings.voice.playback.duck', 'Reduce to 50%') },
    { value: 'pause', label: t('components.settings.voice.playback.pause', 'Pause media') }
  ]

  return (
    <SettingsRow
      id={VOICE_SETTING_ANCHORS.playback}
      label={t('components.settings.voice.playback.label', 'Playback during dictation')}
      description={
        currentUnavailable
          ? t(
              'components.settings.voice.playback.modeUnavailable',
              'The selected playback mode is unavailable on this device.'
            )
          : capabilities && !available
            ? t(
                'components.settings.voice.playback.unavailable',
                'Playback control is unavailable on this device.'
              )
            : t(
                'components.settings.voice.playback.description',
                'Reduce playback to half its previous volume or pause supported media while the microphone is recording.'
              )
      }
      labelId={labelId}
      control={
        <Select
          value={mode}
          disabled={!capabilities || (!available && mode === 'none')}
          onValueChange={(value) => {
            if (value === 'none' || value === 'duck' || value === 'pause') {
              onUpdateVoiceSettings({ dictationPlaybackMode: value })
            }
          }}
        >
          <SelectTrigger size="sm" className="min-w-32" aria-labelledby={labelId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map(({ value, label }) => (
              <SelectItem
                key={value}
                value={value}
                disabled={value !== 'none' && !capabilities?.[value]}
              >
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    />
  )
}
