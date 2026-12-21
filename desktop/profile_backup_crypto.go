package desktop

import (
	"bufio"
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"

	"golang.org/x/crypto/argon2"
)

const (
	profileBackupEncryptionNone        = "none"
	profileBackupEncryptionArgon2AES   = "argon2id-aes256gcm"
	profileBackupEncryptedMagic        = "PINGERENC1\n"
	profileBackupMinPassphraseLen      = 8
	profileBackupKDFTime               = 3
	profileBackupKDFMemoryKiB          = 64 * 1024
	profileBackupKDFThreads            = 4
	profileBackupDefaultChunkSize      = 1 << 20
	profileBackupMaxChunkSize          = 8 << 20
	profileBackupGCMTagSize            = 16
	profileBackupMaxEncryptedHeaderLen = 4096
)

type profileBackupEncryptionHeader struct {
	KDF         string `json:"kdf"`
	Cipher      string `json:"cipher"`
	Time        uint32 `json:"time"`
	Memory      uint32 `json:"memory"`
	Threads     uint8  `json:"threads"`
	Salt        string `json:"salt"`
	NoncePrefix string `json:"noncePrefix"`
	ChunkSize   uint32 `json:"chunkSize"`
}

func isEncryptedProfileBackup(path string) (bool, error) {
	file, err := os.Open(filepath.Clean(path))
	if err != nil {
		return false, err
	}
	defer func() { _ = file.Close() }()
	magic := make([]byte, len(profileBackupEncryptedMagic))
	n, err := io.ReadFull(file, magic)
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("inspect backup header: %w", err)
	}
	return n == len(profileBackupEncryptedMagic) && string(magic) == profileBackupEncryptedMagic, nil
}

func deriveProfileBackupKey(passphrase string, salt []byte, timeCost, memoryKiB uint32, threads uint8) []byte {
	return argon2.IDKey([]byte(passphrase), salt, timeCost, memoryKiB, threads, 32)
}

func profileBackupChunkNonce(prefix []byte, index uint32) []byte {
	nonce := make([]byte, 12)
	copy(nonce[:8], prefix)
	binary.BigEndian.PutUint32(nonce[8:], index)
	return nonce
}

func profileBackupChunkAAD(headerLine []byte, index uint32, final bool) []byte {
	aad := make([]byte, len(headerLine)+5)
	copy(aad, headerLine)
	binary.BigEndian.PutUint32(aad[len(headerLine):], index)
	if final {
		aad[len(aad)-1] = 1
	}
	return aad
}

