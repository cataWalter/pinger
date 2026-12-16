import { useLayoutEffect, useRef, type ReactNode } from 'react'

const viewportInset = 8

function fitToViewport(anchor: number, size: number, viewport: number) {
  const limit = viewport - size - viewportInset
  const start = anchor > limit && anchor - size >= viewportInset ? anchor - size : anchor
  return Math.max(viewportInset, Math.min(start, limit))
}

export function ContextMenu({ x, y, label, children }: { x: number; y: number; label?: string; children: ReactNode }) {
  const menuRef = useRef<HTMLDivElement>(null)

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

  return <div ref={menuRef} className="context-menu" role="menu" aria-label={label}>{children}</div>
}
