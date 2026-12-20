'use client'

import { useState } from 'react'
import useSWR from 'swr'
import {
  CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { Badge } from '@/components/ui/badge'
import { DataError } from '@/components/ui/data-error'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { changeColor } from '@/features/market/quotes'
import { MarketPulse } from '@/features/market/market-pulse'
import { useWatchlist } from '@/hooks/use-watchlist'
import { swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { formatValue, percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'

interface ForecastResponse {
  symbol: string
  instrumentNote?: string | null
  horizon: number
  costBps: number
  asOf: string
  forecast: {
    expectedReturnPct: number
    netReturnPct: number
    lowPct: number
    highPct: number
    stance: 'Invested' | 'Cash'
  }
  validation: {
    start: string
    end: string
    periods: number
    initialTrainingRows: number
    strategyReturnPct: number
    buyHoldReturnPct: number
    excessReturnPct: number
    strategyDrawdownPct: number
    buyHoldDrawdownPct: number
    exposurePct: number
    trades: number
    directionalAccuracyPct: number
    upFrequencyPct: number
    maePct: number
    zeroMaePct: number
    originalMaePct: number
    originalDirectionPct: number
    baselineMaePct: number
  }
  curve: Array<{ date: string; strategy: number; buyHold: number }>
}

const dateLabel = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
})
const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })

function CostInput({ cost, onChange }: { cost: number; onChange: (value: number) => void }) {
  const [draft, setDraft] = useState(String(cost))
  const valid = draft !== '' && +draft >= 0 && +draft <= 200

  return (
    <form onSubmit={event => {
      event.preventDefault()
      if (valid) onChange(+draft)
    }} className="flex flex-wrap items-center gap-2">
      <label htmlFor="forecast-cost" className="text-sm text-muted-foreground max-[400px]:basis-full">Cost per side</label>
      <div className="relative">
        <Input type="number" id="forecast-cost" inputMode="decimal" min={0} max={200} step="any" required
          className="w-28 bg-background pr-10 pl-3" value={draft} onChange={event => setDraft(event.target.value)}
          aria-invalid={!valid} aria-describedby="cost-unit" />
        <span id="cost-unit" className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground">bps</span>
      </div>
      <button type="submit" disabled={!valid || +draft === cost}
        className="h-10 rounded-lg bg-accent px-3 text-sm font-medium text-primary hover:bg-primary/20 disabled:bg-muted disabled:text-muted-foreground">
        Apply
      </button>
      {!valid && <p role="alert" className="basis-full text-xs text-destructive">Enter a cost from 0 to 200 bps.</p>}
    </form>
  )
}

function Estimate({ data }: { data: ForecastResponse }) {
  const { forecast, asOf, horizon, costBps, validation } = data
  const comparison = validation.excessReturnPct < 0 ? 'trailed buy & hold'
    : validation.excessReturnPct === 0 ? 'matched buy & hold'
      : validation.strategyReturnPct < 0 ? 'lost less than buy & hold' : 'beat buy & hold'
  return (
    <div className="space-y-4 border-t pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold tracking-tight sm:text-lg">Next {horizon} trading sessions</h2>
        <p className="text-xs text-muted-foreground">Data through {dateLabel.format(Date.parse(asOf))}</p>
      </div>
      {data.instrumentNote && <p className="text-sm text-muted-foreground">{data.instrumentNote}</p>}
      {validation.periods < 40 && (
        <p className="rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">
          Only {validation.periods} complete test periods are available. Treat both the range and performance as preliminary.
        </p>
      )}
      <dl className="grid grid-cols-2 gap-5 md:grid-cols-[1fr_1fr_1.6fr]">
        <div>
          <dt className="text-sm text-muted-foreground">Gross estimate</dt>
          <dd className="mt-1 text-xl font-semibold tracking-tight sm:text-2xl">{percent(forecast.expectedReturnPct)}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Net if traded</dt>
          <dd className={cn('mt-1 text-xl font-semibold tracking-tight sm:text-2xl', changeColor(forecast.netReturnPct))}>
            {percent(forecast.netReturnPct)}
          </dd>
        </div>
        <div className="max-md:col-span-2">
          <dt className="text-sm text-muted-foreground">Estimated gross range · 10th–90th percentile</dt>
          <dd className="mt-1 text-xl font-semibold tracking-tight sm:text-2xl">
            {percent(forecast.lowPct)} <span className="text-base font-normal text-muted-foreground">to</span> {percent(forecast.highPct)}
          </dd>
        </div>
      </dl>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-muted/50 px-3 py-3 text-sm">
        <Badge variant="outline" className="bg-card">Model position · {forecast.stance}</Badge>
        <span className={validation.excessReturnPct < 0 || validation.strategyReturnPct < 0 ? 'text-warning' : 'text-muted-foreground'}>
          The strategy returned {percent(validation.strategyReturnPct)} and {comparison} in this historical test.
        </span>
        {validation.maePct > validation.baselineMaePct && (
          <p className="w-full text-warning">The historical average predicted returns more accurately than this model in the test.</p>
        )}
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        Net return assumes entry at the first open after the data cutoff and an exit {horizon} sessions later, with {costBps} bps charged each way.
        The range uses historical forecast errors. Actual returns can fall outside it.
      </p>
    </div>
  )
}

