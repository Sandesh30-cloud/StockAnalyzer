'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { RefreshCw } from 'lucide-react'
import {
  CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { Button } from '@/components/ui/button'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { changeColor, type PriceHistory, type PricePoint } from '@/features/market/quotes'
import { swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'

const periods = [
  ['1mo', '1M'], ['3mo', '3M'], ['6mo', '6M'],
  ['1y', '1Y'], ['2y', '2Y'], ['5y', '5Y'],
]

async function fetchHistories(urls: string[]) {
  const results = await Promise.allSettled(urls.map(async url => {
    const history = await swrFetcher<PriceHistory>(url)
    const points = history.data
      .filter(point => point.date && Number.isFinite(point.close) && point.close > 0)
      .sort((a, b) => a.date.localeCompare(b.date))
    if (points.length < 2) throw new Error('At least two closing prices are required. Try a longer period.')
    return { points, note: history.instrumentNote }
  }))

  // Throw on a total outage so SWR retains the previous successful response.
  if (results.every(result => result.status === 'rejected')) {
    throw results[0].reason
  }
  return results.map(result => result.status === 'fulfilled' ? result.value : null)
}

function relativePrices(histories: ({ points: PricePoint[]; note?: string | null } | null)[], symbols: string[]) {
  const byDate = new Map<string, Record<string, number | string>>()
  const missing: string[] = []
  const lines = []

  for (const [index, history] of histories.entries()) {
    const symbol = symbols[index]
    if (!history) {
      missing.push(symbol)
      continue
    }
    const { points, note } = history

    // Exchange holidays and listing dates vary. Each line starts at its own first valid close.
    const first = points[0]
    const last = points[points.length - 1]
    const change = (price: number) => (price / first.close - 1) * 100
    // Keep ticker punctuation such as .NS out of Recharts' data paths.
    const key = `series${index}`
    for (const point of points) {
      const row = byDate.get(point.date) ?? { date: point.date }
      row[key] = change(point.close)
      byDate.set(point.date, row)
    }
    lines.push({
      symbol, key, note, color: `var(--chart-${index % 5 + 1})`,
      start: first.date, end: last.date, change: change(last.close),
    })
  }

  const rows = [...byDate.keys()].sort().map(date => byDate.get(date))
  return { rows, lines, missing }
}

const fullDate = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
})
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const yearMonth = new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })

export function PriceChart({ symbols }: { symbols: string[] }) {
  const [period, setPeriod] = useState('1y')
  const { data, error, isValidating, mutate } = useSWR(
    symbols.length ? symbols.map(symbol => endpoints.priceHistory(symbol, period)) : null,
    fetchHistories,
    { refreshInterval: 60_000 },
  )
  const { rows, lines, missing } = useMemo(() => relativePrices(data ?? [], symbols), [data, symbols])
  const tickDate = period.endsWith('y') ? yearMonth : shortDate
  const ticks = rows.flatMap((row, i) => i % Math.ceil(rows.length / 10) === 0 && row ? [row.date] : [])

  if (!symbols.length) {
    return <p className="panel p-6 text-sm text-muted-foreground">Select a symbol to view its price history.</p>
  }

  return (
    <section className="panel space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-semibold tracking-tight sm:text-lg">Price performance</h2>
          <p className="mt-1 text-sm text-muted-foreground">Change from each instrument’s first available close in the selected period.</p>
        </div>
        <div role="group" aria-label="Chart period" className="flex max-w-full gap-0.5 rounded-xl bg-muted/70 p-1">
          {periods.map(([value, label]) => (
            <button
              key={value}
              aria-pressed={period === value}
              onClick={() => setPeriod(value)}
              className="h-8 min-w-0 flex-1 rounded-lg px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm sm:px-3.5 dark:aria-pressed:bg-primary/20"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {!data ? (
        error ? <DataError error={error} retry={() => mutate()} /> :
          <Skeleton aria-label="Loading prices" className="h-[350px] w-full" />
      ) : (
        <>
          {(error || missing.length > 0) && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-warning/10 px-4 py-2 text-sm text-warning">
              <span>{error ? 'Refresh failed. Showing the last available prices.' : `Price history unavailable for ${missing.join(', ')}.`}</span>
              <Button variant="ghost" size="sm" disabled={isValidating} onClick={() => mutate()}>
                <RefreshCw />Retry
              </Button>
            </div>
          )}

          <ul className="flex flex-wrap gap-x-6 gap-y-3">
            {lines.map(line => (
              <li key={line.symbol} className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <span className="size-2.5 rounded-full" style={{ backgroundColor: line.color }} />
                  {line.symbol}
                  <span className={cn('font-medium', changeColor(line.change))}>{percent(line.change)}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {fullDate.format(Date.parse(line.start))} – {fullDate.format(Date.parse(line.end))}
                </p>
                {line.note && <p className="text-xs text-muted-foreground">{line.note}</p>}
              </li>
            ))}
          </ul>

          <div className="h-[clamp(280px,45vh,500px)] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <LineChart data={rows} margin={{ top: 15, right: 5, left: 0, bottom: 4 }} accessibilityLayer>
                <CartesianGrid stroke="var(--border)" strokeDasharray="4 4" vertical={false} />
                <XAxis
                  dataKey="date" ticks={ticks} minTickGap={32} tickMargin={10} tickLine={false} axisLine={false}
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickFormatter={date => tickDate.format(Date.parse(date))}
                />
                <YAxis
                  orientation="right" width={58} tickMargin={8} tickLine={false} axisLine={false}
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickFormatter={value => `${value}%`}
                />
                <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeOpacity={0.6} />
                <Tooltip
                  isAnimationActive={false}
                  contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 13 }}
                  labelFormatter={date => fullDate.format(Date.parse(date))}
                  formatter={(value: number) => percent(value)}
                />
                {lines.map(line => (
                  <Line
                    key={line.symbol} dataKey={line.key} name={line.symbol}
                    stroke={line.color} strokeWidth={2} dot={false} connectNulls
                    activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--card)' }}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </section>
  )
}
