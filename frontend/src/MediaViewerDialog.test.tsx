import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../bindings/mychat/desktop/models.js'
import { matrixMediaURL } from './ChatMediaRenderer'
import { MediaViewerDialog } from './MediaViewerDialog'

const service = vi.hoisted(() => ({
  SaveMedia: vi.fn(),
  RevealFile: vi.fn(),
}))

vi.mock('../bindings/mychat/desktop', () => ({ AppService: service }))

const roomID = '!room:example.org'

function mediaMessage(overrides: Partial<Message> = {}) {
  return {
    id: '$media',
    body: 'photo.png',
    mediaUri: 'mxc://example.org/photo',
    mediaType: 'm.image',
    mediaMime: 'image/png',
    ...overrides,
  } as Message
}

function renderViewer(message: Message, props: Partial<ComponentProps<typeof MediaViewerDialog>> = {}) {
  render(<MediaViewerDialog roomID={roomID} message={message} onClose={vi.fn()} {...props} />)
  return screen.getByRole('dialog', { name: `Preview ${message.body}` })
}

function zoomLabel() {
  return screen.getByRole('button', { name: 'Reset zoom' }).textContent
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('MediaViewerDialog keyboard shortcuts', () => {
  it.each([
    [true, '125%'],
    [false, '100%'],
  ])('zooms with plain + only when single-key shortcuts are enabled (%s)', (singleKeyShortcuts, expected) => {
    const dialog = renderViewer(mediaMessage(), { singleKeyShortcuts })
    fireEvent.keyDown(dialog, { key: '+' })
    expect(zoomLabel()).toBe(expected)
  })

  it('keeps Ctrl zoom working when single-key shortcuts are off', () => {
    const dialog = renderViewer(mediaMessage(), { singleKeyShortcuts: false })
    fireEvent.keyDown(dialog, { key: '=', ctrlKey: true })
    expect(zoomLabel()).toBe('125%')
  })

  it('passes arrow and Home/End navigation to the host', () => {
    const onNavigate = vi.fn()
    const dialog = renderViewer(mediaMessage(), { onNavigate })
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    fireEvent.keyDown(dialog, { key: 'Home' })
    expect(onNavigate.mock.calls).toEqual([['next'], ['first']])
  })

  it('copies an image with Ctrl+C but leaves the key to the browser for videos', () => {
    const imageDialog = renderViewer(mediaMessage())
    expect(fireEvent.keyDown(imageDialog, { key: 'c', ctrlKey: true })).toBe(false)
    expect(screen.getByRole('status').textContent).toBe('Image copying is not supported by this webview.')
    cleanup()

    const videoDialog = renderViewer(mediaMessage({ body: 'clip.mp4', mediaType: 'm.video', mediaMime: 'video/mp4' }))
    expect(fireEvent.keyDown(videoDialog, { key: 'c', ctrlKey: true })).toBe(true)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('saves the media with Ctrl+S', async () => {
    service.SaveMedia.mockResolvedValueOnce('/Downloads/photo.png')
    const dialog = renderViewer(mediaMessage())
    fireEvent.keyDown(dialog, { key: 's', ctrlKey: true })
    expect(service.SaveMedia).toHaveBeenCalledWith('mxc://example.org/photo', 'photo.png')
    expect(await screen.findByRole('button', { name: '/Downloads/photo.png' })).toBeTruthy()
  })
})

describe('MediaViewerDialog videos', () => {
  it('shows a native player without image zoom or copy controls, and seeks to the start time', () => {
    const message = mediaMessage({ id: '$clip', body: 'clip.mp4', mediaUri: 'mxc://example.org/clip', mediaType: 'm.video', mediaMime: 'video/mp4' })
    renderViewer(message, { startTime: 42 })

    const video = document.querySelector('video')
    expect(video?.getAttribute('src')).toBe(matrixMediaURL(roomID, '$clip'))
    expect(video?.hasAttribute('controls')).toBe(true)
    expect(video?.hasAttribute('autoplay')).toBe(false)
    expect(screen.queryByRole('button', { name: 'Zoom in' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Copy image' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Close video preview' })).toBeTruthy()

    fireEvent.loadedMetadata(video!)
    expect(video!.currentTime).toBeCloseTo(42)
  })
})

describe('MediaViewerDialog navigation and metadata', () => {
  it('shows position, sender/date caption, mouse navigation buttons, and keyboard hint', () => {
    const onNavigate = vi.fn()
    const message = mediaMessage({ senderName: 'Alice', timestamp: Date.UTC(2026, 5, 1, 12, 0) })
    renderViewer(message, { onNavigate, position: { current: 2, total: 5 }, canNavigatePrevious: true, canNavigateNext: true })

    expect(screen.getByText('2 / 5')).toBeTruthy()
    expect(screen.getByText('photo.png')).toBeTruthy()
    expect(screen.getByText(/Alice ·/)).toBeTruthy()
    expect(screen.getByText(/← \/ →/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Previous item' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next item' }))
    expect(onNavigate.mock.calls).toEqual([['previous'], ['next']])
  })
})
