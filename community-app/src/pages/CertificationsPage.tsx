import { type FormEvent, useEffect, useRef, useState } from 'react'
import type { Certification, CertificationStagedMetadata, SourcedNumber } from '../dataAtlas/contracts'
import type { CertificationsClient, CertificationsResult } from '../dataAtlas/certificationsClient'

interface CertificationsPageProps {
  client: CertificationsClient
  today?: string
}

type ViewState = { kind: 'idle' | 'loading' } | { kind: 'result'; value: CertificationsResult }

const freshnessLabel = { fresh: '최신', stale: '오래됨', expired: '만료됨' } as const
const stageLabel = { written: '필기', practical: '실기', interview: '면접' } as const

export function seoulCalendarDate(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const relevant = parts.filter(part => part.type === 'year' || part.type === 'month' || part.type === 'day')
  const values = new Map(relevant.map(part => [part.type, part.value]))
  const year = values.get('year')
  const month = values.get('month')
  const day = values.get('day')
  if (relevant.length !== 3 || values.size !== 3 || !year || !month || !day || !/^\d{4}$/.test(year) || !/^\d{2}$/.test(month) || !/^\d{2}$/.test(day)) throw new Error('Asia/Seoul calendar date unavailable')
  return `${year}-${month}-${day}`
}

function safeDetailHref(id: string): string | null {
  try {
    if (!id || id.normalize('NFC') !== id || Array.from(id).some(character => {
      const codePoint = character.codePointAt(0) ?? 0
      return codePoint <= 31 || codePoint === 127
    })) return null
    return `/data/certifications/${encodeURIComponent(id)}/`
  } catch {
    return null
  }
}

function numberFact(label: string, value: SourcedNumber, suffix: string): string {
  if (value.status === 'reported_value') return typeof value.value === 'number' && Number.isFinite(value.value) && value.value > 0
    ? `${label} ${value.value.toLocaleString('ko-KR')}${suffix}`
    : `${label} 확인 불가`
  if (value.status === 'reported_zero') return value.value === 0 ? `${label} 0${suffix}` : `${label} 확인 불가`
  if (value.value !== null) return `${label} 확인 불가`
  if (value.status === 'missing') return `${label} 미공개`
  if (value.status === 'withheld') return `${label} 비공개`
  return `${label} 확인 불가`
}

type SchedulePartition = Certification['schedulePartitions'][number]
type SelectedSchedule = { partition: SchedulePartition; state: 'upcoming' | 'past' | 'undated' }
const scheduleDateFields = ['registrationStart', 'registrationEnd', 'examStart', 'examEnd', 'resultDate'] as const
const stageRank = { written: 0, practical: 1, interview: 2 } as const

function compareScheduleTuple(left: SchedulePartition, right: SchedulePartition): number {
  return left.year - right.year || left.round - right.round || stageRank[left.stage] - stageRank[right.stage]
}

export function selectRelevantSchedule(partitions: SchedulePartition[], today: string): SelectedSchedule | null {
  const dated = partitions.map(partition => {
    const dates = scheduleDateFields.map(field => partition[field]).filter((date): date is string => date !== null)
    const upcomingDates = dates.filter(date => date >= today)
    return { partition, dates, actionDate: upcomingDates.sort()[0] ?? null, latestDate: dates.sort().at(-1) ?? null }
  })
  const upcoming = dated.filter((item): item is typeof item & { actionDate: string } => item.actionDate !== null)
    .sort((left, right) => left.actionDate.localeCompare(right.actionDate) || compareScheduleTuple(left.partition, right.partition))[0]
  if (upcoming) return { partition: upcoming.partition, state: 'upcoming' }
  const past = dated.filter((item): item is typeof item & { latestDate: string } => item.latestDate !== null)
    .sort((left, right) => right.latestDate.localeCompare(left.latestDate) || compareScheduleTuple(right.partition, left.partition))[0]
  if (past) return { partition: past.partition, state: 'past' }
  const undated = [...partitions].sort((left, right) => compareScheduleTuple(right, left))[0]
  return undated ? { partition: undated, state: 'undated' } : null
}

const scheduleHeading = {
  upcoming: '다가오는 시험 일정',
  past: '지난 시험 일정',
  undated: '등록된 시험 일정 · 날짜 미공개',
} as const

