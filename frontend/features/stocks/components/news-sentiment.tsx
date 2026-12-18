'use client'

import useSWR from 'swr'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { NewsList } from '@/features/market/news-list'
import { useWatchlist } from '@/hooks/use-watchlist'
import { swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import type { NewsAnalysisResponse } from '@/types/news'

export function NewsSentiment() {
  const { activeSymbol } = useWatchlist()
  const { data, error, isLoading, mutate } = useSWR<NewsAnalysisResponse>(
    endpoints.newsAnalysis(activeSymbol), swrFetcher, { refreshInterval: 60_000 },
  )
  if (isLoading) return <Skeleton className="h-72" />
  if (error || !data) return <DataError error={error || 'News unavailable.'} retry={() => mutate()} />

  return (
    <div className="panel p-5 sm:p-6">
      {data.articles.length > 0 && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b pb-5">
          <div>
            <h2 className="font-semibold">{data.overallSentiment} sentiment</h2>
            <p className="mt-1 text-sm text-muted-foreground">Based on keyword matches across {data.articles.length} recent articles.</p>
          </div>
          <div className="flex flex-wrap gap-4 text-sm font-medium">
            <span className="text-success">{data.counts.positive} positive</span>
            <span className="text-muted-foreground">{data.counts.neutral} neutral</span>
            <span className="text-destructive">{data.counts.negative} negative</span>
          </div>
        </div>
      )}
      <NewsList articles={data.articles} />
    </div>
  )
}
