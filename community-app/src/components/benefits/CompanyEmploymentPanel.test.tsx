import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { companyEmploymentSchema } from '../../dataAtlas/contracts'
import type { CompanyEmploymentClient, CompanyEmploymentResult } from '../../dataAtlas/companyEmploymentClient'
import { CompanyEmploymentPanel } from './CompanyEmploymentPanel'

const A = 'KR-CRN-1101111111111'
const B = 'KR-CRN-2202222222222'
const record = (overrides: Record<string, unknown> = {}): Extract<CompanyEmploymentResult, { status: 'ready' }>['record'] => {
  const parsed = companyEmploymentSchema.parse({
  schemaVersion: 'company-employment-v1', id: A, recordState: 'in_scope', sourceRefs: ['dart'], sourceObservedAt: '2026-03-31T00:00:00Z', sourcePayloadSha256: '1'.repeat(64), projectionSha256: '2'.repeat(64), licenseRefs: [], companyId: A,
  reportId: '20260331000001', reportType: '사업보고서', reportPeriodStart: '2025-01-01', reportPeriodEnd: '2025-12-31', correctedReportId: '20260330000002',
  employees: [{ businessSegment: '전체 사업', gender: '남', employmentType: '정규직',
    employeeCount: { status: 'reported_value', value: 1234, unit: '명', sourceRefs: ['dart'] },
    averageTenureYears: { status: 'reported_value', value: 4.125000, unit: '년', sourceRefs: ['dart'] },
    annualPayroll: { status: 'reported_value', value: 1, unit: '원', sourceRefs: ['dart'] },
    averageAnnualPay: { status: 'reported_value', value: 65000000, unit: '원', sourceRefs: ['dart'] } }], unsupportedFields: ['executive-pay'], ...overrides,
  })
  if (parsed.recordState !== 'in_scope') throw new Error('in-scope fixture required')
  return { ...parsed, recordState: 'in_scope' }
}
const ready = (overrides: Partial<Extract<CompanyEmploymentResult, { status: 'ready' }>> = {}): CompanyEmploymentResult => ({ status: 'ready', record: record(), datasetVersion: 'v1', freshnessState: 'fresh', sourceObservedAt: '2026-03-31T00:00:00Z', artifactFallback: false, ...overrides })
const client = (load: CompanyEmploymentClient['load']): CompanyEmploymentClient => ({ load })
const deferred = <T,>() => { let resolve!: (value: T) => void; let reject!: (reason: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }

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

describe('CompanyEmploymentPanel', () => {
  it('renders loading, verified provenance, every row, deterministic values and disclaimers', async () => {
    const pending = deferred<CompanyEmploymentResult>()
    render(<CompanyEmploymentPanel companyId={A} client={client(() => pending.promise)} />)
    expect(screen.getByRole('region', { name: '공시 기반 근무 현황' })).toHaveTextContent('공시 근무 데이터를 확인하고 있습니다.')
    await act(async () => pending.resolve(ready()))
    const panel = screen.getByRole('region', { name: '공시 기반 근무 현황' })
    expect(within(panel).getByRole('heading', { level: 2, name: '공시 기반 근무 현황' })).toBeVisible()
    expect(panel).toHaveTextContent('금융감독원 전자공시시스템 OpenDART 직원 현황')
    expect(panel).toHaveTextContent('사업보고서 · 2025. 1. 1. ~ 2025. 12. 31.')
    expect(within(panel).getByText('공시 기준일').nextElementSibling).toHaveTextContent('2026. 3. 31.')
    expect(panel).toHaveTextContent('최신 검증본')
    expect(within(panel).getByRole('link', { name: /공시 원문/ })).toHaveAttribute('href', 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20260331000001')
    expect(within(panel).getByRole('link', { name: /공시 원문/ })).toHaveAttribute('rel', 'noreferrer')
    expect(panel).toHaveTextContent('정정 전 접수번호 20260330000002')
    const row = within(panel).getAllByRole('row')[1]
    expect(row).toHaveTextContent('전체 사업남정규직1,234명4.125년65,000,000원')
    expect(panel).not.toHaveTextContent('연간 급여')
    expect(panel).toHaveTextContent('1인 평균 급여액은 공시된 평균값이며 개인 연봉이나 입사 초봉이 아닙니다.')
    expect(panel).toHaveTextContent('제출 자료의 정확성과 완전성에 대한 책임은 제출인에게 있습니다.')
    expect(panel).toHaveTextContent('이 화면에서 제공하지 않는 공시 항목이 1개 있습니다.')
  })

  it('exposes the horizontally scrollable table as one named focusable region with its caption and cue', async () => {
    render(<CompanyEmploymentPanel companyId={A} client={client(vi.fn(async () => ready()))} />)

    const panel = await screen.findByRole('region', { name: '공시 기반 근무 현황' })
    const tableRegion = await within(panel).findByRole('region', { name: '근무 현황 표 스크롤 영역' })
    expect(within(tableRegion).getByRole('table', { name: 'OpenDART 공시 직원 현황' })).toBeVisible()
    expect(tableRegion).toHaveAttribute('aria-describedby', 'company-employment-table-cue')
    expect(within(panel).getByText('작은 화면에서는 표를 좌우로 이동해 확인할 수 있습니다.')).toHaveAttribute('id', 'company-employment-table-cue')
    expect(panel.querySelectorAll('[tabindex="0"]')).toHaveLength(1)
    expect(tableRegion).toHaveAttribute('tabindex', '0')
  })

  it('renders a schema-valid 64-character unbroken report type without an unsafe provenance CSS contract', async () => {
    const reportType = '가'.repeat(64)
    const productionRecord = record({ reportType })
    render(<CompanyEmploymentPanel companyId={A} client={client(vi.fn(async () => ready({ record: productionRecord })))} />)

    expect(await screen.findByText(new RegExp(`^${reportType}`))).toBeVisible()
    const css = readFileSync('src/styles/benefits.css', 'utf8')
    expect(cssRule(css, '.company-employment-panel__provenance > div:first-child')).toContain('min-width: 0')
    expect(cssRule(css, '.company-employment-panel__period')).toContain('overflow-wrap: anywhere')
    expect(cssRule(css, '.company-employment-panel__badges')).toContain('min-width: 0')
    expect(cssRule(css, '.company-employment-panel__badges')).toContain('flex-wrap: wrap')
  })

  it.each([
    ['unavailable', 'status', '공시 기반 근무 데이터가 아직 제공되지 않습니다.'],
    ['corrupt', 'alert', '검증된 공시 근무 데이터를 안전하게 표시할 수 없습니다.'],
    ['out_of_scope', 'status', '이 기업의 공시 직원 현황은 현재 수집 범위 밖입니다.'],
  ] as const)('renders honest %s state', async (status, role, copy) => {
    const result: CompanyEmploymentResult = status === 'out_of_scope' ? { status, recordState: 'out_of_scope', datasetVersion: 'v1', freshnessState: 'fresh', sourceObservedAt: null, artifactFallback: false } : { status }
    render(<CompanyEmploymentPanel companyId={A} client={client(vi.fn(async () => result))} />)
    await screen.findByText(copy)
    expect(screen.getByRole(role)).toHaveTextContent(copy)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    if (status !== 'out_of_scope') expect(screen.getByRole('button', { name: '다시 확인' })).toBeVisible()
  })

  it.each([
    ['not_collected', '공시 직원 현황을 아직 수집하지 못했습니다.'],
    ['not_reported', '해당 공시에서 직원 현황이 보고되지 않았습니다.'],
    ['out_of_scope', '이 기업의 공시 직원 현황은 현재 수집 범위 밖입니다.'],
  ] as const)('does not render metrics for explicit out_of_scope record state %s', async (recordState, copy) => {
    const result: CompanyEmploymentResult = { status: 'out_of_scope', recordState, datasetVersion: 'v1', freshnessState: 'fresh', sourceObservedAt: null, artifactFallback: false }
    render(<CompanyEmploymentPanel companyId={A} client={client(vi.fn(async () => result))} />)
    await screen.findByText(copy)
    expect(screen.getByRole('status')).toHaveTextContent(copy)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('shows freshness, fallback, unpublished date, and all value statuses without converting null to zero', async () => {
    const statuses = ['reported_zero', 'missing', 'withheld', 'invalid'] as const
    const fields = statuses.map((status, index) => ({ businessSegment: `부문 ${index}`, gender: '여', employmentType: '기타',
      employeeCount: { status, value: status === 'reported_zero' ? 0 : null, unit: status === 'reported_zero' ? '명' : null, sourceRefs: status === 'reported_zero' ? ['dart'] : [] },
      averageTenureYears: { status, value: status === 'reported_zero' ? 0 : null, unit: status === 'reported_zero' ? '년' : null, sourceRefs: status === 'reported_zero' ? ['dart'] : [] },
      annualPayroll: { status: 'missing', value: null, unit: null, sourceRefs: [] },
      averageAnnualPay: { status, value: status === 'reported_zero' ? 0 : null, unit: status === 'reported_zero' ? '원' : null, sourceRefs: status === 'reported_zero' ? ['dart'] : [] },
    }))
    render(<CompanyEmploymentPanel companyId={A} client={client(vi.fn(async () => ready({ record: record({ correctedReportId: null, employees: fields, unsupportedFields: [] }), freshnessState: 'expired', sourceObservedAt: null, artifactFallback: true })))} />)
    const panel = await screen.findByRole('region', { name: '공시 기반 근무 현황' })
    await waitFor(() => expect(panel).toHaveTextContent('검증 유효기간 경과 · 과거 공시 참고'))
    expect(panel).toHaveTextContent('이전 검증 버전 사용 중')
    expect(within(panel).getByText('공시 기준일').nextElementSibling).toHaveTextContent('기준일 미공개')
    for (const text of ['0명', '0년', '0원', '미공개', '비공개', '확인 불가']) expect(panel).toHaveTextContent(text)
  })

  it('labels stale data exactly and separately from the fallback badge', async () => {
    render(<CompanyEmploymentPanel companyId={A} client={client(vi.fn(async () => ready({ freshnessState: 'stale', artifactFallback: false })))} />)
    const badges = await screen.findByLabelText('자료 검증 상태')
    expect(badges).toHaveTextContent('갱신 주기 경과 · 참고용')
    expect(badges).not.toHaveTextContent('이전 검증 버전 사용 중')
    expect(badges).not.toHaveTextContent('최신 검증본')
    expect(badges).not.toHaveTextContent('검증 유효기간 경과 · 과거 공시 참고')
  })

  it('keys asynchronous state to company and client identity, ignoring late old failures', async () => {
    const old = deferred<CompanyEmploymentResult>()
    const loadA = vi.fn(() => old.promise)
    const loadB = vi.fn(async () => ({ status: 'out_of_scope', recordState: 'out_of_scope', datasetVersion: 'v1', freshnessState: 'fresh', sourceObservedAt: null, artifactFallback: false } as CompanyEmploymentResult))
    const view = render(<CompanyEmploymentPanel companyId={A} client={client(loadA)} />)
    view.rerender(<CompanyEmploymentPanel companyId={B} client={client(loadB)} />)
    await screen.findByText('이 기업의 공시 직원 현황은 현재 수집 범위 밖입니다.')
    expect(screen.getByRole('status')).toHaveTextContent('이 기업의 공시 직원 현황은 현재 수집 범위 밖입니다.')
    await act(async () => old.reject(new Error('late private error')))
    expect(screen.getByRole('status')).toHaveTextContent('이 기업의 공시 직원 현황은 현재 수집 범위 밖입니다.')
    expect(loadB).toHaveBeenCalledWith(B, expect.any(AbortSignal))
  })

  it('reloads for client replacement with the same id and retry uses the current generation', async () => {
    const first = client(vi.fn(async (): Promise<CompanyEmploymentResult> => ({ status: 'unavailable' })))
    const secondLoad = vi.fn(async () => ({ status: 'corrupt' } as CompanyEmploymentResult))
    const view = render(<CompanyEmploymentPanel companyId={A} client={first} />)
    await screen.findByText('공시 기반 근무 데이터가 아직 제공되지 않습니다.')
    view.rerender(<CompanyEmploymentPanel companyId={A} client={client(secondLoad)} />)
    await screen.findByText('검증된 공시 근무 데이터를 안전하게 표시할 수 없습니다.')
    fireEvent.click(screen.getByRole('button', { name: '다시 확인' }))
    await waitFor(() => expect(secondLoad).toHaveBeenCalledTimes(2))
  })

  it('is StrictMode/unmount safe and aborts active work', async () => {
    const signals: AbortSignal[] = []
    const load = vi.fn((_id: string, signal: AbortSignal) => { signals.push(signal); return new Promise<CompanyEmploymentResult>(() => undefined) })
    const view = render(<StrictMode><CompanyEmploymentPanel companyId={A} client={client(load)} /></StrictMode>)
    view.unmount()
    expect(signals.length).toBeGreaterThan(0)
    expect(signals.every(signal => signal.aborted)).toBe(true)
  })
})
