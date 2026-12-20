'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowDownRight, ArrowRight, ArrowUpRight, RefreshCw } from 'lucide-react'
import useSWR from 'swr'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { NewsList } from '@/features/market/news-list'
import { QuoteChart } from '@/features/market/quote-chart'
import { MarketPulse } from '@/features/market/market-pulse'
import { asOf, benchmarks, changeColor, forex, formatQuote, popular, useMarket, type Quote } from '@/features/market/quotes'
import { Sparkline } from '@/features/market/sparkline'
import { StockList, type MarketTab } from '@/features/market/stock-list'
import { useWatchlist } from '@/hooks/use-watchlist'
import { swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { formatPrice, percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'
import type { NewsAnalysisResponse } from '@/types/news'

function Benchmark({ symbol, quote }: { symbol: string; quote?: Quote }) {
  const { activeSymbol, selectSymbol } = useWatchlist()
  const change = quote?.change
  const Arrow = change != null && change < 0 ? ArrowDownRight : ArrowUpRight
  return (
    <button aria-pressed={activeSymbol === symbol} onClick={() => selectSymbol(symbol)}
      className="panel @container relative flex flex-col items-start gap-1.5 overflow-hidden p-3.5 text-left transition-colors hover:border-primary/60 aria-pressed:border-primary sm:px-5 sm:py-[18px]">
      <span className="text-[13px] font-medium text-muted-foreground sm:text-sm">{benchmarks[symbol]}</span>
      <span className="text-[19px] leading-tight font-semibold tracking-tight sm:text-[23px]">{formatPrice(quote?.price)}</span>
      <span className={cn('flex items-center gap-1 text-xs font-medium sm:text-[13px]', changeColor(change))}>
        {change != null && <Arrow size={15} strokeWidth={2.25} />}
        {percent(change)}
      </span>
      {quote && <Sparkline quote={quote} className="absolute right-[7%] bottom-[14%] h-[20%] w-[31%] @min-[185px]:h-[38%] @min-[185px]:w-[35%]" />}
    </button>
  )
}

function Range({ title, quote, low, high }: {
  title: string; quote: Quote; low: number | null; high: number | null
}) {
  if (low == null || high == null) return null
  const position = high === low ? 50 : Math.min(100, Math.max(0, (quote.price - low) / (high - low) * 100))
  return (
    <div className="space-y-3">
      <h3 className="text-[13px] text-muted-foreground">{title}</h3>
      <div className="relative h-1.5 rounded-full bg-muted">
        <div className="h-full rounded-full bg-chart-1" style={{ width: `${position}%` }} />
        <div className="absolute top-1/2 size-3.5 -translate-1/2 rounded-full border-2 border-card bg-chart-1" style={{ left: `${position}%` }} />
      </div>
      <div className="flex justify-between text-sm font-medium">
        <span>{formatQuote(quote.symbol, low)}</span><span>{formatQuote(quote.symbol, high)}</span>
      </div>
    </div>
  )
}

export default function HomePage() {
  const { activeSymbol, selectedStocks } = useWatchlist()
  const [tab, setTab] = useState<MarketTab>('Popular')
  const standard = [...Object.keys(benchmarks), ...Object.keys(popular)]
  const pairs = tab === 'FX & commodities' ? Object.keys(forex) : []
  const extra = [...new Set([...selectedStocks, activeSymbol])]
    .filter(symbol => !standard.includes(symbol) && !pairs.includes(symbol))
  const main = useMarket(standard)
  const fx = useMarket(pairs)
  const custom = useMarket(extra)
  const quotes = new Map([...main.quotes, ...fx.quotes, ...custom.quotes])
  const quote = quotes.get(activeSymbol)
  const market = pairs.includes(activeSymbol) ? fx : extra.includes(activeSymbol) ? custom : main
  const news = useSWR<NewsAnalysisResponse>(endpoints.newsAnalysis(activeSymbol), swrFetcher, { refreshInterval: 60_000 })
  const benchmark = quotes.get('^GSPC')
  const time = benchmark?.asOf ?? quote?.asOf
  const refreshing = main.isValidating || fx.isValidating || custom.isValidating
  const missing = [...main.missing, ...fx.missing, ...custom.missing]
  const open = benchmark?.sessionStart && benchmark.sessionEnd && !main.isSnapshot &&
    Date.now() / 1000 >= benchmark.sessionStart && Date.now() / 1000 < benchmark.sessionEnd
  function refresh() {
    main.refresh()
    fx.refresh()
    custom.refresh()
    news.mutate()
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className="text-[25px] font-semibold tracking-[-0.035em] sm:text-[28px]">Market overview</h1>
          {benchmark && !main.isSnapshot && !main.error && (
            <span className="hidden items-center gap-2 text-xs font-medium text-muted-foreground md:inline-flex">
              <span className={cn('size-1.5 rounded-full bg-muted-foreground', open && 'bg-success ring-4 ring-success/10')} />
              US market {open ? 'open' : 'closed'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {time && <span>{main.isSnapshot ? 'Snapshot' : main.error ? 'Last quote' : 'As of'} {asOf(time, main.isSnapshot || !!main.error || !open)}</span>}
          <Link href="/intraday" className="inline-flex items-center gap-1.5 font-medium text-primary">Intraday &amp; options <ArrowRight size={15} /></Link>
          <button onClick={refresh} disabled={refreshing} className="icon-button size-8 border bg-card" aria-label="Refresh market data" title="Refresh market data">
            <RefreshCw size={15} className={cn(refreshing && 'animate-spin')} />
          </button>
        </div>
      </div>
      {(main.error || custom.error || fx.error || missing.length > 0) && (
        <p className="text-sm text-warning" role="status">
          {main.error && main.isSnapshot ? 'Market data unavailable. Showing saved prices from the date above.' :
            missing.length ? `Quotes unavailable for ${missing.join(', ')}. Refresh to try again.` :
              'Some quotes are unavailable. Refresh to try again.'}
        </p>
      )}

      <section aria-label="US indices" className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4">
        {Object.keys(benchmarks).map(symbol => <Benchmark key={symbol} symbol={symbol} quote={quotes.get(symbol)} />)}
      </section>

      <div className="grid min-w-0 gap-4 min-[960px]:grid-cols-[minmax(0,1.9fr)_minmax(316px,1fr)] xl:gap-5">
        <QuoteChart quote={quote} loading={market.isValidating} retry={market.refresh} />
        <StockList quotes={quotes} tab={tab} onTabChange={setTab} />
        <div className="col-span-full min-w-0">
          <MarketPulse symbol={activeSymbol} />
        </div>
        <section className="panel space-y-5 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold tracking-tight sm:text-[17px]">Latest news <span className="ml-1 text-sm font-normal text-muted-foreground">· {activeSymbol}</span></h2>
            <Link href="/news" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary">View all <ArrowRight size={14} /></Link>
          </div>
          {news.isLoading ? <Skeleton className="h-28" /> : news.error ?
            <DataError error={news.error} retry={news.mutate} /> :
            <NewsList compact articles={news.data?.articles.slice(0, 3) ?? []} />}
        </section>
        <section className="panel space-y-6 p-5 sm:p-6">
          <h2 className="font-semibold tracking-tight sm:text-[17px]">Price range <span className="ml-1 text-sm font-normal text-muted-foreground">· {activeSymbol}</span></h2>
          {quote ? (
            <>
              <Range quote={quote} title="Day range" low={quote.low} high={quote.high} />
              <Range quote={quote} title="52-week range" low={quote.low52} high={quote.high52} />
              <div className="flex justify-between gap-2 border-t pt-4 text-sm">
                <span className="text-muted-foreground">Previous close</span>
                <span>{formatQuote(activeSymbol, quote.previousClose)}</span>
              </div>
            </>
          ) : <p className="text-sm text-muted-foreground">No quote available</p>}
          <Link href="/forecast" className="inline-flex items-center gap-2 text-sm font-medium text-primary">
            Forecast {activeSymbol} returns <ArrowRight size={15} />
          </Link>
        </section>
      </div>
    </div>
  )
}
