'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowDown, RefreshCw } from 'lucide-react'
import useSWR from 'swr'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { changeColor, formatQuote } from '@/features/market/quotes'
import { StockLogo } from '@/features/market/stock-logo'
import { useWatchlist } from '@/hooks/use-watchlist'
import { marketPolling, swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'

const us = ['AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META', 'TSLA', 'JPM', 'V', 'AMD', 'NFLX', 'AVGO']
const india = [
  'RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'ICICIBANK.NS', 'INFY.NS', 'SBIN.NS',
  'ITC.NS', 'BHARTIARTL.NS', 'LT.NS', 'AXISBANK.NS', 'MARUTI.NS', 'HINDUNILVR.NS',
]
const count = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 })

interface VolumeRow {
  symbol: string
  name: string
  asOf: number
  timeZone: string
  status: 'active' | 'stale' | 'closed'
  price: number
  currencySymbol: string
  changePct: number | null
  volume: number
  average: number
  ratio: number
  growthPct: number
  history: number[]
}

function cutoff(row: VolumeRow) {
  // The timestamp marks the start of the last completed five-minute bar.
  const end = new Date((row.asOf + 300) * 1000)
  const label = row.status === 'closed' ? 'Market closed' : row.status === 'stale' ? 'Delayed data' : 'Session in progress'
  const options: Intl.DateTimeFormatOptions = {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }
  try {
    return label + ' · Through ' + end.toLocaleString('en-US', { ...options, timeZone: row.timeZone })
  } catch {
    return label + ' · Through ' + end.toLocaleString('en-US', { ...options, timeZone: 'UTC' })
  }
}

function History({ row }: { row: VolumeRow }) {
  const peak = Math.max(1, ...row.history)
  const description = 'Session volumes from oldest to latest, ' + row.history.map(value => count.format(value)).join(', ')
  return (
    <span className="inline-flex h-9 items-end gap-1" role="img" aria-label={description} title={description}>
      {row.history.map((value, i) => (
        <span key={i} className="w-2 rounded-t-sm bg-muted-foreground/40 last:bg-chart-1"
          style={{ height: (value / peak) * 100 + '%' }} />
      ))}
    </span>
  )
}

function Ranking({ rows }: { rows: VolumeRow[] }) {
  const { selectSymbol } = useWatchlist()
  const [onlyRising, setOnlyRising] = useState(false)
  const rising = rows.filter(row => row.growthPct > 0)
  const ranking = [...(onlyRising ? rising : rows)].sort((a, b) => b.growthPct - a.growthPct)
  const commonTime = rows.every(row => row.asOf === rows[0].asOf && row.timeZone === rows[0].timeZone && row.status === rows[0].status)
  const grid = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 px-4 sm:px-6 md:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr_1fr_1fr]'
  return (
    <section className="panel overflow-hidden" aria-label="Volume rankings">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6">
        <div className="space-y-1">
          <h2 className="font-semibold tracking-tight sm:text-lg">{rising.length} of {rows.length} above average</h2>
          {commonTime && <p className="text-xs text-muted-foreground">{cutoff(rows[0])}</p>}
        </div>
        <div role="group" aria-label="Filter by volume" className="flex gap-1 rounded-lg bg-muted/70 p-1">
          {['All', 'Above average'].map((label, index) => (
            <button key={label} aria-pressed={onlyRising === Boolean(index)} onClick={() => setOnlyRising(Boolean(index))}
              className="h-8 rounded-md px-3 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary dark:aria-pressed:bg-primary/20">
              {label}
            </button>
          ))}
        </div>
      </div>
      <div aria-hidden className={cn(grid, 'border-y bg-muted/35 py-3 text-right text-xs text-muted-foreground max-md:hidden')}>
        <span className="text-left">Symbol</span><span>Price</span><span>Sessions</span><span>Volume</span><span>Average</span>
        <span className="inline-flex items-center justify-end gap-1 text-primary">Relative <ArrowDown size={13} /></span>
      </div>
      <ol className="divide-y">
        {ranking.map((row, index) => (
          <li key={row.symbol} className={cn(grid, 'py-4 text-right text-sm hover:bg-muted/35')}>
            <Link href="/" onClick={() => selectSymbol(row.symbol)} title={row.name}
              className="flex min-w-0 items-center gap-2 text-left hover:text-primary sm:gap-3">
              <span className="w-4 shrink-0 text-xs text-muted-foreground max-sm:hidden">{index + 1}</span>
              <StockLogo symbol={row.symbol} className="size-8" />
              <span className="min-w-0">
                <span className="block truncate font-semibold">{row.symbol}</span>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground">{row.name}</span>
              </span>
            </Link>
            <div className="max-md:col-span-2 max-md:row-start-2 max-md:flex max-md:items-center max-md:gap-2 max-md:text-left">
              <span className="sr-only">Price </span>{formatQuote(row.symbol, row.price, row.currencySymbol)}
              <span className={cn('block text-xs md:mt-0.5', changeColor(row.changePct))}>{percent(row.changePct)}</span>
            </div>
            <div className="max-md:col-start-2 max-md:row-start-3"><History row={row} /></div>
            <div className="max-md:col-start-1 max-md:row-start-3 max-md:text-left md:contents">
              <div><span className="mr-2 text-xs text-muted-foreground md:sr-only">Volume</span>{count.format(row.volume)}</div>
              <div className="text-muted-foreground">
                <span className="mr-2 text-xs md:sr-only">Average</span>{count.format(row.average)}
              </div>
            </div>
            <div className="max-md:col-start-2 max-md:row-start-1">
              <span className="sr-only">Relative volume </span>
              <span className={cn('font-semibold', row.growthPct > 0 && 'text-success')}>{row.ratio.toFixed(2)}×</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{percent(row.growthPct)}</span>
            </div>
            {!commonTime && <span className="col-span-full text-left text-xs text-muted-foreground">{cutoff(row)}</span>}
          </li>
        ))}
      </ol>
      {!ranking.length && <p role="status" className="p-6 text-center text-sm text-muted-foreground">No symbols are above their same-time average.</p>}
      <p className="border-t px-4 py-3 text-xs leading-5 text-muted-foreground sm:px-6">
        Yahoo Finance · Bars show cumulative volume in chronological order. The highlighted bar is the latest session. Price changes are relative to the previous close.
      </p>
    </section>
  )
}