function Performance({ data }: { data: ForecastResponse }) {
  const { curve, validation: test } = data
  const ticks = curve.filter((_, index) => index % Math.ceil(curve.length / 8) === 0).map(point => point.date)
  return (
    <section className="panel space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold tracking-tight sm:text-lg">Out-of-sample returns</h2>
          <p className="mt-1 text-sm text-muted-foreground">Cumulative performance after trading costs</p>
        </div>
        <p className="text-xs text-muted-foreground">
          {dateLabel.format(Date.parse(test.start))} – {dateLabel.format(Date.parse(test.end))} · {test.periods} test periods
        </p>
      </div>
      <dl className="flex flex-wrap gap-x-10 gap-y-3">
        <div>
          <dt className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="h-0.5 w-4 bg-chart-1" />Strategy
          </dt>
          <dd className="mt-1 text-lg font-semibold tracking-tight sm:text-xl">{percent(test.strategyReturnPct)}</dd>
        </div>
        <div>
          <dt className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="w-4 border-t-2 border-dashed border-chart-3" />Buy &amp; hold
          </dt>
          <dd className="mt-1 text-lg font-semibold tracking-tight sm:text-xl">{percent(test.buyHoldReturnPct)}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Difference</dt>
          <dd className={cn('mt-1 text-lg font-semibold tracking-tight sm:text-xl', changeColor(test.excessReturnPct))}>
            {test.excessReturnPct > 0 ? '+' : ''}{formatValue(test.excessReturnPct)} <span className="text-xs font-medium">percentage points</span>
          </dd>
        </div>
      </dl>
      <div className="h-[clamp(230px,33vh,380px)]" role="group" aria-label="Cumulative returns after trading costs">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart data={curve} margin={{ top: 10, right: 0, left: 2, bottom: 4 }} accessibilityLayer>
            <CartesianGrid vertical={false} strokeDasharray="4 4" stroke="var(--border)" />
            <XAxis dataKey="date" ticks={ticks} tickFormatter={date => monthLabel.format(Date.parse(date))}
              tickLine={false} axisLine={false} tickMargin={10} minTickGap={24}
              tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} />
            <YAxis orientation="right" tickLine={false} axisLine={false} tickMargin={8}
              width={56} tickFormatter={value => value + '%'} tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} />
            <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeOpacity={0.65} />
            <Tooltip isAnimationActive={false} formatter={(value: number) => percent(value)}
              labelFormatter={date => dateLabel.format(Date.parse(date))}
              contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 12 }} />
            <Line dataKey="buyHold" name="Buy & hold" dot={false} stroke="var(--chart-3)"
              strokeDasharray="5 4" strokeWidth={1.8} isAnimationActive={false} />
            <Line dataKey="strategy" name="Strategy" dot={false} stroke="var(--chart-1)"
              strokeWidth={2.3} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <dl className="grid grid-cols-2 gap-4 border-t pt-5 text-sm md:grid-cols-4">
        {[
          ['Strategy max drawdown', percent(test.strategyDrawdownPct)],
          ['Buy & hold max drawdown', percent(test.buyHoldDrawdownPct)],
          ['Time invested', formatValue(test.exposurePct, '%', 1)],
          ['Trade entries', test.trades],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5 text-muted-foreground">
        Both simulated returns include {data.costBps} bps per purchase and sale, including the final exit. Cash earns 0%.
        {data.instrumentNote && ' Returns track unleveraged price changes and exclude financing, contract rolls and currency conversion.'}
        {' '}Past performance cannot guarantee a profit.
      </p>
    </section>
  )
}

