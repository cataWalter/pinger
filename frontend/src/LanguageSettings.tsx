import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, RotateCcw, X } from 'lucide-react'
import './i18n'
import {
  BUILT_IN_LANGUAGES,
  CUSTOM_LANGUAGES_PREFERENCE,
  DEFAULT_LANGUAGE_PREFERENCE,
  KNOWN_LANGUAGES_PREFERENCE,
  MAX_CUSTOM_LANGUAGE_NAME_LENGTH,
  MAX_CUSTOM_LANGUAGES,
  TUTOR_LANGUAGE_PREFERENCE,
  customLanguageError,
  languageName,
  roomLearningLanguageKey,
  roomTutorLanguageKey,
  serializeCustomLanguages,
  serializeKnownLanguages,
  type LanguageEntry,
  type LanguageRoles,
} from './aiSettings'

export function LanguageSettings({ roles, preferences, rooms, onPreferencesChange }: {
  roles: LanguageRoles
  preferences: Readonly<Record<string, unknown>>
  rooms: readonly { id: string; name: string }[]
  // onPreferencesChange saves every entry in one request, so related preferences never end up half-saved.
  onPreferencesChange: (entries: Record<string, string>) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [newCode, setNewCode] = useState('')
  const [newName, setNewName] = useState('')
  const supportedLanguageCodes = new Set(roles.languages.map((language) => language.code))
  const roomOverrides = rooms.flatMap((room) => {
    const learningValue = preferences[roomLearningLanguageKey(room.id)]
    const explanationValue = preferences[roomTutorLanguageKey(room.id)]
    const learning = typeof learningValue === 'string' && supportedLanguageCodes.has(learningValue) ? learningValue : ''
    const explanation = typeof explanationValue === 'string' && supportedLanguageCodes.has(explanationValue) ? explanationValue : ''
    return learning || explanation ? [{ room, learning, explanation }] : []
  })

  async function save(entries: Record<string, string>, savedMessage: string) {
    setBusy(true)
    setStatus('')
    const saved = await onPreferencesChange(entries)
    setBusy(false)
    setStatus(saved ? savedMessage : t('aiPanels.languages.notSaved'))
    return saved
  }

  async function chooseLearningLanguage(code: string) {
    if (code === roles.learning) return
    if (code === roles.defaultLanguage) {
      setStatus(t('aiPanels.languages.chooseDifferent'))
      return
    }
    await save({ [TUTOR_LANGUAGE_PREFERENCE]: code }, t('aiPanels.languages.learningSaved'))
  }

  async function chooseDefaultLanguage(code: string) {
    if (code === roles.defaultLanguage) return
    if (code === roles.learning) {
      setStatus(t('aiPanels.languages.chooseDifferent'))
      return
    }
    const entries: Record<string, string> = { [DEFAULT_LANGUAGE_PREFERENCE]: code }
    // The default language is always known, so store it with the known list in the same save.
    if (!roles.known.includes(code)) {
      entries[KNOWN_LANGUAGES_PREFERENCE] = serializeKnownLanguages([...roles.known, code], roles.languages)
    }
    await save(entries, t('aiPanels.languages.defaultSaved'))
  }

  async function toggleKnownLanguage(code: string, known: boolean) {
    const next = known ? [...roles.known, code] : roles.known.filter((candidate) => candidate !== code)
    if (!next.includes(roles.defaultLanguage)) return
    await save({ [KNOWN_LANGUAGES_PREFERENCE]: serializeKnownLanguages(next, roles.languages) }, t('aiPanels.languages.knownSaved'))
  }

  async function addCustomLanguage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const entry: LanguageEntry = { code: newCode.trim(), name: newName.trim() }
    const error = customLanguageError(entry, roles.custom)
    if (error) {
      setStatus(error)
      return
    }
    const saved = await save({ [CUSTOM_LANGUAGES_PREFERENCE]: serializeCustomLanguages([...roles.custom, entry]) }, t('aiPanels.languages.added'))
    if (saved) {
      setNewCode('')
      setNewName('')
    }
  }

  async function removeCustomLanguage(code: string) {
    if (code === roles.learning || code === roles.defaultLanguage) {
      setStatus(t('aiPanels.languages.chooseBeforeRemove'))
      return
    }
    const overridingRooms = roomOverrides
      .filter(({ learning, explanation }) => learning === code || explanation === code)
      .map(({ room }) => room.name || room.id)
    if (overridingRooms.length > 0) {
      setStatus(t('aiPanels.languages.usedByChats', { rooms: overridingRooms.join(', ') }))
      return
    }
    const remaining = roles.custom.filter((language) => language.code !== code)
    const remainingLanguages = [...BUILT_IN_LANGUAGES, ...remaining]
    await save({
      [CUSTOM_LANGUAGES_PREFERENCE]: serializeCustomLanguages(remaining),
      [KNOWN_LANGUAGES_PREFERENCE]: serializeKnownLanguages(roles.known.filter((candidate) => candidate !== code), remainingLanguages),
    }, t('aiPanels.languages.removed'))
  }

  async function resetRoomLanguages(roomID: string, roomName: string) {
    await save({
      [roomLearningLanguageKey(roomID)]: '',
      [roomTutorLanguageKey(roomID)]: '',
    }, t('aiPanels.languages.roomDefaults', { room: roomName }))
  }

  return (
    <section className="ai-settings-form language-settings">
      <h4>{t('aiPanels.languages.title')}</h4>
      <p className="settings-note">{t('aiPanels.languages.note')}</p>
      <label><span>{t('aiPanels.languages.learning')}</span><select aria-label={t('aiPanels.languages.learning')} value={roles.learning} disabled={busy} onChange={(event) => void chooseLearningLanguage(event.target.value)}>
        {roles.languages.map((language) => <option key={language.code} value={language.code}>{language.name}</option>)}
      </select></label>
      <label><span>{t('aiPanels.languages.translations')}</span><select aria-label={t('aiPanels.languages.translations')} value={roles.defaultLanguage} disabled={busy} onChange={(event) => void chooseDefaultLanguage(event.target.value)}>
        {roles.languages.map((language) => <option key={language.code} value={language.code}>{language.name}</option>)}
      </select></label>
      {roomOverrides.length > 0 && <fieldset className="language-room-overrides">
        <legend>{t('aiPanels.languages.overrides')}</legend>
        <ul>
          {roomOverrides.map(({ room, learning, explanation }) => {
            const roomName = room.name || room.id
            const learningName = languageName(learning || roles.learning, roles.languages)
            const explanationName = languageName(explanation || roles.defaultLanguage, roles.languages)
            return <li key={room.id}>
              <div className="language-room-summary">
                <strong>{roomName}</strong>
                <p>{t('aiPanels.languages.learningSummary', { language: learningName, default: learning ? '' : t('aiPanels.languages.defaultSuffix') })}</p>
                <p>{t('aiPanels.languages.translationsSummary', { language: explanationName, default: explanation ? '' : t('aiPanels.languages.defaultSuffix') })}</p>
              </div>
              <button type="button" className="settings-command" aria-label={t('aiPanels.languages.resetNamed', { room: roomName })} disabled={busy} onClick={() => void resetRoomLanguages(room.id, roomName)}>
                <RotateCcw size={13} aria-hidden="true" />
                <span>{t('aiPanels.languages.useDefaults')}</span>
              </button>
            </li>
          })}
        </ul>
      </fieldset>}
      <fieldset className="language-known-list" disabled={busy}>
        <legend>{t('aiPanels.languages.known')}</legend>
        {roles.languages.map((language) => {
          const isDefault = language.code === roles.defaultLanguage
          return <label key={language.code} title={isDefault ? t('aiPanels.languages.defaultAlwaysKnown') : undefined}>
            <input
              type="checkbox"
              checked={roles.known.includes(language.code)}
              disabled={isDefault}
              onChange={(event) => void toggleKnownLanguage(language.code, event.target.checked)}
            />
            <span>{language.name}</span>
          </label>
        })}
      </fieldset>
      <fieldset className="language-custom-list" disabled={busy}>
        <legend>{t('aiPanels.languages.custom')}</legend>
        <p className="settings-note">{t('aiPanels.languages.customNote', { count: MAX_CUSTOM_LANGUAGES, max: MAX_CUSTOM_LANGUAGE_NAME_LENGTH })}</p>
        {roles.custom.length === 0 && <p className="settings-note">{t('aiPanels.languages.none')}</p>}
        {roles.custom.length > 0 && <ul className="language-custom-items">
          {roles.custom.map((language) => <li key={language.code}>
            <span>{language.name} ({language.code})</span>
            <button type="button" className="settings-command" aria-label={t('aiPanels.languages.removeNamed', { language: language.name })} onClick={() => void removeCustomLanguage(language.code)}>
              <X size={13} aria-hidden="true" />
            </button>
          </li>)}
        </ul>}
        <form className="language-custom-form" onSubmit={(event) => void addCustomLanguage(event)}>
          <label><span>{t('aiPanels.languages.code')}</span><input value={newCode} maxLength={20} placeholder="pt-BR" onChange={(event) => setNewCode(event.target.value)} /></label>
          <label><span>{t('aiPanels.languages.name')}</span><input value={newName} maxLength={MAX_CUSTOM_LANGUAGE_NAME_LENGTH} placeholder={t('aiPanels.languages.exampleName')} onChange={(event) => setNewName(event.target.value)} /></label>
          <button type="submit" className="settings-command" disabled={busy || roles.custom.length >= MAX_CUSTOM_LANGUAGES}>
            <Plus size={13} aria-hidden="true" />
            <span>{t('aiPanels.languages.add')}</span>
          </button>
        </form>
      </fieldset>
      {status && <p className="settings-note" role="status">{status}</p>}
    </section>
  )
}
