import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldAlert } from 'lucide-react'
import { AppService } from '../bindings/mychat/desktop'
import type { Snapshot } from '../bindings/mychat/desktop/models.js'
import { BootScreen, DeviceVerificationScreen, SignInScreen } from './AuthScreens'
import { ErrorBoundary } from './ErrorBoundary'
import { SettingsProvider } from './SettingsContext'
import { accentCssVariables } from './accent'
import { SYSTEM_THEME_NAME, themeCssVariables, themeModeForPreference } from './themes'
import { rememberStartupThemeName, startupThemeName } from './startupTheme'
import { describeError, preferenceBoolean, preferenceString } from './appShared'
import { MAX_CACHED_AVATARS_DISK_CACHE, MAX_CACHED_AVATARS_LOW_SPEC, MAX_MISSING_AVATARS_DISK_CACHE } from './appConstants'
import { trimAvatarCache, trimMissingAvatarCache } from './avatar'
import { clearParkedChatTranslations } from './chatTranslationStash'
import { recordStartupDiskCacheMode, recordStartupLowSpecMode, resetStartupDiskCacheMode, resetStartupLowSpecMode } from './dom'
import { clearLinkPreviewCache } from './LinkPreview'
import { DISK_CACHE_PREFERENCE, LOW_SPEC_PREFERENCE } from './preferences'
import { clearWaveformCache } from './VoiceMessagePlayer'
import { useSidebarWidth } from './sidebarWidth'
import { useAppStateChain } from './appStateChain'
import type { AppState } from './appState'
import { AppDomainProviders } from './AppDomainContexts'
import { AppSidebar } from './AppSidebar'
import { ConversationHeader } from './ConversationHeader'
import { ConversationWorkspace } from './ConversationWorkspace'
import { AppDialogs } from './AppDialogs'
import { useNativePackagedE2E } from './nativeE2E'

