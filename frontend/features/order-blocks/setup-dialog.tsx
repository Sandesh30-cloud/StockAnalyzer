'use client'

import Link from 'next/link'
import { useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { ArrowUpRight, BookOpenText, ChevronLeft, ChevronRight, Star, X } from 'lucide-react'
import useSWR from 'swr'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { changeColor, formatQuote } from '@/features/market/quotes'
import { useWatchlist } from '@/hooks/use-watchlist'
import { marketPolling, swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { formatValue, percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'
import { BlockChart } from './block-chart'
import { rewardRisk, wideGap } from './scenarios'
import { clock, shortSymbol, type Setup, type Rank } from './types'

function Scenarios({ setup }: { setup: Setup }) {
  const [cost, setCost] = useState('10')
  const { block, targets, symbol, currencySymbol } = setup
  if (!block) return null
  const bullish = block.direction === 'bullish'
  const entry = bullish ? block.high : block.low
  const edge = bullish ? block.low : block.high
  const quote = (n: number) => formatQuote(symbol, n, currencySymbol)
  const bps = cost.trim() === '' ? NaN : Number(cost)
  return (
    <div className="space-y-2 rounded-xl border px-3 py-2.5 text-xs leading-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="font-medium">Liquidity beyond the zone</strong>
        {targets.length > 0 &&
          <label className="flex items-center gap-2 text-muted-foreground">
            Cost per side
            <input type="number" min="0" max="200" step="any" className="w-16 rounded-md border bg-background px-2 py-1 text-foreground"
              value={cost} onChange={event => setCost(event.target.value)} />bps
          </label>}
      </div>
      {targets.length > 0 ? (
        <>
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            {targets.map(({ level, time }, index) => {
              const scenario = rewardRisk(entry, edge, level, bps)
              return (
                <div key={time} className="flex flex-wrap gap-x-2">
                  <span className="text-muted-foreground">{bullish ? 'R' : 'S'}{index + 1}</span>
                  <strong className="font-medium">{quote(level)}</strong>
                  {scenario && <span className="font-medium text-primary">{scenario.multiple.toFixed(2)}R net</span>}
                </div>
              )
            })}
          </div>
          {(!Number.isFinite(bps) || bps < 0 || bps > 200) && <p role="alert" className="text-warning">Use 0 to 200 basis points per side.</p>}
          <p className="text-muted-foreground">Hypothetical retest at {quote(entry)} with an exit at {quote(edge)} if the zone fails.
            {' '}1R is the loss at that edge including costs. Actual fills can differ.</p>
        </>
      ) : <p className="text-muted-foreground">No untouched swing {bullish ? 'high' : 'low'} beyond price and the block in these candles.</p>}
    </div>
  )
}

function SetupDetails({ setup, rank }: { setup: Setup; rank?: Rank }) {
  const { block, sweep, symbol, timeZone, volumeKind } = setup
  const price = (value: number | null) => formatQuote(symbol, value, setup.currencySymbol)
  const time = (start: number) => clock(start + 300, timeZone, false)
  const levels = [
    { label: 'Support', value: price(setup.support) },
    { label: 'Resistance', value: price(setup.resistance) },
    { label: sweep ? (sweep.side === 'low' ? 'Low swept' : 'High swept') + ' · ' + time(sweep.time) : 'Recent sweep',
      value: sweep ? price(sweep.level) : 'None' },
    { label: volumeKind === 'ticks' ? 'Relative ticks' : 'Relative volume', value: formatValue(setup.relativeVolume, '×') },
    { label: volumeKind === 'ticks' ? 'Tick-weighted price' : 'Session VWAP', value: price(setup.vwap) },
  ]
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-2xl font-semibold tracking-tight">{price(setup.price)}</span>
          <span className={cn('text-sm font-medium', changeColor(setup.changePct))}>{percent(setup.changePct)}</span>
          <span className="text-xs text-muted-foreground">vs {setup.changeBasis === 'previousClose' ? 'prior close' : 'open'}</span>
        </div>
        <span className="text-xs text-muted-foreground">
          {setup.status === 'closed' ? 'Market closed' : setup.status === 'stale' ? 'Delayed' : 'Last close'} · {clock(setup.asOf + 300, timeZone)}
        </span>
      </div>
      <BlockChart setup={setup} />
      <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2.5 text-sm',
        !block ? 'bg-muted/60' : block.direction === 'bullish' ? 'border-success/20 bg-success/5' : 'border-destructive/20 bg-destructive/5')}>
        {block ? (
          <>
            <span className={cn('font-semibold first-letter:uppercase', block.direction === 'bullish' ? 'text-success' : 'text-destructive')}>
              {block.direction} block
            </span>
            <strong className="font-medium">{price(block.low)} – {price(block.high)}</strong>
            <span className="text-xs text-muted-foreground">Confirmed {time(block.confirmedAt)} · {block.retestedAt ? 'First retest ' + time(block.retestedAt) : block.retested ? 'Retested' : 'Untested'}</span>
          </>
        ) : 'No active order block in the displayed candles.'}
      </div>
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        {levels.map(level => (
          <div key={level.label}>
            <dt className="text-xs text-muted-foreground">{level.label}</dt>
            <dd className="mt-1 text-sm font-semibold">{level.value}</dd>
          </div>
        ))}
      </dl>
      {block && rank && rank.direction !== 'choppy' && block.direction !== rank.direction &&
        <p className="text-xs text-warning">This five-minute block opposes the {rank.direction} session move. The scenario below follows the {block.direction} block.</p>}
      <Scenarios setup={setup} />
      <div className="space-y-1.5 border-t pt-3 text-xs leading-5 text-muted-foreground">
        {rank && wideGap(rank) && <p className="text-warning">Opening gap {percent(rank.gapPct)} exceeded twice the usual range. Excluded from the shortlist.</p>}
        {rank && <p><strong className="font-medium text-foreground">Session strength · {rank.strength.toFixed(2)}×</strong>
          {rank.direction === 'choppy' ? ' No qualifying one-sided move.' :
            ' The session ' + (rank.direction === 'bullish' ? 'high' : 'low') + ' was ' + percent(rank.excursionPct) + ' from the open. The typical daily range was ' + rank.rangePct.toFixed(2) + '% over ' + rank.sessions + ' prior sessions.'}</p>}
        <p><strong className="font-medium text-foreground">Recent momentum · {setup.direction} · {setup.score}/100</strong> {setup.reasons.join(' ')}</p>
        <p>{['XAUUSD', 'USOIL'].includes(symbol) ? 'Biquote · Ticks count broker quote updates.' : 'Yahoo Finance.'}
          {' '}Zones and sweeps are inferred from five-minute candles. Scores describe price behavior and cannot predict the probability of profit.</p>
      </div>
    </>
  )
}

