import { Call, Clipboard } from '@wailsio/runtime'
import { isValidElement, memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { ErrorNotice } from './ErrorNotice'
import ReactMarkdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'

function markdownText(children: ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') return String(children)
  if (Array.isArray(children)) return children.map(markdownText).join('')
  if (isValidElement<{ children?: ReactNode }>(children)) return markdownText(children.props.children)
  return ''
}

function MarkdownMessage({ body, className = 'message-body', lowSpec = false }: { body: string; className?: string; lowSpec?: boolean }) {
  const [copiedCode, setCopiedCode] = useState('')
  const [copyError, setCopyError] = useState('')
  const [linkError, setLinkError] = useState('')
  const copyResetTimeout = useRef<number | null>(null)

  useEffect(() => () => {
    if (copyResetTimeout.current !== null) window.clearTimeout(copyResetTimeout.current)
  }, [])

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
      await Call.ByName('mychat/desktop.AppService.OpenExternalURL', href)
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error)
      setLinkError(`Could not open link: ${detail}`)
    }
  }

  return (
    <div className={`markdown-message ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={lowSpec ? [rehypeKatex] : [rehypeKatex, [rehypeHighlight, { detect: true }]]}
        components={{
          img({ alt, src }) {
            if (!src) return <span>{alt || 'Image'}</span>
            return <a href={src} target="_blank" rel="noreferrer" onClick={(event) => {
              event.preventDefault()
              void openLink(src)
            }}>{alt || 'Image'}</a>
          },
          a({ children, href }) {
            return <a href={href} target="_blank" rel="noreferrer" onClick={(event) => {
              if (!href) return
              event.preventDefault()
              void openLink(href)
            }}>{children}</a>
          },
          pre({ children }) {
            const code = markdownText(children).replace(/\n$/, '')
            return <div className="markdown-code">
              <div className="markdown-code-toolbar">
                <span>Code</span>
                <button className="code-copy" type="button" aria-label={copiedCode === code ? 'Code copied' : 'Copy code'} title="Copy code" onClick={() => void copyCode(code)}>
                  {copiedCode === code ? <Check size={13} /> : <Copy size={13} />}{copiedCode === code ? 'Copied' : 'Copy code'}
                </button>
              </div>
              <pre>{children}</pre>
              {copyError && <ErrorNotice message={copyError} onDismiss={() => setCopyError('')} />}
            </div>
          },
        }}
      >
        {body}
      </ReactMarkdown>
      {linkError && <ErrorNotice message={linkError} onDismiss={() => setLinkError('')} />}
    </div>
  )
}

export default memo(MarkdownMessage)
