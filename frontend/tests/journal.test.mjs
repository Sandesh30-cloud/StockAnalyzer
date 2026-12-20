import assert from 'node:assert/strict'
import test from 'node:test'
import { currencyFor, journalSchema, monthAt, netMinor, summarize, tradeSchema } from '../features/journal/model.ts'

const row = {
  id: '1', symbol: 'TCS.NS', side: 'Long', currency: 'INR', quantity: '10',
  entry: '100', exit: '105.05', costs: '2.5', opened: '2026-06-30', closed: '2026-07-02',
  tag: 'Retest', notes: '',
}

test('P&L deducts total costs for both signs and rounds once after multiplying fractional units', () => {
  assert.equal(netMinor(row), 4800)
  assert.equal(netMinor({ ...row, side: 'Short' }), -5300)
  assert.equal(netMinor({ ...row, side: 'Short', quantity: '1.5', entry: '105.05', exit: '100' }), 508)
  assert.equal(netMinor({ ...row, side: 'Short', quantity: '1.5' }), -1008)
  assert.equal(netMinor({ ...row, quantity: '2.5', entry: '.101', exit: '.103', costs: '0' }), 1)
  assert.equal(netMinor({ ...row, quantity: '1', entry: '1', exit: '1.005', costs: '0', currency: 'JPY' }), 0)
})

test('Month and day totals group on exit date and never mix currencies', () => {
  const trades = [
    row,
    { ...row, id: '2', side: 'Short' },
    { ...row, id: '3', currency: 'USD' },
    { ...row, id: '4', closed: '2026-08-01' },
    { ...row, id: '5', exit: '100.25', closed: '2026-07-03' },
  ]
  const result = summarize(trades, '2026-07', 'INR')
  assert.equal(result.total, -500)
  assert.equal(result.wins, 1)
  assert.deepEqual(result.trades.map(t => t.id), ['5', '1', '2'])
  assert.deepEqual([...result.days], [['2026-07-03', 0], ['2026-07-02', -500]])
  assert.equal(summarize(trades, '2026-07', 'USD').total, 4800)
  assert.equal(monthAt('2027-01', -1), '2026-12')
  assert.equal(monthAt('2026-12', 1), '2027-01')
})

test('Stored trades and prefilled symbols are validated', () => {
  const saved = tradeSchema.parse({ ...row, symbol: ' m&m.ns ' })
  assert.equal(saved.symbol, 'M&M.NS')
  assert.equal(currencyFor(saved.symbol), 'INR')
  assert.equal(currencyFor('USDJPY'), 'JPY')
  assert.equal(currencyFor('XAUUSD'), 'USD')
  for (const invalid of [
    { symbol: '<b>' }, { exit: '' }, { costs: '-1' }, { entry: '1e3' }, { quantity: '0' },
    { closed: '2026-06-29' }, { opened: '2026-02-29' }, { opened: '0000-01-01' }, { currency: 'INVALID' },
    { entry: '999999999999', quantity: '999999999999' },
  ]) assert.equal(journalSchema.safeParse([row, { ...row, ...invalid }]).success, false)
})
