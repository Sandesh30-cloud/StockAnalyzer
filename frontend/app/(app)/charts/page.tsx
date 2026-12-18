'use client'

import { WatchlistGuard } from '@/components/layout/watchlist-guard'
import { SectionPage } from '@/components/layout/section-page'
import { PriceChart } from '@/features/stocks/components/price-chart'

export default function Page() {
  return (
    <SectionPage title="Price charts" selectStock={false}>
      <WatchlistGuard>
        {symbols => <PriceChart symbols={symbols} />}
      </WatchlistGuard>
    </SectionPage>
  )
}
