import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import './i18n'

const imageIdleMinuteOptions = ['1', '3', '5', '10', '30']
const imageSizeOptions = ['512x512', '512x768', '768x512', '768x768', '768x1024', '1024x768', '1024x1024']
// An empty value means the engine's own default, which is what Pinger sends when the preference is unset.
const imageStepOptions = ['', '4', '8', '12', '20', '30', '40']
const imageGuidanceOptions = ['', '1', '3', '5', '7', '9']
const imageSamplerOptions = ['', 'euler', 'euler_a', 'heun', 'dpm2', 'dpm++2m', 'lcm']

export function ImageGenerationSettings({ binaryPath, modelPath, idleMinutes, size, steps, guidanceScale, sampler, negativePrompt, onSave }: {
  binaryPath: string
  modelPath: string
  idleMinutes: string
  size: string
  steps: string
  guidanceScale: string
  sampler: string
  negativePrompt: string
  onSave: (key: string, value: string) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [binaryDraft, setBinaryDraft] = useState(binaryPath)
  const [modelDraft, setModelDraft] = useState(modelPath)
  const [idleDraft, setIdleDraft] = useState(idleMinutes || '3')
  const [sizeDraft, setSizeDraft] = useState(size || '512x512')
  const [stepsDraft, setStepsDraft] = useState(steps)
  const [guidanceDraft, setGuidanceDraft] = useState(guidanceScale)
  const [samplerDraft, setSamplerDraft] = useState(sampler)
  const [negativeDraft, setNegativeDraft] = useState(negativePrompt)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setStatus('')
    let saved = await onSave('ai.image.binary_path', binaryDraft.trim())
    if (saved) saved = await onSave('ai.image.model_path', modelDraft.trim())
    if (saved) saved = await onSave('ai.image.idle_minutes', idleDraft)
    if (saved) saved = await onSave('ai.image.size', sizeDraft)
    if (saved) saved = await onSave('ai.image.steps', stepsDraft)
    if (saved) saved = await onSave('ai.image.cfg_scale', guidanceDraft)
    if (saved) saved = await onSave('ai.image.sampler', samplerDraft)
    if (saved) saved = await onSave('ai.image.negative_prompt', negativeDraft.trim())
    setStatus(t(saved ? 'settingsAI.image.saved' : 'settingsAI.image.invalid'))
    setBusy(false)
  }

  return (
    <form className="ai-settings-form" aria-label={t('settingsAI.image.formLabel')} onSubmit={(event) => void saveSettings(event)}>
      <h4>{t('settingsAI.image.title')}</h4>
      <p className="settings-note">{t('settingsAI.image.note')}</p>
      <label><span>{t('settingsAI.image.binary')}</span><input type="text" value={binaryDraft} placeholder="/path/to/sd-server" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setBinaryDraft(event.target.value)} /></label>
      <label><span>{t('settingsAI.image.model')}</span><input type="text" value={modelDraft} placeholder="/path/to/model.safetensors" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setModelDraft(event.target.value)} /></label>
      <label><span>{t('settingsAI.image.idle')}</span><select aria-label={t('settingsAI.image.idleAria')} value={idleDraft} onChange={(event) => setIdleDraft(event.target.value)}>
        {imageIdleMinuteOptions.map((minutes) => <option key={minutes} value={minutes}>{t('settingsAI.image.minute', { count: Number(minutes) })}</option>)}
      </select></label>
      <label><span>{t('settingsAI.image.size')}</span><select aria-label={t('settingsAI.image.size')} value={sizeDraft} onChange={(event) => setSizeDraft(event.target.value)}>
        {imageSizeOptions.map((option) => <option key={option} value={option}>{option}</option>)}
      </select></label>
      <label><span>{t('settingsAI.image.steps')}</span><select aria-label={t('settingsAI.image.stepsAria')} value={stepsDraft} onChange={(event) => setStepsDraft(event.target.value)}>
        {imageStepOptions.map((option) => <option key={option || 'default'} value={option}>{option === '' ? t('settingsAI.image.stepsDefault') : t('settingsAI.image.stepCount', { count: Number(option) })}</option>)}
      </select></label>
      <label><span>{t('settingsAI.image.guidance')}</span><select aria-label={t('settingsAI.image.guidanceAria')} value={guidanceDraft} onChange={(event) => setGuidanceDraft(event.target.value)}>
        {imageGuidanceOptions.map((option) => <option key={option || 'default'} value={option}>{option === '' ? t('settingsAI.image.default') : option}</option>)}
      </select></label>
      <label><span>{t('settingsAI.image.sampler')}</span><select aria-label={t('settingsAI.image.samplerAria')} value={samplerDraft} onChange={(event) => setSamplerDraft(event.target.value)}>
        {imageSamplerOptions.map((option) => <option key={option || 'default'} value={option}>{option === '' ? t('settingsAI.image.modelDefault') : option}</option>)}
      </select></label>
      <label><span>{t('settingsAI.image.negative')}</span><textarea rows={2} maxLength={1000} value={negativeDraft} placeholder={t('settingsAI.image.negativePlaceholder')} spellCheck={false} onChange={(event) => setNegativeDraft(event.target.value)} /></label>
      <div className="ai-settings-actions">
        <button className="settings-command" type="submit" disabled={busy}>{t('settingsAI.image.save')}</button>
      </div>
      {status && <p className="settings-note" role="status">{status}</p>}
    </form>
  )
}
