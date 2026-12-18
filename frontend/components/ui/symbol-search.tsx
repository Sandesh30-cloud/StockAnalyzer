'use client'

import * as Dialog from '@radix-ui/react-dialog'
import { Check, LoaderCircle, Plus, Search, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { StockLogo } from '@/features/market/stock-logo'
import { changeColor, forex, formatQuote, popular } from '@/features/market/quotes'
import { useWatchlist } from '@/hooks/use-watchlist'
import { swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { percent } from '@/lib/format/currency'
import type { SearchStockResponse, StockResult } from '@/types/stock'

type Match = Pick<StockResult, 'symbol' | 'name' | 'exchange' | 'price' | 'currencySymbol' | 'change'>

function quickMatches(term: string): Match[] {
  const query = term.toLowerCase().replace(/[\s/-]/g, '')
  if (term && query.length < 2) return []
  return Object.entries(forex).flatMap(([symbol, name]) => {
    const commodity = symbol === 'XAUUSD' || symbol === 'USOIL'
    const keywords = commodity ? 'commodity commodities futures forex fx' : 'forex fx currency'
    if (query && ![symbol, name, keywords].some(value => value.toLowerCase().replace(/[\s/-]/g, '').includes(query))) return []
    return [{ symbol, name, exchange: commodity ? 'Commodity' : 'Forex', price: null, change: null }]
  })
}

function SearchResults() {
  const router = useRouter()
  const { selectedStocks, maxStocks, selectSymbol, addStock, setSearchOpen } = useWatchlist()
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const [showForex, setShowForex] = useState(false)
  const term = input.trim()
  useEffect(() => {
    const timer = setTimeout(() => setQuery(term), 300)
    return () => clearTimeout(timer)
  }, [term])

  const pairs = term || showForex ? quickMatches(term) : []
  const local = pairs.some(pair => pair.symbol === term.toUpperCase().replace(/[\s/-]/g, '')) || /^(forex|fx|commodities)$/i.test(term)
  const { data, error, isLoading } = useSWR<SearchStockResponse>(
    query && query === term && !local ? endpoints.searchStock(query) : null,
    swrFetcher,
    { shouldRetryOnError: false },
  )
  const busy = !local && (term !== query || isLoading)
  const suggestions = Object.entries(popular)
    .filter(([symbol, name]) => `${symbol} ${name}`.toLowerCase().includes(term.toLowerCase()))
    .map(([symbol, name]) => ({ symbol, name, price: null, change: null }))
  const stocks = data?.results?.length ? data.results : suggestions
  const results: Match[] = !term && showForex ? pairs
    : [...pairs, ...stocks.filter(stock => !pairs.some(pair => pair.symbol === stock.symbol))]
  const full = selectedStocks.length >= maxStocks
  const activeIndex = highlight < results.length ? highlight : 0

  function open(symbol: string) {
    selectSymbol(symbol)
    setSearchOpen(false)
    router.push('/')
  }

  return (
    <>
      <div className="flex items-center gap-3 border-b px-5">
        <Search size={20} className="text-muted-foreground" />
        <input
          autoFocus
          aria-label="Company, ticker, forex or commodity"
          aria-controls="stock-results"
          aria-describedby={results.length ? `match-${activeIndex}` : undefined}
          className="h-16 min-w-0 flex-1 outline-none placeholder:text-muted-foreground"
          placeholder="Search stocks, forex or commodities"
          maxLength={100}
          autoComplete="off"
          value={input}
          onChange={event => { setInput(event.target.value); setHighlight(0) }}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              if (results[activeIndex]) open(results[activeIndex].symbol)
              else setQuery(term)
            }
            if (results.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault()
              const next = (activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length
              setHighlight(next)
              document.getElementById(`match-${next}`)?.scrollIntoView({ block: 'nearest' })
            }
          }}
        />
        {busy && <LoaderCircle size={17} className="animate-spin text-muted-foreground" />}
        <Dialog.Close aria-label="Close search" className="icon-button"><X size={19} /></Dialog.Close>
      </div>
      <div id="stock-results" className="min-h-0 overflow-auto p-2">
        <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-muted-foreground" aria-live="polite">
          {term ? <span>{busy ? 'Searching…' : 'Search results'}</span> : (
            <div className="flex gap-3 font-medium">
              <button aria-pressed={!showForex} onClick={() => { setShowForex(false); setHighlight(0) }}
                className="py-1 aria-pressed:text-primary">Stocks</button>
              <button aria-pressed={showForex} onClick={() => { setShowForex(true); setHighlight(0) }}
                className="py-1 aria-pressed:text-primary">FX, gold &amp; oil</button>
            </div>
          )}
          <span>Watchlist · {selectedStocks.length}/{maxStocks}</span>
        </div>
        {error && <p role="alert" className="px-3 py-2 text-sm text-warning">{error.message}</p>}
        {full && <p className="px-3 pb-2 text-sm text-muted-foreground">Remove a symbol from your watchlist to add another.</p>}
        {!busy && !error && !results.length && (
          <p className="py-10 text-center text-sm text-muted-foreground">No matches. Try AAPL, RELIANCE.NS or EUR/USD.</p>
        )}
        {results.map((stock, index) => {
          const saved = selectedStocks.includes(stock.symbol)
          return (
            <div id={`match-${index}`} key={stock.symbol} className="flex items-center gap-2 rounded-xl px-3 hover:bg-muted/70 data-[active=true]:bg-muted/70" data-active={index === activeIndex}>
              <button onClick={() => open(stock.symbol)} className="flex min-w-0 flex-1 items-center gap-3 py-3 text-left">
                <StockLogo symbol={stock.symbol} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{stock.symbol} <span className="ml-1 text-xs font-normal text-muted-foreground">{stock.exchange}</span></span>
                  <span className="block truncate text-xs text-muted-foreground">{stock.name}</span>
                </span>
                {stock.price != null && (
                  <span className="hidden text-right text-sm sm:block">
                    {formatQuote(stock.symbol, stock.price, stock.currencySymbol)}
                    <span className={`block text-xs ${changeColor(stock.change)}`}>{percent(stock.change)}</span>
                  </span>
                )}
              </button>
              <button
                disabled={saved || full}
                className="inline-flex h-9 items-center gap-1 rounded-lg bg-accent px-2.5 text-xs font-medium text-primary hover:bg-primary/20 disabled:bg-transparent disabled:text-muted-foreground"
                aria-label={saved ? `${stock.symbol} saved` : `Add ${stock.symbol} to watchlist`}
                onClick={() => addStock(stock.symbol)}
              >
                {saved ? <><Check size={15} />Saved</> : <><Plus size={15} />Add</>}
              </button>
            </div>
          )
        })}
      </div>
      <div className="flex items-center justify-between border-t px-5 py-3 text-xs text-muted-foreground">
        <span>Select a symbol to view its chart</span>
        <button className="font-medium text-primary" onClick={() => { setSearchOpen(false); router.push('/search') }}>View watchlist</button>
      </div>
    </>
  )
}

export function SymbolSearch() {
  const { searchOpen, setSearchOpen } = useWatchlist()
  return (
    <Dialog.Root open={searchOpen} onOpenChange={setSearchOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
        <Dialog.Content aria-describedby={undefined} className="fixed top-[9dvh] left-1/2 z-50 flex max-h-[82dvh] w-[min(94vw,590px)] -translate-x-1/2 flex-col rounded-2xl border bg-card shadow-2xl outline-none">
          <Dialog.Title className="sr-only">Search markets</Dialog.Title>
          <SearchResults />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
