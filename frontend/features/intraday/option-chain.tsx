'use client'

import { useState } from 'react'
import { ArrowUpRight, ChevronDown, ChevronUp, Crosshair, RefreshCw } from 'lucide-react'
import useSWR from 'swr'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { marketPolling, swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { cn } from '@/lib/utils'
import { chainInterval, longPremium, nearestStrike } from './option-math'

type Side = 'ce' | 'pe'
type Leg = {
  price: number | null
  oi: number | null
  changeOi: number | null
  volume: number | null
  lotSize: number | null
  bid?: number | null
  ask?: number | null
  iv?: number | null
  delta?: number | null
}
type Row = { strike: number; ce: Leg | null; pe: Leg | null }
type Chain = {
  source: 'nse' | 'upstox'
  asOf: string
  fetchedAt?: number
  spot: number | null
  expiry: string
  expiries: string[]
  rows: Row[]
  notice?: string
  volumeUnit?: string
}

const money = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const short = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 })
const date = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', timeStyle: 'medium' })
const price = (n?: number | null) => n == null || !Number.isFinite(n) ? '—' : money.format(n)
const rupees = (n?: number | null) => n == null || !Number.isFinite(n) ? '—' : '₹' + price(n)
const units = (n: number | null) => n == null ? '—' : n.toLocaleString('en-IN')
const change = (n: number | null) => n != null && n > 0 ? '+' : ''
const field = 'h-8 rounded-md border bg-background px-2 text-xs text-foreground'

function Planner({ leg, broker }: { leg?: Leg | null; broker: boolean }) {
  const ask = broker && leg?.ask != null && leg.ask > 0 && (!leg.bid || leg.ask >= leg.bid) ? leg.ask : null
  // Freeze an editable example for this contract so a refresh cannot move a user's entry.
  const [entry, setEntry] = useState(() => String(ask ?? (leg?.price || '')))
  const [exit, setExit] = useState('')
  const [lots, setLots] = useState('1')
  const [fees, setFees] = useState('0')
  const [size, setSize] = useState(leg?.lotSize)
  if (!leg) return null
  if (!leg.lotSize) return <p className="text-muted-foreground">Lot size unavailable. Premium planning is disabled.</p>
  if (size !== leg.lotSize) return (
    <p role="alert" className="text-warning">Lot size changed. Estimates paused.{' '}
      <button className="font-medium underline" onClick={() => setSize(leg.lotSize)}>Use {units(leg.lotSize)} units per lot</button>
    </p>
  )
  const scenario = longPremium(leg.lotSize, Number(lots), Number(entry), exit === '' ? null : Number(exit), fees === '' ? NaN : Number(fees))
  return (
    <div className="space-y-2 border-t pt-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="font-semibold">Long option · intraday estimate</h3>
        {(ask || leg.price) ? <button className="text-[11px] font-medium text-primary hover:underline"
          onClick={() => setEntry(String(ask ?? leg.price))}>Use {ask ? 'ask' : broker ? 'LTP' : 'EOD close'} {rupees(ask ?? leg.price)}</button> : null}
      </div>
      <div className="grid grid-cols-2 gap-2 @[360px]:grid-cols-[0.72fr_1fr_1fr_1fr]">
        {[
          { label: 'Lots', value: lots, set: setLots, min: 1 },
          { label: 'Entry ₹', value: entry, set: setEntry, min: 0.01 },
          { label: 'Exit ₹', value: exit, set: setExit, min: 0 },
          { label: 'Total fees ₹', value: fees, set: setFees, min: 0 },
        ].map(({ label, value, set, min }) => (
          <label key={label} className="grid min-w-0 gap-1 text-[11px] text-muted-foreground">{label}
            <input type="number" min={min} step={min === 1 ? 1 : 0.01} inputMode={min === 1 ? 'numeric' : 'decimal'}
              value={value} placeholder="—" onChange={e => set(e.target.value)}
              className={cn(field, 'w-full min-w-0 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none')} />
          </label>
        ))}
      </div>
      {scenario ? (
        <div className="grid grid-cols-3 gap-2 text-[11px] text-muted-foreground" aria-live="polite">
          <div>Premium<b className="block break-words text-xs font-semibold text-foreground">{rupees(scenario.premium)}</b></div>
          <div>Break-even exit<b className="block break-words text-xs font-semibold text-foreground">{rupees(scenario.breakEven)}</b></div>
          <div>Net P&amp;L<b className={cn('block break-words text-xs font-semibold text-foreground',
            scenario.net && scenario.net > 0 ? 'text-success' : scenario.net && scenario.net < 0 ? 'text-destructive' : '')}>{rupees(scenario.net)}</b></div>
        </div>
      ) : <p role="alert" className="text-warning">Enter whole lots, a positive entry and nonnegative fees. Use up to two decimals for prices.</p>}
      <p className="text-[11px] leading-4 text-muted-foreground">Enter an exit premium for net P&amp;L. Use fees for both fills combined. Entry stays fixed during refreshes. Actual fills and tick sizes can differ.</p>
    </div>
  )
}

