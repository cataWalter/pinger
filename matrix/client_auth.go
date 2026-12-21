package matrix

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"github.com/zalando/go-keyring"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"maunium.net/go/mautrix"
	mautrixcrypto "maunium.net/go/mautrix/crypto"
	"maunium.net/go/mautrix/id"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	pickleKeyringService       = "pinger"
	pickleKeyringAccountPrefix = "crypto-pickle-key:"
	pickleKeyRefFileName       = "crypto.key.ref"
)

var errPickleKeyringDisabled = errors.New("OS keychain disabled")

type pickleKeyringStore interface {
	Get(service, account string) (string, error)
	Set(service, account, password string) error
	Delete(service, account string) error
}

type osPickleKeyring struct{}

func (osPickleKeyring) enabled() bool {
	if testing.Testing() {
		return false
	}
	return strings.TrimSpace(os.Getenv("PINGER_DISABLE_KEYRING")) != "1"
}

func (k osPickleKeyring) Get(service, account string) (string, error) {
	if !k.enabled() {
		return "", errPickleKeyringDisabled
	}
	return keyring.Get(service, account)
}

func (k osPickleKeyring) Set(service, account, password string) error {
	if !k.enabled() {
		return errPickleKeyringDisabled
	}
	return keyring.Set(service, account, password)
}

func (k osPickleKeyring) Delete(service, account string) error {
	if !k.enabled() {
		return errPickleKeyringDisabled
	}
	return keyring.Delete(service, account)
}

var (
	pickleKeyringMu     sync.RWMutex
	activePickleKeyring pickleKeyringStore = osPickleKeyring{}
)

func currentPickleKeyring() pickleKeyringStore {
	pickleKeyringMu.RLock()
	store := activePickleKeyring
	pickleKeyringMu.RUnlock()
	return store
}

func pickleKeyRefPath(keyPath string) string {
	return filepath.Join(filepath.Dir(keyPath), pickleKeyRefFileName)
}

func readPickleKeyRef(refPath string) (string, error) {
	raw, err := os.ReadFile(filepath.Clean(refPath))
	if err != nil {
		return "", err
	}
	ref := strings.TrimSpace(string(raw))
	if len(ref) < 16 || len(ref) > 128 {
		return "", fmt.Errorf("invalid gomuks crypto key reference at %q", refPath)
	}
	return ref, nil
}

func generatePickleKeyRef() (string, error) {
	raw := make([]byte, 16)
	if _, err := io.ReadFull(rand.Reader, raw); err != nil {
		return "", fmt.Errorf("generate gomuks crypto key reference: %w", err)
	}
	return hex.EncodeToString(raw), nil
}

