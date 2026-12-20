'use client'

import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { formatQuote } from '@/features/market/quotes'
import type { Setup } from './types'

const height = 276
const baseline = height - 24
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 })
const layers = {
  block: 'Order block',
  history: 'History',
  support: 'Support',
  resistance: 'Resistance',
  targets: 'Liquidity',
  vwap: 'VWAP',
  opening: 'Opening range',
  retest: 'First retest',
  sweep: 'Sweep',
}
type Layer = keyof typeof layers

function localClock(timeZone: string) {
  const options: Intl.DateTimeFormatOptions = { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
  return {
    tick: new Intl.DateTimeFormat('en-GB', options),
    date: new Intl.DateTimeFormat('en-GB', { ...options, day: 'numeric', month: 'short', timeZoneName: 'short' }),
  }
}

type ChartProps = { setup: Setup; opening?: { high: number; low: number; through: number } | null }

export function BlockChart({ setup, opening }: ChartProps) {
  if (!setup.bars.length) return <p className="py-12 text-center text-sm text-muted-foreground">No completed candles yet.</p>
  return <Candles key={setup.symbol} setup={setup} opening={opening} />
}

function Candles({ setup, opening }: ChartProps) {
  const { bars, symbol, block, blocks, sweep, support, resistance, volumeKind, targets, vwap } = setup
  const svg = useRef<SVGSVGElement>(null)
  const [width, setWidth] = useState(640)
  const [cursor, setCursor] = useState<number | null>(null)
  const [hidden, setHidden] = useState<Partial<Record<Layer, boolean>>>({})
  const clock = useMemo(() => localClock(setup.timeZone), [setup.timeZone])
  useEffect(() => {
    const node = svg.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(160, Math.floor(entry.contentRect.width))))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const last = bars.length - 1
  // Keep the same candle under inspection as new bars arrive.
  const index = bars.findIndex(bar => bar.time === cursor)
  const current = index < 0 ? last : index
  const bar = bars[current]
  const time = clock.date.format(bar.time * 1000)
  const maxVolume = Math.max(...bars.map(b => b.volume ?? 0))
  const volumeLabel = volumeKind === 'ticks' ? 'Ticks' : 'Vol'
  const history = (blocks ?? []).filter(b => b.time !== block?.time && b.time <= bars[last].time &&
    (b.invalidatedAt == null || b.invalidatedAt >= bars[0].time))
  const firstAfterOpen = opening ? bars.findIndex(b => b.time >= opening.through) : -1
  const rangeLevels = !hidden.opening && opening && firstAfterOpen >= 0 ? [opening.low, opening.high] : []
  const levels = [support, resistance, sweep?.level, block?.low, block?.high, hidden.vwap ? null : vwap, ...rangeLevels, ...history.flatMap(b => [b.low, b.high])]
    .filter((level): level is number => level != null)
  const low = Math.min(...bars.map(b => b.low), ...levels)
  const high = Math.max(...bars.map(b => b.high), ...levels)
  const range = high - low || Math.abs(high) * 0.001 || 0.01
  const digits = Math.min(8, Math.max(formatQuote(symbol, high).split('.')[1]?.length ?? 2, Math.ceil(-Math.log10(range / 4))))
  const quote = new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format
  const priceTicks = Array.from({ length: 5 }, (_, i) => (high + low) / 2 + (i - 2) * range / 4)
  const axisWidth = Math.max(53, ...priceTicks.map(v => quote(v).length * 7 + 14))
  const right = width - axisWidth
  const step = (right - 16) / bars.length
  const body = Math.max(1, Math.min(12, step * 0.68))
  const x = (i: number) => 5 + step * (i + 0.5)
  const priceHeight = maxVolume ? baseline - 71 : baseline - 30
  const y = (price: number) => 15 + priceHeight * (0.5 + ((high + low) / 2 - price) / range)
  const tickCount = Math.min(bars.length, Math.max(2, Math.floor(right / 72) + 1))
  const times = Array.from({ length: tickCount }, (_, i) => Math.round(last * i / Math.max(1, tickCount - 1)))
  const timeX = (i: number) => Math.max(21, Math.min(right - 16, x(i)))
  const sweepIndex = bars.findIndex(b => b.time === sweep?.time)
  const retestIndex = bars.findIndex(b => b.time === block?.retestedAt)
  const available = { block, history: history.length, support, resistance, sweep: sweepIndex >= 0, vwap, targets: targets.length, retest: retestIndex >= 0, opening: firstAfterOpen >= 0 }

  function zone(b: NonNullable<Setup['block']>, until?: number | null) {
    const old = until !== undefined
    const start = Math.max(1, x(bars.findIndex(bar => bar.time >= b.time)) - step / 2)
    const end = until == null ? -1 : bars.findIndex(bar => bar.time >= until)
    const fill = old ? 'var(--muted-foreground)' : 'var(--primary)'
    return (
      <rect key={b.time} x={start} y={y(b.high)} width={(end < 0 ? right : x(end)) - start}
        height={Math.max(1, y(b.low) - y(b.high))} rx={2}
        fill={fill} fillOpacity={old ? 0.065 : 0.17} stroke={fill} strokeOpacity={old ? 0.45 : 0.85}
        strokeDasharray={old ? '3 3' : undefined} />
    )
  }

  function inspect(event: PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    const pointerX = (event.clientX - bounds.left) * width / bounds.width
    const i = Math.floor((pointerX - 5) / step)
    setCursor(bars[Math.max(0, Math.min(last, i))].time)
  }

  const prices = [
    ['Open', quote(bar.open)], ['High', quote(bar.high)], ['Low', quote(bar.low)], ['Close', quote(bar.close)],
  ]
  const narrow = width < axisWidth * 4 + 280
  const stacked = width < axisWidth * 4 + 58
  return (
    <div className="min-w-0 space-y-2">
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs font-medium ${narrow ? 'justify-between' : ''}`}>
        <span className="text-muted-foreground">{time}</span>
        <div className={narrow ? 'order-last flex w-full justify-between' : 'flex gap-3'}>
          {prices.map(([label, value]) => (
            <span key={label} className={stacked ? 'flex flex-col' : 'flex gap-1'}>
              <span className="text-muted-foreground">{stacked ? label : label[0]}</span>
              {value}
            </span>
          ))}
        </div>
        {maxVolume > 0 && (
          <span><span className="text-muted-foreground">{volumeLabel}</span> {bar.volume == null ? '—' : compact.format(bar.volume)}</span>
        )}
      </div>
      <svg ref={svg} viewBox={`0 0 ${width} ${height}`} width="100%" height={height} fontSize={11}
        className="block cursor-crosshair touch-pan-y rounded-sm select-none focus-visible:outline-2 focus-visible:outline-ring"
        tabIndex={0} role="slider" aria-label={`${symbol} candle. Use arrow keys to inspect prices.`}
        aria-valuemin={1} aria-valuemax={bars.length} aria-valuenow={current + 1}
        aria-valuetext={`${time}, ${prices.map(p => p.join(' ')).join(', ')}${bar.volume == null ? '' : ', ' + volumeLabel + ' ' + bar.volume}`}
        onPointerMove={inspect} onPointerDown={inspect}
        onPointerLeave={event => { if (event.pointerType !== 'touch') setCursor(null) }}
        onPointerCancel={() => setCursor(null)} onBlur={() => setCursor(null)}
        onKeyDown={event => {
          switch (event.key) {
            case 'ArrowLeft': case 'ArrowDown': setCursor(bars[Math.max(0, current - 1)].time); break
            case 'ArrowRight': case 'ArrowUp': setCursor(bars[Math.min(last, current + 1)].time); break
            case 'Home': setCursor(bars[0].time); break
            case 'End': setCursor(bars[last].time); break
            case 'Escape': setCursor(null); break
            default: return
          }
          event.preventDefault()
        }}>
        <g fill="var(--muted-foreground)">
          {priceTicks.map((price, i) => (
            <g key={i} transform={`translate(0 ${y(price)})`}>
              <line x2={right} stroke="var(--border)" strokeOpacity={0.7} />
              {Math.abs(y(price) - y(bar.close)) > 18 &&
                <text x={width - 6} y={4} textAnchor="end">{quote(price)}</text>}
            </g>
          ))}
          {times.map(i => (
            <g key={i}>
              <line x1={x(i)} x2={x(i)} y1={5} y2={baseline} stroke="var(--border)" strokeOpacity={0.48} />
              {(index < 0 || Math.abs(timeX(i) - timeX(index)) > 46) &&
                <text x={timeX(i)} y={height - 6} textAnchor="middle">{clock.tick.format(bars[i].time * 1000)}</text>}
            </g>
          ))}
        </g>
        {!hidden.history && history.map(b => zone(b, b.invalidatedAt))}
        {!hidden.block && block && zone(block)}
        {rangeLevels.map((price, i) => (
          <line key={i} x1={x(firstAfterOpen) - step / 2} x2={right} y1={y(price)} y2={y(price)}
            stroke="var(--chart-3)" strokeDasharray="6 3 1 3" opacity={0.9} />
        ))}
        {!hidden.support && support != null &&
          <line x2={right} y1={y(support)} y2={y(support)} stroke="var(--success)" strokeDasharray="5 4" />}
        {!hidden.resistance && resistance != null &&
          <line x2={right} y1={y(resistance)} y2={y(resistance)} stroke="var(--destructive)" strokeDasharray="5 4" />}
        {!hidden.vwap && vwap != null &&
          <line x2={right} y1={y(vwap)} y2={y(vwap)} stroke="var(--chart-4)" strokeDasharray="8 4" />}
        {!hidden.targets && targets.map((target, i) => (
          <g key={target.time} transform={`translate(0 ${y(target.level)})`}>
            <line x1={x(bars.findIndex(point => point.time === target.time))} x2={right} stroke="var(--warning)" strokeDasharray="2 3" strokeWidth={1.5} />
            <circle cx={right - 4} r={3} fill="var(--warning)"><title>Liquidity {i + 1} · {quote(target.level)}</title></circle>
          </g>
        ))}
        {bars.map((b, i) => {
          const color = b.close >= b.open ? 'var(--success)' : 'var(--destructive)'
          const volume = maxVolume ? (b.volume ?? 0) * 37 / maxVolume : 0
          return (
            <g key={b.time} transform={`translate(${x(i)} 0)`} fill={color}>
              <line y1={y(b.high)} y2={y(b.low)} stroke={color} />
              <rect x={-body / 2} y={Math.min(y(b.open), y(b.close))} width={body}
                height={Math.max(1.2, Math.abs(y(b.close) - y(b.open)))} rx={Math.min(1, body * 0.12)} />
              {volume > 0 && <rect x={-body / 2} y={baseline - volume} width={body} height={volume} opacity={i === index ? 0.9 : 0.42} />}
            </g>
          )
        })}
        {!hidden.sweep && sweep && sweepIndex >= 0 && (
          <g transform={`translate(${x(sweepIndex)} ${y(sweep.level)})`}>
            <line x1={-Math.min(x(sweepIndex), Math.max(32, step * 7))} stroke="var(--warning)" strokeDasharray="3 2" strokeWidth={1.5} />
            <path d="M0 -5 L5 0 L0 5 L-5 0Z" fill="var(--warning)" stroke="var(--card)" />
          </g>
        )}
        {!hidden.retest && retestIndex >= 0 && block && (
          <g transform={`translate(${x(retestIndex)} ${y(Math.max(block.low, Math.min(block.high, block.direction === 'bullish' ? bars[retestIndex].low : bars[retestIndex].high)))})`}>
            <circle r={5} stroke="var(--primary)" fill="var(--card)" strokeWidth={2} />
            <circle r={2} fill="var(--primary)" />
          </g>
        )}
        {index >= 0 && (
          <g>
            <line x1={x(index)} x2={x(index)} y2={baseline} stroke="var(--primary)" strokeDasharray="3 3" />
            <rect x={timeX(index) - 21} y={baseline + 4} width={42} height={20} rx={4} fill="var(--primary)" />
            <text x={timeX(index)} y={height - 6} textAnchor="middle" fill="var(--primary-foreground)">{clock.tick.format(bar.time * 1000)}</text>
            <circle cx={x(index)} cy={y(bar.close)} r={4} fill="var(--primary)" stroke="var(--card)" />
          </g>
        )}
        <g transform={`translate(0 ${y(bar.close)})`}>
          <line x2={right} stroke="var(--primary)" strokeOpacity={0.76} strokeDasharray="3 3" />
          <rect x={right + 1} y={-10} width={axisWidth - 1} height={20} rx={4} fill="var(--primary)" />
          <text x={width - 6} y={4} textAnchor="end" fontWeight={600} fill="var(--primary-foreground)">{quote(bar.close)}</text>
        </g>
      </svg>
      <div role="group" aria-label="Chart overlays" className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
        {(Object.keys(layers) as Layer[]).map(key => available[key] ? (
          <button key={key} type="button" aria-pressed={!hidden[key]} onClick={() => setHidden(v => ({ ...v, [key]: !v[key] }))}
            className="flex min-h-8 items-center gap-1.5 rounded-xs font-medium hover:text-foreground aria-[pressed=false]:line-through aria-[pressed=false]:opacity-60">
            {key === 'block' && <span className="h-2.5 w-4 rounded-xs border border-primary bg-primary/20" />}
            {key === 'history' && <span className="h-2.5 w-4 rounded-xs border border-dashed border-muted-foreground bg-muted" />}
            {key === 'support' && <span className="w-4 border-t-2 border-dashed border-success" />}
            {key === 'resistance' && <span className="w-4 border-t-2 border-dashed border-destructive" />}
            {key === 'targets' && <span className="w-4 border-t-2 border-dotted border-warning" />}
            {key === 'retest' && <span className="size-2.5 rounded-full border-2 border-primary" />}
            {key === 'vwap' && <span className="w-4 border-t-2 border-dashed border-chart-4" />}
            {key === 'opening' && <span className="w-4 border-t-2 border-dashed border-chart-3" />}
            {key === 'sweep' && <span className="mx-0.5 size-2 rotate-45 bg-warning" />}
            {key === 'sweep' ? (sweep?.side === 'high' ? 'High sweep' : 'Low sweep') :
              key === 'vwap' && volumeKind === 'ticks' ? 'Tick-weighted price' : layers[key]}
          </button>
        ) : null)}
      </div>
    </div>
  )
}
