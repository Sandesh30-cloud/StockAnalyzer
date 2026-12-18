import { SectionPage } from '@/components/layout/section-page'
import { HoldersView } from '@/features/stocks/components/holders-view'

export default function Page() {
  return (
    <SectionPage title="Ownership">
      <HoldersView />
    </SectionPage>
  )
}
