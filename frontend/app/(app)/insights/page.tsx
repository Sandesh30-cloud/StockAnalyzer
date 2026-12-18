import { SectionPage } from '@/components/layout/section-page'
import { Recommendation } from '@/features/stocks/components/recommendation'

export default function Page() {
  return (
    <SectionPage title="Insights">
      <Recommendation />
    </SectionPage>
  )
}
