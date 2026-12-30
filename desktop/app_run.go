package desktop

import (
	"context"
	"fmt"
	"io/fs"
	"log"
	"mychat/desktop/internal/imageengine"
	"mychat/logging"
	"mychat/notifications"
	"os"
	"path/filepath"
	"time"

	"github.com/wailsapp/wails/v3/pkg/services/dock"
)

func Run(assets fs.FS, applicationIcon []byte, dataDir, defaultDataDir, preferencesPath, mediaCacheRoot string) error {
	return run(assets, applicationIcon, dataDir, defaultDataDir, preferencesPath, mediaCacheRoot, nil)
}

func RunSmokeTest(assets fs.FS, applicationIcon []byte) error {
	dataDir, err := os.MkdirTemp("", "pinger-smoke-*")
	if err != nil {
		return fmt.Errorf("create smoke-test profile: %w", err)
	}
	defer os.RemoveAll(dataDir)
	return run(assets, applicationIcon, dataDir, dataDir, filepath.Join(dataDir, "preferences.json"), filepath.Join(dataDir, "media"), make(chan error, 1))
}

func run(assets fs.FS, applicationIcon []byte, dataDir, defaultDataDir, preferencesPath, mediaCacheRoot string, smokeSnapshot chan error) error {
	frontend, err := fs.Sub(assets, "frontend/dist")
	if err != nil {
		return fmt.Errorf("open embedded frontend assets: %w", err)
	}
	finishRestore := logging.StartTiming("applyPendingProfileRestore")
	if err = applyPendingProfileRestore(dataDir, mediaCacheRoot); err != nil {
		finishRestore()
		return fmt.Errorf("apply pending profile restore: %w", err)
	}
	finishRestore()
	finishPrefs := logging.StartTiming("openSharedPreferences")
	sharedPreferences, preferences, retiredOnlinePrefs, err := openSharedPreferences(dataDir, preferencesPath)
	finishPrefs()
	if err != nil {
		return err
	}

	ctx, cancel := context.WithCancel(context.Background())
	notifier := notifications.New()
	service := &AppService{dataDir: dataDir, defaultDataDir: defaultDataDir, sharedPreferences: sharedPreferences, notifier: notifier, dockService: dock.New(), ctx: ctx, cancel: cancel}
	service.smokeSnapshot = smokeSnapshot
	imageEngineRecordPath := imageengine.RecordPath(defaultDataDir)
	service.imageEngine.SetRecordPath(imageEngineRecordPath)
	finishAccounts := logging.StartTiming("service.initializeAccounts")
	if err = service.initializeAccounts(dataDir, mediaCacheRoot); err != nil {
		finishAccounts()
		cancel()
		_ = sharedPreferences.Close()
		return fmt.Errorf("initialize Matrix account: %w", err)
	}
	finishAccounts()
	shutdown := newShutdown(service, notifier)
	if err = finishPendingProfileRestore(dataDir, mediaCacheRoot); err != nil {
		shutdown()
		return fmt.Errorf("finish profile restore: %w", err)
	}
	if smokeSnapshot != nil {
		closeService := shutdown
		shutdown = func() {
			closeService()
			_ = os.RemoveAll(dataDir)
		}
	}
	finishPerf := logging.StartTiming("applyPerformancePreferences")
	service.applyPerformancePreferencesWithRelease(preferences, false)
	finishPerf()
	backdrop := windowBackdropFor(preferences)
	finishApp := logging.StartTiming("newApplication")
	app := newApplication(service, frontend, applicationIcon, shutdown, backdrop, windowsBrowserArgsFor(preferences))
	finishApp()

	// Run non-critical startup housekeeping off the window-creation path.
	service.workers.Add(1)
	go func() {
		defer service.workers.Done()
		finishCleanup := logging.StartTiming("background.startupHousekeeping")
		defer finishCleanup()
		if keyErr := removeOnlineAIKeys(retiredOnlinePrefs); keyErr != nil {
			log.Printf("could not remove online AI keys: %v", keyErr)
		}
		if preferencesPath != "" {
			if removeErr := os.Remove(filepath.Join(filepath.Dir(preferencesPath), "scheduled-jobs.json")); removeErr != nil && !os.IsNotExist(removeErr) {
				log.Printf("remove retired scheduled jobs: %v", removeErr)
			}
		}
		if cleanupErr := removeRetiredFeatureFiles(dataDir); cleanupErr != nil {
			log.Printf("could not remove data files for retired features: %v", cleanupErr)
		}
		if reapErr := imageengine.ReapOrphanedEngine(imageEngineRecordPath); reapErr != nil {
			log.Printf("reap orphaned image engine: %v", reapErr)
		}
	}()

	if smokeSnapshot != nil {
		newMainWindow(app, applicationIcon, false, backdrop, linuxWebviewGpuPolicyFor(preferences), nil)
		smokeResult := make(chan error, 1)
		go func() {
			timer := time.NewTimer(30 * time.Second)
			defer timer.Stop()
			select {
			case testErr := <-smokeSnapshot:
				if testErr == nil {
					fmt.Println("Pinger packaged native E2E passed")
					fmt.Println("Pinger packaged startup smoke passed")
				}
				smokeResult <- testErr
			case <-timer.C:
				err := fmt.Errorf("packaged native E2E did not complete")
				fmt.Fprintln(os.Stderr, err)
				smokeResult <- err
			case <-ctx.Done():
				smokeResult <- fmt.Errorf("application quit before the packaged native E2E completed")
			}
			if ctx.Err() == nil {
				app.Quit()
			}
		}()
		err = app.Run()
		shutdown()
		if err != nil {
			return err
		}
		return <-smokeResult
	}

	eventBatcher := NewEventBatcher(ctx, eventBatchFlushIntervalFor(preferences))
	eventBatcher.SetEmitter(func(eventName string, payload BatchedPayload) {
		app.Event.Emit(eventName, payload)
	})
	eventBatcher.Start(ctx)
	wireOpenHooks(service, app)
	startNotifier(ctx, notifier)
	wireLifecycleHooks(service, app, preferences)

	shell := &desktopShell{
		ctx:             ctx,
		service:         service,
		app:             app,
		notifier:        notifier,
		eventBatcher:    eventBatcher,
		applicationIcon: applicationIcon,
		lastUnread:      -1,
		lastNeedsReply:  -1,
	}
	finishShell := logging.StartTiming("shell.setup")
	shell.window = newMainWindow(app, applicationIcon, shell.startsHidden(preferences), backdrop, linuxWebviewGpuPolicyFor(preferences), preferences)
	shell.setupTray(preferences)
	shell.wireNotificationClicks()
	shell.setupMenus(preferences)
	shell.setupNeedsReplyCounter()
	shell.wireMenuCallbacks()
	shell.wireMenuBarAndDialogs(preferences)
	shell.wireWindowHooks(preferences)
	shell.wireEventPumps()
	finishShell()

	service.startSync()
	logging.MarkStartup("app.Run")

	err = app.Run()
	shutdown()
	if service.restartRequested.Load() {
		if restartErr := relaunch(); restartErr != nil {
			return fmt.Errorf("restart Pinger: %w", restartErr)
		}
	}
	return err
}
