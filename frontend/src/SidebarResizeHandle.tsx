import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { clampSidebarWidth, SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_MIN } from './sidebarWidth'

const KEYBOARD_STEP = 16

type SidebarResizeHandleProps = {
  width: number | null
  onWidthChange: (width: number) => void
}

export function SidebarResizeHandle({ width, onWidthChange }: SidebarResizeHandleProps) {
  const { t } = useTranslation()
  const handleRef = useRef<HTMLDivElement>(null)
  const removeDragListeners = useRef<(() => void) | null>(null)
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null)

  useEffect(() => () => removeDragListeners.current?.(), [])

  // Without a stored width the sidebar width comes from CSS, so read it once to keep aria-valuenow present.
  useLayoutEffect(() => {
    if (width !== null) return
    const sidebar = handleRef.current?.parentElement
    if (sidebar) setMeasuredWidth(Math.round(sidebar.getBoundingClientRect().width))
  }, [width])

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const sidebar = event.currentTarget.parentElement
    const shell = event.currentTarget.closest<HTMLElement>('.app-shell')
    if (event.button !== 0 || !sidebar || !shell) return
    event.preventDefault()
    const startX = event.clientX
    const startWidth = sidebar.getBoundingClientRect().width
    let nextWidth: number | null = null

    const handleMove = (move: PointerEvent) => {
      nextWidth = clampSidebarWidth(startWidth + (move.clientX - startX))
      shell.style.setProperty('--sidebar-width', `${nextWidth}px`)
    }
    const removeListeners = () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleEnd)
      window.removeEventListener('pointercancel', handleEnd)
      removeDragListeners.current = null
    }
    const handleEnd = () => {
      removeListeners()
      if (nextWidth !== null) onWidthChange(nextWidth)
    }

    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleEnd)
    window.addEventListener('pointercancel', handleEnd)
    removeDragListeners.current = removeListeners
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    const sidebar = event.currentTarget.parentElement
    if (!sidebar) return
    event.preventDefault()
    event.stopPropagation()
    const current = width ?? sidebar.getBoundingClientRect().width
    onWidthChange(current + (event.key === 'ArrowRight' ? KEYBOARD_STEP : -KEYBOARD_STEP))
  }

  return (
    <div
      ref={handleRef}
      className="sidebar-resize-handle"
      role="separator"
      tabIndex={0}
      aria-label={t('workspaceHeader.resizeRoomList')}
      aria-orientation="vertical"
      aria-valuemin={SIDEBAR_WIDTH_MIN}
      aria-valuemax={SIDEBAR_WIDTH_MAX}
      aria-valuenow={width ?? measuredWidth ?? undefined}
      onPointerDown={startDrag}
      onKeyDown={handleKeyDown}
    />
  )
}
