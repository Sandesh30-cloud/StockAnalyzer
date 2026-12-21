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
  if (!nseWindow(open)) return 300_000
  if (open > now) return Math.min(300_000, (open - now + 1) * 1000)
  // A final trade can arrive before the last completed public candle.
  const close = open + 375 * 60
  if (now < close + 900) {
    const quotes = Object.values(feed?.quotes ?? {})
    if (quotes.length < 5 || quotes.some(q => q.asOf < close)) return 20_000
  }
  return 300_000
}

export function quoteState(quote: FastQuote | undefined, now: number, error: boolean) {
  if (!quote) return 'missing'
  if (error) return 'failed'
  if (!nseWindow(now)) return 'review'
  return nseWindow(quote.asOf) && quote.asOf <= now && now - quote.asOf <= 90 ? 'recent' : 'delayed'
}

export function quoteAge(asOf: number, now: number) {
  const age = now - asOf
  if (age < 0) return 'Check time'
  if (age < 120) return age + 's ago'
  if (age < 3600) return Math.floor(age / 60) + 'm ago'
  if (age < 86400) return Math.floor(age / 3600) + 'h ago'
  return Math.floor(age / 86400) + 'd ago'
}

// Never count a day reset, a delayed print, or a provider change as a trade.
export function incoming(before: FastQuote | undefined, quote: FastQuote, now: number, previousCheck?: number) {
  if (!before || before.volume == null || quote.volume == null ||
      before.source !== quote.source || before.kind !== quote.kind ||
      quote.volume < before.volume || quoteState(quote, now, false) !== 'recent' ||
      quoteState(before, previousCheck ?? before.asOf, false) !== 'recent') return null
  const seconds = quote.asOf - before.asOf
  if (seconds < 1 || seconds > 90) return null
  return { shares: quote.volume - before.volume, seconds }
}

// A suspended tab can still contain the last session at the next open.
// In review, compare only NSE rows from the same latest observed session.
export function sessionRows(rows: FlowRow[], now: number) {
  const monitoring = nseWindow(now)
  const day = monitoring ? istDay(now) : rows.reduce((latest, row) =>
    row.symbol.endsWith('.NS') && row.through <= now ? Math.max(latest, istDay(row.through)) : latest, 0)
  const expired = (row: FlowRow) => row.symbol.endsWith('.NS') && row.status !== 'stale' &&
    ((monitoring && row.status === 'closed') || istDay(row.through) !== day || row.through > now)
  return rows.some(expired) ? rows.map(row => expired(row) ? { ...row, status: 'stale' as const } : row) : rows
}

export function quoteLabel(quote: FastQuote) {
  if (quote.source === 'upstox') return 'Upstox LTP'
  return quote.kind === 'close' ? 'Yahoo 1m' : 'Yahoo quote'
}
