import { Clipboard } from '@wailsio/runtime'
import { createElement, memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy } from 'lucide-react'
import './i18n'
import { AppService } from '../bindings/mychat/desktop'
import { ErrorNotice } from './ErrorNotice'

const ALLOWED_TAGS = new Set([
  'p', 'br', 'hr', 'b', 'strong', 'i', 'em', 'u', 'del', 's', 'strike',
  'code', 'pre', 'blockquote', 'ul', 'ol', 'li',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'sup', 'sub', 'span', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'details', 'summary',
])

const DROP_SUBTREE_TAGS = new Set([
  'mx-reply', 'script', 'style', 'iframe', 'object', 'embed',
  'form', 'input', 'textarea', 'select', 'button',
  'noscript', 'template', 'svg', 'math', 'meta', 'link', 'base',
])

const SAFE_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const MAX_DOM_DEPTH = 48

function sanitizeSafeHref(rawHref: string | null): string | null {
  if (!rawHref) return null
  const trimmed = rawHref.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:' || parsed.protocol === 'matrix:') {
      return parsed.href
    }
    return null
  } catch {
    return null
  }
}

function isMatrixMentionLink(href: string): boolean {
  return href.startsWith('https://matrix.to/#/') || href.startsWith('http://matrix.to/#/') || href.startsWith('matrix:')
}

function SpoilerSpan({ reason, children }: { reason: string; children: ReactNode }) {
  const { t } = useTranslation()
  const [revealed, setRevealed] = useState(false)
  return (
    <button
      type="button"
      className={`matrix-spoiler ${revealed ? 'is-revealed' : ''}`}
      aria-expanded={revealed}
      aria-label={revealed ? t('formattedBody.hideSpoiler') : (reason ? t('formattedBody.revealSpoilerWithReason', { reason }) : t('formattedBody.revealSpoiler'))}
      title={revealed ? undefined : (reason || t('formattedBody.clickToRevealSpoiler'))}
      onClick={() => setRevealed((current) => !current)}
    >
      {!revealed && reason ? <span className="matrix-spoiler-reason">{reason}: </span> : null}
      <span className="matrix-spoiler-content">{children}</span>
    </button>
  )
}

function FormattedCodeBlock({ code, onCopy, copied, copyError, onDismissCopyError }: {
  code: string
  onCopy: (text: string) => void
  copied: boolean
  copyError: string
  onDismissCopyError: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="markdown-code">
      <div className="markdown-code-toolbar">
        <span>{t('formattedBody.code')}</span>
        <button
          className="code-copy"
          type="button"
          aria-label={copied ? t('formattedBody.codeCopied') : t('formattedBody.copyCode')}
          title={t('formattedBody.copyCode')}
          onClick={() => onCopy(code)}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? t('formattedBody.copied') : t('formattedBody.copyCode')}
        </button>
      </div>
      <pre><code>{code}</code></pre>
      {copyError && <ErrorNotice message={copyError} onDismiss={onDismissCopyError} />}
    </div>
  )
}

type RenderContext = {
  openLink: (href: string) => void
  copyCode: (code: string) => void
  copiedCode: string
  copyError: string
  clearCopyError: () => void
}

