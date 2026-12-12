/// <reference types="node" />

import { render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DataAtlasApp } from '../DataAtlasApp'
import { dataAtlasServices } from '../dataAtlas/services'

const serviceLabels = [
  '기업·복지',
  '아파트 관리비',
  '국가기술자격',
  '병원 비급여',
  '중소기업·소상공인 지원사업',
]

function read(path: string) {
  return readFileSync(resolve(process.cwd(), path), 'utf8')
}

describe('DataAtlasHomePage', () => {
  afterEach(() => window.history.replaceState({}, '', '/'))

  it('renders the shared shell, one heading, and an honest public-data introduction', () => {
    window.history.replaceState({}, '', '/data/')
    render(<DataAtlasApp />)

    expect(screen.getByRole('banner')).toBeInTheDocument()
    expect(screen.getByRole('contentinfo')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1, name: '공공 데이터 편집실' })).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveTextContent('공식·공공 데이터를 검색하고 비교하기 쉽게 정리합니다.')
    expect(screen.getByRole('main')).toHaveTextContent('출처 날짜·범위·상태·한계')
    expect(screen.getByRole('navigation', { name: '주요 메뉴' }).querySelector('a[href="/data/"]')).toHaveAttribute('aria-current', 'page')
  })

  it('lists services in the required order with only 기업·복지 available', () => {
    render(<DataAtlasApp />)

    expect(screen.getByRole('heading', { level: 2, name: '데이터 서비스' })).toBeInTheDocument()
    const catalog = screen.getByRole('list', { name: '데이터 서비스' })
    const cards = within(catalog).getAllByRole('listitem')
    expect(cards).toHaveLength(5)
    expect(cards.map((card) => within(card).getByRole('heading', { level: 3 }).textContent)).toEqual(serviceLabels)

    const benefitsLink = within(cards[0]).getByRole('link', { name: '기업·복지 살펴보기' })
    expect(benefitsLink).toHaveAttribute('href', '/benefits/')
    expect(cards[0]).toHaveTextContent('공개된 기업 복지')
    expect(cards[0]).toHaveTextContent('향후 기업 채용 정보와 연결')
    expect(cards[0]).not.toHaveTextContent(/채용 데이터.*제공|채용 정보.*제공/)

    const certificationsLink = within(cards[2]).getByRole('link', { name: '국가기술자격 살펴보기' })
    expect(certificationsLink).toHaveAttribute('href', '/data/certifications/')
    expect(cards[2]).not.toHaveTextContent('준비 중')

    for (const card of [cards[1], cards[3], cards[4]]) {
      expect(card).toHaveTextContent('준비 중')
      expect(within(card).queryByRole('link')).not.toBeInTheDocument()
      expect(within(card).queryByRole('button')).not.toBeInTheDocument()
    }
  })

  it('keeps availability explicit so unavailable services cannot carry an href', () => {
    expect(dataAtlasServices.map((service) => service.label)).toEqual(serviceLabels)
    expect(dataAtlasServices[0]).toMatchObject({ status: 'available', href: '/benefits/' })
    expect(dataAtlasServices[2]).toMatchObject({ status: 'available', href: '/data/certifications/' })
    for (const service of [dataAtlasServices[1], dataAtlasServices[3], dataAtlasServices[4]]) {
      expect(service).toMatchObject({ status: 'coming-soon' })
      expect('href' in service).toBe(false)
    }
  })

  it('defines the dedicated Vite source shell and local style entry', () => {
    const html = read('data-root/index.html')
    const entry = read('src/data-main.tsx')
    const vite = read('vite.config.ts')

    expect(html).toContain('<html lang="ko">')
    expect(html).toContain('<div id="app"></div>')
    expect(html).toContain('<script type="module" src="/src/data-main.tsx"></script>')
    expect(html).toContain('<title>공공 데이터 편집실 · Data Atlas</title>')
    expect(html).toContain('https://fonts.googleapis.com/css?family=Muli:300,400,600,700')
    expect(html).toContain('<link rel="shortcut icon" href="/images/favicon.ico" />')
    expect(entry).toContain("import './styles/dataAtlas.css'")
    expect(vite).toContain("dataRoot: page('./data-root/index.html')")
  })
})
