package desktop

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"mychat/matrix"
	"os"
	"path/filepath"
	"strings"
)

// Files and directories written by the older multi-account layout.
const (
	legacyAccountsFileName    = "accounts.json"
	legacyAccountsDirName     = "accounts"
	promotedAccountPrefix     = "migrated-"
	promotionMarkerName       = ".promoting"
	legacyPromotionNamePrefix = "legacy-account-promote-"
)

// primaryMatrixFiles lists the files that make up the primary account's Matrix database and key.
var primaryMatrixFiles = []string{"matrix.db", "matrix.db-wal", "matrix.db-shm", "matrix.db-journal", "crypto.key", "crypto.key.ref"}

// AccountCleanupPending reports whether removing the data of other accounts failed and will be retried.
func (s *AppService) AccountCleanupPending() bool {
	return s.accountCleanupPending.Load()
}

// RetryAccountCleanup repeats the legacy account migration after a failed attempt and reports whether cleanup is still pending.
func (s *AppService) RetryAccountCleanup() bool {
	if !s.AccountCleanupPending() {
		return false
	}
	s.accountMu.RLock()
	dataDir, mediaCacheRoot := s.dataDir, s.mediaCacheRoot
	s.accountMu.RUnlock()
	if dataDir != "" {
		if err := s.migrateLegacyAccounts(dataDir, mediaCacheRoot); err != nil {
			log.Printf("retry legacy account migration: %v", err)
		}
	}
	return s.AccountCleanupPending()
}

// migrateLegacyAccounts converts the older multi-account layout into the single-account one, where the primary
// database and key sit at dataDir's root. It does nothing when no legacy layout exists, and it can safely be run
// again after an interrupted attempt.
func (s *AppService) migrateLegacyAccounts(dataDir, mediaCacheRoot string) error {
	s.accountCleanupMu.Lock()
	defer s.accountCleanupMu.Unlock()
	survivorID, legacy, err := resolveLegacyAccount(dataDir)
	if err != nil {
		return err
	}
	if !legacy {
		s.accountCleanupPending.Store(false)
		return nil
	}
	if survivorID != primaryAccountID {
		if err := s.promoteLegacyAccount(dataDir, mediaCacheRoot, survivorID); err != nil {
			return err
		}
		s.accountCleanupPending.Store(false)
		return nil
	}
	// A failure here does not block startup. accounts.json stays until everything succeeds, so the next start retries.
	cleanupErr := s.removeLegacySecondaryData(dataDir, mediaCacheRoot)
	if cleanupErr != nil {
		log.Printf("could not finish removing data of other accounts; it will be retried: %v", cleanupErr)
	}
	s.accountCleanupPending.Store(cleanupErr != nil)
	return nil
}

// resolveLegacyAccount returns the account whose data should survive. legacy reports whether any legacy layout is present.
func resolveLegacyAccount(dataDir string) (survivorID string, legacy bool, err error) {
	promoted, err := interruptedPromotions(dataDir)
	if err != nil {
		return "", false, err
	}
	if len(promoted) > 1 {
		return "", false, fmt.Errorf("found %d interrupted account promotions; expected at most one", len(promoted))
	}
	if len(promoted) == 1 {
		// The directory was already moved aside, so accounts/ no longer holds this account's database.
		return promoted[0], true, nil
	}
	registryRaw, err := os.ReadFile(filepath.Clean(filepath.Join(dataDir, legacyAccountsFileName)))
	hasRegistry := err == nil
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return "", false, fmt.Errorf("read legacy accounts: %w", err)
	}
	hasAccountsDir, err := pathExists(filepath.Join(dataDir, legacyAccountsDirName))
	if err != nil {
		return "", false, err
	}
	if !hasRegistry && !hasAccountsDir {
		return "", false, nil
	}
	candidate := primaryAccountID
	if hasRegistry {
		var registry struct {
			ActiveAccountID string `json:"activeAccountId"`
		}
		if err := json.Unmarshal(registryRaw, &registry); err != nil {
			return "", false, fmt.Errorf("decode legacy accounts: %w", err)
		}
		if validAccountID(registry.ActiveAccountID) {
			candidate = registry.ActiveAccountID
		}
	}
	if candidate == primaryAccountID {
		return primaryAccountID, true, nil
	}
	// The secondary account wins only when its database exists. Otherwise the primary database is kept.
	hasDatabase, err := pathExists(filepath.Join(dataDir, legacyAccountsDirName, candidate, "matrix.db"))
	if err != nil {
		return "", false, err
	}
	if !hasDatabase {
		return primaryAccountID, true, nil
	}
	return candidate, true, nil
}

// interruptedPromotions lists the account IDs whose directories were moved aside by a promotion that did not finish.
func interruptedPromotions(dataDir string) ([]string, error) {
	entries, err := os.ReadDir(dataDir)
	if err != nil {
		return nil, fmt.Errorf("read data directory: %w", err)
	}
	var ids []string
	for _, entry := range entries {
		id, found := strings.CutPrefix(entry.Name(), promotedAccountPrefix)
		if found && entry.IsDir() && validAccountID(id) {
			ids = append(ids, id)
		}
	}
	return ids, nil
}

