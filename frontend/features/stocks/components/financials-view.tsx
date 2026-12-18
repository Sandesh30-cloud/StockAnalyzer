'use client'

import { useState } from 'react'
import { Search } from 'lucide-react'
import useSWR from 'swr'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useWatchlist } from '@/hooks/use-watchlist'
import { swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { formatCompactCurrency, formatPrice } from '@/lib/format/currency'

interface FinancialData {
  symbol: string
  title: string
  currency?: string
  currencySymbol?: string
  periods: string[]
  data: Array<{
    item: string
    [key: string]: string | number | null
  }>
}

const statements = [
  { value: 'income', label: 'Income statement', shortLabel: 'Income' },
  { value: 'balance', label: 'Balance sheet', shortLabel: 'Balance' },
  { value: 'cashflow', label: 'Cash flow', shortLabel: 'Cash flow' },
]

// Put the most useful totals first, retaining the source order for all other items.
const totals = [
  'Total Revenue', 'Gross Profit', 'Operating Income', 'Net Income', 'Diluted EPS',
  'Total Assets', 'Total Liabilities Net Minority Interest', 'Stockholders Equity', 'Total Debt',
  'Operating Cash Flow', 'Investing Cash Flow', 'Financing Cash Flow', 'Free Cash Flow',
]
const shares = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 })
const rate = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 })

function rowOrder(item: string) {
  const rank = totals.indexOf(item)
  return rank === -1 ? totals.length : rank
}

function formatItem(item: string, value: number | string | null, currency: string) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  if (/\b(tax rate|margin|percent|growth)\b/i.test(item)) return rate.format(value)
  if (/\b(EPS|per share)\b/i.test(item)) return formatPrice(value, currency)
  if (/\b(shares|share issued)\b/i.test(item)) return shares.format(value)
  return formatCompactCurrency(value, currency)
}

function FinancialTable({ statement }: { statement: FinancialData }) {
  const [filter, setFilter] = useState('')
  const { data, title, symbol, periods, currency, currencySymbol } = statement
  if (!data?.length || !periods?.length) {
    return <p className="py-14 text-center text-sm text-muted-foreground">No statements available for {symbol}.</p>
  }

  const term = filter.trim().toLowerCase()
  const rows = data
    .filter(row => row.item.toLowerCase().includes(term))
    .sort((a, b) => rowOrder(a.item) - rowOrder(b.item))

  return (
    <div className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-6">
        <h2 className="font-semibold tracking-tight">
          Annual figures
          {currency && <span className="ml-2 text-sm font-normal text-muted-foreground">· {currency}</span>}
        </h2>
        <label className="flex h-9 w-full items-center gap-2 rounded-lg border bg-background px-3 text-muted-foreground focus-within:border-primary sm:w-60">
          <Search size={16} />
          <input
            type="search"
            aria-label="Filter line items"
            placeholder="Filter line items"
            className="min-w-0 flex-1 text-sm text-foreground outline-none placeholder:text-muted-foreground"
            value={filter}
            onChange={event => setFilter(event.target.value)}
          />
        </label>
      </div>
      {rows.length === 0 ? (
        <p role="status" className="py-12 text-center text-sm text-muted-foreground">No matching line items.</p>
      ) : (
        <div tabIndex={0} role="region" aria-label={title} className="max-h-[65dvh] overflow-auto border-t focus-visible:outline-offset-[-2px]">
          <table aria-label={symbol + ' ' + title} className="w-full border-separate border-spacing-0 text-right text-[13px] sm:text-sm">
            <thead className="sticky top-0 z-10 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="sticky left-0 z-10 border-b bg-muted px-4 py-3 text-left font-medium sm:px-6">Line item</th>
                {periods.map(period => (
                  <th key={period} scope="col" className="min-w-28 border-b bg-muted px-4 py-3 font-medium whitespace-nowrap sm:px-6">
                    {period}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.item + index} className="group hover:bg-muted">
                  <th scope="row" className="sticky left-0 w-[38%] min-w-32 border-b bg-card px-4 py-3 text-left font-medium wrap-anywhere group-hover:bg-muted sm:min-w-60 sm:px-6">
                    {row.item}
                  </th>
                  {periods.map(period => {
                    const value = row[period]
                    return (
                      <td key={period} className="border-b px-4 py-3 whitespace-nowrap sm:px-6"
                        title={typeof value === 'number' ? value.toLocaleString('en-US', { maximumFractionDigits: 8 }) : undefined}>
                        {formatItem(row.item, value, currencySymbol ?? '')}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export function FinancialsView() {
  const { activeSymbol } = useWatchlist()
  const [statement, setStatement] = useState('income')
  const { data, error, isLoading, mutate } = useSWR<FinancialData>(
    endpoints.financials(activeSymbol, statement),
    swrFetcher,
  )

  return (
    <Tabs value={statement} onValueChange={setStatement} className="min-w-0 gap-4">
      <TabsList aria-label="Financial statement" className="max-w-full p-1 max-sm:w-full">
        {statements.map(({ value, label, shortLabel }) => (
          <TabsTrigger key={value} value={value} aria-label={label} className="px-2 max-sm:flex-1 max-sm:text-xs sm:px-4">
            <span className="sm:hidden">{shortLabel}</span>
            <span className="max-sm:hidden">{label}</span>
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={statement} className="min-w-0">
        {isLoading ? (
          <Skeleton role="status" aria-label="Loading financial statements" className="h-96 rounded-2xl" />
        ) : error || !data ? (
          <div className="panel"><DataError error={error ?? 'Statements unavailable.'} retry={() => mutate()} /></div>
        ) : (
          <FinancialTable key={activeSymbol + statement} statement={data} />
        )}
      </TabsContent>
    </Tabs>
  )
}