function Quote({ side, row, selected, peak, onChoose }: {
  side: Side; row: Row; selected: boolean; peak: number; onChoose: () => void
}) {
  const leg = row[side]
  const call = side === 'ce'
  return (
    <button disabled={!leg} aria-pressed={selected} aria-label={`${row.strike} ${call ? 'CE' : 'PE'} · ${price(leg?.price)} · OI ${leg ? units(leg.oi) : '—'}`}
      onClick={onChoose} className={cn('relative flex min-w-0 items-center justify-around gap-0.5 rounded-md text-[10px] hover:bg-muted disabled:opacity-50 focus-visible:-outline-offset-2 @[330px]:text-[11px] @[480px]:text-xs',
        !call && 'flex-row-reverse', selected && 'bg-accent ring-1 ring-inset ring-primary')}>
      {leg ? (
        <>
          <span className={cn('pointer-events-none absolute inset-y-1 rounded-sm', call ? 'right-0 bg-success/10' : 'left-0 bg-destructive/10')}
            style={{ width: 100 * (leg.oi ?? 0) / peak + '%' }} />
          <span className="relative flex-1">{leg.oi == null ? '—' : short.format(leg.oi)}</span>
          <span className="relative hidden flex-1 text-muted-foreground @[460px]:inline">
            {leg.changeOi == null ? '—' : change(leg.changeOi) + short.format(leg.changeOi)}
          </span>
          <strong className="relative flex-[1.25] font-medium">{price(leg.price)}</strong>
        </>
      ) : '—'}
    </button>
  )
}

function Book({ chain }: { chain: Chain }) {
  const { rows, spot, source } = chain
  const broker = source === 'upstox'
  const atm = nearestStrike(rows, spot)
  const first = rows[atm >= 0 ? atm : Math.floor(rows.length / 2)]
  const [strike, setStrike] = useState(first.strike)
  const [center, setCenter] = useState(first.strike)
  const [side, setSide] = useState<Side>(first.ce ? 'ce' : 'pe')
  const index = rows.findIndex(r => r.strike === strike)
  const selected = rows[index]?.[side]
  const centerIndex = rows.findIndex(row => row.strike === center)
  const start = Math.max(0, Math.min((centerIndex < 0 ? index : centerIndex) - 3, rows.length - 7))
  const visible = rows.slice(start, start + 7)
  const peak = Math.max(1, ...visible.map(row => Math.max(row.ce?.oi ?? 0, row.pe?.oi ?? 0)))
  function choose(row: Row, type?: Side) {
    // Tapping a quoted premium should not move the adjacent cells under the pointer.
    if (!type) setCenter(row.strike)
    const preferred = type ?? side
    setStrike(row.strike)
    setSide(row[preferred] ? preferred : preferred === 'ce' ? 'pe' : 'ce')
  }
  const columns = 'grid grid-cols-[1fr_64px_1fr] gap-0.5 text-center @[460px]:grid-cols-[1fr_80px_1fr]'
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-y bg-muted/35 px-3 py-2">
        <div className="text-[11px] text-muted-foreground">{broker ? 'ATM from broker spot' : 'ATM from report spot'} <b className="ml-1 text-xs font-semibold text-foreground">{rupees(spot)}</b></div>
        <div className="flex items-center gap-1">
          <button className="icon-button size-7 disabled:opacity-30" aria-label="Lower strike" disabled={index < 1} onClick={() => choose(rows[index - 1])}><ChevronUp size={15} /></button>
          <select aria-label="Strike price" className={cn(field, 'h-7')} value={index < 0 ? '' : strike} onChange={e => choose(rows.find(r => r.strike === Number(e.target.value))!)}>
            {index < 0 && <option value="" disabled>Strike</option>}
            {rows.map(r => <option key={r.strike} value={r.strike}>{units(r.strike)}</option>)}
          </select>
          <button className="icon-button size-7 disabled:opacity-30" aria-label="Higher strike" disabled={index < 0 || index + 1 >= rows.length} onClick={() => choose(rows[index + 1])}><ChevronDown size={15} /></button>
          <button disabled={atm < 0} onClick={() => choose(rows[atm])} aria-label="Jump to at-the-money strike" className="flex h-7 items-center gap-1 rounded-md px-2 font-medium text-primary hover:bg-accent disabled:opacity-40">
            <Crosshair size={13} />ATM
          </button>
        </div>
      </div>
      <div className="px-1.5 py-2">
        <div className={cn(columns, 'pb-1 text-[11px] font-semibold')}>
          <span className="text-success">Calls · CE</span><span /><span className="text-destructive">Puts · PE</span>
        </div>
        <div className={cn(columns, 'pb-1.5 text-[10px] font-medium text-muted-foreground')}>
          <div className="flex"><span className="flex-1">OI</span><span className="hidden flex-1 @[460px]:inline">Δ OI</span><span className="flex-[1.25]">{broker ? 'LTP' : 'Close'}</span></div>
          <span>Strike</span>
          <div className="flex"><span className="flex-[1.25]">{broker ? 'LTP' : 'Close'}</span><span className="hidden flex-1 @[460px]:inline">Δ OI</span><span className="flex-1">OI</span></div>
        </div>
        {visible.map(row => (
          <div key={row.strike} className={cn(columns, 'h-9 border-t border-border/60 py-0.5')}>
            <Quote row={row} peak={peak} selected={row.strike === strike && side === 'ce'} side="ce" onChoose={() => choose(row, 'ce')} />
            <div className={cn('grid place-content-center rounded font-semibold', row === rows[atm] ? 'bg-accent text-primary' : 'bg-muted/50')}>
              {units(row.strike)}
              {row === rows[atm] && <span className="text-[9px] leading-3">ATM</span>}
            </div>
            <Quote row={row} peak={peak} selected={row.strike === strike && side === 'pe'} side="pe" onChoose={() => choose(row, 'pe')} />
          </div>
        ))}
      </div>
      <div className="space-y-2 border-t px-3 py-3">
        {selected ? <>
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 font-semibold">
            <span>{units(strike)} {side.toUpperCase()} · {rupees(selected.price)}</span>
            <span className="font-medium text-muted-foreground">Lot size {units(selected.lotSize)}</span>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <span>OI <b className="font-medium text-foreground">{units(selected.oi)}</b> {broker ? 'provider units' : 'units'}</span>
            <span>Δ OI <b className="font-medium text-foreground">{change(selected.changeOi)}{units(selected.changeOi)}</b></span>
            <span>Vol <b className="font-medium text-foreground">{units(selected.volume)}</b> {chain.volumeUnit ?? 'contracts'}</span>
          </div>
          {broker && <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <span>Bid {rupees(selected.bid)} · Ask {rupees(selected.ask)}</span>
            <span>Spread {selected.bid && selected.bid > 0 && selected.ask && selected.ask >= selected.bid ? rupees(selected.ask - selected.bid) : '—'}</span>
            <span>IV {selected.iv != null ? price(selected.iv) + '%' : '—'} · Delta {price(selected.delta)}</span>
          </div>}
          {!selected.price && <p className="text-warning">No traded premium available. Enter your own estimate below.</p>}
        </> : <p className="text-muted-foreground">{units(strike)} {side.toUpperCase()} is unavailable. Select another strike or wait for a refresh.</p>}
        <Planner key={strike + side} leg={selected} broker={broker} />
      </div>
    </>
  )
}