func writePickleKeyRef(refPath, ref string) error {
	tmp, err := os.CreateTemp(filepath.Dir(refPath), ".crypto-key-ref-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	defer func() { _ = os.Remove(tmpPath) }()
	if err = tmp.Chmod(0o600); err == nil {
		_, err = tmp.WriteString(ref + "\n")
	}
	if err == nil {
		err = tmp.Sync()
	}
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(tmpPath, refPath)
}

func storePickleKeyInKeyring(keyPath string, key []byte) bool {
	store := currentPickleKeyring()
	if store == nil {
		return false
	}
	refPath := pickleKeyRefPath(keyPath)
	ref, err := readPickleKeyRef(refPath)
	if err != nil {
		ref, err = generatePickleKeyRef()
		if err != nil {
			return false
		}
	}
	encoded := hex.EncodeToString(key)
	account := pickleKeyringAccountPrefix + ref
	if err = store.Set(pickleKeyringService, account, encoded); err != nil {
		return false
	}
	verified, err := store.Get(pickleKeyringService, account)
	if err != nil {
		return false
	}
	decoded, err := hex.DecodeString(strings.TrimSpace(verified))
	if err != nil || !bytes.Equal(decoded, key) {
		return false
	}
	if err = writePickleKeyRef(refPath, ref); err != nil {
		return false
	}
	return true
}

func loadPickleKeyFromKeyring(keyPath string) ([]byte, bool, error) {
	refPath := pickleKeyRefPath(keyPath)
	ref, err := readPickleKeyRef(refPath)
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	store := currentPickleKeyring()
	if store == nil {
		return nil, false, errors.New("OS keychain unavailable for stored gomuks crypto key")
	}
	encoded, err := store.Get(pickleKeyringService, pickleKeyringAccountPrefix+ref)
	if err != nil {
		return nil, false, fmt.Errorf("read gomuks crypto key from OS keychain: %w", err)
	}
	key, err := hex.DecodeString(strings.TrimSpace(encoded))
	if err != nil || len(key) != 32 {
		return nil, false, errors.New("invalid gomuks crypto key in OS keychain: expected 32 bytes")
	}
	return key, true, nil
}

func shredAndRemoveFile(path string) {
	if file, err := os.OpenFile(filepath.Clean(path), os.O_WRONLY, 0); err == nil {
		if info, statErr := file.Stat(); statErr == nil && info.Size() > 0 && info.Size() <= 4096 {
			_, _ = file.WriteAt(make([]byte, info.Size()), 0)
			_ = file.Sync()
		}
		_ = file.Close()
	}
	_ = os.Remove(path)
}

func deletePickleKeyFromKeyring(keyPath string) {
	refPath := pickleKeyRefPath(keyPath)
	ref, err := readPickleKeyRef(refPath)
	if err == nil {
		if store := currentPickleKeyring(); store != nil {
			_ = store.Delete(pickleKeyringService, pickleKeyringAccountPrefix+ref)
		}
	}
	_ = os.Remove(refPath)
}

// DeletePickleKey removes the keychain item referenced by dataDir's crypto.key.ref and the reference file itself.
// Callers must invoke it before removing the account directory, because the reference is the only pointer to the item.
func DeletePickleKey(dataDir string) {
	deletePickleKeyFromKeyring(filepath.Join(dataDir, "crypto.key"))
}

// ReadPickleKey returns the active 32-byte Olm/SQLite pickle key for dataDir from
// either an on-disk crypto.key file or the OS keychain. Used by profile backups so
// exported archives stay portable across machines.
func ReadPickleKey(dataDir string) ([]byte, error) {
	keyPath := filepath.Join(dataDir, "crypto.key")
	key, err := os.ReadFile(filepath.Clean(keyPath))
	if err == nil {
		if len(key) != 32 {
			return nil, fmt.Errorf("invalid gomuks crypto key at %q: expected 32 bytes", keyPath)
		}
		return key, nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("read gomuks crypto key: %w", err)
	}
	key, found, err := loadPickleKeyFromKeyring(keyPath)
	if err != nil {
		return nil, err
	}
	if !found {
		return nil, os.ErrNotExist
	}
	return key, nil
}

func loadOrCreatePickleKey(path string) ([]byte, error) {
	key, err := os.ReadFile(path)
	if err == nil && len(key) == 0 {
		// A crash between create and write leaves an empty key. No data can be encrypted with it yet.
		if err = os.Remove(path); err != nil {
			return nil, fmt.Errorf("remove incomplete gomuks crypto key: %w", err)
		}
	} else if err == nil {
		if len(key) != 32 {
			return nil, fmt.Errorf("invalid gomuks crypto key at %q: expected 32 bytes", path)
		}
		existing, found, keyringErr := loadPickleKeyFromKeyring(path)
		switch {
		case keyringErr == nil && found && !bytes.Equal(existing, key):
			// Replacing the keychain key would make the existing database unreadable, so stop and keep both copies.
			return nil, fmt.Errorf("conflicting gomuks crypto keys: %q does not match the OS keychain item; move it aside to continue", path)
		case keyringErr == nil && found:
			shredAndRemoveFile(path)
			return key, nil
		case keyringErr != nil && !errors.Is(keyringErr, keyring.ErrNotFound) && !errors.Is(keyringErr, errPickleKeyringDisabled):
			return nil, keyringErr
		}
		// Migrate on-disk key (including keys restored from a profile backup) into OS keychain.
		if storePickleKeyInKeyring(path, key) {
			shredAndRemoveFile(path)
		}
		return key, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("read gomuks crypto key: %w", err)
	}

	if keyringKey, found, keyringErr := loadPickleKeyFromKeyring(path); keyringErr != nil {
		return nil, keyringErr
	} else if found {
		return keyringKey, nil
	}
	return createPickleKey(path)
}

func createPickleKey(path string) ([]byte, error) {
	key := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, key); err != nil {
		return nil, fmt.Errorf("generate gomuks crypto key: %w", err)
	}
	if storePickleKeyInKeyring(path, key) {
		return key, nil
	}
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if errors.Is(err, os.ErrExist) {
		key, err = os.ReadFile(path)
		if err == nil && len(key) != 32 {
			return nil, fmt.Errorf("invalid gomuks crypto key at %q: expected 32 bytes", path)
		}
		return key, err
	}
	if err != nil {
		return nil, fmt.Errorf("create gomuks crypto key: %w", err)
	}
	written, err := file.Write(key)
	if err == nil && written != len(key) {
		err = io.ErrShortWrite
	}
	if err == nil {
		err = file.Sync()
	}
	if err != nil {
		_ = file.Close()
		return nil, fmt.Errorf("write gomuks crypto key: %w", err)
	}
	if err = file.Close(); err != nil {
		return nil, fmt.Errorf("close gomuks crypto key: %w", err)
	}
	return key, nil
}

