import assert from 'node:assert/strict'
import test from 'node:test'
import { generateKeyPair, SignJWT } from 'jose'
import {
  authConfig, cookieOptions, createSession, readSession, sameOrigin, verifyGoogle,
} from '../lib/auth/google.ts'

const clientId = 'example.apps.googleusercontent.com'
const nonce = 'test-nonce'
const config = { clientId, key: new Uint8Array(32).fill(9) }
const { privateKey, publicKey } = await generateKeyPair('RS256')
const testKeys = async () => publicKey

async function credential(changes = {}) {
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT({
    iss: 'https://accounts.google.com', aud: clientId, nonce, sub: '123',
    email: 'first@example.com', email_verified: true, iat: now, exp: now + 3600,
    ...changes,
  }).setProtectedHeader({ alg: 'RS256' }).sign(privateKey)
}

test('missing or incomplete configuration keeps sign-in disabled', () => {
  const old = { GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID, AUTH_SECRET: process.env.AUTH_SECRET }
  try {
    delete process.env.GOOGLE_CLIENT_ID
    delete process.env.AUTH_SECRET
    assert.equal(authConfig(), null)
    process.env.GOOGLE_CLIENT_ID = clientId
    process.env.AUTH_SECRET = 'short'
    assert.equal(authConfig(), null)
    process.env.AUTH_SECRET = 'test'.repeat(10)
    assert.equal(authConfig().clientId, clientId)
    process.env.GOOGLE_CLIENT_ID = 'invalid'
    assert.equal(authConfig(), null)
  } finally {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('sign-in and sign-out require matching site and port', () => {
  const request = origin => new Request('http://localhost:3000/auth/session', {
    headers: { host: 'localhost:3000', ...(origin ? { origin } : {}) },
  })
  assert.equal(sameOrigin(request('http://localhost:3000')), true)
  assert.equal(sameOrigin(request('http://localhost:3001')), false)
  assert.equal(sameOrigin(request('https://unrelated.example')), false)
  assert.equal(sameOrigin(request()), false)
  const options = cookieOptions(new Request('https://app.example/auth/google', {
    headers: { host: 'app.example' },
  }), 600)
  assert.equal(options.secure, true)
  assert.equal(options.httpOnly, true)
  assert.equal(options.sameSite, 'lax')
})

test('watchlist identity follows verified subject across email changes', async () => {
  const verify = async changes => verifyGoogle(await credential(changes), nonce, clientId, testKeys)
  const first = await verify({})
  assert.equal((await verify({ email: 'second@example.com' })).id, first.id)
  assert.notEqual((await verify({ sub: '987' })).id, first.id)
  assert.equal(first.name, first.email)
})

test('invalid Google identity, stale token or wrong challenge fails verification', async () => {
  const now = Math.floor(Date.now() / 1000)
  for (const change of [
    { nonce: 'wrong' }, { email_verified: false }, { aud: 'another-client' },
    { azp: 'another-client' }, { iss: 'https://unrelated.example' },
    { exp: now - 100 }, { iat: now - 700 }, { sub: '' }, { nonce: undefined },
  ]) {
    const token = await credential(change)
    await assert.rejects(verifyGoogle(token, nonce, clientId, testKeys))
  }
  const other = await generateKeyPair('RS256')
  await assert.rejects(verifyGoogle(await credential(), nonce, clientId, async () => other.publicKey))
})

test('the session is bound to the configured app and signing key', async () => {
  const account = await verifyGoogle(await credential(), nonce, clientId, testKeys)
  const session = await createSession(account, config)
  assert.deepEqual(await readSession(session, config), account)
  assert.equal(await readSession(session, { ...config, clientId: 'other' }), null)
  assert.equal(await readSession(session, { ...config, key: new Uint8Array(32) }), null)
  assert.equal(await readSession(session, null), null)
  assert.equal(await readSession(undefined, config), null)
})
