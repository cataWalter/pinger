import { useCallback, useState } from 'react'

export function useScheduledJobs() {
  const [jobs, setJobs] = useState<never[]>([])
  const [open, setOpen] = useState(false)
  const [times, setTimes] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    setJobs([])
    setTimes({})
    setError('')
    setLoading(false)
  }, [])

  const openDialog = useCallback(() => {
    setOpen(true)
    setError('')
    void refresh()
  }, [refresh])

  return { jobs, setJobs, open, setOpen, times, setTimes, loading, error, setError, refresh, openDialog }
}