'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Bell, BellOff, Info, RefreshCw, Search, X } from 'lucide-react'
import { toast } from 'sonner'
import useSWR from 'swr'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { formatQuote } from '@/features/market/quotes'
import { SetupDialog } from '@/features/order-blocks/setup-dialog'
import { clock, shortSymbol } from '@/features/order-blocks/types'
import { useBoard } from '@/features/order-blocks/use-board'
import { FlowChart } from '@/features/selection/flow-chart'
import { RankedPanels } from '@/features/selection/ranked-panels'
import { pattern, sideRows, volumeCrossings, volumeRows, type Mode } from '@/features/selection/selection'
import { nseWindow, quoteState, sessionRows } from '@/features/selection/monitor'
import { QuoteStrip, useQuotes } from '@/features/selection/quote-strip'
import type { FlowRow, Interest } from '@/features/selection/types'
import styles from '@/features/selection/selection.module.css'
import { useWatchlist } from '@/hooks/use-watchlist'
import { marketPolling, swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'

const markets = { nse: 'NSE F&O', us: 'US stocks', macro: 'FX, gold & oil', watch: 'Watchlist' }
type Market = keyof typeof markets
type Universe = { asOf: string; nse: string[]; us: string[]; macro: string[] }
const modes: Mode[] = ['Leaders', '5m volume', 'Retested', 'OI build-up']
const reportDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
const nseTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata',
})
const priority = ['RELIANCE.NS', 'ICICIBANK.NS', 'SBIN.NS', 'FORTIS.NS', 'TATAELXSI.NS', 'CIPLA.NS',
  'HDFCBANK.NS', 'INFY.NS', 'LT.NS', 'TCS.NS', 'BHARTIARTL.NS', 'AXISBANK.NS']

function Context({ row, oi }: { row: FlowRow; oi?: Interest }) {
  const quote = (n: number | null) => formatQuote(row.symbol, n, row.currencySymbol)
  return (
    <div className="space-y-1.5 rounded-xl bg-muted/60 px-3 py-2.5 text-xs leading-5 text-muted-foreground">
      <div className="flex flex-wrap gap-x-4">
        <span>{clock(row.through, row.timeZone, false)} · <b className="font-medium text-foreground">{percent(row.fromOpenPct)}</b> from open</span>
        {row.move5mPct != null && <span>Last 5m <b className="font-medium text-foreground">{percent(row.move5mPct)}</b></span>}
        {row.volume5m != null && <span>{row.volume5m.toLocaleString('en-IN')} {row.volumeKind === 'ticks' ? 'ticks' : 'shares'} in 5m
          {row.volumeRatio5m != null && <b className="font-medium text-foreground"> · {row.volumeRatio5m.toFixed(2)}×</b>}</span>}
        <span>Peak {row.volumeKind === 'ticks' ? 'tick activity' : 'volume'} near <b className="font-medium text-foreground">{quote(row.poc)}</b></span>
        {row.vwap != null && <span>{percent(100 * (row.price / row.vwap - 1))} vs {row.volumeKind === 'ticks' ? 'tick-weighted price' : 'VWAP'}</span>}
      </div>
      {oi && <div>
        <b className="font-medium text-foreground">{pattern(oi) || 'Futures OI'}</b>
        {' · '}{oi.openInterest.toLocaleString('en-IN')} units ({percent(oi.changePct)}) · Futures price {percent(oi.priceChangePct)} · Expiry {oi.frontExpiry}
        <p>Matched expiries, {oi.previousDate} to {oi.asOf}. Price uses the nearest shared expiry. Position labels are estimates.</p>
      </div>}
    </div>
  )
}

