import type { CertificationsClient } from './dataAtlas/certificationsClient'
import { AppFooter } from './components/AppFooter'
import { AppHeader } from './components/AppHeader'
import { CertificationsPage } from './pages/CertificationsPage'

export function CertificationsApp({ client }: { client: CertificationsClient }) {
  return (
    <div className="community-page data-atlas-page certifications-page">
      <AppHeader />
      <CertificationsPage client={client} />
      <AppFooter />
    </div>
  )
}
