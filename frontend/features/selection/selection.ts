import type { FlowRow, Interest, Side } from './types'

export type Mode = 'Leaders' | '5m volume' | 'Retested' | 'OI build-up'

// Round line caps turn zero-length segments into dots. An isolated quote
// stays visible without drawing a line across a missing five-minute sample.
export function pricePath(points: { time: number; x: number; y: number }[]) {
  return points.map(({ time, x, y }, i) => {
    const start = !i || time - points[i - 1].time > 300
    const dot = start && (i + 1 === points.length || points[i + 1].time - time > 300)
    return (start ? 'M' : 'L') + x.toFixed(2) + ' ' + y.toFixed(2) + (dot ? 'h0' : '')
  }).join('')
}

export function pattern(oi?: Interest) {
  if (!oi || oi.priceChangePct == null) return null
  if (!oi.priceChangePct || !oi.changePct) return 'Unchanged'
  if (oi.changePct > 0) return oi.priceChangePct > 0 ? 'Long build-up' : 'Short build-up'
  return oi.priceChangePct > 0 ? 'Short covering' : 'Long unwinding'
}

export function sessionInterest(row: FlowRow, oi?: Interest) {
  if (!oi) return
  // A bar ending at midnight belongs to the preceding exchange date.
  const session = new Date((row.through - 1) * 1000).toLocaleDateString('sv-SE', { timeZone: row.timeZone })
  return oi.asOf === session ? oi : undefined
}

export function sideRows(rows: FlowRow[], side: Side) {
  return rows.filter(row => row.direction === side && row.status !== 'stale')
    .sort((a, b) => b.strength - a.strength || a.symbol.localeCompare(b.symbol))
}

// A stock can reverse its morning move. Group by the last five minutes,
// leaving the original session direction and any zones intact for the chart.
export function volumeRows(rows: FlowRow[], side: Side, minimum: number) {
  return rows.filter(row => row.status !== 'stale' && row.volumeRatio5m != null &&
    row.volumeRatio5m >= minimum && row.move5mPct != null &&
    (side === 'bullish' ? row.move5mPct > 0 : row.move5mPct < 0))
    .sort((a, b) => b.volumeRatio5m! - a.volumeRatio5m! ||
      Math.abs(b.move5mPct!) - Math.abs(a.move5mPct!) || a.symbol.localeCompare(b.symbol))
}

export function volumeCrossings(previous: FlowRow[], rows: FlowRow[], now: number, minimum: number) {
  const prior = new Map(previous.map(row => [row.symbol, row]))
  return rows.filter(row => {
    const before = prior.get(row.symbol)
    if (!before || before.status !== 'active' || row.status !== 'active' ||
        before.interval !== row.interval || before.volumeKind !== row.volumeKind ||
        row.volumeKind !== 'exchange' || row.interval !== 1 || !row.move5mPct ||
        row.through - before.through !== 60 || now < row.through || now - row.through > 90 ||
        before.path[0]?.[0] !== row.path[0]?.[0]) return false
    return before.volumeRatio5m != null && before.volumeRatio5m < minimum &&
      row.volumeRatio5m != null && row.volumeRatio5m >= minimum
  }).sort((a,b) => b.volumeRatio5m! - a.volumeRatio5m!)
}

// Apply the filters within the displayed twenty so a narrower filter never
// silently substitutes a stock from outside this side of the board.
export function shortlist(rows: FlowRow[], mode: Mode, oi: Record<string, Interest>) {
  const picks: FlowRow[] = []
  const sectors = new Map<string, number>()
  for (const row of rows.slice(0, 20)) {
    if (Math.abs(row.gapPct) > row.rangePct * 2 || row.status === 'stale') continue
    if (mode === 'Retested' && (!row.block?.retestedAt || row.block.direction !== row.direction)) continue
    if (mode === 'OI build-up') {
      const reading = sessionInterest(row, oi[row.symbol])
      if (pattern(reading) !== (row.direction === 'bullish' ? 'Long build-up' : 'Short build-up')) continue
    }
    const n = sectors.get(row.sector) || 0
    if (n >= 2) continue
    picks.push(row)
    sectors.set(row.sector, n + 1)
    if (picks.length === 3) break
  }
  return picks
}

// Each column expands as the ranks get stronger, with ranks 1–3 at right.
export function columns(rows: FlowRow[]) {
  if (rows.length < 12) {
    const n = Math.min(4, Math.ceil(rows.length / 3))
    return Array.from({ length: n }, (_, i) => rows.slice(Math.floor(i * rows.length / n), Math.floor((i + 1) * rows.length / n))).reverse()
  }
  // Keep enough gaps on the chart side to route lines while a scan fills up.
  const count = Math.min(20, rows.length)
  const second = 3 + Math.min(4, Math.floor((count - 3) / 3))
  const third = second + Math.min(5, Math.floor((count - second) / 2))
  return [rows.slice(third, count), rows.slice(second, third), rows.slice(3, second), rows.slice(0, 3)]
}
