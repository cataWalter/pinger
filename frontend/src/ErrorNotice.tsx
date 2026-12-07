import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, X } from 'lucide-react'

interface ErrorNoticeProps {
  message: ReactNode
  onDismiss?: () => void
  action?: ReactNode
  className?: string
}

export function ErrorNotice({ message, onDismiss, action, className }: ErrorNoticeProps) {
  const { t } = useTranslation()
  return <div className={className ? `error-notice ${className}` : 'error-notice'} role="alert">
    <CircleAlert size={15} aria-hidden="true" />
    <span className="error-notice-message">{message}</span>
    {action}
    {onDismiss && <button className="error-notice-dismiss" type="button" aria-label={t('workspace.timeline.dismissError')} title={t('workspace.timeline.dismissError')} onClick={onDismiss}><X size={16} aria-hidden="true" /></button>}
  </div>
}
