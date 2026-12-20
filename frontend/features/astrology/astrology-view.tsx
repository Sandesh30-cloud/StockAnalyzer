'use client'

import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Sun } from 'lucide-react'
import useSWR from 'swr'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import type { PriceHistory } from '@/features/market/quotes'
import { useWatchlist } from '@/hooks/use-watchlist'
import { swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { formatValue, percent } from '@/lib/format/currency'
import { illumination, phaseIndex, phaseReturns, phases, sky } from './calendar'

const shortDate = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
const fullDate = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })

function Moon({ angle, large = false }: { angle: number; large?: boolean }) {
  const fraction = illumination(angle)
  const radius = Math.abs(1 - 2 * fraction) * 40
  return (
    <svg viewBox="0 0 100 100" aria-hidden className={large ? 'size-24 shrink-0 text-primary sm:size-32' : 'size-6 shrink-0 text-primary'}>
      {large && <circle cx="50" cy="50" r="49" fill="none" stroke="currentColor" strokeOpacity=".6" strokeDasharray="1 5" />}
      <circle cx="50" cy="50" r="40" fill="var(--muted)" stroke="currentColor" strokeWidth="2" strokeOpacity=".65" />
      <path transform={angle > 180 ? 'translate(100,0) scale(-1,1)' : undefined} fill="currentColor"
        d={`M50,10 A40,40 0 0 1 50,90 A${radius},40 0 0 ${fraction > 0.5 ? 1 : 0} 50,10`} />
    </svg>
  )
}

function HistoricalReturns({ symbol, now }: { symbol: string; now: number }) {
  const { data, error, isLoading, mutate } = useSWR<PriceHistory>(
    endpoints.priceHistory(symbol, '1y'), swrFetcher, { refreshInterval: 3_600_000 },
  )
  if (isLoading) return <Skeleton className="h-80 w-full" />
  if (error || !data) return <DataError error={error || 'Price history unavailable.'} retry={() => mutate()} />
  const rows = phaseReturns(data.data, now)
  const count = rows.reduce((total, row) => total + row.count, 0)
  if (!count) return <p className="text-sm text-muted-foreground">No completed price intervals for {symbol}.</p>
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
        <span>{symbol} · Past year · {count} intervals</span>
        <span>{data.instrumentNote}</span>
      </div>
      <table className="w-full text-right text-xs tabular-nums sm:text-sm">
        <caption className="sr-only">Close-to-close returns grouped by starting moon phase for {symbol}</caption>
        <thead className="text-muted-foreground">
          <tr className="[&>th]:pb-2 [&>th]:font-medium">
            <th scope="col" className="text-left">Phase</th>
            <th scope="col">Count</th>
            <th scope="col" className="px-2">Mean return</th>
            <th scope="col">Up days</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ count, mean, positive }, i) => (
            <tr key={phases[i]} className="border-t hover:bg-muted/40">
              <th scope="row" className="py-2.5 pr-1 text-left font-medium">
                <span className="flex items-center gap-2"><Moon angle={i * 45} />{phases[i]}</span>
              </th>
              <td className="text-muted-foreground">{count}</td>
              <td className="px-2">{percent(mean)}</td>
              <td>{formatValue(positive, '%', 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function AstrologyView() {
  const { activeSymbol } = useWatchlist()
  const [now, setNow] = useState(() => Date.now())
  const [offset, setOffset] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  const date = now + offset * 86_400_000
  const { angle, sign, signStart, signEnd, events } = sky(date)
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">For entertainment only. Astrology is excluded from all forecasts, scores and backtests.</p>
      <section className="panel space-y-5 p-4 sm:p-6" aria-label="Moon and sun calendar">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 aria-live="polite" className="font-semibold tracking-tight sm:text-lg">{fullDate.format(date)} <span className="text-xs font-normal text-muted-foreground">UTC</span></h2>
          <div className="flex items-center gap-1">
            <button className="icon-button" aria-label="Previous day" onClick={() => setOffset(day => day - 1)}><ChevronLeft size={17} /></button>
            <button className="rounded-lg border px-3 py-1.5 text-sm hover:bg-muted" onClick={() => setOffset(0)}>Today</button>
            <button className="icon-button" aria-label="Next day" onClick={() => setOffset(day => day + 1)}><ChevronRight size={17} /></button>
          </div>
        </div>
        <div className="grid items-center gap-5 md:grid-cols-2">
          <div className="flex items-center gap-4 sm:gap-6">
            <Moon angle={angle} large />
            <div>
              <p className="text-xs text-muted-foreground">Nearest lunar phase</p>
              <h3 className="my-1 text-xl font-semibold tracking-tight sm:text-2xl">{phases[phaseIndex(angle)]}</h3>
              <p className="text-sm text-muted-foreground">About {Math.round(illumination(angle) * 100)}% illuminated</p>
            </div>
          </div>
          <div className="flex items-center gap-4 border-t pt-5 sm:gap-6 md:border-t-0 md:border-l md:pt-0 md:pl-8">
            <Sun className="size-12 shrink-0 text-chart-3" strokeWidth={1.4} aria-hidden />
            <div>
              <p className="text-xs text-muted-foreground">Tropical sun sign</p>
              <h3 className="my-1 text-xl font-semibold tracking-tight sm:text-2xl">{sign}</h3>
              <p className="text-sm text-muted-foreground">{shortDate.format(signStart)} – {shortDate.format(signEnd)}</p>
            </div>
          </div>
        </div>
        <div className="space-y-3 border-t pt-4">
          <h3 className="text-sm font-medium">Upcoming phases <span className="text-xs text-muted-foreground">· Approximate dates in UTC</span></h3>
          <ol className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {events.map(event => (
              <li key={event.name} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-muted/50 p-3">
                <Moon angle={event.angle} />
                <span className="text-sm font-medium">{event.name}</span>
                <span className="ml-auto text-xs text-muted-foreground">{shortDate.format(event.time)}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>
      <section className="panel space-y-4 p-4 sm:p-6">
        <h2 className="font-semibold tracking-tight sm:text-lg">Historical returns by moon phase</h2>
        <HistoricalReturns symbol={activeSymbol} now={now} />
        <p className="text-xs leading-5 text-muted-foreground">
          Each return runs from one reported close to the next. We use the nearest of eight phases at noon UTC on the starting date and exclude today.
          Small samples and market trends can produce chance differences. These averages do not establish a predictive relationship.
        </p>
        <p className="text-xs leading-5 text-muted-foreground">
          The calendar uses approximate <a href="https://aa.usno.navy.mil/faq/moon_phases" target="_blank" rel="noreferrer" className="text-primary underline">lunar phases</a> and the
          {' '}<a href="https://aa.usno.navy.mil/faq/sun_approx" target="_blank" rel="noreferrer" className="text-primary underline">Sun’s longitude</a> in twelve equal sectors starting at the March equinox.
        </p>
      </section>
    </div>
  )
}
