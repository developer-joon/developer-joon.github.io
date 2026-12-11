import { useEffect, useRef, useState } from 'react'
import { companyEmploymentClient, type CompanyEmploymentClient, type CompanyEmploymentResult } from '../../dataAtlas/companyEmploymentClient'
import type { CompanyEmployment, SourcedNumber } from '../../dataAtlas/contracts'

type PanelState = { key: string; result?: CompanyEmploymentResult }

const freshnessCopy = {
  fresh: '최신 검증본',
  stale: '갱신 주기 경과 · 참고용',
  expired: '검증 유효기간 경과 · 과거 공시 참고',
} as const

const recordStateCopy: Record<Exclude<CompanyEmployment['recordState'], 'in_scope'>, string> = {
  not_collected: '공시 직원 현황을 아직 수집하지 못했습니다.',
  not_reported: '해당 공시에서 직원 현황이 보고되지 않았습니다.',
  out_of_scope: '이 기업의 공시 직원 현황은 현재 수집 범위 밖입니다.',
}

function formatDate(value: string) {
  const date = value.length === 10 ? new Date(`${value}T00:00:00+09:00`) : new Date(value)
  return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric' }).format(date)
}

function formatValue(value: SourcedNumber, kind: 'count' | 'tenure' | 'pay') {
  if (value.status === 'missing') return '미공개'
  if (value.status === 'withheld') return '비공개'
  if (value.status === 'invalid') return '확인 불가'
  const suffix = kind === 'count' ? '명' : kind === 'tenure' ? '년' : '원'
  if (value.status === 'reported_zero') return `0${suffix}`
  if (value.value === null) return '확인 불가'
  if (kind === 'tenure') return `${new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 6, useGrouping: false }).format(value.value)}${suffix}`
  return `${new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 }).format(value.value)}${suffix}`
}

function RetryState({ corrupt, retry }: { corrupt: boolean; retry: () => void }) {
  return <div className={`company-employment-panel__state${corrupt ? ' company-employment-panel__state--error' : ''}`} role={corrupt ? 'alert' : 'status'}>
    <p>{corrupt ? '검증된 공시 근무 데이터를 안전하게 표시할 수 없습니다.' : '공시 기반 근무 데이터가 아직 제공되지 않습니다.'}</p>
    <button type="button" onClick={retry}>다시 확인</button>
  </div>
}

function ReadyPanel({ result }: { result: Extract<CompanyEmploymentResult, { status: 'ready' }> }) {
  const { record } = result
  return <>
    <div className="company-employment-panel__provenance">
      <div>
        <p className="company-employment-panel__eyebrow">금융감독원 전자공시시스템 OpenDART 직원 현황</p>
        <p className="company-employment-panel__period">{record.reportType} · {formatDate(record.reportPeriodStart)} ~ {formatDate(record.reportPeriodEnd)}</p>
      </div>
      <div className="company-employment-panel__badges" aria-label="자료 검증 상태">
        <span>{freshnessCopy[result.freshnessState]}</span>
        {result.artifactFallback && <span>이전 검증 버전 사용 중</span>}
      </div>
    </div>
    <dl className="company-employment-panel__facts">
      <dt>공시 기준일</dt><dd>{result.sourceObservedAt ? formatDate(result.sourceObservedAt) : '기준일 미공개'}</dd>
      <dt>공시 자료</dt><dd><a href={`https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${record.reportId}`} target="_blank" rel="noreferrer">공시 원문 보기</a></dd>
      {record.correctedReportId && <><dt>정정 이력</dt><dd>정정 전 접수번호 {record.correctedReportId}</dd></>}
    </dl>
    <p className="company-employment-panel__table-cue" id="company-employment-table-cue">작은 화면에서는 표를 좌우로 이동해 확인할 수 있습니다.</p>
    <div className="company-employment-panel__table-wrap" role="region" tabIndex={0} aria-label="근무 현황 표 스크롤 영역" aria-describedby="company-employment-table-cue">
      <table>
        <caption className="visually-hidden">OpenDART 공시 직원 현황</caption>
        <thead><tr><th scope="col">사업부문</th><th scope="col">성별</th><th scope="col">고용형태</th><th scope="col">직원 수</th><th scope="col">평균 근속연수</th><th scope="col">1인 평균 급여액</th></tr></thead>
        <tbody>{record.employees.map(employee => <tr key={`${employee.businessSegment}\u0000${employee.gender}\u0000${employee.employmentType}`}>
          <th scope="row">{employee.businessSegment}</th><td>{employee.gender}</td><td>{employee.employmentType}</td>
          <td className="company-employment-panel__number">{formatValue(employee.employeeCount, 'count')}</td>
          <td className="company-employment-panel__number">{formatValue(employee.averageTenureYears, 'tenure')}</td>
          <td className="company-employment-panel__number">{formatValue(employee.averageAnnualPay, 'pay')}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="company-employment-panel__notes">
      <p><strong>읽기 전 확인</strong> · 1인 평균 급여액은 공시된 평균값이며 개인 연봉이나 입사 초봉이 아닙니다.</p>
      <p>전자공시 자료는 제출인이 작성하며, 제출 자료의 정확성과 완전성에 대한 책임은 제출인에게 있습니다. 금융감독원은 제출 자료의 정확성이나 완전성을 보장하지 않습니다.</p>
      {record.unsupportedFields.length > 0 && <p>이 화면에서 제공하지 않는 공시 항목이 {record.unsupportedFields.length}개 있습니다.</p>}
    </div>
  </>
}

export function CompanyEmploymentPanel({ companyId, client = companyEmploymentClient }: { companyId: string; client?: CompanyEmploymentClient }) {
  const [state, setState] = useState<PanelState>()
  const [retry, setRetry] = useState(0)
  const generation = useRef(0)
  const source = useRef({ client, id: 0 })
  if (source.current.client !== client) source.current = { client, id: source.current.id + 1 }
  const sourceId = source.current.id
  const key = `${sourceId}:${companyId}:${retry}`
  const active = state?.key === key ? state.result : undefined

  useEffect(() => {
    const currentGeneration = ++generation.current
    const controller = new AbortController()
    setState({ key })
    void client.load(companyId, controller.signal).then(result => {
      if (!controller.signal.aborted && generation.current === currentGeneration && source.current.id === sourceId && result.status !== 'aborted') setState({ key, result })
    }).catch(() => {
      if (!controller.signal.aborted && generation.current === currentGeneration && source.current.id === sourceId) setState({ key, result: { status: 'unavailable' } })
    })
    return () => { controller.abort(); generation.current += 1 }
  }, [client, companyId, key, sourceId])

  return <section className="company-employment-panel" aria-labelledby="company-employment-heading">
    <h2 id="company-employment-heading">공시 기반 근무 현황</h2>
    {!active && <p className="company-employment-panel__state" role="status" aria-live="polite">공시 근무 데이터를 확인하고 있습니다.</p>}
    {active?.status === 'unavailable' && <RetryState corrupt={false} retry={() => setRetry(value => value + 1)} />}
    {active?.status === 'corrupt' && <RetryState corrupt retry={() => setRetry(value => value + 1)} />}
    {active?.status === 'out_of_scope' && <p className="company-employment-panel__state" role="status">{recordStateCopy[active.recordState]}</p>}
    {active?.status === 'ready' && <ReadyPanel result={active} />}
  </section>
}
