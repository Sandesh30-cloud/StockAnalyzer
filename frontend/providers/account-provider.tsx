'use client'

import { STORAGE_NAMESPACE } from '@/lib/brand'
import { createContext, useCallback, useContext, useEffect } from 'react'
import useSWR from 'swr'
import type { Account } from '@/lib/auth/google'

interface Session {
  configured: boolean
  account: Account | null
}

interface AccountState extends Session {
  isLoading: boolean
  error: boolean
  refresh: () => Promise<Session | undefined>
}

const AccountContext = createContext<AccountState | null>(null)
const changeKey = STORAGE_NAMESPACE + '.account-change'

async function fetchSession(url: string): Promise<Session> {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new Error('Could not check your account.')
  return response.json()
}

export function AccountProvider({ children }: { children: React.ReactNode }) {
  const { data, error, isLoading, mutate } = useSWR<Session>('/auth/session', fetchSession, {
    refreshInterval: 5 * 60_000, dedupingInterval: 2_000, errorRetryCount: 2,
  })

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === changeKey) void mutate()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [mutate])

  // Keep the callback stable so a background revalidation cannot replace the
  // active Google button's nonce while its popup is open.
  const refresh = useCallback(async () => {
    const session = await mutate(fetchSession('/auth/session'), { revalidate: false })
    try {
      localStorage.setItem(changeKey, String(Date.now()))
    } catch {
      // Private browsing can restrict storage. Focus also revalidates the session.
    }
    return session
  }, [mutate])

  return (
    <AccountContext.Provider value={{
      account: data?.account ?? null, configured: data?.configured ?? false, isLoading, error: !!error, refresh,
    }}>
      {children}
    </AccountContext.Provider>
  )
}

export function useAccount() {
  const context = useContext(AccountContext)
  if (!context) throw new Error('useAccount must be used within AccountProvider')
  return context
}
