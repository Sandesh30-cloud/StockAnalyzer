'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import {
  CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { DataError } from '@/components/ui/data-error'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { changeColor } from '@/features/market/quotes'
import { swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { formatValue, percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'

interface Stats {
  grossReturnPct: number
  netReturnPct: number
  doubleCostReturnPct: number
  drawdownPct: number
  trades: number
  winRatePct: number | null
  exposurePct: number
  breakEvenBps: number | null
}

interface Strategy {
  id: string
  name: string
  rule: string
  validation: Stats
  test: Stats
}

type Window = { start: string; end: string; sessions: number }
type Costs = { costBps: number; carryBps: number }

interface Comparison extends Costs {
  symbol: string
  source: string
  asOf: string
  selectedId: string
  validation: Window
  test: Window
  strategies: Strategy[]
  curve: Array<{ date: string; returns: Record<string, number> }>
}

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const shortDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

function CostControls({ value, apply }: { value: Costs; apply: (costs: Costs) => void }) {
  const [side, setSide] = useState(String(value.costBps))
  const [carry, setCarry] = useState(String(value.carryBps))
  const validSide = side !== '' && +side >= 0 && +side <= 200
  const validCarry = carry !== '' && +carry >= 0 && +carry <= 5000
  const valid = validSide && validCarry
  const changed = +side !== value.costBps || +carry !== value.carryBps
  return (
    <form className="panel grid grid-cols-2 gap-3 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end sm:px-6"
      onSubmit={event => {
        event.preventDefault()
        if (valid && changed) apply({ costBps: +side, carryBps: +carry })
      }}>
      <label className="space-y-1.5 text-sm font-medium">
        <span className="block">Cost per side <span className="text-xs text-muted-foreground">bps</span></span>
        <Input type="number" step="any" min={0} max={200} inputMode="decimal" required
          value={side} aria-invalid={!validSide} aria-describedby="trading-costs" onChange={event => setSide(event.target.value)} />
      </label>
      <label className="space-y-1.5 text-sm font-medium">
        <span className="block">Annual carry <span className="text-xs text-muted-foreground">bps</span></span>
        <Input type="number" step="any" min={0} max={5000} inputMode="decimal" required
          value={carry} aria-invalid={!validCarry} aria-describedby="trading-costs" onChange={event => setCarry(event.target.value)} />
      </label>
      <button className="primary-button max-sm:col-span-2" disabled={!valid || !changed}>Apply costs</button>
      {!valid && (
        <p role="alert" className="col-span-full text-sm text-destructive">Enter 0–200 bps per side and 0–5,000 bps annual carry.</p>
      )}
      <p id="trading-costs" className="col-span-full text-xs leading-5 text-muted-foreground">
        Include spread, commission and slippage in the cost per side. Carry is financing charged per calendar day in a position. 1 bp = 0.01%.
      </p>
    </form>
  )
}

function TestSummary({ data, pick, hold }: { data: Comparison; pick: Strategy; hold: Strategy }) {
  const rules = data.strategies.filter(row => row.id !== hold.id)
  const profitable = rules.filter(row => row.test.netReturnPct > 0)
  const aboveHold = profitable.filter(row => row.test.netReturnPct > hold.test.netReturnPct)
  const both = profitable.filter(row => row.validation.netReturnPct > 0)
  return (
    <section className="panel space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h2 className="font-semibold tracking-tight sm:text-lg">{data.symbol} after costs</h2>
        <p className="text-xs text-muted-foreground">{data.source} · {data.costBps} bps per side · {data.carryBps} bps annual carry</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {([['Validation', data.validation, pick.validation], ['Final test', data.test, pick.test]] as const).map(([label, period, result]) => (
          <div key={label} className="space-y-2 rounded-xl border bg-muted/25 p-4 last:border-primary/40 last:bg-primary/5">
            <h3 className="text-sm font-medium">{label} · {period.sessions} sessions</h3>
            <p className="text-xs text-muted-foreground">{day.format(Date.parse(period.start))} – {day.format(Date.parse(period.end))}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">{pick.name}</p>
              <span className={cn('text-xl font-semibold tracking-tight', changeColor(result.netReturnPct))}>{percent(result.netReturnPct)}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              {label === 'Validation' ? 'Highest net return before the final test' : 'Buy & hold in the test · ' + percent(hold.test.netReturnPct)}
            </p>
          </div>
        ))}
      </div>
      <div className="space-y-1 text-sm leading-relaxed">
        <p><strong>{profitable.length} of {rules.length} strategies</strong> made money in the final test. {aboveHold.length} earned a profit and beat buy &amp; hold.</p>
        <p className="text-muted-foreground">
          {both.length ? 'Profitable in both periods · ' + both.map(row => row.name).join(', ') : 'No strategy made money in both periods.'}
        </p>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        Counts exclude buy &amp; hold. The validation pick includes the benchmark. Testing several rules on one short sample can produce chance winners.
      </p>
    </section>
  )
}

const columns = [
  ['validation', 'Validation net'], ['netReturnPct', 'Test net'], ['grossReturnPct', 'Test gross'],
  ['drawdownPct', 'Drawdown'], ['trades', 'Trades'], ['doubleCostReturnPct', '2× costs'], ['breakEvenBps', 'Break-even'],
] as const
type SortKey = typeof columns[number][0]

function metric(strategy: Strategy, key: SortKey) {
  return key === 'validation' ? strategy.validation.netReturnPct : strategy.test[key]
}

function ResultsTable({ data, active, select }: {
  data: Comparison; active: string; select: (id: string) => void
}) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'validation', desc: true })
  const rows = [...data.strategies].sort((a, b) => {
    const x = metric(a, sort.key)
    const y = metric(b, sort.key)
    if (x === null || y === null) return Number(x === null) - Number(y === null)
    return sort.desc ? y - x : x - y
  })

  return (
    <section className="panel overflow-hidden">
      <div className="space-y-1 p-4 sm:px-6">
        <h2 className="font-semibold tracking-tight sm:text-lg">Strategy results</h2>
        <p className="text-sm text-muted-foreground">Select a strategy to see its final test chart. Only the validation column uses the earlier period.</p>
      </div>
      <Table aria-label="Strategy results" className="text-right text-[13px]">
        <TableHeader>
          <TableRow className="border-t bg-muted/50">
            <TableHead scope="col" className="sticky left-0 bg-muted pl-4 text-xs sm:pl-6">Strategy</TableHead>
            {columns.map(([key, label]) => {
              const current = sort.key === key
              const Icon = current ? sort.desc ? ArrowDown : ArrowUp : ArrowUpDown
              return (
                <TableHead key={key} scope="col" className="text-right text-xs last:pr-5"
                  aria-sort={!current ? 'none' : sort.desc ? 'descending' : 'ascending'}>
                  <button className={cn('inline-flex h-10 items-center gap-1 text-muted-foreground hover:text-foreground', current && 'text-primary')}
                    onClick={() => setSort({ key, desc: !current || !sort.desc })}>
                    {label}<Icon size={13} />
                  </button>
                </TableHead>
              )
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(row => (
            <TableRow key={row.id} data-state={row.id === active ? 'selected' : undefined}>
              <TableHead scope="row"
                className={cn('sticky left-0 w-[22%] min-w-32 bg-card py-2 pl-4 whitespace-normal sm:min-w-48 sm:pl-6', row.id === active && 'bg-muted')}>
                <button aria-pressed={row.id === active} onClick={() => select(row.id)}
                  className="block min-h-8 w-full text-left hover:text-primary aria-pressed:text-primary">
                  {row.name}
                  {row.id === data.selectedId && <span className="block text-[11px] font-normal text-muted-foreground">Validation pick</span>}
                </button>
              </TableHead>
              {columns.map(([key]) => {
                const value = metric(row, key)
                const net = key === 'netReturnPct'
                return (
                  <TableCell key={key} className={cn('last:pr-5', net && 'font-semibold', (net || key === 'doubleCostReturnPct') && changeColor(value))}>
                    {key === 'trades' ? value : key === 'breakEvenBps' ? formatValue(value, ' bps', 1) : percent(value)}
                  </TableCell>
                )
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="border-t px-4 py-3 text-xs leading-5 text-muted-foreground sm:px-6">
        Break-even is the maximum cost per side before the test loses money. A dash means no threshold was found. The 2× column doubles trading costs and keeps financing unchanged.
      </p>
    </section>
  )
}

function TestChart({ data, strategy, select }: {
  data: Comparison; strategy: Strategy; select: (id: string) => void
}) {
  const { test } = strategy
  const showBenchmark = strategy.id !== 'hold'
  const rows = data.curve.map(point => ({
    date: point.date, net: point.returns[strategy.id], benchmark: point.returns.hold,
  }))
  const ticks = rows.filter((_, index) => index % Math.ceil(rows.length / 8) === 0).map(row => row.date)

  return (
    <section className="panel space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold tracking-tight sm:text-lg">Final test · Net return</h2>
        <select value={strategy.id} onChange={event => select(event.target.value)} aria-label="Chart strategy"
          className="h-10 max-w-full rounded-lg border bg-background px-3 text-sm font-medium">
          {data.strategies.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground">{strategy.rule}</p>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <span className="flex items-center gap-2"><span className="h-0.5 w-4 bg-chart-1" />{strategy.name}
          <strong className={changeColor(test.netReturnPct)}>{percent(test.netReturnPct)}</strong>
        </span>
        {showBenchmark && <span className="flex items-center gap-2"><span className="w-4 border-t-2 border-dashed border-chart-3" />Buy &amp; hold</span>}
      </div>
      <div className="h-[clamp(240px,32vh,360px)]" role="group" aria-label="Cumulative returns after costs">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart data={rows} margin={{ top: 10, right: 0, left: 2, bottom: 4 }} accessibilityLayer>
            <CartesianGrid vertical={false} strokeDasharray="4 4" stroke="var(--border)" />
            <XAxis dataKey="date" ticks={ticks} tickFormatter={value => shortDay.format(Date.parse(value))}
              tickLine={false} axisLine={false} tickMargin={10} minTickGap={24}
              tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} />
            <YAxis orientation="right" width={56} tickLine={false} axisLine={false} tickMargin={8}
              tickFormatter={value => value + '%'} tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} />
            <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeOpacity={0.65} />
            <Tooltip isAnimationActive={false} formatter={(value: number) => percent(value)}
              labelFormatter={date => day.format(Date.parse(date))}
              contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 12 }} />
            {showBenchmark && <Line dataKey="benchmark" name="Buy & hold" dot={false} stroke="var(--chart-3)"
              strokeDasharray="5 4" strokeWidth={1.8} isAnimationActive={false} />}
            <Line dataKey="net" name={strategy.name} dot={false} stroke="var(--chart-1)" strokeWidth={2.3} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <dl className="grid grid-cols-2 gap-4 border-t pt-4 sm:grid-cols-4">
        {[
          ['Max drawdown', percent(test.drawdownPct)],
          ['Trades', test.trades],
          ['Win rate', formatValue(test.winRatePct, '%', 1)],
          ['Time invested', formatValue(test.exposurePct, '%', 1)],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-sm font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5 text-muted-foreground">
        Signals trade at the next open with 1× exposure, long, short or cash. Reversals pay both sides. Final positions are closed and charged.
        Historical simulations cannot guarantee future profits.
      </p>
    </section>
  )
}

function Results({ data }: { data: Comparison }) {
  const [chosen, select] = useState(data.selectedId)
  const pick = data.strategies.find(row => row.id === data.selectedId)
  const hold = data.strategies.find(row => row.id === 'hold')
  if (!pick || !hold) return <p role="alert" className="panel p-5">Incomplete comparison data for {data.symbol}.</p>
  const active = data.strategies.find(row => row.id === chosen) ?? pick
  return (
    <>
      <TestSummary data={data} pick={pick} hold={hold} />
      <ResultsTable data={data} active={active.id} select={select} />
      <TestChart data={data} strategy={active} select={select} />
    </>
  )
}

export function StrategyComparison({ symbol }: { symbol: string }) {
  const [costs, setCosts] = useState({ costBps: 10, carryBps: 0 })
  const url = endpoints.strategies(symbol, costs.costBps, costs.carryBps)
  const { data, error, isLoading, mutate } = useSWR<Comparison>(url, swrFetcher)

  return (
    <div className="space-y-4">
      <CostControls value={costs} apply={setCosts} />
      {isLoading ? (
        <div role="status" className="space-y-4">
          <span className="sr-only">Testing strategies on {symbol}</span>
          <Skeleton className="h-48 rounded-xl" />
          <Skeleton className="h-80 rounded-xl" />
        </div>
      ) : error || !data ? (
        <DataError error={error || 'No strategy comparison available.'} retry={() => mutate()} />
      ) : <Results key={url} data={data} />}
    </div>
  )
}
