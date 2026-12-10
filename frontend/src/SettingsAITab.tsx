import { useMemo } from 'react'
import { type Room } from '../bindings/mychat/desktop/models.js'
import { preferenceBoolean, preferenceString, type PreferenceValues } from './appShared'
import { EMPTY_CHAT_AGENTS, parseChatAgents, serializeChatAgents, type ChatAgentCollection } from './aiPrompts'
import { onlineAIConsented, onlineAIEndpointOf, resolveLanguageRoles, textAIConfigured, textAIProviderOf } from './aiSettings'
import { LanguageSettings } from './LanguageSettings'
import { AIPromptSettings } from './AIPromptSettings'
import LocalAIAgentSettings from './LocalAIAgentSettings'
import { LocalAISettings, LocalFallbackSettings } from './SettingsAILocal'
import { OnlineAISettings, OnlineFallbackSettings } from './SettingsAIOnline'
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
  const textProvider = textAIProviderOf(preferences)

  return (
    <SettingsSection title="AI" description="Choose where text AI runs, then configure the local endpoint and the instructions and tuning for each AI feature. AI replies are drafts and are never sent automatically.">
      <div className="integration-status" aria-label="AI status">
        <div className="account-details"><span>Text AI</span><strong>{textProvider === 'online' ? 'Online service' : 'Local model'}</strong></div>
        <div className="account-details"><span>Status</span><strong>{textAIConfigured(preferences) ? 'Ready' : 'Not set up'}</strong></div>
      </div>
      <div className="ai-settings-form ai-provider-settings">
        <h4>Text AI provider</h4>
        <p className="settings-note">Replies, the Language Tutor, and chat goals use this provider. Language detection, voice transcription, and image generation always stay on this computer.</p>
        <label><span>Provider</span><select aria-label="Text AI provider" value={textProvider} onChange={(event) => void onPreferenceChange('ai.provider', event.target.value)}>
          <option value="local">Local model on this computer</option>
          <option value="online">Online service (OpenRouter, Groq, Cline, and compatible)</option>
        </select></label>
      </div>
      <LocalAISettings
        active={textProvider === 'local'}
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
      <OnlineAISettings
        active={textProvider === 'online'}
        endpoint={onlineAIEndpointOf(preferences)}
        model={preferenceString(preferences, 'ai.online.model', '')}
        consented={onlineAIConsented(preferences)}
        onSave={onPreferenceChange}
      />
      <OnlineFallbackSettings
        primaryEndpoint={onlineAIEndpointOf(preferences)}
        serialized={preferenceString(preferences, 'ai.online.fallback_services', '')}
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