export default function VolumePage() {
  const { selectedStocks } = useWatchlist()
  const [preset, setPreset] = useState('US stocks')
  const symbols = preset === 'US stocks' ? us : preset === 'NSE India' ? india : selectedStocks
  const { data, error, isValidating, mutate } = useSWR<{ rows: VolumeRow[]; missing: string[] }>(
    symbols.length ? endpoints.volume(symbols) : null,
    swrFetcher, { ...marketPolling, refreshInterval: 60_000 },
  )

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[25px] font-semibold tracking-tight sm:text-[28px]">Rising volume</h1>
        <button onClick={() => mutate()} disabled={isValidating || !symbols.length}
          className="icon-button border bg-card" aria-label="Refresh volume rankings">
          <RefreshCw size={16} className={cn(isValidating && 'animate-spin')} />
        </button>
      </div>
      <div className="flex w-fit gap-1 rounded-xl bg-muted/70 p-1" role="group" aria-label="Market list">
        {['US stocks', 'NSE India', 'Watchlist'].map(label => (
          <button key={label} aria-pressed={preset === label} onClick={() => setPreset(label)}
            className="h-9 rounded-lg px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary sm:px-4 sm:text-sm dark:aria-pressed:bg-primary/20">
            {label}
          </button>
        ))}
      </div>
      <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
        Compare session volume through the last completed five-minute bar with the same-time average of two to four earlier sessions. A reading of 2× means twice the usual volume.
      </p>
      {!symbols.length ? (
        <div className="panel space-y-4 p-8 text-center text-sm">
          <p>Add stocks to your watchlist to compare their volume.</p>
          <Link href="/search" className="primary-button">Open watchlist</Link>
        </div>
      ) : !data ? (
        error ? <DataError error={error} retry={() => mutate()} /> :
          <Skeleton role="status" aria-label="Loading volume rankings" className="h-96 rounded-2xl" />
      ) : (
        <>
          {error && <p role="alert" className="text-sm text-warning">Refresh failed. Showing the last available results.</p>}
          {data.missing.length > 0 && (
            <p role="status" className="text-sm text-muted-foreground">Comparable volume unavailable for {data.missing.join(', ')}.</p>
          )}
          {data.rows.length > 0 ? <Ranking key={preset} rows={data.rows} /> :
            <DataError error="No comparable sessions available for this list." retry={() => mutate()} />}
        </>
      )}
    </div>
  )
}
