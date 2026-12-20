import type { Rank } from './types'

// A hypothetical touch of the near edge followed by exit at the opposite
// edge or a prior swing. Both fills are charged on actual price per unit.
export function rewardRisk(entry: number, invalidation: number, level: number, bps: number) {
  const sign = Math.sign(entry - invalidation)
  if (![entry, invalidation, level, bps].every(Number.isFinite) ||
    Math.min(entry, invalidation, level) <= 0 || !sign || bps < 0 || bps > 200 ||
    (level - entry) * sign <= 0) return null
  const fee = bps / 10_000
  const risk = Math.abs(entry - invalidation) + (entry + invalidation) * fee
  const reward = Math.abs(level - entry) - (entry + level) * fee
  return { risk, reward, multiple: reward / risk }
}

export function wideGap(row: Rank) {
  return Math.abs(row.gapPct) > 2 * row.rangePct
}

// The shortlist is relative to the whole scan and is independent of UI filters.
export function leaders(rows: Rank[]) {
  const result = new Set<string>()
  for (const side of ['bullish', 'bearish']) {
    const sectors = new Map<string, number>()
    let count = 0
    const sorted = rows.filter(row => row.direction === side && !wideGap(row) && row.status !== 'stale')
      .sort((a, b) => b.strength - a.strength || a.symbol.localeCompare(b.symbol))
    for (const row of sorted) {
      const peers = sectors.get(row.sector) ?? 0
      if (peers >= 2) continue
      sectors.set(row.sector, peers + 1)
      result.add(row.symbol)
      if (++count === 3) break
    }
  }
  return result
}
