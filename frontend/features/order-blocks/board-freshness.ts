import type { Rank } from './types'

// Use liquidity.strength's two-interval limit even while a batch is pending.
// Keep the original snapshot intact for rank comparisons after a recovery.
export function boardFreshness<T extends Rank>(rows: T[], failed: boolean, nowMs: number) {
  let nextExpiry: number | null = null
  let visible = rows
  for (const [index, row] of rows.entries()) {
    if (row.status !== 'active') continue
    const expires = (row.through + 2 * row.interval * 60) * 1000
    if (failed || nowMs >= expires) {
      if (visible === rows) visible = rows.slice()
      visible[index] = { ...row, status: 'stale' }
    } else if (nextExpiry === null || expires < nextExpiry) {
      nextExpiry = expires
    }
  }
  return { rows: visible, nextExpiry }
}
