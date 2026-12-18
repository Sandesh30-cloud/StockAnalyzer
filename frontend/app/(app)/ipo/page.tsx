import { SectionPage } from '@/components/layout/section-page'
import { IpoAdvisor } from '@/features/ipo/components/ipo-advisor'

export default function Page() {
  return (
    <SectionPage title="IPO advisor" selectStock={false}>
      <IpoAdvisor />
    </SectionPage>
  )
}
