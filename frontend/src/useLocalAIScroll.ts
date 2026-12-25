import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { LocalAIChatMessage } from '../bindings/mychat/desktop/models.js'
import { observeScrollChildren, syncPinnedScroll } from './dom'
import type { LocalAIRun } from './localAIChatTypes'

type LocalAIScrollOptions = {
  chatId?: string | null
  hidden?: boolean
  shouldFollowRef: { current: boolean }
  messages: LocalAIChatMessage[]
  runView: LocalAIRun | null
}

// Keeps the transcript pinned to the latest message unless the user scrolls up.
export function useLocalAIScroll({ chatId = null, hidden = false, shouldFollowRef, messages, runView }: LocalAIScrollOptions) {
  const [showJump, setShowJump] = useState(false)
  const transcriptRef = useRef<HTMLDivElement>(null)
  const pinnedScrollTopRef = useRef<number | null>(null)

  const pinTranscriptToBottom = useCallback((transcript: HTMLDivElement) => {
    transcript.scrollTop = transcript.scrollHeight
    pinnedScrollTopRef.current = transcript.scrollTop
  }, [])

  useEffect(() => {
    setShowJump(false)
    pinnedScrollTopRef.current = null
  }, [chatId])

  useLayoutEffect(() => {
    const transcript = transcriptRef.current
    if (!hidden && transcript && shouldFollowRef.current) pinTranscriptToBottom(transcript)
  }, [chatId, hidden, messages, pinTranscriptToBottom, runView, shouldFollowRef])

  useLayoutEffect(() => {
    const transcript = transcriptRef.current
    if (hidden || !transcript) return
    return observeScrollChildren(transcript, () => {
      const current = transcriptRef.current
      if (current && shouldFollowRef.current) pinTranscriptToBottom(current)
    })
  }, [chatId, hidden, messages, pinTranscriptToBottom, shouldFollowRef])

  function handleTranscriptScroll() {
    const transcript = transcriptRef.current
    if (!transcript) return
    const atLatest = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48
    syncPinnedScroll(transcript, shouldFollowRef, pinnedScrollTopRef, atLatest)
    setShowJump(!atLatest)
  }

  function jumpToLatest() {
    const transcript = transcriptRef.current
    shouldFollowRef.current = true
    setShowJump(false)
    if (transcript) pinTranscriptToBottom(transcript)
  }

  return { transcriptRef, showJump, setShowJump, handleTranscriptScroll, jumpToLatest }
}
