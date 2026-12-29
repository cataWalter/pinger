import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Loader2, Pause, Play } from 'lucide-react'
import { WAVEFORM_BARS, decodeWaveformPeaks, placeholderWaveform } from './audioWaveform'
import { decodeOggOpusToWavURL } from './audioFallback'
import { diskCacheModeEnabled } from './dom'
import { ErrorNotice } from './ErrorNotice'
import { i18n } from './i18n'

const PLAYBACK_RATES = [1, 1.5, 2]
const SEEK_STEP_SECONDS = 5
const WAVEFORM_DECODE_MAX_BYTES = 50 * 1024 * 1024
const MAX_CACHED_WAVEFORMS = 64
const MEDIA_ERR_SRC_NOT_SUPPORTED = 4
const waveformCache = new Map<string, number[]>()

export function clearWaveformCache() {
  waveformCache.clear()
}

export function formatAudioTime(seconds: number) {
  const totalSeconds = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const remainingSeconds = totalSeconds % 60
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`
  return `${minutes}:${String(remainingSeconds).padStart(2, '0')}`
}

function isUnsupportedSourceError(error: unknown) {
  return error instanceof DOMException && error.name === 'NotSupportedError'
}

async function startPlayback(player: HTMLAudioElement, decodedSource: () => Promise<string>, onFailure: (message: string) => void) {
  try {
    await player.play()
    return
  } catch (playError) {
    if (!isUnsupportedSourceError(playError)) {
      onFailure(playError instanceof Error ? playError.message : i18n.t('workspace.errors.audioPlaybackFailed'))
      return
    }
  }
  try {
    player.src = await decodedSource()
    await player.play()
  } catch {
    onFailure(i18n.t('workspace.errors.audioCouldNotPlay'))
  }
}

export function VoiceMessagePlayer({ label, waveformKey, durationMs, sizeBytes, source, autoPlay, lowSpec = false, onRequestSource, onEnded }: {
  label: string
  waveformKey: string
  durationMs: number
  sizeBytes: number
  source: string
  autoPlay?: boolean
  lowSpec?: boolean
  onRequestSource: () => Promise<string>
  onEnded?: () => void
}) {
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(Math.max(0, durationMs / 1000))
  const [rate, setRate] = useState(1)
  const [loading, setLoading] = useState(false)
  const [peaks, setPeaks] = useState<number[] | null>(null)
  const [playerError, setPlayerError] = useState('')
  const audioRef = useRef<HTMLAudioElement>(null)
  const pendingPlayRef = useRef(false)
  const autoPlayAttemptedRef = useRef(false)
  const requestAndPlayRef = useRef<() => void>(() => { })
  const scrubbingRef = useRef(false)
  const decodedSourceRef = useRef<{ source: string; url: Promise<string> } | null>(null)
  const placeholder = useMemo(() => placeholderWaveform(waveformKey || label, WAVEFORM_BARS), [waveformKey, label])
  const bars = peaks ?? placeholder
  const canSeek = source !== '' && duration > 0
  const playedBars = duration > 0 ? Math.round(Math.min(currentTime / duration, 1) * WAVEFORM_BARS) : 0

  useEffect(() => {
    if (!source || lowSpec) return
    const diskOnly = diskCacheModeEnabled()
    const cached = diskOnly ? undefined : waveformCache.get(waveformKey)
    if (cached) {
      setPeaks(cached)
      return
    }
    if (sizeBytes > WAVEFORM_DECODE_MAX_BYTES) return
    let cancelled = false
    void decodeWaveformPeaks(source, WAVEFORM_BARS).then((decoded) => {
      if (!decoded) return
      if (!diskCacheModeEnabled()) {
        waveformCache.set(waveformKey, decoded)
        if (waveformCache.size > MAX_CACHED_WAVEFORMS) {
          const oldest = waveformCache.keys().next().value
          if (oldest !== undefined) waveformCache.delete(oldest)
        }
      }
      if (!cancelled) setPeaks(decoded)
    })
    return () => {
      cancelled = true
    }
  }, [source, waveformKey, sizeBytes, lowSpec])

  useEffect(() => {
    const player = audioRef.current
    if (!player) return
    if (!source) {
      if (player.hasAttribute('src')) {
        player.removeAttribute('src')
        player.load()
      }
      return
    }
    if (player.getAttribute('src') !== source) player.src = source
  }, [source])

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = rate
  }, [rate, source])

  useEffect(() => {
    if (!autoPlay) {
      autoPlayAttemptedRef.current = false
      return
    }
    if (autoPlayAttemptedRef.current) return
    autoPlayAttemptedRef.current = true
    requestAndPlayRef.current()
  }, [autoPlay])

  useEffect(() => () => {
    void decodedSourceRef.current?.url.then((url) => URL.revokeObjectURL(url), () => undefined)
  }, [])

  function decodedSourceFor(source: string) {
    const cached = decodedSourceRef.current
    if (cached?.source === source) return cached.url
    const url = decodeOggOpusToWavURL(source)
    decodedSourceRef.current = { source, url }
    url.catch(() => {
      if (decodedSourceRef.current?.url === url) decodedSourceRef.current = null
    })
    return url
  }

  async function requestAndPlay() {
    if (pendingPlayRef.current) return
    pendingPlayRef.current = true
    setLoading(true)
    setPlayerError('')
    try {
      const url = source || await onRequestSource()
      if (!url || !audioRef.current) return
      if (audioRef.current.getAttribute('src') !== url) audioRef.current.src = url
      await startPlayback(audioRef.current, () => decodedSourceFor(url), setPlayerError)
    } catch (playError) {
      setPlayerError(playError instanceof Error ? playError.message : i18n.t('workspace.errors.audioPlaybackFailed'))
    } finally {
      pendingPlayRef.current = false
      setLoading(false)
    }
  }

  requestAndPlayRef.current = () => { void requestAndPlay() }

  async function togglePlayback() {
    if (!source) {
      void requestAndPlay()
      return
    }
    const player = audioRef.current
    if (!player) return
    if (!player.paused) {
      setPlayerError('')
      player.pause()
      return
    }
    if (player.ended) player.currentTime = 0
    setPlayerError('')
    await startPlayback(player, () => decodedSourceFor(source), setPlayerError)
  }

  function seekTo(seconds: number) {
    if (!canSeek) return
    const next = Math.min(Math.max(seconds, 0), duration)
    if (audioRef.current) audioRef.current.currentTime = next
    setCurrentTime(next)
  }

  function seekFromPointer(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width > 0) seekTo(((event.clientX - rect.left) / rect.width) * duration)
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!canSeek) return
    scrubbingRef.current = true
    event.currentTarget.setPointerCapture?.(event.pointerId)
    seekFromPointer(event)
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (scrubbingRef.current) seekFromPointer(event)
  }

  function endScrub(event: PointerEvent<HTMLDivElement>) {
    scrubbingRef.current = false
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  function handleWaveKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!canSeek) return
    const targets: Partial<Record<string, number>> = {
      ArrowLeft: currentTime - SEEK_STEP_SECONDS,
      ArrowRight: currentTime + SEEK_STEP_SECONDS,
      Home: 0,
      End: duration,
    }
    const target = targets[event.key]
    if (target === undefined) return
    event.preventDefault()
    seekTo(target)
  }

  function cycleRate() {
    setRate((current) => PLAYBACK_RATES[(PLAYBACK_RATES.indexOf(current) + 1) % PLAYBACK_RATES.length])
  }

  return (
    <div className="voice-player" role="group" aria-label={label} aria-busy={loading}>
      <div className="audio-player-bar">
        <button className="audio-play-button" type="button" aria-label={i18n.t(loading ? 'settingsLabels.voice.loading' : playing ? 'settingsLabels.voice.pause' : 'settingsLabels.voice.play')} aria-pressed={playing} title={i18n.t(loading ? 'settingsLabels.voice.loading' : playing ? 'settingsLabels.voice.pause' : 'settingsLabels.voice.play')} disabled={loading} onClick={() => void togglePlayback()}>
          {loading ? <Loader2 className="audio-loading-icon" size={15} /> : playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
        </button>
        <div
          className={peaks ? 'voice-waveform' : 'voice-waveform is-placeholder'}
          role="slider"
          tabIndex={canSeek ? 0 : -1}
          aria-label={i18n.t('settingsLabels.voice.seek', { label })}
          aria-disabled={!canSeek}
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={Math.min(currentTime, duration)}
          aria-valuetext={i18n.t('settingsLabels.voice.timeOf', { current: formatAudioTime(currentTime), total: formatAudioTime(duration) })}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endScrub}
          onPointerCancel={endScrub}
          onKeyDown={handleWaveKeyDown}
        >
          {bars.map((level, index) => (
            <span
              key={index}
              className={index < playedBars ? 'voice-waveform-bar is-played' : 'voice-waveform-bar'}
              style={{ height: `${Math.round(Math.max(level, 0.15) * 100)}%` }}
            />
          ))}
        </div>
        <span className="audio-time audio-clock">{formatAudioTime(currentTime)} / {formatAudioTime(duration)}</span>
        <button className="voice-speed" type="button" aria-label={i18n.t('settingsLabels.voice.speedLabel', { rate })} aria-live="polite" title={i18n.t('settingsLabels.voice.speedTitle')} onClick={cycleRate}>{rate}x</button>
      </div>
      <audio
        ref={audioRef}
        className="audio-playback"
        preload={lowSpec ? 'none' : 'metadata'}
        aria-hidden="true"
        tabIndex={-1}
        onLoadedMetadata={(event) => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false)
          setCurrentTime(0)
          onEnded?.()
        }}
        onError={(event) => {
          // Unsupported sources are retried as a decoded copy when playback starts.
          if (event.currentTarget.error?.code !== MEDIA_ERR_SRC_NOT_SUPPORTED) setPlayerError(i18n.t('workspace.errors.audioCouldNotPlay'))
        }}
      />
      {playerError && <ErrorNotice message={playerError} onDismiss={() => setPlayerError('')} />}
    </div>
  )
}
