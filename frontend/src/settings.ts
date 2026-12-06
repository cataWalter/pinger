import { fuzzyScore } from './fuzzy'

export type SettingsTab = 'General' | 'Account' | 'Appearance' | 'Notifications' | 'Keyboard' | 'Storage' | 'AI' | 'Help'

export const SETTINGS_TABS: SettingsTab[] = ['General', 'Account', 'Appearance', 'Notifications', 'Keyboard', 'Storage', 'AI', 'Help']

export type SettingsEntry = {
  id: string
  tab: SettingsTab
  title: string
  description: string
  keywords?: string
  anchor?: string
}

export const settingsEntries: SettingsEntry[] = [
  { id: 'general.language', tab: 'General', title: 'Language', description: 'Choose the language used for Pinger menus and screens.', keywords: 'language locale translation system english italian spanish german french' },
  { id: 'general.launch-at-login', tab: 'General', title: 'Launch Pinger at login', description: 'Start Pinger automatically when you sign in.', keywords: 'startup autostart sign in' },
  { id: 'general.minimize-to-tray', tab: 'General', title: 'Minimize to tray when closing the window', description: 'Keep Pinger in the menu bar instead of quitting.', keywords: 'tray close window quit' },
  { id: 'general.start-minimized', tab: 'General', title: 'Start minimized', description: 'Open Pinger in the menu bar when it launches.', keywords: 'startup tray hidden launch' },
  { id: 'general.quit-on-close', tab: 'General', title: 'Quit Pinger when the window closes', description: 'Fully quit instead of staying in the menu bar.', keywords: 'close quit exit window' },
  { id: 'general.menu-bar-icon', tab: 'General', title: 'Show menu bar icon', description: 'Show the Pinger icon in the system menu bar.', keywords: 'menu bar status tray icon' },
  { id: 'general.download-folder', tab: 'General', title: 'Download folder', description: 'Where downloaded media and files are saved.', keywords: 'downloads save location directory path' },
  { id: 'general.ask-where-to-save', tab: 'General', title: 'Ask where to save each download', description: 'Choose a folder for every download.', keywords: 'downloads save ask location' },
  { id: 'general.double-click-message', tab: 'General', title: 'Double-click a message', description: 'Choose what a double-click on a message does.', keywords: 'double click reply react' },
  { id: 'general.quick-reaction-picker', tab: 'General', title: 'Show quick reaction picker', description: 'Open a small emoji picker on a message.', keywords: 'reaction emoji picker quick' },
  { id: 'general.default-reaction', tab: 'General', title: 'Default reaction', description: 'Sent directly when the quick picker is turned off.', keywords: 'reaction emoji thumbs up default' },
  { id: 'general.quick-reaction-set', tab: 'General', title: 'Quick reaction set', description: 'Use the built-in frequent set or your own emoji.', keywords: 'reaction emoji frequent custom set' },
  { id: 'general.custom-quick-reactions', tab: 'General', title: 'Custom quick reactions', description: 'Up to 6 emoji, separated by spaces.', keywords: 'reaction emoji custom list' },
  { id: 'general.after-read-state', tab: 'General', title: "After changing a room's read state", description: 'Choose where to go after marking a room read or unread.', keywords: 'read unread next room inbox' },
  { id: 'general.after-archiving', tab: 'General', title: 'After archiving a room', description: 'Choose what opens after the selected room is archived.', keywords: 'archive next room' },
  { id: 'general.inactive-room-age', tab: 'General', title: 'Inactive room age', description: 'Set the number of days without activity before a room is archived.', keywords: 'archive inactive days old age' },
  { id: 'general.automatic-inactive-archive', tab: 'General', title: 'Automatically archive inactive rooms', description: 'Automatically archive rooms after the inactive-room age has passed.', keywords: 'archive inactive automatic auto cleanup' },
  { id: 'general.archive-inactive-rooms', tab: 'General', title: 'Archive inactive rooms', description: 'Archive every room that has been inactive for the chosen number of days.', keywords: 'archive cleanup rooms inactive' },
  { id: 'general.voice-note-microphone', tab: 'General', title: 'Voice-note microphone', description: 'Choose the input used for recording.', keywords: 'audio mic voice record input device' },
  { id: 'general.auto-play-next-voice-note', tab: 'General', title: 'Auto-play next voice note', description: 'Play the following voice note automatically.', keywords: 'audio voice autoplay' },
  { id: 'general.default-send-later-delay', tab: 'General', title: 'Default Send Later delay', description: 'Initial scheduled-send time, in minutes (1–10080).', keywords: 'schedule send later delay minutes' },
  { id: 'general.default-remind-later-delay', tab: 'General', title: 'Default Remind Later delay', description: 'Initial reminder time, in minutes (1–10080).', keywords: 'schedule remind later delay minutes reminder' },
  { id: 'general.schedule-time-suggestions', tab: 'General', title: 'Schedule time suggestions', description: 'Enter 1–6 comma-separated delays in minutes.', keywords: 'schedule suggestions delay minutes' },

  { id: 'account.details', tab: 'Account', title: 'Account details', description: 'Your user ID, homeserver, device and verification status.', keywords: 'profile user id homeserver device verified', anchor: '.account-details' },
  { id: 'account.send-typing', tab: 'Account', title: 'Send typing indicators', description: 'Let others see when you are typing.', keywords: 'typing privacy indicator' },
  { id: 'account.content-blur', tab: 'Account', title: 'Content blur', description: 'Blur message text, names, and room images until hovered or focused. Read receipts are still sent when you open a room.', keywords: 'privacy hidden blur hover focus messages names read receipts' },
  { id: 'account.log-out', tab: 'Account', title: 'Log out', description: 'Sign out and clear the local session data.', keywords: 'sign out logout session exit' },

  { id: 'appearance.theme', tab: 'Appearance', title: 'Theme', description: 'Choose the conversation surface.', keywords: 'dark light mode oled black color scheme dracula midnight slate solarized sepia neon' },
  { id: 'appearance.font-size', tab: 'Appearance', title: 'Font size', description: 'Adjust room and message text.', keywords: 'font text size readability' },
  { id: 'appearance.app-zoom', tab: 'Appearance', title: 'App zoom', description: 'Scale the full interface.', keywords: 'zoom scale magnification' },
  { id: 'appearance.bubble-color', tab: 'Appearance', title: 'Outgoing message color', description: 'Choose a color for your messages.', keywords: 'bubble colour green outgoing' },
  { id: 'appearance.accent-color', tab: 'Appearance', title: 'Theme accent', description: 'Choose an accent. Message color follows it until you pick one.', keywords: 'accent palette forest ocean rose gold neon custom color hex' },
  { id: 'appearance.chat-wallpaper', tab: 'Appearance', title: 'Chat wallpaper', description: 'Add a subtle background to conversations.', keywords: 'background wallpaper meadow tide rose' },
  { id: 'appearance.pointer-cursor', tab: 'Appearance', title: 'Use pointer cursor on clickable controls', description: 'Show a pointer cursor over buttons and links.', keywords: 'cursor pointer mouse' },
  { id: 'appearance.room-previews', tab: 'Appearance', title: 'Show room previews', description: 'Show the last message in the room list.', keywords: 'sidebar preview last message' },
  { id: 'appearance.unread-counts', tab: 'Appearance', title: 'Show unread counts', description: 'Show unread message badges in the room list.', keywords: 'sidebar badge unread count' },
  { id: 'appearance.compact-chat-list', tab: 'Appearance', title: 'Compact chat list', description: 'Fit more rooms in the sidebar.', keywords: 'sidebar compact density list' },
  { id: 'appearance.network-icons', tab: 'Appearance', title: 'Show network labels in the chat list', description: 'Mark bridged chats with their network.', keywords: 'sidebar bridge network whatsapp telegram' },
  { id: 'appearance.favorite-chats', tab: 'Appearance', title: 'Favorite chats', description: 'List favorite rooms first, or only mark them with a star.', keywords: 'sidebar favorites pinned star' },
  { id: 'appearance.low-spec', tab: 'Appearance', title: 'Low-spec mode', description: 'Minimize CPU, RAM, and GPU usage: turn off visual effects, skip link previews, and open images on demand.', keywords: 'performance slow cpu ram memory gpu low spec animations effects blur shadows transitions smooth restart' },
  { id: 'storage.disk-cache', tab: 'Appearance', title: 'Low-RAM disk cache mode', description: 'Store caches, link previews, and SQLite temp data on HDD until needed in RAM.', keywords: 'low ram memory hdd disk swap cache storage performance sqlite mmap' },
  { id: 'appearance.message-animations', tab: 'Appearance', title: 'Animate new messages', description: 'Animate messages as they arrive.', keywords: 'animation motion new messages' },
  { id: 'appearance.show-timestamps', tab: 'Appearance', title: 'Show message timestamps', description: 'Display the date and time next to each message.', keywords: 'date time clock timestamps' },
  { id: 'appearance.hide-media', tab: 'Appearance', title: 'Hide images and videos', description: 'Show placeholders instead of media.', keywords: 'media images videos hide' },
  { id: 'appearance.link-previews', tab: 'Appearance', title: 'Show link previews', description: 'Show a title and summary under messages with links. Your homeserver fetches the page.', keywords: 'url link preview embed card' },
  { id: 'appearance.link-previews-encrypted', tab: 'Appearance', title: 'Show link previews in encrypted rooms', description: 'Your homeserver would see links from encrypted chats.', keywords: 'url link preview encrypted privacy e2ee' },
  { id: 'appearance.hide-deleted', tab: 'Appearance', title: 'Hide deleted messages', description: 'Keep removed messages out of the timeline.', keywords: 'deleted removed redacted hide' },
  { id: 'appearance.balanced-text', tab: 'Appearance', title: 'Balance message line wrapping', description: 'Wrap long lines evenly.', keywords: 'wrap text balance' },
  { id: 'appearance.24-hour-clock', tab: 'Appearance', title: 'Use a 24-hour clock', description: 'Show times in 24-hour format.', keywords: 'time clock 24 hour' },
  { id: 'appearance.relative-timestamps', tab: 'Appearance', title: 'Use relative timestamps', description: 'Show times like "2 minutes ago".', keywords: 'time relative ago' },

  { id: 'notifications.system-permission', tab: 'Notifications', title: 'System permission', description: 'Allow Pinger to post desktop alerts.', keywords: 'permission notification centre macos allow' },
  { id: 'notifications.enabled', tab: 'Notifications', title: 'Enable notifications', description: 'Show alerts for new messages.', keywords: 'notification alerts enable' },
  { id: 'notifications.focused', tab: 'Notifications', title: 'Notify while Pinger is focused', description: 'Alert even when the app is open.', keywords: 'notification focused active window' },
  { id: 'notifications.sound', tab: 'Notifications', title: 'Play a notification sound', description: 'Play a sound with each alert.', keywords: 'notification sound alert' },
  { id: 'notifications.volume', tab: 'Notifications', title: 'Notification volume', description: 'Adjust the alert tone level.', keywords: 'volume alert sound level' },
  { id: 'notifications.privacy', tab: 'Notifications', title: 'Notification content', description: 'Control what appears outside the app.', keywords: 'privacy preview sender content hidden' },
  { id: 'notifications.direct', tab: 'Notifications', title: 'Direct message alerts', description: 'Alert for one-to-one chats.', keywords: 'notification dm direct message' },
  { id: 'notifications.mentions', tab: 'Notifications', title: 'Mention alerts', description: 'Alert when someone mentions you.', keywords: 'notification mention' },
  { id: 'notifications.group', tab: 'Notifications', title: 'Group message alerts', description: 'Alert for group chats.', keywords: 'notification group room' },
  { id: 'notifications.sound-direct', tab: 'Notifications', title: 'Direct message tone', description: 'Sound played for this kind of alert.', keywords: 'sound tone direct chime' },
  { id: 'notifications.sound-mention', tab: 'Notifications', title: 'Mention tone', description: 'Sound played for this kind of alert.', keywords: 'sound tone mention chime' },
  { id: 'notifications.sound-group', tab: 'Notifications', title: 'Group message tone', description: 'Sound played for this kind of alert.', keywords: 'sound tone group chime' },
  { id: 'notifications.batch', tab: 'Notifications', title: 'Batch new messages', description: 'Combine messages from the same room into one alert.', keywords: 'notification batch group combine' },
  { id: 'notifications.repeat', tab: 'Notifications', title: 'Repeat unread reminder', description: 'Remind you once about a room that is still unread.', keywords: 'notification reminder unread repeat' },
  { id: 'notifications.otp-immediate', tab: 'Notifications', title: 'Notify one-time codes immediately', description: 'Alert as soon as a login code arrives.', keywords: 'notification otp code login' },
  { id: 'notifications.otp-copy', tab: 'Notifications', title: 'Copy one-time codes automatically', description: 'Copy login codes to the clipboard.', keywords: 'notification otp code copy clipboard' },
  { id: 'notifications.sound-effects', tab: 'Notifications', title: 'Sound effects', description: 'Chat sounds play while Pinger is focused.', keywords: 'sound effects incoming outgoing received sent message' },

  { id: 'keyboard.ctrl-enter', tab: 'Keyboard', title: 'Use Ctrl + Enter to send', description: 'Send a message with Ctrl + Enter.', keywords: 'send enter composer' },
  { id: 'keyboard.keep-drafts', tab: 'Keyboard', title: 'Keep unsent drafts after restarting', description: 'Save unsent messages on this device so they return after Pinger restarts. Turning this off removes saved drafts. On by default.', keywords: 'draft unsent message restore save persist composer' },
  { id: 'keyboard.emoji-autocomplete', tab: 'Keyboard', title: 'Suggest emoji for :shortcodes:', description: 'Complete :shortcodes: as you type.', keywords: 'emoji autocomplete shortcode' },
  { id: 'keyboard.emoticon-replacement', tab: 'Keyboard', title: 'Replace emoticons as you type', description: 'Turn :-) into an emoji while typing and when sending. On by default.', keywords: 'emoticon emoji replace' },
  { id: 'keyboard.custom-emoticon-replacements', tab: 'Keyboard', title: 'Custom emoji replacements', description: 'Choose which emoji a text symbol becomes.', keywords: 'emoticon emoji custom mapping symbol', anchor: '#emoticon-replacement-editor' },
  { id: 'keyboard.copy-timestamp', tab: 'Keyboard', title: 'Include timestamps when copying messages', description: 'Add the time to copied text.', keywords: 'clipboard copy timestamp' },
  { id: 'keyboard.arrow-up-focus', tab: 'Keyboard', title: 'Use Up to focus the message list when the composer is empty', description: 'Move focus to the timeline with the Up arrow.', keywords: 'up arrow focus timeline composer' },
  { id: 'keyboard.single-keys', tab: 'Keyboard', title: 'Enable single-key shortcuts (R, J, K and the answered key)', description: 'Reply, navigate and mark rooms without modifiers.', keywords: 'single key shortcuts r j k' },
  { id: 'keyboard.mark-answered', tab: 'Keyboard', title: 'Mark answered shortcut', description: 'Use one letter to mark the selected room answered.', keywords: 'shortcut answered key letter' },
  { id: 'keyboard.reference', tab: 'Keyboard', title: 'Keyboard shortcuts', description: 'Every shortcut Pinger understands.', keywords: 'shortcut keys reference list', anchor: '.keyboard-shortcut-list' },

  { id: 'history.initial-messages', tab: 'Storage', title: 'Messages to load', description: 'Load this many recent messages when opening a room.', keywords: 'history messages load count limit' },

  { id: 'devices.list', tab: 'Account', title: 'Active devices', description: 'Signed-in devices and when they were last active.', keywords: 'devices sessions list', anchor: '.device-row' },
  { id: 'devices.revoke', tab: 'Account', title: 'Revoke device', description: 'Sign a device out of this account.', keywords: 'revoke device sign out remove', anchor: '.device-row .settings-command' },

  { id: 'storage.data-folder', tab: 'Storage', title: 'Data folder', description: 'Where Pinger keeps its database, keys and preferences.', keywords: 'data folder location directory move appdata storage restart' },
  { id: 'storage.summary', tab: 'Storage', title: 'Local storage', description: 'Sizes of the local database and media cache.', keywords: 'storage disk usage database cache', anchor: '.storage-summary' },
  { id: 'storage.clear-cache', tab: 'Storage', title: 'Clear media cache', description: 'Delete cached media files. Messages and keys are kept.', keywords: 'storage cache clear media delete' },
  { id: 'storage.cache-limit', tab: 'Storage', title: 'Media cache size limit', description: 'Automatically trim oldest cached media files when total size exceeds this limit.', keywords: 'storage cache size limit automatic retention cleanup' },
  { id: 'storage.cache-age', tab: 'Storage', title: 'Delete cached media older than', description: 'Automatically remove cached media files older than this age.', keywords: 'storage cache age expiration days automatic cleanup' },
  { id: 'storage.optimize', tab: 'Storage', title: 'Optimize database', description: 'Compact the local database to reclaim space.', keywords: 'storage database optimize compact' },
  { id: 'storage.by-chat', tab: 'Storage', title: 'Storage by chat', description: 'See how much space each chat uses and clean it up.', keywords: 'storage per chat room usage cleanup', anchor: '.chat-storage' },
  { id: 'storage.clear-matching', tab: 'Storage', title: 'Clear matching cached media', description: 'Remove cached media for the selected chats.', keywords: 'storage cleanup media age type' },
  { id: 'storage.export-recent', tab: 'Storage', title: 'Export recent messages for all chats', description: 'Save the newest messages of every chat as text files in a folder.', keywords: 'storage export download backup messages chats history transcript recent last' },

  { id: 'security.verification', tab: 'Account', title: 'Device verification', description: 'Whether this device is verified with your account.', keywords: 'security encryption verified device', anchor: '.settings-note' },
  { id: 'security.backup-passphrase', tab: 'Account', title: 'Backup passphrase', description: 'Protect the exported key backup with a passphrase.', keywords: 'security passphrase backup keys' },
  { id: 'security.confirm-passphrase', tab: 'Account', title: 'Confirm passphrase', description: 'Repeat the backup passphrase.', keywords: 'security passphrase confirm' },
  { id: 'security.export-keys', tab: 'Account', title: 'Export room keys', description: 'Save an encrypted copy of your room keys.', keywords: 'security export backup keys download' },
  { id: 'security.import-passphrase', tab: 'Account', title: 'Import passphrase', description: 'Passphrase of the backup file you are importing.', keywords: 'security import passphrase' },
  { id: 'security.import-file', tab: 'Account', title: 'Import room key file', description: 'Restore room keys from a backup file.', keywords: 'security import backup file restore' },

  { id: 'ai.provider', tab: 'AI', title: 'Text AI provider', description: 'Run chat replies, the Language Tutor, and chat goals on a local model or an online service.', keywords: 'ai provider local online openrouter groq cline remote cloud', anchor: '.ai-provider-settings' },
  { id: 'ai.connection', tab: 'AI', title: 'Local model', description: 'Connect Pinger to a llama-server or other OpenAI-compatible server on this computer.', keywords: 'ai llm model endpoint local', anchor: '.ai-local-settings' },
  { id: 'ai.endpoint', tab: 'AI', title: 'Local endpoint', description: 'Address of the local OpenAI-compatible server, such as http://localhost:8080.', keywords: 'ai endpoint url server address local' },
  { id: 'ai.model', tab: 'AI', title: 'Model name (optional)', description: 'Model served by the endpoint.', keywords: 'ai model name' },
  { id: 'ai.tutor-language', tab: 'AI', title: 'Language Tutor languages', description: 'Choose the languages you are learning, the default language, and the languages you know. Each chat can set its own tutor language in room details.', keywords: 'ai tutor language learn study explanation turkish italian translation grammar' },
  { id: 'ai.detect-chat-language', tab: 'AI', title: 'Detect chat language automatically', description: 'Set the learning language of each unarchived chat from its latest 10 messages on your local model. A language you choose for a chat is kept.', keywords: 'ai language detect automatic chat learning tutor local' },
  { id: 'ai.test', tab: 'AI', title: 'Test endpoint', description: 'Check that the local endpoint answers.', keywords: 'ai test connection endpoint' },
  { id: 'ai.local-fallback', tab: 'AI', title: 'Local servers (failover)', description: 'Backup localhost servers tried in order when the local model fails. Check each server\'s health.', keywords: 'ai local backup failover fallback server servers endpoint health llama ollama', anchor: '.ai-local-fallback' },
  { id: 'ai.online', tab: 'AI', title: 'Online AI service', description: 'Use OpenRouter, Groq, Cline, or another HTTPS service. Paste a token to set it up automatically.', keywords: 'ai online openrouter groq cline token api key consent remote cloud service model', anchor: '.ai-online-settings' },
  { id: 'ai.agents', tab: 'AI', title: 'Chat agents', description: 'Create named agents with instructions for private model chats, and choose a default for new chats.', keywords: 'agent agents role persona instructions private local ai chat default', anchor: '.local-ai-agent-settings' },
  { id: 'ai.prompts', tab: 'AI', title: 'AI prompts and tuning', description: 'Edit the instructions, temperature (0.6 to 2), and token limit for each AI feature.', keywords: 'ai prompt prompts instructions system temperature max tokens tune agent summarize translate reply tone', anchor: '.ai-prompts-settings' },
  { id: 'integrations.networks', tab: 'Account', title: 'Detected chat networks', description: 'Bridged networks found in your chats.', keywords: 'bridges whatsapp telegram signal integration', anchor: '.integration-status' },

  { id: 'help.keyboard', tab: 'Help', title: 'Keyboard shortcuts', description: 'A quick tour of the shortcuts Pinger uses.', keywords: 'help shortcuts' },
  { id: 'help.storage', tab: 'Help', title: 'Storage and media', description: 'How clearing the media cache affects your messages.', keywords: 'help storage media cache' },
  { id: 'help.ai', tab: 'Help', title: 'AI providers', description: 'Pinger connects to a llama-server you run yourself, or to an online service such as OpenRouter. Set them up in the AI tab.', keywords: 'help ai llama local model online openrouter' },
  { id: 'help.networks', tab: 'Help', title: 'Chat networks', description: 'Set up bridged chats through your homeserver or the official Beeper app before using Pinger.', keywords: 'help bridges pairing whatsapp telegram signal imessage beeper account onboarding' },
  { id: 'help.encryption', tab: 'Help', title: 'Encryption and room keys', description: 'Export room keys from Security and protect the file with a passphrase.', keywords: 'help encryption keys backup' },
  { id: 'help.report-issue', tab: 'Help', title: 'Report an issue', description: 'Open the issue tracker on GitHub.', keywords: 'help report bug issue github' },

  { id: 'about.update', tab: 'Help', title: 'Check for updates', description: 'Look for a newer Pinger release.', keywords: 'about update version upgrade release' },
  { id: 'about.repository', tab: 'Help', title: 'Project repository', description: 'Source code for Pinger.', keywords: 'about github repository source code' },
  { id: 'about.feedback', tab: 'Help', title: 'Send feedback or report an issue', description: 'Open the issue tracker on GitHub.', keywords: 'about feedback issue github' },
  { id: 'about.license', tab: 'Help', title: 'License', description: 'Terms Pinger is released under.', keywords: 'about license agpl gpl', anchor: 'a[href*="LICENSE"]' },
]

