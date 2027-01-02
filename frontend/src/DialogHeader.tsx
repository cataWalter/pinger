import type { ReactNode } from 'react'
import { X } from 'lucide-react'

/** Single dialog header: eyebrow, title, optional actions and a close button. */
export function DialogHeader({ titleID, eyebrow, title, onClose, closeLabel, closeDisabled = false, actions, className = '' }: {
  titleID: string
  eyebrow?: string
  title: ReactNode
  /** Omit to hide the close button, for flows that must not be dismissed at this point. */
  onClose?: () => void
  closeLabel: string
  closeDisabled?: boolean
  actions?: ReactNode
  className?: string
}) {
  return (
    <header className={`dialog-header ${className}`.trim()}>
      <div>
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h2 id={titleID}>{title}</h2>
      </div>
      <div className="dialog-header-actions">
        {actions}
        {onClose && <button className="icon-button" type="button" aria-label={closeLabel} title={closeLabel} disabled={closeDisabled} onClick={onClose}><X size={16} /></button>}
      </div>
    </header>
  )
}
