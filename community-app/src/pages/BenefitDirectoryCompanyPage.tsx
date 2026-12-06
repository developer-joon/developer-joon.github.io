import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AppFooter } from '../components/AppFooter'
import { AppHeader } from '../components/AppHeader'
import { CompanyEmploymentPanel } from '../components/benefits/CompanyEmploymentPanel'
import type { CompanyEmploymentClient } from '../dataAtlas/companyEmploymentClient'
import { getBenefitDirectoryRepository, type BenefitDirectoryRepository } from '../data/benefitDirectoryRepository'
import { benefitClaimHref, benefitClaimReactionHref } from '../benefitsRoutes'
import { isBenefitCompanyId } from '../lib/benefitCompanyId'
import { parseBenefitDirectoryQuery, serializeBenefitDirectoryQuery } from '../lib/benefitDirectoryQueryState'
import { presentPublicDirectoryError } from '../lib/publicDirectoryErrorPresentation'
import {
  BENEFIT_DIRECTORY_CATEGORY_LABELS,
  type BenefitCompanyDetail,
  type BenefitDirectoryError,
  type BenefitDirectoryOperatorLimitationCode,
  type BenefitDirectoryOperatorPublicationV3,
  type BenefitDirectoryOperatorSourceKind,
  type BenefitDirectoryPublicationV2,
  type BenefitDirectoryPublicClaim,
} from '../types/benefitDirectory'

const MAX_SEARCH_LENGTH = 10_000
const RETURN_KEYS = new Set(['q', 'categories', 'industry', 'size', 'hasBenefitsOnly', 'sort'])

interface ParsedCompanyQuery {
  id: string | null
  directoryQuery: string
}

function decodeQueryPart(value: string) {
  try { return decodeURIComponent(value.replace(/\+/g, ' ')) }
  catch { return null }
}

function parseCompanyQuery(search: string): ParsedCompanyQuery {
  if (search.length > MAX_SEARCH_LENGTH) return { id: null, directoryQuery: '' }
  const source = search.startsWith('?') ? search.slice(1) : search
  const entries: Array<{ key: string; rawKey: string; value: string; rawValue: string; separators: number }> = []
  if (source) for (const pair of source.split('&')) {
    const separator = pair.indexOf('=')
    const rawKey = separator < 0 ? pair : pair.slice(0, separator)
    const rawValue = separator < 0 ? '' : pair.slice(separator + 1)
    const key = decodeQueryPart(rawKey)
    const value = decodeQueryPart(rawValue)
    if (key === null || value === null || key.includes('\uFFFD') || value.includes('\uFFFD')) return { id: null, directoryQuery: '' }
    entries.push({ key, rawKey, value, rawValue, separators: pair.split('=').length - 1 })
  }
  const idLike = entries.filter(entry => entry.key.toLowerCase() === 'id')
  const ids = entries.filter(entry => entry.rawKey === 'id')
  if (idLike.length !== 1 || ids.length !== 1 || ids[0].separators !== 1 || ids[0].rawValue !== ids[0].value || !isBenefitCompanyId(ids[0].value)) return { id: null, directoryQuery: '' }

  const returnEntries = entries.filter(entry => entry.key !== 'id')
  if (returnEntries.length === 0) return { id: ids[0].value, directoryQuery: '' }
  if (returnEntries.some(entry => !RETURN_KEYS.has(entry.key))) return { id: ids[0].value, directoryQuery: '' }
  const names = returnEntries.map(entry => entry.key)
  if (new Set(names).size !== names.length) return { id: ids[0].value, directoryQuery: '' }
  const rawReturn = new URLSearchParams(returnEntries.map(entry => [entry.key, entry.value])).toString()
  const canonical = serializeBenefitDirectoryQuery(parseBenefitDirectoryQuery(`?${rawReturn}`))
  return { id: ids[0].value, directoryQuery: canonical.slice(1) === rawReturn ? canonical : '' }
}

const verificationCopy: Record<BenefitCompanyDetail['company']['identityLabel'], string> = {
  법인: '공개 명단에서 확인된 사업체입니다.',
  '등록 사업자': '사용자 검증을 거쳐 등록된 사업체입니다.',
  '채용 관찰 사업자': '공개 채용 명단에서 확인된 사업체입니다.',
  '공시대상기업집단 소속 법인': '공개 기업집단 명단에서 확인된 사업체입니다.',
}

