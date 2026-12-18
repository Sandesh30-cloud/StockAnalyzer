import { NextRequest, NextResponse } from 'next/server'
import {
  authConfig, challengeCookie, cookieOptions, readSession, sameOrigin, sessionCookie,
} from '@/lib/auth/google'

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: NextRequest) {
  const config = authConfig()
  const account = await readSession(request.cookies.get(sessionCookie)?.value, config)
  return NextResponse.json({ configured: !!config, account }, { headers })
}

export function DELETE(request: NextRequest) {
  if (!sameOrigin(request)) return new NextResponse(null, { status: 403, headers })
  const response = new NextResponse(null, { status: 204, headers })
  response.cookies.set(sessionCookie, '', cookieOptions(request, 0))
  response.cookies.set(challengeCookie, '', cookieOptions(request, 0))
  return response
}
