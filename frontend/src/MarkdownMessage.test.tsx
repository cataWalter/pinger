import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MarkdownMessage from './MarkdownMessage'

const openURL = vi.hoisted(() => vi.fn())

vi.mock('@wailsio/runtime', () => ({
  Clipboard: { SetText: vi.fn().mockResolvedValue(undefined) },
}))

vi.mock('../bindings/mychat/desktop', () => ({
  AppService: { OpenExternalURL: openURL },
}))

describe('MarkdownMessage', () => {
  beforeEach(() => {
    openURL.mockReset()
    openURL.mockResolvedValue(undefined)
  })

  it('opens links in the system browser', () => {
    const url = 'https://www.instagram.com/reel/example'
    render(<MarkdownMessage body={`[Instagram](${url})`} />)

    fireEvent.click(screen.getByRole('link', { name: 'Instagram' }))

    expect(openURL).toHaveBeenCalledWith(url)
  })

  it('opens bare URLs auto-linked from message text', () => {
    const url = 'https://open.spotify.com/track/example?si=abc123'
    render(<MarkdownMessage body={url} />)

    fireEvent.click(screen.getByRole('link', { name: url }))

    expect(openURL).toHaveBeenCalledWith(url)
  })

  it('does not load Markdown images before an explicit user action', () => {
    const url = 'https://example.invalid/recipient-tracker.png'
    const { container } = render(<MarkdownMessage body={`![Shared image](${url})`} />)

    expect(container.querySelector('img')).toBeNull()
    expect(openURL).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('link', { name: 'Shared image' }))
    expect(openURL).toHaveBeenCalledWith(url)
  })

  it('renders images with unsafe URLs without a loadable element', () => {
    const { container } = render(<MarkdownMessage body="![Unsafe image](javascript:alert%281%29)" />)
    expect(container.querySelector('img, a')).toBeNull()
    expect(screen.getByText('Unsafe image')).toBeTruthy()
  })

  it('renders inline and display mathematics without KaTeX errors', async () => {
    const { container } = render(<MarkdownMessage body={'Inline $x^2$.\n\n$$\n\\frac{1}{2}\n$$'} />)
    await waitFor(() => {
      expect(container.querySelectorAll('.katex')).toHaveLength(2)
    })
    expect(container.querySelector('.katex-display')).not.toBeNull()
    expect(container.querySelector('.katex-error')).toBeNull()
  })

  it('shows an error if the system browser cannot open a link', async () => {
    openURL.mockRejectedValueOnce(new Error('launcher failed'))
    const url = 'https://example.com'
    render(<MarkdownMessage body={url} />)

    fireEvent.click(screen.getByRole('link', { name: url }))

    expect((await screen.findByRole('alert')).textContent).toBe('Could not open link: launcher failed')
  })

  it('applies the message body class by default and accepts a custom class', () => {
    const { container, rerender } = render(<MarkdownMessage body="Hello" />)
    expect(container.querySelector('.markdown-message')?.className).toBe('markdown-message message-body')

    rerender(<MarkdownMessage body="Hello" className="custom-markdown" />)
    expect(container.querySelector('.markdown-message')?.className).toBe('markdown-message custom-markdown')
  })

  it('skips syntax highlighting auto-detection in low-spec mode while keeping code blocks readable', () => {
    const code = '```js\nconst value = 42\n```'
    const { container } = render(<MarkdownMessage body={code} lowSpec />)
    expect(container.querySelector('pre code')?.textContent).toContain('const value = 42')
    expect(container.querySelector('.hljs')).toBeNull()
  })

  it('skips syntax highlighting and KaTeX while streaming', () => {
    const body = 'Math $x^2$\n\n```js\nconst value = 42\n```'
    const { container } = render(<MarkdownMessage body={body} streaming />)
    expect(container.querySelector('.katex')).toBeNull()
    expect(container.querySelector('.hljs')).toBeNull()
    expect(container.querySelector('pre code')?.textContent).toContain('const value = 42')
  })
})