function PageShell({ children }: { children: ReactNode }) {
  return <div className="community-page benefits-page">
    <AppHeader />
    <main className="benefit-company-page">{children}</main>
    <AppFooter />
  </div>
}

function backHref(directoryQuery: string) {
  return `/benefits/${directoryQuery}`
}

function formatDate(value: string) {
  const date = value.length === 10 ? new Date(`${value}T00:00:00+09:00`) : new Date(value)
  return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric' }).format(date)
}

function PublicDate({ value }: { value: string }) {
  return <time dateTime={value}>{formatDate(value)}</time>
}

function ClaimHistory({ claim, companyId }: { claim: BenefitDirectoryPublicClaim; companyId: string }) {
  return <>
    <p className="benefit-company-page__authority">커뮤니티 확인 이력</p>
    <dl className="benefit-company-page__claim-facts">
      <dt>제보자</dt><dd>{claim.nickname || '탈퇴한 사용자'}</dd>
      <dt>최초 제보</dt><dd>{formatDate(claim.submittedAt)}</dd>
      <dt>마지막 확인</dt><dd>{claim.lastConfirmationAt ? formatDate(claim.lastConfirmationAt) : '아직 확인 없음'}</dd>
      <dt>반응</dt><dd>확인 {claim.confirmCount} · 이의 {claim.disputeCount}</dd>
      <dt>관찰일</dt><dd>{formatDate(claim.observedOn)}</dd>
    </dl>
    <p className="benefit-company-page__disclaimer">커뮤니티 제보 이력이며 회사의 공식 발표와 구분됩니다.</p>
    <a className="benefit-company-page__reaction" href={benefitClaimReactionHref(companyId, claim.claimId)}>확인 또는 이의 남기기</a>
  </>
}

function PublicationCard({ item, authority, claim, companyId }: { item: BenefitDirectoryPublicationV2; authority: 'official' | 'community'; claim?: BenefitDirectoryPublicClaim; companyId: string }) {
  const anchor = claim ? `claim-${claim.claimId}` : `publication-${item.publicationId}`
  return <article id={anchor} data-benefit-kind={authority} data-category={item.categoryId} className={`benefit-company-page__card benefit-company-page__card--${authority}`}>
    <p className="benefit-company-page__authority">{authority === 'official' ? '공식 공개 자료' : '커뮤니티 검토 게시'}</p>
    <h3>{item.title}</h3>
    <p>{item.description}</p>
    {(item.eligibilityText || item.conditionText) && <dl>
      {item.eligibilityText && <><dt>대상</dt><dd>{item.eligibilityText}</dd></>}
      {item.conditionText && <><dt>조건</dt><dd>{item.conditionText}</dd></>}
    </dl>}
    {claim && <ClaimHistory claim={claim} companyId={companyId} />}
  </article>
}

const operatorAuthorityLabels = {
  official_source_reviewed: '공식 출처 확인',
  operator_reviewed: '운영자 검토 정보',
} as const
const operatorSourceLabels: Record<BenefitDirectoryOperatorSourceKind, string> = {
  company_owned: '회사 소유 공개 자료',
  public_agency: '공공기관 공개 자료',
  third_party_public: '제3자 공개 자료',
}
const limitationLabels: Record<BenefitDirectoryOperatorLimitationCode, string> = {
  currentness_unknown: '현재성 확인 불가',
  historical: '과거 시점 자료',
  bounded_scope: '확인 범위가 제한됨',
  group_scope: '기업집단 범위 자료',
  conflict_disclosed: '상충 정보 공개',
  source_unavailable: '일부 출처 이용 불가',
}

