import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BenefitsApp } from '../BenefitsApp'
import type { CompanyEmploymentClient } from '../dataAtlas/companyEmploymentClient'
import { decodeBenefitCompanyDetailV3, type BenefitDirectoryRepository } from '../data/benefitDirectoryRepository'
import type { BenefitCompanyDetail, BenefitDirectoryErrorCode, Result } from '../types/benefitDirectory'
import { BenefitDirectoryCompanyPage } from './BenefitDirectoryCompanyPage'

const CRN_A = 'KR-CRN-1101111111111'
const CRN_B = 'KR-CRN-2202222222222'
const BIZ = 'KR-BIZ-1234567890'
const CAN = `KR-CAN-${'a'.repeat(32)}`
const publication = (overrides: Partial<BenefitCompanyDetail['publications'][number]> = {}): BenefitCompanyDetail['publications'][number] => ({
  publicationId: '123e4567-e89b-42d3-a456-426614174000',
  categoryId: 'leave',
  title: '재충전 휴가',
  description: '연차 외 휴가를 지원합니다.',
  eligibilityText: '정규직 구성원',
  conditionText: '입사 1년 후',
  trustLabel: '공식 확인',
  revision: 9,
  originClaimId: null,
  ...overrides,
})
const claim = (overrides: Partial<BenefitCompanyDetail['claims'][number]> = {}): BenefitCompanyDetail['claims'][number] => ({
  claimId: '223e4567-e89b-42d3-a456-426614174000', categoryId: 'health', categoryName: '건강',
  title: '건강 지원 제보', description: '건강 지원을 관찰했습니다.', eligibilityText: '재직자', conditionText: '근속 1년',
  statusCode: 'submitted', statusLabel: '제보됨', nickname: '빵친구', submittedAt: '2026-11-20T09:30:00.000000+09:00',
  observedOn: '2026-11-19', confirmCount: 0, disputeCount: 0, lastConfirmationAt: null, ...overrides,
})
const detail = (id = CRN_A, publications: BenefitCompanyDetail['publications'] = [publication()], claims: BenefitCompanyDetail['claims'] = []): BenefitCompanyDetail => ({
  company: {
    companyId: id,
    displayName: id === CRN_B ? '나 기업' : '가 기업',
    identityLabel: '법인',
    industry: '소프트웨어',
    sizeLabel: '중견기업',
    region: '서울',
    summary: '공개 기업 소개입니다.',
  },
  publications,
  claims,
  operatorPublications: [],
})
function decodedOperatorDetail(): BenefitCompanyDetail {
  return decodeBenefitCompanyDetailV3({
    company: { company_id: CRN_A, display_name: '가 기업', identity_label: '법인', industry: '소프트웨어', size_label: '중견기업', region: '서울', summary: null },
    publications: [], claims: [],
    operator_publications: [
      {
        publication_id: '323e4567-e89b-42d3-a456-426614174000', category_id: 'leave', title: '공식 휴가 지원', description: '회사 공개 자료에서 확인한 휴가 지원입니다.',
        eligibility_text: '정규직 구성원', condition_text: '입사 1년 후', authority: 'official_source_reviewed', revision: 3,
        observed_at: '2026-11-20T00:00:00Z', reviewed_at: '2026-11-22T00:00:00Z', limitation_codes: ['historical', 'bounded_scope'],
        sources: [
          { source_id: 'internal-source-id-a', source_kind: 'company_owned', title: '회사 복지 안내', url: 'https://example.com/benefits/very-long-safe-source', observed_at: '2026-11-19T00:00:00Z', checked_at: '2026-11-21T00:00:00Z' },
          { source_id: 'internal-source-id-b', source_kind: 'public_agency', title: '공공기관 공개 자료', url: 'https://agency.example/record', observed_at: null, checked_at: '2026-11-21T00:00:00Z' },
        ],
      },
      {
        publication_id: '423e4567-e89b-42d3-a456-426614174000', category_id: 'health', title: '검토 건강 지원', description: '공개 출처를 바탕으로 검토한 건강 지원입니다.',
        eligibility_text: null, condition_text: null, authority: 'operator_reviewed', revision: 4,
        observed_at: null, reviewed_at: '2026-11-23T00:00:00Z', limitation_codes: ['currentness_unknown', 'group_scope', 'conflict_disclosed', 'source_unavailable'],
        sources: [{ source_id: 'internal-source-id-c', source_kind: 'third_party_public', title: '공개 기사', url: 'https://news.example/benefit', observed_at: null, checked_at: '2026-11-22T00:00:00Z' }],
      },
    ],
  }, CRN_A)
}
const ok = (value: BenefitCompanyDetail): Result<BenefitCompanyDetail> => ({ ok: true, data: value })
const failure = (code: BenefitDirectoryErrorCode, message = 'raw internal message'): Result<BenefitCompanyDetail> => ({ ok: false, error: { code, message } })
function repository(load: BenefitDirectoryRepository['detail']): BenefitDirectoryRepository {
  return { search: vi.fn(), detail: load }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(next => { resolve = next })
  return { promise, resolve }
}

