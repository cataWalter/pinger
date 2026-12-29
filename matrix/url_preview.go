package matrix

import (
	"container/list"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"maunium.net/go/mautrix"
)

const (
	maxPreviewURLLength      = 2048
	maxPreviewTitleLength    = 300
	maxPreviewDescLength     = 600
	maxPreviewSiteNameLength = 100
	maxPreviewImageDimension = 10000
	urlPreviewCacheSize      = 256
	urlPreviewDiskCacheSize  = 512
	urlPreviewTTL            = time.Hour
	urlPreviewMissTTL        = 5 * time.Minute
	urlPreviewTimeout        = 15 * time.Second
)

// LinkPreview is a sanitized OpenGraph summary fetched by the homeserver.
type LinkPreview struct {
	URL         string
	Title       string
	Description string
	SiteName    string
	Image       string
	ImageWidth  int
	ImageHeight int
}

type urlPreviewEntry struct {
	key     string
	preview *LinkPreview
	expires time.Time
}

// urlPreviewCache is a bounded LRU; nil previews record misses so they are not refetched.
type urlPreviewCache struct {
	mu      sync.Mutex
	entries map[string]*list.Element
	order   list.List
}

func (cache *urlPreviewCache) get(key string, now time.Time) (*LinkPreview, bool) {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	element, ok := cache.entries[key]
	if !ok {
		return nil, false
	}
	entry := element.Value.(*urlPreviewEntry)
	if !now.Before(entry.expires) {
		cache.order.Remove(element)
		delete(cache.entries, key)
		return nil, false
	}
	cache.order.MoveToFront(element)
	return entry.preview, true
}

func (cache *urlPreviewCache) put(key string, preview *LinkPreview, expires time.Time) {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if cache.entries == nil {
		cache.entries = make(map[string]*list.Element)
	}
	if element, ok := cache.entries[key]; ok {
		element.Value = &urlPreviewEntry{key: key, preview: preview, expires: expires}
		cache.order.MoveToFront(element)
		return
	}
	cache.entries[key] = cache.order.PushFront(&urlPreviewEntry{key: key, preview: preview, expires: expires})
	for cache.order.Len() > urlPreviewCacheSize {
		oldest := cache.order.Back()
		cache.order.Remove(oldest)
		delete(cache.entries, oldest.Value.(*urlPreviewEntry).key)
	}
}

func (cache *urlPreviewCache) clear() {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	clear(cache.entries)
	cache.order.Init()
}

func normalizePreviewURL(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" || len(raw) > maxPreviewURLLength {
		return "", errors.New("invalid link")
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return "", errors.New("invalid link")
	}
	parsed.Scheme = strings.ToLower(parsed.Scheme)
	if (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" || parsed.User != nil {
		return "", errors.New("only http and https links can be previewed")
	}
	parsed.Fragment = ""
	parsed.RawFragment = ""
	// Re-encoding can make the URL longer than the raw input, so the limit must apply to the output too.
	normalized := parsed.String()
	if len(normalized) > maxPreviewURLLength {
		return "", errors.New("invalid link")
	}
	return normalized, nil
}

func truncateRunes(value string, limit int) string {
	value = strings.Join(strings.Fields(value), " ")
	if utf8.RuneCountInString(value) <= limit {
		return value
	}
	runes := []rune(value)
	return strings.TrimSpace(string(runes[:limit-1])) + "…"
}

func clampDimension(value int) int {
	if value <= 0 || value > maxPreviewImageDimension {
		return 0
	}
	return value
}

func sanitizeLinkPreview(requestURL string, response *mautrix.RespPreviewURL) *LinkPreview {
	if response == nil {
		return nil
	}
	preview := &LinkPreview{
		// The requested URL is shown and opened; og:url could point to a different site.
		URL:         requestURL,
		Title:       truncateRunes(response.Title, maxPreviewTitleLength),
		Description: truncateRunes(response.Description, maxPreviewDescLength),
		SiteName:    truncateRunes(response.SiteName, maxPreviewSiteNameLength),
	}
	if preview.Title == "" && preview.Description == "" {
		return nil
	}
	if image, err := response.ImageURL.Parse(); err == nil && image.IsValid() {
		preview.Image = image.String()
		preview.ImageWidth = clampDimension(int(response.ImageWidth))
		preview.ImageHeight = clampDimension(int(response.ImageHeight))
	}
	return preview
}

type urlPreviewStore interface {
	get(ctx context.Context, key string, now time.Time) (*LinkPreview, bool)
	put(ctx context.Context, key string, preview *LinkPreview, expires time.Time)
}

type memoryURLPreviewStore struct {
	cache *urlPreviewCache
}

func (s memoryURLPreviewStore) get(_ context.Context, key string, now time.Time) (*LinkPreview, bool) {
	return s.cache.get(key, now)
}

func (s memoryURLPreviewStore) put(_ context.Context, key string, preview *LinkPreview, expires time.Time) {
	s.cache.put(key, preview, expires)
}

type diskURLPreviewStore struct {
	client *Client
}

