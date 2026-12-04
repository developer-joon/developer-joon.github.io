import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BenefitDirectoryRepository } from '../data/benefitDirectoryRepository'
import { decodeBenefitDirectoryPageV3 } from '../data/benefitDirectoryRepository'
import type { BenefitDirectoryPage, BenefitDirectorySearchItem, Result } from '../types/benefitDirectory'
import { BenefitsDirectoryPage } from './BenefitsDirectoryPage'

const baseItem: BenefitDirectorySearchItem = {
  companyId: 'KR-CRN-1101111111111', displayName: '가나다 공식', identityLabel: '법인', industry: '소프트웨어',
  sizeLabel: '대기업', region: '서울', summary: '기업 설명', benefitCount: 2, officialCount: 1,
  communityCount: 1, categories: ['leave', 'health'],
  officialSourceReviewedCount: 0, operatorReviewedCount: 0,
  totalPublicBenefitCount: 2, publicBenefitCategories: ['leave', 'health'],
}
const page = (items = [baseItem], overrides: Partial<BenefitDirectoryPage> = {}): BenefitDirectoryPage => ({
  items, hasMore: false, nextCursor: null, total: items.length, ...overrides,
})
const ok = (data: BenefitDirectoryPage): Result<BenefitDirectoryPage> => ({ ok: true, data })
const fail = (message = '검색 실패'): Result<BenefitDirectoryPage> => ({ ok: false, error: { code: 'network', message } })
const decodedPage = (itemOverrides: Record<string, unknown> = {}): BenefitDirectoryPage => decodeBenefitDirectoryPageV3({
  items: [{
    company_id: 'KR-CRN-1101111111111', display_name: '가나다 공식', identity_label: '법인',
    industry: '소프트웨어', size_label: '대기업', region: '서울', summary: '기업 설명',
    benefit_count: 3, official_count: 2, community_count: 1, categories: ['health', 'leave'],
    official_source_reviewed_count: 4, operator_reviewed_count: 5, total_public_benefit_count: 12,
    public_benefit_categories: ['growth', 'health', 'leave'], ...itemOverrides,
  }], has_more: false, next_cursor: null, total: 1,
}, { pageSize: 50 })
function repository(search: BenefitDirectoryRepository['search']): BenefitDirectoryRepository {
  return { search, detail: vi.fn() }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
function cssRule(css: string, selector: string) {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) return ''
  const open = css.indexOf('{', start)
  let depth = 0
  for (let index = open; index < css.length; index += 1) {
    if (css[index] === '{') depth += 1
    if (css[index] === '}') depth -= 1
    if (depth === 0) return css.slice(start, index + 1)
  }
  return ''
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  window.history.replaceState({}, '', '/')
})

