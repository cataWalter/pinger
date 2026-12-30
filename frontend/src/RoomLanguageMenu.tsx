import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Languages } from 'lucide-react'
import type { LanguageEntry } from './aiSettings'
import { IconTooltip } from './appShared'

export function RoomLanguageMenu({ learningLanguage, explanationLanguage, learningDefaultName, explanationDefaultName, languages, onLearningLanguageChange, onExplanationLanguageChange, open: controlledOpen, onOpenChange, showTrigger = true }: {
  learningLanguage: string
  explanationLanguage: string
  learningDefaultName: string
  explanationDefaultName: string
  languages: readonly LanguageEntry[]
  onLearningLanguageChange: (code: string) => void
  onExplanationLanguageChange: (code: string) => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
  showTrigger?: boolean
}) {
  const { t } = useTranslation()
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const open = controlledOpen ?? uncontrolledOpen
  const setOpen = useCallback((next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }, [controlledOpen, onOpenChange])
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLSelectElement>('select')?.focus()
    const outside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open, setOpen])

  const hasCustomLanguage = Boolean(learningLanguage || explanationLanguage)

  return <div className="conversation-language-control" ref={rootRef}>
    {showTrigger && <IconTooltip label={t('roomInfo.chatLanguages')}>
      <button ref={triggerRef} className={hasCustomLanguage ? 'icon-button is-active' : 'icon-button'} type="button" aria-label={t('roomInfo.chatLanguages')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Languages size={16} aria-hidden="true" />
      </button>
    </IconTooltip>}
    {open && <div className="action-menu conversation-language-menu" role="dialog" aria-label={t('roomInfo.chatLanguageSettings')} ref={menuRef}>
      <label className="conversation-language-field"><span>{t('roomInfo.languageToLearn')}</span><select aria-label={t('roomInfo.languageToLearn')} value={learningLanguage} onChange={(event) => onLearningLanguageChange(event.target.value)}>
        <option value="">{t('roomInfo.defaultOption', { name: learningDefaultName })}</option>
        {languages.map((language) => <option key={language.code} value={language.code}>{language.name}</option>)}
      </select></label>
      <label className="conversation-language-field"><span>{t('roomInfo.translationsAndExplanations')}</span><select aria-label={t('roomInfo.translationsAndExplanations')} value={explanationLanguage} onChange={(event) => onExplanationLanguageChange(event.target.value)}>
        <option value="">{t('roomInfo.defaultOption', { name: explanationDefaultName })}</option>
        {languages.map((language) => <option key={language.code} value={language.code}>{language.name}</option>)}
      </select></label>
    </div>}
  </div>
}