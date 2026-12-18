'use client'

import useSWR from 'swr'
import { ArrowDown, ArrowUp, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { changeColor, forex, formatQuote } from '@/features/market/quotes'
import { StockLogo } from '@/features/market/stock-logo'
import { swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { formatCompactCurrency, formatValue, percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'
import type { ComparisonStock } from '@/types/stock'

interface Stock extends ComparisonStock {
  instrumentNote?: string
  fiftyTwoWeekHigh?: number | null
  fiftyTwoWeekLow?: number | null
  drawdownPercent?: number | null
  score?: number | null
}

interface Metric {
  label: string
  key: keyof Stock
  format?: (value: number, stock: Stock) => string
  highlight?: 'highest' | 'lowest'
}

function money(value: number, stock: Stock) {
  return formatQuote(stock.symbol, value, stock.symbol.startsWith('^') ? '' : stock.currencySymbol)
}

function financialAmount(value: number, stock: Stock) {
  return formatCompactCurrency(value, stock.financialCurrencySymbol ?? stock.currencySymbol)
}

const metrics: Metric[] = [
  { label: 'Last price', key: 'price', format: money },
  { label: 'Day change', key: 'change', format: percent },
  { label: 'Market cap', key: 'marketCap', format: (value, stock) => formatCompactCurrency(value, stock.currencySymbol) },
  { label: '52-week high', key: 'fiftyTwoWeekHigh', format: money },
  { label: '52-week low', key: 'fiftyTwoWeekLow', format: money },
  { label: 'From 52-week high', key: 'drawdownPercent', format: percent },
  { label: 'Revenue', key: 'revenue', format: financialAmount },
  { label: 'Net profit', key: 'netProfit', format: financialAmount },
  { label: 'Return on equity', key: 'roe', format: value => formatValue(value, '%'), highlight: 'highest' },
  { label: 'P/E ratio', key: 'pe', highlight: 'lowest' },
  { label: 'Forward P/E', key: 'forwardPE' },
  { label: 'Debt / equity', key: 'debtToEquity', highlight: 'lowest' },
  { label: 'EPS', key: 'eps', format: money },
  { label: 'Dividend yield', key: 'dividendYield', format: value => formatValue(value * 100, '%'), highlight: 'highest' },
  { label: 'Beta', key: 'beta' },
  { label: 'Model score', key: 'score' },
]

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function getComparisonScore({ roe, pe, debtToEquity }: Stock): number | null {
  if (!finite(roe) || !finite(pe) || !finite(debtToEquity) || pe <= 0 || debtToEquity < 0) return null
  return Number((roe - pe * 0.2 - debtToEquity * 10).toFixed(2))
}

function extreme(stocks: Stock[], key: keyof Stock, direction: 'highest' | 'lowest') {
  const values = stocks.map(stock => stock[key]).filter(finite).filter(value => {
    if (key === 'pe') return value > 0
    if (key === 'debtToEquity') return value >= 0
    return true
  })
  if (new Set(values).size < 2) return null
  return direction === 'highest' ? Math.max(...values) : Math.min(...values)
}

async function fetchComparison(url: string) {
  const { comparison } = await swrFetcher<{ comparison: Stock[] }>(url)
  const stocks = comparison.filter(stock => !stock.error)
  if (!stocks.length) throw new Error('No comparison data is available for these instruments.')
  return stocks.map(stock => ({ ...stock, score: getComparisonScore(stock) }))
}

export function ComparisonTable({ symbols }: { symbols: string[] }) {
  const { data: stocks, error, isValidating, mutate } = useSWR(
    symbols.length >= 2 ? endpoints.compare(symbols) : null,
    fetchComparison,
    { refreshInterval: 60_000 },
  )

  if (symbols.length < 2) {
    return <p className="panel p-6 text-sm text-muted-foreground">Select at least two instruments to compare.</p>
  }
  if (!stocks) {
    if (error) return <DataError error={error} retry={() => mutate()} />
    return (
      <div role="status" className="panel space-y-3 p-5">
        <p className="text-sm text-muted-foreground">Loading comparison…</p>
        {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-10 w-full" />)}
      </div>
    )
  }

  const missing = symbols.filter(symbol => !stocks.some(stock => stock.symbol === symbol))
  const hasForex = stocks.some(stock => Object.hasOwn(forex, stock.symbol))
  const visibleMetrics = metrics.filter(({ key }) => stocks.some(stock => finite(stock[key])))
  const summaries = [
    { key: 'score', label: 'Highest model score', value: extreme(stocks, 'score', 'highest') },
    { key: 'change', label: 'Highest daily change', value: extreme(stocks, 'change', 'highest') },
  ] as const

  return (
    <div className="min-w-0 space-y-4">
      {(error || missing.length > 0) && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-warning/10 px-4 py-2 text-sm text-warning">
          <span>{error ? 'Refresh failed. Showing the last available figures.' : `Figures unavailable for ${missing.join(', ')}.`}</span>
          <Button variant="ghost" size="sm" disabled={isValidating} onClick={() => mutate()}>
            <RefreshCw />Retry
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-4 empty:hidden">
        {summaries.map(({ key, label, value }) => {
          if (value === null) return null
          const symbols = stocks.filter(stock => stock[key] === value).map(stock => stock.symbol)
          return (
            <div key={key} className="panel flex grow basis-[260px] flex-wrap items-center justify-between gap-2 p-4 sm:px-6 sm:py-5">
              <div>
                <h2 className="text-sm text-muted-foreground">{label}</h2>
                <p className="mt-1 text-lg font-semibold tracking-tight">{symbols.join(', ')}</p>
              </div>
              <p className={cn('text-xl font-semibold tracking-tight', key === 'change' ? changeColor(value) : 'text-primary')}>
                {key === 'change' ? percent(value) : formatValue(value)}
              </p>
            </div>
          )
        })}
      </div>

      <div className="panel overflow-hidden [&_[data-slot=table-container]]:max-h-[72dvh]">
        <Table aria-label="Market comparison" className="text-[13px] sm:text-sm">
          <TableHeader className="sticky top-0 z-10 bg-card">
            <TableRow className="hover:bg-card">
              <TableHead scope="col" className="sticky left-0 z-10 w-[22%] min-w-[108px] bg-card px-4 text-muted-foreground sm:px-6">
                Metric
              </TableHead>
              {stocks.map(stock => (
                <TableHead key={stock.symbol} scope="col" className="min-w-[128px] px-3 py-4 text-center">
                  <div className="flex items-center justify-center gap-2 font-semibold">
                    <StockLogo symbol={stock.symbol} className="size-7" />
                    {stock.symbol}
                  </div>
                  <div className="mx-auto mt-2 max-w-[200px] text-xs font-normal whitespace-normal text-muted-foreground">
                    {stock.name}
                  </div>
                  {stock.instrumentNote && (
                    <p className="mx-auto mt-1 max-w-[200px] text-xs font-normal whitespace-normal text-warning">
                      {stock.instrumentNote}
                    </p>
                  )}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableHead scope="row" className="sticky left-0 bg-card px-4 text-muted-foreground sm:px-6">
                {hasForex ? 'Market / sector' : 'Sector'}
              </TableHead>
              {stocks.map(stock => (
                <TableCell key={stock.symbol} className="text-center whitespace-normal">
                  {stock.sector && stock.sector !== 'N/A' ? stock.sector : '—'}
                </TableCell>
              ))}
            </TableRow>
            {visibleMetrics.map(({ label, key, format, highlight }) => {
              const target = highlight ? extreme(stocks, key, highlight) : null
              const Arrow = highlight === 'highest' ? ArrowUp : ArrowDown
              return (
                <TableRow key={key} className="group">
                  <TableHead scope="row" className="sticky left-0 bg-card px-4 py-2 text-muted-foreground whitespace-normal group-hover:bg-muted sm:px-6">
                    {label}
                  </TableHead>
                  {stocks.map(stock => {
                    const value = stock[key]
                    if (!finite(value)) {
                      return <TableCell key={stock.symbol} className="text-center text-muted-foreground">—</TableCell>
                    }
                    const highlighted = target === value
                    return (
                      <TableCell key={stock.symbol} className="text-center">
                        <span className={cn(
                          'inline-flex items-center gap-1 rounded-md px-2 py-0.5',
                          key === 'change' && changeColor(value),
                          highlighted && 'bg-primary/10 font-medium text-primary',
                        )}>
                          {highlighted && (
                            <span title={`The ${highlight} reported ${label.toLowerCase()}`}>
                              <Arrow size={13} /><span className="sr-only">{highlight} value</span>
                            </span>
                          )}
                          {format ? format(value, stock) : formatValue(value)}
                        </span>
                      </TableCell>
                    )
                  })}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        {visibleMetrics.some(({ key }) => key === 'score') && (
          <p className="border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground sm:px-6">
            Stock model score = ROE (%) − 0.2 × P/E − 10 × debt/equity. Requires positive earnings and nonnegative leverage.
          </p>
        )}
      </div>
    </div>
  )
}
