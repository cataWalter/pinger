package matrix

import (
	"context"
	"errors"
	"fmt"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"os"
)

func (c *Client) StorageUsage() (databaseBytes, walBytes int64, err error) {
	databaseInfo, err := os.Stat(c.dbPath)
	if err != nil {
		return 0, 0, fmt.Errorf("stat Matrix database: %w", err)
	}
	databaseBytes = databaseInfo.Size()
	walInfo, err := os.Stat(c.dbPath + "-wal")
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return 0, 0, fmt.Errorf("stat Matrix database WAL: %w", err)
	}
	if err == nil {
		walBytes = walInfo.Size()
	}
	return databaseBytes, walBytes, nil
}

func (c *Client) OptimizeDatabase(ctx context.Context) error {
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return err
	}
	defer finish()
	if _, err = c.engine.DB.Exec(ctx, "VACUUM"); err != nil {
		return fmt.Errorf("optimize Matrix database: %w", err)
	}
	return nil
}

// ReleaseMemory drops ephemeral in-memory caches and asks SQLite to release unused page cache RAM.
func (c *Client) ReleaseMemory(ctx context.Context) {
	c.urlPreviews.clear()
	if c.diskCacheMode.Load() {
		c.trimMediaEncrypted(lowRAMMediaEncryptedEntries)
	}
	if c.engine == nil || c.engine.DB == nil {
		return
	}
	opCtx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return
	}
	defer finish()
	_, _ = c.engine.DB.Exec(opCtx, "PRAGMA shrink_memory")
}

// SetDiskCacheMode switches the Matrix client between normal RAM caching and HDD-first mode.
// When enabled, SQLite stores temporary tables on disk, disables mmap, caps page cache to 512 KiB,
// URL previews are cached on disk instead of RAM, and in-memory metadata caches are trimmed.
func (c *Client) SetDiskCacheMode(ctx context.Context, enabled bool) {
	c.diskCacheMode.Store(enabled)
	if enabled {
		c.urlPreviews.clear()
		c.trimMediaEncrypted(lowRAMMediaEncryptedEntries)
	}
	if c.engine == nil || c.engine.DB == nil {
		return
	}
	opCtx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return
	}
	defer finish()
	if enabled {
		_, _ = c.engine.DB.Exec(opCtx, "PRAGMA cache_size = -512")
		_, _ = c.engine.DB.Exec(opCtx, "PRAGMA temp_store = FILE")
		_, _ = c.engine.DB.Exec(opCtx, "PRAGMA mmap_size = 0")
		_, _ = c.engine.DB.Exec(opCtx, "PRAGMA shrink_memory")
		return
	}
	_, _ = c.engine.DB.Exec(opCtx, "PRAGMA cache_size = -2000")
	_, _ = c.engine.DB.Exec(opCtx, "PRAGMA temp_store = DEFAULT")
}

// DiskCacheMode reports whether HDD-first low-RAM caching is active.
func (c *Client) DiskCacheMode() bool {
	return c.diskCacheMode.Load()
}
