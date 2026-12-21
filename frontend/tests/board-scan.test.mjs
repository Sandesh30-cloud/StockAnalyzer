import assert from 'node:assert/strict'
import test from 'node:test'
import { nextBoardScan, scanBatches, waitingForFirstBar } from '../features/order-blocks/board-scan.ts'

const symbols = Array.from({ length: 218 }, (_, i) => `S${i}.NS`)
const at = (time, date = '2026-12-18') => Date.parse(`${date}T${time}+05:30`)

test('Opening NSE scans wait for a completed first minute without blocking other markets', () => {
  for (const time of ['09:15:00', '09:15:58', '09:16:04']) {
    assert.equal(waitingForFirstBar(at(time), symbols), at('09:16:05'))
  }
  assert.equal(waitingForFirstBar(at('09:14:59'), symbols), 0)
  assert.equal(waitingForFirstBar(at('09:16:05'), symbols), 0)
  assert.equal(waitingForFirstBar(at('09:15:01', '2026-12-19'), symbols), 0)
  assert.equal(waitingForFirstBar(at('09:15:01'), ['SBIN.NS', 'AAPL']), 0)
})

test('Active scans align to the next close with a pause for long-running scans', () => {
  assert.equal(nextBoardScan(at('10:25:05'), at('10:25:30'), true, false, false), at('10:26:05'))
  assert.equal(nextBoardScan(at('10:25:05'), at('10:26:21'), true, false, false), at('10:26:31'))
  assert.equal(nextBoardScan(at('10:25:05'), at('10:25:30'), true, true, true), at('10:27:30'))
})

test('Closed NSE rows wake for the first minute and cannot force a five-minute sleep during trading', () => {
  const next = (time, hasNse = true, date) => {
    const now = at(time, date)
    return nextBoardScan(now - 4000, now, hasNse, true, false)
  }
  assert.equal(next('09:13:00'), at('09:16:05'))
  assert.equal(next('09:15:25'), at('09:16:05'))
  assert.equal(next('10:25:30'), at('10:26:05'))
  assert.equal(next('15:45:00'), at('15:50:00'))
  assert.equal(next('10:25:30', false), at('10:30:30'))
  assert.equal(next('10:25:30', true, '2026-12-19'), at('10:30:30', '2026-12-19'))
})

test('Selection pipelines exactly two batches, reports progress and restores input batch order', async () => {
  for (const flow of [true, false]) {
    let pending = 0, peak = 0
    const updates = []
    const result = await scanBatches(symbols, flow, new AbortController().signal, async batch => {
      peak = Math.max(peak, ++pending)
      assert.ok(batch.length <= 12)
      // Hold the first batch until the second batch can report its progress.
      if (batch[0] === symbols[0]) await new Promise(resolve => setImmediate(resolve))
      pending--
      const missing = batch.slice(-1)
      return { rows: batch.slice(0, -1).map(symbol => ({ symbol })), missing, limited: false }
    }, update => updates.push(update))
    assert.equal(result.error, '')
    assert.equal(peak, flow ? 2 : 1)
    assert.equal(updates[0].rows[0].symbol, symbols[flow ? 12 : 0])
    assert.equal(updates.length, 19)
    assert.equal(updates.at(-1).progress, 218)
    assert.ok(updates.every((update, i) => update.progress === update.rows.length + update.missing.length &&
      (i === 0 || update.progress > updates[i - 1].progress)))
    const missing = symbols.filter((_, i) => i % 12 === 11 || i === 217)
    assert.deepEqual(result.missing, missing)
    assert.deepEqual(result.rows.map(r => r.symbol), symbols.filter(s => !missing.includes(s)))
  }
})

test('Rate limiting cancels the other worker without starting further batches', async () => {
  let calls = 0, stopped = false
  const result = await scanBatches(symbols, true, new AbortController().signal, async (batch, signal) => {
    calls++
    if (batch[0] === symbols[0]) return { rows: [], missing: batch, limited: true }
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
    stopped = true
    throw new Error('Request cancelled')
  }, () => assert.fail('Unexpected progress'))
  assert.equal(calls, 2)
  assert.equal(stopped, true)
  assert.equal(result.limited, true)
  assert.match(result.error, /two minutes/)
  assert.equal(result.progress, 12)
})

test('Hiding the page aborts the remaining scan and no late results are committed', async () => {
  const controller = new AbortController()
  let calls = 0, updates = 0
  const result = await scanBatches(symbols, true, controller.signal, async batch => {
    calls++
    return { rows: batch, missing: [], limited: false }
  }, () => {
    updates++
    controller.abort()
  })
  assert.equal(calls, 2)
  assert.equal(updates, 1)
  assert.equal(result, null)
})

test('An error, malformed response or empty scan never commits as a successful refresh', async () => {
  for (const read of [
    async () => { throw new Error('Outage') },
    async () => ({}),
    async batch => ({ rows: [], missing: batch, limited: false }),
  ]) {
    const result = await scanBatches(symbols, true, new AbortController().signal, read, () => {})
    assert.ok(result.error)
    assert.equal(result.limited, false)
  }
})
