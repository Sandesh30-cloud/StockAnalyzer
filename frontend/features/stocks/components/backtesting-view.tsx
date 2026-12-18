'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { Badge } from '@/components/ui/badge'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { formatQuote } from '@/features/market/quotes'
import { StockLogo } from '@/features/market/stock-logo'
import { useWatchlist } from '@/hooks/use-watchlist'
import { swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { formatValue, percent } from '@/lib/format/currency'
import type { BacktestResponse } from '@/types/backtest'
import { StrategyComparison } from './strategy-comparison'

const periods = [
  ['6mo', '6M'],
  ['1y', '1Y'],
  ['2y', '2Y'],
  ['5y', '5Y'],
]

type InstrumentBacktest = BacktestResponse & { symbol: string; instrumentNote?: string }

function Performance({ data }: { data: InstrumentBacktest }) {
  const { metrics, latest, signals, trades, symbol } = data
  const hasExits = signals.sellSignals > 0
  const summary = [
    ['Gross return', percent(metrics.totalReturnPercent)],
    ['Buy & hold', percent(metrics.buyHoldReturnPercent)],
    ['Max drawdown', percent(metrics.maxDrawdownPercent)],
    ['Win rate', hasExits ? formatValue(metrics.winRatePercent, '%') : '—'],
  ]
  const details = [
    ['Exposure', formatValue(metrics.exposurePercent, '%')],
    ['Average trade', hasExits ? percent(metrics.avgTradeReturnPercent) : '—'],
    ['Best trade', hasExits ? percent(metrics.bestTradePercent) : '—'],
    ['Worst trade', hasExits ? percent(metrics.worstTradePercent) : '—'],
    ['Latest close', formatQuote(symbol, latest.close)],
    ['SMA 20', formatQuote(symbol, latest.sma20)],
    ['SMA 50', formatQuote(symbol, latest.sma50)],
    ['RSI 14', formatValue(latest.rsi14)],
  ]
  const signalVariant = signals.currentSignal === 'Bullish' ? 'success'
    : signals.currentSignal === 'Bearish' ? 'destructive' : 'secondary'

  return (
    <>
      {data.instrumentNote && <p className="text-sm text-warning">{data.instrumentNote}</p>}
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <span>{data.periodStart} – {data.periodEnd}</span>
        <Badge variant={signalVariant}>{signals.currentSignal}</Badge>
        <span>{signals.buySignals} buy signals · {signals.sellSignals} sell signals</span>
      </div>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {summary.map(([label, value]) => (
          <div key={label} className="rounded-xl border bg-muted/35 p-3 first:border-primary/30 first:bg-primary/10 sm:p-4">
            <dt className="text-xs text-muted-foreground sm:text-sm">{label}</dt>
            <dd className="mt-1 break-words text-xl font-semibold tracking-tight sm:text-2xl">{value}</dd>
          </div>
        ))}
      </dl>
      <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {details.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-sm font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <details className="border-t pt-4 text-sm">
        <summary className="w-fit cursor-pointer font-medium">Strategy rules</summary>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 leading-6 text-muted-foreground">
          {data.rules.map(rule => <li key={rule}>{rule}</li>)}
        </ul>
      </details>

      <section className="border-t pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Recent trades</h3>
          <span className="text-xs text-muted-foreground">{trades.length} of {metrics.tradeCount} trades</span>
        </div>
        {!trades.length && <p className="pt-4 text-sm text-muted-foreground">No trades in this period. Try a longer time range.</p>}
        <ol className="mt-2 divide-y">
          {trades.slice().reverse().map(trade => (
            <li key={trade.entryDate} className="grid grid-cols-2 gap-3 py-4 text-sm last:pb-0 md:grid-cols-[1fr_1fr_1.4fr_auto] md:items-center">
              <div>
                <p className="text-xs text-muted-foreground">Entry · {trade.entryDate}</p>
                <p className="mt-1 font-medium">{formatQuote(symbol, trade.entryPrice)}</p>
                <span className="text-xs text-muted-foreground">RSI {formatValue(trade.entryRsi)}</span>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{trade.exitDate === 'Open' ? 'Latest · Open' : `Exit · ${trade.exitDate}`}</p>
                <p className="mt-1 font-medium">{formatQuote(symbol, trade.exitPrice)}</p>
                <span className="text-xs text-muted-foreground">RSI {formatValue(trade.exitRsi)}</span>
              </div>
              <div>
                <p>{trade.holdingDays} {trade.holdingDays === 1 ? 'day' : 'days'} held</p>
                <span className="text-xs text-muted-foreground">{trade.exitReason}</span>
              </div>
              <Badge className="self-center justify-self-end" variant={trade.returnPercent < 0 ? 'destructive' : 'success'}>
                {percent(trade.returnPercent)}
              </Badge>
            </li>
          ))}
        </ol>
      </section>
    </>
  )
}

function MovingAverageTest() {
  const { activeSymbol } = useWatchlist()
  const [period, setPeriod] = useState('1y')
  const { data, error, isLoading, mutate } = useSWR<InstrumentBacktest>(
    endpoints.backtest(activeSymbol, period),
    swrFetcher,
  )

  return (
    <section className="panel space-y-5 p-4 sm:p-6" aria-busy={isLoading}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold tracking-tight sm:text-lg">SMA 20/50 with RSI momentum</h2>
          <p className="mt-1 text-xs text-muted-foreground">This simulation excludes trading costs.</p>
        </div>
        <div role="group" aria-label="Backtest period" className="flex gap-1 rounded-lg bg-muted/70 p-1">
          {periods.map(([value, label]) => (
            <button key={value} onClick={() => setPeriod(value)} aria-pressed={period === value}
              className="h-8 rounded-md px-3 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm dark:aria-pressed:bg-primary/20">
              {label}
            </button>
          ))}
        </div>
      </div>
      {isLoading ? (
        <div role="status" className="space-y-4">
          <span className="sr-only">Running backtest for {activeSymbol}</span>
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-24" />
          <Skeleton className="h-40" />
        </div>
      ) : error || !data ? (
        <DataError error={error || 'Backtest unavailable for this period.'} retry={() => mutate()} />
      ) : (
        <Performance data={data} />
      )}
    </section>
  )
}

const commodities = ['XAUUSD', 'USOIL']

export function BacktestingView() {
  const { activeSymbol, selectSymbol } = useWatchlist()
  const canCompare = commodities.includes(activeSymbol)
  const shortcuts = (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Commodity">
      {commodities.map(symbol => (
        <button key={symbol} onClick={() => selectSymbol(symbol)} aria-pressed={symbol === activeSymbol}
          className="inline-flex h-10 items-center gap-2 rounded-lg border bg-card px-3 text-sm font-medium hover:border-primary/50 aria-pressed:border-primary aria-pressed:text-primary">
          <StockLogo symbol={symbol} className="size-6" />{symbol}
        </button>
      ))}
    </div>
  )

  if (!canCompare) return (
    <div className="space-y-5">
      <div className="panel flex flex-wrap items-center justify-between gap-4 p-4 sm:px-6">
        <div>
          <h2 className="font-semibold">Compare strategies for gold and oil</h2>
          <p className="mt-1 text-sm text-muted-foreground">See which rules made money after trading costs in a separate test period.</p>
        </div>
        {shortcuts}
      </div>
      <MovingAverageTest />
    </div>
  )

  return (
    <Tabs defaultValue="compare" className="min-w-0 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabsList aria-label="Backtest type" className="max-w-full p-1">
          <TabsTrigger value="compare" className="px-2 text-xs sm:px-4 sm:text-sm">Compare strategies</TabsTrigger>
          <TabsTrigger value="sma" className="px-2 text-xs sm:px-4 sm:text-sm">SMA &amp; RSI</TabsTrigger>
        </TabsList>
        {shortcuts}
      </div>
      <TabsContent value="compare" className="min-w-0"><StrategyComparison symbol={activeSymbol} /></TabsContent>
      <TabsContent value="sma" className="min-w-0"><MovingAverageTest /></TabsContent>
    </Tabs>
  )
}
