'use client'

import { RefreshCw } from 'lucide-react'
import Link from 'next/link'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import useSWR from 'swr'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { marketPolling, swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { formatValue, percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'
import { formatQuote } from './quotes'

interface Pulse {
  symbol: string
  source: string
  asOf: number
  timeZone: string
  status: 'active' | 'stale' | 'closed'
  currencySymbol: string
  price: number
  support: number | null
  resistance: number | null
  pivot: number | null
  vwap: number | null
  volumeKind: 'exchange' | 'ticks' | 'unavailable'
  sessionVolume: number | null
  lastVolume: number | null
  relativeVolume: number | null
  forming: boolean
  model: null | { changePct: number | null; samples: number; maePct: number; zeroMaePct: number; through: number }
  bars: Array<{ time: number; volume: number | null; open: number; close: number }>
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 })
const axis = { fill: 'var(--muted-foreground)', fontSize: 11 }

function formatTime(seconds: number, timeZone: string, full = false) {
  const date = new Date(seconds * 1000)
  const options: Intl.DateTimeFormatOptions = {
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    ...(full && { day: 'numeric', month: 'short', year: 'numeric', timeZoneName: 'short' }),
  }
  try {
    return date.toLocaleString('en-US', { ...options, timeZone })
  } catch {
    return date.toLocaleString('en-US', { ...options, timeZone: 'UTC' })
  }
}

function Activity({ data }: { data: Pulse }) {
  const bars = data.bars.slice(-24)
  const ticks = data.volumeKind === 'ticks'
  const forming = (time: number) => data.forming && time === data.asOf
  const currentVolume = bars.find(bar => forming(bar.time))?.volume
  const stats = [
    [ticks ? 'Session ticks' : 'Session volume', data.sessionVolume == null ? '—' : compact.format(data.sessionVolume)],
    ['Last closed 5m', data.lastVolume == null ? '—' : compact.format(data.lastVolume)],
    [ticks ? 'Relative ticks' : 'Relative volume', formatValue(data.relativeVolume, '×')],
  ]
  return (
    <div className="min-w-0 space-y-3">
      <dl className="grid grid-cols-3 gap-2">
        {stats.map(([label, value]) => (
          <div key={label} className="flex flex-col justify-between gap-1">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-base font-semibold tracking-tight sm:text-xl">{value}</dd>
          </div>
        ))}
      </dl>
      <div role="group" aria-label={`Last ${bars.length} five-minute bars of ${ticks ? 'broker ticks' : 'exchange volume'}`} className="h-36">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart data={bars} accessibilityLayer margin={{ top: 6, right: 0, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--border)" vertical={false} strokeDasharray="4 4" />
            <XAxis dataKey="time" tickFormatter={time => formatTime(time, data.timeZone)}
              minTickGap={24} tickMargin={8} tickLine={false} axisLine={false} tick={axis} />
            <YAxis orientation="right" width={51} tickCount={4} allowDecimals={false}
              tickFormatter={value => compact.format(value)} tickMargin={6} axisLine={false} tickLine={false} tick={axis} />
            <Tooltip isAnimationActive={false} cursor={{ fill: 'var(--accent)' }}
              labelFormatter={time => formatTime(+time, data.timeZone) + (forming(+time) ? ' · In progress' : '')}
              formatter={(value: number) => [value.toLocaleString('en-US'), ticks ? 'Ticks' : 'Volume']}
              contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 12 }} />
            <Bar dataKey="volume" isAnimationActive={false} maxBarSize={22} fill="var(--chart-1)" radius={[3, 3, 0, 0]}>
              {bars.map(bar => <Cell key={bar.time} fill={forming(bar.time) ? 'var(--chart-3)' : 'var(--chart-1)'} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs leading-5 text-muted-foreground">
        {currentVolume != null && (
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-sm bg-chart-3" />In progress
            <strong className="font-medium text-foreground">{currentVolume.toLocaleString('en-US')}{ticks && ' ticks'}</strong>
          </span>
        )}
        <span>{data.relativeVolume == null ? 'Relative activity requires 21 completed bars with a nonzero baseline.' :
          'Relative activity compares the last closed bar with the prior 20-bar average.'}</span>
        {ticks && <span>Broker ticks count quote updates. Traded volume is unavailable.</span>}
      </div>
    </div>
  )
}

function Levels({ data }: { data: Pulse }) {
  const { price, pivot, resistance, support, vwap, symbol, currencySymbol, volumeKind } = data
  const quote = (value: number | null) => formatQuote(symbol, value, symbol.startsWith('^') ? '' : currencySymbol)
  const rows: [string, number | null][] = [
    ['Resistance · 20-day high', resistance],
    ['Support · 20-day low', support],
    ['Previous session pivot', pivot],
  ]
  if (volumeKind !== 'unavailable') rows.push([volumeKind === 'ticks' ? 'Tick-weighted price' : 'Session VWAP', vwap])
  return (
    <div className="min-w-0 space-y-3">
      <h3 className="text-sm font-semibold">Price levels</h3>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="text-xl font-semibold tracking-tight">{quote(price)}</span>
        {pivot != null && pivot > 0 && (
          <span className="text-xs font-medium text-primary">{percent((price / pivot - 1) * 100)} vs pivot</span>
        )}
      </div>
      <dl className="divide-y border-t">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-2.5 text-[13px] last:pb-0">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium">{quote(value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function MarketPulse({ symbol }: { symbol: string }) {
  const { data, error, isValidating, mutate } = useSWR<Pulse>(endpoints.pulse(symbol), swrFetcher, {
    ...marketPolling,
    refreshInterval: latest => latest?.status === 'active' ? 15_000 : latest?.status === 'closed' ? 300_000 : 60_000,
  })
  if (!data && error) return <div className="panel"><DataError error={error} retry={() => mutate()} /></div>
  if (!data) return <Skeleton role="status" aria-label="Loading volume and price levels" className="h-64 rounded-2xl" />

  const active = !error && data.status === 'active'
  const status = error ? 'Refresh failed' : active ? 'Updates every 15s' : data.status === 'closed' ? 'Market closed' : 'Delayed data'
  return (
    <section className="panel space-y-5 p-4 sm:p-6" aria-label={`Activity and price levels for ${symbol}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="font-semibold tracking-tight sm:text-[17px]">
          {data.volumeKind === 'ticks' ? 'Tick activity' : 'Volume'} &amp; levels
          <span className="ml-2 text-sm font-normal text-muted-foreground">· {symbol}</span>
        </h2>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-2">
            <span className={cn('size-1.5 rounded-full bg-muted-foreground', active && 'bg-success', (error || data.status === 'stale') && 'bg-warning')} />
            {status}
          </span>
          <button className="icon-button size-8 border" aria-label="Refresh volume and price levels" disabled={isValidating} onClick={() => mutate()}>
            <RefreshCw size={14} className={cn(isValidating && 'animate-spin')} />
          </button>
        </div>
      </div>
      {data.volumeKind === 'unavailable' || !data.bars.some(bar => bar.volume != null) ? (
        <>
          <p className="text-sm text-muted-foreground">The feed has no intraday volume for {symbol}.</p>
          <Levels data={data} />
        </>
      ) : (
        <div className="grid gap-5 md:grid-cols-[1.9fr_minmax(240px,1fr)] xl:gap-8">
          <Activity data={data} />
          <div className="border-t pt-5 md:border-t-0 md:border-l md:pt-0 md:pl-5 xl:pl-8"><Levels data={data} /></div>
        </div>
      )}
      {data.model && (
        <div className="space-y-2 rounded-xl bg-muted/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <h3 className="font-medium">5-minute return model</h3>
            {active && data.model.changePct != null ?
              <span className="font-semibold">Estimated change {formatValue(data.model.changePct, '%', 3)}</span> :
              <span className="text-xs text-muted-foreground">No active forecast</span>}
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            Momentum, price range and {data.volumeKind === 'ticks' ? 'tick activity' : 'volume'} through {formatTime(data.model.through, data.timeZone, true)}.
            {' '}Average absolute error over {data.model.samples} past predictions was {formatValue(data.model.maePct, ' pp', 3)}.
            {' '}Predicting no change gave {formatValue(data.model.zeroMaePct, ' pp', 3)}.
          </p>
        </div>
      )}
      <div className="flex flex-wrap justify-between gap-2 border-t pt-3 text-xs leading-5 text-muted-foreground">
        <span>{data.source} · Latest 5-minute bar started {formatTime(data.asOf, data.timeZone, true)}</span>
        <div className="flex flex-wrap gap-x-5 gap-y-2 font-medium text-primary">
          <Link href={`/order-blocks?symbol=${encodeURIComponent(symbol)}`}>View order blocks →</Link>
          <Link href="/volume">Find stocks with rising volume →</Link>
        </div>
      </div>
    </section>
  )
}
