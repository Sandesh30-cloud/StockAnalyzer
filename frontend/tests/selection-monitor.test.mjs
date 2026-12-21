import assert from 'node:assert/strict'
import test from 'node:test'
import { feedInterval, incoming, nseWindow, quoteAge, quoteLabel, quoteState, sessionRows } from '../features/selection/monitor.ts'
import { volumeCrossings, volumeRows } from '../features/selection/selection.ts'

const open = Date.parse('2026-12-18T09:15:00+05:30') / 1000 // Friday
const close = Date.parse('2026-12-18T15:30:00+05:30') / 1000
const now = open + 3600
const quote = (asOf, volume, extra = {}) => ({ source: 'yahoo', kind: 'quote', asOf, volume, price: 100, ...extra })
const row = (symbol, ratio, move, extra = {}) => ({
  symbol, volumeRatio5m: ratio, move5mPct: move, status: 'active', through: now,
  path: [[open, 0], [now, 1]], direction: 'bullish', volumeKind: 'exchange', interval: 1, ...extra,
})

test('The quote timer wakes at the weekday IST open and slows down after close', () => {
  assert.equal(nseWindow(open - 1), false)
  assert.equal(nseWindow(open), true)
  assert.equal(nseWindow(close - 1), true)
  assert.equal(nseWindow(close), false)
  assert.equal(feedInterval(undefined, open - 20), 21_000)
  assert.equal(feedInterval({ configured: false }, open), 20_000)
  assert.equal(feedInterval({ configured: true }, close - 1), 10_000)
  assert.equal(feedInterval({ configured: true }, close), 20_000)
  for (const weekend of [open + 86400, open + 2 * 86400]) {
    assert.equal(nseWindow(weekend), false)
    assert.equal(feedInterval(undefined, weekend - 10), 300_000)
  }
})

test('The monitor checks for missing last bars during the closing grace period only', () => {
  const quotes = Object.fromEntries(['NIFTY', 'BANKNIFTY', 'A', 'B', 'C'].map(key => [key, quote(close)]))
  assert.equal(feedInterval({ quotes }, close), 300_000)
  quotes.C = quote(close - 60)
  assert.equal(feedInterval({ quotes }, close + 120), 20_000)
  assert.equal(feedInterval({ quotes }, close + 900), 300_000)
  assert.equal(quoteState(quotes.C, close + 120, false), 'review')
})

test('Quote states distinguish missing, failed, review, delayed and recent prints', () => {
  assert.equal(quoteState(undefined, now, false), 'missing')
  assert.equal(quoteState(quote(now), now, true), 'failed')
  assert.equal(quoteState(quote(close), close, false), 'review')
  for (const timestamp of [now + 1, now - 91, now - 86400]) {
    assert.equal(quoteState(quote(timestamp), now, false), 'delayed')
  }
  assert.equal(quoteState(quote(open - 1), open, false), 'delayed')
  assert.equal(quoteState(quote(now - 90), now, false), 'recent')
})

test('The quote age uses the observation time and flags future observations', () => {
  assert.equal(quoteAge(now + 1, now), 'Check time')
  assert.equal(quoteAge(now - 91, now), '91s ago')
  assert.equal(quoteAge(now - 930, now), '15m ago')
  assert.equal(quoteAge(now - 3600, now), '1h ago')
  assert.equal(quoteAge(now - 86400, now), '1d ago')
})

test('The quote label identifies the actual source of a faster price', () => {
  assert.equal(quoteLabel(quote(now)), 'Yahoo quote')
  assert.equal(quoteLabel(quote(now, 10, { kind: 'close' })), 'Yahoo 1m')
  assert.equal(quoteLabel(quote(now, 10, { source: 'upstox' })), 'Upstox LTP')
})

test('Delayed prints cannot become a baseline when the feed recovers', () => {
  const prior = quote(now - 120, 200)
  const latest = quote(now - 60, 250)
  assert.equal(incoming(prior, latest, now, now - 20), null)
  assert.deepEqual(incoming(prior, latest, now, now - 70), { shares: 50, seconds: 60 })
})

