'use client'

import { useId, useState } from 'react'
import Link from 'next/link'
import * as Dialog from '@radix-ui/react-dialog'
import { ChevronDown, Maximize2, Minimize2, Star, TrendingUp } from 'lucide-react'
import {
  Area, AreaChart, CartesianGrid, ReferenceDot, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import useSWR from 'swr'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { useWatchlist } from '@/hooks/use-watchlist'
import { endpoints } from '@/lib/api/endpoints'
import { swrFetcher } from '@/lib/api/client'
import { formatCompactCurrency, percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'
import { benchmarks, changeColor, forex, formatQuote, type PriceHistory, type PricePoint, type Quote } from './quotes'
import { StockLogo } from './stock-logo'

const periods = [
  ['1d', '1D'], ['5d', '1W'], ['1mo', '1M'], ['3mo', '3M'],
  ['6mo', '6M'], ['1y', '1Y'], ['5y', '5Y'],
]

function tick(date: string, period: string) {
  if (period === '1d') return date
  const day = new Date(date.slice(0, 10) + 'T00:00:00')
  if (period === '5y') return day.toLocaleDateString('en-US', { month: 'short', year: '2-digit' })
  if (period === '1y') return day.toLocaleDateString('en-US', { month: 'short' })
  return day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function AreaPlot({ points, period, currency, symbol }: { points: PricePoint[]; period: string; currency: string; symbol: string }) {
  const gradient = useId()
  const last = points.at(-1)
  if (!last) return <p className="py-20 text-center text-sm text-muted-foreground">No prices in this period.</p>

  const values = points.map(point => point.close)
  const low = Math.min(...values)
  const high = Math.max(...values)
  const padding = (high - low) * 0.1 || Math.abs(high) * 0.01 || 0.01
  const span = high - low + 2 * padding
  const priceTicks = Array.from({ length: 6 }, (_, i) => low - padding + span * i / 5)
    .filter(value => Math.abs(value - last.close) > span * 0.1)
  const labelWidth = Math.max(54, formatQuote(symbol, high).length * 7 + 14)
  const ticks = points.filter((_, i) => {
    if (i === 0) return true
    if (period === '1d') {
      const step = points.length > 260 ? 60 : 30
      const [h, m] = points[i].date.split(':').map(Number)
      return (h * 60 + m) % step === 0
    }
    if (period === '5d') return points[i].date.slice(0, 10) !== points[i - 1].date.slice(0, 10)
    return i % Math.ceil(points.length / 6) === 0
  }).map(point => point.date)

  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <AreaChart data={points} margin={{ top: 8, right: 2, left: 2, bottom: 0 }} accessibilityLayer>
        <defs>
          <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.36} />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.015} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="var(--border)" vertical={false} strokeDasharray="4 4" />
        <XAxis
          dataKey="date" ticks={ticks} tickFormatter={value => tick(value, period)}
          axisLine={false} tickLine={false} tickMargin={12} minTickGap={28}
          tick={{ fill: 'var(--muted-foreground)', fontSize: 11.5 }} height={32}
        />
        <YAxis
          orientation="right" width={labelWidth} axisLine={false} tickLine={false}
          ticks={priceTicks} interval={0} domain={[low - padding, high + padding]} tickMargin={10}
          tickFormatter={value => formatQuote(symbol, value)} tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
        />
        <Tooltip
          cursor={{ stroke: 'var(--primary)', strokeDasharray: '3 3' }}
          contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 12 }}
          labelFormatter={label => String(label).replace('T', ' ')}
          formatter={(value: number) => [formatQuote(symbol, value, currency), 'Price']}
          isAnimationActive={false}
        />
        <Area
          dataKey="close" stroke="var(--chart-1)" strokeWidth={2.35} strokeLinejoin="round"
          fill={`url(#${gradient})`} isAnimationActive={false} type="linear"
          activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }} dot={false}
        />
        <ReferenceLine y={last.close} stroke="var(--chart-1)" strokeOpacity={0.65} strokeDasharray="4 4" isFront
          label={({ viewBox }) => (
            <g transform={`translate(${viewBox.x + viewBox.width + 4} ${viewBox.y - 10})`}>
              <rect width={labelWidth - 3} height={20} rx={4} fill="var(--brand)" />
              <text x={(labelWidth - 3) / 2} y={14} textAnchor="middle" fill="white" fontSize="11" fontWeight="600">{formatQuote(symbol, last.close)}</text>
            </g>
          )}
        />
        <ReferenceDot x={last.date} y={last.close} r={8} fill="var(--chart-1)" fillOpacity={0.25} stroke="none" isFront />
        <ReferenceDot x={last.date} y={last.close} r={4} fill="var(--chart-1)" stroke="var(--card)" strokeWidth={1.5} isFront />
      </AreaChart>
    </ResponsiveContainer>
  )
}

