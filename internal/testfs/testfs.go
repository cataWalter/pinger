package testfs

import (
	"os"
	"testing"
)

func TempDir(test testing.TB) string {
	test.Helper()
	if os.Getenv("PINGER_DISK_TESTS") != "1" {
		test.Skip("filesystem fixture disabled; set PINGER_DISK_TESTS=1 to enable")
	}
	return test.TempDir()
}
