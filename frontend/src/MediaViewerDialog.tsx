import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Copy, Download, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react'
import { AppService } from '../bindings/mychat/desktop'
import { type Message } from '../bindings/mychat/desktop/models.js'
import { matrixMediaPreviewURL, matrixMediaURL, matrixMXCMediaURL } from './ChatMediaRenderer'
import { DialogSurface } from './DialogSurface'
import { ErrorNotice } from './ErrorNotice'
import { activeLocale } from './i18n'
import { mediaGalleryCategory } from './mediaGallery'
import { describeError } from './messages'
import { clampMediaPan, clampMediaZoom, MAX_MEDIA_ZOOM, MIN_MEDIA_ZOOM, stepMediaZoom, zoomAroundPointer, type MediaNavigation, type MediaPoint } from './mediaViewer'

type ViewState = { zoom: number; pan: MediaPoint }
type ZoomAction = 'in' | 'out' | 'reset'

const ORIGIN: MediaPoint = { x: 0, y: 0 }
const RESET_VIEW: ViewState = { zoom: MIN_MEDIA_ZOOM, pan: ORIGIN }
const WHEEL_ZOOM_SENSITIVITY = 0.01

export function mediaFilename(message: Message) {
  return message.body.trim() || 'matrix-attachment'
}

// Coordinates are relative to the viewport center, which is also the image's transform origin.
function pointerFromCenter(element: HTMLElement | null, clientX: number, clientY: number): MediaPoint {
  const rect = element?.getBoundingClientRect()
  if (!rect) return ORIGIN
  return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 }
}

function navigationForKey(key: string): MediaNavigation | null {
  switch (key) {
    case 'ArrowLeft': return 'previous'
    case 'ArrowRight': return 'next'
    case 'Home': return 'first'
    case 'End': return 'last'
    default: return null
  }
}

const PAN_STEP_PX = 40

function panStepForKey(key: string): MediaPoint | null {
  switch (key) {
    case 'ArrowLeft': return { x: PAN_STEP_PX, y: 0 }
    case 'ArrowRight': return { x: -PAN_STEP_PX, y: 0 }
    case 'ArrowUp': return { x: 0, y: PAN_STEP_PX }
    case 'ArrowDown': return { x: 0, y: -PAN_STEP_PX }
    default: return null
  }
}

function zoomShortcutForKey(key: string): ZoomAction | null {
  switch (key) {
    case '+': case '=': return 'in'
    case '-': return 'out'
    case '0': return 'reset'
    default: return null
  }
}

// Full-size media is tried first. Images fall back to the preview and then the direct mxc endpoint. Videos have no preview.
export function mediaViewerSources(roomID: string, message: Message) {
  const candidates = mediaGalleryCategory(message) === 'videos'
    ? [matrixMediaURL(roomID, message.id), matrixMXCMediaURL(message.mediaUri)]
    : [matrixMediaURL(roomID, message.id), matrixMediaPreviewURL(roomID, message.id), matrixMXCMediaURL(message.mediaUri)]
  return candidates.filter((candidate, index, all) => candidate && all.indexOf(candidate) === index)
}

function withReload(url: string, reload: number) {
  if (!url || reload === 0) return url
  return `${url}${url.includes('?') ? '&' : '?'}reload=${reload}`
}

export function SavedMediaPath({ path, onError }: { path: string; onError: (message: string) => void }) {
  const { t } = useTranslation()
  async function revealPath() {
    try {
      await AppService.RevealFile(path)
    } catch (revealError) {
      onError(describeError(revealError))
    }
  }

  return (
    <>
      {t('workspaceDialogTools.savedTo')}{' '}
      <button className="media-reveal" type="button" title={t('workspaceDialogTools.showInFileManager')} onClick={() => void revealPath()}>{path}</button>
    </>
  )
}