func encryptProfileBackupStream(dst io.Writer, src io.Reader, passphrase string) error {
	if len(passphrase) < profileBackupMinPassphraseLen {
		return fmt.Errorf("backup passphrase must be at least %d characters", profileBackupMinPassphraseLen)
	}
	salt := make([]byte, 16)
	if _, err := io.ReadFull(rand.Reader, salt); err != nil {
		return fmt.Errorf("generate backup salt: %w", err)
	}
	noncePrefix := make([]byte, 8)
	if _, err := io.ReadFull(rand.Reader, noncePrefix); err != nil {
		return fmt.Errorf("generate backup nonce: %w", err)
	}
	header := profileBackupEncryptionHeader{
		KDF:         "argon2id",
		Cipher:      "aes-256-gcm",
		Time:        profileBackupKDFTime,
		Memory:      profileBackupKDFMemoryKiB,
		Threads:     profileBackupKDFThreads,
		Salt:        base64.StdEncoding.EncodeToString(salt),
		NoncePrefix: base64.StdEncoding.EncodeToString(noncePrefix),
		ChunkSize:   profileBackupDefaultChunkSize,
	}
	headerLine, err := json.Marshal(header)
	if err != nil {
		return fmt.Errorf("encode backup encryption header: %w", err)
	}
	key := deriveProfileBackupKey(passphrase, salt, header.Time, header.Memory, header.Threads)
	defer clear(key)

	block, err := aes.NewCipher(key)
	if err != nil {
		return fmt.Errorf("initialize backup cipher: %w", err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return fmt.Errorf("initialize backup AEAD: %w", err)
	}

	if _, err = io.WriteString(dst, profileBackupEncryptedMagic); err != nil {
		return fmt.Errorf("write backup magic: %w", err)
	}
	if _, err = dst.Write(append(append([]byte(nil), headerLine...), '\n')); err != nil {
		return fmt.Errorf("write backup encryption header: %w", err)
	}

	buf := make([]byte, header.ChunkSize)
	var frameHeader [5]byte
	var chunkIndex uint32
	for {
		n, readErr := io.ReadFull(src, buf)
		final := false
		if errors.Is(readErr, io.EOF) || errors.Is(readErr, io.ErrUnexpectedEOF) {
			final = true
		} else if readErr != nil {
			return fmt.Errorf("read backup archive for encryption: %w", readErr)
		}
		nonce := profileBackupChunkNonce(noncePrefix, chunkIndex)
		aad := profileBackupChunkAAD(headerLine, chunkIndex, final)
		ciphertext := aead.Seal(nil, nonce, buf[:n], aad)

		if final {
			frameHeader[0] = 1
		} else {
			frameHeader[0] = 0
		}
		frameLength := uint64(len(ciphertext))
		if frameLength > math.MaxUint32 {
			return errors.New("encrypted backup frame exceeds maximum size")
		}
		binary.BigEndian.PutUint32(frameHeader[1:], uint32(frameLength))
		if _, err = dst.Write(frameHeader[:]); err != nil {
			return fmt.Errorf("write encrypted backup frame header: %w", err)
		}
		if _, err = dst.Write(ciphertext); err != nil {
			return fmt.Errorf("write encrypted backup frame: %w", err)
		}
		if final {
			return nil
		}
		if chunkIndex == ^uint32(0) {
			return errors.New("profile backup exceeds maximum encrypted chunk count")
		}
		chunkIndex++
	}
}

func decryptProfileBackupStream(dst io.Writer, src io.Reader, passphrase string) error {
	if passphrase == "" {
		return errors.New("this profile backup is encrypted; enter its passphrase to restore")
	}
	reader := bufio.NewReaderSize(src, 64*1024)
	magic := make([]byte, len(profileBackupEncryptedMagic))
	if _, err := io.ReadFull(reader, magic); err != nil || string(magic) != profileBackupEncryptedMagic {
		return errors.New("invalid encrypted profile backup header")
	}
	line, err := reader.ReadBytes('\n')
	if err != nil || len(line) == 0 || len(line) > profileBackupMaxEncryptedHeaderLen {
		return errors.New("corrupted encrypted profile backup header")
	}
	headerLine := bytes.TrimSuffix(line, []byte{'\n'})
	var header profileBackupEncryptionHeader
	if err = json.Unmarshal(headerLine, &header); err != nil {
		return fmt.Errorf("decode backup encryption header: %w", err)
	}
	if header.KDF != "argon2id" || header.Cipher != "aes-256-gcm" {
		return errors.New("unsupported profile backup encryption parameters")
	}
	if header.Time < 1 || header.Time > 32 || header.Memory < 8*1024 || header.Memory > 1024*1024 || header.Threads < 1 || header.Threads > 64 {
		return errors.New("invalid profile backup key derivation parameters")
	}
	if header.ChunkSize < 1024 || header.ChunkSize > profileBackupMaxChunkSize {
		return errors.New("invalid profile backup chunk size")
	}
	salt, err := base64.StdEncoding.DecodeString(header.Salt)
	if err != nil || len(salt) != 16 {
		return errors.New("invalid profile backup salt")
	}
	noncePrefix, err := base64.StdEncoding.DecodeString(header.NoncePrefix)
	if err != nil || len(noncePrefix) != 8 {
		return errors.New("invalid profile backup nonce prefix")
	}

	key := deriveProfileBackupKey(passphrase, salt, header.Time, header.Memory, header.Threads)
	defer clear(key)

	block, err := aes.NewCipher(key)
	if err != nil {
		return fmt.Errorf("initialize backup cipher: %w", err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return fmt.Errorf("initialize backup AEAD: %w", err)
	}

	maxCiphertextLen := header.ChunkSize + profileBackupGCMTagSize
	var frameHeader [5]byte
	var chunkIndex uint32
	for {
		if _, err = io.ReadFull(reader, frameHeader[:]); err != nil {
			return errors.New("incorrect backup passphrase or truncated backup archive")
		}
		flag := frameHeader[0]
		if flag != 0 && flag != 1 {
			return errors.New("corrupted encrypted profile backup frame")
		}
		final := flag == 1
		ctLen := binary.BigEndian.Uint32(frameHeader[1:])
		if ctLen < profileBackupGCMTagSize || ctLen > maxCiphertextLen {
			return errors.New("corrupted encrypted profile backup frame length")
		}
		ciphertext := make([]byte, ctLen)
		if _, err = io.ReadFull(reader, ciphertext); err != nil {
			return errors.New("incorrect backup passphrase or truncated backup archive")
		}
		nonce := profileBackupChunkNonce(noncePrefix, chunkIndex)
		aad := profileBackupChunkAAD(headerLine, chunkIndex, final)
		plaintext, openErr := aead.Open(nil, nonce, ciphertext, aad)
		if openErr != nil {
			return errors.New("incorrect backup passphrase or corrupted backup archive")
		}
		if len(plaintext) > 0 {
			if _, err = dst.Write(plaintext); err != nil {
				return fmt.Errorf("write decrypted backup archive: %w", err)
			}
		}
		if final {
			// Ensure no trailing garbage follows the authenticated final chunk.
			var extra [1]byte
			if n, tailErr := reader.Read(extra[:]); n > 0 || (tailErr != nil && !errors.Is(tailErr, io.EOF)) {
				return errors.New("corrupted encrypted profile backup trailing data")
			}
			return nil
		}
		if chunkIndex == ^uint32(0) {
			return errors.New("profile backup exceeds maximum encrypted chunk count")
		}
		chunkIndex++
	}
}
