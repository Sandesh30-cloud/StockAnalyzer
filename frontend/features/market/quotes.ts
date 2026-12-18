import useSWR from 'swr'
import { swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { formatPrice } from '@/lib/format/currency'
import snapshot from './snapshot.json'

export const benchmarks: Record<string, string> = {
  '^GSPC': 'S&P 500',
  '^IXIC': 'Nasdaq',
  '^DJI': 'Dow Jones',
  '^VIX': 'VIX',
}

export const popular: Record<string, string> = {
  AAPL: 'Apple Inc.',
  NVDA: 'NVIDIA',
  MSFT: 'Microsoft',
  GOOGL: 'Alphabet',
  AMZN: 'Amazon',
  TSLA: 'Tesla',
  META: 'Meta Platforms',
}

export const forex: Record<string, string> = {
  XAUUSD: 'Gold / USD',
  USOIL: 'WTI crude oil',
  EURUSD: 'Euro / US dollar',
  GBPUSD: 'Pound / US dollar',
  USDJPY: 'US dollar / Yen',
  USDINR: 'US dollar / Rupee',
  AUDUSD: 'Australian dollar / USD',
}

export function formatQuote(symbol: string, value: number | null | undefined, prefix = '') {
  if (value == null || !Number.isFinite(value)) return '—'
  if (!Object.hasOwn(forex, symbol) || symbol === 'XAUUSD' || symbol === 'USOIL') return formatPrice(value, prefix)
  const digits = symbol === 'USDJPY' || symbol === 'USDINR' ? 3 : 5
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export interface Quote {
  symbol: string
  name: string
  exchange: string
  timeZone?: string | null
  instrumentNote?: string
  currency: string
  currencySymbol: string
  price: number
  change: number | null
  previousClose: number | null
  open: number | null
  high: number | null
  low: number | null
  volume: number | null
  high52: number | null
  low52: number | null
  asOf: number
  sessionStart: number | null
  sessionEnd: number | null
  times: string[]
  sparkline: number[]
}

export interface PricePoint {
  date: string
  close: number
  volume?: number | null
}

export interface PriceHistory {
  symbol: string
  instrumentNote?: string | null
  data: PricePoint[]
}

type MarketResponse = { quotes: (Quote | { symbol: string; error: string })[] }

export function useMarket(symbols: string[]) {
  const { data, error, isValidating, mutate } = useSWR<MarketResponse>(
    symbols.length ? endpoints.market(symbols) : null,
    swrFetcher,
    { refreshInterval: 60_000, errorRetryCount: 2 },
  )
  const quotes = new Map<string, Quote>()
  // Keep the dated first paint separate from partial responses and analysis data.
  for (const quote of data?.quotes ?? snapshot) {
    if (!('error' in quote) && symbols.includes(quote.symbol)) quotes.set(quote.symbol, quote)
  }

  const missing = data ? symbols.filter(symbol => !quotes.has(symbol)) : []
  return { quotes, missing, error, isValidating, refresh: () => mutate(), isSnapshot: !data }
}

export function asOf(seconds: number, includeDate = false) {
  return new Date(seconds * 1000).toLocaleString('en-US', {
    ...(includeDate ? { month: 'short', day: 'numeric', year: 'numeric' } : {}),
    hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York',
  }) + ' ET'
}

export function changeColor(change?: number | null) {
  if (change == null || change === 0) return 'text-muted-foreground'
  return change > 0 ? 'text-success' : 'text-destructive'
}
