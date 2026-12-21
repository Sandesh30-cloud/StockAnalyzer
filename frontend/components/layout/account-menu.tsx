'use client'

import { APP_NAME } from '@/lib/brand'
import { useEffect, useRef, useState } from 'react'
import Script from 'next/script'
import * as Dialog from '@radix-ui/react-dialog'
import { CircleUserRound, LoaderCircle, LogOut, X } from 'lucide-react'
import { toast } from 'sonner'
import { useAccount } from '@/providers/account-provider'

interface GoogleIdentity {
  initialize(options: {
    client_id: string
    nonce: string
    callback: (result: { credential: string }) => void
  }): void
  renderButton(element: HTMLElement, options: Record<string, string>): void
}

function GoogleButton() {
  const { refresh } = useAccount()
  const container = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!ready || !container.current) return
    const target = container.current
    const controller = new AbortController()
    const { signal } = controller

    async function signIn({ credential }: { credential: string }) {
      if (signal.aborted) return
      setPending(true)
      try {
        const response = await fetch('/auth/google', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ credential }), signal: AbortSignal.timeout(15_000),
        })
        if (!response.ok || !(await refresh())?.account) throw new Error()
        toast.success('Signed in with Google')
      } catch {
        setError('Could not verify your sign-in. Check that cookies are enabled and try again.')
      } finally {
        setPending(false)
      }
    }

    async function initialize() {
      const response = await fetch('/auth/google', {
        headers: { 'X-Auth-Request': 'google' }, cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      })
      if (!response.ok) throw new Error()
      const { clientId, nonce } = await response.json()
      if (signal.aborted) return
      const google = (window as Window & { google?: { accounts: { id: GoogleIdentity } } }).google
      if (!google) throw new Error()
      google.accounts.id.initialize({ client_id: clientId, nonce, callback: signIn })
      google.accounts.id.renderButton(target, { type: 'standard', theme: 'outline', size: 'large', text: 'signin_with' })
    }
    initialize().catch(() => {
      if (!signal.aborted) setError('Could not start Google sign-in. Please try again.')
    })
    return () => {
      controller.abort()
      target.replaceChildren()
    }
  }, [ready, refresh, attempt])

  return (
    <div className="text-center">
      <Script src="https://accounts.google.com/gsi/client" onReady={() => setReady(true)}
        onError={() => setError('Google sign-in could not load. Check your connection or browser settings.')} />
      {!error && (!ready || pending) && <p className="text-sm text-muted-foreground">{pending ? 'Signing in…' : 'Loading Google…'}</p>}
      <div ref={container} className={error || pending ? 'hidden' : 'flex min-h-10 justify-center'} />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {error && ready && (
        <button className="mt-2 text-sm font-medium text-primary" onClick={() => {
          setError('')
          setAttempt(value => value + 1)
        }}>Try again</button>
      )}
    </div>
  )
}

export function AccountMenu() {
  const { account, configured, isLoading, error, refresh } = useAccount()
  const [signingOut, setSigningOut] = useState(false)

  async function signOut() {
    setSigningOut(true)
    try {
      const response = await fetch('/auth/session', { method: 'DELETE', signal: AbortSignal.timeout(8000) })
      if (!response.ok || (await refresh())?.account) throw new Error()
      toast.success('Signed out')
    } catch {
      toast.error('Could not confirm sign-out. Please try again.')
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <button aria-label={account ? 'Manage account' : 'Sign in'} title={account?.name || 'Sign in'}
          className="flex h-9 shrink-0 items-center justify-center gap-2 rounded-full border bg-card text-sm font-medium hover:bg-muted max-sm:w-9 sm:h-10 sm:min-w-10 sm:rounded-xl sm:px-3">
          {isLoading ? <LoaderCircle size={17} className="animate-spin" /> : account ? (
            <span className="font-semibold text-primary">{account.name.slice(0, 1).toUpperCase()}</span>
          ) : <><CircleUserRound size={18} /><span className="hidden sm:inline">Sign in</span></>}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm" />
        <Dialog.Content className="panel fixed top-1/2 left-1/2 z-50 w-[min(92vw,390px)] -translate-1/2 space-y-5 p-5 shadow-xl sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <Dialog.Title className="text-lg font-semibold">{account ? 'Your account' : 'Sign in to ' + APP_NAME}</Dialog.Title>
            <Dialog.Close className="icon-button" aria-label="Close account"><X size={18} /></Dialog.Close>
          </div>
          {account && <div className="break-words">
            <p className="font-semibold">{account.name}</p>
            <p className="text-sm text-muted-foreground">{account.email}</p>
          </div>}
          <Dialog.Description className="text-sm leading-relaxed text-muted-foreground">
            {account ? 'Your watchlist stays in this browser. Signing out restores the guest watchlist.'
              : 'Keep a separate watchlist for your Google account in this browser. Your guest list stays available when you sign out.'}
          </Dialog.Description>
          {account ? (
            <button className="primary-button w-full" disabled={signingOut} onClick={signOut}>
              <LogOut size={16} />{signingOut ? 'Signing out…' : 'Sign out'}
            </button>
          ) : isLoading ? <p role="status">Checking your account…</p> : error ? (
            <button className="primary-button w-full" onClick={() => {
              void refresh().catch(() => toast.error('Could not check your account. Please try again.'))
            }}>Retry account check</button>
          ) : configured ? <GoogleButton /> : (
            <div className="rounded-xl bg-muted p-4 text-sm">
              <p className="font-medium">Google sign-in needs setup</p>
              <p className="mt-1 text-muted-foreground">The site owner needs to configure Google sign-in. You can still use every market tool as a guest.</p>
            </div>
          )}
          {!account && <Dialog.Close className="w-full text-sm font-medium text-primary">Continue as guest</Dialog.Close>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
