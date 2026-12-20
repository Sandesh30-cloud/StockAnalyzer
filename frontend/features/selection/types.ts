import type { Rank, Setup } from '../order-blocks/types'

export type Side = 'bullish' | 'bearish'

export interface FlowRow extends Rank {
  path: [number, number][]
  fromOpenPct: number
  move5mPct: number | null
  volume5m: number | null
  volumeRatio5m: number | null
  profile: number[] | null
  profileLow: number
  profileHigh: number
  poc: number | null
  vwap: number | null
  targets: Setup['targets']
  volumeKind: Setup['volumeKind']
}

export interface Interest {
  asOf: string
  previousDate: string
  changePct: number
  openInterest: number
  frontExpiry: string
  priceChangePct: number | null
  source: string
}

export interface SelectionProps {
  rows: FlowRow[]
  highlight: string
  onHighlight: (symbol: string) => void
  onSelect: (symbol: string) => void
}
