import { randomBytes } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import {
  authConfig, challengeCookie, cookieOptions, createSession, sameOrigin,
  sessionCookie, sessionSeconds, verifyGoogle,
} from '@/lib/auth/google'

const headers = { 'Cache-Control': 'private, no-store' }

export function GET(request: NextRequest) {
  if (request.headers.get('x-auth-request') !== 'google') return new NextResponse(null, { status: 403, headers })
  const config = authConfig()
  if (!config) return new NextResponse(null, { status: 503, headers })
  const nonce = randomBytes(32).toString('base64url')
  const response = NextResponse.json({ clientId: config.clientId, nonce }, { headers })
  response.cookies.set(challengeCookie, nonce, cookieOptions(request, 600))
  return response
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return new NextResponse(null, { status: 403, headers })
  const config = authConfig()
  if (!config) return new NextResponse(null, { status: 503, headers })
  const nonce = request.cookies.get(challengeCookie)?.value
  if (!nonce || request.headers.get('content-type') !== 'application/json') {
    return new NextResponse(null, { status: 400, headers })
  }

  const body = await request.json().catch(() => null)
  if (typeof body?.credential !== 'string' || body.credential.length > 8192) {
    return new NextResponse(null, { status: 400, headers })
  }

  const account = await verifyGoogle(body.credential, nonce, config.clientId).catch(() => null)
  const response = new NextResponse(null, { status: account ? 204 : 401, headers })
  response.cookies.set(challengeCookie, '', cookieOptions(request, 0))
  if (account) {
    response.cookies.set(sessionCookie, await createSession(account, config), cookieOptions(request, sessionSeconds))
  }
  return response
}
