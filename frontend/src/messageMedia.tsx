import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpRight, Copy, Download, FileText, Image as ImageIcon, Maximize2, Play, RotateCcw, Sparkles } from 'lucide-react'
import { AppService } from '../bindings/mychat/desktop'
import { type Message } from '../bindings/mychat/desktop/models.js'
import { AI_ACTION_SHORTCUTS } from './aiSettings'
import { i18n } from './i18n'
import { matrixMediaPreviewURL, matrixMediaURL, matrixMXCMediaURL } from './ChatMediaRenderer'
import { formatAudioTime, VoiceMessagePlayer } from './VoiceMessagePlayer'
import { MediaViewerDialog, mediaFilename, mediaViewerSources, SavedMediaPath } from './MediaViewerDialog'
import { observeMediaVisibility } from './avatar'
import { describeError } from './messages'
import { formatBytes } from './format'
import { primaryShiftShortcutLabel } from './actionMenu'
import { ErrorNotice } from './ErrorNotice'

function clampedAspectRatio(width: number, height: number, fallback?: string) {
  if (width > 0 && height > 0) {
    const ratio = Math.min(2.2, Math.max(0.55, width / height))
    return `${ratio.toFixed(4)}`
  }
  return fallback
}

// Delays before automatically retrying a failed image preview. Newly arrived media can be briefly unavailable.
const PREVIEW_RETRY_DELAYS_MS = [1500, 3000, 8000]

