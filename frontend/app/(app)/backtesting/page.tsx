import { SectionPage } from '@/components/layout/section-page'
import { BacktestingView } from '@/features/stocks/components/backtesting-view'

export default function Page() {
  return (
    <SectionPage title="Backtesting">
      <BacktestingView />
    </SectionPage>
  )
}