func ensureSecureFilePermissions(path string, mode os.FileMode) error {
	info, err := os.Stat(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("stat secured file at %q: %w", path, err)
	}
	if info.Mode().Perm() == mode.Perm() {
		return nil
	}
	if err = os.Chmod(path, mode); err != nil {
		return fmt.Errorf("secure file permissions at %q: %w", path, err)
	}
	return nil
}

func (c *Client) IsLoggedIn() bool {
	return c.engine.IsLoggedIn()
}

func (c *Client) NeedsVerification() bool {
	return c.engine.IsLoggedIn() && c.engine.VerificationState.StateChecked && !c.engine.VerificationState.IsVerified
}

func (c *Client) Profile() AccountProfile {
	profile := AccountProfile{Verified: c.engine.IsLoggedIn() && c.engine.VerificationState.IsVerified}
	if account := c.engine.Account; account != nil {
		profile.UserID = string(account.UserID)
		profile.DisplayName = account.DisplayName
		profile.Homeserver = account.HomeserverURL
		profile.DeviceID = string(account.DeviceID)
		profile.AvatarURI = account.AvatarURL.String()
	}
	return profile
}

func (c *Client) Login(ctx context.Context, homeserver, username, password string) error {
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return err
	}
	defer finish()
	// LoginPassword uses gomuks' credential storage and crypto initialization.
	if err = c.engine.LoginPassword(ctx, homeserver, username, password); err != nil {
		return fmt.Errorf("Matrix login: %w", err)
	}
	if err = c.startEngine(ctx); err != nil {
		return fmt.Errorf("start Matrix sync: %w", err)
	}
	return nil
}

func (c *Client) Verify(ctx context.Context, recoveryKeyOrPassphrase string) error {
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return err
	}
	defer finish()
	if err = c.engine.Verify(ctx, recoveryKeyOrPassphrase); err != nil {
		return fmt.Errorf("verify Matrix encryption keys: %w", err)
	}
	return nil
}

func (c *Client) ExportRoomKeys(ctx context.Context, passphrase string) ([]byte, error) {
	if strings.TrimSpace(passphrase) == "" {
		return nil, errors.New("key export passphrase is empty")
	}
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return nil, err
	}
	defer finish()
	export, err := mautrixcrypto.ExportKeysIter(passphrase, c.engine.CryptoStore.GetAllGroupSessions(ctx))
	if err != nil {
		if errors.Is(err, mautrixcrypto.ErrNoSessionsForExport) {
			return nil, errors.New("there are no Megolm room keys to export")
		}
		return nil, fmt.Errorf("export Megolm room keys: %w", err)
	}
	return export, nil
}