func (c *Client) ensureURLPreviewTable(ctx context.Context) error {
	if c.engine == nil || c.engine.DB == nil {
		return errors.New("Matrix database unavailable")
	}
	c.urlPreviewTableOnce.Do(func() {
		_, c.urlPreviewTableErr = c.engine.DB.Exec(ctx, `CREATE TABLE IF NOT EXISTS url_preview_cache (
			url TEXT PRIMARY KEY,
			title TEXT NOT NULL DEFAULT '',
			description TEXT NOT NULL DEFAULT '',
			site_name TEXT NOT NULL DEFAULT '',
			image TEXT NOT NULL DEFAULT '',
			image_width INTEGER NOT NULL DEFAULT 0,
			image_height INTEGER NOT NULL DEFAULT 0,
			found INTEGER NOT NULL DEFAULT 0,
			expires_at INTEGER NOT NULL
		)`)
	})
	return c.urlPreviewTableErr
}

func (s diskURLPreviewStore) get(ctx context.Context, key string, now time.Time) (*LinkPreview, bool) {
	if s.client.ensureURLPreviewTable(ctx) != nil {
		return nil, false
	}
	var preview LinkPreview
	var found int
	var expiresAt int64
	row := s.client.engine.DB.QueryRow(ctx,
		`SELECT title, description, site_name, image, image_width, image_height, found, expires_at FROM url_preview_cache WHERE url = $1`,
		key,
	)
	if err := row.Scan(&preview.Title, &preview.Description, &preview.SiteName, &preview.Image, &preview.ImageWidth, &preview.ImageHeight, &found, &expiresAt); err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			return nil, false
		}
		return nil, false
	}
	if !now.Before(time.UnixMilli(expiresAt)) {
		_, _ = s.client.engine.DB.Exec(ctx, `DELETE FROM url_preview_cache WHERE url = $1`, key)
		return nil, false
	}
	if found == 0 {
		return nil, true
	}
	preview.URL = key
	return &preview, true
}

func (s diskURLPreviewStore) put(ctx context.Context, key string, preview *LinkPreview, expires time.Time) {
	if s.client.ensureURLPreviewTable(ctx) != nil {
		return
	}
	var title, desc, siteName, image string
	var width, height, found int
	if preview != nil {
		title = preview.Title
		desc = preview.Description
		siteName = preview.SiteName
		image = preview.Image
		width = preview.ImageWidth
		height = preview.ImageHeight
		found = 1
	}
	_, _ = s.client.engine.DB.Exec(ctx,
		`INSERT OR REPLACE INTO url_preview_cache (url, title, description, site_name, image, image_width, image_height, found, expires_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
		key, title, desc, siteName, image, width, height, found, expires.UnixMilli(),
	)
	// Keep the disk table bounded so HDD usage never grows without limit.
	_, _ = s.client.engine.DB.Exec(ctx,
		`DELETE FROM url_preview_cache WHERE expires_at <= $1 OR url IN (
			SELECT url FROM url_preview_cache ORDER BY expires_at DESC LIMIT -1 OFFSET $2
		)`,
		time.Now().UnixMilli(), urlPreviewDiskCacheSize,
	)
}

func fetchURLPreview(ctx context.Context, cli *mautrix.Client, cache *urlPreviewCache, rawURL string, now time.Time) (*LinkPreview, error) {
	return fetchURLPreviewWithStore(ctx, cli, memoryURLPreviewStore{cache: cache}, rawURL, now)
}

func fetchURLPreviewWithStore(ctx context.Context, cli *mautrix.Client, store urlPreviewStore, rawURL string, now time.Time) (*LinkPreview, error) {
	previewURL, err := normalizePreviewURL(rawURL)
	if err != nil {
		return nil, err
	}
	if preview, ok := store.get(ctx, previewURL, now); ok {
		return preview, nil
	}
	reqCtx, cancel := context.WithTimeout(ctx, urlPreviewTimeout)
	defer cancel()
	response, err := cli.GetURLPreview(reqCtx, previewURL, false)
	if err != nil {
		var httpErr mautrix.HTTPError
		if errors.As(err, &httpErr) && httpErr.Response != nil {
			// The homeserver answered (no preview, disabled, rate limited); remember the miss briefly.
			store.put(ctx, previewURL, nil, now.Add(urlPreviewMissTTL))
			return nil, nil
		}
		return nil, fmt.Errorf("fetch link preview: %w", err)
	}
	preview := sanitizeLinkPreview(previewURL, response)
	ttl := urlPreviewTTL
	if preview == nil {
		ttl = urlPreviewMissTTL
	}
	store.put(ctx, previewURL, preview, now.Add(ttl))
	return preview, nil
}

// URLPreview asks the homeserver for a link preview. It returns nil when none is available.
func (c *Client) URLPreview(ctx context.Context, rawURL string) (*LinkPreview, error) {
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return nil, err
	}
	defer finish()
	var store urlPreviewStore = memoryURLPreviewStore{cache: &c.urlPreviews}
	if c.diskCacheMode.Load() {
		store = diskURLPreviewStore{client: c}
	}
	return fetchURLPreviewWithStore(ctx, c.engine.Client, store, rawURL, time.Now())
}
