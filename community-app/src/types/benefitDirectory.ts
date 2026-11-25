export const BENEFIT_DIRECTORY_CATEGORIES = [
  'leave', 'family', 'health', 'growth', 'housing', 'commute', 'remote', 'retirement', 'meals', 'inclusion',
] as const
export type BenefitDirectoryCategory = (typeof BENEFIT_DIRECTORY_CATEGORIES)[number]
export const BENEFIT_DIRECTORY_CATEGORY_LABELS: Record<BenefitDirectoryCategory, string> = {
  leave: '휴가·근무시간', family: '육아·가족', health: '건강·보험', growth: '교육·성장', housing: '주거·금융',
  commute: '이동·통근', remote: '유연근무·원격근무', retirement: '퇴직·장기근속', meals: '식사·생활편의', inclusion: '포용·접근성',
}

export const BENEFIT_DIRECTORY_SIZE_CLASSES = ['large', 'medium', 'small', 'large_affiliate', 'unclassified'] as const
export type BenefitDirectorySizeClass = (typeof BENEFIT_DIRECTORY_SIZE_CLASSES)[number]

export const BENEFIT_DIRECTORY_IDENTITY_LABELS = ['법인', '등록 사업자', '채용 관찰 사업자', '공시대상기업집단 소속 법인'] as const
export type BenefitDirectoryIdentityLabel = (typeof BENEFIT_DIRECTORY_IDENTITY_LABELS)[number]

export const BENEFIT_DIRECTORY_SIZE_LABELS = ['대기업', '중견기업', '중소기업', '대규모기업집단 소속', '분류 미확인'] as const
export type BenefitDirectorySizeLabel = (typeof BENEFIT_DIRECTORY_SIZE_LABELS)[number]

export const BENEFIT_DIRECTORY_TRUST_LABELS = ['공식 확인', '사용자 제보'] as const
export type BenefitDirectoryTrustLabel = (typeof BENEFIT_DIRECTORY_TRUST_LABELS)[number]
export const BENEFIT_DIRECTORY_PUBLIC_CLAIM_STATUSES = ['submitted', 'community_confirmed', 'disputed'] as const
export type BenefitDirectoryPublicClaimStatus = (typeof BENEFIT_DIRECTORY_PUBLIC_CLAIM_STATUSES)[number]

export interface BenefitDirectorySearchInput {
  query?: string | null
  categories?: BenefitDirectoryCategory[] | null
  industry?: string | null
  size?: BenefitDirectorySizeClass | null
  region?: string | null
  hasBenefitsOnly?: boolean
  pageSize: number
  /** Opaque server continuation. Clients must not parse or rewrite it. */
  cursor?: string | null
}

export interface BenefitDirectoryCompanySummary {
  companyId: string
  displayName: string
  identityLabel: BenefitDirectoryIdentityLabel
  industry: string | null
  sizeLabel: BenefitDirectorySizeLabel
  region: string | null
  summary: string | null
}

export interface BenefitDirectorySearchItemV1 extends BenefitDirectoryCompanySummary {
  benefitCount: number
  officialCount: number
  communityCount: number
  categories: BenefitDirectoryCategory[]
}

export interface BenefitDirectoryPageV1 {
  items: BenefitDirectorySearchItemV1[]
  hasMore: boolean
  nextCursor: string | null
  total: number
}

export interface BenefitDirectorySearchItemV3 extends BenefitDirectorySearchItemV1 {
  officialSourceReviewedCount: number
  operatorReviewedCount: number
  totalPublicBenefitCount: number
  publicBenefitCategories: BenefitDirectoryCategory[]
}

export interface BenefitDirectoryPageV3 {
  items: BenefitDirectorySearchItemV3[]
  hasMore: boolean
  nextCursor: string | null
  total: number
}

/** Deliberate public repository aliases track the current V3 wire contract. */
export type BenefitDirectorySearchItem = BenefitDirectorySearchItemV3
export type BenefitDirectoryPage = BenefitDirectoryPageV3

