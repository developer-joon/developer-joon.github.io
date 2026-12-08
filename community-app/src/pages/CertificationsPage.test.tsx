import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Certification } from '../dataAtlas/contracts'
import type { CertificationsClient, CertificationsResult } from '../dataAtlas/certificationsClient'
import { CertificationsPage } from './CertificationsPage'

const record: Certification = {
  schemaVersion: 'certification-v1', id: 'CERT/정보-001', recordState: 'in_scope', sourceRefs: ['qnet'], sourceObservedAt: '2026-12-08T00:00:00Z', sourcePayloadSha256: 'private-payload'.padEnd(64, '1'), projectionSha256: 'private-projection'.padEnd(64, '2'), licenseRefs: [], qualificationId: 'CERT/정보-001', name: '정보처리기사', grade: '기사', jobField: '정보기술',
  schedulePartitions: [{ year: 2027, round: 1, stage: 'written', registrationStart: '2027-01-01', registrationEnd: '2027-01-05', examStart: '2027-02-01', examEnd: '2027-02-01', resultDate: '2027-02-20', sourceRefs: ['qnet'], sourceObservedAt: '2026-12-08T00:00:00Z', freshness: { state: 'stale', staleAfterHours: 48, expireAfterHours: 168 } }],
  statisticsPartitions: [{ year: 2025, round: 1, stage: 'written', examinees: { status: 'reported_value', value: 100, unit: 'people', sourceRefs: ['qnet'] }, passed: { status: 'reported_zero', value: 0, unit: 'people', sourceRefs: ['qnet'] }, passRate: { status: 'reported_zero', value: 0, unit: 'percent', sourceRefs: ['qnet'] }, sourceRefs: ['qnet'], sourceObservedAt: '2026-12-08T00:00:00Z', freshness: { state: 'expired', staleAfterHours: 9600, expireAfterHours: 19200 } }],
  fees: [], officialUrl: 'https://www.q-net.or.kr/crf005.do',
}
const metadata = { datasetVersion: '2026.12.09', freshnessState: 'fresh' as const, sourceObservedAt: '2026-12-08T00:00:00Z', artifactFallback: false }
function client(...results: CertificationsResult[]): CertificationsClient {
  const search: CertificationsClient['search'] = vi.fn(async () => results.shift() ?? { status: 'aborted' as const })
  return { search }
}
function submit(query: string) {
  fireEvent.change(screen.getByRole('searchbox', { name: '자격 종목 검색' }), { target: { value: query } })
  fireEvent.submit(screen.getByRole('search'))
}