export function OptionChain({ symbol }: { symbol: string }) {
  const [expiry, setExpiry] = useState<string>()
  const { data, error, mutate, isValidating } = useSWR<Chain>(endpoints.optionChain(symbol, expiry), swrFetcher, {
    ...marketPolling,
    refreshInterval: last => chainInterval(last?.source, Date.now(), !!last?.notice),
  })
  return (
    <section className="panel @container self-start overflow-hidden text-xs" aria-label="Option chain">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
        <h2 className="text-sm font-semibold">Option chain</h2>
        <div className="flex items-center gap-1">
          {data && <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">Expiry
            <select aria-label="Option expiry" className={field} value={data.expiry} onChange={e => setExpiry(e.target.value)}>
              {data.expiries.map(value => <option key={value} value={value}>{date.format(Date.parse(value))}</option>)}
            </select>
          </label>}
          <button className="icon-button size-8 disabled:opacity-50" aria-label="Refresh option chain" disabled={isValidating} onClick={() => void mutate()}>
            <RefreshCw size={14} className={cn(isValidating && 'animate-spin')} />
          </button>
        </div>
      </div>
      {error && (data ? <p role="alert" className="px-3 pb-2 text-warning">Refresh failed. The last snapshot may be stale.</p>
        : <DataError error={error} retry={() => mutate()} />)}
      {error && expiry && <button className="mx-3 mb-3 font-medium text-primary" onClick={() => setExpiry(undefined)}>Reset expiry</button>}
      {!data && !error && <Skeleton role="status" aria-label="Loading contracts" className="mx-3 mb-3 h-96" />}
      {data && <>
        <div className="space-y-1 px-3 pb-2.5 text-[11px] leading-4 text-muted-foreground">
          {data.source === 'nse' ? (
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 font-medium">
              <p className="text-warning">NSE · End of day {date.format(Date.parse(data.asOf))} · No live premiums</p>
              <a href="https://www.nseindia.com/option-chain" target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-0.5 text-primary hover:underline">Check NSE chain <ArrowUpRight size={12} /></a>
            </div>
          ) : (
            <p>Upstox · Fetched {date.format(Date.parse(data.asOf))}{data.fetchedAt && ' · ' + time.format(data.fetchedAt * 1000) + ' IST'} · Trade times unavailable</p>
          )}
          {data.notice && <p>{data.notice}</p>}
        </div>
        {data.rows.length ? <Book key={symbol + data.expiry} chain={data} />
          : <p className="p-3 text-muted-foreground">No contracts for this expiry.</p>}
      </>}
    </section>
  )
}
