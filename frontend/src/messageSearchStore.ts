import { useSyncExternalStore, type FormEvent } from 'react'
import { AppService } from '../bindings/mychat/desktop'
import type { MessageSearchRequest, MessageSearchResult } from '../bindings/mychat/desktop/models.js'
import { describeError } from './appShared'
import { i18n } from './i18n'

export type MessageSearchSource = 'local' | 'homeserver'

export type MessageSearchSnapshot = {
  source: MessageSearchSource
  query: string
  roomID: string
  sender: string
  from: string
  to: string
  results: MessageSearchResult[]
  nextBatch: string
  status: string
  searching: boolean
}

export interface MessageSearchStore {
  getSnapshot: () => MessageSearchSnapshot
  subscribe: (listener: () => void) => () => void
  selectSource: (source: MessageSearchSource) => void
  setQuery: (query: string) => void
  setRoomID: (roomID: string) => void
  setSender: (sender: string) => void
  setFrom: (from: string) => void
  setTo: (to: string) => void
  reset: () => void
  resetResults: () => void
  submit: (event: FormEvent<HTMLFormElement>) => Promise<void>
  loadMore: () => Promise<void>
}

function searchResultStatus(count: number, nextBatch: string, source: MessageSearchSource) {
  if (count > 0) return i18n.t('workspace.search.resultsShown', { count })
  if (nextBatch) return i18n.t('workspace.search.noMatchesOnPage')
  return source === 'local' ? i18n.t('workspace.search.noLocalMatches') : i18n.t('workspace.search.noHomeserverMatches')
}

export function createMessageSearchStore(): MessageSearchStore {
  let state: MessageSearchSnapshot = {
    source: 'local',
    query: '',
    roomID: '',
    sender: '',
    from: '',
    to: '',
    results: [],
    nextBatch: '',
    status: '',
    searching: false,
  }
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) listener()
  }
  const update = (patch: Partial<MessageSearchSnapshot>) => {
    state = { ...state, ...patch }
    emit()
  }

  function buildRequest(nextBatch = ''): MessageSearchRequest | null {
    const query = state.query.trim()
    if (!query) return null
    if (state.from && state.to && state.from > state.to) {
      update({ status: i18n.t('workspace.search.invalidDateRange') })
      return null
    }
    const minTimestamp = state.from ? new Date(`${state.from}T00:00:00`).getTime() : 0
    const maxTimestamp = state.to ? new Date(`${state.to}T23:59:59.999`).getTime() : 0
    return {
      source: state.source,
      query,
      roomID: state.roomID,
      sender: state.sender.trim(),
      minTimestamp,
      maxTimestamp,
      limit: 50,
      nextBatch,
    }
  }

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    selectSource: (source) => {
      if (source === state.source) return
      update({ source, results: [], nextBatch: '', status: '' })
    },
    setQuery: (query) => {
      if (state.query === query) return
      update({ query })
    },
    setRoomID: (roomID) => {
      if (state.roomID === roomID) return
      update({ roomID })
    },
    setSender: (sender) => {
      if (state.sender === sender) return
      update({ sender })
    },
    setFrom: (from) => {
      if (state.from === from) return
      update({ from })
    },
    setTo: (to) => {
      if (state.to === to) return
      update({ to })
    },
    reset: () => {
      if (!state.query && state.results.length === 0 && !state.status && !state.nextBatch) return
      update({ query: '', results: [], nextBatch: '', status: '' })
    },
    resetResults: () => {
      if (state.results.length === 0 && !state.nextBatch) return
      update({ results: [], nextBatch: '' })
    },
    submit: async (event) => {
      event.preventDefault()
      const request = buildRequest()
      if (!request || state.searching) return
      const source = state.source
      update({ searching: true, status: '', results: [], nextBatch: '' })
      try {
        const found = await AppService.SearchMessages(request)
        const results = found.results ?? []
        update({
          results,
          nextBatch: found.nextBatch,
          status: searchResultStatus(results.length, found.nextBatch, source),
          searching: false,
        })
      } catch (searchError) {
        update({ results: [], status: describeError(searchError), searching: false })
      }
    },
    loadMore: async () => {
      const request = buildRequest(state.nextBatch)
      if (!request || !state.nextBatch || state.searching) return
      const source = state.source
      update({ searching: true, status: '' })
      try {
        const page = await AppService.SearchMessages(request)
        const nextResults = page.results ?? []
        const combined = [...state.results, ...nextResults]
        update({
          results: combined,
          nextBatch: page.nextBatch,
          status: searchResultStatus(combined.length, page.nextBatch, source),
          searching: false,
        })
      } catch (searchError) {
        update({ status: describeError(searchError), searching: false })
      }
    },
  }
}

export function useMessageSearchSnapshot(store: MessageSearchStore): MessageSearchSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}
