'use client'

import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { percent } from '@/lib/format/currency'
import { clock, shortSymbol } from '../order-blocks/types'
import { columns, pricePath } from './selection'
import type { FlowRow, SelectionProps } from './types'

const up = 'var(--success)'
const down = 'var(--destructive)'
const neutral = 'var(--muted-foreground)'
const top = 12
const left = 10

function geometry(rows: FlowRow[], width: number, height: number, bullish: FlowRow[], bearish: FlowRow[]) {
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

  // Align with the nearest column, including when the board has fewer than 20 names.
  const panel = (height + 42 - 8) / 2
  const links = [bullish, bearish].flatMap((ranked, index) => {
    const first = columns(ranked)[0] ?? []
    return first.flatMap((row, i) => {
      const line = lines.find(l => l.row.symbol === row.symbol)
      if (!line) return []
      const from = end + line.bar
      const to = index * (panel + 8) + 32 - 41 + (panel - 32) * (i + 0.5) / first.length
      const d = `M${from} ${line.last.y} C${ladder + 4} ${line.last.y} ${width - 15} ${to} ${width} ${to}`
      return { line, d, to }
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
  return { bottom, end, ladder, zero, lines, links, times, labels, labelWidth, levels, small }
}

type Line = ReturnType<typeof geometry>['lines'][number]
type Cursor = { symbol: string; time: number }

export function FlowChart({ rows, bullish, bearish, highlight, onHighlight, onSelect }: SelectionProps & {
  bullish: FlowRow[]; bearish: FlowRow[]
}) {
  const host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 460, height: 600 })
  const [cursor, setCursor] = useState<Cursor | null>(null)
  useEffect(() => {
    if (!host.current) return
    const observer = new ResizeObserver(([{ contentRect }]) => {
      setSize({ width: Math.max(180, Math.floor(contentRect.width)), height: Math.max(220, Math.floor(contentRect.height)) })
    })
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [])
  const { width, height } = size
  const { bottom, end, ladder, zero, lines, labels, labelWidth, links, times, levels, small } =
    useMemo(() => geometry(rows, width, height, bullish, bearish), [rows, width, height, bullish, bearish])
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
    <div ref={host} className="relative h-full min-w-0 overflow-hidden">
      {!lines.length ? (
        <div className="grid h-full place-items-center px-4 text-center text-xs text-muted-foreground">
          No eligible paths yet. Check quote times or widen your filter.
        </div>
      ) : (
        <svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} role="slider" tabIndex={0}
          aria-label="Returns since open. Browse symbols with up and down, times with left and right, Enter to open the chart."
          aria-valuemin={1} aria-valuemax={lines.length} aria-valuenow={Math.max(1, index + 1)}
          aria-valuetext={active ? `${active.row.symbol}, ${percent(point.value)} at ${clock(point.time, active.row.timeZone)}` : undefined}
          className="block touch-pan-y font-mono select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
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
              <g key={level.text}>
                <line x1={left} x2={ladder} y1={level.y} y2={level.y} stroke="var(--border)" opacity={0.75} />
                <text x={width - 2} y={level.y + 3} textAnchor="end">{level.text}</text>
              </g>
            ))}
            <line x1={4} y1={top} x2={4} y2={zero} stroke={up} strokeWidth={2} />
            <line x1={4} y1={zero} x2={4} y2={bottom} stroke={down} strokeWidth={2} />
            <line x1={left} x2={ladder} y1={zero} y2={zero} stroke="var(--foreground)" opacity={0.6} />
            <text x={width - 2} y={zero + 3} textAnchor="end">0%</text>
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
          <g className="hidden @min-[1060px]:block">
            {links.map(({ line, d, to }) => (
              <g key={line.row.symbol} data-symbol={line.row.symbol} opacity={line === active ? 1 : 0.44}>
                <path d={d} stroke={line.color} fill="none" strokeWidth={line === active ? 1.8 : 0.85} />
                <circle cx={width - 2} cy={to} r={1.7} fill={line.color} />
              </g>
            ))}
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
