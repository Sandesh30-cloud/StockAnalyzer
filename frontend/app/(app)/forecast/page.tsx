import { SectionPage } from '@/components/layout/section-page'
import { ForecastView } from '@/features/stocks/components/forecast-view'

export default function Page() {
  return (
    <SectionPage title="Forecast">
      <ForecastView />
    </SectionPage>
  )
}
