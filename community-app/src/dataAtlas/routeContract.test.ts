/// <reference types="node" />

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { legacyBenefitsRedirect } from '../benefitsRoutes'
import { benefitAtlasRouteContract } from './routeContract'

const expectedPaths = [
  '/benefits/',
  '/benefits/company/',
  '/community/benefits/',
  '/community/benefits/directory/',
  '/community/benefits/fit/',
  '/community/benefits/company/',
  '/community/benefits/methodology/',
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
] as const

const viteInputPathToRoute = new Map([
  ['./benefits-root/index.html', '/benefits/'],
  ['./benefits-root/company/index.html', '/benefits/company/'],
  ['./benefits/index.html', '/community/benefits/'],
  ['./benefits/directory/index.html', '/community/benefits/directory/'],
  ['./benefits/fit/index.html', '/community/benefits/fit/'],
  ['./benefits/company/index.html', '/community/benefits/company/'],
  ['./benefits/methodology/index.html', '/community/benefits/methodology/'],
  ['./benefits/correction/index.html', '/community/benefits/correction/'],
  ['./benefits/my-corrections/index.html', '/community/benefits/my-corrections/'],
  ['./benefits/submit/index.html', '/community/benefits/submit/'],
  ['./benefits/my-submissions/index.html', '/community/benefits/my-submissions/'],
  ['./benefits/company-request/index.html', '/community/benefits/company-request/'],
  ['./benefits/claim/index.html', '/community/benefits/claim/'],
  ['./benefits/claim-reaction/index.html', '/community/benefits/claim-reaction/'],
  ['./admin/benefit-corrections/index.html', '/community/admin/benefit-corrections/'],
  ['./admin/benefit-submissions/index.html', '/community/admin/benefit-submissions/'],
  ['./admin/benefit-company-requests/index.html', '/community/admin/benefit-company-requests/'],
  ['./admin/benefit-claims/index.html', '/community/admin/benefit-claims/'],
  ['./auth/callback/index.html', '/community/auth/callback/'],
])

const byPath = new Map<string, (typeof benefitAtlasRouteContract)[number]>(
  benefitAtlasRouteContract.map(route => [route.path, route]),
)

describe('existing Benefit Atlas route ownership contract', () => {
  it('uses every required field explicitly on every unique route', () => {
    expect(benefitAtlasRouteContract.map(route => route.path)).toEqual(expectedPaths)
    expect(new Set(benefitAtlasRouteContract.map(route => route.path)).size).toBe(benefitAtlasRouteContract.length)
    for (const route of benefitAtlasRouteContract) {
      expect(Object.keys(route)).toEqual([
        'path',
        'owner',
        'finalArtifact',
        'canonical',
        'robots',
        'redirectTo',
        'preservesQuery',
        'preservesHash',
        'authReturn',
        'internalReturnTarget',
      ])
      expect(route.owner).toBe('vite')
    }
  })

  it('covers every benefit-related Vite input plus benefit admin and auth callback inputs', () => {
    const viteConfig = readFileSync(resolve(process.cwd(), 'vite.config.ts'), 'utf8')
    const relevantInputs = [...viteConfig.matchAll(/\w+: page\('(\.\/(?:benefits(?:-root)?|admin\/benefit[^/]*|auth\/callback)[^']*index\.html)'\)/g)]
      .map(match => match[1])

    expect(relevantInputs).toEqual([...viteInputPathToRoute.keys()])
    expect(relevantInputs.map(input => viteInputPathToRoute.get(input))).toEqual(expectedPaths)
    expect(benefitAtlasRouteContract.map(route => route.path)).toEqual(
      relevantInputs.map(input => viteInputPathToRoute.get(input)),
    )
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

describe('existing Benefit Atlas SEO and authentication compatibility', () => {
  it('freezes public HTML canonicals and their observable default indexability', () => {
    const publicRoutes = benefitAtlasRouteContract.filter(route => route.robots === 'index,follow')
    for (const route of publicRoutes) {
      const inputPath = [...viteInputPathToRoute].find(([, path]) => path === route.path)?.[0]
      expect(inputPath).toBeDefined()
      const html = readFileSync(resolve(process.cwd(), inputPath!.replace(/^\.\//, '')), 'utf8')
      expect(html.match(/<link rel="canonical" href="([^"]+)"\s*\/?\s*>/)?.[1]).toBe(route.canonical)
      expect(html).not.toMatch(/<meta\s+name="robots"/i)
    }
  })

  it('makes the current public company-shell inconsistency explicit instead of inventing future noindex HTML', () => {
    // The approved design eventually wants noindex,follow here, but the current shell has no robots meta and is indexable.
    expect(byPath.get('/benefits/company/')).toMatchObject({
      canonical: 'https://breadlab.ai/benefits/company/',
      robots: 'index,follow',
    })
  })

  it('marks authenticated and private routes non-indexable and freezes supported OAuth returns', () => {
    const privatePaths = expectedPaths.filter(path => path.includes('/correction')
      || path.includes('/submit')
      || path.includes('/company-request')
      || path.includes('/claim')
      || path.includes('/admin/'))

    for (const path of privatePaths) expect(byPath.get(path)?.robots).toBe('noindex,nofollow')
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
