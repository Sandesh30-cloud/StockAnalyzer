'use client'

import { Plus, Star } from 'lucide-react'
import { useWatchlist } from '@/hooks/use-watchlist'
import { percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'
import { changeColor, forex, formatQuote, popular, type Quote } from './quotes'
import { StockLogo } from './stock-logo'
import { Sparkline } from './sparkline'

export function StockRow({ symbol, quote, onSelect, active = false, editable = false }: {
  symbol: string; quote?: Quote; onSelect: () => void; active?: boolean; editable?: boolean
}) {
  const { selectedStocks, addStock, removeStock, maxStocks } = useWatchlist()
  const saved = selectedStocks.includes(symbol)
  const full = !saved && selectedStocks.length >= maxStocks

  return (
    <div className={cn('@container flex items-center gap-2 px-4 transition-colors hover:bg-muted/60 sm:px-5', active && 'bg-primary/[0.075]')}>
      <button onClick={onSelect} aria-pressed={active} aria-label={`View ${symbol} chart`}
        className="flex min-w-0 flex-1 items-center justify-between gap-2 py-[15px] text-left">
        <StockLogo symbol={symbol} className="mr-1" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{symbol}</span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">{forex[symbol] || popular[symbol] || quote?.name || symbol}</span>
        </span>
        {quote && <Sparkline quote={quote} className={cn('h-[29px] w-[22%] max-w-[94px]', editable ? '@max-[320px]:hidden' : '@max-[260px]:hidden')} />}
        <span className="min-w-[74px] text-right text-sm font-medium">
          {formatQuote(symbol, quote?.price, symbol.startsWith('^') ? '' : quote?.currencySymbol)}
          <span className={cn('mt-0.5 block text-xs', changeColor(quote?.change))}>{percent(quote?.change)}</span>
        </span>
      </button>
      {editable && (
        <button onClick={() => saved ? removeStock(symbol) : addStock(symbol)} disabled={full}
          title={full ? 'Watchlist full' : saved ? 'Remove from watchlist' : 'Add to watchlist'}
          className={cn('icon-button disabled:opacity-40', saved && 'text-warning')}
          aria-label={saved ? `Remove ${symbol} from watchlist` : `Add ${symbol} to watchlist`}>
          <Star size={18} fill={saved ? 'currentColor' : 'none'} />
        </button>
      )}
    </div>
  )
}

export type MarketTab = 'Popular' | 'FX & commodities' | 'Watchlist'

export function StockList({ quotes, tab, onTabChange }: {
  quotes: Map<string, Quote>
  tab: MarketTab
  onTabChange: (tab: MarketTab) => void
}) {
  const { selectedStocks, activeSymbol, selectSymbol, setSearchOpen, maxStocks } = useWatchlist()
  const tabs: MarketTab[] = ['Popular', 'FX & commodities', 'Watchlist']
  const watchlist = tab === 'Watchlist'
  const symbols = watchlist ? selectedStocks : Object.keys(tab === 'Popular' ? popular : forex)

  return (
    <section className="panel @container flex flex-col overflow-hidden" aria-label="Markets">
      <div className="flex h-[62px] shrink-0 items-center justify-between gap-1 border-b px-4 @min-[360px]:px-5">
        <div className="flex h-full items-stretch gap-3 @min-[360px]:gap-4">
          {tabs.map(label => (
            <button key={label} aria-label={label} aria-pressed={tab === label} onClick={() => onTabChange(label)}
              className="border-b-2 border-transparent pt-0.5 text-[13px] font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-pressed:border-primary aria-pressed:text-foreground @min-[360px]:text-sm">
              {label === 'FX & commodities' ? (
                <><span className="@min-[385px]:hidden">FX, gold &amp; oil</span><span className="@max-[385px]:hidden">{label}</span></>
              ) : label}
            </button>
          ))}
        </div>
        <button aria-label="Search markets" className="icon-button -mr-1.5" onClick={() => setSearchOpen(true)}><Plus size={19} /></button>
      </div>
      <div className="divide-y divide-border/80">
        {symbols.map(symbol => (
          <StockRow key={symbol} symbol={symbol} quote={quotes.get(symbol)}
            active={symbol === activeSymbol} onSelect={() => selectSymbol(symbol)} editable={watchlist} />
        ))}
      </div>
      {watchlist && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center text-sm text-muted-foreground">
          {!symbols.length && <><Star className="text-primary" /><p>Star a symbol to track it here.</p></>}
          {symbols.length < maxStocks && <button onClick={() => setSearchOpen(true)} className="inline-flex items-center gap-1.5 font-medium text-primary"><Plus size={16} />Add to watchlist</button>}
        </div>
      )}
    </section>
  )
}
