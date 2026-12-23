import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { menuItems, moveMenuFocus } from './actionMenu'

const viewportInset = 8

function fitToViewport(anchor: number, size: number, viewport: number) {
  const limit = viewport - size - viewportInset
  const start = anchor > limit && anchor - size >= viewportInset ? anchor - size : anchor
  return Math.max(viewportInset, Math.min(start, limit))
}

export function ContextMenu({ x, y, label, onClose, children }: { x: number; y: number; label?: string; onClose: () => void; children: ReactNode }) {
  const menuRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!menu) return
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const initial = menuItems(menu)[0] ?? menu
    initial.focus({ preventScroll: true })
    return () => {
      if (trigger?.isConnected && (menu.contains(document.activeElement) || document.activeElement === document.body)) trigger.focus({ preventScroll: true })
    }
  }, [])

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!menu) return
    const position = () => {
      const { width, height } = menu.getBoundingClientRect()
      menu.style.left = `${fitToViewport(x, width, window.innerWidth)}px`
      menu.style.top = `${fitToViewport(y, height, window.innerHeight)}px`
    }
    position()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position)
    observer?.observe(menu)
    window.addEventListener('resize', position)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', position)
    }
  }, [x, y])

  return <div ref={menuRef} className="context-menu" role="menu" aria-label={label} tabIndex={-1} onKeyDown={(event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    } else if (event.key === 'Tab') onClose()
    else moveMenuFocus(event)
  }}>{children}</div>
}
