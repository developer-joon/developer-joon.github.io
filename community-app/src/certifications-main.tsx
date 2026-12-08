import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { CertificationsApp } from './CertificationsApp'
import { createCertificationsClient } from './dataAtlas/certificationsClient'
import './styles/global.css'
import './styles/community.css'
import './styles/dataAtlas.css'

const rootElement = document.getElementById('app')
if (!rootElement) throw new Error('React root를 찾을 수 없습니다.')

const client = createCertificationsClient()
createRoot(rootElement).render(
  <StrictMode>
    <CertificationsApp client={client} />
  </StrictMode>,
)
