import { useLayoutEffect, useRef, type RefObject } from 'react'
import { ArrowUpRight, CalendarDays, Lightbulb, MessageCircle, PencilLine, RotateCcw, Sparkles } from 'lucide-react'
import type { LocalAIChatMessage } from '../bindings/mychat/desktop/models.js'
import { LOCAL_AI_HISTORY_TURN_LIMIT, LOCAL_AI_STARTER_PROMPTS } from './localAIChats'
import LocalAIMarkdown from './LocalAIMarkdown'
import LocalAIMessageView from './LocalAIMessageView'
import { ErrorNotice } from './ErrorNotice'
import { imageRunStatus } from './localAIChatUtils'
import type { LocalAIEdit, LocalAIFailure, LocalAIImageRun, LocalAIMessageActions, LocalAIRun } from './localAIChatTypes'

const STARTER_ICONS = { plan: CalendarDays, draft: MessageCircle, explain: Lightbulb, review: PencilLine }

// Shows the model's streamed reasoning. While the reply has not started, the block follows the newest reasoning text.
function LocalAIReasoning({ text, following }: { text: string; following: boolean }) {
  const bodyRef = useRef<HTMLPreElement>(null)
  useLayoutEffect(() => {
    if (following && bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight
  }, [text, following])
  return (
    <details className="local-ai-reasoning" open>
      <summary>Reasoning</summary>
      <pre ref={bodyRef} className="local-ai-reasoning-text">{text}</pre>
    </details>
  )
}

type LocalAITranscriptProps = {
  transcriptRef: RefObject<HTMLDivElement | null>
  onScroll: () => void
  trimmed: boolean
  loading: boolean
  messages: LocalAIChatMessage[]
  busy: boolean
  imagePromptSeqs: Set<number>
  edit: LocalAIEdit | null
  messageActionsRef: { current: LocalAIMessageActions }
  activeRun: LocalAIRun | null
  activeImage: LocalAIImageRun | null
  failure: LocalAIFailure | null
  onStarter: (prompt: string) => void
  onRetry: () => void
}

export default function LocalAITranscript({
  transcriptRef,
  onScroll,
  trimmed,
  loading,
  messages,
  busy,
  imagePromptSeqs,
  edit,
  messageActionsRef,
  activeRun,
  activeImage,
  failure,
  onStarter,
  onRetry,
}: LocalAITranscriptProps) {
  return (
    <div className="local-ai-transcript" ref={transcriptRef} onScroll={onScroll} role="log" aria-label="AI conversation" aria-live="polite" aria-busy={activeRun !== null || activeImage !== null}>
      <div className="local-ai-transcript-inner">
        {trimmed && <p className="local-ai-notice">Only the latest {LOCAL_AI_HISTORY_TURN_LIMIT} messages are sent to the model.</p>}
        {loading && messages.length === 0 && <p className="local-ai-status" role="status">Loading chat…</p>}
        {!loading && messages.length === 0 && !activeRun && !activeImage && (
          <div className="local-ai-empty">
            <span className="local-ai-empty-badge" aria-hidden="true"><Sparkles size={22} /></span>
            <h3 className="local-ai-empty-title">Start a conversation</h3>
            <p className="local-ai-empty-hint">Ask a question, attach a screenshot or text file, or start with a prompt you can edit before sending.</p>
            <div className="local-ai-starters">
              {LOCAL_AI_STARTER_PROMPTS.map((starter) => {
                const Icon = STARTER_ICONS[starter.id]
                return (
                  <button key={starter.id} type="button" aria-label={starter.label} aria-description={starter.description} onClick={() => onStarter(starter.prompt)}>
                    <Icon className="local-ai-starter-icon" size={17} aria-hidden="true" />
                    <span><strong>{starter.label}</strong><small>{starter.description}</small></span>
                    <ArrowUpRight className="local-ai-starter-arrow" size={14} aria-hidden="true" />
                  </button>
                )
              })}
            </div>
          </div>
        )}
        {messages.map((message) => (
          <LocalAIMessageView
            key={message.seq}
            message={message}
            idle={!busy}
            imagePrompt={imagePromptSeqs.has(message.seq)}
            editContent={edit && edit.seq === message.seq ? edit.content : null}
            actionsRef={messageActionsRef}
          />
        ))}
        {activeRun && (
          <article className="local-ai-message is-assistant is-streaming">
            <div className="local-ai-message-header">
              <span className="local-ai-message-label">
                <span className="local-ai-avatar" aria-hidden="true"><Sparkles size={12} /></span>
                <span>AI</span>
                {(activeRun.text || activeRun.reasoning) && (
                  <span className="local-ai-streaming-pill">{activeRun.stopping ? 'Stopping…' : activeRun.text ? 'Generating…' : 'Thinking…'}</span>
                )}
              </span>
            </div>
            {activeRun.reasoning && <LocalAIReasoning text={activeRun.reasoning} following={!activeRun.text} />}
            {activeRun.text ? (
              <LocalAIMarkdown body={activeRun.text} />
            ) : (!activeRun.reasoning || activeRun.stopping) && (
              <p className="local-ai-status" role="status">{activeRun.stopping ? 'Stopping…' : 'Waiting for the model…'}</p>
            )}
          </article>
        )}
        {activeImage && (
          <article className="local-ai-message is-assistant local-ai-image-run">
            <div className="local-ai-message-header">
              <span className="local-ai-message-label">
                <span className="local-ai-avatar" aria-hidden="true"><Sparkles size={12} /></span>
                <span>AI</span>
              </span>
            </div>
            <p className="local-ai-status" role="status">{imageRunStatus(activeImage)}</p>
            {activeImage.totalSteps > 0 && <progress className="local-ai-image-progress" value={activeImage.step} max={activeImage.totalSteps} aria-label="Image generation progress" />}
            {activeImage.preview && <img className="local-ai-image-preview" src={`data:image/png;base64,${activeImage.preview}`} alt="Image generation preview" />}
          </article>
        )}
        {failure && (
          <ErrorNotice
            className="local-ai-error"
            message={<span className="local-ai-error-body"><span className="local-ai-error-title">AI could not reply</span><span className="local-ai-error-message">{failure.message}</span></span>}
            action={<button className="local-ai-retry" type="button" onClick={onRetry} disabled={busy}><RotateCcw size={14} />Retry</button>}
          />
        )}
      </div>
    </div>
  )
}