func (c *Client) ImportRoomKeys(ctx context.Context, passphrase string, data []byte) (int, int, error) {
	if strings.TrimSpace(passphrase) == "" {
		return 0, 0, errors.New("key export passphrase is empty")
	}
	if len(data) == 0 {
		return 0, 0, errors.New("key export file is empty")
	}
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return 0, 0, err
	}
	defer finish()
	imported, total, err := c.engine.Crypto.ImportKeys(ctx, passphrase, data)
	if err != nil {
		return imported, total, fmt.Errorf("import Megolm room keys: %w", err)
	}
	return imported, total, nil
}

func (c *Client) Devices(ctx context.Context) ([]Device, error) {
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return nil, err
	}
	defer finish()
	response, err := c.engine.Client.GetDevicesInfo(ctx)
	if err != nil {
		return nil, fmt.Errorf("list Matrix devices: %w", err)
	}
	profile := c.Profile()
	if c.engine.Crypto == nil || c.engine.Crypto.CryptoStore == nil {
		return nil, errors.New("Matrix encryption device store is unavailable")
	}
	cryptoDevices, err := c.engine.Crypto.CryptoStore.GetDevices(ctx, c.engine.Client.UserID)
	if err != nil {
		return nil, fmt.Errorf("read Matrix device trust: %w", err)
	}
	devices := make([]Device, 0, len(response.Devices))
	for _, device := range response.Devices {
		trust := id.TrustStateUnknownDevice
		if cryptoDevice := cryptoDevices[device.DeviceID]; cryptoDevice != nil {
			trust = cryptoDevice.Trust
		}
		verified, blocked := deviceTrustFlags(trust)
		deviceInfo := Device{
			ID:          string(device.DeviceID),
			DisplayName: device.DisplayName,
			LastSeenIP:  device.LastSeenIP,
			Current:     device.DeviceID.String() == profile.DeviceID,
			Verified:    verified || (device.DeviceID.String() == profile.DeviceID && profile.Verified),
			Blocked:     blocked,
		}
		if device.LastSeenTS > 0 {
			deviceInfo.LastSeenAt = time.UnixMilli(device.LastSeenTS)
		}
		devices = append(devices, deviceInfo)
	}
	sort.Slice(devices, func(i, j int) bool {
		if devices[i].Current != devices[j].Current {
			return devices[i].Current
		}
		return devices[i].LastSeenAt.After(devices[j].LastSeenAt)
	})
	return devices, nil
}

func deviceTrustFlags(trust id.TrustState) (verified, blocked bool) {
	verified = trust == id.TrustStateVerified || trust == id.TrustStateCrossSignedVerified
	blocked = trust == id.TrustStateBlacklisted
	return
}

func setBlockedDeviceTrust(device *id.Device, blocked bool) error {
	if device == nil {
		return errors.New("Matrix device has no encryption keys to block")
	}
	if blocked {
		verified, _ := deviceTrustFlags(device.Trust)
		if verified {
			return errors.New("cannot block a verified Matrix device")
		}
		device.Trust = id.TrustStateBlacklisted
	} else if device.Trust == id.TrustStateBlacklisted {
		device.Trust = id.TrustStateUnset
	}
	return nil
}

func (c *Client) SetDeviceBlocked(ctx context.Context, deviceID string, blocked bool) error {
	if strings.TrimSpace(deviceID) == "" {
		return errors.New("Matrix device ID is empty")
	}
	if deviceID == c.Profile().DeviceID {
		return errors.New("cannot block the current Matrix device")
	}
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return err
	}
	defer finish()
	if c.engine.Crypto == nil || c.engine.Crypto.CryptoStore == nil {
		return errors.New("Matrix encryption device store is unavailable")
	}

	userID := c.engine.Client.UserID
	deviceKey := id.DeviceID(deviceID)
	devices, err := c.engine.Crypto.CryptoStore.GetDevices(ctx, userID)
	if err != nil {
		return fmt.Errorf("read Matrix device trust: %w", err)
	}
	device := devices[deviceKey]
	if device == nil {
		if _, err = c.engine.Crypto.FetchKeys(ctx, []id.UserID{userID}, true); err != nil {
			return fmt.Errorf("fetch Matrix device keys: %w", err)
		}
		devices, err = c.engine.Crypto.CryptoStore.GetDevices(ctx, userID)
		if err != nil {
			return fmt.Errorf("read Matrix device trust: %w", err)
		}
		device = devices[deviceKey]
	}
	if device == nil {
		return errors.New("Matrix device has no encryption keys to block")
	}
	if err = setBlockedDeviceTrust(device, blocked); err != nil {
		return err
	}
	if err = c.engine.Crypto.CryptoStore.PutDevice(ctx, userID, device); err != nil {
		return fmt.Errorf("update Matrix device trust: %w", err)
	}
	return nil
}

