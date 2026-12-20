'use client'

import { useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react'
import { ArrowDownRight, ArrowUpDown, ArrowUpRight, X } from 'lucide-react'
import { changeColor, formatQuote } from '@/features/market/quotes'
import { percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'
import { shortSymbol, type Rank } from './types'

interface MapProps {
  rows: Rank[]
  onSelect: (symbol: string) => void
  sector: string
  onSector: (value: string) => void
}

const height = 144
const middle = height / 2
const axis = 44
const ticks = [1, 0.5, 0, -0.5, -1]

function Scatter({ rows, onSelect, sector }: Omit<MapProps, 'onSector'>) {
  const svg = useRef<SVGSVGElement>(null)
  const id = useId()
  const [width, setWidth] = useState(600)
  const [symbol, setSymbol] = useState('')
  useEffect(() => {
    const node = svg.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(150, Math.floor(entry.contentRect.width))))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  // Keep the horizontal order stable when strengths change between scans.
  const sorted = useMemo(() => [...rows].sort((a, b) => a.symbol.localeCompare(b.symbol)), [rows])
  const peak = Math.max(0.5, ...rows.map(r => Math.abs(r.changePct)))
  const limit = peak <= 1 ? Math.ceil(peak * 2) / 2 : Math.ceil(peak)
  const y = (fraction: number) => middle - fraction * (middle - 10)
  const x = (index: number) => axis + 4 + (width - axis - 12) * (index + 0.5) / rows.length
  const radius = Math.min(5, Math.max(2.2, 2 * Math.sqrt((width - axis) / rows.length)))
  const active = sorted.findIndex(r => r.symbol === symbol)
  const row = sorted[active]
  const ink = (r: Rank) => r.changePct > 0 ? 'var(--success)' : r.changePct < 0 ? 'var(--destructive)' : 'var(--muted-foreground)'

  function nearest(event: MouseEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const px = (event.clientX - rect.left) * width / rect.width
    const py = (event.clientY - rect.top) * height / rect.height
    let best = 16
    let hit = ''
    sorted.forEach((r, i) => {
      const distance = Math.hypot(px - x(i), py - y(r.changePct / limit))
      if (distance < best) {
        best = distance
        hit = r.symbol
      }
    })
    return hit
  }

  return (
    <div className="relative">
      <svg ref={svg} width="100%" height={height} viewBox={`0 0 ${width} ${height}`}
        className={cn('block touch-pan-y rounded focus-visible:outline-2 focus-visible:outline-ring', row && 'cursor-pointer')}
        role="slider" tabIndex={0} aria-label="Move from previous close by ticker. Use arrow keys to explore and Enter to open a chart."
        aria-valuemin={1} aria-valuemax={rows.length} aria-valuenow={Math.max(1, active + 1)}
        aria-valuetext={row ? `${row.symbol}, ${percent(row.changePct)}, ${row.sector}` : undefined}
        onPointerMove={event => setSymbol(nearest(event))}
        onPointerLeave={() => setSymbol('')} onBlur={() => setSymbol('')}
        onFocus={() => setSymbol(current => current || sorted[0].symbol)}
        onClick={event => {
          const hit = nearest(event)
          if (hit) onSelect(hit)
        }}
        onKeyDown={event => {
          switch (event.key) {
            case 'ArrowRight': case 'ArrowUp': setSymbol(sorted[Math.min(rows.length - 1, active + 1)].symbol); break
            case 'ArrowLeft': case 'ArrowDown': setSymbol(sorted[Math.max(0, active - 1)].symbol); break
            case 'Home': setSymbol(sorted[0].symbol); break
            case 'End': setSymbol(sorted[rows.length - 1].symbol); break
            case 'Enter': case ' ': if (row) onSelect(row.symbol); break
            case 'Escape': setSymbol(''); break
            default: return
          }
          event.preventDefault()
        }}>
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="var(--success)" stopOpacity="0.08" />
            <stop offset="50%" stopColor="var(--card)" stopOpacity="0" />
            <stop offset="100%" stopColor="var(--destructive)" stopOpacity="0.08" />
          </linearGradient>
        </defs>
        <rect x={axis} y={4} width={width - axis} height={height - 8} rx={6} fill={`url(#${id})`} />
        {ticks.map(tick => (
          <g key={tick} transform={`translate(0 ${y(tick)})`}>
            <line x1={axis} x2={width} stroke={tick ? 'var(--border)' : 'var(--muted-foreground)'}
              strokeDasharray={tick ? '3 4' : undefined} opacity={tick ? 0.9 : 0.5} />
            <text x={axis - 8} y={4} fontSize={10.5} textAnchor="end" fill="var(--muted-foreground)">
              {tick > 0 ? '+' : ''}{tick * limit}%
            </text>
          </g>
        ))}
        {sorted.map((item, index) => (
          <g key={item.symbol} opacity={!sector || sector === item.sector || active === index ? 1 : 0.15}>
            {rows.length <= 35 && <line x1={x(index)} x2={x(index)} y1={middle} y2={y(item.changePct / limit)}
              stroke={ink(item)} strokeWidth={2} opacity={0.36} />}
            <circle cx={x(index)} cy={y(item.changePct / limit)} r={radius} fill={ink(item)}
              stroke="var(--card)" strokeWidth={0.7} />
          </g>
        ))}
        {row && <circle cx={x(active)} cy={y(row.changePct / limit)} r={radius + 2.5} stroke={ink(row)} strokeWidth={1.5} fill="none" />}
      </svg>
      {row && (
        <div role="tooltip" className="pointer-events-none absolute w-44 max-w-full space-y-1 rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg"
          style={{ left: Math.max(0, Math.min(width - 176, x(active) - 88)), [row.changePct > 0 ? 'bottom' : 'top']: 0 }}>
          <div className="flex items-center justify-between gap-2 font-semibold">
            <span className="truncate">{shortSymbol(row.symbol)}</span>
            <span className={changeColor(row.changePct)}>{percent(row.changePct)}</span>
          </div>
          <div className="flex justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="truncate">{row.sector}</span>
            <span>{formatQuote(row.symbol, row.price, row.currencySymbol)}</span>
          </div>
        </div>
      )}
    </div>
  )
}

function SectorFlow({ rows, sector, onSector }: Omit<MapProps, 'onSelect'>) {
  const [weakestFirst, setWeakestFirst] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const groups = new Map<string, number[]>()
  for (const row of rows) {
    if (!groups.has(row.sector)) groups.set(row.sector, [])
    groups.get(row.sector)!.push(row.changePct)
  }
  const sectors = Array.from(groups, ([name, moves]) => ({
    name, count: moves.length, mean: moves.reduce((sum, n) => sum + n, 0) / moves.length,
  })).sort((a, b) => weakestFirst ? a.mean - b.mean : b.mean - a.mean)
  const peak = Math.max(0.01, ...sectors.map(item => Math.abs(item.mean)))

  return (
    <section aria-label="Sector flow" className="panel flex flex-col gap-2 px-3 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h2 className="font-semibold tracking-tight">Sector flow</h2>
        {sector ? (
          <button type="button" className="flex items-center gap-1 rounded text-xs font-medium text-primary"
            onClick={() => onSector('')}>Show all <X size={13} /></button>
        ) : <button className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary"
          aria-label="Reverse sector ranking" aria-pressed={weakestFirst} onClick={() => {
            setWeakestFirst(value => !value)
            list.current?.scrollTo({ top: 0 })
          }}>
          {weakestFirst ? 'Laggards' : 'Leaders'} <ArrowUpDown size={13} />
        </button>}
      </div>
      <div ref={list} className="max-h-[185px] overflow-y-auto overscroll-contain"
        role="group" aria-label="Filter rankings by sector. Sectors ranked by equal-weight daily change.">
        {sectors.map(({ name, count, mean }) => (
          <button key={name} type="button" aria-pressed={sector === name} onClick={() => onSector(sector === name ? '' : name)}
            title={`${name} · ${count} symbol${count === 1 ? '' : 's'} · ${percent(mean)}`}
            className="grid h-[37px] w-full grid-cols-[1.7fr_1fr_3.6rem] items-center gap-2 rounded-lg px-1 text-xs hover:bg-muted focus-visible:-outline-offset-2 aria-pressed:bg-accent aria-pressed:text-accent-foreground">
            <span className="flex min-w-0 items-baseline gap-1.5 font-medium">
              <span className="truncate">{name}</span>
              <span className="text-[10px] font-normal text-muted-foreground">{count}</span>
            </span>
            <span className="relative flex h-4 items-center justify-center" aria-hidden>
              <span className="h-full w-px bg-muted-foreground/40" />
              <span className={cn('absolute h-1.5', mean > 0 ? 'left-1/2 rounded-r-full bg-chart-2' : 'right-1/2 rounded-l-full bg-chart-5')}
                style={{ width: `${50 * Math.abs(mean) / peak}%` }} />
            </span>
            <span className={cn('text-right font-medium', changeColor(mean))}>{percent(mean)}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function MarketMap({ rows, sector, onSector, onSelect }: MapProps) {
  if (!rows.length) return null
  const byMove = [...rows].sort((a, b) => b.changePct - a.changePct)
  const up = rows.filter(row => row.changePct > 0).length
  const down = rows.filter(row => row.changePct < 0).length
  const flat = rows.length - up - down
  const high = byMove[0]
  const low = byMove[byMove.length - 1]

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(284px,1fr)]">
      <section aria-label="Market X-ray" className="panel space-y-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h2 className="font-semibold tracking-tight">Market X-ray</h2>
          <div className="flex gap-3 text-xs font-medium">
            <span className="text-success">{up} up</span>
            <span className="text-muted-foreground">{flat} flat</span>
            <span className="text-destructive">{down} down</span>
          </div>
        </div>
        <div className="flex h-1.5 overflow-hidden rounded-full bg-muted-foreground/50" aria-hidden>
          <div className="bg-chart-2" style={{ width: `${up * 100 / rows.length}%` }} />
          <div className="ml-auto bg-chart-5" style={{ width: `${down * 100 / rows.length}%` }} />
        </div>
        <Scatter rows={rows} sector={sector} onSelect={onSelect} />
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
          {[high.changePct > 0 ? high : null, low.changePct < 0 ? low : null].map((row, i) => {
            if (!row) return null
            const Icon = i === 0 ? ArrowUpRight : ArrowDownRight
            return (
              <button key={row.symbol} type="button" onClick={() => onSelect(row.symbol)}
                className="inline-flex items-center gap-1 rounded font-medium hover:text-primary">
                <Icon size={14} className={changeColor(row.changePct)} />
                {shortSymbol(row.symbol)}
                <span className={changeColor(row.changePct)}>{percent(row.changePct)}</span>
              </button>
            )
          })}
          <span className="text-muted-foreground">Daily change · A–Z</span>
        </div>
      </section>
      <SectorFlow rows={rows} sector={sector} onSector={onSector} />
    </div>
  )
}