function renderDOMNode(node: ChildNode, key: string, depth: number, ctx: RenderContext): ReactNode {
  if (depth > MAX_DOM_DEPTH) return node.textContent ?? null
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? null
  if (node.nodeType !== Node.ELEMENT_NODE) return null

  const element = node as HTMLElement
  const tag = element.tagName.toLowerCase()
  if (DROP_SUBTREE_TAGS.has(tag)) return null

  if (tag === 'pre') {
    const code = (element.textContent ?? '').replace(/\n$/, '')
    return (
      <FormattedCodeBlock
        key={key}
        code={code}
        onCopy={ctx.copyCode}
        copied={ctx.copiedCode === code}
        copyError={ctx.copyError}
        onDismissCopyError={ctx.clearCopyError}
      />
    )
  }

  const children: ReactNode[] = []
  let childIndex = 0
  for (const child of Array.from(element.childNodes)) {
    const rendered = renderDOMNode(child, `${key}-${childIndex++}`, depth + 1, ctx)
    if (rendered !== null && rendered !== undefined && rendered !== false) {
      children.push(rendered)
    }
  }

  if (tag === 'span' && element.hasAttribute('data-mx-spoiler')) {
    const reason = (element.getAttribute('data-mx-spoiler') ?? '').trim()
    return <SpoilerSpan key={key} reason={reason}>{children}</SpoilerSpan>
  }

  if (tag === 'a') {
    const safeHref = sanitizeSafeHref(element.getAttribute('href'))
    if (!safeHref) return <span key={key}>{children}</span>
    const mention = isMatrixMentionLink(safeHref)
    return (
      <a
        key={key}
        href={safeHref}
        className={mention ? 'matrix-pill' : undefined}
        target="_blank"
        rel="noreferrer"
        onClick={(event) => {
          event.preventDefault()
          ctx.openLink(safeHref)
        }}
      >
        {children}
      </a>
    )
  }

  if (tag === 'br' || tag === 'hr') {
    return createElement(tag, { key })
  }

  if (tag === 'font' || tag === 'span') {
    const fg = element.getAttribute('data-mx-color') ?? element.getAttribute('color') ?? ''
    const bg = element.getAttribute('data-mx-bg-color') ?? ''
    const style: React.CSSProperties = {}
    if (SAFE_COLOR_PATTERN.test(fg.trim())) style.color = fg.trim()
    if (SAFE_COLOR_PATTERN.test(bg.trim())) style.backgroundColor = bg.trim()
    if (Object.keys(style).length > 0) {
      return <span key={key} style={style}>{children}</span>
    }
    return <span key={key}>{children}</span>
  }

  if (ALLOWED_TAGS.has(tag)) {
    if (tag === 'ol') {
      const startAttr = element.getAttribute('start')
      const start = startAttr && /^\d+$/.test(startAttr) ? Number(startAttr) : undefined
      return createElement('ol', { key, start }, children)
    }
    return createElement(tag, { key }, children)
  }

  // Unknown benign wrapper tags flatten cleanly to their sanitized children.
  if (children.length === 0) return null
  if (children.length === 1) return children[0]
  return <span key={key}>{children}</span>
}

function parseFormattedHTML(html: string): ChildNode[] {
  if (typeof DOMParser === 'undefined') return []
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return Array.from(doc.body.childNodes)
}

function MatrixFormattedBody({ html, fallbackBody, className = 'message-body' }: {
  html: string
  fallbackBody: string
  className?: string
}) {
  const [copiedCode, setCopiedCode] = useState('')
  const [copyError, setCopyError] = useState('')
  const [linkError, setLinkError] = useState('')
  const copyResetTimeout = useRef<number | null>(null)

  useEffect(() => () => {
    if (copyResetTimeout.current !== null) window.clearTimeout(copyResetTimeout.current)
  }, [])

  const parsedNodes = useMemo(() => parseFormattedHTML(html), [html])

  async function copyCode(code: string) {
    try {
      await Clipboard.SetText(code)
      setCopyError('')
      setCopiedCode(code)
      if (copyResetTimeout.current !== null) window.clearTimeout(copyResetTimeout.current)
      copyResetTimeout.current = window.setTimeout(() => setCopiedCode(''), 1400)
    } catch (copyFailure) {
      setCopyError(copyFailure instanceof Error ? copyFailure.message : String(copyFailure))
    }
  }

  async function openLink(href: string) {
    setLinkError('')
    try {
      await AppService.OpenExternalURL(href)
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error)
      setLinkError(`Could not open link: ${detail}`)
    }
  }

  const ctx: RenderContext = {
    openLink: (href) => { void openLink(href) },
    copyCode: (code) => { void copyCode(code) },
    copiedCode,
    copyError,
    clearCopyError: () => setCopyError(''),
  }

  const content = parsedNodes
    .map((node, index) => renderDOMNode(node, `mx-${index}`, 0, ctx))
    .filter((item) => item !== null && item !== undefined && item !== false)

  if (content.length === 0) {
    return <div className={`markdown-message ${className}`}><p>{fallbackBody}</p></div>
  }

  return (
    <div className={`markdown-message matrix-formatted-body ${className}`}>
      {content}
      {linkError && <ErrorNotice message={linkError} onDismiss={() => setLinkError('')} />}
    </div>
  )
}

export default memo(MatrixFormattedBody)
