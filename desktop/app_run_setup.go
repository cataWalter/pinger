package desktop

import (
	"context"
	"fmt"
	"io/fs"
	"log"
	"mychat/logging"
	"mychat/notifications"
	sharedpreferences "mychat/preferences"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

func openSharedPreferences(dataDir, preferencesPath string) (*sharedpreferences.Store, map[string]any, map[string]any, error) {
	sharedPreferences, err := sharedpreferences.Open(filepath.Join(dataDir, "preferences.db"))
	if err != nil {
		return nil, nil, nil, fmt.Errorf("open shared preferences: %w", err)
	}
	if preferencesPath != "" {
		if _, importErr := sharedPreferences.ImportLegacy(preferencesPath, primaryAccountID); importErr != nil {
			log.Printf("could not import legacy preferences: %v", importErr)
		}
	}
	// Read the online endpoints before DeleteRetired removes them, so their keychain entries can still be found.
	preferenceValues, snapshotErr := sharedPreferences.Snapshot(primaryAccountID)
	if snapshotErr != nil {
		log.Printf("could not read preferences for online AI key cleanup: %v", snapshotErr)
		preferenceValues = map[string]any{}
	}
	retiredOnlinePrefs := map[string]any{}
	for _, key := range []string{aiOnlineEndpointPreference, aiOnlineFallbackServicesPreference} {
		if value, ok := preferenceValues[key]; ok {
			retiredOnlinePrefs[key] = value
		}
	}
	deleted, cleanupErr := sharedPreferences.DeleteRetired()
	if cleanupErr != nil {
		log.Printf("could not remove preferences for retired features: %v", cleanupErr)
	}
	if deleted > 0 {
		refreshed, refreshErr := sharedPreferences.Snapshot(primaryAccountID)
		if refreshErr != nil {
			log.Printf("could not reload preferences after retired cleanup: %v", refreshErr)
		} else {
			preferenceValues = refreshed
		}
	}
	return sharedPreferences, preferenceValues, retiredOnlinePrefs, nil
}

func newShutdown(service *AppService, notifier notifications.Notifier) func() {
	var shutdownOnce sync.Once
	return func() {
		shutdownOnce.Do(func() {
			service.close()
			if client := service.currentClient(); client != nil {
				client.Close()
			}
			if lifecycle, ok := notifier.(notifications.Lifecycle); ok {
				if closeErr := lifecycle.Close(); closeErr != nil {
					log.Printf("stop native notifications: %v", closeErr)
				}
			}
		})
	}
}

// darkThemeNames mirrors the dark entries in frontend/src/themes.ts. The native
// window follows the app theme; Wails applies MacAppearance only at window
// creation (alpha.41 has no runtime setter), so this is resolved at launch and
// the web content tracks later changes via data-theme-mode / color-scheme.
var darkThemeNames = map[string]bool{
	"Dark": true, "VS Code": true, "OLED black": true, "Dracula": true,
	"Midnight": true, "Slate": true, "Neon": true,
}

func windowAppearanceFor(preferences map[string]any, systemDark bool) application.MacAppearanceType {
	theme, _ := preferences["appearance.theme"].(string)
	switch theme {
	case "", "System default":
		if systemDark {
			return application.NSAppearanceNameDarkAqua
		}
		return application.NSAppearanceNameAqua
	}
	if darkThemeNames[theme] {
		return application.NSAppearanceNameDarkAqua
	}
	return application.NSAppearanceNameAqua
}

// windowBackdropFor picks the native macOS backdrop. Low-spec mode uses a plain window so macOS
// does not composite the glass layer behind the web view.
func windowBackdropFor(preferences map[string]any) application.MacBackdrop {
	if lowSpecModeEnabled(preferences) {
		return application.MacBackdropNormal
	}
	return macWindowBackdrop
}

// windowsBrowserArgsFor configures WebView2 switches for low-spec (GPU off) and low-RAM disk-cache
// modes. Chromium reads these switches once at startup, so a change takes effect after a restart.
func windowsBrowserArgsFor(preferences map[string]any) []string {
	lowSpec := lowSpecModeEnabled(preferences)
	diskCache := diskCacheModeEnabled(preferences)
	if !lowSpec && !diskCache {
		return nil
	}
	var args []string
	if lowSpec {
		args = append(args,
			"--disable-gpu",
			"--disable-gpu-compositing",
			"--disable-accelerated-2d-canvas",
			"--disable-accelerated-video-decode",
			"--disable-smooth-scrolling",
		)
	}
	args = append(args,
		"--disable-features=BackForwardCache",
		"--renderer-process-limit=1",
	)
	if diskCache {
		args = append(args,
			"--disk-cache-size=104857600",
			"--media-cache-size=104857600",
			"--js-flags=--max-old-space-size=192",
		)
	}
	return args
}

// linuxWebviewGpuPolicyFor turns off WebKitGTK hardware acceleration in low-spec mode, effective after a restart.
func linuxWebviewGpuPolicyFor(preferences map[string]any) application.WebviewGpuPolicy {
	if lowSpecModeEnabled(preferences) {
		return application.WebviewGpuPolicyNever
	}
	return application.WebviewGpuPolicyAlways
}

func newApplication(service *AppService, frontend fs.FS, applicationIcon []byte, shutdown func(), backdrop application.MacBackdrop, browserArgs []string) *application.App {
	staticAssets := application.AssetFileServerFS(frontend)
	mediaAssets := newMediaAssetHandler(service)
	webviewUserDataPath := ""
	if service.smokeSnapshot != nil {
		webviewUserDataPath = filepath.Join(service.dataDir, "webview")
	}
	services := []application.Service{
		application.NewService(service),
		application.NewService(NewLanguageTutorService(service)),
	}
	if service.dockService != nil {
		services = append(services, application.NewService(service.dockService))
	}

	app := application.New(application.Options{
		Name:        "Pinger",
		Description: "A Matrix desktop client",
		Icon:        applicationIcon,
		Flags: map[string]any{
			"macLiquidGlass": backdrop == application.MacBackdropLiquidGlass,
		},
		Services: services,
		Assets: application.AssetOptions{
			Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if strings.HasPrefix(r.URL.Path, mediaAssetPathPrefix) {
					mediaAssets.ServeHTTP(w, r)
					return
				}
				staticAssets.ServeHTTP(w, r)
			}),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: false,
		},
		Linux: application.LinuxOptions{
			ApplicationID: "fi.mau.pinger",
		},
		Windows: application.WindowsOptions{
			AdditionalBrowserArgs: browserArgs,
			WebviewUserDataPath:   webviewUserDataPath,
		},
		OnShutdown: shutdown,
	})
	if len(applicationIcon) > 0 {
		app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(_ *application.ApplicationEvent) {
			application.InvokeAsync(func() {
				app.SetIcon(applicationIcon)
			})
		})
	}
	return app
}

