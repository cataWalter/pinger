import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldCheck, X } from 'lucide-react'
import { endsWithAssistantTurn } from './aiPrompts'
import { languageName, type LanguageEntry, type LanguageRoles } from './aiSettings'
import { primaryModifierLabel } from './dom'
import { DialogScrim, DialogSurface } from './DialogSurface'
import { LanguageTutorAnalysisDetails, LanguageTutorDraftCorrection, type AIPanel, type LanguageTutorState } from './appShared'

export type AIResultDialogsProps = {
  aiPanel: AIPanel | null
  languageTutorState: LanguageTutorState | null
  hasEditTarget: boolean
  languageRoles: LanguageRoles
  onCloseAIResult: () => void
  onAcceptAIResult: () => void
  onStopAIRequest: () => void
  onRegenerateAIResult: () => void
  onFollowUpChange: (followUp: string) => void
  onSendFollowUp: (event: FormEvent<HTMLFormElement>) => void
  onCloseLanguageTutor: () => void
  onCheckLanguageTutorDraft: (text: string) => void
  onUseLanguageTutorDraft: (text: string) => void
}

// AIResultDialogs renders the AI result panel and the Language Tutor panel. It is lazy-loaded by App.
export function AIResultDialogs({
  aiPanel,
  languageTutorState,
  hasEditTarget,
  languageRoles,
  onCloseAIResult,
  onAcceptAIResult,
  onStopAIRequest,
  onRegenerateAIResult,
  onFollowUpChange,
  onSendFollowUp,
  onCloseLanguageTutor,
  onCheckLanguageTutorDraft,
  onUseLanguageTutorDraft,
}: AIResultDialogsProps) {
  const { t } = useTranslation()
  const continuing = aiPanel?.featureID === 'continue_conversation'
  const resultTitle = aiPanel?.featureID === 'draft_reply'
    ? t('workspaceDialogTools.aiDraftReplyTitle')
    : aiPanel?.featureID === 'explain'
      ? t('workspaceDialogTools.aiExplainTitle')
      : aiPanel?.featureID === 'continue_conversation'
        ? t('workspaceDialogTools.aiContinueTitle')
        : aiPanel?.title
  return (
    <>
      {aiPanel && <DialogScrim variant="drawer" className="ai-result-scrim" onDismiss={onCloseAIResult}>
        <DialogSurface className="room-info-dialog ai-result-dialog" labelledBy="ai-result-title" onClose={onCloseAIResult}>
          <header className="room-info-header ai-result-header">
            <div><span className="eyebrow">{t('workspace.ai.resultEyebrow')}</span><h2 id="ai-result-title">{resultTitle}</h2></div>
            <button className="icon-button" type="button" aria-label={t('workspace.ai.closeResult')} title={t('workspace.ai.closeResult')} onClick={onCloseAIResult}><X size={16} /></button>
          </header>
          <div className="ai-result-content" aria-live="polite" aria-busy={aiPanel.busy}>
            {aiPanel.busy && <p className="ai-result-loading" role="status"><span className="loading-mark" />{aiPanel.status === 'Stopping…' ? t('workspaceDialogTools.aiStoppingStatus') : aiPanel.status || t(continuing ? 'workspace.ai.draftingNext' : 'workspace.ai.waitingModel')}</p>}
            {continuing && aiPanel.busy && !aiPanel.result && <div className="ai-result-skeleton" aria-hidden="true"><span /><span /><span /></div>}
            {aiPanel.error && <p className="settings-error" role="alert">{aiPanel.error}</p>}
            {aiPanel.result && (continuing
              ? <div className="ai-result-draft"><span className="ai-result-draft-label">{t('workspace.ai.nextMessageDraft')}</span><div className="ai-result-text">{aiPanel.result}</div></div>
              : <div className="ai-result-text">{aiPanel.result}</div>)}
            {aiPanel.stopped && !aiPanel.busy && <p className="settings-note ai-result-stopped" role="status">{t('workspace.ai.generationStopped')}</p>}
          </div>
          {!aiPanel.busy && endsWithAssistantTurn(aiPanel.conversation) && <form className="ai-result-followup" onSubmit={onSendFollowUp}>
            <textarea aria-label={t('workspace.ai.followUpQuestion')} spellCheck={false} autoCorrect="off" autoCapitalize="off" value={aiPanel.followUp} maxLength={2000} rows={2} placeholder={t(continuing ? 'workspace.ai.refineDraftPlaceholder' : 'workspace.ai.followUpPlaceholder')} onChange={(event) => onFollowUpChange(event.target.value)} />
            <button className="settings-command" type="submit" disabled={!aiPanel.followUp.trim()}>{t('workspace.ai.sendFollowUp')}</button>
          </form>}
          <aside className="ai-result-disclaimer">
            <ShieldCheck size={16} aria-hidden="true" />
            <p>{t('workspace.ai.disclaimer')}</p>
          </aside>
          <footer className="room-info-footer ai-result-footer">
            {aiPanel.acceptAction.kind !== 'none' && <button className="settings-command ai-result-primary" type="button" title={t(aiPanel.acceptAction.kind === 'reply' ? 'workspace.ai.useReplyDraft' : aiPanel.acceptAction.kind === 'rewrite' ? 'workspace.ai.replaceComposerDraft' : 'workspace.ai.useDraft')} disabled={!aiPanel.result || aiPanel.busy || hasEditTarget} onClick={onAcceptAIResult}>
              {t(aiPanel.acceptAction.kind === 'reply' ? 'workspace.ai.useAsReply' : aiPanel.acceptAction.kind === 'rewrite' ? 'workspace.ai.replaceDraft' : 'workspace.ai.useAsDraft')}
            </button>}
            {aiPanel.busy
              ? <button className="settings-command ai-result-stop" type="button" onClick={onStopAIRequest}>{t('workspace.ai.stop')}</button>
              : <button className="settings-command" type="button" onClick={onRegenerateAIResult}>{t('workspace.ai.regenerate')}</button>}
            <button className="settings-command" type="button" onClick={onCloseAIResult}>{t('common.close')}</button>
          </footer>
        </DialogSurface>
      </DialogScrim>}
      {languageTutorState && <LanguageTutorDialog state={languageTutorState} hasEditTarget={hasEditTarget} languages={languageRoles.languages} onClose={onCloseLanguageTutor} onCheck={onCheckLanguageTutorDraft} onUseDraft={onUseLanguageTutorDraft} />}
    </>
  )
}