export interface BenefitDirectoryPublicationV1 {
  publicationId: string
  categoryId: BenefitDirectoryCategory
  title: string
  description: string
  eligibilityText: string | null
  conditionText: string | null
  trustLabel: BenefitDirectoryTrustLabel
  revision: number
}

/** Backward-compatible name for the original public v1 projection. */
export type BenefitDirectoryPublication = BenefitDirectoryPublicationV1

export interface BenefitDirectoryPublicationV2 extends BenefitDirectoryPublicationV1 {
  /** Public claim bound to this exact active publication, when claim-originated. */
  originClaimId: string | null
}

export interface BenefitDirectoryPublicClaim {
  claimId: string
  categoryId: BenefitDirectoryCategory
  categoryName: string
  title: string
  description: string
  eligibilityText: string | null
  conditionText: string | null
  statusCode: BenefitDirectoryPublicClaimStatus
  statusLabel: string
  nickname: string
  submittedAt: string
  observedOn: string
  confirmCount: number
  disputeCount: number
  lastConfirmationAt: string | null
}

export interface BenefitCompanyDetailV1 {
  company: BenefitDirectoryCompanySummary
  publications: BenefitDirectoryPublicationV1[]
}

export interface BenefitCompanyDetailV2 extends BenefitCompanyDetailV1 {
  publications: BenefitDirectoryPublicationV2[]
  claims: BenefitDirectoryPublicClaim[]
}

export const BENEFIT_DIRECTORY_OPERATOR_AUTHORITIES = ['official_source_reviewed', 'operator_reviewed'] as const
export type BenefitDirectoryOperatorAuthority = (typeof BENEFIT_DIRECTORY_OPERATOR_AUTHORITIES)[number]

export const BENEFIT_DIRECTORY_OPERATOR_SOURCE_KINDS = ['company_owned', 'public_agency', 'third_party_public'] as const
export type BenefitDirectoryOperatorSourceKind = (typeof BENEFIT_DIRECTORY_OPERATOR_SOURCE_KINDS)[number]

export const BENEFIT_DIRECTORY_OPERATOR_LIMITATION_CODES = [
  'currentness_unknown', 'historical', 'bounded_scope', 'group_scope',
  'conflict_disclosed', 'source_unavailable',
] as const
export type BenefitDirectoryOperatorLimitationCode = (typeof BENEFIT_DIRECTORY_OPERATOR_LIMITATION_CODES)[number]

export interface BenefitDirectoryOperatorSourceV3 {
  sourceId: string
  sourceKind: BenefitDirectoryOperatorSourceKind
  title: string
  url: string
  observedAt: string | null
  checkedAt: string
}

export interface BenefitDirectoryOperatorPublicationV3 {
  publicationId: string
  categoryId: BenefitDirectoryCategory
  title: string
  description: string
  eligibilityText: string | null
  conditionText: string | null
  authority: BenefitDirectoryOperatorAuthority
  revision: number
  observedAt: string | null
  reviewedAt: string
  limitationCodes: BenefitDirectoryOperatorLimitationCode[]
  sources: BenefitDirectoryOperatorSourceV3[]
}

export interface BenefitCompanyDetailV3 extends BenefitCompanyDetailV2 {
  operatorPublications: BenefitDirectoryOperatorPublicationV3[]
}

/** Deliberate public repository alias tracks the current V3 wire contract. */
export type BenefitCompanyDetail = BenefitCompanyDetailV3

export type BenefitDirectoryErrorCode =
  | 'invalid_argument'
  | 'aborted'
  | 'network'
  | 'timeout'
  | 'rate_limited'
  | 'unavailable'
  | 'configuration'
  | 'not_found'
  | 'invalid_response'
  | 'unknown'

export interface BenefitDirectoryError {
  code: BenefitDirectoryErrorCode
  message: string
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: BenefitDirectoryError }
