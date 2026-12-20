import test from 'node:test'
import assert from 'node:assert/strict'
import { columns, pattern, pricePath, sessionInterest, shortlist, sideRows } from '../features/selection/selection.ts'

const make = (symbol, strength, extra = {}) => ({
  symbol, strength, status: 'closed', direction: 'bullish', sector: symbol, gapPct: 0, rangePct: 2,
  timeZone: 'Asia/Kolkata', through: Date.parse('2026-12-18T10:00:00Z') / 1000, ...extra,
})

test('Sparse FX quotes stay visible as dots and gaps never become price segments', () => {
  const points = [0, 600, 1200, 1500, 3600].map((time, x) => ({ time, x, y: 1 }))
  const path = pricePath(points)
  assert.deepEqual(path.match(/[ML]|h0/g), ['M','h0','M','h0','M','L','M','h0'])
})

test('Every board size through twenty appears once with strongest column on the right', () => {
  for (let i = 0; i <= 20; i++) {
    const rows = Array.from({ length: i }, (_, j) => make(String(j), i - j))
    assert.deepEqual(columns(rows).reverse().flat(), rows)
  }
  assert.deepEqual(columns(Array.from({length:20})).map(col => col.length), [8, 5, 4, 3])
})

test('Delayed rows, wide gaps and excessive sector concentration cannot enter focus', () => {
  const rows = [make('a', 9, { status:'stale' }), make('b', 6, { gapPct:-5 }), make('c',2,{sector:'IT'}),
    make('d',5,{sector:'IT'}), make('e',4,{sector:'IT'}), make('f',1), make('g',1,{direction:'choppy'})]
  const ranked = sideRows(rows, 'bullish')
  assert.deepEqual(ranked.map(r=>r.symbol), ['b','d','e','c','f'])
  assert.deepEqual(shortlist(ranked,'Leaders',{}).map(r=>r.symbol), ['d','e','f'])
})

test('Retests must match the side and stay within the original top twenty', () => {
  const match = { block: { direction: 'bullish', retestedAt: 1234 } }
  const rows = [make('ok', 6, match), make('opposite', 5, { ...match, direction: 'bearish' }),
    ...Array.from({ length:18 }, (_, i) => make(String(i), 4)), make('outside',1,match)]
  assert.deepEqual(shortlist(rows,'Retested',{}).map(r=>r.symbol), ['ok'])
})

test('Position patterns distinguish price and open interest. Only matching sessions qualify', () => {
  const base = { changePct:2, priceChangePct:1, asOf:'2026-12-18' }
  assert.equal(pattern(base), 'Long build-up')
  assert.equal(pattern({...base,priceChangePct:-1}), 'Short build-up')
  assert.equal(pattern({...base,changePct:-2}), 'Short covering')
  assert.equal(pattern({...base,changePct:-2,priceChangePct:-1}), 'Long unwinding')
  assert.equal(pattern({...base,priceChangePct:null}), null)
  const oi = { new:base, old:{...base,asOf:'2026-12-17'} }
  const rows = [make('old',9),make('new',7),make('unknown',2)]
  assert.deepEqual(shortlist(rows,'OI build-up',oi).map(r=>r.symbol), ['new'])
})

test('Only the local session report is shown on cards, including midnight closes', () => {
  const midnight = Date.parse('2026-12-18T18:30:00Z') / 1000
  const oi = { asOf: '2026-12-18', changePct: 2, priceChangePct: -1 }
  const close = make('A', 5, { direction: 'bearish', through: midnight })
  const next = make('A', 5, { direction: 'bearish', through: midnight + 60 })
  assert.equal(sessionInterest(close, oi), oi)
  assert.equal(sessionInterest(next, oi), undefined)
  assert.deepEqual(shortlist([close], 'OI build-up', { A: oi }), [close])
  assert.deepEqual(shortlist([next], 'OI build-up', { A: oi }), [])
})
