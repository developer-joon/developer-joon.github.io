/// <reference types="node" />

import { readFileSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { UserConfig } from 'vite'
import { describe, expect, it } from 'vitest'
import viteConfig from '../../vite.config'
import { legacyBenefitsRedirect } from '../benefitsRoutes'
import { benefitAtlasRouteContract } from './routeContract'

type ExpectedRouteMetadata = {
  input: string
  canonical: string | null
  robots: 'index,follow' | 'noindex,follow' | 'noindex,nofollow'
  observedRobots: 'index,follow' | 'noindex,follow' | 'noindex,nofollow'
}

const expectedRouteMetadata = {
  '/benefits/': {
    input: './benefits-root/index.html',
    canonical: 'https://www.breadlab.ai/benefits/',
    robots: 'index,follow',
    observedRobots: 'index,follow',
  },
  '/benefits/company/': {
    input: './benefits-root/company/index.html',
    canonical: 'https://www.breadlab.ai/benefits/company/',
    robots: 'noindex,follow',
    observedRobots: 'index,follow',
  },
  '/community/benefits/': {
    input: './benefits/index.html',
    canonical: 'https://www.breadlab.ai/community/benefits/',
    robots: 'index,follow',
    observedRobots: 'index,follow',
  },
  '/community/benefits/directory/': {
    input: './benefits/directory/index.html',
    canonical: 'https://www.breadlab.ai/community/benefits/directory/',
    robots: 'index,follow',
    observedRobots: 'index,follow',
  },
  '/community/benefits/fit/': {
    input: './benefits/fit/index.html',
    canonical: 'https://www.breadlab.ai/community/benefits/fit/',
    robots: 'index,follow',
    observedRobots: 'index,follow',
  },
  '/community/benefits/company/': {
    input: './benefits/company/index.html',
    canonical: 'https://www.breadlab.ai/community/benefits/company/',
    robots: 'index,follow',
    observedRobots: 'index,follow',
  },
  '/community/benefits/methodology/': {
    input: './benefits/methodology/index.html',
    canonical: 'https://www.breadlab.ai/community/benefits/methodology/',
    robots: 'index,follow',
    observedRobots: 'index,follow',
  },
  '/community/benefits/correction/': {
    input: './benefits/correction/index.html', canonical: null, robots: 'noindex,follow', observedRobots: 'index,follow',
  },
  '/community/benefits/my-corrections/': {
    input: './benefits/my-corrections/index.html', canonical: null, robots: 'noindex,follow', observedRobots: 'index,follow',
  },
  '/community/benefits/submit/': {
    input: './benefits/submit/index.html', canonical: null, robots: 'noindex,follow', observedRobots: 'index,follow',
  },
  '/community/benefits/my-submissions/': {
    input: './benefits/my-submissions/index.html', canonical: null, robots: 'noindex,follow', observedRobots: 'index,follow',
  },
  '/community/benefits/company-request/': {
    input: './benefits/company-request/index.html', canonical: null, robots: 'noindex,follow', observedRobots: 'index,follow',
  },
  '/community/benefits/claim/': {
    input: './benefits/claim/index.html', canonical: null, robots: 'noindex,follow', observedRobots: 'index,follow',
  },
  '/community/benefits/claim-reaction/': {
    input: './benefits/claim-reaction/index.html', canonical: null, robots: 'noindex,follow', observedRobots: 'index,follow',
  },
  '/community/admin/benefit-corrections/': {
    input: './admin/benefit-corrections/index.html', canonical: null, robots: 'noindex,follow', observedRobots: 'index,follow',
  },
  '/community/admin/benefit-submissions/': {
    input: './admin/benefit-submissions/index.html', canonical: null, robots: 'noindex,follow', observedRobots: 'index,follow',
  },
  '/community/admin/benefit-company-requests/': {
    input: './admin/benefit-company-requests/index.html', canonical: null, robots: 'noindex,follow', observedRobots: 'index,follow',
  },
  '/community/admin/benefit-claims/': {
    input: './admin/benefit-claims/index.html', canonical: null, robots: 'noindex,follow', observedRobots: 'index,follow',
  },
  '/community/auth/callback/': {
    input: './auth/callback/index.html', canonical: null, robots: 'noindex,follow', observedRobots: 'index,follow',
  },
} as const satisfies Record<string, ExpectedRouteMetadata>

const expectedPaths = Object.keys(expectedRouteMetadata)
const expectedViteInputKeyToRoute = new Map<string, keyof typeof expectedRouteMetadata>([
  ['benefitsRoot', '/benefits/'],
  ['benefitsRootCompany', '/benefits/company/'],
  ['benefits', '/community/benefits/'],
  ['benefitsDirectory', '/community/benefits/directory/'],
  ['benefitsFit', '/community/benefits/fit/'],
  ['benefitsCompany', '/community/benefits/company/'],
  ['benefitsMethodology', '/community/benefits/methodology/'],
  ['benefitsCorrection', '/community/benefits/correction/'],
  ['benefitsMyCorrections', '/community/benefits/my-corrections/'],
  ['benefitsSubmit', '/community/benefits/submit/'],
  ['benefitsMySubmissions', '/community/benefits/my-submissions/'],
  ['benefitsCompanyRequest', '/community/benefits/company-request/'],
  ['benefitsClaim', '/community/benefits/claim/'],
  ['benefitsClaimReaction', '/community/benefits/claim-reaction/'],
  ['adminBenefitCorrections', '/community/admin/benefit-corrections/'],
  ['adminBenefitSubmissions', '/community/admin/benefit-submissions/'],
  ['adminBenefitCompanyRequests', '/community/admin/benefit-company-requests/'],
  ['adminBenefitClaims', '/community/admin/benefit-claims/'],
  ['authCallback', '/community/auth/callback/'],
])
const byPath = new Map<string, (typeof benefitAtlasRouteContract)[number]>(
  benefitAtlasRouteContract.map(route => [route.path, route]),
)

const parseHtmlMetadata = (inputPath: string) => {
  const html = readFileSync(resolve(process.cwd(), inputPath.replace(/^\.\//, '')), 'utf8')
  const document = new DOMParser().parseFromString(html, 'text/html')
  return {
    canonical: document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href ?? null,
    observedRobots: document.querySelector<HTMLMetaElement>('meta[name="robots"]')?.content
      ?? 'index,follow',
  }
}

const normalizeViteInputs = (config: UserConfig, root: string) => {
  const input = config.build?.rollupOptions?.input
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Vite rollup input must be a named input object')
  }

  const inputPathByKey: Record<string, string> = Object.fromEntries(Object.entries(input).map(([key, inputPath]) => {
    if (typeof inputPath !== 'string' || !isAbsolute(inputPath)) {
      throw new TypeError('Vite rollup input paths must be absolute strings')
    }
    return [key, `./${relative(root, inputPath).split(sep).join('/')}`] as const
  }).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0))

  return {
    inputPathByKey,
    paths: Object.values(inputPathByKey).sort(),
  }
}

const isBenefitAtlasInput = (input: string) => input.startsWith('./benefits/')
  || input.startsWith('./benefits-root/')
  || input.startsWith('./admin/benefit')
  || input === './auth/callback/index.html'

describe('existing Benefit Atlas route ownership contract', () => {
  it('covers the independent expected route set exactly with unique Vite-owned routes', () => {
    const contractPaths = benefitAtlasRouteContract.map(route => route.path)
    expect([...contractPaths].sort()).toEqual([...expectedPaths].sort())
    expect(new Set(contractPaths).size).toBe(benefitAtlasRouteContract.length)
    expect(benefitAtlasRouteContract.every(route => route.owner === 'vite')).toBe(true)
  })

  it('covers the explicit expected Vite input-to-route mapping', () => {
    const relevantInputPathByKey = Object.fromEntries(
      Object.entries(normalizeViteInputs(viteConfig, resolve(process.cwd())).inputPathByKey)
        .filter(([, inputPath]) => isBenefitAtlasInput(inputPath)),
    )

    expect(Object.keys(relevantInputPathByKey).sort())
      .toEqual([...expectedViteInputKeyToRoute.keys()].sort())
    expect(Object.values(relevantInputPathByKey).sort())
      .toEqual(Object.values(expectedRouteMetadata).map(({ input }) => input).sort())
    for (const [inputKey, route] of expectedViteInputKeyToRoute) {
      expect(relevantInputPathByKey[inputKey]).toBe(expectedRouteMetadata[route].input)
    }
  })

  it('normalizes a reordered clone of the Vite inputs identically', () => {
    const input = viteConfig.build?.rollupOptions?.input
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new TypeError('Vite rollup input must be a named input object')
    }
    const reorderedConfig = {
      ...viteConfig,
      build: {
        ...viteConfig.build,
        rollupOptions: {
          ...viteConfig.build?.rollupOptions,
          input: Object.fromEntries(Object.entries(input).reverse()),
        },
      },
    }

    const normalized = normalizeViteInputs(viteConfig, resolve(process.cwd()))
    const reordered = normalizeViteInputs(reorderedConfig, resolve(process.cwd()))

    expect(reordered.inputPathByKey).toEqual(normalized.inputPathByKey)
    expect(reordered.paths).toEqual(normalized.paths)
  })

  it('freezes the assembled-site artifact paths and compatibility redirects', () => {
    const queryPaths = new Set([
      '/benefits/', '/benefits/company/', '/community/benefits/', '/community/benefits/directory/',
      '/community/benefits/fit/', '/community/benefits/company/', '/community/benefits/methodology/',
      '/community/benefits/correction/', '/community/benefits/submit/', '/community/benefits/my-submissions/',
      '/community/benefits/company-request/', '/community/benefits/claim/', '/community/benefits/claim-reaction/',
      '/community/admin/benefit-corrections/', '/community/admin/benefit-submissions/',
      '/community/admin/benefit-company-requests/', '/community/admin/benefit-claims/', '/community/auth/callback/',
    ])
    const hashPaths = new Set([
      '/benefits/', '/benefits/company/', '/community/benefits/directory/', '/community/benefits/company/',
      '/community/benefits/correction/', '/community/benefits/submit/', '/community/benefits/my-submissions/',
      '/community/admin/benefit-corrections/', '/community/admin/benefit-submissions/',
      '/community/admin/benefit-company-requests/', '/community/admin/benefit-claims/',
    ])

    expect(benefitAtlasRouteContract.map(({ path, finalArtifact, redirectTo, preservesQuery, preservesHash }) => ({
      path,
      finalArtifact,
      redirectTo,
      preservesQuery,
      preservesHash,
    }))).toEqual(expectedPaths.map(path => ({
      path,
      finalArtifact: `${path.slice(1)}index.html`,
      redirectTo: path === '/community/benefits/directory/'
        ? '/benefits/'
        : path === '/community/benefits/company/'
          ? '/benefits/company/'
          : null,
      preservesQuery: queryPaths.has(path),
      preservesHash: hashPaths.has(path),
    })))
  })

  it.each([
    ['/community/benefits/directory/', '/benefits/'],
    ['/community/benefits/company/', '/benefits/company/'],
  ])('keeps raw query and hash bytes when redirecting %s', (path, destination) => {
    const route = byPath.get(path)
    expect(route).toMatchObject({ redirectTo: destination, preservesQuery: true, preservesHash: true })
    expect(legacyBenefitsRedirect(path, '?b=2&a=%2F&bad=%E0%A4%A', '#raw%2Fhash')).toBe(
      `${destination}?b=2&a=%2F&bad=%E0%A4%A#raw%2Fhash`,
    )
  })
})

describe('Benefit Atlas SEO policy and deployed metadata', () => {
  it('matches the independent canonical, robots policy, and observed robots fixture for every route', () => {
    for (const [path, expected] of Object.entries(expectedRouteMetadata)) {
      expect(byPath.get(path)).toMatchObject({
        canonical: expected.canonical,
        robots: expected.robots,
        observedRobots: expected.observedRobots,
      })
    }
  })

  it('parses every current HTML shell independently, treating omitted robots metadata as index,follow', () => {
    for (const expected of Object.values(expectedRouteMetadata)) {
      expect(parseHtmlMetadata(expected.input)).toEqual({
        canonical: expected.canonical,
        observedRobots: expected.observedRobots,
      })
    }
  })

  it('makes policy-to-deployment mismatches explicit for the company design and private routes', () => {
    const mismatches = Object.entries(expectedRouteMetadata)
      .filter(([, expected]) => expected.robots !== expected.observedRobots)
      .map(([path]) => path)

    expect(mismatches).toEqual([
      '/benefits/company/',
      '/community/benefits/correction/',
      '/community/benefits/my-corrections/',
      '/community/benefits/submit/',
      '/community/benefits/my-submissions/',
      '/community/benefits/company-request/',
      '/community/benefits/claim/',
      '/community/benefits/claim-reaction/',
      '/community/admin/benefit-corrections/',
      '/community/admin/benefit-submissions/',
      '/community/admin/benefit-company-requests/',
      '/community/admin/benefit-claims/',
      '/community/auth/callback/',
    ])
  })

  it('freezes supported OAuth returns', () => {
    expect(benefitAtlasRouteContract.filter(route => route.authReturn).map(route => route.path)).toEqual([
      '/community/benefits/correction/',
      '/community/benefits/my-corrections/',
      '/community/benefits/submit/',
      '/community/benefits/my-submissions/',
      '/community/benefits/company-request/',
      '/community/benefits/claim/',
      '/community/benefits/claim-reaction/',
      '/community/admin/benefit-corrections/',
      '/community/admin/benefit-submissions/',
      '/community/admin/benefit-company-requests/',
      '/community/admin/benefit-claims/',
    ])
  })

  it('freezes existing internal post-action return links', () => {
    expect(byPath.get('/benefits/company/')?.internalReturnTarget).toBe('/benefits/')
    expect(byPath.get('/community/benefits/correction/')?.internalReturnTarget).toBe('/community/benefits/my-corrections/')
    expect(byPath.get('/community/benefits/submit/')?.internalReturnTarget).toBe('/community/benefits/my-submissions/')
    expect(byPath.get('/community/benefits/claim-reaction/')?.internalReturnTarget).toBe('/benefits/company/')
  })
})
