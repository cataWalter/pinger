# Pinger

[![CI](https://github.com/cataWalter/pinger/actions/workflows/ci.yml/badge.svg)](https://github.com/cataWalter/pinger/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/cataWalter/pinger)](https://github.com/cataWalter/pinger/releases)
[![Go 1.27+](https://img.shields.io/badge/Go-1.27%2B-00ADD8?logo=go&logoColor=white)](https://go.dev)
[![Wails v3](https://img.shields.io/badge/Wails-v3.1.0-ff5e14)](https://wails.io)
[![License: AGPL-3.0+](https://img.shields.io/badge/license-AGPL--3.0%2B-blue.svg)](#license)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)](#run-locally)

Desktop client for [gomuks](https://github.com/gomuks) — a Matrix client with SQLite caching and media storage. Pinger embeds gomuks' `pkg/hicli` engine in a [Wails v3](https://wails.io) (Go) host with a React + TypeScript interface.

> **License note:** This application embeds `gomuks`' `pkg/hicli` engine. Review the AGPL-3.0-or-later license obligations before distributing.

## Contents

- [Features](#features)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Data storage & privacy](#data-storage--privacy)
- [Run locally](#run-locally)
- [Using with Beeper](#using-with-beeper)
- [Project structure](#project-structure)
- [Development & checks](#development--checks)
- [Releases](#releases)
- [License](#license)

## Features

**Triage & workflow**

- **Needs reply** sidebar view, persisted in SQLite. Mark a room answered with `E` (configurable in Settings → Keyboard); `Ctrl+Z` / `⌘Z` restores the most recently dismissed room. Triage shortcuts are ignored while the composer is focused.
- **Pinned chats** stay at the very top of the room list, ahead of activity and Favorites. Pin or unpin from a chat's context menu, Room actions, the native Messages menu, or with `P`.
- **Room filters**: All, Archive, Needs reply, and Favorites toggles; `Ctrl+Shift+U` shows only needs-reply rooms, `Ctrl+Shift+A` shows all. `Ctrl+]` and `Ctrl+[` (`⌘]` and `⌘[` on macOS) step to the next and previous section, wrapping around.
- **Quick switcher** (`Ctrl+K` / `⌘K`) fuzzy-jumps to any room by name; **message search** (`Ctrl+F` / `⌘F`) can search cached history on this device or server-indexed messages on your homeserver, with optional chat, sender, and date filters. Homeserver searches send the query and filters to your Matrix server; encrypted messages can only be found in local history. `/` focuses room search.
- In **Settings**, `/` focuses the settings search. Use the arrow keys to navigate sections or results, `Enter` to open a result, and `Esc` to clear the search or close Settings.
- **Room navigation**: `Ctrl+Alt+1`–`Ctrl+Alt+9` open a visible room by number; `Alt+↑`/`Alt+↓` cycle rooms; `Alt+Shift+↑`/`Alt+Shift+↓` cycle unread rooms; `Ctrl+Shift+↑`/`Ctrl+Shift+↓` cycle needs-reply rooms; `Ctrl+Shift+L` jumps to the latest message.
- **Room actions**: right-click a room (or press `Shift+F10`) to open a compact menu for triage, read status, archive, favorites, and notifications. Multi-selecting rooms applies the same actions in bulk. Messages and private AI chats use the same menu layout. The tray menu and the macOS **Messages** menu can mark everything read.
- **Invitations** appear at the top of the All view with Accept and Decline buttons; invite avatars are not loaded until you join. Accepting an invitation is the only way to join a room.

**Accounts**

- Pinger supports one Matrix account. Data from any other account left on this device by an earlier version is deleted on the next launch, and the active account is kept.
- The account keeps its database, preferences, and AI profiles under the data directory.
- Unsent composer drafts stay separate for each room and, by default, are saved on this device so they return after a restart (Settings → Keyboard → **Keep unsent drafts after restarting**; turning it off deletes saved drafts). Staged attachments stay only while the app is running. Logging out or leaving a room discards its drafts.

**Messaging**

- Right-click a message, or press the Context Menu key or Shift+F10, to open its actions; replying opens a quoted reply composer and reactions show as chips. The compact **context menu** groups message, copy/forward, and AI actions. Your own text messages offer Edit, Delete is separated from everyday actions, and the footer shows when the message was received. Failed sends put Retry sending at the top.
- **Forward** text messages to any other room; read-state changes are stored locally.
- In direct chats, your own messages show a **Seen at** timestamp derived from the other person's read receipt.
- The composer accepts pasted images and files dropped onto the window (50 MiB per attachment), completes `@` mentions from the room member list, suggests emoji for `:shortcodes:`, and optionally replaces emoticons as you type. The composer toolbar holds every formatting action (Bold, Italic, Strike, Code, Link, Heading, lists, Quote, and code block) under captioned icons; each one wraps the selected draft text. On narrow windows the tools wrap onto more lines and drop their captions, and each icon keeps its tooltip.
- **Voice notes** record straight from the composer with a selectable microphone (up to 4 minutes / 50 MiB); the next voice note can auto-play. Any audio message can be **transcribed with AI** and the transcript inserted into the composer as a draft.
- **Link previews** show a title, summary, and thumbnail under the first web link in a text message. Your homeserver fetches the page; previews are off in encrypted rooms unless enabled in Settings → Appearance.
- **Threads**: replies in a thread are grouped under their first message with a reply count and the latest reply. Click it, or choose **Reply in thread**, to read and answer the thread in a side panel. Side panels (threads and AI) dock beside the chat when at least 800px remain next to the sidebar, and otherwise open over it. Only one panel docks at a time. Files dropped while a thread is open go to that thread, not the main composer.

**AI assistance**

- The composer's compact **AI tools** group keeps Language Tutor, suggested replies, image generation, summarization, and translation one click away. Hover over a tool to see its shortcut. Active image generation keeps a directly accessible Stop control.
- Language Tutor drafts open in a narrow side panel with your text above the corrected text. Edits run only when you press **Check**. **Keep my draft** puts your edited text in the composer, and **Replace draft** puts the corrected text there.
- AI action shortcuts are also listed in Settings → Keyboard.

- Text AI runs on a local OpenAI-compatible endpoint, such as a llama-server you run yourself (it must be a loopback address). Set it up in Settings → AI. Each chat's tutor language is set in its room details and defaults to the default language chosen in Settings → AI.
- Actions: **Ask AI** (answer a question using room context), draft a reply, explain or translate a selected message, rewrite or shorten composer text, summarize a room, identify chat topics and themes, analyze a two-person conversation, and run a per-room chat agent. Keep a per-room **chat goal** (inferred from recent messages, or written by you in Room details or the suggested replies panel) that steers draft replies and suggestions. Without a saved goal, suggested replies show the goal they infer from the chat and suggest saving one for better replies. **Translate chat** into the chat's tutor language batches the room history so a whole conversation can be translated at once, and audio messages can be transcribed (optional transcription model in Settings → AI). Results can be inserted into the composer as a draft or reply.
- Create up to eight named instruction profiles per room, with an optional default. Profiles are managed in the room **Details** panel, stored in local preferences, and are not synced through Matrix.
- AI actions return suggestions only. Nothing is sent as a Matrix message unless you review and send it yourself. The selected text, included chat context, and custom profile instructions are sent only to your local model, so chat content does not leave this computer. Automatic chat-language detection is off until a local endpoint is set. Voice transcription and image generation also stay local. On startup, Pinger removes any online AI API keys and online AI settings saved by earlier versions.

**Room details & media**

- **Room details** opens a panel with the room ID and topic, chat-agent profiles, the member list, an **Invite people** field, and a Leave room button. Search and details stay visible in the header; **Room actions** contains the media gallery, export, favorite, and mute commands. Favorite and muted indicators remain visible beside the room title.
- Room/member avatars and attachments are downloaded from Matrix content URIs and stored in the on-disk media cache; avatars are also cached in memory for the session and resized for display. Missing images use a generated initials icon.
- Clicking an image or video opens the media viewer. Arrow keys step through the loaded images and videos in the timeline or gallery (going past the oldest loaded item loads older history). Images zoom with trackpad pinch, `Ctrl`/`⌘` + scroll, double-click, or the toolbar, and can be copied or saved. Opening an inline video continues from its current position; the viewer does not autoplay.
- Images embedded in Markdown are displayed as links and only open in the system browser when clicked. Automatic downloads reserve unique filenames without overwriting existing files.

**Appearance**

- System default plus twelve themes — Light, Dark, VS Code, OLED black, Bosco, Rosa, Dracula, Midnight, Slate, Solarized, Sepia, Neon — with visual previews, independent accent palettes, and chat wallpapers. Existing theme names and custom colors are preserved; text and focus colors are derived for readability.
- **Native look**: on macOS 26 and later the sidebar uses the system Liquid Glass material when the build includes it, and the window's light or dark appearance follows the app theme. The chat header and composer stay solid. Loading, sign-in, and verification screens are always light. Low-spec, Increase contrast, and Reduce transparency use solid surfaces. Text uses the system font, with an 11px minimum and 14px messages.
- Font size (Small/Medium/Large), app zoom 75–125% (`Ctrl`/`⌘` + `+` / `-` / `0`), compact chat list, room previews, unread badges, network labels for bridged chats, favorite placement (top of list or star only), message animations, 24-hour or relative timestamps, optional hiding of media and deleted messages, balanced line wrapping, and a pointer cursor on clickable controls.
- Motion is restrained and follows the OS reduced-motion preference. Message entrances apply only to new visible arrivals, not history loads, older-page prepends, or receipt updates.
- Low-spec mode (Settings → Appearance → Performance) minimizes CPU, RAM, and GPU usage: it keeps fewer rooms and messages in memory, skips heavy markdown highlighting, audio waveform decoding, automatic link previews, and background language detection, loads images only when opened, flattens decorative gradients/effects, and tightens Go garbage collection and event batching. Links, media controls, spinners, focus rings, and Incognito mode still work. Use the **Restart Pinger** button in Settings after toggling to remove the native glass backdrop on macOS or turn off WebView GPU rendering on Windows and Linux.
- Low-RAM disk cache mode (Settings → Appearance → Performance) keeps cached data on disk (HDD) until needed in RAM: SQLite stores temporary tables on disk (`temp_store = FILE`), disables memory-mapped I/O (`mmap_size = 0`), and caps page cache; link previews are stored in SQLite on disk instead of RAM; media downloads and exports stream directly to/from disk; Go GC runs with tighter headroom (`GOGC=25`) and frees unused pages back to the OS; and the frontend keeps minimal active room/message windows, unloads off-screen image bitmaps promptly, and reads room drafts from disk on demand.

**System tray & notifications**

- Alerts use the operating system's native notification service: Notification Center on macOS, toast notifications on Windows, and the freedesktop notification service on Linux. macOS requires the bundled Pinger app identity; Windows and Linux use system notification settings. Desktop settings control permission, focus, sound and volume, content privacy (sender + preview, sender only, or hidden), and separate alerts for direct messages, mentions, and group messages with a per-category sound choice (Chime, Pulse, Soft, Silent). Banners play the system notification sound: only Silent, a volume of 0, or the sound toggle mutes them, and the other tones do not change it. Muted rooms never notify. Settings → Notifications can open the OS notification settings for Pinger.
- Optional batching combines new messages into one alert; a repeat reminder re-surfaces a still-unread room (after 5, 15, or 60 minutes); one-time codes can alert immediately and copy the code to the clipboard; an optional sound effect plays when a message is sent.
- Reopen the window, mark all rooms read, or quit from the tray menu; the tray icon and tooltip reflect unread activity and follow the system light/dark appearance. Closing the window minimizes to the tray by default (turn off "Minimize to tray when closing the window" in Settings → General, or enable "Quit Pinger when the window closes" to exit instead); the startup preference registers the app with the OS. Clicking a notification focuses the app and opens the relevant room.
- On macOS, the Dock badge and menu-bar number match the sidebar's Needs reply total: rooms awaiting a reply, excluding archived rooms. Both numbers disappear when the total is zero.
- All desktop platforms use the shared Pinger artwork. Windows embeds the ICO in the executable and uses the avatar or Pinger fallback as the toast logo; Linux supplies the window PNG and matches the installed `fi.mau.pinger.desktop` entry for GTK4/Wayland dock icons. macOS uses the bundled ICNS and runtime Dock icon. Notification avatars take priority over fallback artwork.

**Settings** (`Ctrl+,` / `⌘,`)

A searchable dialog with eight tabs. Press `/` (outside a text field) to jump to the search field. Enter opens the best match, ArrowDown moves into the results, and Escape clears the search. Matching words are highlighted, and each tab shows how many settings match.

- **General** — launch at login, tray behavior (minimize to tray, start minimized, quit on close, menu bar icon), download folder and "ask where to save", quick-reaction options, navigation after read/archive, inactive-room age and Archive inactive rooms, voice-note microphone and autoplay.
- **Account** — profile details, typing indicators, content blur (read receipts are still sent when you open a room), log out. An advanced section lists active devices with last-seen details (revoke them, or start an emoji comparison with another verified session), device verification status, room-key export/import protected with a passphrase, and detected chat networks (WhatsApp, Telegram, Instagram, Signal, iMessage, Discord, Slack, SMS).
- **Appearance** — theme, accent, wallpaper, font size, app zoom, message and sidebar layout, link previews, timestamps.
- **Notifications** — permission, enable/focus, sound and volume, content privacy, per-category alerts and tones, batching, repeat reminder, one-time-code handling, sound effects, and a button that opens the OS notification settings for Pinger.
- **Keyboard** — Ctrl+Enter send, emoji suggestions, emoticon replacement, copy timestamps, Up-arrow focus, single-key shortcuts (R, J, K, and the answered key), mark-answered key, full shortcut list.
- **Storage** — database, WAL, and media-cache sizes; clear media cache; optimize the database (VACUUM); storage per chat; cleanup filtered by media type and age. History — messages loaded when a room opens (25–1000).
- **AI** — local model endpoint and model; transcription model, translation language, test.
- **Help** — shortcuts, storage, local AI setup, bridged networks, encryption FAQ, and a report-an-issue link. About shows version and build info, update checks with release notes, and repository, feedback, and license links.

## Keyboard shortcuts

Press `?` in the app (or open Settings → Keyboard) for the authoritative list.

| Shortcut | Action |
| --- | --- |
| `P` | Pin or unpin the selected chat at the top of the list |
| `E` *(configurable)* | Mark the selected room answered |
| `Ctrl+Z` / `⌘Z` | Undo — restore the last answered room |
| `R` | Reply to the focused message |
| `J` / `K` or `↑` / `↓` | Move through the focused timeline |
| `?` | Open Settings → Keyboard (full shortcut list) |
| `/` or `Ctrl+Shift+S` / `⌘⇧S` | Focus room search |
| `Ctrl+K` / `⌘K` | Open the quick switcher |
| `Ctrl+F` / `⌘F` | Search local message history across rooms |
| `Ctrl+,` / `⌘,` | Open Settings |
| `Alt+↑` / `Alt+↓` | Previous / next room |
| `Ctrl+Shift+↑` / `Ctrl+Shift+↓` | Previous / next needs-reply room |
| `Alt+Shift+↑` / `Alt+Shift+↓` | Previous / next unread room |
| `Ctrl+Shift+U` | Filter to needs-reply rooms only |
| `Ctrl+Shift+A` | Show all rooms (clear filters) |
| `Ctrl`/`⌘` + `[` / `]` | Previous / next room filter section (wraps around) |
| `Ctrl+Shift+L` | Jump to the latest messages |
| `Ctrl`/`⌘` + `Shift+T` | Analyze the composer draft with Language Tutor |
| `Ctrl`/`⌘` + `Enter` | Check the edited draft in the Language Tutor (does not replace the composer) |
| `Ctrl`/`⌘` + `1` | In the Language Tutor, keep your edited draft in the composer |
| `Ctrl`/`⌘` + `2` | In the Language Tutor, replace the draft with the correction |
| `Ctrl`/`⌘` + `Shift+B` | Suggest replies |
| `Ctrl`/`⌘` + `Alt` + `1`–`9` / `0` | While suggested replies are open, choose reply 1–10 (`0` is the tenth). Works while typing in the composer and does not send. |
| `Ctrl`/`⌘` + `Shift+J` | Generate an image from the draft for approval |
| `Ctrl`/`⌘` + `Shift+O` | Prepare an AI summary chat |
| `Ctrl`/`⌘` + `Shift+Y` | Translate messages received since your last message |
| `Ctrl`/`⌘` + `Shift+X` | Clear message translations |
| `Ctrl`/`⌘` + `Shift+C` | Analyze the focused message with Language Tutor |
| `Ctrl`/`⌘` + `Shift+D` | Draft a reply to the focused message |
| `Ctrl`/`⌘` + `Shift+E` | Explain the focused message |
| `Ctrl`/`⌘` + `Shift+V` | Transcribe the focused audio message |
| `Ctrl`/`⌘` + `Shift+M` | Start a private model chat |
| `Ctrl`/`⌘` + `Alt` + `1`–`9` | Open a visible room by number |
| `Ctrl`/`⌘` + `+` / `-` / `0` | Zoom in / out / reset app zoom (zooms the image while the media viewer is open) |
| `←` / `→` in the media viewer | Previous / next image or video (in the timeline, going past the oldest loaded item loads older history) |
| `Home` / `End` in the media viewer | First / last loaded image or video |
| `Ctrl`/`⌘` + `C` in the media viewer | Copy the image (not for videos, and not while text is selected) |
| `Ctrl`/`⌘` + `S` in the media viewer | Save the image or video |
| `+` / `-` / `0` in the media viewer | Zoom the image in, out, or reset *(single-key shortcuts)* |
| `Shift` + arrows in a zoomed image | Pan. Dragging and scrolling also pan. |
| Trackpad pinch or `Ctrl` + scroll in the media viewer | Zoom the image |
| `↑` `↓` `Home` `End` | Navigate the room list |
| `Shift+F10` | Open the room actions menu |
| `Home` / `End` | Focus the first / latest message in the timeline |
| `Escape` | Close search or dialog |
| `Tab` / `Shift+Tab` | Move between controls |
| `Enter` or `Ctrl+Enter` / `⌘↩` | Send message *(toggleable in Settings → Keyboard)* |
| `Shift+Enter` | New line in the composer |

Single-key shortcuts (`R`, `J`, `K`, and the answered key) can be turned off in Settings → Keyboard; `Ctrl`/`⌘` shortcuts keep working. Single keys are ignored while typing in the composer or when a dialog is open, except `+` / `-` / `0` in the media viewer.

## Data storage & privacy

| | macOS | Windows | Linux |
| --- | --- | --- | --- |
| **Data directory** | `~/Library/Application Support/gomuks-desktop` | `%AppData%\gomuks-desktop` | `~/.config/gomuks-desktop` |
| **Media cache** | `~/Library/Caches/gomuks-desktop/media` | `%LocalAppData%\gomuks-desktop\media` | `~/.cache/gomuks-desktop/media` |

- The data directory holds the account's SQLite database (`matrix.db`), the preferences database (`preferences.db`), the account registry (`accounts.json`), the Olm pickle key (`crypto.key`), and the legacy `preferences.json` file that is imported into `preferences.db` on first launch.
- The local SQLite cache stores message data, including decrypted event contents. Downloaded media is cached under the user's cache directory; encrypted payloads are decrypted before caching, and cache files are owner-only. Clearing the media cache (Settings → Storage) removes only downloaded media — use OS disk encryption for protection at rest.
- Settings → Storage can export or restore a complete profile backup, including account databases and crypto keys, preferences, local AI chats, cached media, and browser local storage. Backups are unencrypted ZIP files and may contain access tokens, decrypted messages, and decrypted cached media; protect them accordingly. Restore replaces the current profile and restarts Pinger. A failed startup rolls back to the previous profile.
- Saved composer drafts (the 100 most recent, up to 8,000 characters each) are kept as plain text in the app's web storage on this device. Logging out removes drafts; turning off **Keep unsent drafts after restarting** removes all of them.
- Link previews send the link to your homeserver's preview endpoint, which fetches the page. They are on by default for unencrypted rooms and off for encrypted rooms; both can be turned off in Settings → Appearance. Previews are cached in memory only.
- On first launch, data from the legacy Fyne build (`fyne-matrix` data directory and `fi.mau.fyne-matrix` preferences) is migrated into the current data directory; the legacy database is copied with SQLite's online backup API.
- On each launch, data from any account other than the active one is deleted: its database, preferences, and cached media. Removed features' stored data is deleted too: the `relationship-health.db*` files for each account and their retired preference keys. The step is idempotent and ignores missing files.

## Run locally

Targets macOS 13+, Windows x64 (WebView2 Runtime), and Linux x64.

### Using with Beeper

Pinger connects directly to Beeper's Matrix homeserver at `https://matrix.beeper.com/`. It does not create Beeper accounts or pair chat networks.

1. **Register and connect your chats in Beeper first.** [Download the official Beeper app](https://www.beeper.com/download) on mobile or desktop, create your account, and link your supported networks, such as WhatsApp, Telegram, Signal or iMessage. New network logins, QR-code pairing and account linking must be completed in Beeper, not Pinger.
2. **Set a Matrix password for your existing Beeper account.** Email sign-in codes and Google or Apple sign-in are not a Matrix password. Use the password option in Beeper account settings or the account's supported password-reset flow. [Element Web](https://app.element.io/), configured with `https://matrix.beeper.com/`, may offer a **Forgot password** flow for your account. If no password or reset option is available, contact Beeper support rather than creating a separate Matrix account. If you already set a Matrix password, use that password or reset it if forgotten.
3. **Sign in to Pinger.** Choose **Use Beeper Homeserver** on the sign-in screen, or enter `https://matrix.beeper.com/` manually. Use your full Matrix user ID, for example `@your_user:beeper.com`, and your Matrix password. The **Using Beeper with Pinger?** guide repeats these steps and links to the official app.

**Verify the new device:** approve the Pinger session from an existing signed-in Beeper client when supported, or enter your account's Recovery Key or recovery passphrase when Pinger prompts for it. After a session is verified, use **Devices → Verify another session** to compare emoji with another session or respond to an incoming request. A new unverified session may still require the Recovery Key or passphrase because it cannot sync the to-device verification request before encryption setup. Keep your existing Beeper session and recovery information available; signing in does not replace account verification or bridge setup. Never share your password or Recovery Key.

### Prerequisites

- [Go 1.27.5](https://go.dev/dl/); scripts and tasks explicitly select this toolchain
- [Node.js 22+](https://nodejs.org/) with npm
- Wails CLI **v3.1.0** (must match `go.mod`):
  `go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0`
- macOS: Xcode Command Line Tools (`xcode-select --install`)
- Windows: [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) and MinGW-w64 GCC for CGO (MSYS2 UCRT64 is supported; `gcc` must be on `PATH` or under `tools/msys64/ucrt64/bin`)
- Linux: GTK4 and WebKitGTK 6 development libraries (required by Wails on Linux)

Two Go build tags are used throughout: `sqlite_fts5` is required (SQLite full-text search), and `goolm` selects mautrix-go's pure-Go Olm implementation (no libolm needed).

macOS builds also set `private_mac_apis`. It enables the native Liquid Glass window backdrop (macOS 26+), so the sidebar shows the system glass material behind it. Wails only exposes that effect through this tag, which uses private macOS APIs. Builds made with this tag cannot be distributed through the Mac App Store. Without the tag, the app still runs with an opaque window.

### Build and run

From the repository root:

```sh
wails3 generate bindings -f '-tags sqlite_fts5,goolm' -clean=true -ts -i
npm --prefix frontend ci
sh scripts/macos/build-macos-app.sh
open bin/Pinger.app
```

- The script builds the frontend and executable, packages `Pinger.app`, and ad-hoc signs it so macOS can register native notifications. Quit with `Cmd+Q`.
- A plain `go run -tags "sqlite_fts5 goolm" .` launches an unbundled executable, so macOS native notifications are unavailable in that mode.
- The equivalent Task command is `task package:go`.
- Matrix sync events are handled off the UI thread and delivered to the React interface through Wails runtime events.

`go build` creates a plain executable and cannot carry the macOS bundle metadata needed for a stable Finder, Dock, tray, and Notification Center identity. Use the app bundle for native notifications. The bundle is ad-hoc signed for local identity; this is not Developer ID signing or notarization.

### Live development

```sh
wails3 task dev
```

Hot-reloads the frontend via Vite and rebuilds the Go app on change. `go run ./scripts/dev` starts the same `wails3 dev` session from a Go launcher and accepts `WAILS_VITE_PORT` as an override.

To compile directly with `go build` into `bin/pinger-dev` without packaging or installing the app (stopping any previous instance and auto-restarting on Go or frontend edits), run:

```sh
./scripts/dev/hot-reload.sh
```

Pass `--go-only` to skip frontend rebuilds while iterating on Go code, or `--once` to build, stop any running instance, and launch once without watching.

For a native executable without the desktop installer, run `wails3 task build:linux` on Linux or `wails3 task build:windows` on Windows. These write to `bin/`; Windows builds require MinGW-w64 GCC on `PATH`. The Windows ZIP and Linux DEB/AppImage installers are produced by the release workflow; local builds do not create those installer formats.

## Project structure

| Path | Purpose |
| --- | --- |
| `main.go` | Entry point — embeds the frontend, migrates legacy data, and starts the desktop app |
| `desktop/` | Wails application: services, preferences, system tray, attachments |
| `frontend/` | React + TypeScript UI (Vite build, vitest tests) |
| `matrix/` | Matrix client wrapper around gomuks' `hicli` engine |
| `migration/` | First-run migration from the legacy Fyne app |
| `preferences/` | Shared SQLite preference store (global and per-account scopes) |
| `notifications/` | Desktop notification backends (native macOS and fallback) |
| `scripts/` | Dev launchers, packaging, icon generation, CI checks, and release helpers, grouped by subfolder |
| `build/` | Wails build configuration and platform assets |
| `assets/` | Application icons |
| `.github/workflows/` | CI and release pipelines |

## Development & checks

Application artwork is maintained in [assets/pinger.svg](assets/pinger.svg). Regenerate app PNGs, macOS ICNS, Windows ICO, Linux launcher sizes, and browser favicons with `npm --prefix frontend run icons`; verify freshness and native resolutions with `npm --prefix frontend run icons:check`. Both commands need frontend dependencies and the matching Wails CLI (resolved from `PATH`, `GOBIN`, or `GOPATH/bin`; `WAILS_COMMAND` can override it). Task builds, macOS packaging, and release jobs regenerate icons automatically. Local Windows Task builds also embed the ICO and application manifest.

macOS tray artwork uses native monochrome templates; Windows variants follow system appearance rather than the chat theme, and Linux uses a colored mark. Linux alerts without a room avatar use cached application artwork; existing avatar attachments are preserved.

Build the frontend before compiling Go. The same checks run in CI on every push to `main` and pull request; backend checks don't launch a desktop window:

```sh
npm --prefix frontend ci
npm --prefix frontend exec -- playwright install chromium webkit
npm --prefix frontend test
npm --prefix frontend run test:browser
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix frontend audit --audit-level=moderate
export GOTOOLCHAIN=go1.27.5
sh scripts/ci/project-go-packages.sh go test -tags "sqlite_fts5 goolm"
go test -race -count=1 -tags "sqlite_fts5 goolm" ./desktop ./matrix ./preferences
sh scripts/ci/project-go-packages.sh go vet -tags "sqlite_fts5 goolm"
sh scripts/ci/project-go-packages.sh go run honnef.co/go/tools/cmd/staticcheck@v0.8.2 -checks='SA*' -tags sqlite_fts5,goolm
sh scripts/ci/project-go-packages.sh go run golang.org/x/vuln/cmd/govulncheck@v1.9.0 -tags sqlite_fts5,goolm
go build -tags "sqlite_fts5 goolm" .
```

Use `scripts/ci/project-go-packages.sh` for repository-wide Go checks. It lists explicit project-owned package scopes so Go tooling does not descend into packages embedded under `frontend/node_modules`. `go build ./...` without `-tags goolm` also pulls in the native `libolm` C dependency (`olm/olm.h`); always pass `-tags goolm` (or set `GOFLAGS=-tags=goolm`) to use the pure-Go implementation.

Visual review is opt-in: `VISUAL_LABEL=<label> npm --prefix frontend run test:visual` renders the app screens in light and dark, in Chromium and WebKit. It writes screenshots and an `audit.json` (contrast, overlap, small-text, and clipping findings) to `frontend/.vitest/visual/<label>/`. The output is git-ignored and has no stored baseline, so compare screenshots by hand. `VISUAL_SCALE` sets the device scale.

Go tests that need filesystem fixtures are skipped unless `PINGER_DISK_TESTS=1` is set. Hosted CI opts in. Browser tests do not save screenshots or traces, and coverage reports are only generated by explicit coverage runs. Go and browsers can still write build caches and temporary profiles. On macOS with a mounted RAM disk, point `TMPDIR`, `GOTMPDIR`, `GOCACHE`, and `PINGER_TEST_CACHE_DIR` at it to keep those writes off the SSD.

CI also runs 30-second, two-worker fuzz campaigns for local AI endpoint validation, media path parsing, and Matrix message content. To run one locally, use `go test -tags sqlite_fts5,goolm ./matrix -run '^$' -fuzz '^FuzzMessageFromEvent$' -fuzztime=30s -parallel=2`; the other targets are `FuzzValidateLocalHTTPEndpoint` in `./preferences` and `FuzzParseMediaAssetPath` in `./desktop`.

Workflow definitions and external actions are checked by pinned `actionlint`; the build setup is shared in [.github/actions/setup-build/action.yml](.github/actions/setup-build/action.yml). Required job IDs stay `checks`, `windows-checks`, and `linux-checks`. Run the workflow policy and release-asset regressions locally with:

```bash
actionlint
ruby scripts/ci/check-workflows.rb
node --test scripts/release/release-assets.test.mjs scripts/release/release-assets-downloads.test.mjs
```

Windows and Linux PR jobs compile the package tests and native application using the release pipeline's CGO setup. They do not exercise native windows, notifications, or operating-system permissions. Production JavaScript and CSS explicitly target Safari 16 for macOS 13; current Playwright WebKit is not a substitute for testing that minimum operating system.

Frontend performance regressions cover render counts, including that composer typing does not rerender timeline Markdown, and per-render clock/relative formatter reuse. A local formatting microbenchmark measured roughly 311 ms versus 5 ms for 10,000 timestamps; this is not a whole-application frame-rate or memory benchmark. `npm run bench` additionally measures the large-history timeline helpers — merging, append detection, anchor adjustment, and redaction filtering across 10,000-message histories — under time budgets; large-history virtualization itself remains a separate change.

### Dependency maintenance

[Dependabot](.github/dependabot.yml) checks Go, frontend, and GitHub Actions dependencies every Monday at 06:00 UTC, with at most three open version-update PRs per ecosystem. Patch/minor updates are grouped to reduce CI churn; React and its types stay together. Go and npm security updates have separate groups and do not wait for the weekly version-update schedule. Wails Go, CLI, and JavaScript runtime upgrades remain coordinated manually so their versions stay aligned. Vulnerability scans gate reachable Go findings and moderate-or-higher npm advisories; module-only advisories must still be reviewed separately.

The [auto-merge workflow](.github/workflows/dependabot-auto-merge.yml) queues squash merges only for verified, same-repository Dependabot PRs whose highest update is patch or minor. Major and unclassified updates remain manual. It never checks out or executes PR code. Repository auto-merge must be enabled, and `main` must require the GitHub Actions `checks`, `windows-checks`, and `linux-checks` jobs, an up-to-date branch, and resolved review conversations. These settings are enabled on this repository; administrator bypass is retained for maintainer operations. Keep the required check names aligned if CI jobs are renamed.

By default, the workflow uses `GITHUB_TOKEN`, whose merges do not trigger normal push-triggered CI or release workflows. To preserve those downstream workflows, add a repository Actions secret named `DEPENDABOT_AUTO_MERGE_TOKEN` containing a repository-scoped fine-grained personal access token with **Contents: Read and write** and **Pull requests: Read and write** permissions. For GitHub Actions updates, also grant **Workflows: Read and write**. Store it directly in GitHub, never in the repository. The workflow uses that token when present; no automatic PR approval or review-permission setting is needed.

## Releases

Every push to `main` runs the complete CI workflow and builds universal (arm64 + amd64) macOS binaries on `macos-26-intel`, x64 Windows binaries on `windows-latest`, and x64 Linux binaries on `ubuntu-24.04`; these main-branch builds validate packaging but do not publish a release. Pushing a protected `vMAJOR.MINOR` or `vMAJOR.MINOR.PATCH` tag publishes a numbered stable GitHub release, verifies all four uploaded platform packages against `checksums.txt` and GitHub asset digests, then updates Homebrew, Debian APT, and WinGet. Manual dispatch builds packages without publication by default; set `publish=true` explicitly to publish a stable release.

Release packages are unsigned: the macOS app is ad-hoc signed and `pinger.exe` has no Authenticode signature, so first launch can show Gatekeeper or SmartScreen warnings.

After publication, the workflow updates the [Homebrew tap](https://github.com/cataWalter/homebrew-tap) with the macOS DMG URL and SHA-256 checksum. Install with `brew install --cask catawalter/tap/pinger`, or update an existing installation with `brew update && brew upgrade --cask pinger`.

The release workflow explicitly calls the APT and WinGet workflows after the build succeeds; it does not rely on `release: published` events generated by `GITHUB_TOKEN`. Main-branch releases and stable tags are both distributed automatically. Publication requires `TAP_GITHUB_TOKEN`, `GPG_PRIVATE_KEY` matching the APT repository's public key, and `WINGET_TOKEN` for the WinGet fork/PR. An encrypted signing key can use the optional `GPG_PASSPHRASE` secret. Private signing material is never uploaded.

Manual Homebrew, APT, and WinGet runs default to `dry_run=true`: they download an exact platform asset, verify its release checksum and available GitHub digest, then validate and upload metadata without pushing. APT dry runs sign with an ephemeral validation key and verify both signatures; production uses the configured repository key. WinGet validates all three manifests against pinned Microsoft schemas and uses the actual ZIP's nested `pinger.exe`; rerunning submission updates the existing branch/PR instead of opening a duplicate. Schema checks do not prove Microsoft acceptance or installation on a native Windows device.

```bash
gh workflow run ci.yml --ref main
gh workflow run release.yml --ref main -f publish=false
gh workflow run update-tap.yml --ref main -f tag=v0.13 -f dry_run=true
gh workflow run update-deb-repo.yml --ref main -f tag=v0.13 -f dry_run=true
gh workflow run winget-submission.yml --ref main -f tag=v0.13 -f dry_run=true
gh workflow run dependabot-auto-merge.yml --ref main
```

The committed `package-lock.json` makes npm the canonical package manager for CI and release builds. The root Taskfile also has optional Bun, pnpm, and Yarn adapters for local use, but those paths are not covered by CI and have no committed lockfiles.

| Artifact | Contents |
| --- | --- |
| `Pinger-<version>-macos-universal.dmg` | Ad-hoc-signed app; `/Applications` symlink |
| `Pinger-<version>-windows-amd64.zip` | Unsigned `pinger.exe`, with embedded icon and manifest |
| `Pinger-<version>-linux-amd64.deb` | Debian package for Linux x64 |
| `Pinger-<version>-linux-amd64.AppImage` | Portable AppImage for Linux x64 |
| `checksums.txt` | SHA-256 manifest for all packages |

Desktop release builds embed version, commit, and build timestamp via ldflags; other builds report `dev`.

## License

AGPL-3.0-or-later, matching the embedded gomuks `hicli` engine. See [gnu.org/licenses](https://www.gnu.org/licenses/agpl-3.0.html) for the license text.
