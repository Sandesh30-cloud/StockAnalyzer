import { SectionPage } from '@/components/layout/section-page'
import { NewsSentiment } from '@/features/stocks/components/news-sentiment'

export default function Page() {
  return (
    <SectionPage title="News & sentiment">
      <NewsSentiment />
    </SectionPage>
  )
}
