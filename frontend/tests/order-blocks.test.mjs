import assert from 'node:assert/strict'
import test from 'node:test'
import { boardFreshness } from '../features/order-blocks/board-freshness.ts'
import { leaders, rewardRisk } from '../features/order-blocks/scenarios.ts'
import { shortlist, sideRows } from '../features/selection/selection.ts'

test('Net reward and risk include costs on both execution prices', () => {
  assert.deepEqual(rewardRisk(100, 95, 110, 0), { risk: 5, reward: 10, multiple: 2 })
  const long = rewardRisk(100, 95, 110, 10)
  assert.equal(long.risk, 5.195)
  assert.equal(long.reward, 9.79)
  const short = rewardRisk(100, 105, 90, 10)
  assert.equal(short.risk, 5.205)
  assert.equal(short.reward, 9.81)
  assert.equal(rewardRisk(100, 100, 110, 10), null)
  assert.equal(rewardRisk(100, 95, 90, 10), null)
  assert.equal(rewardRisk(100, 95, 110, NaN), null)
  assert.ok(rewardRisk(100, 95, 100.05, 10).multiple < 0)
})

test('Leaders cap each side and sector and exclude stale data, choppy moves and unusually large gaps', () => {
  const row = (symbol, strength, props = {}) => ({
    symbol, sector: 'IT', direction: 'bullish', gapPct: 1, rangePct: 2, status: 'active', strength, ...props,
  })
  const rows = [row('A', 8), row('B', 7), row('C', 6), row('D', 4, { sector: 'Auto' }),
    row('E', 10, { direction: 'bearish' }), row('F', 10, { gapPct: -5 }), row('G', 10, { status: 'stale' }),
    row('H', 2, { sector: 'Energy' }), row('I', 0, { direction: 'choppy' })]
  assert.deepEqual([...leaders(rows)], ['A', 'B', 'D', 'E'])
})

const atClose = Date.parse('2026-12-18T04:00:00Z')
const snapshot = [
  { symbol: 'XAUUSD', interval: 5, strength: 3, status: 'active' },
  { symbol: 'SBIN.NS', interval: 1, strength: 2, status: 'active' },
  { symbol: 'MSFT', interval: 1, strength: 1, status: 'closed' },
  { symbol: 'TCS.NS', interval: 1, strength: 4, status: 'stale' },
].map(row => ({ ...row, through: atClose / 1000, direction: 'bullish', sector: row.symbol, rangePct: 2, gapPct: 0 }))

test('Active quotes age out of shortlists at two intervals, including during long scans', () => {
  const before = boardFreshness(snapshot, false, atClose + 119_999)
  assert.equal(before.rows, snapshot)
  assert.equal(before.nextExpiry, atClose + 120_000)
  const first = boardFreshness(snapshot, false, before.nextExpiry)
  assert.equal(first.nextExpiry, atClose + 600_000)
  assert.deepEqual([...leaders(first.rows)], ['XAUUSD', 'MSFT'])
  const last = boardFreshness(snapshot, false, first.nextExpiry)
  assert.equal(last.nextExpiry, null)
  assert.deepEqual(sideRows(last.rows, 'bullish'), [snapshot[2]])
  assert.equal(snapshot[1].status, 'active')
})

test('Failed scans suppress active picks until recovery and preserve closed reviews', () => {
  const failed = boardFreshness(snapshot, true, atClose + 10_000)
  assert.equal(failed.nextExpiry, null)
  assert.deepEqual([...leaders(failed.rows)], ['MSFT'])
  assert.deepEqual(shortlist(failed.rows, 'Leaders', {}), [snapshot[2]])
  const recovered = boardFreshness(snapshot, false, atClose + 40_000)
  assert.deepEqual([...leaders(recovered.rows)], ['XAUUSD', 'SBIN.NS', 'MSFT'])
  const closed = [snapshot[2]]
  assert.deepEqual(boardFreshness(closed, false, atClose + 86_400_000), { rows: closed, nextExpiry: null })
})
