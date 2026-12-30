import React from 'react'
import ReactDOM from 'react-dom/client'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/space-grotesk/400.css'
import '@fontsource/space-grotesk/500.css'
import '@fontsource/space-grotesk/600.css'
import './style.css'
import App from './App'
import { ErrorBoundary } from './ErrorBoundary'
import { loadDeferredLocales } from './i18n'
import { markLiquidGlassWhenReady } from './nativeBackdrop'
import { AppService } from '../bindings/mychat/desktop'
import { restorePendingProfileWebStorage } from './profileWebStorage'

markLiquidGlassWhenReady()

function scheduleDeferredLocales() {
  const load = () => { void loadDeferredLocales() }
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(load, { timeout: 2000 })
  } else {
    window.setTimeout(load, 0)
  }
}

async function startApplication() {
  const root = document.getElementById('root')
  if (!root) throw new Error('Pinger application root is missing')
  // Start loading the Matrix snapshot alongside profile storage restore so both
  // IPC calls overlap instead of waiting for React to mount first.
  const initialSnapshotPromise = AppService.Snapshot()
  // Attach a no-op handler immediately so an early rejection before mount is
  // not reported as an unhandled rejection; useWorkspaceEffects still awaits it.
  initialSnapshotPromise.catch(() => { })
  await restorePendingProfileWebStorage(window.localStorage, AppService)
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <ErrorBoundary title="Pinger hit an unexpected error">
        <App initialSnapshotPromise={initialSnapshotPromise} />
      </ErrorBoundary>
    </React.StrictMode>,
  )
  scheduleDeferredLocales()
}

void startApplication().catch((error: unknown) => {
  const detail = error instanceof Error ? error.message : String(error)
  const root = document.getElementById('root')
  if (root) root.textContent = `Could not restore profile browser storage: ${detail}`
  console.error('start Pinger frontend:', error)
})
