import { ShieldCheck, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { MAX_CHAT_GOAL_LENGTH } from './aiPrompts'
import { DialogScrim, DialogSurface } from './DialogSurface'
import type { ImproveDraftSession } from './useImproveDraft'
import { ErrorNotice } from './ErrorNotice'

export type ImproveDraftDialogProps = {
  session: ImproveDraftSession
  spellCheck?: boolean
  onGoalChange: (goal: string) => void
  onRun: () => void
  onStop: () => void
  onUse: (text: string) => void
  onClose: () => void
}

// ImproveDraftDialog shows the draft goal, the improved versions, and the open questions. Choosing a version only fills the composer; nothing is sent. It is lazy-loaded by App.
export function ImproveDraftDialog({ session, spellCheck = false, onGoalChange, onRun, onStop, onUse, onClose }: ImproveDraftDialogProps) {
  const { t } = useTranslation()
  const busy = session.goalLoading || session.reviewing
  const hasVariants = session.variants.length > 0
  return (
    <DialogScrim variant="modal" onDismiss={onClose}>
      <DialogSurface className="dialog-modal-card improve-draft-dialog" labelledBy="improve-draft-title" onClose={onClose}>
        <header className="room-info-header ai-result-header">
          <div><span className="eyebrow">{t('workspace.improveDraft.eyebrow')}</span><h2 id="improve-draft-title">{t('workspace.improveDraft.title')}</h2></div>
          <button className="icon-button" type="button" aria-label={t('workspace.improveDraft.close')} title={t('workspace.improveDraft.close')} onClick={onClose}><X size={16} /></button>
        </header>
        <div className="ai-result-content improve-draft-content" aria-live="polite" aria-busy={busy}>
          <section className="improve-draft-section">
            <span className="eyebrow">{t('workspace.improveDraft.yourDraft')}</span>
            <div className="improve-draft-original">{session.original}</div>
          </section>
          <section className="improve-draft-section">
            <span className="eyebrow">{t('workspace.improveDraft.goal')}</span>
            <textarea aria-label={t('workspaceAccessible.draftGoal')} maxLength={MAX_CHAT_GOAL_LENGTH} rows={3} spellCheck={spellCheck} disabled={session.goalLoading} placeholder={t('workspace.improveDraft.goalPlaceholder')} value={session.goal} onChange={(event) => onGoalChange(event.target.value)} />
            {session.goalLoading && <p className="improve-draft-status" role="status"><span className="loading-mark" />{t('workspace.improveDraft.inferringGoal')}</p>}
          </section>
          {session.reviewing && <p className="improve-draft-status" role="status"><span className="loading-mark" />{t('workspace.improveDraft.reviewing')}</p>}
          {session.error && <ErrorNotice message={session.error} />}
          {session.openQuestions.length > 0 && <section className="improve-draft-section">
            <span className="eyebrow">{t('workspace.improveDraft.openQuestions')}</span>
            <ul className="improve-draft-questions">
              {session.openQuestions.map((question, index) => <li key={index}>{question}</li>)}
            </ul>
          </section>}
          {hasVariants && <section className="improve-draft-section">
            <span className="eyebrow">{t('workspace.improveDraft.versions')}</span>
            <ol className="improve-draft-variants">
              {session.variants.map((variant, index) => (
                <li key={index} className="improve-draft-variant">
                  <div className="improve-draft-variant-text">{variant.text}</div>
                  {variant.rationale && <p className="improve-draft-rationale">{variant.rationale}</p>}
                  <button className="settings-command" type="button" disabled={session.reviewing} onClick={() => onUse(variant.text)}>{t('workspace.improveDraft.useVersion')}</button>
                </li>
              ))}
            </ol>
          </section>}
        </div>
        <aside className="ai-result-disclaimer">
          <ShieldCheck size={16} aria-hidden="true" />
          <p>{t('workspace.improveDraft.disclaimer')}</p>
        </aside>
        <footer className="room-info-footer ai-result-footer">
          {session.reviewing
            ? <button className="settings-command ai-result-stop" type="button" onClick={onStop}>{t('workspace.ai.stop')}</button>
            : <button className="settings-command ai-result-primary" type="button" disabled={busy || !session.original.trim()} onClick={onRun}>{hasVariants ? t('workspace.improveDraft.improveAgain') : t('workspace.improveDraft.improve')}</button>}
          <button className="settings-command" type="button" onClick={onClose}>{t('common.close')}</button>
        </footer>
      </DialogSurface>
    </DialogScrim>
  )
}
