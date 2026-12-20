import type { Setup } from '../order-blocks/types'

export interface Observation {
  time: number
  kind: 'block' | 'retest' | 'invalidated' | 'break' | 'volume'
  side: 'bullish' | 'bearish' | 'neutral'
  value: number
}

export interface Session {
  symbol: string
  status: 'recent' | 'review' | 'delayed'
  through: number
  checkedAt: number
  source: 'upstox' | 'yahoo'
  notice?: string
  configured: boolean
  poll: boolean
  price: number
  open: number | null
  high: number
  low: number
  complete: boolean
  chartCurrent: boolean
  opening: { low: number; high: number; through: number } | null
  minutes: Setup['bars']
  chart: Setup | null
  events: Observation[]
}

export function recent(data: Session, now: number) {
  const age = now - data.through
  return data.status === 'recent' && age >= 0 && age <= 90
}

// Do not send retrospective alerts when opening the page, resuming after
// a gap or changing providers. The candle must have closed since the last poll.
export function newEvents(prev: Session | null, current: Session, now: number) {
  if (!prev || !recent(current, now) || !current.chartCurrent ||
    prev.status !== 'recent' || prev.symbol !== current.symbol || prev.source !== current.source ||
    current.through - prev.through !== 60) return []
  return current.events.filter(event => event.time === current.through)
}

export function priceCrossing(prev: Session | null, current: Session, level: number, now: number) {
  if (!prev || !recent(current, now) || prev.status !== 'recent' ||
    prev.source !== current.source || prev.symbol !== current.symbol ||
    current.through - prev.through !== 60 || !Number.isFinite(level) || level <= 0) return null
  if (prev.price < level && current.price >= level) return 'up'
  if (prev.price > level && current.price <= level) return 'down'
  return null
}

export function minuteChart(data: Session): Setup {
  const last = data.minutes.at(-1)!
  return {
    symbol: data.symbol, currencySymbol: '₹', timeZone: 'Asia/Kolkata',
    price: data.price, status: data.status === 'review' ? 'closed' : data.status === 'recent' ? 'active' : 'stale',
    asOf: last.time, changeBasis: 'sessionOpen', changePct: data.open ? 100 * (data.price / data.open - 1) : 0,
    direction: 'choppy', score: 0, relativeVolume: null,
    volumeKind: data.minutes.some(bar => bar.volume != null) ? 'exchange' : 'unavailable',
    support: null, resistance: null, targets: [], block: null, sweep: null,
    vwap: null, reasons: [], bars: data.minutes,
  }
}
