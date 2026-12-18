'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useWatchlist } from '@/hooks/use-watchlist'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { StockLogo } from '@/features/market/stock-logo'
import { forex, popular } from '@/features/market/quotes'

export function SectionPage({ title, children, selectStock = true }: {
  title: string
  children: React.ReactNode
  selectStock?: boolean
}) {
  const { selectedStocks, activeSymbol, selectSymbol, isReady } = useWatchlist()
  const path = usePathname()
  const companyOnly = path === '/financials' || path === '/holders'
  const symbols = [...new Set([...selectedStocks, activeSymbol, ...Object.keys(popular)])]
    .filter(symbol => !Object.hasOwn(forex, symbol))
  const marketName = forex[activeSymbol]
  const chartSaved = !selectedStocks.length || selectedStocks.includes(activeSymbol)
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[25px] font-semibold tracking-tight sm:text-[28px]">{title}</h1>
        {selectStock && (
          <Select value={activeSymbol} onValueChange={selectSymbol}>
            <SelectTrigger aria-label="Select instrument" className="max-w-full min-w-36 bg-card data-[size=default]:h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-w-[94vw]">
              <SelectGroup>
                <SelectLabel>Stocks &amp; indices</SelectLabel>
                {symbols.map(symbol => (
                  <SelectItem key={symbol} value={symbol}>
                    <StockLogo symbol={symbol} className="size-6" />{symbol}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectGroup>
                <SelectLabel>Forex &amp; commodities</SelectLabel>
                {Object.entries(forex).map(([symbol, name]) => (
                  <SelectItem key={symbol} value={symbol} textValue={symbol}>
                    <StockLogo symbol={symbol} className="size-6" />{symbol}
                    <span className="max-w-[35vw] truncate text-xs text-muted-foreground">{name}</span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        )}
      </div>
      {!isReady ? <Skeleton className="h-80 rounded-2xl" /> : companyOnly && marketName ? (
        <div className="panel flex flex-col items-center gap-4 px-5 py-12 text-center">
          <StockLogo symbol={activeSymbol} className="size-11" />
          <h2 className="font-semibold">{activeSymbol} · {marketName}</h2>
          <p className="max-w-md text-sm text-muted-foreground">
            Choose a listed company above to see its {path === '/financials' ? 'financial statements' : 'shareholders'}.
            {' '}For {activeSymbol}, explore price history or test the return forecast.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link href="/forecast" className="primary-button">Forecast</Link>
            <Link href={chartSaved ? '/charts' : '/'} className="inline-flex h-10 items-center rounded-lg border px-4 text-sm hover:bg-muted">
              Price chart
            </Link>
          </div>
        </div>
      ) : children}
    </section>
  )
}