func (c *Client) RevokeDevice(ctx context.Context, deviceID, password string) error {
	if strings.TrimSpace(deviceID) == "" {
		return errors.New("Matrix device ID is empty")
	}
	if deviceID == c.Profile().DeviceID {
		return errors.New("cannot revoke the current device from this session")
	}
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return err
	}
	defer finish()
	deleteRequest := &mautrix.ReqDeleteDevice[any]{}
	if err = c.engine.Client.DeleteDevice(ctx, id.DeviceID(deviceID), deleteRequest); err == nil {
		return nil
	}
	var apiError *mautrix.RespError
	if !errors.As(err, &apiError) {
		return fmt.Errorf("revoke Matrix device %q: %w", deviceID, err)
	}
	session, supported := passwordUIASession(apiError)
	if !supported {
		return fmt.Errorf("revoke Matrix device %q: %w", deviceID, err)
	}
	if password == "" {
		return errors.New("Matrix account password is required to revoke another device")
	}
	passwordAuth := passwordUIAAAuth{
		Type:     mautrix.AuthTypePassword,
		User:     c.Profile().UserID,
		Password: password,
		Session:  session,
	}
	deleteRequest.Auth = passwordAuth
	if err = c.engine.Client.DeleteDevice(ctx, id.DeviceID(deviceID), deleteRequest); err != nil {
		return fmt.Errorf("revoke Matrix device %q: %w", deviceID, err)
	}
	return nil
}

func passwordUIASession(apiError *mautrix.RespError) (string, bool) {
	if apiError == nil || apiError.ErrCode != "M_UNAUTHORIZED" {
		return "", false
	}
	session, ok := apiError.ExtraData["session"].(string)
	if !ok || session == "" {
		return "", false
	}
	flows, ok := apiError.ExtraData["flows"].([]any)
	if !ok {
		return "", false
	}
	for _, rawFlow := range flows {
		flow, ok := rawFlow.(map[string]any)
		if !ok {
			continue
		}
		stages, ok := flow["stages"].([]any)
		if !ok || len(stages) != 1 {
			continue
		}
		if stage, ok := stages[0].(string); ok && stage == string(mautrix.AuthTypePassword) {
			return session, true
		}
	}
	return "", false
}

func (c *Client) Logout(ctx context.Context) error {
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return err
	}
	if c.engine.IsLoggedIn() {
		_, err = c.engine.Client.Logout(ctx)
	}
	finish()
	if err != nil {
		return fmt.Errorf("terminate Matrix session: %w", err)
	}
	c.Close()
	keyPath := filepath.Join(filepath.Dir(c.dbPath), "crypto.key")
	deletePickleKeyFromKeyring(keyPath)
	for _, path := range []string{
		c.dbPath, c.dbPath + "-wal", c.dbPath + "-shm", keyPath,
	} {
		if removeErr := os.Remove(path); removeErr != nil && !errors.Is(removeErr, os.ErrNotExist) {
			return fmt.Errorf("clear local Matrix session data at %q: %w", path, removeErr)
		}
	}
	c.mu.Lock()
	clear(c.rooms)
	clear(c.local)
	clear(c.mediaEncrypted)
	c.mediaEncryptedOrder = nil
	clear(c.mediaEncryptedByRoom)
	c.mu.Unlock()
	return nil
}