describe('CertificationsPage', () => {
  it('defines a truthful dedicated shell and keeps the concrete client out of the home entry graph', () => {
    const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
    expect(read('data-root/certifications/index.html')).toContain('<title>국가기술자격 검색 · 준비 중 · Data Atlas</title>')
    expect(read('data-root/certifications/index.html')).toContain('/src/certifications-main.tsx')
    expect(read('src/certifications-main.tsx')).toContain("from './dataAtlas/certificationsClient'")
    expect(read('src/data-main.tsx')).not.toContain('certificationsClient')
    expect(read('vite.config.ts')).toContain("dataCertifications: page('./data-root/certifications/index.html')")
  })

  it('keeps one H1 and search visible while an absent pointer is honestly preparing', async () => {
    const repository = client({ status: 'unavailable' })
    render(<CertificationsPage client={repository} />)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1, name: '국가기술자격 검색' })).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: '자격 종목 검색' })).toBeInTheDocument()
    expect(await screen.findByText('준비 중')).toBeInTheDocument()
    expect(screen.getByText(/검증된 공개 데이터가 설치되기 전까지/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '다시 확인' })).toBeInTheDocument()
  })

  it('renders atomic loading/count announcements and a semantic result without private verification fields', async () => {
    let resolveSearch: (value: CertificationsResult) => void = () => undefined
    const search: CertificationsClient['search'] = vi.fn((query) => query ? new Promise<CertificationsResult>(resolve => { resolveSearch = resolve }) : Promise.resolve({ status: 'empty' as const, reason: 'query-required' as const, query: '', ...metadata }))
    const repository: CertificationsClient = { search }
    render(<CertificationsPage client={repository} />)
    await screen.findByText('자격 이름이나 분야를 입력해 주세요.')
    submit('정보')
    expect(screen.getByRole('status')).toHaveTextContent('검색 중입니다.')
    resolveSearch({ status: 'ready', query: '정보', records: [record], totalMatches: 1, truncated: false, ...metadata })
    expect(await screen.findByRole('status')).toHaveTextContent('검색 결과 1건')
    const article = screen.getByRole('article', { name: '정보처리기사' })
    expect(within(article).getByRole('heading', { level: 2, name: '정보처리기사' })).toBeInTheDocument()
    expect(article).toHaveTextContent('CERT/정보-001')
    expect(article).toHaveTextContent('기사 · 정보기술')
    expect(within(article).getByRole('link', { name: '상세 보기' })).toHaveAttribute('href', '/data/certifications/CERT%2F%EC%A0%95%EB%B3%B4-001/')
    expect(within(article).getByRole('link', { name: '공식 안내 확인' })).toHaveAttribute('target', '_blank')
    expect(within(article).getByRole('link', { name: '공식 안내 확인' })).toHaveAttribute('rel', 'noopener noreferrer')
    expect(article).toHaveTextContent('일정 신선도: 오래됨')
    expect(article).toHaveTextContent('일정이 변경되었을 수 있습니다')
    expect(article).toHaveTextContent('응시자 100명')
    expect(article).toHaveTextContent('합격자 0명')
    expect(article).toHaveTextContent('합격률 0%')
    expect(article).toHaveTextContent('과거 집계이며 개인의 향후 합격 가능성을 예측하거나 자격을 추천하지 않습니다.')
    expect(document.body).not.toHaveTextContent('private-payload')
    expect(document.body).not.toHaveTextContent('private-projection')
  })

  it('distinguishes missing facts from zero and exposes fixed limitations', async () => {
    const missing: Certification = { ...record, id: 'SAFE-001', qualificationId: 'SAFE-001', schedulePartitions: [], statisticsPartitions: [] }
    render(<CertificationsPage client={client({ status: 'empty', reason: 'query-required', query: '', ...metadata }, { status: 'ready', query: 'safe', records: [missing], totalMatches: 1, truncated: false, ...metadata })} />)
    await screen.findByText('자격 이름이나 분야를 입력해 주세요.')
    submit('safe')
    const article = await screen.findByRole('article')
    expect(article).toHaveTextContent('시험 일정: 수집되지 않음')
    expect(article).toHaveTextContent('응시자·합격자·합격률: 미공개')
    expect(screen.getByText(/일정은 변경될 수 있으며 공식 링크의 안내가 우선/)).toBeInTheDocument()
    expect(screen.getByText(/합격률은 과거 집계이며 개인 확률·자격 품질·순위를 뜻하지 않습니다/)).toBeInTheDocument()
    expect(screen.getByText(/관찰일: 2026-12-08/)).toBeInTheDocument()
  })

  it('marks fallback visibly and renders no-match, corrupt, aborted/superseded, and retry paths safely', async () => {
    const repository = client(
      { status: 'empty', reason: 'query-required', query: '', ...metadata },
      { status: 'empty', reason: 'no-match', query: '없음', ...metadata, artifactFallback: true },
      { status: 'corrupt' },
      { status: 'empty', reason: 'query-required', query: '', ...metadata },
      { status: 'aborted' },
    )
    render(<CertificationsPage client={repository} />)
    await screen.findByText('자격 이름이나 분야를 입력해 주세요.')
    submit('없음')
    expect(await screen.findByText('검색 결과가 없습니다.')).toBeInTheDocument()
    expect(screen.getByText('이전 보관본 · 오래된 버전')).toBeInTheDocument()
    submit('손상')
    expect(await screen.findByText('데이터를 안전하게 확인하지 못했습니다.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '다시 확인' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '다시 확인' }))
    expect(await screen.findByText('자격 이름이나 분야를 입력해 주세요.')).toBeInTheDocument()
    submit('취소')
    await waitFor(() => expect(screen.queryByText('요청이 취소되었습니다.')).not.toBeInTheDocument())
  })
})
