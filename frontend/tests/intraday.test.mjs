import test from 'node:test'
import assert from 'node:assert/strict'
import { newEvents, priceCrossing, recent, minuteChart } from '../features/intraday/observations.ts'

const last = { symbol: 'NIFTY', source: 'yahoo', status: 'recent', through: 540, price: 100 }
const latest = {
  ...last, through: 600, chartCurrent: true, price: 102,
  events: [{ time: 600, kind: 'retest' }, { time: 300, kind: 'block' }],
}

test('Only new events fire on consecutive fresh closes, never on page load or refresh', () => {
  assert.deepEqual(newEvents(last, latest, 612), [latest.events[0]])
  assert.deepEqual(newEvents(null, latest, 612), [])
  assert.deepEqual(newEvents(latest, latest, 612), [])
  assert.deepEqual(newEvents(last, { ...latest, chartCurrent: false }, 612), [])
  assert.equal(recent(latest, 690), true)
  assert.equal(recent(latest, 691), false)
})

test('Alert guards reject delays, symbol changes, price gaps and switching providers', () => {
  for (const [prev, view, now] of [
    [last, latest, 691], [last, latest, 599],
    [last, {...latest, status: 'review'}, 610],
    [last, {...latest, status: 'delayed'}, 610],
    [last, {...latest, source: 'upstox'}, 610],
    [{...last, symbol: 'BANKNIFTY'}, latest, 610],
    [{...last, through: 480}, latest, 610],
    [{...last, status: 'delayed'}, latest, 610],
  ]) {
    assert.deepEqual(newEvents(prev, view, now), [])
    assert.equal(priceCrossing(prev, view, 101, now), null)
  }
})

test('Price alerts require an actual crossing in either direction', () => {
  assert.equal(priceCrossing(last, latest, 102, 605), 'up')
  assert.equal(priceCrossing(last, latest, 100, 605), null)
  assert.equal(priceCrossing(last, latest, 105, 605), null)
  assert.equal(priceCrossing(last, { ...latest, price: 96 }, 97, 605), 'down')
})

test('No five-minute block or VWAP can appear as one-minute analysis', () => {
  const chart = minuteChart({ ...latest, open: 99, minutes: [{time:540, close:102, volume:null}] })
  assert.equal(chart.volumeKind, 'unavailable')
  assert.equal(chart.block, null)
  assert.equal(chart.vwap, null)
  assert.equal(chart.asOf, 540)
})