func wireOpenHooks(service *AppService, app *application.App) {
	service.openURL = func(url string) error {
		if runtime.GOOS != "darwin" {
			return app.Browser.OpenURL(url)
		}
		output, openErr := exec.Command("open", url).CombinedOutput()
		if openErr != nil {
			if detail := strings.TrimSpace(string(output)); detail != "" {
				return fmt.Errorf("open link: %w: %s", openErr, detail)
			}
			return fmt.Errorf("open link: %w", openErr)
		}
		return nil
	}
	service.revealFile = func(path string) error {
		switch runtime.GOOS {
		case "darwin":
			return exec.Command("open", "-R", path).Run()
		case "windows":
			return exec.Command("explorer", "/select,"+path).Start()
		default:
			return app.Browser.OpenURL((&url.URL{Scheme: "file", Path: filepath.Dir(path)}).String())
		}
	}
}

func startNotifier(ctx context.Context, notifier notifications.Notifier) {
	if lifecycle, ok := notifier.(notifications.Lifecycle); ok {
		if startErr := lifecycle.Start(ctx); startErr != nil && !runningOutsideMacAppBundle() {
			log.Printf("native notifications unavailable: %v", startErr)
		}
	}
}

// Wails notifications need a macOS app bundle, so a bare dev binary cannot start them.
func runningOutsideMacAppBundle() bool {
	if runtime.GOOS != "darwin" {
		return false
	}
	executable, err := os.Executable()
	return err == nil && !isMacAppBundlePath(executable)
}

func isMacAppBundlePath(executable string) bool {
	return strings.Contains(filepath.ToSlash(executable), ".app/Contents/MacOS/")
}

func wireLifecycleHooks(service *AppService, app *application.App, preferences map[string]any) {
	service.quit = app.Quit
	service.setAutostart = func(enabled bool) error {
		if enabled {
			return app.Autostart.Enable()
		}
		return app.Autostart.Disable()
	}
	launchAtStartup, _ := preferences["system.launch_at_startup"].(bool)
	go func() {
		finishAutostart := logging.StartTiming("service.setAutostart")
		if err := service.setAutostart(launchAtStartup); err != nil {
			log.Printf("apply launch at startup preference: %v", err)
		}
		finishAutostart()
	}()
}

func newMainWindow(app *application.App, applicationIcon []byte, hidden bool, backdrop application.MacBackdrop, gpuPolicy application.WebviewGpuPolicy, preferences map[string]any) *application.WebviewWindow {
	options := application.WebviewWindowOptions{
		Name:               "main",
		Title:              "Pinger",
		Width:              defaultMainWindowWidth,
		Height:             defaultMainWindowHeight,
		AlwaysOnTop:        false,
		MinWidth:           minMainWindowWidth,
		MinHeight:          minMainWindowHeight,
		URL:                "/",
		BackgroundColour:   application.NewRGB(238, 243, 239),
		EnableFileDrop:     true,
		UseApplicationMenu: true,
		Hidden:             hidden,
		Mac: application.MacWindow{
			WindowLevel: application.MacWindowLevelNormal,
			Backdrop:    backdrop,
			Appearance:  windowAppearanceFor(preferences, app.Env.IsDarkMode()),
			// Draw the content under a transparent title bar so the sidebar and chat header sit at the top edge.
			TitleBar: application.MacTitleBar{
				AppearsTransparent: true,
				HideTitle:          true,
				FullSizeContent:    true,
			},
		},
		Linux: application.LinuxWindow{
			Icon:             applicationIcon,
			WebviewGpuPolicy: gpuPolicy,
		},
	}
	applyWindowGeometryOptions(&options, preferences, screenWorkAreas(app))
	return app.Window.NewWithOptions(options)
}