afterEach(() => {
  vi.restoreAllMocks()
  window.history.replaceState({}, '', '/')
})

describe('BenefitDirectoryCompanyPage', () => {
  it.each([
    '',
    '?q=x',
    `?id=${CRN_A}&id=${CRN_B}`,
    `?id=${'A'.repeat(5000)}`,
    `?id=%20${CRN_A}`,
    `?id=${CRN_A}%20`,
    '?id=KR-CRN-123',
    '?id=kr-crn-1101111111111',
    '?id=%4BR-CRN-1101111111111',
    `?%69d=${BIZ}`,
    `?i%64=${BIZ}`,
    `?ID=${BIZ}`,
    `?id=${BIZ}&%69d=${BIZ}`,
    '?id=%ZZ',
  ])('rejects an invalid literal company link without an RPC: %s', search => {
    const load = vi.fn<BenefitDirectoryRepository['detail']>()
    render(<BenefitDirectoryCompanyPage search={search} repository={repository(load)} />)
    expect(screen.getByRole('alert')).toHaveTextContent('유효하지 않은 기업 상세 링크입니다.')
    expect(load).not.toHaveBeenCalled()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it.each([CRN_A, BIZ, CAN])('passes canonical server ID %s to detail unchanged', async id => {
    const load = vi.fn<BenefitDirectoryRepository['detail']>().mockResolvedValue(ok(detail(id, [])))
    render(<BenefitDirectoryCompanyPage search={`?id=${id}`} repository={repository(load)} />)
    await screen.findByRole('heading', { name: '가 기업' })
    expect(load).toHaveBeenCalledWith(id, expect.any(AbortSignal))
  })

  it('renders public company fields and publications in canonical category order without private metadata', async () => {
    const publications = [
      publication({ publicationId: '123e4567-e89b-42d3-a456-426614174001', categoryId: 'health', title: '건강 검진', description: '정기 검진을 지원합니다.', eligibilityText: null, conditionText: null, trustLabel: '사용자 제보' }),
      publication(),
      publication({ publicationId: '123e4567-e89b-42d3-a456-426614174002', title: '추가 휴가', description: '특별 휴가입니다.', eligibilityText: null, conditionText: '승인 후' }),
    ]
    const load = vi.fn<BenefitDirectoryRepository['detail']>().mockResolvedValue(ok(detail(CRN_A, publications)))
    const { container } = render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}&q=%EA%B0%80`} repository={repository(load)} />)

    expect(screen.getByRole('status')).toHaveTextContent('기업 복지 정보를 불러오고 있습니다.')
    expect(await screen.findByRole('heading', { name: '가 기업' })).toBeVisible()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByText('확인 상태 · 공개 명단에서 확인된 사업체입니다.')).toBeVisible()
    expect(screen.getByText('소프트웨어 · 중견기업 · 서울')).toBeVisible()
    expect(screen.queryByText('공개 기업 소개입니다.')).not.toBeInTheDocument()

    const headings = screen.getAllByRole('heading', { level: 2 }).map(node => node.textContent)
    expect(headings).toEqual(['공시 기반 근무 현황', '공식 확인 혜택', '공식 출처 확인', '운영자 검토 정보', '커뮤니티 확인 혜택', '제보된 혜택', '재확인 필요'])
    const official = screen.getByRole('region', { name: '공식 확인 혜택' })
    expect(within(official).getAllByRole('article').map(node => node.querySelector('h3')?.textContent)).toEqual(['재충전 휴가', '추가 휴가'])
    expect(within(official).getByText('대상')).toBeVisible()
    expect(within(official).getByText('정규직 구성원')).toBeVisible()
    expect(within(official).getAllByText('조건')).toHaveLength(2)
    expect(within(official).getByText('입사 1년 후')).toBeVisible()
    expect(screen.getAllByText('공식 공개 자료')).toHaveLength(2)
    expect(screen.getByText('커뮤니티 검토 게시')).toBeVisible()
    expect(screen.getByRole('link', { name: '기업 검색으로 돌아가기' })).toHaveAttribute('href', '/benefits/?q=%EA%B0%80')

    const publicText = container.textContent ?? ''
    expect(publicText).not.toMatch(/revision|source|verified|review|submitter|reviewer|digest|provenance|확인일|검토일/i)
    expect(publicText).not.toContain('9')
  })

  it('binds the honest zero-publication CTA to the Task 7 submission route contract', async () => {
    const load = vi.fn<BenefitDirectoryRepository['detail']>().mockResolvedValue(ok(detail(CRN_A, [])))
    render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repository(load)} />)
    await screen.findByRole('heading', { name: '가 기업' })
    expect(screen.getByRole('region', { name: '공식 확인 혜택' })).toHaveTextContent('게시된 공식 확인 혜택이 아직 없습니다.')
    expect(screen.queryByText(/복지 없음/)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '이 기업의 혜택 제보' })).toHaveAttribute('href', `/community/benefits/claim/?company=${CRN_A}`)
    expect(screen.getByRole('link', { name: '기업 검색으로 돌아가기' })).toHaveAttribute('href', '/benefits/')
  })

  it('renders linked claim history on its single publication card and never duplicates the promoted benefit', async () => {
    const linkedId = '223e4567-e89b-42d3-a456-426614174001'
    const publications = [
      publication(),
      publication({ publicationId: '123e4567-e89b-42d3-a456-426614174001', trustLabel: '사용자 제보', title: '커뮤니티 식대', originClaimId: linkedId }),
    ]
    const claims = [
      claim({ claimId: linkedId, statusCode: 'community_confirmed', statusLabel: '커뮤니티 확인', confirmCount: 4, lastConfirmationAt: '2026-11-22T12:00:00.000000+09:00', title: '확인 이력' }),
      claim(),
      claim({ claimId: '223e4567-e89b-42d3-a456-426614174002', statusCode: 'disputed', statusLabel: '재확인 필요', disputeCount: 2, title: '논쟁 중 제보' }),
    ]
    render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repository(vi.fn(async () => ok(detail(CRN_A, publications, claims))))} />)
    await screen.findByRole('heading', { name: '가 기업' })

    expect(screen.getByText('확인 상태 · 공개 명단에서 확인된 사업체입니다.')).toBeVisible()
    expect(screen.getByRole('link', { name: '이 기업의 혜택 제보' })).toHaveAttribute('href', `/community/benefits/claim/?company=${CRN_A}`)
    expect(screen.getAllByRole('heading', { level: 2 }).map(node => node.textContent)).toEqual(['공시 기반 근무 현황', '공식 확인 혜택', '공식 출처 확인', '운영자 검토 정보', '커뮤니티 확인 혜택', '제보된 혜택', '재확인 필요'])
    const community = screen.getByRole('region', { name: '커뮤니티 확인 혜택' })
    expect(within(community).getAllByRole('article')).toHaveLength(1)
    expect(within(community).getByRole('article')).toHaveAttribute('id', `claim-${linkedId}`)
    expect(within(community).getByText('커뮤니티 확인 이력')).toBeVisible()
    expect(within(community).getByText('확인 4 · 이의 0')).toBeVisible()
    expect(screen.getAllByRole('article')).toHaveLength(4)

    const submitted = screen.getByRole('region', { name: '제보된 혜택' })
    expect(submitted).toHaveTextContent('빵친구')
    expect(within(submitted).getByText('최초 제보').nextElementSibling).toHaveTextContent('2026. 11. 20.')
    expect(within(submitted).getByText('마지막 확인').nextElementSibling).toHaveTextContent('아직 확인 없음')
    expect(submitted).toHaveTextContent('확인 0 · 이의 0')
    expect(within(submitted).getByText('관찰일').nextElementSibling).toHaveTextContent('2026. 11. 19.')
    expect(submitted).toHaveTextContent('커뮤니티 제보이며 회사의 공식 발표가 아닙니다.')
    expect(within(submitted).getByRole('link', { name: '확인 또는 이의 남기기' })).toHaveAttribute('href', `/community/benefits/claim-reaction/?company=${CRN_A}&claim=223e4567-e89b-42d3-a456-426614174000`)
    expect(screen.queryByText(/자동 만료|만료 예정/)).not.toBeInTheDocument()
  })

  it('attaches community history to an official publication without rendering a second community card', async () => {
    const linked = claim({ statusCode: 'community_confirmed', statusLabel: '커뮤니티 확인', confirmCount: 3, lastConfirmationAt: '2026-11-22T12:00:00.000000+09:00' })
    const official = publication({ originClaimId: linked.claimId })
    render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repository(vi.fn(async () => ok(detail(CRN_A, [official], [linked]))))} />)
    await screen.findByRole('heading', { name: '가 기업' })
    const officialGroup = screen.getByRole('region', { name: '공식 확인 혜택' })
    expect(within(officialGroup).getAllByRole('article')).toHaveLength(1)
    expect(within(officialGroup).getByRole('article')).toHaveAttribute('id', `claim-${linked.claimId}`)
    expect(within(officialGroup).getByText('커뮤니티 확인 이력')).toBeVisible()
    expect(screen.getByRole('region', { name: '커뮤니티 확인 혜택' })).toHaveTextContent('게시된 커뮤니티 확인 혜택이나 확인 이력이 아직 없습니다.')
  })

  it('renders an unmatched confirmed claim only as a non-counting inconsistency state', async () => {
    const impossible = claim({ statusCode: 'community_confirmed', statusLabel: '커뮤니티 확인', confirmCount: 3, lastConfirmationAt: '2026-11-22T12:00:00.000000+09:00' })
    render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repository(vi.fn(async () => ok(detail(CRN_A, [], [impossible]))))} />)
    await screen.findByRole('heading', { name: '가 기업' })
    const community = screen.getByRole('region', { name: '커뮤니티 확인 혜택' })
    expect(within(community).queryByRole('article')).not.toBeInTheDocument()
    expect(within(community).getByRole('status')).toHaveTextContent('연결 정보 불일치')
  })


  it('renders every detail group when all authority groups are empty without inferring no benefits', async () => {
    render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repository(vi.fn(async () => ok(detail(CRN_A, [], []))))} />)
    await screen.findByRole('heading', { name: '가 기업' })
    expect(screen.getAllByRole('heading', { level: 2 }).map(node => node.textContent)).toEqual(['공시 기반 근무 현황', '공식 확인 혜택', '공식 출처 확인', '운영자 검토 정보', '커뮤니티 확인 혜택', '제보된 혜택', '재확인 필요'])
    expect(screen.getByRole('region', { name: '공식 확인 혜택' })).toHaveTextContent('게시된 공식 확인 혜택이 아직 없습니다.')
    expect(screen.getByRole('region', { name: '커뮤니티 확인 혜택' })).toHaveTextContent('게시된 커뮤니티 확인 혜택이나 확인 이력이 아직 없습니다.')
    expect(screen.getByRole('region', { name: '제보된 혜택' })).toHaveTextContent('검토 중인 공개 제보가 없습니다.')
    expect(screen.getByRole('region', { name: '재확인 필요' })).toHaveTextContent('재확인이 필요한 공개 제보가 없습니다.')
    expect(document.body.textContent).not.toMatch(/복지 없음/)
  })

  it('renders decoded operator publications as separate ordered authority groups with complete disclosures', async () => {
    const { container } = render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repository(vi.fn(async () => ok(decodedOperatorDetail())))} />)
    await screen.findByRole('heading', { name: '가 기업' })
    expect(screen.getAllByRole('heading', { level: 2 }).map(node => node.textContent)).toEqual([
      '공시 기반 근무 현황', '공식 확인 혜택', '공식 출처 확인', '운영자 검토 정보', '커뮤니티 확인 혜택', '제보된 혜택', '재확인 필요',
    ])
    const officialSource = screen.getByRole('region', { name: '공식 출처 확인' })
    expect(within(officialSource).getByRole('article')).toHaveTextContent('휴가·근무시간')
    expect(officialSource).toHaveTextContent('공식 휴가 지원')
    expect(officialSource).toHaveTextContent('정규직 구성원')
    expect(officialSource).toHaveTextContent('입사 1년 후')
    expect(officialSource).toHaveTextContent('자료 관찰일')
    expect(officialSource).toHaveTextContent('검토일')
    expect(officialSource).toHaveTextContent('과거 시점 자료')
    expect(officialSource).toHaveTextContent('확인 범위가 제한됨')
    const links = within(officialSource).getAllByRole('link')
    expect(links).toHaveLength(2)
    links.forEach(link => {
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noreferrer')
      expect(link.getAttribute('href')).toMatch(/^https:\/\//)
    })
    expect(officialSource).toHaveTextContent('회사 소유 공개 자료')
    expect(officialSource).toHaveTextContent('공공기관 공개 자료')

    const operator = screen.getByRole('region', { name: '운영자 검토 정보' })
    expect(operator).toHaveTextContent('건강·보험')
    expect(operator).toHaveTextContent('현재성 확인 불가')
    expect(operator).toHaveTextContent('기업집단 범위 자료')
    expect(operator).toHaveTextContent('상충 정보 공개')
    expect(operator).toHaveTextContent('일부 출처 이용 불가')
    expect(operator).toHaveTextContent('제3자 공개 자료')
    expect(operator).not.toHaveTextContent('대상')
    expect(operator).not.toHaveTextContent('조건')

    const times = Array.from(container.querySelectorAll('time'))
    expect(times.map(time => time.getAttribute('datetime'))).toEqual([
      '2026-11-20T00:00:00Z',
      '2026-11-22T00:00:00Z',
      '2026-11-19T00:00:00Z',
      '2026-11-21T00:00:00Z',
      '2026-11-21T00:00:00Z',
      '2026-11-23T00:00:00Z',
      '2026-11-22T00:00:00Z',
    ])
    expect(times.map(time => time.textContent)).toEqual([
      '2026. 11. 20.',
      '2026. 11. 22.',
      '2026. 11. 19.',
      '2026. 11. 21.',
      '2026. 11. 21.',
      '2026. 11. 23.',
      '2026. 11. 22.',
    ])
    for (const time of times) expect(time.textContent).not.toContain(time.getAttribute('datetime'))
    expect(container.textContent).not.toMatch(/2026-11-\d{2}T00:00:00Z/)

    const serialized = container.innerHTML
    expect(serialized).not.toMatch(/323e4567|423e4567|internal-source-id|revision|quote|private_path|source_digest|candidate_digest|reviewer_identity|provenance/i)
  })

  it('focuses a matching rendered claim hash once and ignores invalid claim hashes', async () => {
    const target = claim()
    window.history.replaceState({}, '', `/?id=${CRN_A}#claim-${target.claimId}`)
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    const repo = repository(vi.fn(async () => ok(detail(CRN_A, [], [target]))))
    const view = render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repo} />)
    await waitFor(() => expect(document.getElementById(`claim-${target.claimId}`)).toBeInTheDocument())
    await waitFor(() => expect(focus).toHaveBeenCalledTimes(1))
    expect(document.getElementById(`claim-${target.claimId}`)).toHaveAttribute('tabindex', '-1')
    view.rerender(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repo} />)
    expect(focus).toHaveBeenCalledTimes(1)

    window.history.replaceState({}, '', `/?id=${CRN_A}#claim-123e4567-e89b-42d3-a456-426614174099`)
    const second = render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repo} />)
    await within(second.container).findByRole('heading', { name: '가 기업' })
    expect(focus).toHaveBeenCalledTimes(1)
  })

  it('keeps exactly one H1 in loading and error states', async () => {
    const request = deferred<Result<BenefitCompanyDetail>>()
    render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repository(vi.fn(() => request.promise))} />)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    request.resolve(failure('network'))
    await act(async () => { await request.promise })
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('alert')).toBeVisible()
  })

  it.each([
    ['not_found', '기업 정보를 찾을 수 없습니다.', false],
    ['invalid_response', '기업 정보를 표시할 수 없습니다.', true],
    ['network', '네트워크 연결을 확인한 뒤 다시 시도해 주세요.', true],
    ['unknown', '기업 복지 정보를 불러오지 못했습니다.', true],
  ] as const)('keeps %s distinct and only retries recoverable failures', async (code, copy, canRetry) => {
    const load = vi.fn<BenefitDirectoryRepository['detail']>().mockResolvedValue(failure(code))
    render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repository(load)} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(copy)
    expect(screen.queryByText('raw internal message')).not.toBeInTheDocument()
    expect(Boolean(screen.queryByRole('button', { name: '다시 시도' }))).toBe(canRetry)
  })

  it('shows the shared preparation state for a production-shaped detail configuration failure', async () => {
    const internalMessage = 'PGRST202 detail_benefit_company_v1 https://secret-project.supabase.co'
    const load = vi.fn<BenefitDirectoryRepository['detail']>()
      .mockResolvedValueOnce(failure('configuration', internalMessage))
      .mockResolvedValueOnce(ok(detail(CRN_A, [])))
    render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repository(load)} />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('기업 데이터를 준비하고 있습니다. 잠시 후 다시 확인해 주세요.')
    expect(alert).not.toHaveTextContent('PGRST202')
    expect(alert).not.toHaveTextContent('detail_benefit_company_v1')
    expect(alert).not.toHaveTextContent('secret-project')

    fireEvent.click(within(alert).getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByRole('heading', { name: '가 기업' })).toBeVisible()
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('hides loaded A at render time while B is pending', async () => {
    const b = deferred<Result<BenefitCompanyDetail>>()
    const load = vi.fn<BenefitDirectoryRepository['detail']>((id) => id === CRN_A ? Promise.resolve(ok(detail(CRN_A))) : b.promise)
    const repo = repository(load)
    const view = render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repo} />)
    expect(await screen.findByRole('heading', { name: '가 기업' })).toBeVisible()

    view.rerender(<BenefitDirectoryCompanyPage search={`?id=${CRN_B}`} repository={repo} />)
    expect(screen.queryByRole('heading', { name: '가 기업' })).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('불러오고 있습니다')
    await act(async () => b.resolve(ok(detail(CRN_B))))
    expect(await screen.findByRole('heading', { name: '나 기업' })).toBeVisible()
  })

  it('hides A synchronously for pending B, aborts A, and ignores late A', async () => {
    const a = deferred<Result<BenefitCompanyDetail>>()
    const b = deferred<Result<BenefitCompanyDetail>>()
    const signals = new Map<string, AbortSignal>()
    const load = vi.fn<BenefitDirectoryRepository['detail']>((id, signal) => {
      signals.set(id, signal!)
      return id === CRN_A ? a.promise : b.promise
    })
    const repo = repository(load)
    const view = render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repo} />)
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1))

    view.rerender(<BenefitDirectoryCompanyPage search={`?id=${CRN_B}`} repository={repo} />)
    expect(screen.queryByRole('heading', { name: '가 기업' })).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('불러오고 있습니다')
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    expect(signals.get(CRN_A)?.aborted).toBe(true)
    await act(async () => a.resolve(ok(detail(CRN_A))))
    expect(screen.queryByRole('heading', { name: '가 기업' })).not.toBeInTheDocument()
    await act(async () => b.resolve(ok(detail(CRN_B))))
    expect(await screen.findByRole('heading', { name: '나 기업' })).toBeVisible()
  })

  it('keys visible state and retry to the current ID and repository identity', async () => {
    const a = deferred<Result<BenefitCompanyDetail>>()
    const b = deferred<Result<BenefitCompanyDetail>>()
    const bRetry = deferred<Result<BenefitCompanyDetail>>()
    const calls: Array<{ id: string; signal: AbortSignal }> = []
    const repo = repository(vi.fn((id, signal) => {
      calls.push({ id, signal: signal! })
      if (id === CRN_A) return a.promise
      return calls.filter(call => call.id === CRN_B).length === 1 ? b.promise : bRetry.promise
    }))
    const view = render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repo} />)
    await waitFor(() => expect(calls).toHaveLength(1))
    await act(async () => a.resolve(failure('network')))
    expect(await screen.findByRole('alert')).toHaveTextContent('네트워크')

    view.rerender(<BenefitDirectoryCompanyPage search={`?id=${CRN_B}`} repository={repo} />)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('불러오고 있습니다')
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[0].signal.aborted).toBe(true)
    await act(async () => b.resolve(failure('network')))
    fireEvent.click(await screen.findByRole('button', { name: '다시 시도' }))
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[2].id).toBe(CRN_B)
    await act(async () => bRetry.resolve(ok(detail(CRN_B))))
    expect(await screen.findByRole('heading', { name: '나 기업' })).toBeVisible()
  })

  it('aborts on repository replacement and unmount and stays StrictMode safe', async () => {
    const signals: AbortSignal[] = []
    const pending = deferred<Result<BenefitCompanyDetail>>()
    const first = repository(vi.fn((_id, signal) => { signals.push(signal!); return pending.promise }))
    const second = repository(vi.fn((_id, signal) => { signals.push(signal!); return Promise.resolve(ok(detail(CRN_A, []))) }))
    const view = render(<StrictMode><BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={first} /></StrictMode>)
    await waitFor(() => expect(signals.length).toBeGreaterThanOrEqual(2))
    view.rerender(<StrictMode><BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={second} /></StrictMode>)
    expect(screen.getByRole('status')).toHaveTextContent('불러오고 있습니다')
    await screen.findByRole('heading', { name: '가 기업' })
    expect(signals.slice(0, -1).every(signal => signal.aborted)).toBe(true)
    view.unmount()
    expect(signals.at(-1)?.aborted).toBe(true)
  })

  it('loads employment only after benefit identity is ready and places it between header and benefit groups', async () => {
    const employmentLoad = vi.fn<CompanyEmploymentClient['load']>(async () => ({ status: 'out_of_scope', recordState: 'out_of_scope', datasetVersion: 'v1', freshnessState: 'fresh', sourceObservedAt: null, artifactFallback: false }))
    const { container } = render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repository(vi.fn(async () => ok(detail())))} employmentClient={{ load: employmentLoad }} />)
    await screen.findByText('이 기업의 공시 직원 현황은 현재 수집 범위 밖입니다.')
    expect(employmentLoad).toHaveBeenCalledWith(CRN_A, expect.any(AbortSignal))
    const header = container.querySelector('.benefit-company-page__header')
    const panel = container.querySelector('.company-employment-panel')
    const groups = container.querySelector('.benefit-company-page__groups')
    expect(header?.compareDocumentPosition(panel!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(panel?.compareDocumentPosition(groups!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 2, name: '공시 기반 근무 현황' })).toBeVisible()
  })

  it('does not load employment when benefit detail fails', async () => {
    const employmentLoad = vi.fn<CompanyEmploymentClient['load']>()
    render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repository(vi.fn(async () => failure('network')))} employmentClient={{ load: employmentLoad }} />)
    await screen.findByRole('alert')
    expect(employmentLoad).not.toHaveBeenCalled()
  })

  it.each(['unavailable', 'corrupt'] as const)('keeps all benefit content intact when employment is %s', async status => {
    const employmentLoad = vi.fn<CompanyEmploymentClient['load']>(async () => ({ status }))
    render(<BenefitDirectoryCompanyPage search={`?id=${CRN_A}`} repository={repository(vi.fn(async () => ok(detail())))} employmentClient={{ load: employmentLoad }} />)
    await screen.findByRole(status === 'corrupt' ? 'alert' : 'status', { name: '' }).catch(() => undefined)
    expect(await screen.findByRole('heading', { name: '재충전 휴가' })).toBeVisible()
    expect(screen.getByRole('region', { name: '공식 확인 혜택' })).toHaveTextContent('연차 외 휴가를 지원합니다.')
  })
})

describe('public route dispatch', () => {
  it('maps the canonical company route to the lazy dynamic page and preserves query', async () => {
    const load = vi.fn<BenefitDirectoryRepository['detail']>().mockResolvedValue(ok(detail(BIZ, [])))
    render(<BenefitsApp pathname="/benefits/company/" search={`?id=${BIZ}`} benefitDirectoryRepository={repository(load)} />)
    expect(await screen.findByRole('heading', { name: '가 기업' })).toBeVisible()
    expect(load).toHaveBeenCalledWith(BIZ, expect.any(AbortSignal))
  })
})
