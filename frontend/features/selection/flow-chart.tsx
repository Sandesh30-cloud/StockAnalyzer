'use client'

import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { percent } from '@/lib/format/currency'
import { clock, shortSymbol } from '../order-blocks/types'
import { connectorPath, tileRoutes } from './connectors'
import { pricePath } from './selection'
import type { FlowRow, SelectionProps } from './types'
import styles from './selection.module.css'

const up = 'var(--success)'
const down = 'var(--destructive)'
const neutral = 'var(--muted-foreground)'
const top = 12
const left = 10

function geometry(rows: FlowRow[], width: number, height: number) {
  const data = rows.filter(row => row.path.length > 1).map(row => ({
    row, start: row.path[0][0], move: row.path[row.path.length - 1][1],
  })).sort((a, b) => b.move - a.move || a.row.symbol.localeCompare(b.row.symbol))
  const duration = Math.max(60, ...data.map(({ row, start }) => row.path[row.path.length - 1][0] - start))
  const sharedOpen = data.every(d => d.start === data[0].start && d.row.timeZone === data[0].row.timeZone)
  const bottom = height - 24
  const end = Math.round(width * 0.76)
  const ladder = Math.round(width * 0.91)
  const small = width < 360 || height < 360
  let high = 0.05, low = 0.05
  for (const { row } of data) {
    for (const [, value] of row.path) {
      high = Math.max(high, value)
      low = Math.max(low, -value)
    }
  }
  // One linear scale for every return. Leave some room on the quieter side.
  high = Math.max(high, low * 0.22)
  low = Math.max(low, high * 0.22)
  const x = (seconds: number) => left + (end - left) * seconds / duration
  const y = (value: number) => top + (bottom - top) * (high - value) / (high + low)
  const zero = y(0)
  const lines = data.map(({ row, start, move }) => {
    const points = row.path.map(([time, value]) => ({ x: x(time - start), y: y(value), time, value }))
    const d = pricePath(points)
    const color = move > 0 ? up : move < 0 ? down : neutral
    const bar = Math.max(2, Math.abs(move) / Math.max(high, low) * (ladder - end - 2))
    return { row, d, color, bar, points, last: points[points.length - 1], move }
  })

  // Stagger the text only. The thin leader still lands on the actual return.
  const labelWidth = Math.min(124, Math.max(86, width * 0.285))
  const spacing = small ? 15 : 19
  const labels = [1, -1].flatMap(sign => {
    const section = sign === 1 ? zero - top : bottom - zero
    const count = Math.min(6, Math.floor((section - 3) / spacing))
    const choices = lines.filter(line => sign * line.move > 0)
    if (sign === -1) choices.reverse()
    let used = -spacing
    return choices.slice(0, count).map((line, i, chosen) => {
      const distance = sign === 1 ? line.last.y - top : bottom - line.last.y
      used = Math.max(used + spacing, Math.min(distance, section - spacing * (chosen.length - i)))
      return { line, labelY: sign === 1 ? top + used : bottom - used }
    })
  })

  const division = Math.max(1, Math.min(Math.floor(duration / 300), small ? 3 : 5))
  const times = Array.from({ length: division + 1 }, (_, i) => {
    const elapsed = i === division ? duration : Math.round(i * duration / division / 300) * 300
    const tick = sharedOpen && data.length
      ? clock(data[0].start + elapsed, data[0].row.timeZone, false)
      : `+${elapsed / 60}m`
    return { tick, x: x(elapsed) }
  })
  const step = (high + low) * 55 / (bottom - top)
  const power = 10 ** Math.floor(Math.log10(step))
  const interval = ([1, 2, 5, 10].find(n => n * power >= step) ?? 10) * power
  const levels = []
  for (let i = Math.ceil(-low / interval); i <= Math.floor(high / interval); i++) {
    if (i) levels.push({ y: y(i * interval), text: Number((i * interval).toPrecision(3)) + '%' })
  }
  return { bottom, end, ladder, zero, lines, times, labels, labelWidth, levels, small }
}

type Line = ReturnType<typeof geometry>['lines'][number]
type Cursor = { symbol: string; time: number }