export function localizedSettingsEntries(translate: (key: string) => string) {
  return settingsEntries.map((entry) => {
    const tab = translate(`settings.tabs.${entry.tab.toLowerCase()}`)
    const title = entry.id === 'general.language' ? translate('settings.language') : entry.title
    const description = entry.id === 'general.language' ? translate('settings.languageHint') : entry.description
    const aliases = [entry.keywords, tab !== entry.tab ? tab : '', title !== entry.title ? entry.title : ''].filter(Boolean)
    return { ...entry, title, description, keywords: aliases.join(' ') }
  })
}

function scoreEntry(entry: SettingsEntry, terms: string[]) {
  const title = entry.title.toLowerCase()
  const text = `${entry.title} ${entry.description} ${entry.keywords ?? ''}`.toLowerCase()
  let score = 0
  for (const term of terms) {
    if (title === term) score += 120
    else if (title.startsWith(term)) score += 90
    else if (title.includes(term)) score += 70
    else if (text.includes(term)) score += 40
    else {
      const fuzzy = fuzzyScore(term, title) ?? fuzzyScore(term, text)
      if (fuzzy === null) return 0
      score += Math.min(30, Math.max(4, fuzzy / 4))
    }
  }
  return score
}

export function searchSettings(query: string, entries: SettingsEntry[] = settingsEntries) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return []
  const ranked: { entry: SettingsEntry; score: number }[] = []
  for (const entry of entries) {
    const score = scoreEntry(entry, terms)
    if (score > 0) ranked.push({ entry, score })
  }
  return ranked
    .sort((left, right) => right.score - left.score
      || SETTINGS_TABS.indexOf(left.entry.tab) - SETTINGS_TABS.indexOf(right.entry.tab)
      || left.entry.title.localeCompare(right.entry.title))
    .map((item) => item.entry)
}

export function groupSettingsByTab(entries: SettingsEntry[]) {
  const grouped = new Map<SettingsTab, SettingsEntry[]>()
  for (const tab of SETTINGS_TABS) {
    const matches = entries.filter((entry) => entry.tab === tab)
    if (matches.length > 0) grouped.set(tab, matches)
  }
  return grouped
}