function OperatorPublicationCard({ item }: { item: BenefitDirectoryOperatorPublicationV3 }) {
  const authorityClass = item.authority === 'official_source_reviewed' ? 'official-source' : 'operator'
  return <article className={`benefit-company-page__card benefit-company-page__card--${authorityClass}`}>
    <p className="benefit-company-page__authority">{operatorAuthorityLabels[item.authority]}</p>
    <p className="benefit-company-page__category">{BENEFIT_DIRECTORY_CATEGORY_LABELS[item.categoryId]}</p>
    <h3>{item.title}</h3>
    <p>{item.description}</p>
    {(item.eligibilityText || item.conditionText) && <dl>
      {item.eligibilityText && <><dt>대상</dt><dd>{item.eligibilityText}</dd></>}
      {item.conditionText && <><dt>조건</dt><dd>{item.conditionText}</dd></>}
    </dl>}
    <dl className="benefit-company-page__review-facts">
      {item.observedAt && <><dt>자료 관찰일</dt><dd><PublicDate value={item.observedAt} /></dd></>}
      <dt>검토일</dt><dd><PublicDate value={item.reviewedAt} /></dd>
    </dl>
    {item.limitationCodes.length > 0 && <div className="benefit-company-page__limitations">
      <p>확인 범위와 제한</p>
      <ul>{item.limitationCodes.map(code => <li key={code}>{limitationLabels[code]}</li>)}</ul>
    </div>}
    <div className="benefit-company-page__sources">
      <p>공개 출처</p>
      <ul>{item.sources.map(source => <li key={source.sourceId}>
        <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
        <span>{operatorSourceLabels[source.sourceKind]}</span>
        {source.observedAt && <span>출처 관찰일 <PublicDate value={source.observedAt} /></span>}
        <span>출처 확인일 <PublicDate value={source.checkedAt} /></span>
      </li>)}</ul>
    </div>
  </article>
}

function ClaimCard({ claim, companyId }: { claim: BenefitDirectoryPublicClaim; companyId: string }) {
  return <article id={`claim-${claim.claimId}`} data-benefit-kind={claim.statusCode} data-category={claim.categoryId} className={`benefit-company-page__card benefit-company-page__claim benefit-company-page__claim--${claim.statusCode}`}>
    <p className="benefit-company-page__authority">{claim.statusLabel}</p>
    <h3>{claim.title}</h3>
    <p>{claim.description}</p>
    {(claim.eligibilityText || claim.conditionText) && <dl>
      {claim.eligibilityText && <><dt>대상</dt><dd>{claim.eligibilityText}</dd></>}
      {claim.conditionText && <><dt>조건</dt><dd>{claim.conditionText}</dd></>}
    </dl>}
    <dl className="benefit-company-page__claim-facts">
      <dt>제보자</dt><dd>{claim.nickname || '탈퇴한 사용자'}</dd>
      <dt>최초 제보</dt><dd>{formatDate(claim.submittedAt)}</dd>
      <dt>마지막 확인</dt><dd>{claim.lastConfirmationAt ? formatDate(claim.lastConfirmationAt) : '아직 확인 없음'}</dd>
      <dt>반응</dt><dd>확인 {claim.confirmCount} · 이의 {claim.disputeCount}</dd>
      <dt>관찰일</dt><dd>{formatDate(claim.observedOn)}</dd>
    </dl>
    <p className="benefit-company-page__disclaimer">커뮤니티 제보이며 회사의 공식 발표가 아닙니다.</p>
    <a className="benefit-company-page__reaction" href={benefitClaimReactionHref(companyId, claim.claimId)}>확인 또는 이의 남기기</a>
  </article>
}

type LoadState =
  | { key: string; phase: 'loading' }
  | { key: string; phase: 'ready'; detail: BenefitCompanyDetail }
  | { key: string; phase: 'error'; error: BenefitDirectoryError }

