import { STORAGE_NAMESPACE } from '../brand.js'
import { createHash } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from 'jose'

const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))
const issuer = STORAGE_NAMESPACE
export const sessionSeconds = 7 * 24 * 60 * 60
export const sessionCookie = STORAGE_NAMESPACE + '.session'
export const challengeCookie = STORAGE_NAMESPACE + '.challenge'

export interface Account {
  id: string
  name: string
  email: string
}

export function authConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim()
  const key = new TextEncoder().encode(process.env.AUTH_SECRET?.trim() ?? '')
  if (!clientId || !/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId) || key.length < 32) return null
  return { clientId, key }
}

type Config = NonNullable<ReturnType<typeof authConfig>>

export function sameOrigin(request: Request) {
  const url = new URL(request.url)
  const host = request.headers.get('host')
  return !!host && request.headers.get('origin') === url.protocol + '//' + host
}

export function cookieOptions(request: Request, maxAge: number) {
  const host = request.headers.get('host') ?? ''
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)
  const secure = !local || new URL(request.url).protocol === 'https:'
  return { httpOnly: true, secure, sameSite: 'lax' as const, path: '/', maxAge }
}

export async function verifyGoogle(
  credential: string,
  nonce: string,
  clientId: string,
  keys: JWTVerifyGetKey = googleKeys,
): Promise<Account> {
  if (!nonce || !credential) throw new Error('Missing Google credential or challenge')
  const { payload } = await jwtVerify(credential, keys, {
    algorithms: ['RS256'],
    issuer: ['accounts.google.com', 'https://accounts.google.com'],
    audience: clientId,
    requiredClaims: ['sub', 'email', 'nonce', 'iat', 'exp'],
    maxTokenAge: '10m',
    clockTolerance: 5,
  })
  if (payload.nonce !== nonce || typeof payload.sub !== 'string' || !payload.sub || payload.email_verified !== true ||
    typeof payload.email !== 'string' || !payload.email ||
    (payload.azp !== undefined && payload.azp !== clientId)) {
    throw new Error('Invalid Google identity')
  }
  return {
    // A verified Google subject remains stable when a user changes their email.
    id: createHash('sha256').update(payload.sub).digest('hex'),
    name: typeof payload.name === 'string' && payload.name ? payload.name : payload.email,
    email: payload.email,
  }
}

export async function createSession(account: Account, { clientId, key }: Config) {
  return new SignJWT({ name: account.name, email: account.email })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(account.id)
    .setIssuer(issuer)
    .setAudience(clientId)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + sessionSeconds)
    .sign(key)
}

export async function readSession(token: string | undefined, config: Config | null): Promise<Account | null> {
  if (!token || !config) return null
  try {
    const { payload } = await jwtVerify(token, config.key, {
      algorithms: ['HS256'], issuer, audience: config.clientId, requiredClaims: ['exp', 'iat', 'sub'],
    })
    if (typeof payload.sub !== 'string' || !payload.sub || typeof payload.name !== 'string' || typeof payload.email !== 'string') return null
    return { id: payload.sub, name: payload.name, email: payload.email }
  } catch {
    return null
  }
}
