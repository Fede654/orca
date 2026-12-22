import { useSubmitAttempt, useFieldError } from '@/components/ui/field-error'
import { useEffect, useState } from 'react'
import { Loader2, Lock } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../ui/dialog'
import { Input } from '../../ui/input'
import { Label } from '../../ui/label'
import { Switch } from '../../ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { LEGACY_REMOTE_SPEECH_MODEL_ID } from '../../../../../shared/speech/speech-types'
import type { OpenAiCompatibleSpeechProviderSummary } from '../../../../../shared/speech/speech-types'
import { isSameOpenAiCompatibleEndpoint } from '../../../../../shared/speech/openai-compatible-endpoint'

const PRESET_BASE_URL = 'http://10.10.9.1:8091/v1'
const PRESET_MODEL = 'parakeet-tdt-0.6b-v3'

type OpenAiCompatibleProviderDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: (summary: OpenAiCompatibleSpeechProviderSummary, sourceModelId: string) => void
  preferLegacy: boolean
}

async function loadSavedProvider(): Promise<OpenAiCompatibleSpeechProviderSummary> {
  const summary = await window.api.speech.getOpenAiCompatibleProvider('openai-compatible')
  if (!summary) {
    throw new Error('Could not load saved provider')
  }
  return summary
}

export function OpenAiCompatibleProviderDialog({
  open,
  onOpenChange,
  onSaved,
  preferLegacy
}: OpenAiCompatibleProviderDialogProps): React.JSX.Element {
  const t = useTranslate()
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [saved, setSaved] = useState<OpenAiCompatibleSpeechProviderSummary | null>(null)
  const [pending, setPending] = useState(false)
  const [loading, setLoading] = useState(true)
  const [incrementalOverride, setIncremental] = useState<boolean | undefined>()
  const [healthOverride, setHealthCheck] = useState<boolean | undefined>()
  const [confirmReplace, setConfirmReplace] = useState(false)
  const [sourceModelId, setSourceModelId] = useState('openai-compatible')
  const [replacesExisting, setReplacesExisting] = useState(false)

  useEffect(() => {
    if (!open) {
      return
    }
    let cancelled = false
    setApiKey('')
    setLoading(true)
    setConfirmReplace(false)
    void Promise.all([
      window.api.speech.getOpenAiCompatibleProvider('openai-compatible'),
      window.api.speech.getOpenAiCompatibleProvider(LEGACY_REMOTE_SPEECH_MODEL_ID)
    ])
      .then(([canonical, legacy]) => {
        if (cancelled) {
          return
        }
        const useLegacy =
          preferLegacy || (!canonical && legacy !== null) || legacy?.managed === true
        const summary = useLegacy ? legacy : canonical
        setSourceModelId(useLegacy ? LEGACY_REMOTE_SPEECH_MODEL_ID : 'openai-compatible')
        setReplacesExisting(useLegacy && canonical !== null)
        setBaseUrl(summary?.baseUrl ?? PRESET_BASE_URL)
        setModel(summary?.model ?? PRESET_MODEL)
        setIncremental(summary ? summary.incremental === true : undefined)
        setHealthCheck(summary ? summary.healthCheck === true : undefined)
        setSaved(summary)
        setLoading(false)
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            readIpcErrorMessage(err) ??
              t(
                'components.settings.voice.openAiCompatible.updateFailed',
                'Could not update the provider'
              )
          )
          onOpenChange(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, preferLegacy, onOpenChange, t])

  const usesPreset =
    isSameOpenAiCompatibleEndpoint(PRESET_BASE_URL, baseUrl) && model.trim() === PRESET_MODEL
  const incremental = incrementalOverride ?? usesPreset
  const healthCheck = healthOverride ?? usesPreset
  const [attempted, setAttempted] = useSubmitAttempt(open)
  const urlError = useFieldError(attempted && !baseUrl.trim())
  const modelError = useFieldError(attempted && !model.trim())
  const disabled = pending || loading || saved?.managed === true
  const canSave =
    !disabled &&
    baseUrl.trim() !== '' &&
    model.trim() !== '' &&
    (!replacesExisting || confirmReplace)
  const keepsSavedKey =
    saved?.hasApiKey === true && isSameOpenAiCompatibleEndpoint(saved.baseUrl, baseUrl)

  const save = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    setAttempted(true)
    if (!canSave) {
      return
    }
    setPending(true)
    try {
      await window.api.speech.saveOpenAiCompatibleProvider(
        { baseUrl, model, apiKey, incremental, healthCheck },
        sourceModelId
      )
      const summary = await loadSavedProvider()
      if (healthCheck) {
        const health = await window.api.speech
          .checkOpenAiCompatibleProvider('openai-compatible')
          .catch((err) => ({ ok: false as const, error: readIpcErrorMessage(err) ?? '' }))
        if (!health.ok) {
          toast.warning(
            t(
              'components.settings.voice.openAiCompatible.savedUnreachable',
              'Saved, but the server did not answer /health'
            ),
            { description: health.error }
          )
        } else {
          toast.success(
            t(
              'components.settings.voice.openAiCompatible.saved',
              'OpenAI-compatible provider saved'
            )
          )
        }
      }
      onSaved(summary, sourceModelId)
      onOpenChange(false)
    } catch (err) {
      toast.error(
        readIpcErrorMessage(err) ??
          t(
            'components.settings.voice.openAiCompatible.updateFailed',
            'Could not update the provider'
          )
      )
    }
    setPending(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent scrollable>
        <DialogHeader>
          <DialogTitle>
            {t('components.settings.voice.openAiCompatible.title', 'OpenAI-compatible provider')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'components.settings.voice.openAiCompatible.description',
              'Audio goes here only when you select the OpenAI-compatible model. Supports Groq, Mistral, OpenAI and local servers.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(event) => void save(event)}>
          <div className="space-y-2">
            <Label htmlFor="openai-compatible-base-url">
              {t('components.settings.voice.openAiCompatible.baseUrl', 'Base URL')}
            </Label>
            <Input
              id="openai-compatible-base-url"
              {...urlError.props}
              value={baseUrl}
              placeholder={t(
                'components.settings.voice.openAiCompatible.baseUrlPlaceholder',
                'https://api.groq.com/openai/v1'
              )}
              spellCheck={false}
              disabled={disabled}
              onChange={(event) => setBaseUrl(event.target.value)}
            />
            {urlError.hint}
          </div>
          <div className="space-y-2">
            <Label htmlFor="openai-compatible-model">
              {t('components.settings.voice.openAiCompatible.model', 'Model')}
            </Label>
            <Input
              id="openai-compatible-model"
              {...modelError.props}
              value={model}
              placeholder={t(
                'components.settings.voice.openAiCompatible.modelPlaceholder',
                'whisper-large-v3-turbo'
              )}
              spellCheck={false}
              disabled={disabled}
              onChange={(event) => setModel(event.target.value)}
            />
            {modelError.hint}
          </div>
          <div className="space-y-2">
            <Label htmlFor="openai-compatible-api-key">
              {t('components.settings.voice.openAiCompatible.apiKey', 'API Key')}
            </Label>
            <Input
              id="openai-compatible-api-key"
              type="password"
              value={apiKey}
              placeholder={
                keepsSavedKey
                  ? t('components.settings.voice.openAiCompatible.keySaved', 'Saved key kept')
                  : t(
                      'components.settings.voice.openAiCompatible.keyOptional',
                      'Optional for local servers'
                    )
              }
              disabled={disabled}
              onChange={(event) => setApiKey(event.target.value)}
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-1">
              <Label htmlFor="openai-compatible-incremental">
                {t(
                  'components.settings.voice.openAiCompatible.incremental',
                  'Incremental transcription'
                )}
              </Label>
              <p className="text-xs text-muted-foreground">
                {t(
                  'components.settings.voice.openAiCompatible.incrementalDescription',
                  'Send Opus audio segments during dictation. The server must accept Ogg Opus audio.'
                )}
              </p>
            </div>
            <Switch
              id="openai-compatible-incremental"
              checked={incremental}
              onCheckedChange={setIncremental}
              disabled={disabled}
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-1">
              <Label htmlFor="openai-compatible-health">
                {t('components.settings.voice.openAiCompatible.healthCheck', 'Check server health')}
              </Label>
              <p className="text-xs text-muted-foreground">
                {t(
                  'components.settings.voice.openAiCompatible.healthDescription',
                  'Test the server using its /health endpoint.'
                )}
              </p>
            </div>
            <Switch
              id="openai-compatible-health"
              checked={healthCheck}
              onCheckedChange={setHealthCheck}
              disabled={disabled}
            />
          </div>
          {replacesExisting ? (
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="openai-compatible-replace">
                {t(
                  'components.settings.voice.openAiCompatible.replaceExisting',
                  'Replace the other saved OpenAI-compatible provider and its API key.'
                )}
              </Label>
              <Switch
                id="openai-compatible-replace"
                checked={confirmReplace}
                onCheckedChange={setConfirmReplace}
                disabled={disabled}
              />
            </div>
          ) : null}
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground/70">
            <Lock className="size-3 shrink-0 text-muted-foreground opacity-70 forced-colors:opacity-100" />
            {t(
              'auto.components.settings.OpenAiTranscriptionKeyDialog.d246b2bdb3',
              'Local runtime keys are stored in ~/.orca using Electron encrypted storage when available.'
            )}
          </p>
          <DialogFooter>
            <Button type="submit" disabled={disabled || (replacesExisting && !confirmReplace)}>
              {pending ? <Loader2 className="size-4 animate-spin" /> : null}
              {healthCheck
                ? t('components.settings.voice.openAiCompatible.saveAndTest', 'Save and test')
                : t('components.settings.voice.openAiCompatible.save', 'Save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