export function BenefitDirectoryCompanyPage({
  search,
  repository = getBenefitDirectoryRepository(),
  employmentClient,
}: {
  search: string
  repository?: BenefitDirectoryRepository
  employmentClient?: CompanyEmploymentClient
}) {
  const parsed = parseCompanyQuery(search)
  const [state, setState] = useState<LoadState>()
  const [retry, setRetry] = useState(0)
  const generation = useRef(0)
  const controller = useRef<AbortController | undefined>(undefined)
  const focusedClaim = useRef<string | undefined>(undefined)
  const source = useRef({ repository, id: 0 })
  if (source.current.repository !== repository) source.current = { repository, id: source.current.id + 1 }
  const sourceId = source.current.id
  const key = parsed.id ? `${sourceId}:${parsed.id}` : `${sourceId}:invalid`
  const active = state?.key === key ? state : undefined

  useEffect(() => {
    if (!parsed.id) {
      controller.current?.abort()
      generation.current += 1
      return
    }
    const currentGeneration = generation.current + 1
    generation.current = currentGeneration
    const currentSourceId = sourceId
    const currentId = parsed.id
    controller.current?.abort()
    const requestController = new AbortController()
    controller.current = requestController
    setState({ key, phase: 'loading' })
    void repository.detail(currentId, requestController.signal).then(result => {
      if (requestController.signal.aborted || generation.current !== currentGeneration || source.current.id !== currentSourceId) return
      if (!result.ok) {
        if (result.error.code !== 'aborted') setState({ key, phase: 'error', error: result.error })
        return
      }
      setState({ key, phase: 'ready', detail: result.data })
    }).catch(() => {
      if (!requestController.signal.aborted && generation.current === currentGeneration && source.current.id === currentSourceId) {
        setState({ key, phase: 'error', error: { code: 'network', message: '네트워크 연결을 확인한 뒤 다시 시도해 주세요.' } })
      }
    })
    return () => requestController.abort()
  }, [key, parsed.id, repository, retry, sourceId])

  useEffect(() => () => {
    generation.current += 1
    controller.current?.abort()
  }, [])

  const readyDetail = active?.phase === 'ready' ? active.detail : undefined
  useEffect(() => {
    if (!readyDetail || !window.location.hash.startsWith('#claim-')) return
    const claimId = window.location.hash.slice('#claim-'.length)
    const focusKey = `${key}:${claimId}`
    if (focusedClaim.current === focusKey || !readyDetail.claims.some(claim => claim.claimId === claimId)) return
    const card = document.getElementById(`claim-${claimId}`)
    if (!card) return
    card.tabIndex = -1
    card.focus({ preventScroll: false })
    focusedClaim.current = focusKey
  }, [key, readyDetail])

  if (!parsed.id) return <PageShell>
    <a className="benefit-company-page__back" href="/benefits/">기업 검색으로 돌아가기</a>
    <h1>기업 복지 상세</h1>
    <div className="benefit-company-page__state" role="alert">유효하지 않은 기업 상세 링크입니다.</div>
  </PageShell>

  if (!active || active.phase === 'loading') return <PageShell>
    <a className="benefit-company-page__back" href={backHref(parsed.directoryQuery)}>기업 검색으로 돌아가기</a>
    <h1>기업 복지 상세</h1>
    <p className="benefit-company-page__state" role="status">기업 복지 정보를 불러오고 있습니다.</p>
  </PageShell>

  if (active.phase === 'error') {
    const presentation = presentPublicDirectoryError(active.error, 'detail')
    return <PageShell>
    <a className="benefit-company-page__back" href={backHref(parsed.directoryQuery)}>기업 검색으로 돌아가기</a>
    <h1>기업 복지 상세</h1>
    <div className="benefit-company-page__state benefit-company-page__state--error" role="alert">
      <p>{presentation.message}</p>
      {presentation.canRetry && <button type="button" onClick={() => setRetry(value => value + 1)}>다시 시도</button>}
    </div>
  </PageShell>
  }

  const { company, publications, claims, operatorPublications } = active.detail
  const facts = [company.industry, company.sizeLabel, company.region].filter((value): value is string => value !== null)
  const official = publications.filter(item => item.trustLabel === '공식 확인')
  const community = publications.filter(item => item.trustLabel === '사용자 제보')
  const officialSourceReviewed = operatorPublications.filter(item => item.authority === 'official_source_reviewed')
  const operatorReviewed = operatorPublications.filter(item => item.authority === 'operator_reviewed')
  const claimsById = new Map(claims.map(claim => [claim.claimId, claim]))
  const consumed = new Set(publications.flatMap(publication => publication.originClaimId ? [publication.originClaimId] : []))
  const unmatchedConfirmed = claims.filter(item => item.statusCode === 'community_confirmed' && !consumed.has(item.claimId))
  const submitted = claims.filter(item => item.statusCode === 'submitted' && !consumed.has(item.claimId))
  const disputed = claims.filter(item => item.statusCode === 'disputed' && !consumed.has(item.claimId))
  return <PageShell>
    <a className="benefit-company-page__back" href={backHref(parsed.directoryQuery)}>기업 검색으로 돌아가기</a>
    <header className="benefit-company-page__header">
      <p className="benefit-company-page__verification">확인 상태 · {verificationCopy[company.identityLabel]}</p>
      <h1>{company.displayName}</h1>
      {facts.length > 0 && <p className="benefit-company-page__facts">{facts.join(' · ')}</p>}
      <a className="benefit-company-page__submit" href={benefitClaimHref(company.companyId)}>이 기업의 혜택 제보</a>
    </header>
    <CompanyEmploymentPanel companyId={company.companyId} client={employmentClient} />
    <div className="benefit-company-page__groups">
      <section className="benefit-company-page__group benefit-company-page__group--official" aria-labelledby="official-benefits-heading">
        <h2 id="official-benefits-heading">공식 확인 혜택</h2>
        {official.length === 0 ? <p className="benefit-company-page__group-empty">게시된 공식 확인 혜택이 아직 없습니다.</p> : <div className="benefit-company-page__cards">{official.map(item => <PublicationCard key={item.publicationId} item={item} authority="official" claim={item.originClaimId ? claimsById.get(item.originClaimId) : undefined} companyId={company.companyId} />)}</div>}
      </section>
      <section className="benefit-company-page__group benefit-company-page__group--official-source" aria-labelledby="official-source-benefits-heading">
        <h2 id="official-source-benefits-heading">공식 출처 확인</h2>
        {officialSourceReviewed.length === 0 ? <p className="benefit-company-page__group-empty">공식 출처를 검토해 게시한 정보가 아직 없습니다.</p> : <div className="benefit-company-page__cards">{officialSourceReviewed.map(item => <OperatorPublicationCard key={item.publicationId} item={item} />)}</div>}
      </section>
      <section className="benefit-company-page__group benefit-company-page__group--operator" aria-labelledby="operator-reviewed-benefits-heading">
        <h2 id="operator-reviewed-benefits-heading">운영자 검토 정보</h2>
        {operatorReviewed.length === 0 ? <p className="benefit-company-page__group-empty">운영자가 공개 출처를 검토해 게시한 정보가 아직 없습니다.</p> : <div className="benefit-company-page__cards">{operatorReviewed.map(item => <OperatorPublicationCard key={item.publicationId} item={item} />)}</div>}
      </section>
      <section className="benefit-company-page__group benefit-company-page__group--community" aria-labelledby="community-benefits-heading">
        <h2 id="community-benefits-heading">커뮤니티 확인 혜택</h2>
        {community.length === 0 ? <p className="benefit-company-page__group-empty">게시된 커뮤니티 확인 혜택이나 확인 이력이 아직 없습니다.</p> : <div className="benefit-company-page__cards">
          {community.map(item => <PublicationCard key={item.publicationId} item={item} authority="community" claim={item.originClaimId ? claimsById.get(item.originClaimId) : undefined} companyId={company.companyId} />)}
        </div>}
        {unmatchedConfirmed.length > 0 && <p className="benefit-company-page__group-empty" role="status">연결 정보 불일치로 확인 이력을 혜택 수에 포함하지 않았습니다.</p>}
      </section>
      <section className="benefit-company-page__group" aria-labelledby="submitted-claims-heading">
        <h2 id="submitted-claims-heading">제보된 혜택</h2>
        {submitted.length === 0 ? <p className="benefit-company-page__group-empty">검토 중인 공개 제보가 없습니다.</p> : <div className="benefit-company-page__cards">{submitted.map(item => <ClaimCard key={item.claimId} claim={item} companyId={company.companyId} />)}</div>}
      </section>
      <section className="benefit-company-page__group benefit-company-page__group--disputed" aria-labelledby="disputed-claims-heading">
        <h2 id="disputed-claims-heading">재확인 필요</h2>
        {disputed.length === 0 ? <p className="benefit-company-page__group-empty">재확인이 필요한 공개 제보가 없습니다.</p> : <div className="benefit-company-page__cards">{disputed.map(item => <ClaimCard key={item.claimId} claim={item} companyId={company.companyId} />)}</div>}
      </section>
    </div>
  </PageShell>
}
