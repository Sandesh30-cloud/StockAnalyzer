'use client'

import { STORAGE_NAMESPACE } from '@/lib/brand'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useAccount } from './account-provider'

const STORAGE_KEY = STORAGE_NAMESPACE + '.watchlist'
const MAX_STOCKS = 5
const tickerPattern = /^[\w^][\w.^&=-]{0,31}$/

interface WatchlistContextValue {
  selectedStocks: string[]
  activeSymbol: string
  selectSymbol: (symbol: string) => void
  addStock: (symbol: string) => void
  removeStock: (symbol: string) => void
  maxStocks: number
  isReady: boolean
  searchOpen: boolean
  setSearchOpen: (open: boolean) => void
}

const WatchlistContext = createContext<WatchlistContextValue | null>(null)

function readWatchlist(raw: string | null): string[] {
  try {
    const stored: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(stored)) return []
    const tickers = stored
      .filter((item): item is string => typeof item === 'string')
      .map(item => item.trim().toUpperCase())
      .filter(item => tickerPattern.test(item))
    return [...new Set(tickers)].slice(0, MAX_STOCKS)
  } catch {
    return []
  }
}

export function WatchlistProvider({ children }: { children: React.ReactNode }) {
  const { account } = useAccount()
  const storageKey = account ? `${STORAGE_KEY}.${account.id}` : STORAGE_KEY
  return <ScopedWatchlist key={storageKey} storageKey={storageKey}>{children}</ScopedWatchlist>
}

function ScopedWatchlist({ children, storageKey }: { children: React.ReactNode; storageKey: string }) {
  const { isLoading } = useAccount()
  const [selectedStocks, setSelectedStocks] = useState<string[]>([])
  const [activeSymbol, selectSymbol] = useState('AAPL')
  const [isReady, setIsReady] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const current = useRef<string[]>([])

  useEffect(() => {
    if (isLoading) return
    function restore(value: string | null) {
      const next = readWatchlist(value)
      const previous = current.current
      current.current = next
      setSelectedStocks(next)
      selectSymbol(symbol => previous.includes(symbol) && !next.includes(symbol) ? next[0] ?? 'AAPL' : symbol)
    }
    try {
      restore(localStorage.getItem(storageKey))
      if (current.current.length) selectSymbol(current.current[0])
    } catch {
      // Private browsing may restrict storage. The in-memory watchlist still works.
    }
    setIsReady(true)
    function onStorage(event: StorageEvent) {
      if (event.key === storageKey || event.key === null) restore(event.newValue)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [isLoading, storageKey])

  const save = useCallback((next: string[]) => {
    current.current = next
    setSelectedStocks(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      toast.info('Storage unavailable. Changes will last for this visit.')
    }
  }, [storageKey])

  const addStock = useCallback((symbol: string) => {
    if (!isReady) {
      toast.info('Your watchlist is loading. Try again in a moment.')
      return
    }
    const ticker = symbol.trim().toUpperCase()
    if (!tickerPattern.test(ticker) || current.current.includes(ticker)) return
    if (current.current.length >= MAX_STOCKS) {
      toast.info('Remove a symbol to make room in your watchlist.')
      return
    }
    save([...current.current, ticker])
    selectSymbol(ticker)
    toast.success(`${ticker} added to your watchlist`)
  }, [isReady, save])

  const removeStock = useCallback((symbol: string) => {
    if (!isReady || !current.current.includes(symbol)) return
    const next = current.current.filter(item => item !== symbol)
    save(next)
    selectSymbol(active => active === symbol ? next[0] ?? 'AAPL' : active)
    toast.info(`${symbol} removed from your watchlist`)
  }, [isReady, save])

  return (
    <WatchlistContext.Provider value={{
      selectedStocks, activeSymbol, selectSymbol, addStock, removeStock,
      maxStocks: MAX_STOCKS, isReady, searchOpen, setSearchOpen,
    }}>
      {children}
    </WatchlistContext.Provider>
  )
}

export function useWatchlist() {
  const context = useContext(WatchlistContext)
  if (!context) throw new Error('useWatchlist must be used within WatchlistProvider')
  return context
}