function Guide() {
  return (
    <div className="panel grid gap-4 p-4 text-xs leading-5 text-muted-foreground md:grid-cols-3">
      <div><strong className="block text-foreground">1 · Compare movement</strong>
        Each line starts at the first available session price. The chart excludes delayed rows. Choose Top 20 to isolate the leaders on each side. Select a line or tile to open a chart. On NSE, change the tracked stocks using their dropdowns. Select a price for options.</div>
      <div><strong className="block text-foreground">2 · Narrow the top 20</strong>
        The Leaders view ranks one-sided moves against the usual range. The 5m volume view ranks the whole scan by activity in the latest five completed minutes vs the average of the four previous five-minute windows. It groups stocks by their five-minute return. Gold and oil use ticks. Dotted marks show the last close.</div>
      <div><strong className="block text-foreground">3 · Inspect three setups</strong>
        Focus shows up to three leaders per side with at most two per sector. Wide opening gaps are excluded. Retested requires an aligned zone and a later touch. OI build-up requires rising futures interest and a matching price direction on the same date. Neither price nor OI identifies institutional trades.</div>
      <div className="md:col-span-3">Public prices may lag. The NSE strip polls Yahoo every 20 seconds during weekday monitoring, or the configured broker every 10 seconds. Index broker times are snapshot times. A +volume count measures extra reported shares between successive updates over the indicated seconds. Rankings use completed public bars. Alerts require a new threshold crossing on consecutive, recent one-minute closes while this tab is visible.</div>
    </div>
  )
}