function LegacyCertificationCard({ record, today }: { record: Certification; today: string }) {
  const selectedSchedule = selectRelevantSchedule(record.schedulePartitions, today)
  const schedule = selectedSchedule?.partition
  const statistics = record.statisticsPartitions.at(-1)
  const detailHref = safeDetailHref(record.qualificationId)
  return (
    <article className="certification-card" aria-labelledby={`certification-${encodeURIComponent(record.id)}`}>
      <header>
        <p className="certification-card__classification">{record.grade} · {record.jobField}</p>
        <h2 id={`certification-${encodeURIComponent(record.id)}`}>{record.name}</h2>
        <p className="certification-card__id">자격 ID {record.qualificationId}</p>
      </header>
      <div className="certification-card__actions">
        {detailHref && <a href={detailHref}>상세 보기</a>}
        <a href={record.officialUrl} target="_blank" rel="noopener noreferrer">공식 안내 확인</a>
      </div>
      <section aria-label="시험 일정">
        <h3>{selectedSchedule ? scheduleHeading[selectedSchedule.state] : '시험 일정'}</h3>
        {schedule ? (
          <>
            <p>{schedule.year}년 {schedule.round}회 {stageLabel[schedule.stage]} · 접수 {schedule.registrationStart ?? '미공개'}–{schedule.registrationEnd ?? '미공개'} · 시험 {schedule.examStart ?? '미공개'}–{schedule.examEnd ?? '미공개'} · 결과 {schedule.resultDate ?? '미공개'}</p>
            <p>일정 신선도: {freshnessLabel[schedule.freshness.state]}</p>
            {schedule.freshness.state !== 'fresh' && <p className="certification-warning">일정이 변경되었을 수 있습니다. 공식 안내를 확인해 주세요.</p>}
          </>
        ) : <p>시험 일정: 수집되지 않음</p>}
      </section>
      <section aria-label="과거 합격 통계">
        <h3>과거 합격 통계</h3>
        {statistics ? (
          <>
            <p>{statistics.year}년 {statistics.round}회 {stageLabel[statistics.stage]} · {numberFact('응시자', statistics.examinees, '명')} · {numberFact('합격자', statistics.passed, '명')} · {numberFact('합격률', statistics.passRate, '%')}</p>
            <p>통계 신선도: {freshnessLabel[statistics.freshness.state]}</p>
          </>
        ) : <p>응시자·합격자·합격률: 수집하지 않음</p>}
        <p className="certification-card__caveat">과거 집계이며 개인의 향후 합격 가능성을 예측하거나 자격을 추천하지 않습니다.</p>
      </section>
      <section aria-label="응시료">
        <h3>응시료</h3>
        <p>{record.fees.length ? '수집된 응시료는 공식 안내에서 다시 확인해 주세요.' : '응시료: 수집하지 않음'}</p>
      </section>
    </article>
  )
}

function CertificationCard({ record, today }: { record: Certification | CertificationStagedMetadata; today: string }) {
  if (record.schemaVersion === 'certification-v1') return <LegacyCertificationCard record={record} today={today} />
  const href = safeDetailHref(record.id)
  return <article className="certification-card"><header><p>{record.qualificationType} · {record.seriesName}</p><h2>{record.name}</h2><p><span>파생 식별자</span> {record.id}</p></header>{href && <a href={href}>상세 보기</a>}<p>종목별 시험 일정: 수집하지 않음</p><p>응시료: 수집하지 않음</p><p>합격 통계: 수집하지 않음</p><p>자료 관찰 시각: {record.sourceObservedAt}</p></article>
}

