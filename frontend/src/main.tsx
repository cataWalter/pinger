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
import { markLiquidGlassWhenReady } from './nativeBackdrop'
import { AppService } from '../bindings/mychat/desktop'
import { restorePendingProfileWebStorage } from './profileWebStorage'

markLiquidGlassWhenReady()

async function startApplication() {
  const root = document.getElementById('root')
  if (!root) throw new Error('Pinger application root is missing')
  await restorePendingProfileWebStorage(window.localStorage, AppService)
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <ErrorBoundary title="Pinger hit an unexpected error">
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  )
}

void startApplication().catch((error: unknown) => {
  const detail = error instanceof Error ? error.message : String(error)
  const root = document.getElementById('root')
  if (root) root.textContent = `Could not restore profile browser storage: ${detail}`
  console.error('start Pinger frontend:', error)
})
