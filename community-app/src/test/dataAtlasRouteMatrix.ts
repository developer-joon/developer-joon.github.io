import routeMatrix from '../../../scripts/fixtures/menu-route-matrix.json'

export type RouteExpectation = {
  pathname: string
  dataAtlasCurrent: boolean
  communityCurrent: boolean
}

// Expected outcomes are shared with the real Jekyll/Liquid render verifier.
export const dataAtlasRouteMatrix: readonly RouteExpectation[] = routeMatrix
