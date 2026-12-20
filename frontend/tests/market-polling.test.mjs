import assert from 'node:assert/strict'
import test from 'node:test'
import { apiFetch, marketPolling } from '../lib/api/client.ts'

const visible = { isVisible: () => true, isOnline: () => true }

test('Invalid contracts surface the API message and do not cause a retry loop', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ detail: 'Reset expiry' }, { status: 422 }))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const retry = t.mock.fn()
  await assert.rejects(apiFetch('/api/option-chain/NIFTY'), error => {
    assert.equal(error.status, 422)
    assert.equal(error.message, 'Reset expiry')
    marketPolling.onErrorRetry(error, 'chain', visible, retry, { retryCount: 1 })
    return true
  })
  t.mock.timers.tick(300_000)
  assert.equal(retry.mock.callCount(), 0)
})

test('Temporary failures recover beyond two retries with a bounded delay', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls = []
  for (const [status, count, wait] of [[503, 1, 30000], [408, 2, 60000], [undefined, 3, 90000], [503, 9, 120000], [429, 1, 120000]]) {
    marketPolling.onErrorRetry({ status }, 'chain', visible, opts => calls.push(opts.retryCount), { retryCount: count })
    t.mock.timers.tick(wait - 1)
    assert.deepEqual(calls, [])
    t.mock.timers.tick(1)
    assert.equal(calls.pop(), count)
  }
})

test('Pending retries pause when offline or hidden and resume through SWR focus and reconnect', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const retry = t.mock.fn()
  for (const key of ['isOnline', 'isVisible']) {
    marketPolling.onErrorRetry(new Error(), 'chain', { ...visible, [key]: () => false }, retry, { retryCount: 1 })
  }
  t.mock.timers.tick(120_000)
  assert.equal(retry.mock.callCount(), 0)
  assert.equal(marketPolling.revalidateOnFocus, true)
  assert.equal(marketPolling.revalidateOnReconnect, true)
})