export function CertificationsPage({ client, today: todayOverride }: CertificationsPageProps) {
  const [today] = useState(() => todayOverride ?? seoulCalendarDate(new Date()))
  const [draft, setDraft] = useState('')
  const [applied, setApplied] = useState('')
  const [state, setState] = useState<ViewState>({ kind: 'idle' })
  const request = useRef<AbortController | null>(null)

  const run = (query: string) => {
    const previous = request.current
    request.current = null
    previous?.abort()
    const controller = new AbortController()
    request.current = controller
    setState({ kind: 'loading' })
    let pending: Promise<CertificationsResult>
    try {
      pending = client.search(query, controller.signal)
    } catch {
      if (request.current === controller) {
        request.current = null
        setState({ kind: 'result', value: { status: 'corrupt' } })
      }
      return
    }
    void pending.then(
      value => {
        if (request.current !== controller || value.status === 'aborted') return
        request.current = null
        setState({ kind: 'result', value })
      },
      () => {
        if (request.current !== controller) return
        request.current = null
        setState({ kind: 'result', value: { status: 'corrupt' } })
      },
    )
  }

  useEffect(() => {
    run('')
    return () => {
      const active = request.current
      request.current = null
      active?.abort()
    }
  }, [client])

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    setApplied(draft)
    run(draft)
  }
  const retry = () => run(applied)
  const result = state.kind === 'result' ? state.value : null
  const liveText = state.kind === 'loading' ? '검색 중입니다.' : result?.status === 'ready' ? `검색 결과 ${result.totalMatches}건` : result?.status === 'empty' && result.reason === 'no-match' ? '검색 결과 0건' : ''

  return (
    <main className="certifications-main">
      <section className="certifications-hero community-wrap" aria-labelledby="certifications-title">
        <p className="data-atlas-eyebrow">DATA ATLAS · CERTIFICATIONS</p>
        <h1 id="certifications-title">국가기술자격 검색</h1>
        <p>공식 출처의 국가기술자격 종목 메타데이터를 검색합니다. 일정은 별도의 전체 달력으로 구분합니다.</p>
      </section>

      <section className="certifications-search community-wrap" aria-label="국가기술자격 검색 도구">
        <form role="search" onSubmit={onSubmit}>
          <label htmlFor="certification-query">자격 종목 검색</label>
          <div>
            <input id="certification-query" type="search" value={draft} maxLength={160} onChange={event => setDraft(event.target.value)} placeholder="자격 이름, 등급, 직무 분야" />
            <button type="submit">검색</button>
          </div>
        </form>
        <p className="certifications-live" role="status" aria-live="polite" aria-atomic="true">{liveText}</p>
      </section>

      <section className="certifications-results community-wrap" aria-label="검색 결과">
        {result?.status === 'empty' && result.artifactFallback && <p className="certifications-fallback">이전 보관본 · 오래된 버전</p>}
        {result?.status === 'empty' && result.reason === 'query-required' && <p className="certifications-state">자격 이름이나 분야를 입력해 주세요.</p>}
        {result?.status === 'empty' && result.reason === 'no-match' && <p className="certifications-state">검색 결과가 없습니다.</p>}
        {result?.status === 'unavailable' && <div className="certifications-state"><strong>준비 중</strong><p>검증된 공개 데이터가 설치되기 전까지 검색 결과를 제공하지 않습니다.</p><button type="button" onClick={retry}>다시 확인</button></div>}
        {result?.status === 'corrupt' && <div className="certifications-state"><strong>데이터를 안전하게 확인하지 못했습니다.</strong><p>검증에 실패한 데이터는 표시하지 않습니다.</p><button type="button" onClick={retry}>다시 확인</button></div>}
        {result?.status === 'ready' && (
          <>
            {result.artifactFallback && <p className="certifications-fallback">이전 보관본 · 오래된 버전</p>}
            {result.truncated && <p className="certifications-state">상위 {result.records.length}건만 표시합니다. 검색어를 더 구체적으로 입력해 주세요.</p>}
            <div className="certifications-list">{result.records.map(item => <CertificationCard key={item.id} record={item} today={today} />)}</div>
          </>
        )}
      </section>

      {(result?.status === 'ready' || result?.status === 'empty') && result.calendar && <section className="community-wrap" aria-label="일반 일정"><h2>2026년 일반 일정</h2><p>개별 종목에 연결되지 않은 전체 일정입니다.</p>{result.calendar.entries.map((entry, index) => <p key={index}>{entry.description} · {entry.round}회 · 필기 {entry.written.examStart ?? '미공개'} · 실기 {entry.practicalOrInterview.examStart ?? '미공개'}</p>)}</section>}
      {(result?.status === 'ready' || result?.status === 'empty') && (
        <aside className="certifications-limitations community-wrap" aria-labelledby="certifications-limitations-title">
          <h2 id="certifications-limitations-title">읽기 전에 확인하세요</h2>
          <p>출처 관찰일: {result.sourceObservedAt?.slice(0, 10) ?? '미공개'} · 데이터 버전: {result.datasetVersion} · 전체 신선도: {freshnessLabel[result.freshnessState]}</p>
          <ul>
            <li>시험 일정은 변경될 수 있으며 공식 링크의 안내가 우선합니다.</li>
            <li>2026년 전체 일정 달력은 개별 종목 일정이 아니며 종목 상세에 연결하지 않습니다.</li>
            <li>응시료와 합격 통계는 현재 수집하지 않습니다. 빈 값은 0원이나 통계 없음이라는 뜻이 아닙니다.</li>
            <li>합격률은 과거 집계이며 개인 확률·자격 품질·순위를 뜻하지 않습니다.</li>
          </ul>
        </aside>
      )}
    </main>
  )
}