// removeLegacySecondaryData deletes the preferences, databases, keys, and cached media of every account except the primary one.
func (s *AppService) removeLegacySecondaryData(dataDir, mediaCacheRoot string) error {
	var errs []error
	if _, err := s.sharedPreferences.DeleteAccountsExcept(primaryAccountID); err != nil {
		errs = append(errs, err)
	}
	if err := removeLegacyAccountDirs(dataDir); err != nil {
		errs = append(errs, err)
	}
	if err := removeMediaEntries(mediaCacheRoot, func(entry fs.DirEntry) bool {
		return entry.IsDir() && validAccountID(entry.Name())
	}); err != nil {
		errs = append(errs, err)
	}
	if len(errs) > 0 {
		return errors.Join(errs...)
	}
	return removeIfExists(filepath.Join(dataDir, legacyAccountsFileName))
}

// promoteLegacyAccount makes the secondary account survivorID the primary one. Its directory is renamed aside first,
// which keeps its keychain reference reachable. The primary data is then discarded, the survivor's Matrix files move
// to the root, and the leftovers are removed. A marker separates discarding from moving, so the root is never cleared
// after the survivor's files have arrived. Every step can be repeated after a crash.
func (s *AppService) promoteLegacyAccount(dataDir, mediaCacheRoot, survivorID string) error {
	staged := filepath.Join(dataDir, promotedAccountPrefix+survivorID)
	stagedExists, err := pathExists(staged)
	if err != nil {
		return err
	}
	if !stagedExists {
		source := filepath.Join(dataDir, legacyAccountsDirName, survivorID)
		if err := os.Rename(source, staged); err != nil {
			return fmt.Errorf("move account %s aside: %w", survivorID, err)
		}
	}
	marker := filepath.Join(staged, promotionMarkerName)
	markerExists, err := pathExists(marker)
	if err != nil {
		return err
	}
	if !markerExists {
		if err := s.clearPrimaryForPromotion(dataDir, mediaCacheRoot, survivorID); err != nil {
			return fmt.Errorf("discard primary account before promoting %s: %w", survivorID, err)
		}
		if err := os.WriteFile(marker, nil, 0o600); err != nil {
			return fmt.Errorf("mark account promotion: %w", err)
		}
	}
	for _, name := range primaryMatrixFiles {
		from := filepath.Join(staged, name)
		exists, err := pathExists(from)
		if err != nil {
			return err
		}
		if !exists {
			continue
		}
		if err := os.Rename(from, filepath.Join(dataDir, name)); err != nil {
			return fmt.Errorf("move %s of account %s: %w", name, survivorID, err)
		}
	}
	if err := os.RemoveAll(staged); err != nil {
		return fmt.Errorf("remove promoted account leftovers: %w", err)
	}
	if err := os.RemoveAll(filepath.Join(dataDir, legacyAccountsDirName)); err != nil {
		return fmt.Errorf("remove legacy accounts directory: %w", err)
	}
	return removeIfExists(filepath.Join(dataDir, legacyAccountsFileName))
}

// clearPrimaryForPromotion discards the primary account so the survivor's files can take its place. It runs only
// before the promotion marker exists, so it never clears the root database after the survivor has moved in.
func (s *AppService) clearPrimaryForPromotion(dataDir, mediaCacheRoot, survivorID string) error {
	// The preference copy and its record are written in one transaction, so a retry never copies them twice.
	if _, err := s.sharedPreferences.PromoteAccount(survivorID, primaryAccountID, legacyPromotionNamePrefix+survivorID); err != nil {
		return err
	}
	if _, err := s.sharedPreferences.DeleteAccountsExcept(primaryAccountID); err != nil {
		return err
	}
	matrix.DeletePickleKey(dataDir)
	for _, name := range primaryMatrixFiles {
		if err := removeIfExists(filepath.Join(dataDir, name)); err != nil {
			return err
		}
	}
	if err := removeLegacyAccountDirs(dataDir); err != nil {
		return err
	}
	// Cached media is re-downloadable, so the discarded account's cache is simply dropped.
	return removeMediaEntries(mediaCacheRoot, func(fs.DirEntry) bool { return true })
}

// removeLegacyAccountDirs deletes each directory under accounts/, along with its keychain item, and then accounts/ itself.
func removeLegacyAccountDirs(dataDir string) error {
	accountsDir := filepath.Join(dataDir, legacyAccountsDirName)
	entries, err := os.ReadDir(accountsDir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var errs []error
	for _, entry := range entries {
		path := filepath.Join(accountsDir, entry.Name())
		// The reference file is the only pointer to the keychain item, so the item is deleted before the directory.
		matrix.DeletePickleKey(path)
		if err := os.RemoveAll(path); err != nil {
			errs = append(errs, err)
		}
	}
	if len(errs) > 0 {
		return errors.Join(errs...)
	}
	return os.RemoveAll(accountsDir)
}

// removeMediaEntries deletes the entries of the media cache root that shouldRemove selects. A missing root is not an error.
func removeMediaEntries(root string, shouldRemove func(fs.DirEntry) bool) error {
	if root == "" {
		return nil
	}
	entries, err := os.ReadDir(root)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var errs []error
	for _, entry := range entries {
		if !shouldRemove(entry) {
			continue
		}
		if err := os.RemoveAll(filepath.Join(root, entry.Name())); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

func removeIfExists(path string) error {
	if err := os.Remove(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

// pathExists reports whether path exists. Errors other than a missing path are returned.
// validAccountID reports whether id has the 32-character hex form of a legacy account ID.
func validAccountID(accountID string) bool {
	decoded, err := hex.DecodeString(accountID)
	return err == nil && len(decoded) == 16
}
