import { useCallback, useEffect, useState } from 'react'
import { AppService } from '../bindings/mychat/desktop'
import type { AIMessage, LocalAIChatAttachment, LocalAIChatMessage, LocalAIChatSummary, Room } from '../bindings/mychat/desktop/models.js'

export const LOCAL_AI_HISTORY_TURN_LIMIT = 40
export const LOCAL_AI_ATTACHMENT_LIMIT = 6
export const LOCAL_AI_IMAGE_LIMIT = 4
export const LOCAL_AI_IMAGE_BYTES = 8 * 1024 * 1024
export const LOCAL_AI_TEXT_BYTES = 32 * 1024
export const LOCAL_AI_MESSAGE_CHARACTERS = 512 * 1024
export const LOCAL_AI_ATTACHMENT_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,text/*,.md,.markdown,.csv,.json,.yaml,.yml,.toml,.xml,.log,.go,.ts,.tsx,.js,.jsx,.py,.rs,.java,.kt,.swift,.c,.h,.cpp,.hpp,.sh,.sql'

const LOCAL_AI_NAME_CHARACTERS = 200
const LOCAL_AI_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
const LOCAL_AI_TEXT_TYPES = ['application/json', 'application/xml', 'application/yaml', 'application/x-yaml', 'application/toml', 'application/javascript', 'application/sql', 'application/x-sh']
const LOCAL_AI_TEXT_EXTENSION = /\.(txt|md|markdown|csv|tsv|json|ya?ml|toml|xml|log|ini|conf|html?|css|jsx?|tsx?|go|py|rs|java|kt|swift|c|h|cpp|hpp|sh|sql)$/i

export const LOCAL_AI_STARTER_PROMPTS = [
    { id: 'plan', label: 'Plan my day', description: 'Turn priorities into a plan', prompt: 'Help me plan my day. Ask one question at a time if you need more detail.' },
    { id: 'draft', label: 'Draft a message', description: 'Get a friendly first draft', prompt: 'Draft a short, friendly message about ' },
    { id: 'explain', label: 'Explain a concept', description: 'Learn with a practical example', prompt: 'Explain this concept simply, then give one practical example: ' },
    { id: 'review', label: 'Review my writing', description: 'Improve clarity and tone', prompt: 'Review the text below for clarity and tone. Suggest concise edits.\n\n' },
] as const

export const LOCAL_AI_TITLE_CHARACTERS = 120
export const LOCAL_AI_ROOM_PREFIX = 'local-ai:'
export const LOCAL_AI_FAVORITE_PREFIX = 'ai.local_chat.favorite.'
export const LOCAL_AI_PINNED_PREFIX = 'ai.local_chat.pinned.'
export const LOCAL_AI_IN_ALL_CHATS_PREFIX = 'ai.local_chat.in_all.'

export function localAIRoomID(chatID: string) {
    return `${LOCAL_AI_ROOM_PREFIX}${chatID}`
}

// Matrix room IDs start with "!", so this prefix cannot match a real room.
export function isLocalAIRoomID(roomID: string) {
    return roomID.startsWith(LOCAL_AI_ROOM_PREFIX)
}

export function localAIChatIDFromRoomID(roomID: string) {
    return isLocalAIRoomID(roomID) ? roomID.slice(LOCAL_AI_ROOM_PREFIX.length) : null
}

export function localAIFavoritePreference(chatID: string) {
    return `${LOCAL_AI_FAVORITE_PREFIX}${chatID}`
}

export function localAIPinnedPreference(chatID: string) {
    return `${LOCAL_AI_PINNED_PREFIX}${chatID}`
}

export function localAIIncludeInAllPreference(chatID: string) {
    return `${LOCAL_AI_IN_ALL_CHATS_PREFIX}${chatID}`
}

export type LocalAIChatKind = 'chat' | 'summary'
export type LocalAIChatIcon = 'chat' | 'summary' | 'agent'

// Summaries and chats with an agent get their own row icon. Everything else uses the plain chat icon.
export function localAIChatIcon(chat: Pick<LocalAIChatSummary, 'kind' | 'agentId'>): LocalAIChatIcon {
    if (chat.kind === 'summary') return 'summary'
    return chat.agentId ? 'agent' : 'chat'
}

// Strips leaked model reasoning/attachment tags and raw Markdown punctuation for clean sidebar titles and previews.
export function cleanLocalAISidebarText(raw: string): string {
    return raw
        .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
        .replace(/<\/?(?:think|attached_file)\b[^>]*>/gi, ' ')
        .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[^\n]*\n?|```/g, ' '))
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/^[ \t]*#{1,6}\s+/gm, '')
        .replace(/^[ \t]*>\s?/gm, '')
        .replace(/^[ \t]*[-*+]\s+/gm, '')
        .replace(/[`*_~]+/g, '')
        .replace(/\s+/g, ' ')
        .trim()
}

// Shapes a private model chat as a chat-list row. Local rows have no account, read state, or Matrix event.
export function localAIChatToRoom(chat: LocalAIChatSummary, favorite: boolean, pinned = false): Room {
    const cleanTitle = cleanLocalAISidebarText(chat.title || '')
    const cleanPreview = cleanLocalAISidebarText(chat.preview || '')
    return {
        id: localAIRoomID(chat.id),
        name: cleanTitle || 'Untitled chat',
        topic: '',
        avatar: '',
        preview: cleanPreview,
        lastSeen: chat.updatedAt,
        direct: false,
        pinned,
        favorite,
        muted: false,
        unread: 0,
        markedUnread: false,
        mentions: 0,
        unanswered: chat.unanswered,
        needsReply: false,
        lastEventId: '',
        lastEventSender: '',
        lastEventAt: chat.updatedAt,
        lastEventSeenAt: 0,
        bridge: '',
        accountId: '',
    }
}

export function newLocalAIMessage(role: string, content: string, status: string, attachments: LocalAIChatAttachment[]): LocalAIChatMessage {
    return { seq: 0, role, content, status, attachments, createdAt: 0 }
}

export function localAIMessageText(content: string, attachments: LocalAIChatAttachment[]) {
    const blocks = attachments
        .filter((attachment) => attachment.kind === 'text' && attachment.text)
        .map((attachment) => `Attached file ${attachment.name}:\n\`\`\`\n${attachment.text}\n\`\`\``)
    return [content, ...blocks].filter((part) => part.trim() !== '').join('\n\n')
}

export function localAIMessageLength(content: string, attachments: LocalAIChatAttachment[]) {
    return Array.from(localAIMessageText(content, attachments)).length
}

// Generated images are stored as assistant turns. The chat model gets only this note, never the image bytes.
export const LOCAL_AI_GENERATED_IMAGE_NOTE = '[Generated image]'

export function isLocalAIImageTurn(message: Pick<LocalAIChatMessage, 'role' | 'attachments'>) {
    return message.role === 'assistant' && (message.attachments ?? []).some((attachment) => attachment.kind === 'image')
}

// Keeps the last turns, starting on a user turn, with text and images expanded for the model.
export function buildLocalAIModelMessages(history: LocalAIChatMessage[]): AIMessage[] {
    const turns = history.slice(-LOCAL_AI_HISTORY_TURN_LIMIT)
    while (turns[0]?.role === 'assistant') turns.shift()
    return turns.map((message) => {
        if (isLocalAIImageTurn(message)) return { role: message.role, content: LOCAL_AI_GENERATED_IMAGE_NOTE }
        const attachments = message.attachments ?? []
        const images = attachments
            .filter((attachment) => attachment.kind === 'image' && attachment.data)
            .map((attachment) => ({ mediaType: attachment.mediaType ?? '', data: attachment.data ?? '' }))
        const model: AIMessage = { role: message.role, content: localAIMessageText(message.content, attachments) }
        if (images.length > 0) model.images = images
        return model
    })
}

export function chatToText(messages: LocalAIChatMessage[]) {
    return messages.map((message) => {
        const time = message.createdAt > 0 ? `[${localTimestamp(message.createdAt)}] ` : ''
        const speaker = message.role === 'user' ? 'You' : 'AI'
        const attachments = (message.attachments ?? []).map((attachment) => ` [attached: ${attachment.name}]`).join('')
        const stopped = message.status === 'stopped' ? ' [stopped before completion]' : ''
        return `${time}${speaker}: ${message.content}${attachments}${stopped}\n`
    }).join('')
}

function localTimestamp(ms: number) {
    const date = new Date(ms)
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function localAIChatExportName(title: string) {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '')
    return `${slug || 'local-ai-chat'}.txt`
}

// Resolves to the saved path, or an empty string when the save dialog is cancelled.
export function exportLocalAIChat(title: string, messages: LocalAIChatMessage[]) {
    return AppService.ExportLocalAIChat(localAIChatExportName(title), chatToText(messages))
}

function isLocalAITextFile(file: File) {
    return file.type.startsWith('text/') || LOCAL_AI_TEXT_TYPES.includes(file.type) || LOCAL_AI_TEXT_EXTENSION.test(file.name)
}

function readFileAsDataURL(file: Blob) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
        reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'))
        reader.readAsDataURL(file)
    })
}

export async function readLocalAIAttachment(file: File): Promise<LocalAIChatAttachment> {
    const name = Array.from(file.name.trim() || 'attachment').slice(0, LOCAL_AI_NAME_CHARACTERS).join('')
    if (LOCAL_AI_IMAGE_TYPES.includes(file.type)) {
        if (file.size > LOCAL_AI_IMAGE_BYTES) throw new Error(`${name} is larger than 8 MB.`)
        const dataURL = await readFileAsDataURL(file)
        const data = dataURL.slice(dataURL.indexOf(',') + 1)
        if (!data) throw new Error(`${name} could not be read.`)
        return { name, kind: 'image', mediaType: file.type, size: file.size, data }
    }
    if (isLocalAITextFile(file)) {
        if (file.size > LOCAL_AI_TEXT_BYTES) throw new Error(`${name} is larger than 32 KB.`)
        const text = await file.text()
        if (!text.trim()) throw new Error(`${name} is empty.`)
        if (new TextEncoder().encode(text).byteLength > LOCAL_AI_TEXT_BYTES) throw new Error(`${name} is larger than 32 KB.`)
        return { name, kind: 'text', size: file.size, text }
    }
    throw new Error(`${name} is not a supported image or text file.`)
}

export function localAIErrorMessage(error: unknown, fallback: string) {
    const message = typeof error === 'string' ? error : error instanceof Error ? error.message : ''
    // Wails reports these when the running backend and the frontend bindings disagree on a method's shape.
    if (/unknown bound method|could not parse argument|expects \d+ arguments/i.test(message)) return 'AI chat is out of date. Quit and reopen the app to load it.'
    return message || fallback
}

export function useLocalAIChatList(enabled: boolean) {
    const [chats, setChats] = useState<LocalAIChatSummary[]>([])
    const [error, setError] = useState('')
    const [revision, setRevision] = useState(0)

    useEffect(() => {
        if (!enabled) return undefined
        let active = true
        Promise.resolve(AppService.ListLocalAIChats())
            .then((list) => {
                if (!active) return
                setChats(list ?? [])
                setError('')
            })
            .catch((listError: unknown) => {
                if (active) setError(localAIErrorMessage(listError, 'Chats could not be loaded.'))
            })
        return () => {
            active = false
        }
    }, [enabled, revision])

    const reload = useCallback(() => setRevision((current) => current + 1), [])
    return { chats, error, reload }
}
