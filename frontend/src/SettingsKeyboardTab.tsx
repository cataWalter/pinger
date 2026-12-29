import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, FileText, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react'
import { parseCustomEmoticonReplacements, type EmoticonReplacement } from './composerText'
import { AI_ACTION_SHORTCUTS } from './aiSettings'
import { preferenceBoolean, preferenceString } from './appShared'
import { PreferenceToggle, SettingRow, SettingsAdvanced, SettingsGroup, SettingsSection, type PreferenceTabProps } from './SettingsControls'

type KeyboardSettingsTabProps = PreferenceTabProps & {
  onManageSnippets: () => void
}

export function KeyboardSettingsTab({ preferences, onPreferenceChange, onManageSnippets }: KeyboardSettingsTabProps) {
  const { t } = useTranslation()
  const [customEmoticonDraft, setCustomEmoticonDraft] = useState<EmoticonReplacement[]>(() => parseCustomEmoticonReplacements(preferenceString(preferences, 'emoji.emoticon_replacements', '')))
  const [customEmoticonStatus, setCustomEmoticonStatus] = useState('')
  const [shortcutSearchQuery, setShortcutSearchQuery] = useState('')
  const answeredShortcut = preferenceString(preferences, 'shortcuts.mark_answered', 'E').trim().toUpperCase() || 'E'
  const singleKeysEnabled = preferenceBoolean(preferences, 'shortcuts.single_keys', true)
  const keyboardShortcuts: [string, string][] = [
    ['Ctrl / ⌘ + K', 'Quick switch rooms'],
    ['Ctrl / ⌘ + F', 'Search messages'],
    ['Ctrl / ⌘ + ,', 'Open settings'],
    ['/ or Ctrl / ⌘ + Shift + S', 'Focus room search'],
    ['/ in Settings', 'Search settings'],
    ['Alt + ↑ / ↓', 'Switch rooms'],
    ['Alt + Shift + ↑ / ↓', 'Switch unread rooms'],
    ['U', 'Jump to the first unread message in a conversation (single-key shortcut)'],
    ['Ctrl / ⌘ + Shift + ↑ / ↓', 'Switch needs-reply rooms'],
    ['Ctrl / ⌘ + Shift + H', 'Show archived rooms'],
    ['Ctrl / ⌘ + Shift + R', 'Show unanswered rooms'],
    ['Ctrl / ⌘ + Shift + F', 'Show favorite rooms'],
    ['Ctrl / ⌘ + 1–6', 'Show a room filter section (numbers follow the sidebar order)'],
    ['Ctrl / ⌘ + [ / ]', 'Previous / next room filter section (wraps around)'],
    ['Ctrl / ⌘ + Alt + 1–9', 'Open a visible room by number'],
    ['Drag a room filter', 'Reorder the room filter sections (saved)'],
    ['Ctrl / ⌘ + + / -', 'Adjust app zoom'],
    ['Ctrl / ⌘ + 0', 'Reset app zoom'],
    ['← / → in media viewer', 'Previous / next image or video'],
    ['Home / End in media viewer', 'First / last loaded image or video'],
    ['Ctrl / ⌘ + C in media viewer', 'Copy image'],
    ['Ctrl / ⌘ + S in media viewer', 'Save image or video'],
    ['+ / - / 0 in media viewer', 'Zoom image in, out, or reset (single-key shortcuts)'],
    ['Shift + arrows in media viewer', 'Pan zoomed image'],
    ['Pinch or Ctrl + scroll in media viewer', 'Zoom image'],
    ['Ctrl / ⌘ + Shift + P', 'Toggle content blur'],
    ['Ctrl / ⌘ + Shift + I', 'Toggle hiding images and videos'],
    ...Object.values(AI_ACTION_SHORTCUTS).map<[string, string]>(({ key, description }) => [`Ctrl / ⌘ + Shift + ${key}`, description]),
    ['Ctrl / ⌘ + Alt + 1–0', 'Choose a suggested reply (0 is the tenth)'],
    ['Ctrl / ⌘ + Enter', 'Check draft in Language Tutor'],
    ['Ctrl / ⌘ + 1', 'Keep my draft in Language Tutor'],
    ['Ctrl / ⌘ + 2', 'Replace draft with Language Tutor correction'],
    ['Ctrl / ⌘ + Shift + A', 'Show all rooms'],
    ['Ctrl / ⌘ + Shift + U', 'Show needs-reply rooms'],
    ['Ctrl / ⌘ + Shift + M', 'Start a private model chat'],
    ['Ctrl / ⌘ + Shift + G', 'Add or remove private chat from All rooms'],
    ['Ctrl / ⌘ + Shift + L', 'Jump to latest messages'],
    ['↑ / ↓ / Home / End', 'Navigate the room list'],
    ['Shift + F10', 'Open room actions'],
    ['↑ / ↓ or J / K', 'Navigate the focused timeline'],
    ['U in the timeline', 'Jump to the first unread message'],
    ['Home / End', 'Focus first / latest message'],
    ['N', 'Add room to Needs reply'],
    ['U', 'Toggle room unread'],
    ['A', 'Archive or restore room'],
    ['P', 'Pin or unpin room'],
    ['F', 'Toggle room favorite'],
    ['R', 'Reply to the focused message'],
    [answeredShortcut, 'Mark room answered'],
    ['Ctrl / ⌘ + Z', 'Undo mark answered'],
    ['Escape', 'Close search or dialog'],
    ['?', 'Open keyboard shortcuts'],
    ['Tab / Shift + Tab', 'Move between controls'],
    [preferenceBoolean(preferences, 'composer.ctrl_enter') ? 'Ctrl + Enter' : 'Enter', 'Send message'],
    ['Shift + Enter', 'Add a line in the composer'],
  ]
  const normalizedShortcutSearch = shortcutSearchQuery.trim().toLocaleLowerCase()
  const filteredKeyboardShortcuts = keyboardShortcuts.filter(([keys, description]) =>
    `${keys} ${description}`.toLocaleLowerCase().includes(normalizedShortcutSearch))

  function updateCustomEmoticon(index: number, part: 0 | 1, value: string) {
    setCustomEmoticonDraft((current) => current.map((pair, pairIndex) => {
      if (pairIndex !== index) return pair
      const updated: [string, string] = [pair[0], pair[1]]
      updated[part] = value
      return updated
    }))
    setCustomEmoticonStatus('')
  }

  async function saveCustomEmoticons() {
    const replacements = customEmoticonDraft.map(([symbol, emoji]) => [symbol.trim(), emoji.trim()] as EmoticonReplacement)
    const symbols = replacements.map(([symbol]) => symbol)
    const invalid = replacements.some(([symbol, emoji]) =>
      !symbol || !emoji || /\s/.test(symbol) || /\s/.test(emoji) || [...symbol].length > 16 || [...emoji].length > 16)
    if (invalid || replacements.length > 64 || new Set(symbols).size !== symbols.length) {
      setCustomEmoticonStatus(t('settingsExtra.keyboard.invalidEmoticons'))
      return
    }
    const saved = await onPreferenceChange('emoji.emoticon_replacements', JSON.stringify(replacements))
    setCustomEmoticonStatus(t(saved ? 'settingsExtra.keyboard.emoticonsSaved' : 'settingsExtra.keyboard.emoticonsSaveFailed'))
  }

  async function resetCustomEmoticons() {
    const saved = await onPreferenceChange('emoji.emoticon_replacements', '[]')
    if (!saved) {
      setCustomEmoticonStatus(t('settingsExtra.keyboard.emoticonsResetFailed'))
      return
    }
    setCustomEmoticonDraft([])
    setCustomEmoticonStatus(t('settingsExtra.keyboard.emoticonsRestored'))
  }

  return (
    <SettingsSection title={t('settingsLabels.keyboard.title')} description={t('settingsLabels.keyboard.description')}>
      <SettingsGroup title={t('settingsLabels.keyboard.singleKeysGroup')}>
        <PreferenceToggle label={t('settingsLabels.keyboard.enableSingleKeys')} checked={singleKeysEnabled} onChange={(value) => onPreferenceChange('shortcuts.single_keys', value)} />
        {!singleKeysEnabled && <p className="settings-note" role="status">{t('settingsExtra.keyboard.singleKeysOff')}</p>}
        <SettingRow label={t('settingsLabels.keyboard.markAnswered')} hint={t('settingsLabels.keyboard.markAnsweredHint')}>
          <input className="shortcut-input" type="text" maxLength={1} spellCheck={false} autoCorrect="off" autoCapitalize="off" value={preferenceString(preferences, 'shortcuts.mark_answered', 'E')} aria-label={t('settingsLabels.keyboard.markAnswered')} onChange={(event) => { const value = event.target.value.toUpperCase(); if (value) onPreferenceChange('shortcuts.mark_answered', value) }} />
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.keyboard.composerGroup')}>
        <PreferenceToggle label={t('settingsLabels.keyboard.ctrlEnter')} checked={preferenceBoolean(preferences, 'composer.ctrl_enter')} onChange={(value) => onPreferenceChange('composer.ctrl_enter', value)} />
        <PreferenceToggle label={t('uiPolish.keyboard.spellcheck')} checked={preferenceBoolean(preferences, 'composer.spellcheck')} onChange={(value) => onPreferenceChange('composer.spellcheck', value)} />
        <PreferenceToggle label={t('settingsLabels.keyboard.keepDrafts')} checked={preferenceBoolean(preferences, 'composer.keep_drafts', true)} onChange={(value) => onPreferenceChange('composer.keep_drafts', value)} />
        <PreferenceToggle label={t('settingsLabels.keyboard.arrowUpTimeline')} checked={preferenceBoolean(preferences, 'composer.arrow_up_focus_timeline')} onChange={(value) => onPreferenceChange('composer.arrow_up_focus_timeline', value)} />
        <PreferenceToggle label={t('settingsLabels.keyboard.copyTimestamp')} checked={preferenceBoolean(preferences, 'clipboard.copy_timestamp')} onChange={(value) => onPreferenceChange('clipboard.copy_timestamp', value)} />
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.keyboard.emojiGroup')}>
        <PreferenceToggle label={t('settingsLabels.keyboard.emojiAutocomplete')} checked={preferenceBoolean(preferences, 'emoji.autocomplete')} onChange={(value) => onPreferenceChange('emoji.autocomplete', value)} />
        <PreferenceToggle label={t('settingsLabels.keyboard.replaceEmoticons')} checked={preferenceBoolean(preferences, 'emoji.replace_emoticons', true)} onChange={(value) => onPreferenceChange('emoji.replace_emoticons', value)} />
        <div className="emoticon-replacement-editor" id="emoticon-replacement-editor">
          <div>
            <strong>{t('settingsLabels.keyboard.customReplacements')}</strong>
            <p className="settings-note">{t('settingsExtra.keyboard.customEmoticonNote')}</p>
          </div>
          {customEmoticonDraft.length === 0 && <p className="settings-note">{t('settingsExtra.keyboard.noCustomReplacements')}</p>}
          {customEmoticonDraft.map(([symbol, emoji], index) => (
            <div className="emoticon-replacement-row" key={index}>
              <label><span>{t('settingsLabels.keyboard.symbol')}</span><input type="text" maxLength={16} spellCheck={false} autoCorrect="off" autoCapitalize="off" value={symbol} aria-label={t('settingsLabels.keyboard.symbolFor', { index: index + 1 })} onChange={(event) => updateCustomEmoticon(index, 0, event.target.value)} /></label>
              <span className="emoticon-replacement-arrow" aria-hidden="true">→</span>
              <label><span>{t('settingsLabels.keyboard.emoji')}</span><input type="text" maxLength={16} spellCheck={false} autoCorrect="off" autoCapitalize="off" value={emoji} aria-label={t('settingsLabels.keyboard.emojiFor', { index: index + 1 })} onChange={(event) => updateCustomEmoticon(index, 1, event.target.value)} /></label>
              <button type="button" className="icon-button" aria-label={t('settingsLabels.keyboard.removeReplacementFor', { index: index + 1 })} title={t('settingsLabels.keyboard.removeReplacement')} onClick={() => { setCustomEmoticonDraft((current) => current.filter((_, pairIndex) => pairIndex !== index)); setCustomEmoticonStatus('') }}><Trash2 size={14} /></button>
            </div>
          ))}
          <div className="emoticon-replacement-actions">
            <button className="settings-command" type="button" disabled={customEmoticonDraft.length >= 64} onClick={() => { setCustomEmoticonDraft((current) => [...current, ['', '']]); setCustomEmoticonStatus('') }}><Plus size={14} />{t('settingsLabels.keyboard.addMapping')}</button>
            <button className="settings-command" type="button" onClick={() => void saveCustomEmoticons()}><Check size={14} />{t('settingsLabels.keyboard.saveMappings')}</button>
            <button className="settings-command" type="button" onClick={() => void resetCustomEmoticons()}><RotateCcw size={14} />{t('settingsLabels.keyboard.resetBuiltIns')}</button>
          </div>
          {customEmoticonStatus && <p className="settings-note" role="status">{customEmoticonStatus}</p>}
        </div>
        <button className="settings-command" type="button" onClick={onManageSnippets}><FileText size={15} />{t('settingsLabels.keyboard.manageSnippets')}</button>
        <p className="settings-note">{t('settingsExtra.keyboard.snippetsNote')}</p>
      </SettingsGroup>

      <SettingsAdvanced description={t('settingsLabels.keyboard.shortcutsDescription')}>
        <div className="settings-search shortcut-search">
          <Search size={15} />
          <input
            type="search"
            value={shortcutSearchQuery}
            placeholder={t('settingsLabels.keyboard.findShortcut')}
            aria-label={t('settingsLabels.keyboard.searchShortcuts')}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            onChange={(event) => setShortcutSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || !shortcutSearchQuery) return
              event.preventDefault()
              event.stopPropagation()
              setShortcutSearchQuery('')
            }}
          />
          {shortcutSearchQuery && (
            <button type="button" className="icon-button" aria-label={t('settingsLabels.keyboard.clearShortcutSearch')} title={t('settingsLabels.dialog.clearSearchTitle')} onClick={() => setShortcutSearchQuery('')}><X size={14} /></button>
          )}
        </div>
        <dl className="keyboard-shortcut-list" aria-label={t('settingsLabels.keyboard.shortcutsLabel')}>
          {filteredKeyboardShortcuts.map(([keys, description]) => (
            <div className="keyboard-shortcut-row" key={description}>
              <dt>{description}</dt>
              <dd><kbd>{keys}</kbd></dd>
            </div>
          ))}
        </dl>
        {normalizedShortcutSearch && filteredKeyboardShortcuts.length === 0 && <p className="settings-note" role="status">{t('settingsExtra.keyboard.noShortcutsMatch', { query: shortcutSearchQuery.trim() })}</p>}
      </SettingsAdvanced>
    </SettingsSection>
  )
}
