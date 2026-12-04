export type RouteExpectation = {
  pathname: string
  dataAtlasCurrent: boolean
  communityCurrent: boolean
}

// Expected outcomes are deliberately independent of both route matchers.
export const dataAtlasRouteMatrix: readonly RouteExpectation[] = [
  { pathname: '/data', dataAtlasCurrent: true, communityCurrent: false },
  { pathname: '/data/', dataAtlasCurrent: true, communityCurrent: false },
  { pathname: '/data/company', dataAtlasCurrent: true, communityCurrent: false },
  { pathname: '/data/company/profile/', dataAtlasCurrent: true, communityCurrent: false },
  { pathname: '/data-extra', dataAtlasCurrent: false, communityCurrent: false },
  { pathname: '/database', dataAtlasCurrent: false, communityCurrent: false },
  { pathname: '/benefits', dataAtlasCurrent: true, communityCurrent: false },
  { pathname: '/benefits/', dataAtlasCurrent: true, communityCurrent: false },
  { pathname: '/benefits/company', dataAtlasCurrent: true, communityCurrent: false },
  { pathname: '/benefits/company/profile/', dataAtlasCurrent: true, communityCurrent: false },
  { pathname: '/benefits-extra', dataAtlasCurrent: false, communityCurrent: false },
  { pathname: '/benefitsarchive', dataAtlasCurrent: false, communityCurrent: false },
  { pathname: '/community/benefits', dataAtlasCurrent: true, communityCurrent: false },
  { pathname: '/community/benefits/', dataAtlasCurrent: true, communityCurrent: false },
  { pathname: '/community/benefits/company', dataAtlasCurrent: true, communityCurrent: false },
  { pathname: '/community/benefits/company/profile/', dataAtlasCurrent: true, communityCurrent: false },
  { pathname: '/community/benefits-extra', dataAtlasCurrent: false, communityCurrent: true },
  { pathname: '/community/benefitsarchive', dataAtlasCurrent: false, communityCurrent: true },
  { pathname: '/community', dataAtlasCurrent: false, communityCurrent: true },
  { pathname: '/community/', dataAtlasCurrent: false, communityCurrent: true },
  { pathname: '/community/posts/example', dataAtlasCurrent: false, communityCurrent: true },
  { pathname: '/community-extra', dataAtlasCurrent: false, communityCurrent: false },
  { pathname: '/', dataAtlasCurrent: false, communityCurrent: false },
] as const