test('Incoming volume uses the difference between timestamped cumulative share counts', () => {
  assert.deepEqual(incoming(quote(now - 30, 100), quote(now - 10, 175), now), { shares: 75, seconds: 20 })
  assert.deepEqual(incoming(quote(now - 90, 100), quote(now, 100), now), { shares: 0, seconds: 90 })
  const latest = quote(now, 200)
  for (const before of [
    undefined, quote(now - 1, null), quote(now - 1, 201), quote(now, 100), quote(now + 1, 100),
    quote(now - 91, 100), quote(now - 86400, 100),
    quote(now - 10, 100, { source: 'upstox' }), quote(now - 60, 100, { kind: 'close' }),
  ]) assert.equal(incoming(before, latest, now), null)
  assert.equal(incoming(quote(now - 1, 100), quote(now, null), now), null)
  assert.equal(incoming(quote(now - 100, 100), quote(now - 91, 200), now), null)
  assert.equal(incoming(quote(open - 10, 100), quote(open, 200), open), null)
  assert.equal(incoming(quote(close - 20, 100), quote(close, 200), close), null)
})

test('Resuming after the NSE open hides old NSE picks without changing review data or other markets', () => {
  const rows = [
    row('SBIN.NS', 2, 1, { status: 'closed' }), row('TCS.NS', 2, 1), row('MSFT', 2, 1, { status: 'closed' }),
    row('CIPLA.NS', 2, 1, { through: now + 3 * 86400 }),
  ]
  assert.deepEqual(sessionRows(rows, close).map(r => r.status), ['closed', 'active', 'closed', 'stale'])
  const monday = sessionRows(rows, now + 3 * 86400)
  assert.deepEqual(monday.map(r => r.status), ['stale', 'stale', 'closed', 'active'])
  assert.equal(rows[0].status, 'closed')
  assert.equal(rows[1].status, 'active')
})

test('Session review never mixes previous and current NSE closes', () => {
  const friday = row('SBIN.NS', 2, 1, { status: 'closed', through: close })
  const monday = row('INFY.NS', 2, 1, { status: 'closed', through: close + 3 * 86400 })
  const weekend = [friday]
  assert.equal(sessionRows(weekend, close + 2 * 86400), weekend)
  assert.deepEqual(sessionRows([friday, monday], monday.through + 600).map(r => r.status), ['stale', 'closed'])
})

test('Five-minute rankings follow recent moves, break ties and preserve the session direction', () => {
  const reversal = row('SBIN.NS', 2, -1)
  const rows = [
    reversal, row('B', 3, 1), row('C', 3, 2), row('A', 3, 1), row('D', 4, 0.5, { status: 'closed' }),
    row('FLAT', 5, 0), row('STALE', 6, 1, { status: 'stale' }), row('LOW', 1.99, 1),
    row('NO_VOLUME', null, 1), row('NO_MOVE', 4, null),
  ]
  assert.deepEqual(volumeRows(rows, 'bullish', 2).map(r => r.symbol), ['D', 'C', 'A', 'B'])
  assert.deepEqual(volumeRows(rows, 'bearish', 2), [reversal])
  assert.equal(reversal.direction, 'bullish')
  assert.equal(rows[0], reversal)
})

test('Volume alerts fire on new threshold crossings in either direction, strongest first', () => {
  const before = ['A', 'B', 'C'].map(symbol => row(symbol, 1.99, 1, { through: now - 60 }))
  const rows = [row('C', 1, 1), row('A', 2, -0.2), row('B', 3, 0.1)]
  assert.deepEqual(volumeCrossings(before, rows, now + 90, 2).map(r => r.symbol), ['B', 'A'])
  assert.deepEqual(volumeCrossings([], rows, now, 2), [])
  assert.deepEqual(volumeCrossings(before, rows, now + 91, 2), [])
  assert.deepEqual(volumeCrossings(before, rows, now - 1, 2), [])
  assert.deepEqual(volumeCrossings(rows, rows, now, 2), [])
})

test('Volume alerts skip gaps, inactive rows, missing baselines, session resets and tick counts', () => {
  const previous = row('A', 1.5, 1, { through: now - 60 })
  const latest = row('A', 2.5, 1)
  for (const change of [
    { symbol: 'B' }, { status: 'stale' }, { status: 'closed' }, { through: now - 120 },
    { interval: 5 }, { volumeKind: 'ticks' }, { path: [[open - 86400, 0]] },
    { volumeRatio5m: 2 }, { volumeRatio5m: null },
  ]) assert.deepEqual(volumeCrossings([{ ...previous, ...change }], [latest], now, 2), [])
  for (const change of [{ status: 'closed' }, { status: 'stale' }, { move5mPct: 0 }, { move5mPct: null }, { volumeRatio5m: null }]) {
    assert.deepEqual(volumeCrossings([previous], [{ ...latest, ...change }], now, 2), [])
  }
  for (const change of [{ volumeKind: 'ticks' }, { volumeKind: 'unavailable' }, { interval: 5 }]) {
    assert.deepEqual(volumeCrossings([{ ...previous, ...change }], [{ ...latest, ...change }], now, 2), [])
  }
})
