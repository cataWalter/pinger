import { Clipboard } from '@wailsio/runtime'
import { isValidElement, memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy } from 'lucide-react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import './i18n'
import { AppService } from '../bindings/mychat/desktop'
import { ErrorNotice } from './ErrorNotice'

type PluggableList = NonNullable<ComponentProps<typeof ReactMarkdown>['remarkPlugins']>

type MathPluginBundle = {
  remarkMath: PluggableList[number]
  rehypeKatex: PluggableList[number]
}

type HighlightPlugin = PluggableList[number]

const BASE_REMARK_PLUGINS: PluggableList = [remarkGfm]
const EMPTY_REHYPE_PLUGINS: PluggableList = []

let cachedMathPlugins: MathPluginBundle | null = null
let pendingMathPlugins: Promise<MathPluginBundle> | null = null

let cachedHighlightPlugin: HighlightPlugin | null = null
let pendingHighlightPlugin: Promise<HighlightPlugin> | null = null

function loadMathPlugins(): Promise<MathPluginBundle> {
  if (cachedMathPlugins) return Promise.resolve(cachedMathPlugins)
  if (!pendingMathPlugins) {
    pendingMathPlugins = Promise.all([
      import('remark-math'),
      import('rehype-katex'),
      import('katex/dist/katex.min.css'),
    ]).then(([remarkMathMod, rehypeKatexMod]) => {
      cachedMathPlugins = {
        remarkMath: remarkMathMod.default,
        rehypeKatex: rehypeKatexMod.default,
      }
      return cachedMathPlugins
    })
  }
  return pendingMathPlugins
}

function loadHighlightPlugin(): Promise<HighlightPlugin> {
  if (cachedHighlightPlugin) return Promise.resolve(cachedHighlightPlugin)
  if (!pendingHighlightPlugin) {
    pendingHighlightPlugin = import('rehype-highlight').then((mod) => {
      cachedHighlightPlugin = [mod.default, { detect: true }]
      return cachedHighlightPlugin
    })
  }
  return pendingHighlightPlugin
}

const MATH_DELIMITER_PATTERN = /\$\$[\s\S]+?\$\$|(?<!\\)\$(?!\s)(?:[^$\n]|\\\$)+?(?<!\s)\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)/
const CODE_FENCE_PATTERN = /(?:^|\n)(?:```|~~~)/

function containsMath(body: string): boolean {
  return body.includes('$') || body.includes('\\(') || body.includes('\\[')
    ? MATH_DELIMITER_PATTERN.test(body)
    : false
}

function containsCodeFence(body: string): boolean {
  return (body.includes('```') || body.includes('~~~')) && CODE_FENCE_PATTERN.test(body)
}

function markdownText(children: ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') return String(children)
  if (Array.isArray(children)) return children.map(markdownText).join('')
  if (isValidElement<{ children?: ReactNode }>(children)) return markdownText(children.props.children)
  return ''
}

function MarkdownMessage({ body, className = 'message-body', lowSpec = false, streaming = false }: {
  body: string
  className?: string
  lowSpec?: boolean
  streaming?: boolean
}) {
  const { t } = useTranslation()
  const [copiedCode, setCopiedCode] = useState('')
  const [copyError, setCopyError] = useState('')
  const [linkError, setLinkError] = useState('')
  const [mathPlugins, setMathPlugins] = useState<MathPluginBundle | null>(() => cachedMathPlugins)
  const [highlightPlugin, setHighlightPlugin] = useState<HighlightPlugin | null>(() => cachedHighlightPlugin)
  const copyResetTimeout = useRef<number | null>(null)

  const needsMath = !streaming && containsMath(body)
  const needsHighlight = !streaming && !lowSpec && containsCodeFence(body)

  useEffect(() => () => {
    if (copyResetTimeout.current !== null) window.clearTimeout(copyResetTimeout.current)
  }, [])

  useEffect(() => {
    if (!needsMath || mathPlugins) return
    let active = true
    void loadMathPlugins().then((loaded) => {
      if (active) setMathPlugins(loaded)
    })
    return () => { active = false }
  }, [needsMath, mathPlugins])

  useEffect(() => {
    if (!needsHighlight || highlightPlugin) return
    let active = true
    void loadHighlightPlugin().then((loaded) => {
      if (active) setHighlightPlugin(loaded)
    })
    return () => { active = false }
  }, [needsHighlight, highlightPlugin])

  const copyCode = useCallback(async (code: string) => {
    try {
      await Clipboard.SetText(code)
      setCopyError('')
      setCopiedCode(code)
      if (copyResetTimeout.current !== null) window.clearTimeout(copyResetTimeout.current)
      copyResetTimeout.current = window.setTimeout(() => setCopiedCode(''), 1400)
    } catch (copyFailure) {
      setCopyError(copyFailure instanceof Error ? copyFailure.message : String(copyFailure))
    }
  }, [])

  const openLink = useCallback(async (href: string) => {
    setLinkError('')
    try {
      await AppService.OpenExternalURL(href)
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error)
      setLinkError(t('formattedBody.openLinkFailed', { detail }))
    }
  }, [t])

  const remarkPlugins = useMemo<PluggableList>(
    () => (needsMath && mathPlugins ? [remarkGfm, mathPlugins.remarkMath] : BASE_REMARK_PLUGINS),
    [needsMath, mathPlugins],
  )

  const rehypePlugins = useMemo<PluggableList>(() => {
    const plugins: PluggableList = []
    if (needsMath && mathPlugins) plugins.push(mathPlugins.rehypeKatex)
    if (needsHighlight && highlightPlugin) plugins.push(highlightPlugin)
    return plugins.length > 0 ? plugins : EMPTY_REHYPE_PLUGINS
  }, [needsMath, mathPlugins, needsHighlight, highlightPlugin])

  const components = useMemo<Components>(() => ({
    img({ alt, src }) {
      if (!src) return <span>{alt || t('formattedBody.image')}</span>
      return <a href={src} target="_blank" rel="noreferrer" onClick={(event) => {
        event.preventDefault()
        void openLink(src)
      }}>{alt || t('formattedBody.image')}</a>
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
          <span>{t('formattedBody.code')}</span>
          <button className="code-copy" type="button" aria-label={copiedCode === code ? t('formattedBody.codeCopied') : t('formattedBody.copyCode')} title={t('formattedBody.copyCode')} onClick={() => void copyCode(code)}>
            {copiedCode === code ? <Check size={13} /> : <Copy size={13} />}{copiedCode === code ? t('formattedBody.copied') : t('formattedBody.copyCode')}
          </button>
        </div>
        <pre>{children}</pre>
        {copyError && <ErrorNotice message={copyError} onDismiss={() => setCopyError('')} />}
      </div>
    },
  }), [copiedCode, copyCode, copyError, openLink, t])

  return (
    <div className={`markdown-message ${className}`}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={components}
      >
        {body}
      </ReactMarkdown>
      {linkError && <ErrorNotice message={linkError} onDismiss={() => setLinkError('')} />}
    </div>
  )
}

export default memo(MarkdownMessage)