function useChartLayout(bullish: FlowRow[], bearish: FlowRow[]) {
  const host = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState({ width: 460, height: 600, routes: [] as ReturnType<typeof tileRoutes> })
  // Read positions after React commits the new ranking. A ticker can switch
  // sides or slots even when neither the board nor the chart changes size.
  useLayoutEffect(() => {
    const plot = host.current
    const desk = plot?.closest('.' + styles.desk)
    if (!plot || !desk) return
    const matrices = Array.from(desk.querySelectorAll('.' + styles.matrix))
    const measure = () => {
      const origin = plot.getBoundingClientRect()
      if (!origin.width || !origin.height) return
      const routes = matrices.flatMap(matrix => {
        const bounds = matrix.getBoundingClientRect()
        if (bounds.left < origin.right) return [] // Stacked layout.
        const columns = Array.from(matrix.querySelectorAll('.' + styles.column), column =>
          Array.from(column.querySelectorAll<HTMLElement>('[data-flow-tile]'), tile => {
            const box = tile.getBoundingClientRect()
            return {
              symbol: tile.dataset.flowTile!, left: box.left - origin.left, right: box.right - origin.left,
              top: box.top - origin.top, bottom: box.bottom - origin.top,
            }
          }))
        return tileRoutes(columns, bounds.top - origin.top, bounds.bottom - origin.top)
      })
      setLayout({ width: origin.width, height: origin.height, routes })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(plot)
    matrices.forEach(matrix => observer.observe(matrix))
    return () => observer.disconnect()
  }, [bullish, bearish])
  return { host, ...layout }
}

export function FlowChart({ rows, bullish, bearish, highlight, onHighlight, onSelect }: SelectionProps & {
  bullish: FlowRow[]; bearish: FlowRow[]
}) {
  const { host, width, height, routes } = useChartLayout(bullish, bearish)
  const [cursor, setCursor] = useState<Cursor | null>(null)
  const { bottom, end, ladder, zero, lines, labels, labelWidth, times, levels, small } =
    useMemo(() => geometry(rows, width, height), [rows, width, height])
  const links = useMemo(() => {
    const bySymbol = new Map(lines.map(line => [line.row.symbol, line]))
    return routes.flatMap(({ symbol, target, via }) => {
      const line = bySymbol.get(symbol)
      if (!line) return []
      const d = connectorPath({ x: end + line.bar, y: line.last.y }, via)
      return [{ line, d, target }]
    })
  }, [lines, routes, end])
  const index = lines.findIndex(l => l.row.symbol === (cursor?.symbol || highlight))
  const active = lines[index]
  const point = active?.points.find(p => p.time === cursor?.time) ?? active?.last
  const opacity = lines.length > 100 ? 0.28 : lines.length > 30 ? 0.43 : 0.76
  const labelSize = small ? 8.6 : 10

  function inspect(line?: Line, time?: number) {
    const symbol = line?.row.symbol ?? ''
    const stamp = time ?? line?.last.time
    if (symbol !== highlight) onHighlight(symbol)
    if (cursor?.symbol !== symbol || cursor?.time !== stamp) {
      setCursor(symbol && stamp != null ? { symbol, time: stamp } : null)
    }
  }

  function pick(event: MouseEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    const px = (event.clientX - bounds.left) * width / bounds.width
    const py = (event.clientY - bounds.top) * height / bounds.height
    const named = (event.target as Element).closest('[data-symbol]')?.getAttribute('data-symbol')
    if (named) return { line: lines.find(l => l.row.symbol === named) }
    let result: { line?: Line; time?: number } = {}
    let best = 13
    for (const line of lines) {
      const points = line.points
      if (px > end) {
        const distance = Math.hypot(py - line.last.y, Math.max(0, px - end - line.bar))
        if (distance < best) {
          result = { line }
          best = distance
        }
        continue
      }
      if (px > line.last.x + 3) continue
      let lo = 0, hi = points.length - 1
      while (lo + 1 < hi) {
        const mid = Math.floor((lo + hi) / 2)
        if (points[mid].x < px) lo = mid
        else hi = mid
      }
      const a = points[lo], b = points[hi]
      if (b.time - a.time > 300) {
        for (const sample of [a, b]) {
          const distance = Math.hypot(px - sample.x, py - sample.y)
          if (distance < best) {
            best = distance
            result = { line, time: sample.time }
          }
        }
        continue
      }
      const fraction = Math.max(0, Math.min(1, (px - a.x) / (b.x - a.x)))
      const distance = Math.abs(py - a.y - fraction * (b.y - a.y))
      if (distance < best) {
        best = distance
        // Hit-test the segment, then report a real sample, never an interpolated price.
        result = { line, time: fraction < 0.5 ? a.time : b.time }
      }
    }
    return result
  }

  return (
    <div ref={host} className="relative z-[1] h-full min-w-0">
      {!lines.length ? (
        <div className="grid h-full place-items-center px-4 text-center text-xs text-muted-foreground">
          No eligible paths yet. Check quote times or widen your filter.
        </div>
      ) : (
        <svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} role="slider" tabIndex={0}
          aria-label="Returns since open. Browse symbols with up and down, times with left and right, Enter to open the chart."
          aria-valuemin={1} aria-valuemax={lines.length} aria-valuenow={Math.max(1, index + 1)}
          aria-valuetext={active ? `${active.row.symbol}, ${percent(point.value)} at ${clock(point.time, active.row.timeZone)}` : undefined}
          className={`${styles.plot} block touch-pan-y font-mono select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring`}
          style={{ cursor: cursor ? 'pointer' : 'crosshair' }}
          onPointerMove={event => { const hit = pick(event); inspect(hit.line, hit.time) }}
          onPointerLeave={() => inspect()} onPointerCancel={() => inspect()}
          onFocus={() => inspect(active ?? lines[0])} onBlur={() => inspect()}
          onClick={event => { const hit = pick(event); if (hit.line) onSelect(hit.line.row.symbol) }}
          onKeyDown={event => {
            const line = active ?? lines[0]
            const at = active ? line.points.indexOf(point) : 0
            switch (event.key) {
              case 'ArrowDown': inspect(lines[Math.min(index + 1, lines.length - 1)]); break
              case 'ArrowUp': inspect(lines[Math.max(0, index - 1)]); break
              case 'ArrowRight': inspect(line, line.points[Math.min(at + 1, line.points.length - 1)].time); break
              case 'ArrowLeft': inspect(line, line.points[Math.max(0, at - 1)].time); break
              case 'Home': inspect(line, line.points[0].time); break
              case 'End': inspect(line); break
              case 'Enter': case ' ': onSelect(line.row.symbol); break
              case 'Escape': inspect(); break
              default: return
            }
            event.preventDefault()
          }}>
          <g fontSize={small ? 9 : 10} fill={neutral}>
            {times.map(({ tick, x }, i) => (
              <g key={x}>
                <line x1={x} y1={top} x2={x} y2={bottom} stroke="var(--border)" strokeDasharray="2 4" />
                <text x={x} y={height - 6} textAnchor={i ? 'middle' : 'start'}>{tick}</text>
              </g>
            ))}
            {levels.map(level => (
              <line key={level.text} x1={left} x2={ladder} y1={level.y} y2={level.y} stroke="var(--border)" opacity={0.75} />
            ))}
            <line x1={4} y1={top} x2={4} y2={zero} stroke={up} strokeWidth={2} />
            <line x1={4} y1={zero} x2={4} y2={bottom} stroke={down} strokeWidth={2} />
            <line x1={left} x2={ladder} y1={zero} y2={zero} stroke="var(--foreground)" opacity={0.6} />
          </g>
          <rect x={end} width={ladder - end} y={top} height={zero - top} fill={up} opacity={0.06} />
          <rect x={end} width={ladder - end} y={zero} height={bottom - zero} fill={down} opacity={0.06} />
          <line x1={end} y1={top} x2={end} y2={bottom} stroke="var(--foreground)" opacity={0.65} />
          <g fill="none" strokeLinejoin="round" strokeLinecap="round" opacity={active ? 0.32 : 1}>
            {lines.map(line => (
              <g key={line.row.symbol} stroke={line.color}>
                <path d={line.d} strokeWidth={lines.length > 60 ? 0.85 : 1.2} opacity={opacity} />
                <line x1={end} x2={end + line.bar} y1={line.last.y} y2={line.last.y} strokeWidth={1.2} opacity={0.7} />
              </g>
            ))}
          </g>
          <g className={styles.connections} fill="none" strokeLinecap="round">
            {links.map(({ line, d, target }) => (
              <g key={line.row.symbol} data-symbol={line.row.symbol} opacity={active && line !== active ? 0.12 : 1}>
                {line.last.x < end && <line x1={line.last.x} x2={end} y1={line.last.y} y2={line.last.y}
                  stroke={line.color} strokeDasharray="2 3" opacity={line === active ? 1 : 0.45} />}
                <path d={d} stroke={line.color} strokeWidth={line === active ? 2 : 1} opacity={line === active ? 1 : 0.47} />
                <circle cx={target.x} cy={target.y} r={line === active ? 3.5 : 2.2} fill={line.color}
                  stroke="var(--background)" strokeWidth={1} pointerEvents="none" />
              </g>
            ))}
          </g>
          <g fontSize={small ? 9 : 10} fill={neutral} stroke="var(--card)" strokeWidth={3}
            paintOrder="stroke" textAnchor="end" pointerEvents="none">
            {levels.map(level => <text key={level.text} x={width - 2} y={level.y + 3}>{level.text}</text>)}
            <text x={width - 2} y={zero + 3}>0%</text>
          </g>
          {active && (
            <g pointerEvents="none" strokeLinecap="round">
              <path d={active.d} stroke={active.color} strokeWidth={5} opacity={0.23} fill="none" />
              <path d={active.d} stroke="var(--foreground)" strokeWidth={1.5} strokeLinejoin="round" fill="none" />
              <line x1={end} x2={end + active.bar} y1={active.last.y} y2={active.last.y} stroke={active.color} strokeWidth={2.4} />
              <line x1={point.x} x2={point.x} y1={top} y2={bottom} stroke="var(--foreground)" opacity={0.45} strokeDasharray="3 3" />
              <circle cx={point.x} cy={point.y} r={3.5} stroke="var(--foreground)" fill={active.color} />
            </g>
          )}
          {labels.map(({ line, labelY }) => {
            const name = shortSymbol(line.row.symbol)
            const max = Math.floor(labelWidth / (labelSize * 0.61)) - 8
            return (
              <g key={line.row.symbol} data-symbol={line.row.symbol} opacity={!active || active === line ? 1 : 0.38}>
                <path d={`M${left + labelWidth} ${labelY} L${end} ${line.last.y}`} stroke={line.color} strokeOpacity={0.35} strokeDasharray="2 3" pointerEvents="none" />
                <rect x={left} y={labelY - labelSize / 2 - 2} rx={2} width={labelWidth} height={labelSize + 4} fill="var(--card)" fillOpacity={0.88} />
                <g fontSize={labelSize} fontWeight={500}>
                  <text x={left + 2} y={labelY + labelSize / 3} fill="var(--foreground)">{name.length > max ? name.slice(0, max - 1) + '…' : name}</text>
                  <text x={left + labelWidth - 2} y={labelY + labelSize / 3} textAnchor="end" fill={line.color}>{percent(line.move)}</text>
                </g>
              </g>
            )
          })}
        </svg>
      )}
      {active && (
        <div role="tooltip" className="pointer-events-none absolute z-10 max-w-full rounded-md border bg-popover/95 p-2 text-xs shadow-md"
          style={{ [point.x > width / 2 ? 'right' : 'left']: 10, [point.y < height / 2 ? 'bottom' : 'top']: 24 }}>
          <div className="flex items-center justify-between gap-4 font-semibold">
            <span>{shortSymbol(active.row.symbol)}</span>
            <span style={{ color: point.value > 0 ? up : point.value < 0 ? down : neutral }}>{percent(point.value)}</span>
          </div>
          <p className="mt-1 text-[10px] text-muted-foreground">{clock(point.time, active.row.timeZone)} · From open</p>
        </div>
      )}
    </div>
  )
}
