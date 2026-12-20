'use client'

import { useEffect, useRef, useState } from 'react'
import { Bell, BellOff, RefreshCw, X } from 'lucide-react'
import { toast } from 'sonner'
import useSWR from 'swr'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { BlockChart } from '@/features/order-blocks/block-chart'
import { shortSymbol } from '@/features/order-blocks/types'
import { marketPolling, swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'
import { minuteChart, newEvents, priceCrossing, recent, type Observation, type Session } from './observations'

const money = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })
const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })
const time = (timestamp: number) => clock.format(timestamp * 1000)
const price = (value?: number | null) => value == null ? '—' : money.format(value)

function eventDescription(event: Observation) {
  const up = event.side === 'bullish'
  const zone = up ? 'Demand' : 'Supply'
  switch (event.kind) {
    case 'volume': return 'Volume reached ' + event.value.toFixed(2) + '× its 20-bar average'
    case 'break': return (up ? 'Closed above opening high ' : 'Closed below opening low ') + price(event.value)
    case 'block': return zone + ' zone confirmed at ' + price(event.value)
    case 'retest': return zone + ' zone first retest · ' + price(event.value)
    case 'invalidated': return zone + ' zone invalidated at ' + price(event.value)
  }
}

function EventFeed({ data, active }: { data: Session; active: boolean }) {
  const [enabled, setEnabled] = useState(true)
  const [level, setLevel] = useState<number | null>(null)
  const [value, setValue] = useState('')
  const previous = useRef<Session | null>(null)
  const [expanded, setExpanded] = useState(false)
  const symbol = shortSymbol(data.symbol)
  useEffect(() => {
    function reset() { previous.current = null }
    document.addEventListener('visibilitychange', reset)
    return () => document.removeEventListener('visibilitychange', reset)
  }, [])
  useEffect(() => {
    if (!enabled || !active || document.hidden) {
      previous.current = null
      return
    }
    const last = previous.current
    previous.current = data
    const now = Math.floor(Date.now() / 1000)
    const events = newEvents(last, data, now)
    const crossing = level && priceCrossing(last, data, level, now)
    const title = symbol + ' · ' + time(data.through) + ' IST'
    if (events.length) toast(title, { description: events.map(eventDescription).join(' · '), duration: 12000 })
    if (crossing) {
      toast(title, { description: '1m close crossed ' + (crossing === 'up' ? 'above ' : 'below ') + price(level), duration: 12000 })
      setLevel(null)
      setValue('')
    }
  }, [active, data, enabled, level, symbol])
  return (
    <section className="panel p-3.5 text-xs sm:p-4" aria-label="Intraday alerts">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Session events <span className="ml-1 text-xs font-normal text-muted-foreground">5m closes · IST</span></h2>
        <button aria-pressed={enabled} onClick={() => setEnabled(!enabled)} aria-label="In-app alerts"
          className="flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-muted-foreground aria-pressed:border-primary/25 aria-pressed:bg-accent aria-pressed:text-primary">
          {enabled ? <Bell size={14} /> : <BellOff size={14} />} Alerts {enabled ? active ? 'on' : 'paused' : 'off'}
        </button>
      </div>
      <div className="mt-2 divide-y">
        {data.events.slice(0, expanded ? undefined : 3).map((event, i) => (
          <div key={event.time + '-' + i} className="flex items-center gap-2.5 py-2">
            <time className="font-mono text-[11px] text-muted-foreground">{time(event.time)}</time>
            <span className={cn('size-1.5 shrink-0 rounded-full', event.side === 'neutral' || event.kind === 'invalidated' ? 'bg-warning' : event.side === 'bullish' ? 'bg-success' : 'bg-destructive')} />
            {eventDescription(event)}
          </div>
        ))}
        {!data.events.length && <p className="py-2 text-muted-foreground">No range breaks, zone changes or volume surges in the available five-minute bars.</p>}
      </div>
      {data.events.length > 3 && <button className="py-1 font-medium text-primary" onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Show less' : 'Show all ' + data.events.length + ' events'}</button>}
      {enabled && <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3">
        <div className="min-w-[190px] flex-1 text-[11px] leading-4 text-muted-foreground">
          {active ? 'New events appear here and as alerts in this tab.' : 'Alerts pause outside the session and on delayed data.'}
          {' '}Optional price alerts fire once on a 1m close crossing the level. Keep this symbol open.
        </div>
        {level != null ?
          <button onClick={() => { setLevel(null); setValue('') }} className="inline-flex items-center gap-2 rounded-lg bg-muted px-3 py-2">
            {symbol} · {price(level)} <X size={14} aria-label="Remove level" />
          </button> :
          <form className="flex gap-1.5" onSubmit={event => {
            event.preventDefault()
            const n = Number(value)
            if (n > 0 && Number.isFinite(n)) setLevel(n)
          }}>
            <input aria-label="Underlying price alert" required type="number" min="0.01" max="99999999" step="0.01" placeholder="Price level"
              className="h-8 w-28 rounded-md border bg-background px-2" value={value} onChange={event => setValue(event.target.value)} />
            <button className="rounded-md bg-muted px-2.5 font-medium hover:text-primary">Set alert</button>
          </form>}
      </div>}
    </section>
  )
}

function PricePanel({ data, active, retry, busy, failed, now }: {
  data: Session; active: boolean; retry: () => void; busy: boolean; failed: boolean; now: number
}) {
  const [period, setPeriod] = useState(5)
  const minute = period === 1 || !data.chart
  const chart = minute ? minuteChart(data) : data.chart!
  const setup = data.chartCurrent ? data.chart : null
  const opening = data.opening
  const age = Math.max(0, now - data.through)
  const review = data.status === 'review'
  const change = data.open ? 100 * (data.price / data.open - 1) : null
  const volume = setup?.relativeVolume
  const index = !data.symbol.endsWith('.NS')
  const block = setup?.block
  const breakout = !opening || !setup ? null : setup.price > opening.high ? 'Above range' : setup.price < opening.low ? 'Below range' : 'Inside range'
  const pending = !data.chart && data.minutes.length < 5
  const freshness = failed ? 'Refresh failed' : review ? 'Session review' : !active ? 'Delayed' : 'Recent close'
  const levels = [
    ['Open', price(data.open)], ['High', price(data.high)], ['Low', price(data.low)],
    ...(index ? [['5m support', price(setup?.support)], ['5m resistance', price(setup?.resistance)]]
      : [['5m VWAP', price(setup?.vwap)], ['5m volume', volume == null ? '—' : volume.toFixed(2) + '×']]),
  ]
  return (
    <section className="panel space-y-3 p-3.5 sm:p-4" aria-label="Underlying price">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div>
          <h2 className="flex items-center gap-2 text-[13px] font-semibold">
            {shortSymbol(data.symbol)} <span className="text-xs font-normal text-muted-foreground">{index ? 'Index' : 'NSE stock'} · 1m close</span>
          </h2>
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
            <strong className="text-[26px] leading-8 font-semibold tracking-tight">{index ? '' : '₹'}{price(data.price)}</strong>
            {change != null && <span className={cn('text-xs font-medium', change > 0 ? 'text-success' : change < 0 && 'text-destructive')}>{percent(change)} from open</span>}
          </div>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <div className="space-y-1 sm:text-right">
            <p className={cn('font-medium', failed || (!active && !review) ? 'text-warning' : active && 'text-success')}>
              {freshness}{!review && ' · ' + (age < 120 ? age + 's' : Math.floor(age / 60) + 'm') + ' ago'}
            </p>
            <p>{date.format(data.through * 1000)} · {time(data.through)} IST</p>
          </div>
          <button className="icon-button size-8 border" disabled={busy} onClick={retry} aria-label="Refresh underlying">
            <RefreshCw size={14} className={cn(busy && 'animate-spin')} />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-x-2 gap-y-2 rounded-xl bg-muted/60 px-3 py-2.5 sm:grid-cols-5">
        {levels.map(([label, value]) => <div key={label} className="space-y-0.5 text-[11px] text-muted-foreground">{label}
          <div className="text-[13px] font-medium text-foreground">{value}</div></div>)}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-muted-foreground">
        <div className="inline-flex items-center gap-1 rounded-lg bg-muted p-0.5" role="group" aria-label="Underlying candle interval">
          {[1, 5].map(n => <button key={n} disabled={n === 5 && !data.chart} onClick={() => setPeriod(n)} aria-pressed={n === (minute ? 1 : 5)}
            className="rounded-md px-3 py-1.5 text-xs font-semibold hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary disabled:opacity-40">{n}m</button>)}
        </div>
        <p>{data.source === 'yahoo' ? 'Yahoo Finance · May be delayed' : 'Upstox · Completed bars'}{data.poll && ' · 20s refresh'}</p>
      </div>
      {data.notice && <p className="text-xs text-warning">{data.notice}</p>}
      {failed && <p role="alert" className="text-xs text-warning">Showing the last available data. Alerts paused until a fresh close arrives.</p>}
      {(!data.complete || !data.chartCurrent) && <p className="text-xs text-warning">
        {pending ? 'Waiting for the first complete five-minute candle.' : 'Missing minutes. Levels may be incomplete and older blocks are excluded from alerts.'}</p>}
      <BlockChart key={minute ? '1m' : '5m'} setup={chart} opening={opening} />
      <div className="grid gap-3 border-t pt-3 text-xs sm:grid-cols-2">
        <div className="space-y-1">
          <h3 className="font-medium">Opening range <span className="text-muted-foreground">· 09:15–09:30 IST</span></h3>
          <p className="text-muted-foreground">
            {opening ? price(opening.low) + ' – ' + price(opening.high) : 'Requires all 15 opening minutes.'}
            {breakout && <span className={cn('ml-2', breakout === 'Above range' ? 'text-success' : breakout === 'Below range' && 'text-destructive')}>{breakout} · 5m</span>}
          </p>
        </div>
        <div className="space-y-1">
          <h3 className="font-medium">Active zone <span className="text-muted-foreground">· 5m</span></h3>
          {block ? <p className="text-muted-foreground">
            <span className={block.direction === 'bullish' ? 'text-success' : 'text-destructive'}>{block.direction === 'bullish' ? 'Demand' : 'Supply'}</span>
            {' '}{price(block.low)} – {price(block.high)} · {block.retestedAt ? 'Retest ' + time(block.retestedAt + 300) : 'Untested'}
          </p> : <p className="text-muted-foreground">No current confirmed zone.</p>}
        </div>
      </div>
    </section>
  )
}

export function SessionPanel({ symbol }: { symbol: string }) {
  const { data, isValidating, error, mutate } = useSWR<Session>(endpoints.intraday(symbol), swrFetcher, {
    ...marketPolling, dedupingInterval: 5000,
    refreshInterval: view => view?.poll ? 20_000 : 60_000,
  })
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 5000)
    return () => clearInterval(timer)
  }, [])
  if (!data) return error ? <div className="panel"><DataError error={error} retry={mutate} /></div> :
    <Skeleton className="h-[550px] rounded-2xl" aria-label="Loading underlying prices" />
  const checked = Math.max(now, data.checkedAt)
  const active = !error && recent(data, checked)
  return (
    <div className="min-w-0 space-y-3">
      <PricePanel data={data} active={active} retry={mutate} busy={isValidating} failed={!!error} now={checked} />
      <EventFeed data={data} active={active} />
    </div>
  )
}
