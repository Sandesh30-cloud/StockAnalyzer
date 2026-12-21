'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { apiFetch } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { boardFreshness } from './board-freshness'
import { nextBoardScan, scanBatches, waitingForFirstBar } from './board-scan'
import type { Rank, Scan } from './types'

// Keep the first rankings visible during a refresh. Commit subsequent scans as
// a unit so partially refreshed rows never displace a selection or change ranks.
export function useBoard<T extends Rank = Rank>(symbols: string[], flow = false) {
  const key = symbols.join(',')
  const [state, setState] = useState({
    rows: [] as T[], prior: [] as T[], hasScan: false, missing: [] as string[], error: '',
    progress: 0, loading: true, checkedAt: 0, nextRefreshAt: 0, lastSuccessAt: 0,
  })
  const refresh = useRef<() => void>(() => {})
  const { rows, nextExpiry } = useMemo(
    () => boardFreshness(state.rows, !!state.error, state.checkedAt),
    [state.rows, state.error, state.checkedAt],
  )
  useEffect(() => {
    if (nextExpiry === null) return
    const checkAge = () => {
      const checkedAt = Date.now()
      if (checkedAt >= nextExpiry) setState(old => ({ ...old, checkedAt }))
    }
    const expiryTimer = setTimeout(checkAge, Math.max(0, nextExpiry - Date.now()))
    document.addEventListener('visibilitychange', checkAge)
    return () => {
      clearTimeout(expiryTimer)
      document.removeEventListener('visibilitychange', checkAge)
    }
  }, [nextExpiry])
  useEffect(() => {
    if (!key) return
    const list = key.split(',')
    const hasNse = list.some(symbol => symbol.endsWith('.NS'))
    let timer: ReturnType<typeof setTimeout>
    let pending: AbortController | undefined
    let disposed = false
    let next = 0
    let blockedUntil = 0
    function schedule() {
      clearTimeout(timer)
      if (!disposed && !document.hidden && !pending) {
        timer = setTimeout(scan, Math.max(0, next - Date.now()))
      }
    }
    async function scan() {
      if (pending || document.hidden || disposed) return
      const started = Date.now()
      if (started < blockedUntil) return schedule()
      const firstBar = waitingForFirstBar(started, list)
      if (firstBar) {
        next = firstBar
        setState(old => ({
          ...old, rows: [], prior: [], hasScan: false, missing: [], error: '',
          checkedAt: started, progress: 0, nextRefreshAt: firstBar, lastSuccessAt: 0, loading: false,
        }))
        return schedule()
      }
      clearTimeout(timer)
      pending = new AbortController()
      // Retrying a failed scan must not re-enable its previous active rows.
      setState(old => ({
        ...old, loading: true, progress: 0, nextRefreshAt: 0, checkedAt: started,
        error: old.rows.length ? old.error : '',
      }))
      const result = await scanBatches<T>(list, flow, pending.signal,
        (batch, signal) => apiFetch<Scan<T>>(endpoints.board(batch, flow), {
          signal: AbortSignal.any([signal, AbortSignal.timeout(26_000)]),
        }),
        ({ rows, progress, missing }) => {
          const checkedAt = Date.now()
          setState(old => old.hasScan ? { ...old, progress } : { ...old, rows, missing, progress, checkedAt })
        })
      pending = undefined
      if (disposed) return
      if (!result) {
        // If visibility changed twice during cancellation, resume now.
        next = 0
        return schedule()
      }
      const { rows, missing, progress, error, limited } = result
      const complete = !error
      const checkedAt = Date.now()
      const nextRefreshAt = nextBoardScan(started, checkedAt, hasNse, rows.every(r => r.status === 'closed'), !complete)
      next = nextRefreshAt
      if (limited) blockedUntil = next
      setState(old => ({
        rows: complete || !old.hasScan ? rows : old.rows,
        prior: complete && old.hasScan ? old.rows : old.prior,
        hasScan: complete || old.hasScan,
        lastSuccessAt: complete ? checkedAt : old.lastSuccessAt, nextRefreshAt,
        missing, error, progress, loading: false, checkedAt,
      }))
      schedule()
    }
    function visibilityChanged() {
      if (document.hidden) pending?.abort()
      schedule()
    }
    refresh.current = scan
    void scan()
    document.addEventListener('visibilitychange', visibilityChanged)
    return () => {
      disposed = true
      pending?.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibilityChanged)
    }
  }, [key, flow])
  const awaitingFirstBar = !state.loading && !state.hasScan && !state.error && !!state.nextRefreshAt
  return { ...state, rows, awaitingFirstBar, refresh: () => refresh.current() }
}
