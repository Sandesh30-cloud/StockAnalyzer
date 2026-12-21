'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useState } from 'react'
import { BookOpenText, ChartNoAxesGantt, CircleHelp, RefreshCw, Search, X } from 'lucide-react'
import useSWR from 'swr'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { MarketMap } from '@/features/order-blocks/market-map'
import { Rankings } from '@/features/order-blocks/rankings'
import { leaders } from '@/features/order-blocks/scenarios'
import { SetupDialog } from '@/features/order-blocks/setup-dialog'
import { clock, type Rank } from '@/features/order-blocks/types'
import { useBoard } from '@/features/order-blocks/use-board'
import { useWatchlist } from '@/hooks/use-watchlist'
import { marketPolling, swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { cn } from '@/lib/utils'

const markets = { nse: 'NSE F&O', us: 'US stocks', macro: 'FX, gold & oil', watch: 'Watchlist' }
type Market = keyof typeof markets
type Universe = { asOf: string; nse: string[]; us: string[]; macro: string[] }
const liquid = ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'ICICIBANK.NS', 'INFY.NS', 'SBIN.NS',
  'ITC.NS', 'BHARTIARTL.NS', 'LT.NS', 'AXISBANK.NS', 'MARUTI.NS', 'HINDUNILVR.NS']
const ticker = /^[A-Z0-9^][A-Z0-9.^&=-]{0,31}$/

function Method({ date }: { date: string }) {
  return (
    <details className="group panel text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 font-medium">
        <CircleHelp size={16} className="text-primary" />How to read the board
      </summary>
      <div className="grid gap-4 border-t p-4 text-[13px] leading-relaxed text-muted-foreground sm:grid-cols-2">
        <p><strong className="block font-medium text-foreground">Session strength</strong>
          A move qualifies if its distance above or below the open exceeds twice the opposite excursion and the price stays on that side of the open. Otherwise strength is zero. A score of 1× means the move matched the average daily high-to-low range as a percentage of the open over the previous 50 calendar days.</p>
        <p><strong className="block font-medium text-foreground">Market breadth and sectors</strong>
          Day changes use the previous close, so a gap can put a positive stock on the bearish board. Sector moves average the available symbols equally. Rank arrows compare two completed scans with the current filters applied.</p>
        <p><strong className="block font-medium text-foreground">Five-minute order blocks</strong>
          A close beyond the prior 6–20 candles with a body at least 0.8 times the average true range confirms a zone at the last opposing candle within six bars. A return to the zone marks a retest. A close through its far edge ends it. A sweep is a wick through one extreme followed by a close back inside.</p>
        <p><strong className="block font-medium text-foreground">Recent momentum</strong>
          Charts score the latest move over up to 12 five-minute bars. Displacement contributes up to 30 points, directional efficiency 25, session alignment 20, relative activity 15 and an aligned zone 10. This shorter trend can differ from the session ranking.</p>
        <p><strong className="block font-medium text-foreground">Shortlist</strong>
          Up to three leaders on each side with at most two from a sector. Delayed quotes and opening gaps over twice the normal range are excluded. This filter does not check company news.</p>
        <p><strong className="block font-medium text-foreground">Liquidity levels</strong>
          Charts show nearby swing prices that have yet to be touched again. The reward-to-risk calculation assumes a return to the near edge of the block and includes costs on both fills. It gives no estimate of how often the scenario succeeds.</p>
        <p className="sm:col-span-2">
          NSE membership as of {date} covers underlying shares with futures and options. Yahoo Finance supplies one-minute prices. Biquote provides five-minute bars and broker tick counts for gold and oil. Feeds can lag. Zones are estimates from price behavior. Select Intraday &amp; options on an NSE stock chart for option open interest.
        </p>
      </div>
    </details>
  )
}

function LastUpdate({ rows }: { rows: Rank[] }) {
  const latest = rows.reduce((a, b) => b.through > a.through ? b : a)
  const closed = rows.every(row => row.status === 'closed')
  const live = rows.every(row => row.status === 'active')
  const same = rows.every(row => row.through === latest.through && row.timeZone === latest.timeZone)
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className={cn('size-1.5 rounded-full bg-muted-foreground', live && 'bg-success', !closed && !live && 'bg-warning')} />
      {closed ? 'Market closed' : live ? 'Updates every minute' : 'Mixed or delayed quotes'}
      <span>· {same ? '' : 'Latest '}{clock(latest.through, latest.timeZone)}</span>
    </span>
  )
}

