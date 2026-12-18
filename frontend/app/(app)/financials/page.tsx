import { SectionPage } from '@/components/layout/section-page'
import { FinancialsView } from '@/features/stocks/components/financials-view'

export default function Page() {
  return (
    <SectionPage title="Financial statements">
      <FinancialsView />
    </SectionPage>
  )
}
