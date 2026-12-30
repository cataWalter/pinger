import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import { LazyEmojiPicker } from './LazyEmojiPicker'
import { type PreferenceValues } from './appTypes'
import { quickReactionOptions } from './preferences'
import { type ThemeMode } from './themes'

export function MessageReactionPicker({ preferences, colorScheme, onSendReaction }: {
  preferences: PreferenceValues
  colorScheme?: ThemeMode
  onSendReaction: (emoji: string) => void
}) {
  const { t } = useTranslation()
  const [moreOpen, setMoreOpen] = useState(false)
  return (
    <div className="reaction-picker" aria-label={t('workspaceAccessible.quickReactions')}>
      {quickReactionOptions(preferences).map((emoji) => <button key={emoji} type="button" aria-label={t('workspaceAccessible.reactWith', { emoji })} title={t('workspaceAccessible.reactWith', { emoji })} onClick={() => onSendReaction(emoji)}>{emoji}</button>)}
      <button className="reaction-picker-more" type="button" aria-label={t('workspaceAccessible.moreReactions')} title={t('workspaceAccessible.moreReactions')} aria-haspopup="dialog" aria-expanded={moreOpen} onClick={() => setMoreOpen((open) => !open)}>
        <Plus size={14} aria-hidden="true" />
      </button>
      {moreOpen && <div className="reaction-more-popover" role="dialog" aria-label={t('workspaceAccessible.allReactions')}>
        <LazyEmojiPicker
          className="reaction-emoji-picker"
          colorScheme={colorScheme}
          width="100%"
          height={360}
          autoFocusSearch
          previewConfig={{ showPreview: false }}
          onEmojiClick={(emojiData) => onSendReaction(emojiData.emoji)}
        />
      </div>}
    </div>
  )
}
