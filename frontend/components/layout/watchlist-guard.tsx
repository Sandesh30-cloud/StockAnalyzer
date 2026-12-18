'use client'

import { Plus, X } from 'lucide-react'
import { popular } from '@/features/market/quotes'
import { StockLogo } from '@/features/market/stock-logo'
import { useWatchlist } from '@/hooks/use-watchlist'

export function WatchlistGuard({ children, minStocks = 1 }: {
  children: (symbols: string[]) => React.ReactNode
  minStocks?: number
}) {
  const { activeSymbol, selectedStocks, removeStock, addStock, setSearchOpen, maxStocks } = useWatchlist()
  const preview = !selectedStocks.length && minStocks === 1
  const symbols = preview ? [activeSymbol] : selectedStocks
  const suggestions = [...new Set([activeSymbol, 'XAUUSD', 'USOIL', 'EURUSD', ...Object.keys(popular)])].filter(symbol => !symbols.includes(symbol))

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {symbols.map(symbol => (
          <div key={symbol} className="inline-flex h-10 items-center gap-2 rounded-lg border bg-card pr-2 pl-3 text-sm font-medium">
            <StockLogo symbol={symbol} className="size-6" />{symbol}
            {preview ? (
              <button aria-label={`Add ${symbol} to watchlist`} onClick={() => addStock(symbol)} className="icon-button size-6"><Plus size={15} /></button>
            ) : (
              <button aria-label={`Remove ${symbol}`} onClick={() => removeStock(symbol)} className="icon-button size-6"><X size={15} /></button>
            )}
          </div>
        ))}
        {symbols.length < maxStocks && (
          <button className="flex h-10 items-center gap-2 rounded-lg border border-dashed px-3 text-sm font-medium text-primary hover:bg-accent" onClick={() => setSearchOpen(true)}>
            <Plus size={16} />Add to watchlist
          </button>
        )}
      </div>
      {symbols.length >= minStocks ? children(symbols) : (
        <div className="panel flex flex-col items-center gap-4 px-4 py-12 text-center">
          <h2 className="text-lg font-medium">{symbols.length ? 'Add another symbol to compare' : 'Choose two or more symbols to compare'}</h2>
          <div className="flex flex-wrap justify-center gap-2">
            {suggestions.slice(0, 5).map(symbol => (
              <button className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-muted" key={symbol} onClick={() => addStock(symbol)}>
                <StockLogo symbol={symbol} className="size-6" />{symbol}<Plus size={15} />
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