function Validation({ test }: { test: ForecastResponse['validation'] }) {
  return (
    <section className="panel space-y-4 p-4 sm:p-6">
      <h2 className="font-semibold tracking-tight sm:text-lg">Forecast accuracy</h2>
      <dl className="grid gap-5 sm:grid-cols-2">
        <div>
          <dt className="text-sm text-muted-foreground">Correct direction · higher is better</dt>
          <dd className="mt-1 flex flex-wrap items-baseline gap-x-3">
            <strong className="text-xl font-semibold">{formatValue(test.directionalAccuracyPct, '%', 1)}</strong>
            <span className="text-xs text-muted-foreground">Always predicting a rise · {formatValue(test.upFrequencyPct, '%', 1)}</span>
            <span className="basis-full text-xs text-muted-foreground">Original model · {formatValue(test.originalDirectionPct, '%', 1)}</span>
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Mean absolute error · lower is better</dt>
          <dd className="mt-1 flex flex-wrap items-baseline gap-x-3">
            <strong className="text-xl font-semibold">{formatValue(test.maePct)} pp</strong>
            <span className="text-xs text-muted-foreground">Historical mean forecast · {formatValue(test.baselineMaePct)} pp</span>
            <span className="basis-full text-xs text-muted-foreground">Original model · {formatValue(test.originalMaePct)} pp · No change · {formatValue(test.zeroMaePct)} pp</span>
          </dd>
        </div>
      </dl>
      <details className="border-t pt-4 text-sm">
        <summary className="w-fit cursor-pointer font-medium">How the model is tested</summary>
        <div className="mt-3 space-y-2 leading-relaxed text-muted-foreground">
          <p>The original ridge model uses momentum, a 50-session moving average and 20-session volatility. The revised model adds position and breakouts relative to the prior 20-session range, plus unusual volume or tick activity where available. It limits extreme observations and shrinks predictions when data is scarce.</p>
          <p>Each prediction uses completed daily bars. The training window grows, and test periods do not overlap. The separate 5-minute model uses completed intraday bars.</p>
          <p>The first fit uses {test.initialTrainingRows} training observations. The strategy takes a long position when the predicted return covers a round trip. Otherwise it stays in cash. Trading costs apply only when positions change. One basis point (bp) equals 0.01%.</p>
          <p>Mean absolute error measures the average size of a forecast miss in percentage points (pp). The benchmark uses the mean return available at each forecast date.</p>
        </div>
      </details>
    </section>
  )
}

export function ForecastView() {
  const { activeSymbol } = useWatchlist()
  const [horizon, setHorizon] = useState(5)
  const [costBps, setCostBps] = useState(10)
  const { data, error, isLoading, mutate } = useSWR<ForecastResponse>(
    endpoints.forecast(activeSymbol, horizon, costBps), swrFetcher, { refreshInterval: 300_000 },
  )

  return (
    <div className="space-y-5">
      <section className="panel space-y-5 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Forecast horizon" className="flex gap-1 rounded-lg bg-muted/70 p-1">
            {[5, 20].map(value => (
              <button key={value} onClick={() => setHorizon(value)} aria-pressed={horizon === value}
                className="h-8 rounded-md px-3 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm dark:aria-pressed:bg-primary/20">
                {value} sessions
              </button>
            ))}
          </div>
          <CostInput cost={costBps} onChange={setCostBps} />
        </div>
        {isLoading ? (
          <div role="status" className="space-y-4">
            <span className="sr-only">Testing historical forecasts for {activeSymbol}</span>
            <Skeleton className="h-6 w-44" />
            <Skeleton className="h-24" />
            <Skeleton className="h-44" />
          </div>
        ) : error || !data ? (
          <DataError error={error || 'Forecast unavailable.'} retry={() => mutate()} />
        ) : <Estimate data={data} />}
      </section>
      <MarketPulse symbol={activeSymbol} />
      {data && !error && (
        <>
          <Performance data={data} />
          <Validation test={data.validation} />
        </>
      )}
    </div>
  )
}
