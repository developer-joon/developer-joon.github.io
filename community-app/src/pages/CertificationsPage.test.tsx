import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { certificationSchema, type Certification } from '../dataAtlas/contracts'
import type { CertificationsClient, CertificationsResult } from '../dataAtlas/certificationsClient'
import { CertificationsPage, seoulCalendarDate } from './CertificationsPage'

const record = certificationSchema.parse({
  schemaVersion: 'certification-v1', id: 'CERT/정보-001', recordState: 'in_scope', sourceRefs: ['qnet'], sourceObservedAt: '2026-12-08T00:00:00Z', sourcePayloadSha256: 'a'.repeat(64), projectionSha256: 'b'.repeat(64), licenseRefs: [], qualificationId: 'CERT/정보-001', name: '정보처리기사', grade: '기사', jobField: '정보기술',
  schedulePartitions: [{ year: 2027, round: 1, stage: 'written', registrationStart: '2027-01-01', registrationEnd: '2027-01-05', examStart: '2027-02-01', examEnd: '2027-02-01', resultDate: '2027-02-20', sourceRefs: ['qnet'], sourceObservedAt: '2026-12-08T00:00:00Z', freshness: { state: 'stale', staleAfterHours: 48, expireAfterHours: 168 } }],
  statisticsPartitions: [{ year: 2025, round: 1, stage: 'written', examinees: { status: 'reported_value', value: 100, unit: 'people', sourceRefs: ['qnet'] }, passed: { status: 'reported_zero', value: 0, unit: 'people', sourceRefs: ['qnet'] }, passRate: { status: 'reported_zero', value: 0, unit: 'percent', sourceRefs: ['qnet'] }, sourceRefs: ['qnet'], sourceObservedAt: '2026-12-08T00:00:00Z', freshness: { state: 'expired', staleAfterHours: 9600, expireAfterHours: 19200 } }],
  fees: [], officialUrl: 'https://www.q-net.or.kr/crf005.do',
})
type SchedulePartition = Certification['schedulePartitions'][number]
const scheduleBase: Omit<SchedulePartition, 'year' | 'round' | 'registrationStart' | 'registrationEnd' | 'examStart' | 'examEnd' | 'resultDate'> = {
  stage: 'written', sourceRefs: ['qnet'], sourceObservedAt: '2026-12-08T00:00:00Z', freshness: { state: 'fresh', staleAfterHours: 48, expireAfterHours: 168 },
}
function schedule(year: number, round: number, dates: Partial<Pick<SchedulePartition, 'registrationStart' | 'registrationEnd' | 'examStart' | 'examEnd' | 'resultDate'>> = {}): SchedulePartition {
  return { ...scheduleBase, year, round, registrationStart: null, registrationEnd: null, examStart: null, examEnd: null, resultDate: null, ...dates }
}
function parsedRecord(overrides: Partial<Certification>): Certification {
  return certificationSchema.parse({ ...record, ...overrides })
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
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

describe('CertificationsPage', () => {
  it('defines a truthful dedicated shell and keeps the concrete client out of the home entry graph', () => {
    const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
    expect(read('data-root/certifications/index.html')).toContain('<title>국가기술자격 검색 · Data Atlas</title>')
    expect(read('data-root/certifications/index.html')).not.toContain('현재는 준비 중입니다.')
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
    resolveSearch({ status: 'ready', query: '정보', records: [record], totalMatches: 1, truncated: false, ...metadata, freshnessState: 'expired' })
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
    expect(screen.getByText(/전체 신선도: 만료됨/)).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(record.sourcePayloadSha256)
    expect(document.body).not.toHaveTextContent(record.projectionSha256)
  })

  it('preserves reported zero, missing, withheld, and invalid numeric source states with field context', async () => {
    const zeroState = parsedRecord({
      id: 'CERT-ZERO', qualificationId: 'CERT-ZERO', name: '영 보고 자격',
      statisticsPartitions: [
        { year: 2024, round: 1, stage: 'written', examinees: { status: 'reported_value', value: 100, unit: 'people', sourceRefs: ['qnet'] }, passed: { status: 'reported_zero', value: 0, unit: 'people', sourceRefs: ['qnet'] }, passRate: { status: 'reported_zero', value: 0, unit: 'percent', sourceRefs: ['qnet'] }, sourceRefs: ['qnet'], sourceObservedAt: '2026-12-08T00:00:00Z', freshness: { state: 'expired', staleAfterHours: 9600, expireAfterHours: 19200 } },
      ],
    })
    const unavailableStates = parsedRecord({
      id: 'CERT-STATES', qualificationId: 'CERT-STATES', name: '출처 상태 자격',
      statisticsPartitions: [
        { year: 2025, round: 1, stage: 'written', examinees: { status: 'missing', value: null, unit: null, sourceRefs: [] }, passed: { status: 'withheld', value: null, unit: null, sourceRefs: ['qnet'] }, passRate: { status: 'invalid', value: null, unit: null, sourceRefs: ['qnet'] }, sourceRefs: ['qnet'], sourceObservedAt: '2026-12-08T00:00:00Z', freshness: { state: 'expired', staleAfterHours: 9600, expireAfterHours: 19200 } },
      ],
    })
    render(<CertificationsPage client={client({ status: 'empty', reason: 'query-required', query: '', ...metadata }, { status: 'ready', query: '상태', records: [zeroState, unavailableStates], totalMatches: 2, truncated: false, ...metadata })} today="2026-12-09" />)
    await screen.findByText('자격 이름이나 분야를 입력해 주세요.')
    submit('상태')
    const zeroStatistics = within(await screen.findByRole('article', { name: '영 보고 자격' })).getByRole('region', { name: '과거 합격 통계' })
    const unavailableStatistics = within(screen.getByRole('article', { name: '출처 상태 자격' })).getByRole('region', { name: '과거 합격 통계' })
    expect(within(zeroStatistics).getByText(/2024년 1회.*합격자 0명.*합격률 0%/)).toBeInTheDocument()
    expect(within(unavailableStatistics).getByText(/2025년 1회.*응시자 미공개.*합격자 비공개.*합격률 확인 불가/)).toBeInTheDocument()
  })

  it('fails closed when impossible numeric status and value combinations drift into rendering', async () => {
    const drifted = {
      ...record,
      statisticsPartitions: [{
        ...record.statisticsPartitions[0],
        examinees: { status: 'reported_value', value: null, unit: 'people', sourceRefs: ['qnet'] },
        passed: { status: 'missing', value: 0, unit: 'people', sourceRefs: [] },
        passRate: { status: 'reported_zero', value: null, unit: 'percent', sourceRefs: ['qnet'] },
      }],
    } as unknown as Certification
    render(<CertificationsPage client={client({ status: 'empty', reason: 'query-required', query: '', ...metadata }, { status: 'ready', query: '드리프트', records: [drifted], totalMatches: 1, truncated: false, ...metadata })} today="2026-12-09" />)
    await screen.findByText('자격 이름이나 분야를 입력해 주세요.')
    submit('드리프트')
    const statistics = within(await screen.findByRole('article')).getByRole('region', { name: '과거 합격 통계' })
    expect(within(statistics).getByText(/응시자 확인 불가.*합격자 확인 불가.*합격률 확인 불가/)).toBeInTheDocument()
  })

  it('chooses a near-term dated schedule over a later undated partition', async () => {
    const schedules = parsedRecord({ schedulePartitions: [schedule(2027, 1, { registrationStart: '2026-12-10' }), schedule(2028, 1)] })
    render(<CertificationsPage client={client({ status: 'empty', reason: 'query-required', query: '', ...metadata }, { status: 'ready', query: '일정', records: [schedules], totalMatches: 1, truncated: false, ...metadata })} today="2026-12-09" />)
    await screen.findByText('자격 이름이나 분야를 입력해 주세요.')
    submit('일정')
    const region = within(await screen.findByRole('article')).getByRole('region', { name: '시험 일정' })
    expect(within(region).getByRole('heading', { name: '다가오는 시험 일정' })).toBeInTheDocument()
    expect(region).toHaveTextContent('2027년 1회')
    expect(region).not.toHaveTextContent('2028년 1회')
  })

  it('chooses the earliest actionable date across multiple upcoming partitions with an inclusive date boundary', async () => {
    const schedules = parsedRecord({ schedulePartitions: [
      schedule(2027, 1, { examStart: '2027-03-01' }),
      schedule(2027, 2, { registrationStart: '2026-12-09', examStart: '2027-04-01' }),
      schedule(2027, 3, { registrationStart: '2027-01-01' }),
    ] })
    render(<CertificationsPage client={client({ status: 'empty', reason: 'query-required', query: '', ...metadata }, { status: 'ready', query: '경계', records: [schedules], totalMatches: 1, truncated: false, ...metadata })} today="2026-12-09" />)
    await screen.findByText('자격 이름이나 분야를 입력해 주세요.')
    submit('경계')
    const region = within(await screen.findByRole('article')).getByRole('region', { name: '시험 일정' })
    expect(region).toHaveTextContent('2027년 2회')
    expect(region).toHaveTextContent('접수 2026-12-09')
  })

  it('labels the chronologically latest dated partition as past when every date is historical', async () => {
    const schedules = parsedRecord({ schedulePartitions: [schedule(2025, 1, { resultDate: '2025-12-01' }), schedule(2026, 1, { examStart: '2026-11-30' })] })
    render(<CertificationsPage client={client({ status: 'empty', reason: 'query-required', query: '', ...metadata }, { status: 'ready', query: '과거', records: [schedules], totalMatches: 1, truncated: false, ...metadata })} today="2026-12-09" />)
    await screen.findByText('자격 이름이나 분야를 입력해 주세요.')
    submit('과거')
    const region = within(await screen.findByRole('article')).getByRole('region', { name: '시험 일정' })
    expect(within(region).getByRole('heading', { name: '지난 시험 일정' })).toBeInTheDocument()
    expect(region).toHaveTextContent('2026년 1회')
  })

  it('uses the deterministic latest registered partition and discloses when all schedules are undated', async () => {
    const schedules = parsedRecord({ schedulePartitions: [schedule(2027, 1), schedule(2027, 2)] })
    render(<CertificationsPage client={client({ status: 'empty', reason: 'query-required', query: '', ...metadata }, { status: 'ready', query: '미공개', records: [schedules], totalMatches: 1, truncated: false, ...metadata })} today="2026-12-09" />)
    await screen.findByText('자격 이름이나 분야를 입력해 주세요.')
    submit('미공개')
    const region = within(await screen.findByRole('article')).getByRole('region', { name: '시험 일정' })
    expect(within(region).getByRole('heading', { name: '등록된 시험 일정 · 날짜 미공개' })).toBeInTheDocument()
    expect(region).toHaveTextContent('2027년 2회')
  })

  it('distinguishes missing facts from zero and exposes fixed limitations', async () => {
    const missing: Certification = { ...record, id: 'SAFE-001', qualificationId: 'SAFE-001', schedulePartitions: [], statisticsPartitions: [] }
    render(<CertificationsPage client={client({ status: 'empty', reason: 'query-required', query: '', ...metadata }, { status: 'ready', query: 'safe', records: [missing], totalMatches: 1, truncated: false, ...metadata })} />)
    await screen.findByText('자격 이름이나 분야를 입력해 주세요.')
    submit('safe')
    const article = await screen.findByRole('article')
    expect(article).toHaveTextContent('시험 일정: 수집되지 않음')
    expect(article).toHaveTextContent('응시자·합격자·합격률: 수집하지 않음')
    expect(article).toHaveTextContent('응시료: 수집하지 않음')
    expect(screen.getByText(/2026년 전체 일정 달력은 개별 종목 일정이 아니며/)).toBeInTheDocument()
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

  it('maps a synchronous client throw to the safe corrupt state without exposing details', async () => {
    const repository: CertificationsClient = {
      search: vi.fn(() => { throw new Error('private synchronous detail') }),
    }

    render(<CertificationsPage client={repository} />)

    expect(await screen.findByText('데이터를 안전하게 확인하지 못했습니다.')).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('private synchronous detail')
    expect(screen.getByRole('status')).not.toHaveTextContent('검색 중입니다.')
  })

  it('maps an active rejected promise to the safe corrupt state without an unhandled rejection', async () => {
    let rejectSearch: (reason: unknown) => void = () => undefined
    const repository: CertificationsClient = {
      search: vi.fn(() => new Promise<CertificationsResult>((_resolve, reject) => { rejectSearch = reject })),
    }
    render(<CertificationsPage client={repository} />)

    rejectSearch(new Error('private rejected detail'))

    expect(await screen.findByText('데이터를 안전하게 확인하지 못했습니다.')).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('private rejected detail')
    expect(screen.getByRole('status')).not.toHaveTextContent('검색 중입니다.')
  })

  it('ignores a stale rejection after a newer request succeeds', async () => {
    let rejectFirst: (reason: unknown) => void = () => undefined
    const repository: CertificationsClient = {
      search: vi.fn((query) => query
        ? Promise.resolve({ status: 'ready' as const, query, records: [record], totalMatches: 1, truncated: false, ...metadata })
        : new Promise<CertificationsResult>((_resolve, reject) => { rejectFirst = reject })),
    }
    render(<CertificationsPage client={repository} />)
    submit('최신')
    expect(await screen.findByRole('article', { name: '정보처리기사' })).toBeInTheDocument()

    rejectFirst(new Error('stale private rejection'))
    await tick()

    expect(screen.getByRole('article', { name: '정보처리기사' })).toBeInTheDocument()
    expect(screen.queryByText('데이터를 안전하게 확인하지 못했습니다.')).not.toBeInTheDocument()
  })

  it('ignores late fulfillment and rejection from replaced and unmounted non-abort-aware clients', async () => {
    let resolveOld: (value: CertificationsResult) => void = () => undefined
    let rejectReplacement: (reason: unknown) => void = () => undefined
    const oldClient: CertificationsClient = { search: vi.fn(() => new Promise<CertificationsResult>(resolve => { resolveOld = resolve })) }
    const replacement: CertificationsClient = { search: vi.fn(() => new Promise<CertificationsResult>((_resolve, reject) => { rejectReplacement = reject })) }
    const rendered = render(<CertificationsPage client={oldClient} />)
    rendered.rerender(<CertificationsPage client={replacement} />)

    resolveOld({ status: 'ready', query: 'old', records: [record], totalMatches: 1, truncated: false, ...metadata })
    await tick()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()

    rendered.unmount()
    rejectReplacement(new Error('late unmounted rejection'))
    await tick()
  })

  it('derives the Korean calendar date at the UTC boundary and uses it for schedule selection', async () => {
    expect(seoulCalendarDate(new Date('2026-12-09T14:59:59Z'))).toBe('2026-12-09')
    expect(seoulCalendarDate(new Date('2026-12-09T15:30:00Z'))).toBe('2026-12-10')
    const schedules = parsedRecord({ schedulePartitions: [
      schedule(2026, 1, { resultDate: '2026-12-09' }),
      schedule(2026, 2, { registrationStart: '2026-12-10' }),
    ] })
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T15:30:00Z'))
    try {
      render(<CertificationsPage client={client(
        { status: 'empty', reason: 'query-required', query: '', ...metadata },
        { status: 'ready', query: '서울', records: [schedules], totalMatches: 1, truncated: false, ...metadata },
      )} />)
      await vi.runAllTimersAsync()
      submit('서울')
      await vi.runAllTimersAsync()
      const region = within(screen.getByRole('article')).getByRole('region', { name: '시험 일정' })
      expect(region).toHaveTextContent('2026년 2회')
      expect(region).toHaveTextContent('접수 2026-12-10')
    } finally {
      vi.useRealTimers()
    }
  })
})

it('shows staged production data and a general calendar independently', async () => {
  const staged = { schemaVersion: 'certification-staged-metadata-v1', id: `hrdkorea-15082998-${'a'.repeat(32)}`, identifierKind: 'derived-source-row-key-v1', name: '정보처리기사', qualificationType: '국가기술자격', seriesName: '정보기술', sourceRefs: ['hrdkorea-ntq-current-items-file'], sourceObservedAt: '2026-12-07T00:00:00Z', coverage: { metadata: 'collected', itemSchedules: 'not_collected', fees: 'not_collected', statistics: 'not_collected' } }
  const calendar = { schemaVersion: 'certification-general-calendar-v1', year: 2026, binding: 'general-not-item-specific', sourceRefs: ['hrdkorea-ntq-general-schedule-2026'], sourceObservedAt: '2026-12-07T00:00:00Z', entries: [] }
  render(<CertificationsPage client={client({ status: 'ready', query: '', totalMatches: 1, records: [staged], calendar, ...metadata } as unknown as CertificationsResult)} />)
  expect(await screen.findByText('파생 식별자')).toBeInTheDocument()
  expect(screen.getByText(/일반 일정/)).toBeInTheDocument()
  expect(screen.getAllByText(/수집하지 않음|수집되지 않음/).length).toBeGreaterThan(0)
})