function AppBody({ initialSnapshotPromise }: { initialSnapshotPromise?: Promise<Snapshot> }) {
  const { t } = useTranslation()
  const appChain = useAppStateChain(initialSnapshotPromise)
  const { accentPalette, appZoom, busy, error, handleApplicationKeyDown, homeserver, localAIChatId, mobilePane, password, preferences, recoveryKey, safeBubbleColor, selectedRoomID, setBusy, setError, setHomeserver, setPassword, setRecoveryKey, setSnapshot, setUsername, snapshot, submitLogin, submitVerification, systemPrefersDark, themeChoice, username } = appChain
  const [verificationDismissed, setVerificationDismissed] = useState(false)
  useNativePackagedE2E(snapshot)

  useEffect(() => {
    if (!snapshot?.needsVerification || !snapshot.loggedIn) {
      setVerificationDismissed(false)
    }
  }, [snapshot?.loggedIn, snapshot?.needsVerification])

  const lowSpecMode = preferenceBoolean(preferences, LOW_SPEC_PREFERENCE)
  const diskCacheMode = preferenceBoolean(preferences, DISK_CACHE_PREFERENCE)
  useLayoutEffect(() => {
    if (snapshot) {
      recordStartupLowSpecMode(lowSpecMode)
      recordStartupDiskCacheMode(diskCacheMode)
    }
    document.documentElement.dataset.lowSpec = String(lowSpecMode)
    document.documentElement.dataset.diskCache = String(diskCacheMode)
    if (diskCacheMode) {
      clearLinkPreviewCache()
      clearWaveformCache()
      clearParkedChatTranslations()
      trimAvatarCache(MAX_CACHED_AVATARS_DISK_CACHE)
      trimMissingAvatarCache(MAX_MISSING_AVATARS_DISK_CACHE)
    } else if (lowSpecMode) {
      clearLinkPreviewCache()
      clearWaveformCache()
      trimAvatarCache(MAX_CACHED_AVATARS_LOW_SPEC)
    }
    return () => {
      delete document.documentElement.dataset.lowSpec
      delete document.documentElement.dataset.diskCache
    }
  }, [diskCacheMode, lowSpecMode, snapshot])

  useEffect(() => () => {
    resetStartupLowSpecMode()
    resetStartupDiskCacheMode()
  }, [])

  useEffect(() => {
    document.documentElement.style.fontSize = `${appZoom}%`
    return () => {
      document.documentElement.style.fontSize = ''
    }
  }, [appZoom])

  const [sidebarWidth, setSidebarWidth] = useSidebarWidth()
  const themePreference = preferenceString(preferences, 'appearance.theme', snapshot ? SYSTEM_THEME_NAME : startupThemeName())
  const themeMode = themeModeForPreference(themePreference, systemPrefersDark)
  useEffect(() => {
    if (snapshot) rememberStartupThemeName(themePreference)
  }, [snapshot, themePreference])
  const themeVariables = useMemo<Record<string, string>>(() => ({
    '--own-bubble': safeBubbleColor,
    ...accentCssVariables(accentPalette),
    ...themeCssVariables(themeChoice, accentPalette, safeBubbleColor),
  }), [accentPalette, safeBubbleColor, themeChoice])
  const shellStyle = useMemo(() => ({
    '--app-scale': String(appZoom / 100),
    '--sidebar-width': sidebarWidth === null ? undefined : `${sidebarWidth}px`,
    ...themeVariables,
  } as React.CSSProperties), [appZoom, sidebarWidth, themeVariables])

  // The startup, sign-in, and error screens are outside the app shell, so the page gets the theme too.
  useLayoutEffect(() => {
    const root = document.documentElement
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    const prev = meta?.content ?? null
    for (const [name, value] of Object.entries(themeVariables)) root.style.setProperty(name, value)
    root.dataset.themeMode = themeMode
    if (meta) meta.content = themeVariables['--canvas']
    return () => {
      for (const name of Object.keys(themeVariables)) root.style.removeProperty(name)
      delete root.dataset.themeMode
      if (meta && prev !== null) meta.content = prev
    }
  }, [themeMode, themeVariables])

  if (!snapshot) return <BootScreen error={error} />

  if (!snapshot.loggedIn) {
    return (
      <SignInScreen
        homeserver={homeserver}
        setHomeserver={setHomeserver}
        username={username}
        setUsername={setUsername}
        password={password}
        setPassword={setPassword}
        error={error}
        setError={setError}
        busy={busy}
        onSubmit={submitLogin}
      />
    )
  }

  if (snapshot.needsVerification && !verificationDismissed) {
    return (
      <DeviceVerificationScreen
        recoveryKey={recoveryKey}
        setRecoveryKey={setRecoveryKey}
        error={error}
        busy={busy}
        verification={snapshot.verification}
        onSubmit={submitVerification}
        onVerifyWithDevice={() => {
          setError('')
          setBusy(true)
          void AppService.StartSessionVerification()
            .catch((verifyError: unknown) => setError(describeError(verifyError)))
            .finally(() => setBusy(false))
        }}
        onContinueUnverified={() => {
          setError('')
          setVerificationDismissed(true)
        }}
        onLogout={() => {
          setError('')
          setBusy(true)
          void AppService.Logout()
            .then(() => AppService.Snapshot())
            .then((nextState) => {
              setVerificationDismissed(false)
              setSnapshot(nextState)
            })
            .catch((logoutError: unknown) => setError(describeError(logoutError)))
            .finally(() => setBusy(false))
        }}
      />
    )
  }

  const appState: AppState = { ...appChain, snapshot }

  return (
    <AppDomainProviders app={appState}>
      <main
        className="app-shell"
        onKeyDown={handleApplicationKeyDown}
        data-file-drop-target=""
        data-theme={themeChoice}
        data-ui="desktop"
        data-platform={/Mac|iPhone|iPad/.test(navigator.platform) ? 'macos' : 'other'}
        data-theme-mode={themeMode}
        data-mobile-pane={mobilePane}
        data-content-blur={preferenceBoolean(preferences, 'privacy.incognito')}
        data-message-animations={!lowSpecMode && preferenceBoolean(preferences, 'appearance.message_animations', true)}
        data-font-size={preferenceString(preferences, 'appearance.font_size', 'Medium').toLowerCase()}
        data-wallpaper={lowSpecMode ? 'none' : preferenceString(preferences, 'appearance.chat_wallpaper', 'None').toLowerCase()}
        data-room-previews={preferenceBoolean(preferences, 'sidebar.show_previews', true)}
        data-unread-counts={preferenceBoolean(preferences, 'sidebar.show_unread_counts', true)}
        data-compact-chat-list={preferenceBoolean(preferences, 'sidebar.compact_chat_list')}
        data-pointer-cursor={preferenceBoolean(preferences, 'appearance.pointer_cursor', true)}
        data-balanced-text={!lowSpecMode && preferenceBoolean(preferences, 'appearance.balanced_text')}
        data-zoom={String(appZoom)}
        style={shellStyle}
      >
        <ErrorBoundary compact title={t('boundary.sidebarTitle')}>
          <AppSidebar
            sidebarWidth={sidebarWidth}
            onSidebarWidthChange={setSidebarWidth}
          />
        </ErrorBoundary>
        <section className="conversation" aria-label={t('boundary.conversationLabel')}>
          {snapshot.needsVerification && (
            <div className="unverified-device-banner" role="status">
              <ShieldAlert size={15} aria-hidden="true" />
              <span>{t('auth.unverifiedBanner')}</span>
              <button className="secondary-button" type="button" onClick={() => setVerificationDismissed(false)}>
                {t('auth.verifyNow')}
              </button>
            </div>
          )}
          <ConversationHeader />
          <ErrorBoundary compact title={t('boundary.conversationTitle')} resetKey={`${selectedRoomID}:${localAIChatId}`}>
            <ConversationWorkspace />
          </ErrorBoundary>
        </section>
        <ErrorBoundary compact title={t('boundary.dialogTitle')}>
          <AppDialogs />
        </ErrorBoundary>
      </main>
    </AppDomainProviders>
  )
}

function App({ initialSnapshotPromise }: { initialSnapshotPromise?: Promise<Snapshot> }) {
  return (
    <SettingsProvider>
      <AppBody initialSnapshotPromise={initialSnapshotPromise} />
    </SettingsProvider>
  )
}

export default App
