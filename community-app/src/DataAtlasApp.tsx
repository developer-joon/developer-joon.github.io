import { AppFooter } from './components/AppFooter'
import { AppHeader } from './components/AppHeader'
import { DataAtlasHomePage } from './pages/DataAtlasHomePage'

export function DataAtlasApp() {
  return (
    <div className="community-page data-atlas-page">
      <AppHeader />
      <DataAtlasHomePage />
      <AppFooter />
    </div>
  )
}
