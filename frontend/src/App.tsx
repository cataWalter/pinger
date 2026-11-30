import { useEffect, useLayoutEffect, useMemo } from 'react'
import { BootScreen, DeviceVerificationScreen, SignInScreen } from './AuthScreens'
import { SettingsProvider } from './SettingsContext'
import { accentCssVariables } from './accent'
import { SYSTEM_THEME_NAME, themeCssVariables, themeModeForPreference } from './themes'
import { preferenceBoolean, preferenceString } from './appShared'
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

function AppBody() {
  const appChain = useAppStateChain()
  const { accentPalette, appZoom, busy, error, handleApplicationKeyDown, homeserver, mobilePane, password, preferences, recoveryKey, safeBubbleColor, setError, setHomeserver, setPassword, setRecoveryKey, setUsername, snapshot, submitLogin, submitVerification, systemPrefersDark, themeChoice, username } = appChain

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
  const shellStyle = useMemo(() => ({
    '--own-bubble': safeBubbleColor,
    '--app-scale': String(appZoom / 100),
    '--sidebar-width': sidebarWidth === null ? undefined : `${sidebarWidth}px`,
    ...accentCssVariables(accentPalette),
    ...themeCssVariables(themeChoice, accentPalette, safeBubbleColor),
  } as React.CSSProperties), [accentPalette, appZoom, safeBubbleColor, sidebarWidth, themeChoice])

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

  if (snapshot.needsVerification) {
    return (
      <DeviceVerificationScreen
        recoveryKey={recoveryKey}
        setRecoveryKey={setRecoveryKey}
        error={error}
        busy={busy}
        onSubmit={submitVerification}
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
        data-theme-mode={themeModeForPreference(preferenceString(preferences, 'appearance.theme', SYSTEM_THEME_NAME), systemPrefersDark)}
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
        <AppSidebar
          sidebarWidth={sidebarWidth}
          onSidebarWidthChange={setSidebarWidth}
        />
        <section className="conversation" aria-label="Conversation">
          <ConversationHeader />
          <ConversationWorkspace />
        </section>
        <AppDialogs />
      </main>
    </AppDomainProviders>
  )
}

function App() {
  return (
    <SettingsProvider>
      <AppBody />
    </SettingsProvider>
  )
}

export default App