export function QuoteChart({ quote, loading, retry }: { quote?: Quote; loading: boolean; retry: () => void }) {
  const { activeSymbol, selectedStocks, maxStocks, addStock, removeStock, setSearchOpen } = useWatchlist()
  const [period, setPeriod] = useState('1d')
  const [expanded, setExpanded] = useState(false)
  const saved = selectedStocks.includes(activeSymbol)
  const full = !saved && selectedStocks.length >= maxStocks
  const starLabel = full ? 'Watchlist full' : saved ? 'Remove from watchlist' : 'Add to watchlist'
  const { data, error, isLoading, mutate } = useSWR<PriceHistory>(
    period === '1d' ? null : endpoints.priceHistory(activeSymbol, period),
    swrFetcher, { refreshInterval: 60_000 },
  )

  if (!quote && loading) return <Skeleton className="min-h-[430px] rounded-2xl" />
  const currency = activeSymbol.startsWith('^') ? '' : quote?.currencySymbol ?? ''
  const points: PricePoint[] = period === '1d'
    ? quote?.sparkline.map((close, i) => ({ date: quote.times[i], close })) ?? []
    : data?.data ?? []
  const name = benchmarks[activeSymbol] || forex[activeSymbol] || quote?.name || activeSymbol
  const commodity = activeSymbol === 'XAUUSD' || activeSymbol === 'USOIL'
  const unit = activeSymbol === 'XAUUSD' ? 'USD per troy ounce' : activeSymbol === 'USOIL' ? 'USD per barrel'
    : forex[activeSymbol] ? activeSymbol.slice(3) + ' per ' + activeSymbol.slice(0, 3) : null
  const instrument = period === '1d' ? quote?.instrumentNote : data?.instrumentNote
  const differentSource = commodity && period !== '1d' && quote?.instrumentNote !== instrument
  const localTime = quote?.timeZone && (unit || quote.timeZone !== 'America/New_York')
    ? new Date(quote.asOf * 1000).toLocaleString('en-US', {
        timeZone: quote.timeZone, timeZoneName: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
      })
    : null
  const price = period === '1d' ? quote?.price : points.at(-1)?.close
  const start = period === '1d' ? quote?.previousClose : points[0]?.close
  const diff = price != null && start ? price - start : null
  const change = diff != null && start ? (diff / start) * 100 : null
  const stats = [
    ['Open', formatQuote(activeSymbol, quote?.open, currency)],
    ['Day high', formatQuote(activeSymbol, quote?.high, currency)],
    ['Day low', formatQuote(activeSymbol, quote?.low, currency)],
    unit && !quote?.volume ? ['Previous close', formatQuote(activeSymbol, quote?.previousClose, currency)]
      : ['Volume', quote?.volume != null ? formatCompactCurrency(quote.volume, '') : '—'],
  ]
  const chart = (large: boolean) => (
    <div className={cn('flex min-w-0 flex-col', large ? 'h-[min(85dvh,940px)] overflow-auto' : 'h-full')}>
      <div className="flex items-center justify-between gap-2 px-4 pt-5 sm:px-6 sm:pt-6">
        <button className="flex min-w-0 items-center gap-2 text-left sm:gap-3" onClick={() => { setExpanded(false); setSearchOpen(true) }} aria-label={`Change symbol, currently ${name}`}>
          <StockLogo symbol={activeSymbol} className="size-11 max-[410px]:size-8" />
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className="truncate text-lg font-semibold tracking-tight">{name}</span>
              <ChevronDown className="shrink-0 text-muted-foreground" size={16} />
            </span>
            <span className="block truncate text-xs font-medium text-muted-foreground">
              {unit ? activeSymbol : [activeSymbol, quote?.exchange.replace(/^Nasdaq(GS|CM|GM)$/, 'NASDAQ'), quote?.currency].filter(Boolean).join(' · ')}
            </span>
            {!unit && localTime && <span className="block text-xs text-muted-foreground">{localTime}</span>}
          </span>
        </button>
        <div className="flex shrink-0 gap-1.5 max-[410px]:gap-1 max-[410px]:[&>.icon-button]:size-8">
          <Link href="/forecast" className="icon-button border" aria-label={`Forecast ${activeSymbol}`} title="View forecast">
            <TrendingUp size={17} />
          </Link>
          <button className={cn('icon-button border disabled:opacity-50', saved && 'text-warning')} aria-pressed={saved}
            disabled={full} title={starLabel} aria-label={starLabel}
            onClick={() => saved ? removeStock(activeSymbol) : addStock(activeSymbol)}>
            <Star size={17} fill={saved ? 'currentColor' : 'none'} />
          </button>
          <button className="icon-button border" aria-label={large ? 'Close expanded chart' : 'Expand chart'} onClick={() => setExpanded(!large)}>
            {large ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
          </button>
        </div>
      </div>
      {unit && (
        <div className="mt-3 space-y-1 px-4 text-xs leading-5 text-muted-foreground sm:px-6">
          <p className={cn(commodity && 'text-warning')}>{instrument || unit}</p>
          {period === '1d' && localTime && <p>{localTime}</p>}
          {period !== '1d' && points.length > 0 && <p>Through {points.at(-1)?.date.replace('T', ' ')}</p>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-4 sm:px-6">
        <span className="text-[32px] leading-tight font-semibold tracking-[-0.04em]">{formatQuote(activeSymbol, price, currency)}</span>
        {diff != null && (
          <span className={cn('text-sm font-medium', changeColor(change))}>
            {diff > 0 && '+'}{formatQuote(activeSymbol, diff)} ({percent(change)})
          </span>
        )}
      </div>

      <div className="mx-4 mt-4 mb-3 flex w-fit max-w-[calc(100%-2rem)] items-center gap-0.5 rounded-[10px] bg-muted/70 p-1 sm:mx-6 sm:gap-1">
        {periods.map(([value, label]) => (
          <button key={value} onClick={() => setPeriod(value)} aria-pressed={period === value}
            className="h-7 min-w-0 flex-1 rounded-[7px] px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm sm:px-3.5 dark:aria-pressed:bg-primary/20">
            {label}
          </button>
        ))}
      </div>

      <div className="mx-4 mb-5 h-[226px] min-h-[190px] flex-1 sm:mx-6 sm:min-h-[240px]">
        {isLoading ? <Skeleton className="h-full" /> : error || (!quote && period === '1d') ? (
          <DataError error={error || `Intraday prices are unavailable for ${activeSymbol}. Try a longer period.`}
            retry={() => period === '1d' ? retry() : mutate()} />
        ) : <AreaPlot points={points} period={period} currency={currency} symbol={activeSymbol} />}
      </div>

      {differentSource && quote && (
        <p className="border-t px-4 pt-4 text-xs text-muted-foreground sm:px-6">
          {['Day quotes', quote.instrumentNote, localTime].filter(Boolean).join(' · ')}
        </p>
      )}
      <dl className={cn('grid grid-cols-2 gap-y-3 px-4 py-4 min-[430px]:grid-cols-4 sm:px-6', !differentSource && 'border-t')}>
        {stats.map(([label, value]) => (
          <div key={label} className="border-border min-[430px]:not-first:border-l min-[430px]:not-first:pl-[14%]">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-[13px] font-medium sm:text-sm">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )

  return (
    <section className="panel" aria-label={unit ? 'Market price' : 'Stock price'}>
      {chart(false)}
      <Dialog.Root open={expanded} onOpenChange={setExpanded}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm" />
          <Dialog.Content aria-describedby={undefined} className="panel fixed top-1/2 left-1/2 z-50 w-[94vw] max-w-[1500px] -translate-1/2 outline-none">
            <Dialog.Title className="sr-only">{name} price chart</Dialog.Title>
            {chart(true)}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  )
}
