import test from 'node:test'
import assert from 'node:assert/strict'
import { columns, pattern, pricePath, sessionInterest, shortlist, sideRows } from '../features/selection/selection.ts'
import { connectorPath, tileRoutes } from '../features/selection/connectors.ts'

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

test('Each profile connects at its left midpoint through clear gaps, even during partial scans', () => {
  const rows = Array.from({ length: 40 }, (_, i) => make('S' + i, 40 - i))
  for (let count = 0; count <= 20; count++) {
    const connected = new Set()
    for (const side of [0, 1]) {
      const top = -9 + side * 369
      const bottom = top + 329
      const boxes = columns(rows.slice(side * 20, side * 20 + count)).map((group, c) => {
        const left = 402.25 + c * 101.75
        const step = (bottom - top - 6) / group.length
        return group.map(({ symbol }, i) => ({
          symbol, left, right: left + 91.75, top: top + 6 + i * step, bottom: top + (i + 1) * step,
        }))
      })
      const routes = tileRoutes(boxes, top, bottom)
      assert.equal(routes.length, count)
      for (const { symbol, via, target } of routes) {
        connected.add(symbol)
        const tile = boxes.flat().find(box => box.symbol === symbol)
        assert.deepEqual(target, { x: tile.left, y: (tile.top + tile.bottom) / 2 })
        assert.deepEqual(via.at(-1), target)
        for (let i = 0; i < via.length - 1; i += 2) {
          const column = boxes[i / 2]
          assert.equal(via[i].x, column[0].left)
          assert.equal(via[i + 1].x, column[0].right)
          assert.equal(via[i].y, via[i + 1].y)
          assert.ok(via[i].y > top && via[i].y < bottom)
          assert.ok(column.every(t => via[i].y < t.top || via[i].y > t.bottom))
        }
      }
    }
    assert.equal(connected.size, count * 2)
  }
})

test('A ticker changing slots follows the new tile and the current price bar', () => {
  const tile = { left: 525, right: 630, top: 8, bottom: 76 }
  const links = names => tileRoutes([names.map((symbol, i) => ({
    ...tile, symbol, top: tile.top + 74 * i, bottom: tile.bottom + 74 * i,
  }))], 2, 156)
  const path = names => connectorPath({ x: 390, y: 100 }, links(names).find(r => r.symbol === 'ABC').via)
  assert.match(path(['ABC', 'XYZ']), /^M390 100C.* 525 42$/)
  assert.match(path(['XYZ', 'ABC']), /^M390 100C.* 525 116$/)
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
