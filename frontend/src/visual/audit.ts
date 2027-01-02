import axe from 'axe-core'

export type AuditIssue = { rule: string; target: string; detail: string }

const MIN_TEXT_PX = 11

function describe(element: Element) {
  const classes = Array.from(element.classList).filter((name) => !name.startsWith('is-') && !name.startsWith('epr')).slice(0, 2)
  const parent = element.parentElement
  const own = `${element.tagName.toLowerCase()}${classes.map((name) => `.${name}`).join('')}`
  return classes.length > 0 || !parent ? own : `${parent.tagName.toLowerCase()}${Array.from(parent.classList).slice(0, 1).map((name) => `.${name}`).join('')} > ${own}`
}

function isPainted(element: Element) {
  if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false
  if (element.closest('.visually-hidden, .epr-main, [aria-hidden="true"].icon-tooltip')) return false
  const { width, height } = element.getBoundingClientRect()
  return width > 1 && height > 1
}

function textElements(root: Element) {
  const elements = new Set<Element>()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const parent = walker.currentNode.parentElement
    if (parent && walker.currentNode.textContent?.trim() && isPainted(parent)) elements.add(parent)
  }
  return Array.from(elements)
}

function clippedBy(element: Element) {
  const style = getComputedStyle(element)
  if (style.overflowX !== 'hidden' || style.textOverflow === 'ellipsis' || style.getPropertyValue('-webkit-line-clamp') !== 'none') return 0
  return Math.max(0, element.scrollWidth - element.clientWidth - 1)
}

// Overlap is checked between siblings only, because menus and badges sit on top of other content on purpose.
function overlappingControls(root: Element) {
  const issues: AuditIssue[] = []
  const controls = Array.from(root.querySelectorAll('button, input, select, textarea, a[href]')).filter(isPainted)
  for (const [index, control] of controls.entries()) {
    const box = control.getBoundingClientRect()
    for (const other of controls.slice(index + 1)) {
      if (other.parentElement !== control.parentElement) continue
      const next = other.getBoundingClientRect()
      const x = Math.min(box.right, next.right) - Math.max(box.left, next.left)
      const y = Math.min(box.bottom, next.bottom) - Math.max(box.top, next.top)
      if (x > 1 && y > 1) issues.push({ rule: 'overlap', target: `${describe(control)} + ${describe(other)}`, detail: `${Math.round(x)}x${Math.round(y)}px` })
    }
  }
  return issues
}

export async function auditScene(root: Element = document.body): Promise<AuditIssue[]> {
  const issues: AuditIssue[] = []
  for (const element of textElements(root)) {
    const size = parseFloat(getComputedStyle(element).fontSize)
    if (size < MIN_TEXT_PX - 0.05) issues.push({ rule: 'small-text', target: describe(element), detail: `${size.toFixed(1)}px` })
    const clipped = clippedBy(element)
    if (clipped > 0) issues.push({ rule: 'clipped-text', target: describe(element), detail: `${clipped}px` })
  }
  issues.push(...overlappingControls(root))
  const { violations } = await axe.run(root, { runOnly: ['color-contrast'], resultTypes: ['violations'] })
  for (const node of violations.flatMap((violation) => violation.nodes)) {
    const data = node.any[0]?.data as { contrastRatio?: number; fgColor?: string; bgColor?: string } | undefined
    issues.push({ rule: 'contrast', target: node.target.join(' '), detail: `${data?.contrastRatio} (${data?.fgColor} on ${data?.bgColor})` })
  }
  const seen = new Set<string>()
  return issues.filter((issue) => {
    const key = `${issue.rule} ${issue.target}`
    return !seen.has(key) && seen.add(key)
  })
}