function Board({ symbols, initial }: { symbols: string[]; initial: string }) {
  const scan = useBoard(symbols)
  const [query, setQuery] = useState('')
  const [sector, setSector] = useState('')
  const [filter, setFilter] = useState('All')
  const [chosen, choose] = useState(initial)
  const term = query.trim().toUpperCase()
  function filterRows(rows: Rank[]) {
    const picks = leaders(rows)
    return rows.filter(row =>
      (!term || row.symbol.includes(term) || row.name.toUpperCase().includes(term))
      && (!sector || row.sector === sector)
      && (filter === 'All' || (filter === 'Shortlist' ? picks.has(row.symbol) : filter === 'Active blocks' ? !!row.block : !!row.sweep)))
  }
  const sort = (a: Rank, b: Rank) => b.strength - a.strength || a.symbol.localeCompare(b.symbol)
  const filtered = filterRows(scan.rows).sort(sort)
  const prior = filterRows(scan.prior).sort(sort)
  const bullish = filtered.filter(row => row.direction === 'bullish')
  const bearish = filtered.filter(row => row.direction === 'bearish')
  const choppy = filtered.filter(row => row.direction === 'choppy')
  const sequence = [...bullish, ...bearish, ...choppy]
  const dialogRows = sequence.some(item => item.symbol === chosen) ? sequence : [...scan.rows].sort(sort)
  const match = filtered.find(row => row.symbol === term || row.symbol === term + '.NS')
  const candidate = match?.symbol || filtered[0]?.symbol || (ticker.test(term) ? term : '')
  function close() {
    choose('')
    if (initial) window.history.replaceState(null, '', '/order-blocks')
  }
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {scan.rows.length > 0 && <LastUpdate rows={scan.rows} />}
          <span role="status">{scan.awaitingFirstBar ? 'Waiting for the first close at 09:16 IST' :
            scan.loading ? `Scanning ${scan.progress} / ${symbols.length}` : `${scan.rows.length} of ${symbols.length} ranked`}</span>
          {scan.loading && <progress className="h-1 w-20 accent-primary" value={scan.progress} max={symbols.length} aria-label="Scan progress" />}
        </div>
        <button disabled={scan.loading} onClick={scan.refresh} aria-label="Refresh board"
          className="inline-flex items-center gap-2 text-xs font-medium hover:text-primary"><RefreshCw size={14} className={cn(scan.loading && 'animate-spin')} />Refresh</button>
      </div>
      {scan.error && scan.rows.length > 0 &&
        <p className="text-sm text-warning" role="alert">{scan.error} {scan.hasScan ? 'Showing the previous scan.' : 'Results are incomplete.'}</p>}
      {scan.missing.length > 0 && <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">{scan.missing.length} symbols missing price or range data</summary>
        <p className="mt-2 break-words">{scan.missing.join(', ')}</p>
      </details>}
      {scan.rows.length === 0 ? (scan.error ? <DataError error={scan.error} retry={scan.refresh} /> :
        <div className="space-y-4"><Skeleton className="h-60 rounded-2xl" /><Skeleton className="h-80 rounded-2xl" /></div>) :
        <>
          <MarketMap rows={scan.rows} sector={sector} onSector={setSector} onSelect={choose} />
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="mr-auto text-lg font-semibold tracking-tight">Liquidity board</h2>
            {sector && <button onClick={() => setSector('')} className="flex items-center gap-1 rounded-lg bg-accent px-2.5 py-2 text-xs font-medium text-primary" aria-label="Clear sector">{sector} <X size={14} /></button>}
            <div role="group" aria-label="Filter setups" className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
              {['All', 'Shortlist', 'Active blocks', 'Sweeps'].map(label => (
                <button key={label} onClick={() => setFilter(label)} aria-pressed={filter === label}
                  className="rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary sm:px-3">{label}</button>
              ))}
            </div>
            <form className="flex h-9 items-center gap-2 rounded-lg border bg-card px-3 focus-within:border-primary max-sm:w-full"
              onSubmit={e => { e.preventDefault(); if (candidate) choose(candidate) }}>
              <Search size={15} className="text-muted-foreground" />
              <input aria-label="Search board" className="w-40 min-w-0 flex-1 bg-transparent text-[13px] outline-none" placeholder="Search symbol or name"
                value={query} onChange={e => setQuery(e.target.value)} maxLength={70} />
              {query && <button type="button" aria-label="Clear search" onClick={() => setQuery('')}><X size={15} /></button>}
            </form>
          </div>
          {filter === 'Shortlist' && <p className="text-xs text-muted-foreground">Top three per side, up to two per sector. Delayed prices and unusually wide opening gaps are excluded.</p>}
          {!filtered.length ? (
            <div className="panel space-y-2 px-4 py-8 text-center text-sm">
              <p>No matches in the current rankings.</p>
              {candidate && <button className="font-medium text-primary" onClick={() => choose(candidate)}>Open {candidate} chart</button>}
            </div>
          ) : (
            <div className="grid gap-4 min-[880px]:grid-cols-2">
              {bullish.length > 0 || !term ? <Rankings side="bullish" rows={bullish} previous={prior.filter(r => r.direction === 'bullish')} select={choose} /> : null}
              {bearish.length > 0 || !term ? <Rankings side="bearish" rows={bearish} previous={prior.filter(r => r.direction === 'bearish')} select={choose} /> : null}
              {choppy.length > 0 &&
                <div className="col-span-full min-w-0">
                  <Rankings key={String(!!term)} side="choppy" rows={choppy} previous={[]} expanded={!!term || !bullish.length && !bearish.length} select={choose} />
                </div>}
            </div>
          )}
          <p className="text-xs leading-5 text-muted-foreground">
            Strength measures the move from the open relative to a typical daily range. Day change uses the previous close.
            {' '}Yahoo Finance · Biquote · Quotes may be delayed.
          </p>
        </>}
      {chosen && <SetupDialog symbol={chosen} sequence={dialogRows} onChange={choose} onClose={close} />}
    </>
  )
}

