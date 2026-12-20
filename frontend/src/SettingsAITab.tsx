import { useMemo } from 'react'
import { type Room } from '../bindings/mychat/desktop/models.js'
import { preferenceBoolean, preferenceString, type PreferenceValues } from './appShared'
import { EMPTY_CHAT_AGENTS, parseChatAgents, serializeChatAgents, type ChatAgentCollection } from './aiPrompts'
import { localAIEndpointConfigured, resolveLanguageRoles } from './aiSettings'
import { LanguageSettings } from './LanguageSettings'
import { AIPromptSettings } from './AIPromptSettings'
import LocalAIAgentSettings from './LocalAIAgentSettings'
import { LocalAISettings, LocalFallbackSettings } from './SettingsAILocal'
import { ImageGenerationSettings } from './SettingsAIImage'
import { PreferenceToggle, SettingsAdvanced, SettingsSection } from './SettingsControls'

type AISettingsTabProps = {
  preferences: PreferenceValues
  rooms: Room[]
  onPreferenceChange: (key: string, value: boolean | string) => Promise<boolean>
  onPreferencesChange: (entries: Record<string, string>) => Promise<boolean>
}

export function AISettingsTab({ preferences, rooms, onPreferenceChange, onPreferencesChange }: AISettingsTabProps) {
  const localAIAgents = useMemo<ChatAgentCollection>(() => parseChatAgents(preferenceString(preferences, 'ai.local_agents', JSON.stringify(EMPTY_CHAT_AGENTS))), [preferences])

  return (
    <SettingsSection title="AI" description="Pinger runs all AI on a local model on this computer. Configure the endpoint, then the instructions and tuning for each AI feature. AI replies are drafts and are never sent automatically.">
      <div className="integration-status" aria-label="AI status">
        <div className="account-details"><span>Local model</span><strong>{localAIEndpointConfigured(preferences) ? 'Ready' : 'Not set up'}</strong></div>
      </div>
      <LocalAISettings
        endpoint={preferenceString(preferences, 'ai.endpoint', '')}
        model={preferenceString(preferences, 'ai.model', '')}
        transcriptionModel={preferenceString(preferences, 'ai.transcription_model', '')}
        thinkingLevel={preferenceString(preferences, 'ai.thinking_level', 'none')}
        onSave={onPreferenceChange}
      />
      <LocalFallbackSettings
        primaryEndpoint={preferenceString(preferences, 'ai.endpoint', '')}
        serialized={preferenceString(preferences, 'ai.local.fallback_endpoints', '')}
        onSave={onPreferenceChange}
      />
      <SettingsAdvanced description="Local image generation: model paths, size, and sampling.">
        <ImageGenerationSettings
          binaryPath={preferenceString(preferences, 'ai.image.binary_path', '')}
          modelPath={preferenceString(preferences, 'ai.image.model_path', '')}
          idleMinutes={preferenceString(preferences, 'ai.image.idle_minutes', '3')}
          size={preferenceString(preferences, 'ai.image.size', '512x512')}
          steps={preferenceString(preferences, 'ai.image.steps', '')}
          guidanceScale={preferenceString(preferences, 'ai.image.cfg_scale', '')}
          sampler={preferenceString(preferences, 'ai.image.sampler', '')}
          negativePrompt={preferenceString(preferences, 'ai.image.negative_prompt', '')}
          onSave={onPreferenceChange}
        />
      </SettingsAdvanced>
      <LocalAIAgentSettings agents={localAIAgents} onSave={(collection) => onPreferenceChange('ai.local_agents', serializeChatAgents(collection))} />
      <PreferenceToggle label="Detect the learning language of unarchived chats automatically (local model only)" checked={preferenceBoolean(preferences, 'ai.detect_chat_language')} onChange={(value) => onPreferenceChange('ai.detect_chat_language', value)} />
      <LanguageSettings roles={resolveLanguageRoles(preferences)} preferences={preferences} rooms={rooms} onPreferencesChange={onPreferencesChange} />
      <AIPromptSettings preferences={preferences} onSave={onPreferenceChange} />
    </SettingsSection>
  )
}
