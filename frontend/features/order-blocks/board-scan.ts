import type { Rank, Scan } from './types'

const minute = 60_000
const batchSize = 12

// During the first minute there is no completed NSE bar to rank. Leave the
// independently polled quote strip running and avoid an empty 218-stock scan.
export function waitingForFirstBar(now: number, symbols: string[]) {
  const ist = new Date(now + 330 * minute)
  if (ist.getUTCDay() % 6 === 0 || !symbols.every(symbol => symbol.endsWith('.NS'))) return 0
  const first = ist.setUTCHours(9, 16, 5, 0) - 330 * minute
  return now >= first - 65_000 && now < first ? first : 0
}

// This is a polling schedule, not a claim that the exchange is trading.
export function nextBoardScan(started: number, finished: number, hasNse: boolean, closed: boolean, failed: boolean) {
  if (failed) return finished + 2 * minute
  if (closed) {
    const idle = finished + 5 * minute
    const ist = new Date(finished + 330 * minute)
    const localMinute = ist.getUTCHours() * 60 + ist.getUTCMinutes()
    if (!hasNse || ist.getUTCDay() === 0 || ist.getUTCDay() === 6 || localMinute >= 945) return idle
    // Wake up near the first completed minute, even if a five-minute sleep
    // would otherwise keep yesterday's close on screen after the open.
    const firstClose = ist.setUTCHours(9, 16, 5, 0) - 330 * minute
    if (finished < firstClose) return Math.max(finished + 10_000, Math.min(idle, firstClose))
  }
  // Leave time for providers to publish the close, and never run catch-up
  // scans back-to-back when a large universe takes longer than one minute.
  const boundary = (Math.floor(started / minute) + 1) * minute + 5000
  return Math.max(boundary, finished + 10_000)
}

type Snapshot<T extends Rank> = { rows: T[]; missing: string[]; progress: number }

export async function scanBatches<T extends Rank>(
  symbols: string[],
  flow: boolean,
  signal: AbortSignal,
  read: (batch: string[], signal: AbortSignal) => Promise<Scan<T>>,
  onBatch: (snapshot: Snapshot<T>) => void,
) {
  const stop = new AbortController()
  const active = AbortSignal.any([signal, stop.signal])
  const results: Scan<T>[] = []
  let cursor = 0
  let progress = 0
  let error = ''
  let limited = false
  // Preserve request order even when the second batch arrives first.
  const snapshot = () => ({
    rows: results.flatMap(result => result.rows),
    missing: results.flatMap(result => result.missing),
    progress,
  })
  async function worker() {
    while (!active.aborted && cursor < symbols.length) {
      const start = cursor
      cursor += batchSize
      const batch = symbols.slice(start, cursor)
      try {
        const result = await read(batch, active)
        if (active.aborted) return
        if (!Array.isArray(result.rows) || !Array.isArray(result.missing)) {
          throw new Error('Incomplete scan response.')
        }
        results[start / batchSize] = result
        progress += batch.length
        if (result.limited) {
          limited = true
          stop.abort()
          return
        }
        onBatch(snapshot())
      } catch (cause) {
        if (active.aborted) return
        limited = (cause as { status?: number } | null)?.status === 429
        error = cause instanceof Error ? cause.message : 'Unable to complete the scan.'
        stop.abort()
      }
    }
  }
  await Promise.all(Array.from({ length: flow ? 2 : 1 }, worker))
  if (signal.aborted) return null
  const final = snapshot()
  if (limited) error = 'Quote provider limit reached. The scan will retry in two minutes.'
  if (!error && !final.rows.length) error = 'No rankings available for this list.'
  return { ...final, error, limited }
}
