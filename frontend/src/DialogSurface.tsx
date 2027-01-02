import { useEffect, useRef, type DragEventHandler, type KeyboardEventHandler, type MouseEventHandler, type ReactNode } from 'react'

// Dialogs inside a DialogPresence that is fading out no longer count as open.
function openDialogElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]')).filter((element) => !element.closest('.dialog-presence[data-closing="true"]'))
}

export function hasOpenDialog(): boolean {
  return openDialogElements().length > 0
}

export function DialogScrim({ variant, className = '', onDismiss, onKeyDown, children }: {
  variant: 'modal' | 'drawer' | 'docked'
  className?: string
  onDismiss?: () => void
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>
  children: ReactNode
}) {
  return (
    <div
      className={`dialog-scrim dialog-scrim--${variant}${className ? ` ${className}` : ''}`}
      role="presentation"
      onMouseDown={onDismiss ? (event) => { if (event.target === event.currentTarget) onDismiss() } : undefined}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  )
}

export interface DialogSurfaceProps {
  children: ReactNode
  className: string
  role?: 'dialog' | 'alertdialog'
  labelledBy?: string
  label?: string
  onClose: () => void
  onClick?: MouseEventHandler<HTMLElement>
  onDragOver?: DragEventHandler<HTMLElement>
  onDrop?: DragEventHandler<HTMLElement>
}

export function DialogSurface({ children, className, role = 'dialog', labelledBy, label, onClose, onClick, onDragOver, onDrop }: DialogSurfaceProps) {
  const dialogRef = useRef<HTMLElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    const firstFocusable = dialog.querySelector<HTMLElement>('[data-initial-focus]') ?? dialog.querySelector<HTMLElement>(focusableSelector)
      ; (firstFocusable ?? dialog).focus()

    const restoreFocus = () => {
      const focused = document.activeElement
      if (previousFocus?.isConnected && (focused === document.body || dialog.contains(focused))) {
        previousFocus.focus({ preventScroll: true })
      }
    }
    const presence = dialog.closest('.dialog-presence')
    const observer = presence && new MutationObserver(() => {
      if (presence.getAttribute('data-closing') === 'true') restoreFocus()
    })
    if (observer && presence) observer.observe(presence, { attributes: true, attributeFilter: ['data-closing'] })

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return
      const openDialogs = openDialogElements()
      if (openDialogs[openDialogs.length - 1] !== dialog) return
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return

      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector))
      if (focusable.length === 0) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      observer?.disconnect()
      restoreFocus()
    }
  }, [])

  return (
    <section
      ref={dialogRef}
      className={className}
      role={role}
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-label={label}
      tabIndex={-1}
      onClick={onClick}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {children}
    </section>
  )
}
