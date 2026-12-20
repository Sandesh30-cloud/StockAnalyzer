export type Direction = 'bullish' | 'bearish' | 'choppy'
type Status = 'active' | 'closed' | 'stale'

interface Block {
  direction: Exclude<Direction, 'choppy'>
  low: number
  high: number
  time: number
  confirmedAt: number
  retested: boolean
  retestedAt?: number
}

interface Quote {
  symbol: string
  currencySymbol: string
  status: Status
  timeZone: string
  price: number
  changePct: number
  changeBasis: 'previousClose' | 'sessionOpen'
  direction: Direction
}

export interface Setup extends Quote {
  asOf: number
  score: number
  relativeVolume: number | null
  volumeKind: 'exchange' | 'ticks' | 'unavailable'
  support: number | null
  resistance: number | null
  targets: { level: number; time: number }[]
  vwap: number | null
  sweep: null | { side: 'high' | 'low'; time: number; level: number }
  block: Block | null
  blocks?: (Block & { invalidatedAt: number | null })[]
  bars: { time: number; open: number; high: number; low: number; close: number; volume: number | null }[]
  reasons: string[]
}

export interface Rank extends Quote {
  name: string
  sector: string
  through: number
  interval: number
  strength: number
  rangePct: number
  gapPct: number
  sessions: number
  excursionPct: number
  block: Block | null
  sweep: Setup['sweep']
  relativeVolume: number | null
}

export interface Scan<T extends Rank = Rank> {
  rows: T[]
  missing: string[]
  limited: boolean
}

export function shortSymbol(symbol: string) {
  return symbol.replace(/\.NS$/, '')
}

export function clock(seconds: number, timeZone: string, date = true) {
  return new Date(seconds * 1000).toLocaleString('en-GB', {
    timeZone, hour: '2-digit', minute: '2-digit',
    ...(date ? { day: 'numeric', month: 'short', timeZoneName: 'short' } : {}),
  })
}