export function MessageMedia({ roomID, message, loadImageOnDemand = false, onAudioEnded, autoPlayNext, aiEnabled, chatLanguage = '', canUseDraft, onUseDraft, onOpenViewer }: {
  roomID: string
  message: Message
  loadImageOnDemand?: boolean
  onAudioEnded?: () => void
  autoPlayNext?: boolean
  aiEnabled: boolean
  // chatLanguage is the chat's ISO 639-1 code, used as a transcription hint. An empty value leaves the language to the model.
  chatLanguage?: string
  canUseDraft: boolean
  onUseDraft: (text: string) => void
  // onOpenViewer lets a host own the viewer so it can navigate between media. Without it, MessageMedia shows its own viewer.
  onOpenViewer?: (message: Message, startTime?: number) => void
}) {
  const [source, setSource] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [savedPath, setSavedPath] = useState('')
  const [transcription, setTranscription] = useState('')
  const [transcriptionLoading, setTranscriptionLoading] = useState(false)
  const [transcriptionError, setTranscriptionError] = useState('')
  const [transcriptCopyFeedback, setTranscriptCopyFeedback] = useState('')
  const [viewerOpen, setViewerOpen] = useState(false)
  const [viewerStartTime, setViewerStartTime] = useState(0)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [imageLoaded, setImageLoaded] = useState(false)
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null)
  const [nearViewport, setNearViewport] = useState(false)
  const [forceLoaded, setForceLoaded] = useState(false)
  const [previewRetries, setPreviewRetries] = useState(0)
  const [previewReload, setPreviewReload] = useState(0)
  const [previewRetrying, setPreviewRetrying] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const previewTimerRef = useRef(0)
  const attachmentRef = useRef<HTMLDivElement>(null)
  const sourceRef = useRef('')
  const mountedRef = useRef(false)
  const nearViewportRef = useRef(false)
  const loadingRef = useRef(false)
  const mimeType = message.mediaMime || 'application/octet-stream'
  const isImage = mimeType.startsWith('image/') || message.mediaType === 'm.image'
  const manualImage = isImage && loadImageOnDemand
  const isAudio = mimeType.startsWith('audio/') || message.mediaType === 'm.audio'
  const isVideo = !isAudio && mimeType.startsWith('video/')
  const filename = mediaFilename(message)
  const fileType = mimeType === 'application/pdf' ? 'PDF document' : mimeType.startsWith('text/') ? 'Text document' : 'File attachment'

  useLayoutEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      sourceRef.current = ''
      window.clearTimeout(previewTimerRef.current)
    }
  }, [])

  useLayoutEffect(() => {
    sourceRef.current = ''
    setForceLoaded(false)
    setNaturalSize(null)
    setImageLoaded(false)
    setError('')
    window.clearTimeout(previewTimerRef.current)
    setPreviewRetries(0)
    setPreviewRetrying(false)
    setPreviewFailed(false)
  }, [roomID, message.id])

  useLayoutEffect(() => {
    if (!isImage) return
    if (manualImage) {
      nearViewportRef.current = false
      setNearViewport(false)
      return
    }
    const attachment = attachmentRef.current
    if (!attachment) return
    return observeMediaVisibility(attachment, (isNearViewport) => {
      nearViewportRef.current = isNearViewport
      setNearViewport(isNearViewport)
    })
  }, [isImage, manualImage])

  useEffect(() => {
    if (nearViewport && forceLoaded) setForceLoaded(false)
  }, [nearViewport, forceLoaded])

  const prepareMediaRef = useRef(prepareMedia)
  prepareMediaRef.current = prepareMedia

  useLayoutEffect(() => {
    if (isImage && !manualImage && nearViewport && !sourceRef.current && !error) void prepareMediaRef.current()
  }, [isImage, manualImage, nearViewport, source, error, roomID, message.id])

  useEffect(() => {
    if (!isImage || viewerOpen || (!manualImage && (nearViewport || forceLoaded)) || !sourceRef.current) return
    sourceRef.current = ''
    setSource('')
    setImageLoaded(false)
    window.clearTimeout(previewTimerRef.current)
    setPreviewRetries(0)
    setPreviewRetrying(false)
    setPreviewFailed(false)
  }, [isImage, manualImage, nearViewport, forceLoaded, source, viewerOpen])
  const imageAspectRatio = clampedAspectRatio(message.mediaWidth || naturalSize?.width || 0, message.mediaHeight || naturalSize?.height || 0)
  const videoAspectRatio = clampedAspectRatio(message.mediaWidth, message.mediaHeight, '16 / 9')
  const videoDurationLabel = message.mediaDurationMs > 0 ? formatAudioTime(Math.floor(message.mediaDurationMs / 1000)) : ''

  const previewCandidates = source && isImage && !manualImage ? [
    matrixMediaPreviewURL(roomID, message.id),
    matrixMediaURL(roomID, message.id),
    matrixMXCMediaURL(message.mediaUri),
  ].filter((candidate, index, candidates) => candidate && candidates.indexOf(candidate) === index) : []
  const previewBase = previewCandidates[Math.min(previewRetries, previewCandidates.length - 1)] ?? ''
  const previewSrc = previewReload > 0
    ? `${previewBase}${previewBase.includes('?') ? '&' : '?'}reload=${previewReload}`
    : previewBase

  function handlePreviewError() {
    if (previewRetries >= PREVIEW_RETRY_DELAYS_MS.length) {
      setPreviewFailed(true)
      setError(i18n.t('workspace.errors.imageCouldNotLoad'))
      return
    }
    setPreviewRetrying(true)
    window.clearTimeout(previewTimerRef.current)
    previewTimerRef.current = window.setTimeout(() => {
      setPreviewRetrying(false)
      setPreviewRetries((retries) => retries + 1)
      setPreviewReload((reload) => reload + 1)
    }, PREVIEW_RETRY_DELAYS_MS[previewRetries])
  }

  function retryPreview() {
    setError('')
    setPreviewFailed(false)
    setPreviewRetries(0)
    setPreviewReload((reload) => reload + 1)
  }

  async function prepareMedia(force = false) {
    if (sourceRef.current) return sourceRef.current
    if (loadingRef.current) return ''
    loadingRef.current = true
    setLoading(true)
    setError('')
    try {
      const mediaURL = matrixMediaURL(roomID, message.id) || matrixMXCMediaURL(message.mediaUri)
      if (!mediaURL) throw new Error(i18n.t('workspace.errors.mediaMissingServerID'))
      if (!mountedRef.current || (!force && isImage && !nearViewportRef.current)) return ''
      if (force && isImage && !manualImage && !nearViewportRef.current) setForceLoaded(true)
      sourceRef.current = mediaURL
      setSource(mediaURL)
      return mediaURL
    } catch (mediaError) {
      setError(describeError(mediaError))
      return ''
    } finally {
      loadingRef.current = false
      setLoading(false)
    }
  }

  function showViewer(startTime = 0) {
    if (onOpenViewer) {
      onOpenViewer(message, startTime)
      return
    }
    setViewerStartTime(startTime)
    setViewerOpen(true)
  }

  async function openImage() {
    if (manualImage) {
      if (mediaViewerSources(roomID, message).length === 0) {
        setError(i18n.t('workspace.errors.mediaMissingServerID'))
        return
      }
      setError('')
    } else if (!(await prepareMedia(true))) {
      return
    }
    showViewer()
  }

  // The inline player pauses so the viewer can resume at the same position without overlapping audio.
  function openVideo() {
    const startTime = videoRef.current?.currentTime ?? 0
    videoRef.current?.pause()
    showViewer(startTime)
  }

  async function downloadFile() {
    if (loadingRef.current) return
    loadingRef.current = true
    setLoading(true)
    setError('')
    setSavedPath('')
    try {
      const path = await AppService.SaveMedia(message.mediaUri, filename)
      if (path) setSavedPath(path)
    } catch (downloadError) {
      setError(describeError(downloadError))
    } finally {
      loadingRef.current = false
      setLoading(false)
    }
  }

  function renderSavedFile() {
    return <SavedMediaPath path={savedPath} onError={setError} />
  }

  async function transcribeAudio() {
    if (!aiEnabled || transcriptionLoading) return
    setTranscriptionLoading(true)
    setTranscriptionError('')
    setTranscription('')
    setTranscriptCopyFeedback('')
    try {
      const result = (await AppService.AITranscribeMedia(message.mediaUri, filename, mimeType, chatLanguage)).trim()
      if (!result) throw new Error(i18n.t('workspace.errors.emptyTranscription'))
      if (mountedRef.current) setTranscription(result)
    } catch (transcriptionError) {
      if (mountedRef.current) setTranscriptionError(describeError(transcriptionError))
    } finally {
      if (mountedRef.current) setTranscriptionLoading(false)
    }
  }

  async function copyTranscript() {
    setTranscriptCopyFeedback('')
    try {
      if (!navigator.clipboard?.writeText) throw new Error(i18n.t('workspace.errors.clipboardUnavailable'))
      await navigator.clipboard.writeText(transcription)
      if (mountedRef.current) setTranscriptCopyFeedback('Transcript copied')
    } catch (copyError) {
      if (mountedRef.current) setTranscriptCopyFeedback(describeError(copyError))
    }
  }

  return (
    <div ref={attachmentRef} className={`message-attachment ${isAudio ? 'audio-attachment' : ''} ${isImage ? 'is-image' : ''} ${isVideo ? 'is-video' : ''}`}>
      {isAudio && <VoiceMessagePlayer key={message.id} label={filename} waveformKey={message.mediaUri} durationMs={message.mediaDurationMs} sizeBytes={message.mediaSize} source={source} autoPlay={autoPlayNext} lowSpec={loadImageOnDemand} onRequestSource={prepareMedia} onEnded={onAudioEnded} />}
      {isAudio && <div className="audio-attachment-footer">
        <button className="icon-button audio-download" type="button" title={loading ? 'Saving audio' : 'Download audio'} aria-label={loading ? `Saving ${filename}` : `Download ${filename}`} disabled={loading} onClick={() => void downloadFile()}>{loading ? <span className="loading-mark" /> : <Download size={15} />}</button>
      </div>}
      {isAudio && savedPath && <small className="audio-download-status" role="status">{renderSavedFile()}</small>}
      {isAudio && <div className="audio-transcription-controls">
        <button className="audio-transcribe-button" type="button" aria-label={transcriptionLoading ? 'Transcribing audio' : 'Transcribe with AI'} aria-keyshortcuts={`Control+Shift+${AI_ACTION_SHORTCUTS.transcribeAudio.key} Meta+Shift+${AI_ACTION_SHORTCUTS.transcribeAudio.key}`} title={`${aiEnabled ? 'Transcribe this audio with the local AI endpoint on this computer.' : 'Set a local AI endpoint in Settings > AI.'} (${primaryShiftShortcutLabel(AI_ACTION_SHORTCUTS.transcribeAudio.key)})`} disabled={!aiEnabled || transcriptionLoading} onClick={() => void transcribeAudio()}>
          {transcriptionLoading ? <span className="loading-mark" /> : <Sparkles size={14} />}
          {transcriptionLoading ? 'Transcribing…' : 'Transcribe with AI'}
          <kbd aria-hidden="true">{primaryShiftShortcutLabel(AI_ACTION_SHORTCUTS.transcribeAudio.key)}</kbd>
        </button>
        <small>{aiEnabled ? 'Audio is transcribed by the local AI endpoint on this computer.' : 'Set a local AI endpoint in Settings > AI to transcribe audio.'}</small>
      </div>}
      {transcriptionLoading && <p className="audio-transcription-status" role="status">Transcribing audio…</p>}
      {transcriptionError && <ErrorNotice message={transcriptionError} onDismiss={() => setTranscriptionError('')} />}
      {transcription && <section className="audio-transcript" aria-label="Audio transcript">
        <header className="audio-transcript-header">
          <strong>Transcript</strong>
          <div className="audio-transcript-actions">
            <button className="icon-button audio-transcript-copy" type="button" title="Copy transcript" aria-label="Copy transcript" onClick={() => void copyTranscript()}><Copy size={14} /></button>
            <button className="audio-transcript-draft" type="button" title={canUseDraft ? 'Put this transcript in the message composer' : 'Finish editing the current message first'} disabled={!canUseDraft} onClick={() => onUseDraft(transcription)}><ArrowUpRight size={13} />Use as draft</button>
          </div>
        </header>
        <p>{transcription}</p>
        {transcriptCopyFeedback && <span className="audio-transcript-feedback" role="status">{transcriptCopyFeedback}</span>}
      </section>}
      {manualImage && <button className="media-load" type="button" aria-label={`Open ${filename}`} onClick={() => void openImage()}>
        <ImageIcon size={15} aria-hidden="true" /> Open image
      </button>}
      {!source && isImage && !manualImage && (
        <button className="media-load media-placeholder-card" type="button" style={imageAspectRatio ? { aspectRatio: imageAspectRatio } : undefined} title={loading ? 'Loading media' : 'Load image'} disabled={loading} onClick={() => void prepareMedia(true)}>
          <span className="media-placeholder-icon" aria-hidden="true"><ImageIcon size={22} /></span>
          <strong className="media-placeholder-title">{loading ? 'Loading image…' : 'Preview image'}</strong>
          {message.mediaSize > 0 && <span className="media-placeholder-meta">{formatBytes(message.mediaSize)}</span>}
        </button>
      )}
      {!source && isVideo && (
        <button className="media-load media-video-poster" type="button" style={{ aspectRatio: videoAspectRatio }} aria-label={loading ? `Loading video ${filename}` : `Load video ${filename}`} title={loading ? 'Loading video' : `Play ${filename}`} disabled={loading} onClick={() => void prepareMedia()}>
          <span className="media-video-poster-scrim" aria-hidden="true" />
          <span className="media-video-play-badge" aria-hidden="true">
            {loading ? <span className="loading-mark" /> : <Play size={22} fill="currentColor" />}
          </span>
          <div className="media-video-poster-bar">
            <strong className="media-video-poster-title">{loading ? 'Loading video…' : filename}</strong>
            {(videoDurationLabel || message.mediaSize > 0) && (
              <span className="media-video-poster-meta">
                {[videoDurationLabel, message.mediaSize > 0 ? formatBytes(message.mediaSize) : ''].filter(Boolean).join(' · ')}
              </span>
            )}
          </div>
        </button>
      )}
      {error && <ErrorNotice message={error} onDismiss={() => setError('')} />}
      {source && isImage && !manualImage && <div className={`media-frame is-image${imageLoaded ? ' is-loaded' : ''}`} style={imageAspectRatio ? { aspectRatio: imageAspectRatio } : undefined}>
        {previewRetrying && <div className="media-status-card" role="status"><span className="loading-mark" />Retrying image…</div>}
        {previewFailed && <button className="media-load media-retry-card" type="button" onClick={retryPreview}><RotateCcw size={15} />Retry image</button>}
        {!previewRetrying && !previewFailed && <button className="media-preview-button" type="button" aria-label={`Open ${filename}`} title="Open image" onClick={() => void openImage()}>
          <img className="media-preview" src={previewSrc} alt={filename} onLoad={(event) => {
            const img = event.currentTarget
            if (img.naturalWidth > 0 && img.naturalHeight > 0) setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight })
            setImageLoaded(true)
          }} onError={handlePreviewError} />
        </button>}
        <div className={`media-toolbar${savedPath ? ' has-status' : ''}`}>
          <button className="media-download" type="button" title="Download image" aria-label={`Download ${filename}`} onClick={() => void downloadFile()}><Download size={13} />Save</button>
          {savedPath && <small className="media-download-status" role="status">{renderSavedFile()}</small>}
        </div>
      </div>}
      {source && isVideo && <div className="media-frame is-video">
        <video ref={videoRef} className="media-player" controls autoPlay playsInline preload="metadata" src={source} aria-label={filename} onError={() => setError(i18n.t('workspace.errors.videoCouldNotPlay'))} />
        <div className={`media-toolbar${savedPath ? ' has-status' : ''}`}>
          <button className="media-download media-open-viewer" type="button" title={`Open ${filename} in viewer`} aria-label={`Open video ${filename}`} onClick={openVideo}><Maximize2 size={13} />Open</button>
          <button className="media-download" type="button" title={`Download ${filename}`} aria-label={`Download ${filename}`} onClick={() => void downloadFile()}><Download size={13} />Save</button>
          {savedPath && <small className="media-download-status" role="status">{renderSavedFile()}</small>}
        </div>
      </div>}
      {!isImage && !isAudio && !isVideo && <div className="file-card">
        <span className="file-card-icon"><FileText size={17} /></span>
        <span className="file-card-copy"><strong title={filename}>{filename}</strong><small>{fileType}{message.mediaSize > 0 && ` · ${formatBytes(message.mediaSize)}`}</small>{savedPath && <small className="media-download-status" role="status">{renderSavedFile()}</small>}</span>
        <button className="icon-button" type="button" title={loading ? `Saving ${filename}` : `Download ${filename}`} aria-label={loading ? `Saving ${filename}` : `Download ${filename}`} disabled={loading} onClick={() => void downloadFile()}>{loading ? <span className="loading-mark" /> : <Download size={15} />}</button>
      </div>}
      {viewerOpen && <MediaViewerDialog roomID={roomID} message={message} startTime={viewerStartTime} onClose={() => setViewerOpen(false)} />}
    </div>
  )
}