type LanguageTutorDialogProps = {
  state: LanguageTutorState
  hasEditTarget: boolean
  languages: readonly LanguageEntry[]
  onClose: () => void
  onCheck: (text: string) => void
  onUseDraft: (text: string) => void
}

// LanguageTutorDialog keeps the draft in local state so typing does not re-render the app. It mounts only while a tutor session is open.
function LanguageTutorDialog({ state, hasEditTarget, languages, onClose, onCheck, onUseDraft }: LanguageTutorDialogProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(state.originalText)
  const isDraft = state.mode === 'draft'
  const draftText = draft.trim()
  const learningName = languageName(state.learningLanguage, languages)
  // The result describes originalText, so an edited draft is marked stale until it is checked again.
  const stale = isDraft && draftText !== state.originalText
  const correctedText = state.analysis?.corrected_text.trim() ?? ''
  const keepDisabled = !draftText || hasEditTarget
  const replaceDisabled = !correctedText || state.busy || hasEditTarget

  // Shortcuts mirror the footer buttons and respect their disabled state, so Ctrl/⌘+2 cannot insert an empty correction.
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || !isDraft) return
    if (event.key === 'Enter' && draftText) {
      event.preventDefault()
      onCheck(draft)
    } else if (event.key === '1' && !keepDisabled) {
      event.preventDefault()
      onUseDraft(draft)
    } else if (event.key === '2' && !replaceDisabled) {
      event.preventDefault()
      onUseDraft(correctedText)
    }
  }

  return (
    <DialogScrim variant="drawer" className="ai-result-scrim language-tutor-scrim" onDismiss={onClose} onKeyDown={handleKeyDown}>
      <DialogSurface className="room-info-dialog ai-result-dialog language-tutor-dialog" labelledBy="language-tutor-title" onClose={onClose}>
        <header className="room-info-header ai-result-header">
          <div><span className="eyebrow">{t('workspace.ai.tutorEyebrow')}</span><h2 id="language-tutor-title">{t(isDraft ? 'workspace.ai.tutorDraft' : 'workspace.ai.analyzeMessage')}</h2></div>
          <button className="icon-button" type="button" aria-label={t('workspace.ai.closeTutor')} title={t('workspace.ai.closeTutor')} onClick={onClose}><X size={16} /></button>
        </header>
        {isDraft
          ? <div className="language-tutor-workspace">
            <section className="language-tutor-editor">
              <span className="eyebrow">{t('workspace.ai.yourText')} · {learningName.toUpperCase()}</span>
              <textarea data-initial-focus aria-label={t('workspace.ai.yourText')} lang={state.learningLanguage} spellCheck={false} autoCorrect="off" autoCapitalize="off" value={draft} onChange={(event) => setDraft(event.target.value)} />
              <div className="language-tutor-editor-actions">
                {stale && <p className="language-tutor-stale">{t('workspace.ai.changedSinceCheck')}</p>}
                <button className="settings-command" type="button" aria-keyshortcuts="Control+Enter Meta+Enter" title={t('workspace.ai.check')} disabled={!draftText} onClick={() => onCheck(draft)}>
                  {t('workspace.ai.check')} <kbd aria-hidden="true">{primaryModifierLabel()} Enter</kbd>
                </button>
              </div>
            </section>
            <div className="ai-result-content language-tutor-content" aria-live="polite" aria-busy={state.busy}>
              {state.error && <p className="settings-error" role="alert">{state.error}</p>}
              <LanguageTutorDraftCorrection analysis={state.analysis} busy={state.busy} preview={state.preview} originalText={state.originalText} learningCode={state.learningLanguage} explanationCode={state.explanationLanguage} languages={languages} />
            </div>
          </div>
          : <div className="ai-result-content language-tutor-content" aria-live="polite" aria-busy={state.busy}>
            <p className="language-tutor-explained-in">{t('workspace.ai.explainedIn', { language: languageName(state.explanationLanguage, languages) })}</p>
            {state.busy && <p className="ai-result-loading" role="status"><span className="loading-mark" />{t('workspace.ai.analyzing')}</p>}
            {state.busy && state.preview !== '' && <pre className="language-tutor-preview">{state.preview}</pre>}
            {state.error && <p className="settings-error" role="alert">{state.error}</p>}
            {state.analysis && <LanguageTutorAnalysisDetails analysis={state.analysis} originalText={state.originalText} learningCode={state.learningLanguage} explanationCode={state.explanationLanguage} languages={languages} />}
          </div>}
        <footer className={isDraft ? 'room-info-footer ai-result-footer language-tutor-footer' : 'room-info-footer ai-result-footer'}>
          {isDraft
            ? <>
              <button className="settings-command" type="button" aria-keyshortcuts="Control+1 Meta+1" title={t('workspace.ai.insertEditedText')} disabled={keepDisabled} onClick={() => onUseDraft(draft)}>
                {t('workspace.ai.keepDraft')} <kbd aria-hidden="true">{primaryModifierLabel()} 1</kbd>
              </button>
              <button className="settings-command ai-result-primary" type="button" aria-keyshortcuts="Control+2 Meta+2" title={t('workspace.ai.insertCorrection', { language: learningName })} disabled={replaceDisabled} onClick={() => onUseDraft(correctedText)}>
                {t('workspace.ai.replaceWithCorrection', { language: learningName })} <kbd aria-hidden="true">{primaryModifierLabel()} 2</kbd>
              </button>
            </>
            : <button className="settings-command" type="button" onClick={onClose}>{t('common.close')}</button>}
        </footer>
      </DialogSurface>
    </DialogScrim>
  )
}