interface DetailProps {
  context?: React.ReactNode
  symbol: string
  sequence: Rank[]
  onChange: (symbol: string) => void
  onClose: () => void
}

export function SetupDialog({ symbol, sequence, onChange, onClose, context }: DetailProps) {
  const { selectedStocks, addStock, removeStock, selectSymbol } = useWatchlist()
  const saved = selectedStocks.includes(symbol)
  const content = useRef<HTMLDivElement>(null)
  const { data, error, mutate } = useSWR<Setup>(endpoints.blockChart(symbol), swrFetcher, {
    ...marketPolling,
    refreshInterval: last => last?.status === 'closed' ? 300_000 : 60_000,
  })
  const position = sequence.findIndex(item => item.symbol === symbol)
  const current = sequence[position]
  const side = sequence.filter(row => row.direction === current?.direction)
  function step(delta: number) {
    const index = (position + delta + sequence.length) % sequence.length
    onChange(sequence[index].symbol)
    content.current?.scrollTo({ top: 0 })
  }
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs" />
        <Dialog.Content aria-describedby={undefined} ref={content}
          className="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[96dvh] w-full max-w-[960px] overflow-y-auto rounded-t-2xl border bg-card shadow-2xl outline-none sm:top-1/2 sm:bottom-auto sm:max-h-[94dvh] sm:w-[94%] sm:-translate-y-1/2 sm:rounded-2xl">
          <div className="sticky top-0 z-10 flex items-center justify-between gap-1 border-b bg-card px-3 py-3 sm:px-6">
            <div className="min-w-0">
              <Dialog.Title className="truncate font-semibold tracking-tight sm:text-lg">{shortSymbol(symbol)} · 5m</Dialog.Title>
              <p className="truncate text-xs text-muted-foreground">{current?.name || 'Order block chart'}
                {current?.status === 'stale' ? ' · Delayed ranking' :
                  current && current.direction !== 'choppy' && ` · ${current.direction} #${side.indexOf(current) + 1}/${side.length} in view`}</p>
            </div>
            <div className="flex shrink-0 gap-0.5">
              {position >= 0 && sequence.length > 1 && (
                <>
                  <button className="icon-button" aria-label="Previous symbol" onClick={() => step(-1)}><ChevronLeft size={18} /></button>
                  <button className="icon-button" aria-label="Next symbol" onClick={() => step(1)}><ChevronRight size={18} /></button>
                </>
              )}
              <button className="icon-button" aria-label={saved ? 'Remove from watchlist' : 'Add to watchlist'} aria-pressed={saved}
                onClick={() => saved ? removeStock(symbol) : addStock(symbol)}>
                <Star className={cn(saved && 'fill-warning text-warning')} size={17} />
              </button>
              <Dialog.Close className="icon-button" aria-label="Close chart"><X size={18} /></Dialog.Close>
            </div>
          </div>
          <div className="space-y-4 p-4 sm:px-6">
            {context}
            {error && data && <p role="alert" className="text-sm text-warning">Refresh failed. Showing the last available chart.</p>}
            {data ? <SetupDetails setup={data} rank={current} /> : error ?
              <DataError error={error} retry={() => mutate()} /> : <Skeleton className="h-96" aria-label="Loading chart" role="status" />}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 sm:px-6">
            {symbol.endsWith('.NS') && (
              <Link className="inline-flex items-center gap-1 text-sm font-medium text-primary" href={`/intraday?symbol=${encodeURIComponent(symbol)}`}>
                Intraday &amp; options <ArrowUpRight size={15} />
              </Link>
            )}
            <Link className="inline-flex items-center gap-1 text-sm font-medium text-primary" href="/forecast" onClick={() => selectSymbol(symbol)}>
              Forecast <ArrowUpRight size={15} />
            </Link>
            <Link className="primary-button" href={`/journal?symbol=${encodeURIComponent(symbol)}`}><BookOpenText size={16} />Log trade</Link>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
