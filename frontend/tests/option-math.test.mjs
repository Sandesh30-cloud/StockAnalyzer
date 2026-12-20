import assert from 'node:assert/strict'
import test from 'node:test'
import { chainInterval, longPremium, nearestStrike } from '../features/intraday/option-math.ts'

test('ATM uses the nearest listed strike and does not infer a missing spot', () => {
  const rows = [90, 100, 120].map(strike => ({ strike }))
  assert.equal(nearestStrike(rows, 111), 2)
  assert.equal(nearestStrike(rows, 110), 1)
  assert.equal(nearestStrike(rows, null), -1)
  assert.equal(nearestStrike([], 90), -1)
})

test('Long premium covers all units and deducts the combined fees once', () => {
  assert.deepEqual(longPremium(65, 2, 91.25, 92.05, 40), {
    qty: 130, premium: 11862.5, breakEven: 91.56, net: 64,
  })
  assert.equal(longPremium(30, 1, 10.05, 0, 4.25).net, -305.75)
  assert.equal(longPremium(30, 1, 10.05, null, 4.25).net, null)
  for (const values of [[0,1,1,1,1], [30,0.5,10,10,10], [30,1,0,1,0], [30,1,1,NaN,0],
    [30,1,1,-1,0], [30,1,1,1,-1], [30,1,1.001,1,0], [30,1e15,1,1,0]]) {
    assert.equal(longPremium(...values), null)
  }
})

test('Frequent polling is reserved for broker snapshots in the weekday IST window', () => {
  assert.equal(chainInterval('upstox', Date.parse('2026-12-18T03:45Z')), 15000)
  assert.equal(chainInterval('nse', Date.parse('2026-12-18T03:45Z')), 300000)
  assert.equal(chainInterval('nse', Date.parse('2026-12-18T03:45Z'), true), 60000)
  assert.equal(chainInterval('nse', Date.parse('2026-12-18T10:15Z'), true), 300000)
  assert.equal(chainInterval('upstox', Date.parse('2026-12-19T03:45Z')), 300000)
  assert.equal(chainInterval('upstox', Date.parse('2026-12-18T10:16Z')), 300000)
})
