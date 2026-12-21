import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MatrixFormattedBody from './MatrixFormattedBody'

const openURL = vi.hoisted(() => vi.fn())

vi.mock('@wailsio/runtime', () => ({
  Clipboard: { SetText: vi.fn().mockResolvedValue(undefined) },
}))

vi.mock('../bindings/mychat/desktop', () => ({
  AppService: { OpenExternalURL: openURL },
}))

describe('MatrixFormattedBody', () => {
  beforeEach(() => {
    openURL.mockReset()
    openURL.mockResolvedValue(undefined)
  })

  it('renders Matrix formatting and strips mx-reply fallback blocks', () => {
    const html = '<mx-reply><blockquote>Quoted text</blockquote></mx-reply><p>Hello <strong>world</strong> <em>now</em></p>'
    const { container } = render(<MatrixFormattedBody html={html} fallbackBody="Hello world now" />)
    expect(container.textContent).not.toContain('Quoted text')
    expect(container.querySelector('strong')?.textContent).toBe('world')
    expect(container.querySelector('em')?.textContent).toBe('now')
  })

  it('blocks scripts, iframes, event handlers, and unsafe link protocols', () => {
    const html = '<p><script>window.__xss=1</script><iframe src="https://evil.test"></iframe><a href="javascript:alert(1)" onclick="alert(2)">Bad</a><img src="x" onerror="alert(3)" /></p>'
    const { container } = render(<MatrixFormattedBody html={html} fallbackBody="Bad" />)
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('iframe')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
    expect(container.textContent).toContain('Bad')
  })

  it('renders Matrix mention pills and opens safe external links via AppService', () => {
    const html = '<p>Hi <a href="https://matrix.to/#/@alice:example.org">Alice</a>, see <a href="https://example.org/doc">doc</a></p>'
    render(<MatrixFormattedBody html={html} fallbackBody="Hi Alice, see doc" />)
    const mention = screen.getByRole('link', { name: 'Alice' })
    expect(mention.className).toContain('matrix-pill')
    fireEvent.click(screen.getByRole('link', { name: 'doc' }))
    expect(openURL).toHaveBeenCalledWith('https://example.org/doc')
  })

  it('renders spoilers as clickable reveal controls', () => {
    const html = '<p>Watch out: <span data-mx-spoiler="ending">Darth is Luke\'s father</span></p>'
    render(<MatrixFormattedBody html={html} fallbackBody="Watch out: Darth is Luke's father" />)
    const button = screen.getByRole('button', { name: /Reveal spoiler: ending/i })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(button.className).toContain('is-revealed')
  })
})
