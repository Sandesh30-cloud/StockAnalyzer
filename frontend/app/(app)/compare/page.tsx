'use client'

import { WatchlistGuard } from '@/components/layout/watchlist-guard'
import { SectionPage } from '@/components/layout/section-page'
import { ComparisonTable } from '@/features/stocks/components/comparison-table'

export default function Page() {
  return (
    <SectionPage title="Market comparison" selectStock={false}>
      <WatchlistGuard minStocks={2}>
        {symbols => <ComparisonTable symbols={symbols} />}
      </WatchlistGuard>
    </SectionPage>
  )
}
