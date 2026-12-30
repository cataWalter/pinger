package desktop

import (
	"context"
	"log"
	"mychat/logging"
	"mychat/notifications"
	"runtime"
	"sync"
	"sync/atomic"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// desktopShell holds the native window, tray, menu, and Dock state that Run wires to AppService.
type desktopShell struct {
	ctx             context.Context
	service         *AppService
	app             *application.App
	notifier        notifications.Notifier
	eventBatcher    *EventBatcher
	applicationIcon []byte
	window          *application.WebviewWindow
	tray            *application.SystemTray
	icons           trayIconVariants
	menus           *applicationMenus
	windowGeometry  *windowGeometryTracker
	trayHasUnread   atomic.Bool
	trayDarkMode    atomic.Bool
	needsReplyCount atomic.Int64
	counterMu       sync.Mutex
	lastNeedsReply  int
	lastUnread      int
}

func menuBarIconEnabledFrom(preferences map[string]any) bool {
	value, ok := preferences["window.menu_bar_icon"].(bool)
	return !ok || value
}

func (s *desktopShell) startsHidden(preferences map[string]any) bool {
	startMinimized, _ := preferences["window.start_minimized"].(bool)
	return startMinimized && menuBarIconEnabledFrom(preferences)
}

func (s *desktopShell) showMainWindow() {
	s.window.Show().Focus()
}

func (s *desktopShell) trayThemePreference() string {
	theme, _ := s.service.preferenceValues()["appearance.theme"].(string)
	return theme
}

func (s *desktopShell) setTrayIcon() {
	if runtime.GOOS == "darwin" {
		icon := s.icons.normal
		if s.trayHasUnread.Load() {
			icon = s.icons.unread
		}
		s.tray.SetTemplateIcon(icon)
		return
	}
	if s.trayDarkMode.Load() {
		if s.trayHasUnread.Load() {
			s.tray.SetIcon(s.icons.darkModeUnread)
		} else {
			s.tray.SetIcon(s.icons.darkMode)
		}
		return
	}
	if s.trayHasUnread.Load() {
		s.tray.SetIcon(s.icons.unread)
	} else {
		s.tray.SetIcon(s.icons.normal)
	}
}

func (s *desktopShell) setupTray(preferences map[string]any) {
	finishTray := logging.StartTiming("shell.setupTray")
	defer finishTray()
	switch runtime.GOOS {
	case "darwin":
		s.icons = macOSTrayIcons()
	case "linux":
		linuxIcons, iconErr := linuxTrayIcons()
		if iconErr != nil {
			log.Printf("prepare Linux tray icons: %v", iconErr)
			s.icons = trayIcons()
		} else {
			s.icons = linuxIcons
		}
	default:
		s.icons = trayIcons()
	}
	s.tray = s.app.SystemTray.New()
	theme, _ := preferences["appearance.theme"].(string)
	s.trayDarkMode.Store(trayIconUsesDarkVariant(theme, s.app.Env.IsDarkMode()))
	s.setTrayIcon()
	s.tray.SetTooltip("Pinger")
	s.app.Event.OnApplicationEvent(events.Common.ThemeChanged, func(event *application.ApplicationEvent) {
		if event.Context() == nil {
			return
		}
		s.trayDarkMode.Store(trayIconUsesDarkVariant(s.trayThemePreference(), event.Context().IsDarkMode()))
		s.setTrayIcon()
	})
	s.tray.OnClick(func() {
		if s.window.IsVisible() {
			s.window.Hide()
			return
		}
		s.showMainWindow()
	})
}

func (s *desktopShell) wireNotificationClicks() {
	if handler, ok := s.notifier.(notifications.ClickHandler); ok {
		handler.SetClickHandler(func(accountID, roomID string) {
			s.showMainWindow()
			s.app.Event.Emit(notificationOpenRoomName, map[string]string{"accountId": accountID, "roomId": roomID})
		})
	}
}

func (s *desktopShell) markAllRoomsRead() {
	go func() {
		if markErr := s.service.markAllRead(); markErr != nil && s.service.ctx.Err() == nil {
			log.Printf("mark all rooms as read: %v", markErr)
			s.app.Event.Emit(hostErrorEventName, map[string]string{"error": markErr.Error()})
		}
	}()
}

func (s *desktopShell) setupMenus(preferences map[string]any) {
	s.menus = newApplicationMenus(s.service, s.app, s.showMainWindow, s.markAllRoomsRead)
	s.tray.SetMenu(s.menus.trayMenu())
	if runtime.GOOS == "darwin" {
		s.app.Menu.SetApplicationMenu(s.menus.applicationMenu())
		s.menus.syncPreferences(preferences)
	}
}

func (s *desktopShell) emitHostError(hostErr error) {
	if hostErr != nil {
		s.app.Event.Emit(hostErrorEventName, map[string]string{"error": hostErr.Error()})
	}
}

// closeHidesToTray reports whether closing the window hides it to the tray. Minimizing is on unless
// the user turns it off, and it needs the menu bar icon because the tray is the only way back.
func closeHidesToTray(values map[string]any) bool {
	if minimizeToTray, ok := values["window.minimize_to_tray"].(bool); ok && !minimizeToTray {
		return false
	}
	menuBarIcon, ok := values["window.menu_bar_icon"].(bool)
	return !ok || menuBarIcon
}

func (s *desktopShell) wireWindowHooks(preferences map[string]any) {
	s.windowGeometry = newWindowGeometryTracker(preferences, func(encoded string) error {
		if s.service.sharedPreferences == nil {
			return nil
		}
		return s.service.sharedPreferences.SetGlobal(windowGeometryPreferenceKey, encoded)
	})
	captureDebounced := func(_ *application.WindowEvent) {
		s.windowGeometry.capture(s.window, false)
	}
	s.window.OnWindowEvent(events.Common.WindowDidResize, captureDebounced)
	s.window.OnWindowEvent(events.Common.WindowDidMove, captureDebounced)
	s.window.OnWindowEvent(events.Common.WindowMaximise, captureDebounced)
	s.window.OnWindowEvent(events.Common.WindowUnMaximise, captureDebounced)
	s.window.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
		s.windowGeometry.capture(s.window, true)
		values := s.service.preferenceValues()
		if quitOnClose, _ := values["window.quit_on_close"].(bool); quitOnClose {
			s.app.Quit()
			return
		}
		if closeHidesToTray(values) {
			event.Cancel()
			s.window.Hide()
		}
	})
	s.window.OnWindowEvent(events.Common.WindowFilesDropped, func(event *application.WindowEvent) {
		if event.Context() == nil {
			return
		}
		paths := append([]string(nil), event.Context().DroppedFiles()...)
		if len(paths) == 0 {
			return
		}
		go func() {
			files, stageErr := s.service.stagedDrops.Stage(paths)
			if len(files) > 0 {
				s.app.Event.Emit(droppedFilesEventName, map[string]any{"files": files})
			}
			s.emitHostError(stageErr)
		}()
	})
}