export function MediaViewerDialog({ roomID, message, onClose, onNavigate, position, canNavigatePrevious, canNavigateNext, singleKeyShortcuts = true, startTime = 0 }: {
  roomID: string
  message: Message
  onClose: () => void
  // Omitted when the viewer has no sequence to move through, so the arrow keys do nothing.
  onNavigate?: (target: MediaNavigation) => void
  // Optional 1-based position in the current timeline/gallery sequence.
  position?: { current: number; total: number }
  canNavigatePrevious?: boolean
  canNavigateNext?: boolean
  // Plain +, =, - and 0 zoom only when single-key shortcuts are enabled. Defaults to the preference default.
  singleKeyShortcuts?: boolean
  // Seconds into a video to start from, so playback can continue from an inline player.
  startTime?: number
}) {
  const { t } = useTranslation()
  const filename = mediaFilename(message)
  const isVideo = mediaGalleryCategory(message) === 'videos'
  const mediaNoun = t(isVideo ? 'workspaceDialogTools.video' : 'workspaceDialogTools.image')
  const showPrev = Boolean(onNavigate && (canNavigatePrevious ?? (position && position.current > 1)))
  const showNext = Boolean(onNavigate && (canNavigateNext ?? (position && position.current < position.total)))
  const senderLabel = message.senderName || message.sender || ''
  const dateLabel = message.timestamp > 0
    ? new Intl.DateTimeFormat(activeLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(message.timestamp))
    : ''
  const metaCaption = senderLabel && dateLabel
    ? t('uiPolish.mediaViewer.sentBy', { sender: senderLabel, date: dateLabel })
    : senderLabel || dateLabel
  const sources = mediaViewerSources(roomID, message)
  const [attempt, setAttempt] = useState(0)
  const [reload, setReload] = useState(0)
  const [failed, setFailed] = useState(false)
  const [view, setView] = useState<ViewState>(RESET_VIEW)
  const [panning, setPanning] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedPath, setSavedPath] = useState('')
  const [actionError, setActionError] = useState('')
  const [copyFeedback, setCopyFeedback] = useState('')
  const savingRef = useRef(false)
  const dragRef = useRef<{ pointerId: number; x: number; y: number; pan: MediaPoint } | null>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const src = withReload(sources[Math.min(attempt, Math.max(0, sources.length - 1))] ?? '', reload)

  useLayoutEffect(() => {
    setAttempt(0)
    setReload(0)
    setFailed(false)
    setView(RESET_VIEW)
    setSavedPath('')
    setActionError('')
    setCopyFeedback('')
  }, [roomID, message.id])

  // offsetWidth and clientWidth ignore transforms, so these stay at the fit size while zoomed.
  const measureViewer = useCallback(() => {
    const image = imageRef.current
    const wrap = wrapRef.current
    if (!image || !wrap) return null
    return {
      fit: { width: image.offsetWidth, height: image.offsetHeight },
      viewport: { width: wrap.clientWidth, height: wrap.clientHeight },
    }
  }, [])

  // Functional updates keep rapid wheel and gesture events from reading a stale zoom.
  const updateZoom = useCallback((nextZoom: (zoom: number) => number, pointer: MediaPoint = ORIGIN) => {
    const measured = measureViewer()
    setView((current) => {
      const zoom = clampMediaZoom(nextZoom(current.zoom))
      if (zoom === current.zoom) return current
      if (zoom === MIN_MEDIA_ZOOM) return RESET_VIEW
      const pan = measured
        ? clampMediaPan(zoomAroundPointer(current.pan, pointer, current.zoom, zoom), measured.fit, zoom, measured.viewport)
        : current.pan
      return { zoom, pan }
    })
  }, [measureViewer])

  const updatePan = useCallback((nextPan: (pan: MediaPoint) => MediaPoint) => {
    const measured = measureViewer()
    setView((current) => {
      if (current.zoom === MIN_MEDIA_ZOOM) return current
      const requested = nextPan(current.pan)
      const pan = measured
        ? clampMediaPan(requested, measured.fit, current.zoom, measured.viewport)
        : requested
      if (pan.x === current.pan.x && pan.y === current.pan.y) return current
      return { zoom: current.zoom, pan }
    })
  }, [measureViewer])

  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap || isVideo) return
    let pointer = ORIGIN
    let lastScale = 1

    function handleWheel(event: WheelEvent) {
      event.preventDefault()
      if (event.ctrlKey) {
        // Trackpad pinch arrives as ctrl+wheel in Chromium-based webviews.
        const pinchPointer = pointerFromCenter(wrap, event.clientX, event.clientY)
        updateZoom((zoom) => zoom * Math.exp(-event.deltaY * WHEEL_ZOOM_SENSITIVITY), pinchPointer)
        return
      }
      updatePan((pan) => ({ x: pan.x - event.deltaX, y: pan.y - event.deltaY }))
    }

    function trackPointer(event: PointerEvent) {
      pointer = pointerFromCenter(wrap, event.clientX, event.clientY)
    }

    function handleGestureStart(event: Event) {
      event.preventDefault()
      lastScale = 1
    }

    // WebKit reports the cumulative scale since gesturestart, so only the change since the last event is applied.
    function handleGestureChange(event: Event) {
      event.preventDefault()
      const scale = (event as Event & { scale?: number }).scale ?? lastScale
      const factor = scale / lastScale
      lastScale = scale
      updateZoom((zoom) => zoom * factor, pointer)
    }

    wrap.addEventListener('wheel', handleWheel, { passive: false })
    wrap.addEventListener('pointermove', trackPointer)
    wrap.addEventListener('gesturestart', handleGestureStart)
    wrap.addEventListener('gesturechange', handleGestureChange)
    return () => {
      wrap.removeEventListener('wheel', handleWheel)
      wrap.removeEventListener('pointermove', trackPointer)
      wrap.removeEventListener('gesturestart', handleGestureStart)
      wrap.removeEventListener('gesturechange', handleGestureChange)
    }
  }, [isVideo, updateZoom, updatePan])

  function handleMediaError() {
    if (attempt + 1 < sources.length) {
      setAttempt((current) => current + 1)
      return
    }
    setFailed(true)
  }

  function retryMedia() {
    setFailed(false)
    setAttempt(0)
    setReload((current) => current + 1)
  }

  function seekToStart(event: SyntheticEvent<HTMLVideoElement>) {
    if (startTime > 0) event.currentTarget.currentTime = startTime
  }

  async function saveFile() {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setActionError('')
    setSavedPath('')
    try {
      const path = await AppService.SaveMedia(message.mediaUri, filename)
      if (path) setSavedPath(path)
    } catch (saveError) {
      setActionError(describeError(saveError))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  async function copyImage() {
    setCopyFeedback('')
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
        throw new Error(t('workspaceDialogTools.imageCopyUnsupported'))
      }
      const image = new Image()
      image.src = src
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext('2d')
      if (!context) throw new Error(t('workspaceDialogTools.prepareImageCopy'))
      context.drawImage(image, 0, 0)
      const png = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error(t('workspaceDialogTools.encodeImageCopy'))), 'image/png')
      })
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      setCopyFeedback(t('workspaceDialogTools.imageCopied'))
    } catch (copyError) {
      setCopyFeedback(describeError(copyError))
    }
  }

  function applyZoomShortcut(action: ZoomAction) {
    if (action === 'reset') {
      updateZoom(() => MIN_MEDIA_ZOOM)
      return
    }
    const direction = action
    updateZoom((zoom) => stepMediaZoom(zoom, direction))
  }

  function handleCommandKey(event: KeyboardEvent<HTMLDivElement>) {
    const zoomAction = isVideo ? null : zoomShortcutForKey(event.key)
    if (zoomAction) {
      applyZoomShortcut(zoomAction)
      return true
    }
    if (event.shiftKey) return false
    if (event.key === 'c') {
      // A text selection, such as the filename, keeps the browser's native copy. Videos have no image to copy.
      if (isVideo || window.getSelection()?.toString()) return false
      void copyImage()
      return true
    }
    if (event.key === 's') {
      void saveFile()
      return true
    }
    return false
  }

  function handleViewerKey(event: KeyboardEvent<HTMLDivElement>) {
    // Checked before shift because '+' is shift+'=' on most layouts.
    const zoomAction = isVideo ? null : zoomShortcutForKey(event.key)
    if (zoomAction) {
      if (!singleKeyShortcuts) return false
      applyZoomShortcut(zoomAction)
      return true
    }
    if (event.shiftKey) {
      const step = panStepForKey(event.key)
      if (!step || view.zoom === MIN_MEDIA_ZOOM) return false
      updatePan((pan) => ({ x: pan.x + step.x, y: pan.y + step.y }))
      return true
    }
    const navigation = navigationForKey(event.key)
    if (navigation && onNavigate) {
      onNavigate(navigation)
      return true
    }
    return false
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey) return
    const handled = event.ctrlKey || event.metaKey ? handleCommandKey(event) : handleViewerKey(event)
    if (!handled) return
    event.preventDefault()
    event.stopPropagation()
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || failed || view.zoom === MIN_MEDIA_ZOOM) return
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, pan: view.pan }
    event.currentTarget.setPointerCapture(event.pointerId)
    setPanning(true)
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    updatePan(() => ({ x: drag.pan.x + event.clientX - drag.x, y: drag.pan.y + event.clientY - drag.y }))
  }

  function endPointerDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId !== event.pointerId) return
    dragRef.current = null
    setPanning(false)
  }

  // The rendered size stays fixed across zoom levels so pan limits remain valid; only the transform changes.
  return createPortal(
    <div className="media-viewer-scrim" role="presentation" onClick={onClose} onKeyDown={handleKeyDown}>
      <DialogSurface className="media-viewer" label={t('workspaceDialogTools.previewFilename', { filename })} onClose={onClose} onClick={(event) => event.stopPropagation()}>
        <header className="media-viewer-toolbar">
          <div className="media-viewer-heading">
            <strong title={filename}>{isVideo ? filename : (filename || t('workspace.dialogs.mediaImage'))}</strong>
            {metaCaption && <span className="media-viewer-caption">{metaCaption}</span>}
          </div>
          <div>
            {position && position.total > 0 && (
              <span className="media-viewer-position" aria-live="polite">{t('uiPolish.mediaViewer.position', { current: position.current, total: position.total })}</span>
            )}
            {!isVideo && <>
              <button className="icon-button" type="button" title={t('workspaceDialogTools.zoomOut')} aria-label={t('workspaceDialogTools.zoomOut')} disabled={view.zoom <= MIN_MEDIA_ZOOM} onClick={() => updateZoom((zoom) => stepMediaZoom(zoom, 'out'))}><ZoomOut size={15} /></button>
              <button className="media-viewer-zoom" type="button" title={t('workspaceDialogTools.resetZoom')} aria-label={t('workspaceDialogTools.resetZoom')} onClick={() => updateZoom(() => MIN_MEDIA_ZOOM)}>{Math.round(view.zoom * 100)}%</button>
              <button className="icon-button" type="button" title={t('workspaceDialogTools.zoomIn')} aria-label={t('workspaceDialogTools.zoomIn')} disabled={view.zoom >= MAX_MEDIA_ZOOM} onClick={() => updateZoom((zoom) => stepMediaZoom(zoom, 'in'))}><ZoomIn size={15} /></button>
              <button className="icon-button" type="button" title={t('workspaceDialogTools.copyImage')} aria-label={t('workspaceDialogTools.copyImage')} onClick={() => void copyImage()}><Copy size={14} /></button>
            </>}
            <button className="media-download" type="button" disabled={saving} onClick={() => void saveFile()}><Download size={14} />{t('workspaceDialogTools.download')}</button>
            <button className="icon-button" type="button" aria-label={t('workspaceDialogTools.closePreview', { media: mediaNoun })} title={t('workspaceDialogTools.closePreview', { media: mediaNoun })} onClick={onClose}><X size={15} /></button>
          </div>
        </header>
        {copyFeedback && <span className="media-viewer-feedback" role="status">{copyFeedback}</span>}
        {savedPath && <span className="media-viewer-feedback" role="status"><SavedMediaPath path={savedPath} onError={setActionError} /></span>}
        {actionError && <ErrorNotice message={actionError} onDismiss={() => setActionError('')} />}
        <div
          className={`media-viewer-image-wrap${view.zoom > MIN_MEDIA_ZOOM ? ' is-zoomed' : ''}${panning ? ' is-panning' : ''}`}
          ref={wrapRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endPointerDrag}
          onPointerCancel={endPointerDrag}
        >
          {onNavigate && (showPrev || showNext) && (
            <button
              className="media-viewer-nav is-prev"
              type="button"
              aria-label={t('uiPolish.mediaViewer.previous')}
              title={t('uiPolish.mediaViewer.previous')}
              disabled={!showPrev}
              onClick={() => onNavigate('previous')}
            >
              <ChevronLeft size={20} />
            </button>
          )}
          {failed || !src
            ? <div className="media-viewer-error">
              <ErrorNotice message={t(isVideo ? 'workspaceDialogTools.videoCouldNotPlay' : 'workspaceDialogTools.imageCouldNotLoad')} />
              <button className="media-load" type="button" onClick={retryMedia}><RotateCcw size={14} />{t('workspaceDialogTools.retryMedia', { media: mediaNoun })}</button>
            </div>
            : isVideo
              ? <video
                className="media-viewer-video"
                src={src}
                aria-label={filename}
                controls
                playsInline
                preload="metadata"
                onError={handleMediaError}
                onLoadedMetadata={seekToStart}
              />
              : <img
                className="media-viewer-image"
                ref={imageRef}
                src={src}
                alt={filename}
                draggable={false}
                onError={handleMediaError}
                onDoubleClick={(event) => updateZoom((zoom) => zoom > MIN_MEDIA_ZOOM ? MIN_MEDIA_ZOOM : 2, pointerFromCenter(wrapRef.current, event.clientX, event.clientY))}
                style={{ maxWidth: '100%', maxHeight: 'calc(100vh - 136px)', transform: `translate(${view.pan.x}px, ${view.pan.y}px) scale(${view.zoom})` }}
              />}
          {onNavigate && (showPrev || showNext) && (
            <button
              className="media-viewer-nav is-next"
              type="button"
              aria-label={t('uiPolish.mediaViewer.next')}
              title={t('uiPolish.mediaViewer.next')}
              disabled={!showNext}
              onClick={() => onNavigate('next')}
            >
              <ChevronRight size={20} />
            </button>
          )}
        </div>
        <footer className="media-viewer-hint">{t('uiPolish.mediaViewer.keyboardHint')}</footer>
      </DialogSurface>
    </div>,
    document.body,
  )
}
