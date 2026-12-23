package desktop

import (
	"strings"
	"testing"
)

func TestNativeE2EFixtureCompletesAfterMessageSend(t *testing.T) {
	result := make(chan error, 1)
	service := &AppService{smokeSnapshot: result}

	snapshot, err := service.Snapshot()
	if err != nil {
		t.Fatalf("Snapshot() error = %v", err)
	}
	if !snapshot.LoggedIn || snapshot.Profile.DeviceID != nativeE2EDeviceID || len(snapshot.Rooms) < 2 {
		t.Fatalf("native fixture snapshot is incomplete: %+v", snapshot)
	}
	history, err := service.History(snapshot.Rooms[0].ID, 0)
	if err != nil {
		t.Fatalf("History() error = %v", err)
	}
	if len(history.Messages) != nativeE2EMessageCnt || !history.HasMore {
		t.Fatalf("native fixture history = %d messages, hasMore=%v", len(history.Messages), history.HasMore)
	}
	if err = service.SendMessage(snapshot.Rooms[0].ID, "Packaged native send"); err != nil {
		t.Fatalf("SendMessage() error = %v", err)
	}
	service.SetActiveRoom(nativeE2EMarker + "pass")
	if testErr := <-result; testErr != nil {
		t.Fatalf("native fixture completion error = %v", testErr)
	}
}

func TestNativeE2EFixtureReportsFrontendFailure(t *testing.T) {
	result := make(chan error, 1)
	service := &AppService{smokeSnapshot: result}
	service.nativeE2ESent.Store(true)
	service.SetActiveRoom(nativeE2EMarker + "fail:composer%20did%20not%20submit")
	if testErr := <-result; testErr == nil || !strings.Contains(testErr.Error(), "composer did not submit") {
		t.Fatalf("native fixture failure = %v", testErr)
	}
}

func TestNativeE2ECompletionIsSmokeOnly(t *testing.T) {
	service := &AppService{}
	if service.completeNativeE2E(nativeE2EMarker + "pass") {
		t.Fatal("production service accepted native E2E completion marker")
	}
	service = &AppService{smokeSnapshot: make(chan error, 1)}
	service.SetActiveRoom(nativeE2EMarker + "pass")
	if testErr := <-service.smokeSnapshot; testErr == nil || !strings.Contains(testErr.Error(), "did not reach the message service") {
		t.Fatalf("sendless completion error = %v", testErr)
	}
}