function Terminal({ data }: { data: Universe }) {
  const { selectedStocks, isReady } = useWatchlist()
  const symbol = (useSearchParams().get('symbol') || '').toUpperCase()
  const initial = ticker.test(symbol) ? symbol : ''
  const [market, setMarket] = useState<Market>(data.macro.includes(initial) ? 'macro' : initial && !initial.endsWith('.NS') ? 'us' : 'nse')
  const symbols = market === 'watch' ? selectedStocks : market === 'nse' ?
    [...new Set([...liquid.filter(s => data.nse.includes(s)), ...data.nse])] : data[market]
  return (
    <>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted/80 p-1 min-[440px]:flex min-[440px]:w-fit" role="group" aria-label="Market">
        {(Object.keys(markets) as Market[]).map(key => (
          <button key={key} onClick={() => setMarket(key)} aria-pressed={market === key}
            className="h-9 grow rounded-lg px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary sm:px-4 sm:text-sm">
            {markets[key]}
          </button>
        ))}
      </div>
      {symbols.length ? <Board key={market + symbols.join(',')} symbols={symbols} initial={initial} /> :
        !isReady ? <Skeleton className="h-64" /> :
        <div className="panel space-y-4 p-8 text-center text-sm">
          <p>Add symbols to your watchlist to scan them here.</p><Link href="/search" className="primary-button">Open watchlist</Link>
        </div>}
      <Method date={data.asOf} />
    </>
  )
}

export default function OrderBlocksPage() {
  const { data, error, mutate } = useSWR<Universe>(endpoints.universe, swrFetcher, marketPolling)
  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[25px] font-semibold tracking-tight sm:text-[28px]">Order blocks</h1>
        <div className="flex flex-wrap gap-4">
          <Link href="/stock-selection" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary"><ChartNoAxesGantt size={16} />Stock selection</Link>
          <Link href="/journal" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary"><BookOpenText size={16} />Trading journal</Link>
        </div>
      </div>
      {data ? <Suspense fallback={<Skeleton className="h-64" />}><Terminal data={data} /></Suspense> :
        error ? <DataError error={error} retry={() => mutate()} /> : <Skeleton className="h-64" />}
    </div>
  )
}
