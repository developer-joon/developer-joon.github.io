import { lazy, Suspense } from 'react'
import { ConfigurationErrorScreen } from './ConfigurationErrorScreen'
import { parseEnv } from './config/env'

const CommunityApplication = lazy(() => import('./CommunityApplication'))

export function createApplication(env: Record<string, unknown>) {
  try {
    parseEnv(env)
    return (
      <Suspense fallback={null}>
        <CommunityApplication />
      </Suspense>
    )
  } catch {
    return <ConfigurationErrorScreen />
  }
}
