'use client'

import useSWR from 'swr'
import Link from 'next/link'
import { forex, formatQuote } from '@/features/market/quotes'
import { CircleCheck, CircleMinus, CircleAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { useWatchlist } from '@/hooks/use-watchlist'
import { swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { formatValue, percent } from '@/lib/format/currency'
import type { AIAnalysisData, RecommendationData } from '@/types/recommendation'
import type { NewsAnalysisResponse } from '@/types/news'

function ViewBadge({ value }: { value: string }) {
  const view = value.toUpperCase()
  const variant = view.includes('BUY') ? 'success' : view.includes('SELL') ? 'destructive' : 'warning'
  return <Badge variant={variant}>{value}</Badge>
}

function Outlook({ title, analysis }: { title: string; analysis: RecommendationData['longTerm'] }) {
  return (
    <section className="panel space-y-4 p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        {analysis.signals.length > 0 && <ViewBadge value={analysis.recommendation} />}
      </div>
      {analysis.signals.length === 0 && <p className="text-sm text-muted-foreground">No signals available.</p>}
      {analysis.signals.map(({ type, message }) => (
        <div key={message} className="flex gap-2.5 text-sm leading-relaxed text-muted-foreground">
          {type === 'positive' ? <CircleCheck className="mt-1 size-4 shrink-0 text-success" /> :
            type === 'negative' ? <CircleAlert className="mt-1 size-4 shrink-0 text-destructive" /> :
              <CircleMinus className="mt-1 size-4 shrink-0" />}
          {message}
        </div>
      ))}
    </section>
  )
}

function newsTrend(metrics: RecommendationData['metrics']) {
  const { movingAverageSignal, priceChange1m, priceChange3m } = metrics
  if (movingAverageSignal === 'Bullish') return 'Uptrend'
  if (movingAverageSignal === 'Bearish') return 'Downtrend'
  if (priceChange1m == null || priceChange3m == null) return 'Unavailable'
  if (priceChange1m > 0 && priceChange3m > 0) return 'Uptrend'
  if (priceChange1m < 0 && priceChange3m < 0) return 'Downtrend'
  return 'Sideways'
}

export function Recommendation() {
  const { activeSymbol } = useWatchlist()
  const options = { refreshInterval: 60_000 }
  const { data, error, isLoading, mutate } = useSWR<RecommendationData>(endpoints.recommendation(activeSymbol), swrFetcher, options)
  const news = useSWR<NewsAnalysisResponse>(endpoints.newsAnalysis(activeSymbol), swrFetcher, options)
  const summary = useSWR<AIAnalysisData>(endpoints.aiAnalysis(activeSymbol), swrFetcher, options)

  if (isLoading) return <Skeleton className="h-80" />
  if (error || !data) return <DataError error={error || 'Analysis unavailable.'} retry={() => mutate()} />
  const { metrics, longTerm, shortTerm } = data
  const trend = newsTrend(metrics)
  const sentiment = news.data?.overallSentiment
  const action = trend === 'Uptrend' && sentiment === 'Positive' ? 'Buy'
    : trend === 'Downtrend' && sentiment === 'Negative' ? 'Sell' : 'Hold'
  const values = [
    ['P/E ratio', formatValue(metrics.pe)], ['Forward P/E', formatValue(metrics.forwardPE)],
    ['Return on equity', formatValue(metrics.roe, '%')], ['Debt / equity', formatValue(metrics.debtToEquity)],
    ['Beta', formatValue(metrics.beta)], ['SMA 20', formatQuote(activeSymbol, metrics.sma20)],
    ['SMA 50', formatQuote(activeSymbol, metrics.sma50)], ['1M change', percent(metrics.priceChange1m)],
    ['3M change', percent(metrics.priceChange3m)], ['Volume trend', percent(metrics.volumeTrend)],
    ['Dividend yield', formatValue(metrics.dividendYield == null ? null : metrics.dividendYield * 100, '%')],
    ['Moving averages', metrics.movingAverageSignal],
  ]
  const analysis = summary.data
  const market = Object.hasOwn(forex, activeSymbol)

  return (
    <div className="space-y-5">
      <div className="panel space-y-4 p-5 sm:p-6">
        <h2 className="flex flex-wrap items-center gap-3 text-lg font-semibold">{data.name}
          {analysis?.view && <ViewBadge value={analysis.view} />}
        </h2>
        {summary.isLoading ? <Skeleton className="h-16" /> : summary.error ?
          <DataError error={summary.error} retry={() => summary.mutate()} /> :
          analysis && (
            <>
              <p className="text-sm text-muted-foreground">Model score <strong className="text-foreground">{analysis.score}/100</strong> · Confidence <strong className="text-foreground">{analysis.confidence}%</strong></p>
              <p className="text-sm leading-relaxed">{[...analysis.bullishFactors, ...analysis.bearishFactors].join('. ') || 'No strong drivers identified.'}</p>
              <p className="text-xs text-muted-foreground">
                {market ? 'These signals use price trends and related news.' : 'These signals use valuation, profitability, momentum and news.'}
                {' '}Confidence reflects the rule score. It does not estimate the probability of a profit.
              </p>
              <Link href="/forecast" className="inline-block text-sm font-medium text-primary">Test the {activeSymbol} return forecast →</Link>
            </>
          )}
      </div>
      <div className={market ? 'grid' : 'grid gap-5 md:grid-cols-2'}>
        {!market && <Outlook title="Long-term outlook" analysis={longTerm} />}
        <Outlook title="Short-term outlook" analysis={shortTerm} />
      </div>
      <div className="panel space-y-3 p-5 sm:p-6">
        <h2 className="font-semibold">News and price trend</h2>
        {news.isLoading ? <Skeleton className="h-8" /> : news.error ?
          <DataError error={news.error} retry={() => news.mutate()} /> :
          news.data?.articles.length && trend !== 'Unavailable' ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <ViewBadge value={action} />
              {sentiment} sentiment across {news.data.articles.length} articles · {trend}
            </div>
          ) : <p className="text-sm text-muted-foreground">Insufficient news or price history for a combined signal.</p>}
      </div>
      <dl className="panel grid grid-cols-2 gap-6 p-5 sm:grid-cols-3 sm:p-6 xl:grid-cols-4">
        {values.filter(([, value]) => !market || value !== '—').map(([title, value]) => (
          <div key={title}>
            <dt className="text-sm text-muted-foreground">{title}</dt>
            <dd className="mt-1 font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