function Countdown({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const remaining = Math.max(0, Math.ceil((until - now) / 1000))
  return <span className="tabular-nums">Next scan {Math.floor(remaining / 60)}m {String(remaining % 60).padStart(2, '0')}s</span>
}

function Session({ symbols, nse }: { symbols: string[]; nse?: string[] }) {
  const scan = useBoard<FlowRow>(symbols, true)
  const { progress, hasScan, error, missing, refresh, loading, nextRefreshAt, lastSuccessAt } = scan
  const feed = useQuotes(nse ?? [], !!nse)
  const now = Math.max(feed.now, Math.floor(scan.checkedAt / 1000))
  const rows = useMemo(() => sessionRows(scan.rows, now), [scan.rows, now])
  const quotes = Object.fromEntries(Object.entries(feed.data?.quotes ?? {}).filter(([, q]) =>
    quoteState(q, now, !!feed.error) === 'recent'))
  const hasNse = symbols.some(symbol => symbol.endsWith('.NS'))
  const oi = useSWR<{ rows: Record<string, Interest> }>(hasNse ? endpoints.openInterest : null, swrFetcher, {
    ...marketPolling, refreshInterval: 900_000,
  })
  const interest = oi.data?.rows ?? {}
  const report = Object.values(interest)[0]
  const [selected, setSelected] = useState('')
  const [highlight, setHighlight] = useState('')
  const [mode, setMode] = useState<Mode>('Leaders')
  const [minimum, setMinimum] = useState(1.5)
  const [notify, setNotify] = useState(false)
  const [leadersOnly, setLeadersOnly] = useState(false)
  const volume = mode === '5m volume'
  const [query, setQuery] = useState('')
  const [guide, setGuide] = useState(false)
  const { bullish, bearish, sequence, eligible, paths } = useMemo(() => {
    const eligible = rows.filter(row => row.status !== 'stale')
    const bullish = volume ? volumeRows(eligible, 'bullish', minimum) : sideRows(eligible, 'bullish')
    const bearish = volume ? volumeRows(eligible, 'bearish', minimum) : sideRows(eligible, 'bearish')
    const included = new Set([...bullish, ...bearish])
    const sequence = [...bullish, ...bearish, ...rows.filter(row => !included.has(row))]
    const paths = leadersOnly ? [...bullish.slice(0, 20), ...bearish.slice(0, 20)] : eligible
    return { bullish, bearish, sequence, eligible, paths }
  }, [rows, minimum, volume, leadersOnly])
  const baseline = useRef(0)
  useEffect(() => {
    function reset() { baseline.current = 0 }
    document.addEventListener('visibilitychange', reset)
    return () => document.removeEventListener('visibilitychange', reset)
  }, [])
  useEffect(() => {
    baseline.current = 0
  }, [notify, volume, minimum])
  useEffect(() => {
    if (!notify || !volume || error || document.hidden || !lastSuccessAt) {
      baseline.current = 0
      return
    }
    if (baseline.current === lastSuccessAt) return
    const check = baseline.current
    baseline.current = lastSuccessAt
    if (!check || Date.now() - check > 120_000) return
    const checked = Math.floor(Date.now() / 1000)
    const crossed = volumeCrossings(scan.prior, scan.rows, checked, minimum)
      .filter(row => !row.symbol.endsWith('.NS') || nseWindow(checked))
    if (crossed.length) toast(crossed.length + ' crossed ' + minimum + '× volume', {
      description: crossed.slice(0, 4).map(r => shortSymbol(r.symbol) + ' ' + r.volumeRatio5m!.toFixed(2) + '× · ' + percent(r.move5mPct)).join(' / '),
      action: { label: 'View chart', onClick: () => setSelected(crossed[0].symbol) },
      duration: 10000,
    })
  }, [lastSuccessAt, error, notify, minimum, volume, scan.prior, scan.rows])
  const active = sequence.find(item => item.symbol === selected)
  const term = query.trim().toUpperCase()
  const matches = term ? sequence.filter(r => r.symbol.includes(term) || r.name.toUpperCase().includes(term)).sort((a,b) =>
    Number(shortSymbol(b.symbol) === term) - Number(shortSymbol(a.symbol) === term)).slice(0, 7) : []
  const latest = rows.length ? rows.reduce((a, b) => a.through > b.through ? a : b) : null
  const sameTime = rows.every(r => r.through === latest?.through)
  const closed = rows.length > 0 && rows.every(item => item.status === 'closed')
  const delayed = rows.filter(item => item.status === 'stale').length
  const alertReady = volume && !error && eligible.some(r => r.status === 'active' && r.interval === 1 &&
    r.volumeKind === 'exchange' && r.volumeRatio5m != null && (!r.symbol.endsWith('.NS') || nseWindow(now)))
  function select(symbol: string) {
    setSelected(symbol)
    setHighlight('')
    setQuery('')
  }
  const events = { highlight, onSelect: select, onHighlight: setHighlight }
  return (
    <>
      {nse && <QuoteStrip feed={feed} />}
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Focus filter" className="flex items-center gap-0.5 rounded-lg bg-muted p-1">
          {modes.filter(label => hasNse || label !== 'OI build-up').map(label => (
            <button key={label} aria-pressed={label === mode} onClick={() => setMode(label)}
              className="rounded-md px-1.5 py-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary sm:px-3 sm:text-xs">{label}</button>
          ))}
        </div>
        <button aria-label="How stock selection works" aria-expanded={guide} onClick={() => setGuide(!guide)} className="icon-button size-8"><Info size={16} /></button>
        <div className="ml-auto flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground max-sm:order-last max-sm:ml-0 max-sm:w-full sm:flex-1 sm:justify-end">
          {latest && <span className="inline-flex items-center gap-1.5"><span className={cn('size-1.5 rounded-full bg-muted-foreground', !closed && !delayed && 'bg-success', delayed && 'bg-warning')} />
            {delayed ? `${delayed} delayed` : closed ? 'Close' : 'Bar close'} · {!sameTime && 'Latest '}
            {nse ? nseTime.format(latest.through * 1000) + ' IST' : clock(latest.through, latest.timeZone)}</span>}
          {hasNse && <span title={report && 'Futures open interest at close on ' + report.asOf}>
            {report ? 'Futures OI · EOD ' + reportDay.format(Date.parse(report.asOf)) : oi.isLoading ? 'Loading futures OI…' : 'Futures OI unavailable'}
          </span>}
          <span role="status">{scan.awaitingFirstBar ? 'First bar at 09:16 IST' :
            loading ? `Scanning ${progress}/${symbols.length}` : `${rows.length}/${symbols.length} scanned`}</span>
          <span className="inline-flex items-center gap-1 max-sm:ml-auto">
            {!!nextRefreshAt && <Countdown key={nextRefreshAt} until={nextRefreshAt} />}
            <button aria-label="Refresh stock selection" disabled={loading} onClick={() => { refresh(); if (hasNse) void oi.mutate() }} className="icon-button size-7">
              <RefreshCw size={14} className={cn(loading && 'animate-spin')} />
            </button>
          </span>
        </div>
        <form className="relative flex h-9 min-w-0 items-center gap-2 rounded-lg border bg-card px-3 focus-within:border-primary max-sm:w-full sm:w-44"
          onSubmit={e => { e.preventDefault(); if (matches.length) select(matches[0].symbol) }}
          onKeyDown={e => { if (e.key === 'Escape') setQuery('') }}>
          <Search size={15} className="text-muted-foreground" />
          <input className="w-36 min-w-0 flex-1 bg-transparent text-xs outline-none" aria-label="Search selection" placeholder={`Search ${symbols.length} symbols`}
            value={query} onChange={e => setQuery(e.target.value)} maxLength={60} />
          {query && <button type="button" onClick={() => setQuery('')} aria-label="Clear search"><X size={14} /></button>}
          {term && <div className="absolute top-10 right-0 z-20 w-72 max-w-[88vw] rounded-xl border bg-popover p-1.5 shadow-xl">
            {matches.map(row => <button type="button" key={row.symbol} className="flex w-full items-center gap-2 rounded-lg p-2 text-left text-xs hover:bg-accent"
              onClick={() => select(row.symbol)} onMouseEnter={() => setHighlight(row.symbol)} onMouseLeave={() => setHighlight('')}>
              <strong>{shortSymbol(row.symbol)}</strong><span className="truncate text-muted-foreground">{row.name}</span>
              <span className="ml-auto">{percent(row.fromOpenPct)}</span>
            </button>)}
            {!matches.length && <p className="p-3 text-xs text-muted-foreground">{loading ? 'Scan still in progress…' : 'No matching symbols in this scan.'}</p>}
          </div>}
        </form>
      </div>
      {guide && <Guide />}
      {volume && <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-card px-3 py-2 text-xs">
        <label className="inline-flex items-center gap-2 font-medium">5m activity
          <select value={minimum} onChange={event => setMinimum(Number(event.target.value))}
            className="rounded-md border bg-muted px-2 py-1" aria-label="Minimum five-minute activity">
            {[1, 1.5, 2, 3, 5].map(n => <option key={n} value={n}>≥ {n}×</option>)}
          </select>
        </label>
        <span className="text-muted-foreground">vs prior 20m average · {eligible.filter(r => r.volumeRatio5m != null).length} comparable · {bullish.length + bearish.length} moving</span>
        <button aria-pressed={notify} onClick={() => setNotify(!notify)} className="ml-auto inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 aria-pressed:bg-accent aria-pressed:text-primary">
          {notify ? <Bell size={13} /> : <BellOff size={13} />}
          Volume alerts {notify ? alertReady ? 'on' : 'paused' : 'off'}
        </button>
      </div>}
      {error && rows.length > 0 && <div className="text-xs text-warning" role="alert">{error} {hasScan ? 'Showing the last scan.' : 'Results are incomplete.'}</div>}
      {missing.length > 0 && <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Missing data for {missing.length} symbols</summary>{missing.join(', ')}</details>}
      {mode === 'OI build-up' && <p className="text-xs text-muted-foreground">Only matching session dates qualify. NSE publishes futures interest after market close.</p>}
      {rows.length === 0 ? error ? <DataError error={error} retry={refresh} /> : <Skeleton className="h-[65vh] w-full rounded-xl" /> : (
        <div className={styles.shell} data-monitor={!!nse}>
          <div className={styles.desk}>
            <section aria-label="Market paths" className={cn(styles.chart, 'panel grid grid-rows-[40px_minmax(0,1fr)] rounded-xl')}>
              <div className="flex items-center justify-between gap-1 border-b px-3 text-xs">
                <div className="flex items-center gap-2">
                  <h2 className="font-semibold">From open</h2>
                  <button aria-pressed={leadersOnly} onClick={() => setLeadersOnly(!leadersOnly)} title="Only the top 20 on each side"
                    className="rounded border px-1.5 py-1 text-[10px] font-medium text-muted-foreground aria-pressed:bg-accent aria-pressed:text-primary">Top 20</button>
                </div>
                <div className="flex items-center gap-2 text-[11px] font-medium">
                  <span className="text-success">{paths.filter(r => r.fromOpenPct > 0).length} up</span>
                  <span className="text-destructive">{paths.filter(r => r.fromOpenPct < 0).length} down</span>
                  {paths.some(r => !r.fromOpenPct) && <span>{paths.filter(r => !r.fromOpenPct).length} flat</span>}
                </div>
              </div>
              <FlowChart rows={paths} bullish={bullish} bearish={bearish} {...events} />
            </section>
            <RankedPanels {...events} side="bullish" rows={bullish} interest={interest} mode={mode} quotes={quotes} />
            <RankedPanels {...events} side="bearish" rows={bearish} interest={interest} mode={mode} quotes={quotes} />
          </div>
        </div>
      )}
      <div className="flex flex-wrap justify-between gap-2 text-[11px] leading-5 text-muted-foreground">
        <span>{volume ? 'Tiles show relative activity. Cards show the five-minute move. Alerts watch for new crossings while this view is open.' :
          'Tiles show change from open. Focus cards show change from the prior close. R assumes a zone retest and 10 bps per fill.'} Rankings use completed bars.</span>
        {report && <a href="https://www.nseindia.com/all-reports-derivatives" className="inline-flex items-center gap-1 hover:text-primary" target="_blank" rel="noreferrer">NSE · End-of-day futures reports <ArrowUpRight size={12} /></a>}
      </div>
      {selected && <SetupDialog symbol={selected} sequence={sequence} onChange={select} onClose={() => setSelected('')}
        context={active && <Context row={active} oi={interest[selected]} />} />}
    </>
  )
}

export default function SelectionPage() {
  const { selectedStocks, isReady } = useWatchlist()
  const [market, setMarket] = useState<Market>('nse')
  const { data, error, mutate } = useSWR<Universe>(endpoints.universe, swrFetcher, marketPolling)
  const symbols = !data ? [] : market === 'watch' ? selectedStocks : market === 'nse' ?
    [...new Set([...priority.filter(s => data.nse.includes(s)), ...data.nse])] : data[market]
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-[24px] font-semibold tracking-tight">Stock selection</h1>
        <select aria-label="Market" className="h-8 rounded-lg border bg-card px-2 text-xs font-medium" value={market} onChange={e => setMarket(e.target.value as Market)}>
          {(Object.keys(markets) as Market[]).map(m => <option key={m} value={m}>{markets[m]}</option>)}
        </select>
        <div className="ml-auto flex items-center gap-4 text-xs font-medium text-primary">
          <Link href="/intraday" className="flex items-center gap-1">Intraday &amp; options <ArrowUpRight size={14} /></Link>
          <Link href="/order-blocks" className="flex items-center gap-1">Order blocks <ArrowUpRight size={14} /></Link>
        </div>
      </div>
      {error && !data ? <DataError error={error} retry={() => mutate()} /> :
        !data || (market === 'watch' && !isReady) ? <Skeleton className="h-[65vh]" /> :
        !symbols.length ? <div className="panel p-8 text-center text-sm">Add symbols to your <Link href="/search" className="text-primary">watchlist</Link> to scan them here.</div> :
        <Session key={market + symbols.join(',')} symbols={symbols} nse={market === 'nse' ? data.nse : undefined} />}
    </div>
  )
}
