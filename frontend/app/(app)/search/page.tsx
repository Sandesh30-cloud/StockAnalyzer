'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeftRight, ChartCandlestick, Search, Star } from 'lucide-react'
import { useWatchlist } from '@/hooks/use-watchlist'
import { StockRow } from '@/features/market/stock-list'
import { asOf, forex, popular, useMarket } from '@/features/market/quotes'
import { Skeleton } from '@/components/ui/skeleton'
import { DataError } from '@/components/ui/data-error'

export default function SearchPage() {
  const { selectedStocks, selectSymbol, setSearchOpen, maxStocks, isReady } = useWatchlist()
  const router = useRouter()
  const [showForex, setShowForex] = useState(false)
  const suggestions = Object.keys(showForex ? forex : popular)
  const symbols = [...new Set([...selectedStocks, ...suggestions])]
  const { quotes, missing, isSnapshot, error, refresh } = useMarket(symbols)
  function row(symbol: string) {
    return (
      <StockRow key={symbol} editable symbol={symbol} quote={quotes.get(symbol)}
        onSelect={() => { selectSymbol(symbol); router.push('/') }} />
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-semibold tracking-tight">Watchlist</h1>
        <div className="flex gap-2">
          {selectedStocks.length > 0 && <Link href="/charts" className="inline-flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm hover:bg-muted"><ChartCandlestick size={16} />Price charts</Link>}
          {selectedStocks.length >= 2 && <Link href="/compare" className="primary-button"><ArrowLeftRight size={16} />Compare</Link>}
        </div>
      </div>
      <button className="panel flex w-full items-center gap-3 p-4 text-left text-sm text-muted-foreground hover:border-primary" onClick={() => setSearchOpen(true)}>
        <Search size={18} />Search stocks, forex or commodities
      </button>
      {error && <DataError error={error} retry={refresh} />}
      {!error && missing.length > 0 && (
        <p role="status" className="text-sm text-warning">
          Quotes unavailable for {missing.join(', ')}. <button className="underline" onClick={refresh}>Try again</button>
        </p>
      )}
      {isSnapshot && quotes.has('AAPL') && <p className="text-xs text-muted-foreground">Snapshot · {asOf(quotes.get('AAPL')!.asOf, true)}</p>}
      <div className="grid items-start gap-5 md:grid-cols-2">
        <section className="panel overflow-hidden">
          <h2 className="flex items-center justify-between border-b px-5 py-4 font-semibold">Saved symbols<span className="text-sm font-normal text-muted-foreground">{selectedStocks.length} / {maxStocks}</span></h2>
          {!isReady ? <Skeleton className="m-5 h-24" /> : selectedStocks.length > 0 ?
            <div className="divide-y">{selectedStocks.map(row)}</div> :
            <div className="flex flex-col items-center gap-3 px-5 py-12 text-center">
              <Star size={26} className="text-primary" />
              <h3 className="font-semibold">Build your watchlist</h3>
              <p className="max-w-xs text-sm text-muted-foreground">Star up to five stocks, currency pairs or commodities to track their prices.</p>
            </div>}
        </section>
        <section className="panel overflow-hidden">
          <div className="flex gap-4 border-b px-4 text-[13px] font-medium sm:px-5 sm:text-sm" role="group" aria-label="Watchlist suggestions">
            {['Popular stocks', 'FX & commodities'].map(label => (
              <button key={label} aria-pressed={showForex === (label === 'FX & commodities')}
                onClick={() => setShowForex(label === 'FX & commodities')}
                className="border-b-2 border-transparent py-4 text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-foreground">
                {label}
              </button>
            ))}
          </div>
          <div className="divide-y">{suggestions.map(row)}</div>
        </section>
      </div>
    </div>
  )
}