describe('dynamic benefit directory search', () => {
  it('shows several concrete historical benefit records before any interaction', () => {
    render(<BenefitsDirectoryPage search="" repository={repository(async () => fail())} />)
    const archive = within(screen.getByRole('region', { name: '과거 채용 공고에서 확인된 복지' }))

    expect(archive.getAllByRole('listitem')).toHaveLength(6)
    expect(archive.getByRole('button', { name: '과거 공고 더 보기' })).toBeVisible()
  })

  it('keeps reviewed historical vacancies searchable when the live directory fails', async () => {
    render(<BenefitsDirectoryPage search="" repository={repository(async () => fail())} />)
    await screen.findByRole('alert')
    const archive = within(screen.getByRole('region', { name: '과거 채용 공고에서 확인된 복지' }))
    expect(archive.getByText(/106개 기업 · 219개 공고 · 복지 224건/)).toBeVisible()
    fireEvent.change(archive.getByLabelText('과거 공고 기업명'), { target: { value: '한국교육시스템' } })
    expect(archive.getByText(/CS 및 주문수집/)).toBeVisible()
    expect(archive.getByText(/2024-07-31/)).toBeVisible()
    expect(archive.getByRole('link', { name: /중소벤처기업진흥공단/ })).toHaveAttribute('href', 'https://www.data.go.kr/data/15100246/fileData.do')
  })
  it('keeps one stable aggregate status and one H1 through loading, error, retry, empty, and nonempty results', async () => {
    const first = deferred<Result<BenefitDirectoryPage>>()
    const retry = deferred<Result<BenefitDirectoryPage>>()
    const replacement = deferred<Result<BenefitDirectoryPage>>()
    const searchA = vi.fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => retry.promise)
    const view = render(<BenefitsDirectoryPage search="" repository={repository(searchA)} />)
    const expectSinglePageStatus = (copy?: string) => {
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
      const statuses = screen.getAllByRole('status')
      expect(statuses).toHaveLength(1)
      expect(statuses[0]).toHaveClass('domestic-directory__results-status')
      expect(statuses[0]).toHaveAttribute('aria-live', 'polite')
      expect(statuses[0]).toHaveAttribute('aria-atomic', 'true')
      if (copy) expect(statuses[0]).toHaveTextContent(copy)
    }

    expectSinglePageStatus('기업을 검색하고 있습니다.')
    first.resolve(fail())
    await act(async () => { await first.promise })
    expect(await screen.findByRole('alert')).toBeVisible()
    expectSinglePageStatus()

    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '다시 시도' }))
    expectSinglePageStatus('기업을 검색하고 있습니다.')
    retry.resolve(ok(page([])))
    await act(async () => { await retry.promise })
    expect(await screen.findByText('등록된 사업체 중 조건에 맞는 결과가 없습니다.')).toBeVisible()
    expectSinglePageStatus('검색 결과 0개 기업')

    view.rerender(<BenefitsDirectoryPage search="" repository={repository(vi.fn(() => replacement.promise))} />)
    expectSinglePageStatus('기업을 검색하고 있습니다.')
    replacement.resolve(ok(page()))
    await act(async () => { await replacement.promise })
    expect(await screen.findByText('가나다 공식')).toBeVisible()
    expectSinglePageStatus('검색 결과 1개 기업')
  })

  it('keeps one page H1 and a search-first accessible control order in loading and ready states', async () => {
    const pending = deferred<Result<BenefitDirectoryPage>>()
    const { container } = render(<BenefitsDirectoryPage search="" repository={repository(vi.fn(() => pending.promise))} />)

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    const searchbox = screen.getByRole('searchbox', { name: '기업명 검색' })
    const category = screen.getByRole('checkbox', { name: '휴가' })
    const publishedOnly = screen.getByRole('checkbox', { name: '복지 정보 있는 기업만' })
    const secondary = screen.getByRole('group', { name: '세부 필터' })
    expect(searchbox.compareDocumentPosition(category) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(category.compareDocumentPosition(publishedOnly) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(publishedOnly.compareDocumentPosition(secondary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(secondary).toHaveAttribute('open')
    expect(screen.getByText('기업을 검색하고 있습니다.').parentElement).toHaveAttribute('aria-live', 'polite')
    expect(screen.getByText('기업을 검색하고 있습니다.').parentElement).toHaveAttribute('aria-atomic', 'true')

    pending.resolve(ok(page()))
    await act(async () => { await pending.promise })
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(container.querySelectorAll('main')).toHaveLength(1)
  })

  it('keeps a collapsed secondary-filter summary named and operable so it can reopen after a resize', async () => {
    const pending = deferred<Result<BenefitDirectoryPage>>()
    render(<BenefitsDirectoryPage search="" repository={repository(vi.fn(() => pending.promise))} />)
    const details = screen.getByRole('group', { name: '세부 필터' })
    const collapse = within(details).getByText('세부 필터 접기')

    fireEvent.click(collapse)

    expect(details).not.toHaveAttribute('open')
    const reopen = await within(details).findByText('세부 필터 다시 열기')
    expect(reopen).toHaveAccessibleName('세부 필터 다시 열기')

    fireEvent.click(reopen)

    await waitFor(() => expect(details).toHaveAttribute('open'))
    expect(within(details).getByText('세부 필터 접기')).toBeInTheDocument()
  })

  it('debounces typing into replaceState and sends the exact RPC input while discrete filters push immediately', async () => {
    vi.useFakeTimers()
    const search = vi.fn(async () => ok(page()))
    const replace = vi.spyOn(window.history, 'replaceState')
    const push = vi.spyOn(window.history, 'pushState')
    window.history.replaceState({}, '', '/benefits/#results')
    render(<BenefitsDirectoryPage search="" repository={repository(search)} debounceMs={300} />)
    await act(async () => { await Promise.resolve() })
    expect(search).toHaveBeenCalledTimes(1)

    fireEvent.change(screen.getByRole('searchbox', { name: '기업명 검색' }), { target: { value: '가' } })
    fireEvent.change(screen.getByRole('searchbox', { name: '기업명 검색' }), { target: { value: '가나' } })
    expect(search).toHaveBeenCalledTimes(1)
    expect(replace).not.toHaveBeenCalledWith({}, '', expect.stringContaining('q='))
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    expect(replace).toHaveBeenLastCalledWith({}, '', '/benefits/?q=%EA%B0%80%EB%82%98#results')
    expect(search).toHaveBeenLastCalledWith({ query: '가나', categories: null, industry: null, size: null, region: null, hasBenefitsOnly: false, pageSize: 50, cursor: null }, expect.any(AbortSignal))

    fireEvent.click(screen.getByRole('checkbox', { name: '건강' }))
    expect(push).toHaveBeenLastCalledWith({}, '', '/benefits/?q=%EA%B0%80%EB%82%98&categories=health#results')
    fireEvent.click(screen.getByRole('checkbox', { name: '휴가' }))
    expect(push).toHaveBeenLastCalledWith({}, '', '/benefits/?q=%EA%B0%80%EB%82%98&categories=leave%2Chealth#results')
    expect(push.mock.calls.flatMap(call => call).join(' ')).not.toContain('category=')

    fireEvent.click(screen.getByRole('checkbox', { name: '복지 정보 있는 기업만' }))
    expect(push).toHaveBeenLastCalledWith({}, '', '/benefits/?q=%EA%B0%80%EB%82%98&categories=leave%2Chealth&hasBenefitsOnly=1#results')
    await act(async () => { await Promise.resolve() })
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ query: '가나', categories: ['leave', 'health'], hasBenefitsOnly: true, cursor: null }), expect.any(AbortSignal))
  })

  it('preserves editable text spacing and applies q and industry together with one replace', async () => {
    vi.useFakeTimers()
    const search = vi.fn(async () => ok(page()))
    const replace = vi.spyOn(window.history, 'replaceState')
    const push = vi.spyOn(window.history, 'pushState')
    render(<BenefitsDirectoryPage search="" repository={repository(search)} debounceMs={300} />)
    await act(async () => { await Promise.resolve() })
    replace.mockClear(); push.mockClear(); search.mockClear()

    const query = screen.getByRole('searchbox', { name: '기업명 검색' })
    const industry = screen.getByRole('textbox', { name: '업종' })
    fireEvent.change(query, { target: { value: '  가나다  ' } })
    fireEvent.change(industry, { target: { value: '소프트웨어 ' } })
    expect(industry).toHaveValue('소프트웨어 ')
    fireEvent.change(industry, { target: { value: '소프트웨어 개발' } })
    expect(industry).toHaveValue('소프트웨어 개발')
    expect(search).not.toHaveBeenCalled()

    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    expect(push).not.toHaveBeenCalled()
    expect(replace).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenLastCalledWith({}, '', '/?q=%EA%B0%80%EB%82%98%EB%8B%A4&industry=%EC%86%8C%ED%94%84%ED%8A%B8%EC%9B%A8%EC%96%B4+%EA%B0%9C%EB%B0%9C')
    expect(search).toHaveBeenCalledTimes(1)
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ query: '가나다', industry: '소프트웨어 개발' }), expect.any(AbortSignal))

    fireEvent.change(query, { target: { value: '가나다 ' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    expect(replace).toHaveBeenCalledTimes(1)
    expect(search).toHaveBeenCalledTimes(1)
    fireEvent.blur(query)
    expect(query).toHaveValue('가나다')
  })

  it('restores controls on popstate, performs one request, and does not write history again', async () => {
    const search = vi.fn(async () => ok(page()))
    const replace = vi.spyOn(window.history, 'replaceState')
    const push = vi.spyOn(window.history, 'pushState')
    render(<BenefitsDirectoryPage search="?q=처음" repository={repository(search)} />)
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1))
    replace.mockClear(); push.mockClear()
    window.history.replaceState({}, '', '/benefits/?q=%EB%92%A4%EB%A1%9C&categories=health%2Cleave&size=small')
    replace.mockClear()
    fireEvent.popState(window)
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('searchbox', { name: '기업명 검색' })).toHaveValue('뒤로')
    expect(screen.getByRole('checkbox', { name: '휴가' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: '건강' })).toBeChecked()
    expect(screen.getByRole('combobox', { name: '기업 규모' })).toHaveValue('small')
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ query: '뒤로', categories: ['leave', 'health'], size: 'small', cursor: null }), expect.any(AbortSignal))
    expect(replace).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it('cancels pending text debounce when popstate restores both drafts', async () => {
    vi.useFakeTimers()
    const search = vi.fn(async () => ok(page()))
    const replace = vi.spyOn(window.history, 'replaceState')
    const push = vi.spyOn(window.history, 'pushState')
    render(<BenefitsDirectoryPage search="?q=처음&industry=제조" repository={repository(search)} debounceMs={300} />)
    await act(async () => { await Promise.resolve() })
    fireEvent.change(screen.getByRole('searchbox', { name: '기업명 검색' }), { target: { value: '보류 중 ' } })
    fireEvent.change(screen.getByRole('textbox', { name: '업종' }), { target: { value: '소프트웨어 ' } })
    replace.mockClear(); push.mockClear(); search.mockClear()

    window.history.replaceState({}, '', '/?q=%EB%92%A4%EB%A1%9C&industry=%EA%B0%9C%EB%B0%9C')
    replace.mockClear()
    fireEvent.popState(window)
    await act(async () => { await Promise.resolve(); await vi.advanceTimersByTimeAsync(300) })

    expect(screen.getByRole('searchbox', { name: '기업명 검색' })).toHaveValue('뒤로')
    expect(screen.getByRole('textbox', { name: '업종' })).toHaveValue('개발')
    expect(search).toHaveBeenCalledTimes(1)
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ query: '뒤로', industry: '개발' }), expect.any(AbortSignal))
    expect(replace).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it('aborts superseded searches and ignores late success or error from the old generation', async () => {
    const a = deferred<Result<BenefitDirectoryPage>>()
    const b = deferred<Result<BenefitDirectoryPage>>()
    const signals: AbortSignal[] = []
    const search = vi.fn<BenefitDirectoryRepository['search']>((_input, signal) => { signals.push(signal!); return signals.length === 1 ? a.promise : b.promise })
    const view = render(<BenefitsDirectoryPage search="?q=A" repository={repository(search)} debounceMs={0} />)
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1))
    fireEvent.change(screen.getByRole('searchbox', { name: '기업명 검색' }), { target: { value: 'B' } })
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2))
    expect(signals[0].aborted).toBe(true)
    b.resolve(ok(page([{ ...baseItem, displayName: 'B 기업' }]))); await act(async () => { await b.promise })
    expect(await screen.findByText('B 기업')).toBeInTheDocument()
    a.resolve(fail('늦은 A 오류')); await act(async () => { await a.promise })
    expect(screen.getByText('B 기업')).toBeInTheDocument()
    expect(screen.queryByText('늦은 A 오류')).not.toBeInTheDocument()
    view.unmount()
    expect(signals[1].aborted).toBe(true)
  })

  it('keeps the prior successful cards during refresh and failure, then retries the new query', async () => {
    const b = deferred<Result<BenefitDirectoryPage>>()
    const retry = deferred<Result<BenefitDirectoryPage>>()
    const search = vi.fn()
      .mockResolvedValueOnce(ok(page([baseItem], { total: 7 })))
      .mockImplementationOnce(() => b.promise)
      .mockImplementationOnce(() => retry.promise)
    render(<BenefitsDirectoryPage search="?q=A" repository={repository(search)} debounceMs={0} />)
    expect(await screen.findByText('가나다 공식')).toBeInTheDocument()
    expect(screen.getByText((_, element) => element?.classList.contains('domestic-directory__count') ?? false)).toHaveTextContent('검색 결과 7개 기업')
    fireEvent.change(screen.getByRole('searchbox', { name: '기업명 검색' }), { target: { value: 'B' } })
    expect(await screen.findByText('새 조건으로 검색하고 있습니다. 이전 결과를 잠시 표시합니다.')).toBeInTheDocument()
    expect(screen.getByText('가나다 공식')).toBeInTheDocument()
    expect(screen.queryByText(/B 검색 결과 7개/)).not.toBeInTheDocument()
    b.resolve(fail('B 검색 실패')); await act(async () => { await b.promise })
    expect(await screen.findByRole('alert')).toHaveTextContent('네트워크 연결을 확인한 뒤 다시 시도해 주세요.')
    expect(screen.getByText('가나다 공식')).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '다시 시도' }))
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ query: 'B' }), expect.any(AbortSignal))
    retry.resolve(ok(page([{ ...baseItem, displayName: 'B 성공' }]))); await act(async () => { await retry.promise })
    expect(await screen.findByText('B 성공')).toBeInTheDocument()
  })

  it('hides completed results immediately when the repository changes and retries only the new repository', async () => {
    const pending = deferred<Result<BenefitDirectoryPage>>()
    const retried = deferred<Result<BenefitDirectoryPage>>()
    const searchA = vi.fn(async () => ok(page([{ ...baseItem, displayName: 'A 기업' }], { total: 7 })))
    const searchB = vi.fn().mockImplementationOnce(() => pending.promise).mockImplementationOnce(() => retried.promise)
    const view = render(<BenefitsDirectoryPage search="?q=같음" repository={repository(searchA)} />)
    expect(await screen.findByText('A 기업')).toBeInTheDocument()

    view.rerender(<BenefitsDirectoryPage search="?q=같음" repository={repository(searchB)} />)
    expect(screen.queryByText('A 기업')).not.toBeInTheDocument()
    expect(screen.queryByText('7개 기업')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('기업을 검색하고 있습니다.')

    pending.resolve(fail('B 검색 실패')); await act(async () => { await pending.promise })
    expect(await screen.findByRole('alert')).toHaveTextContent('네트워크 연결을 확인한 뒤 다시 시도해 주세요.')
    expect(screen.queryByText('A 기업')).not.toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '다시 시도' }))
    expect(searchA).toHaveBeenCalledTimes(1)
    expect(searchB).toHaveBeenCalledTimes(2)
    retried.resolve(ok(page([{ ...baseItem, displayName: 'B 기업' }]))); await act(async () => { await retried.promise })
    expect(await screen.findByText('B 기업')).toBeInTheDocument()
  })

  it('ignores a late old-repository result and stale finalizer after replacement', async () => {
    const a = deferred<Result<BenefitDirectoryPage>>()
    const b = deferred<Result<BenefitDirectoryPage>>()
    const signals: AbortSignal[] = []
    const repoA = repository(vi.fn((_input, signal) => { signals.push(signal!); return a.promise }))
    const repoB = repository(vi.fn((_input, signal) => { signals.push(signal!); return b.promise }))
    const view = render(<BenefitsDirectoryPage search="" repository={repoA} />)
    await waitFor(() => expect(repoA.search).toHaveBeenCalledOnce())
    view.rerender(<BenefitsDirectoryPage search="" repository={repoB} />)
    expect(signals[0].aborted).toBe(true)
    a.resolve(ok(page([{ ...baseItem, displayName: '늦은 A' }]))); await act(async () => { await a.promise })
    expect(screen.queryByText('늦은 A')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('기업을 검색하고 있습니다.')
    b.resolve(ok(page([{ ...baseItem, displayName: '현재 B' }]))); await act(async () => { await b.promise })
    expect(await screen.findByText('현재 B')).toBeInTheDocument()
  })

  it('keeps only the active StrictMode request generation visible', async () => {
    const requests: Array<{ signal: AbortSignal; result: ReturnType<typeof deferred<Result<BenefitDirectoryPage>>> }> = []
    const search = vi.fn<BenefitDirectoryRepository['search']>((_input, signal) => {
      const result = deferred<Result<BenefitDirectoryPage>>()
      requests.push({ signal: signal!, result })
      return result.promise
    })
    render(<StrictMode><BenefitsDirectoryPage search="" repository={repository(search)} /></StrictMode>)
    await waitFor(() => expect(requests.length).toBe(2))
    expect(requests[0].signal.aborted).toBe(true)
    requests[0].result.resolve(ok(page([{ ...baseItem, displayName: '폐기된 요청' }]))); await act(async () => { await requests[0].result.promise })
    expect(screen.queryByText('폐기된 요청')).not.toBeInTheDocument()
    requests[1].result.resolve(ok(page([{ ...baseItem, displayName: '활성 요청' }]))); await act(async () => { await requests[1].result.promise })
    expect(await screen.findByText('활성 요청')).toBeInTheDocument()
  })

  it('shows a sanitized preparing-data alert for configuration failures and retries', async () => {
    const internalMessage = 'PGRST202 search_benefit_companies_v1 https://secret-project.supabase.co'
    const search = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: { code: 'configuration', message: internalMessage } } satisfies Result<BenefitDirectoryPage>)
      .mockResolvedValueOnce(ok(page()))

    render(<BenefitsDirectoryPage search="" repository={repository(search)} />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('기업 데이터를 준비하고 있습니다. 잠시 후 다시 확인해 주세요.')
    expect(alert).not.toHaveTextContent('PGRST202')
    expect(alert).not.toHaveTextContent('search_benefit_companies_v1')
    expect(alert).not.toHaveTextContent('secret-project')
    expect(screen.queryByText('등록된 사업체 중 조건에 맞는 결과가 없습니다.')).not.toBeInTheDocument()

    fireEvent.click(within(alert).getByRole('button', { name: '다시 시도' }))
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('가나다 공식')).toBeInTheDocument()
  })

  it('keeps a production-shaped initial search failure private and distinguishes an honest empty state', async () => {
    const internalMessage = 'PGRST301 https://secret-project.supabase.co SQL select * from private_benefits'
    const search = vi.fn().mockResolvedValueOnce(fail(internalMessage)).mockResolvedValueOnce(ok(page([])))
    render(<BenefitsDirectoryPage search="" repository={repository(search)} />)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('네트워크 연결을 확인한 뒤 다시 시도해 주세요.')
    expect(alert).not.toHaveTextContent('PGRST301')
    expect(alert).not.toHaveTextContent('secret-project')
    expect(alert).not.toHaveTextContent('private_benefits')
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByText('등록된 사업체 중 조건에 맞는 결과가 없습니다.')).toBeInTheDocument()
    expect(screen.queryByText(/복지 없음/)).not.toBeInTheDocument()
  })

  it('prefills only the bounded searched name in the empty company request action', async () => {
    render(<BenefitsDirectoryPage search="?q=%EC%97%86%EB%8A%94+%ED%9A%8C%EC%82%AC" repository={repository(vi.fn(async () => ok(page([]))))} />)
    expect(await screen.findByRole('link', { name: '기업 추가 요청' })).toHaveAttribute('href', '/community/benefits/company-request/?name=%EC%97%86%EB%8A%94+%ED%9A%8C%EC%82%AC')
    expect(screen.getByText('검색 결과는 국내 전체 사업체의 존재 여부를 뜻하지 않습니다.')).toBeVisible()
  })

  it('appends cursor pages, deduplicates company IDs, and preserves cards when next page fails', async () => {
    const second = { ...baseItem, companyId: 'KR-BIZ-1234567890', displayName: '두번째 기업' }
    const signals: AbortSignal[] = []
    const search = vi.fn<BenefitDirectoryRepository['search']>(async (input, signal) => {
      signals.push(signal!)
      if (input.cursor === null) return ok(page([baseItem], { total: 2, hasMore: true, nextCursor: 'opaque' }))
      return signals.length === 2
        ? fail('PGRST301 https://secret-project.supabase.co SQL select * from private_benefits')
        : ok(page([baseItem, second], { total: 2 }))
    })
    const view = render(<BenefitsDirectoryPage search="" repository={repository(search)} />)
    expect(await screen.findByText('가나다 공식')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '더 불러오기' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('네트워크 연결을 확인한 뒤 다시 시도해 주세요.')
    expect(alert).not.toHaveTextContent('PGRST301')
    expect(alert).not.toHaveTextContent('secret-project')
    expect(alert).not.toHaveTextContent('private_benefits')
    expect(screen.getByText('가나다 공식')).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByText('두번째 기업')).toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'opaque' }), expect.any(AbortSignal))
    view.unmount()
    expect(signals.at(-1)?.aborted).toBe(true)
  })

  it('sanitizes configuration failures while loading the next page, preserves cards, and retries', async () => {
    const internalMessage = 'PGRST202 search_benefit_companies_v1 https://secret-project.supabase.co'
    const second = { ...baseItem, companyId: 'KR-BIZ-1234567890', displayName: '두번째 기업' }
    const search = vi.fn<BenefitDirectoryRepository['search']>()
      .mockResolvedValueOnce(ok(page([baseItem], { total: 2, hasMore: true, nextCursor: 'opaque' })))
      .mockResolvedValueOnce({ ok: false, error: { code: 'configuration', message: internalMessage } })
      .mockResolvedValueOnce(ok(page([second], { total: 2 })))

    render(<BenefitsDirectoryPage search="" repository={repository(search)} />)
    expect(await screen.findByText('가나다 공식')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '더 불러오기' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('기업 데이터를 준비하고 있습니다. 잠시 후 다시 확인해 주세요.')
    expect(alert).not.toHaveTextContent('PGRST202')
    expect(alert).not.toHaveTextContent('search_benefit_companies_v1')
    expect(alert).not.toHaveTextContent('secret-project')
    expect(screen.getByText('가나다 공식')).toBeInTheDocument()

    fireEvent.click(within(alert).getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByText('두번째 기업')).toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'opaque' }), expect.any(AbortSignal))
  })

  it('makes benefit availability explicit and removes editorial noise from zero-evidence cards', async () => {
    const zero = { ...baseItem, benefitCount: 0, officialCount: 0, communityCount: 0, categories: [], officialSourceReviewedCount: 0, operatorReviewedCount: 0, totalPublicBenefitCount: 0, publicBenefitCategories: [], summary: '검색 카드에 필요 없는 긴 기업 설명' }
    render(<BenefitsDirectoryPage search="" repository={repository(vi.fn(async () => ok(page([zero]))))} />)
    const card = await screen.findByRole('article')
    expect(card).toHaveTextContent('공개 확인된 복지 정보 없음')
    expect(within(card).getByRole('link', { name: '첫 번째 혜택을 제보해 주세요.' })).toHaveAttribute('href', '/community/benefits/claim/?company=KR-CRN-1101111111111')
    expect(card).toHaveTextContent('소프트웨어 · 대기업 · 서울')
    expect(card).not.toHaveTextContent('검색 카드에 필요 없는 긴 기업 설명')
    expect(card).not.toHaveTextContent('법인')
    expect(screen.getByRole('link', { name: /가나다 공식/ })).toHaveAttribute('href', '/benefits/company/?id=KR-CRN-1101111111111')
    expect(card.textContent).not.toMatch(/source|verified|review|submitter|provenance|검토일|확인일/i)
    expect(within(card).queryByRole('status')).not.toBeInTheDocument()
    expect(card.querySelector('a button, button a, a a, button button')).toBeNull()
  })

  it('keeps repeated zero-evidence card metadata visible without creating per-card live regions', async () => {
    const zero = { ...baseItem, benefitCount: 0, officialCount: 0, communityCount: 0, categories: [], officialSourceReviewedCount: 0, operatorReviewedCount: 0, totalPublicBenefitCount: 0, publicBenefitCategories: [], summary: null }
    const secondZero = { ...zero, companyId: 'KR-BIZ-1234567890', displayName: '두번째 기업' }
    render(<BenefitsDirectoryPage search="" repository={repository(vi.fn(async () => ok(page([zero, secondZero]))))} />)

    const messages = await screen.findAllByText('공개 확인된 복지 정보 없음')
    expect(messages).toHaveLength(2)
    messages.forEach(message => expect(message).toBeVisible())
    const cards = screen.getAllByRole('article')
    cards.forEach(card => expect(within(card).queryByRole('status')).not.toBeInTheDocument())

    const statuses = screen.getAllByRole('status')
    expect(statuses).toHaveLength(1)
    expect(statuses[0]).toHaveClass('domestic-directory__results-status')
    expect(statuses[0]).toHaveAttribute('aria-live', 'polite')
    expect(statuses[0]).toHaveAttribute('aria-atomic', 'true')
    expect(statuses[0]).toHaveTextContent('검색 결과 2개 기업')
  })

  it('states that the directory is a bounded index rather than every domestic company', async () => {
    render(<BenefitsDirectoryPage search="" repository={repository(vi.fn(async () => ok(page([baseItem]))))} />)
    expect(await screen.findByText('공개 명단과 사용자 검증으로 등록된 국내 사업체를 검색합니다.')).toBeVisible()
    expect(screen.getByText('40,053개 검색 인덱스이며 전체 기업 명부가 아님을 알려드립니다.')).toBeVisible()
  })

  it('renders the decoded server total, categories, and four nonzero authority tiers in fixed order', async () => {
    render(<BenefitsDirectoryPage search="" repository={repository(vi.fn(async () => ok(decodedPage())))} />)
    const card = await screen.findByRole('article')
    expect(card).toHaveTextContent('공개 확인된 복지 정보 있음')
    expect(card).toHaveTextContent('총 12개 복지 제안')
    expect(within(card).getByLabelText('복지 범주')).toHaveTextContent('성장 · 건강 · 휴가')
    expect(within(card).getByLabelText('확인 권위별 복지 제안 수').textContent).toBe('공식 확인 2개공식 출처 확인 4개운영자 검토 정보 5개커뮤니티 확인 1개')
    const children = Array.from(card.children)
    const position = (selector: string) => children.findIndex(node => node.matches(selector))
    expect(position('h3')).toBeLessThan(position('.domestic-directory__availability'))
    expect(position('.domestic-directory__availability')).toBeLessThan(position('.domestic-directory__categories'))
    expect(position('.domestic-directory__categories')).toBeLessThan(position('.domestic-directory__size'))
  })

  it('omits zero authority badges and uses the exact nonabsence zero state', async () => {
    const positive = decodedPage({ benefit_count: 0, official_count: 0, community_count: 0, categories: [], official_source_reviewed_count: 2, operator_reviewed_count: 0, total_public_benefit_count: 2, public_benefit_categories: ['health'] })
    const zero = decodedPage({ benefit_count: 0, official_count: 0, community_count: 0, categories: [], official_source_reviewed_count: 0, operator_reviewed_count: 0, total_public_benefit_count: 0, public_benefit_categories: [] })
    const positiveSearch = vi.fn(async () => ok(positive))
    const view = render(<BenefitsDirectoryPage search="?q=있음" repository={repository(positiveSearch)} debounceMs={0} />)
    let card = await screen.findByRole('article')
    expect(within(card).getByLabelText('확인 권위별 복지 제안 수').textContent).toBe('공식 출처 확인 2개')
    expect(card).not.toHaveTextContent('운영자 검토 정보')
    view.unmount()
    render(<BenefitsDirectoryPage search="?q=없음" repository={repository(vi.fn(async () => ok(zero)))} debounceMs={0} />)
    card = await screen.findByRole('article')
    expect(card).toHaveTextContent('공개 확인된 복지 정보 없음')
    expect(card).toHaveTextContent('복지가 없다는 뜻은 아닙니다.')
    expect(within(card).queryByLabelText('확인 권위별 복지 제안 수')).not.toBeInTheDocument()
    expect(within(card).queryByLabelText('복지 범주')).not.toBeInTheDocument()
  })

  it('keeps authority badges wrapping and visually distinct without relying on color alone', () => {
    const css = readFileSync('src/styles/benefits.css', 'utf8')
    const list = cssRule(css, '.benefits-page .domestic-directory__authorities')
    const badge = cssRule(css, '.benefits-page .domestic-directory__authority')
    expect(list).toContain('flex-wrap: wrap')
    expect(list).toContain('min-width: 0')
    expect(badge).toContain('overflow-wrap: anywhere')
    expect(cssRule(css, '.benefits-page .domestic-directory__authority--official-source')).toContain('border-style: double')
    expect(cssRule(css, '.benefits-page .domestic-directory__authority--operator')).toContain('border-style: dashed')
    expect(cssRule(css, '.benefits-page .domestic-directory__authority--community')).toContain('border-style: dotted')
    expect(cssRule(css, '.benefit-company-page__sources a')).toContain('min-height: 44px')
  })
})
