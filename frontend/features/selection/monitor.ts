import type { FlowRow } from './types'

export interface FastQuote {
  source: 'upstox' | 'yahoo'
  kind: 'quote' | 'close'
  price: number
  previousClose: number | null
  open: number | null
  volume: number | null
  asOf: number
}

export interface Feed {
  quotes: Record<string, FastQuote>
  configured: boolean
  checkedAt: number
  notice?: string | null
}

const offset = 330 * 60
const istDay = (seconds: number) => Math.floor((seconds + offset) / 86400)

// A monitoring window only. No assertion about holidays or special sessions.
export function nseWindow(seconds: number) {
  const ist = new Date((seconds + offset) * 1000)
  const minute = ist.getUTCHours() * 60 + ist.getUTCMinutes()
  return ist.getUTCDay() % 6 !== 0 && minute >= 555 && minute < 930
}

export function feedInterval(feed: Feed | undefined, now: number) {
  if (nseWindow(now)) return feed?.configured ? 10_000 : 20_000
  const open = istDay(now) * 86400 - offset + 555 * 60
  return open > now && nseWindow(open) ? Math.min(300_000, (open - now + 1) * 1000) : 300_000
}

export function quoteState(quote: FastQuote | undefined, now: number, error: boolean) {
  if (!quote) return 'missing'
  if (error) return 'failed'
  if (!nseWindow(now)) return 'review'
  return nseWindow(quote.asOf) && quote.asOf <= now && now - quote.asOf <= 90 ? 'recent' : 'delayed'
}

// Never count a day reset, a delayed print, or a provider change as a trade.
export function incoming(before: FastQuote | undefined, quote: FastQuote, now: number) {
  if (!before || before.volume == null || quote.volume == null ||
      before.source !== quote.source || before.kind !== quote.kind ||
      quote.volume < before.volume || quoteState(quote, now, false) !== 'recent' ||
      !nseWindow(before.asOf)) return null
  const seconds = quote.asOf - before.asOf
  if (seconds < 1 || seconds > 90) return null
  return { shares: quote.volume - before.volume, seconds }
}

// A suspended tab can still contain the last session at the next open.
export function sessionRows(rows: FlowRow[], now: number) {
  if (!nseWindow(now)) return rows
  return rows.map(row => row.symbol.endsWith('.NS') &&
    (row.status === 'closed' || istDay(row.through) !== istDay(now)) ?
    { ...row, status: 'stale' as const } : row)
}
