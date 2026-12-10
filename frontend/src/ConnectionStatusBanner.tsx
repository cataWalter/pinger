import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WifiOff } from 'lucide-react'
import type { ConnectionProblem } from './useConnectionProblem'
import { useExitTransition } from './hooks/useExitTransition'

const problemKeys: Record<ConnectionProblem, string> = {
  'browser-offline': 'workspace.connection.browserOffline',
  'server-unreachable': 'workspace.connection.serverUnreachable',
}

export function ConnectionStatusBanner({ problem, pendingEvents = 0 }: { problem: ConnectionProblem | null; pendingEvents?: number }) {
  const { t } = useTranslation()
  // Keep the most recent problem so the banner still has text while it fades out.
  const [lastProblem, setLastProblem] = useState(problem)
  if (problem && problem !== lastProblem) setLastProblem(problem)
  const exit = useExitTransition(problem !== null)
  const shown = problem ?? lastProblem
  if (!exit.mounted || !shown) return null
  return (
    <div className="connection-banner" role="status" data-closing={exit.closing ? 'true' : undefined}>
      <WifiOff size={15} aria-hidden="true" />
      <span>{pendingEvents > 0
        ? t(pendingEvents === 1 ? 'workspace.connection.pendingSingle' : 'workspace.connection.pendingPlural', { count: pendingEvents })
        : t(problemKeys[shown])}</span>
    </div>
  )
}

