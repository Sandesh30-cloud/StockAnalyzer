'use client'

import { useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Minus, TrendingDown, TrendingUp } from 'lucide-react'
import { changeColor, formatQuote } from '@/features/market/quotes'
import { percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'
import { wideGap } from './scenarios'
import { clock, shortSymbol, type Direction, type Rank } from './types'

const sides = {
  bullish: { title: 'Bullish', icon: TrendingUp, tone: 'text-success', bg: 'bg-success/10', fill: 'bg-success' },
  bearish: { title: 'Bearish', icon: TrendingDown, tone: 'text-destructive', bg: 'bg-destructive/10', fill: 'bg-destructive' },
  choppy: { title: 'Choppy', icon: Minus, tone: 'text-muted-foreground', bg: 'bg-muted', fill: 'bg-muted-foreground' },
}

function RankDelta({ delta }: { delta?: number }) {
  if (!delta) return null
  const Icon = delta > 0 ? ArrowUp : ArrowDown
  return (
    <span title={`Moved ${delta > 0 ? 'up' : 'down'} ${Math.abs(delta)} places since the last scan`}
      className={cn('inline-flex items-center justify-center text-[10px]', delta > 0 ? 'text-success' : 'text-destructive')}>
      <Icon size={10} />{Math.abs(delta)}
    </span>
  )
}

interface Props {
  side: Direction
  rows: Rank[]
  previous: Rank[]
  select: (symbol: string) => void
  expanded?: boolean
}

export function Rankings({ side, rows, previous, select, expanded = true }: Props) {
  const { title, icon: Icon, tone, bg, fill } = sides[side]
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState(expanded)
  const oldRanks = new Map(previous.map((row, index) => [row.symbol, index]))
  const showing = all ? rows : rows.slice(0, 20)
  const grid = 'grid grid-cols-[minmax(0,1fr)_minmax(70px,auto)_60px] items-center gap-x-2 px-3 @min-[390px]:grid-cols-[24px_minmax(0,1fr)_98px_72px] @min-[390px]:px-4 @min-[520px]:grid-cols-[24px_minmax(0,1fr)_110px_100px_72px]'
  const Toggle = open ? ChevronUp : ChevronDown
  return (
    <section aria-label={title + ' board'} className="panel @container self-start overflow-hidden">
      <button aria-expanded={open} className="flex w-full items-center gap-2.5 px-4 py-3.5 text-left hover:bg-muted/25" onClick={() => setOpen(!open)}>
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', bg, tone)}><Icon size={18} /></span>
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <span className={cn('rounded-md px-2 py-0.5 text-xs font-medium', bg, tone)}>{rows.length}</span>
        <span className="ml-auto text-xs text-muted-foreground">{!all && rows.length > 20 ? 'Top 20' : ''}</span>
        <Toggle size={16} className="text-muted-foreground" />
      </button>
      {open && (!rows.length ?
        <p className="border-t p-6 text-center text-sm text-muted-foreground">No {side} matches.</p> :
        <>
          <div aria-hidden className={cn(grid, 'border-y bg-muted/40 py-2 text-right text-[11px] font-medium text-muted-foreground')}>
            <span className="hidden text-center @min-[390px]:block">#</span>
            <span className="text-left">Symbol</span><span className="hidden @min-[520px]:block">Active block</span>
            <span>Price / Day</span><span>Strength</span>
          </div>
          <ol className="divide-y">
            {showing.map((row, i) => {
              const old = oldRanks.get(row.symbol)
              const quote = (n: number) => formatQuote(row.symbol, n)
              const zone = row.block
              return (
                <li key={row.symbol}>
                  <button aria-label={`Open ${row.symbol} chart`} onClick={() => select(row.symbol)}
                    className={cn(grid, 'w-full py-3 text-right text-[13px] transition-colors hover:bg-accent/60 focus-visible:-outline-offset-2')}>
                    <span className="hidden flex-col items-center text-xs text-muted-foreground @min-[390px]:flex">
                      {i + 1}{side !== 'choppy' && old != null && <RankDelta delta={old - i} />}
                    </span>
                    <span className="min-w-0 text-left">
                      <span className="block truncate font-semibold" title={row.name}>{shortSymbol(row.symbol)}</span>
                      <span className={cn('mt-0.5 block truncate text-[11px] text-muted-foreground', row.status === 'stale' && 'text-warning')}>
                        {row.status === 'stale' ? 'Delayed · ' + clock(row.through, row.timeZone, false) :
                          (wideGap(row) ? 'Wide gap · ' : row.sweep ? (row.sweep.side === 'low' ? 'Low swept · ' : 'High swept · ') : '') + row.sector}
                      </span>
                    </span>
                    <span className="hidden @min-[520px]:block">
                      {zone ? <>
                        <span className={cn('block text-xs font-medium first-letter:uppercase', sides[zone.direction].tone)}>{zone.direction}</span>
                        <span className="mt-0.5 block text-[11px] text-muted-foreground">{quote(zone.low)}–{quote(zone.high)}</span>
                      </> : '—'}
                    </span>
                    <span className="font-medium">
                      {formatQuote(row.symbol, row.price, row.currencySymbol)}
                      <span className={cn('mt-0.5 block text-xs', changeColor(row.changePct))}>{percent(row.changePct)}</span>
                    </span>
                    <span className={cn('justify-self-end font-semibold', tone)}>
                      {row.strength.toFixed(2)}×
                      <span className="mt-1.5 block h-1 w-12 overflow-hidden rounded-full bg-muted @min-[390px]:w-14">
                        <span className={cn('block h-full rounded-full', fill)} style={{ width: Math.min(100, row.strength * 50) + '%' }} />
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
          {rows.length > 20 && <button className="w-full border-t p-3 text-xs font-medium text-primary hover:bg-accent/50" onClick={() => setAll(!all)}>
            {all ? 'Show top 20' : `Show all ${rows.length} ${side} stocks`}
          </button>}
        </>
      )}
    </section>
  )
}
