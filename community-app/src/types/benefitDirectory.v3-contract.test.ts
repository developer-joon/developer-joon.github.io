// @vitest-environment node

import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  decodeBenefitCompanyDetailV2,
  decodeBenefitDirectoryPage,
} from '../data/benefitDirectoryRepository'
import type {
  BenefitCompanyDetail,
  BenefitCompanyDetailV2,
  BenefitCompanyDetailV3,
  BenefitDirectoryCategory,
  BenefitDirectoryCompanySummary,
  BenefitDirectoryIdentityLabel,
  BenefitDirectoryOperatorAuthority,
  BenefitDirectoryOperatorLimitationCode,
  BenefitDirectoryOperatorPublicationV3,
  BenefitDirectoryOperatorSourceKind,
  BenefitDirectoryOperatorSourceV3,
  BenefitDirectoryPageV3,
  BenefitDirectoryPublicationV2,
  BenefitDirectoryPublicClaim,
  BenefitDirectorySearchItemV3,
  BenefitDirectorySizeLabel,
  BenefitDirectoryTrustLabel,
} from './benefitDirectory'

type Equal<Left, Right> =
  (<Type>() => Type extends Left ? 1 : 2) extends
  (<Type>() => Type extends Right ? 1 : 2) ? true : false
type Expect<Value extends true> = Value

const fixturePath = fileURLToPath(new URL('../data/fixtures/benefit-directory-v3-contract.json', import.meta.url))
const migrationPath = fileURLToPath(new URL('../../../supabase/migrations/202611250002_benefit_directory_v3.sql', import.meta.url))
const readContract = () => JSON.parse(readFileSync(fixturePath, 'utf8'))
const categories = ['leave', 'family', 'health', 'growth', 'housing', 'commute', 'remote', 'retirement', 'meals', 'inclusion']
const required = { required: true, nullable: false }
const nullable = { required: true, nullable: true }
const legacyText = (maxElements: number) => ({
  ...required, rule: 'shared.legacy_bounded_wire_text_v1_v2', max_elements: maxElements,
})
const nullableLegacyText = (maxElements: number) => ({
  ...nullable, type: ['string', 'null'], rule_when_string: 'shared.legacy_bounded_wire_text_v1_v2',
  max_elements_when_string: maxElements,
})
const operatorV3Text = (maxScalars: number) => ({
  ...required, type: 'string', trimmed: true, unicode_scalar_sequence: true,
  min_scalars: 1, max_scalars: maxScalars, max_utf8_bytes: maxScalars * 4,
})
const nullableOperatorV3Text = (maxScalars: number) => ({
  ...nullable, type: ['string', 'null'], trimmed_when_string: true, unicode_scalar_sequence_when_string: true,
  min_scalars_when_string: 1, max_scalars_when_string: maxScalars, max_utf8_bytes_when_string: maxScalars * 4,
})
const nonnegativeInteger = { ...required, rule: 'shared.nonnegative_safe_integer' }
const legacyTimestamp = { ...required, type: 'string', rule: 'shared.legacy_postgres_timestamp_v2' }
const nullableLegacyTimestamp = { ...nullable, type: ['string', 'null'], rule_when_string: 'shared.legacy_postgres_timestamp_v2' }
const operatorV3Timestamp = { ...required, type: 'string', rule: 'shared.operator_postgres_timestamp_v3' }
const nullableOperatorV3Timestamp = { ...nullable, type: ['string', 'null'], rule_when_string: 'shared.operator_postgres_timestamp_v3' }

const expectedContract = {
  version: 3,
  shared: {
    legacy_opaque_cursor_v1: {
      type: 'string', opaque: true, length_unit: 'javascript_array_from_elements',
      min_elements: 1, max_elements: 500, max_utf8_bytes: 2000,
      trimming_required: false, unpaired_utf16_surrogates: 'accepted',
    },
    legacy_bounded_wire_text_v1_v2: {
      type: 'string', length_unit: 'javascript_array_from_elements', min_elements: 1,
      trimming_required: true, utf8_byte_bound: null, unpaired_utf16_surrogates: 'accepted',
    },
    categories,
    category_names: {
      leave: '휴가', family: '가족', health: '건강', growth: '성장', housing: '주거',
      commute: '통근', remote: '유연근무', retirement: '퇴직', meals: '식사', inclusion: '포용',
    },
    identity_labels: ['법인', '등록 사업자', '채용 관찰 사업자', '공시대상기업집단 소속 법인'],
    size_labels: ['대기업', '중견기업', '중소기업', '대규모기업집단 소속', '분류 미확인'],
    trust_labels: ['공식 확인', '사용자 제보'],
    public_claim_statuses: ['submitted', 'community_confirmed', 'disputed'],
    nonnegative_safe_integer: { finite: true, integer: true, minimum: 0, maximum: 9007199254740991 },
    company_id: {
      type: 'string',
      patterns: ['^KR-CRN-[0-9]{13}$', '^KR-BIZ-[0-9]{10}$', '^KR-CAN-[0-9a-f]{32}$'],
      preserved_verbatim: true,
    },
    canonical_uuid: {
      type: 'string',
      pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
      version_or_variant_restriction: false,
    },
    legacy_postgres_timestamp_v2: {
      type: 'string',
      format: 'canonical_postgres_rfc3339', valid_calendar: true, finite: true,
      year_minimum: 1, fractional_second_digits: { minimum: 0, maximum: 6 },
      timezone: 'Z or signed HH:MM with hour 00-23 and minute 00-59',
      future_skew_seconds: null,
    },
    operator_postgres_timestamp_v3: {
      type: 'string', trimmed: true, unicode_scalar_sequence: true,
      format: 'canonical_postgres_rfc3339', valid_calendar: true, finite: true,
      year_minimum: 1, fractional_second_digits: { minimum: 0, maximum: 6 },
      timezone: 'Z or signed HH:MM with hour 00-23 and minute 00-59',
      future_skew_seconds: 300,
    },
    calendar_date: {
      type: 'string',
      format: 'YYYY-MM-DD', valid_calendar: true, year_minimum: 2000,
    },
  },
  search: {
    exact_keys: ['page', 'item'],
    page: {
      exact_keys: ['items', 'has_more', 'next_cursor', 'total'],
      fields: {
        items: { ...required, type: 'array', dense: true, item: 'search.item', min_items: 0, max_items: 'requested_page_size', absolute_max_items: 50 },
        has_more: { ...required, type: 'boolean' },
        next_cursor: {
          ...nullable, type: ['string', 'null'], rule_when_string: 'shared.legacy_opaque_cursor_v1',
        },
        total: nonnegativeInteger,
      },
      order: 'server_order_preserved_no_portable_collation',
      unique_by: 'company_id',
      invariants: [
        'items.length <= requested_page_size',
        'items.length <= 50',
        'has_more = true implies next_cursor is a string and items.length = requested_page_size',
        'has_more = false implies next_cursor = null',
        'total >= items.length',
        'has_more = true implies total > items.length',
        'requested cursor is null or omitted and has_more = false implies total = items.length',
      ],
    },
    item: {
      exact_keys: [
        'company_id', 'display_name', 'identity_label', 'industry', 'size_label', 'region', 'summary',
        'benefit_count', 'official_count', 'community_count', 'categories',
        'official_source_reviewed_count', 'operator_reviewed_count', 'total_public_benefit_count', 'public_benefit_categories',
      ],
      fields: {
        company_id: { ...required, rule: 'shared.company_id' },
        display_name: legacyText(200),
        identity_label: { ...required, type: 'string', enum_ref: 'shared.identity_labels' },
        industry: nullableLegacyText(100),
        size_label: { ...required, type: 'string', enum_ref: 'shared.size_labels' },
        region: nullableLegacyText(100),
        summary: nullableLegacyText(500),
        benefit_count: { ...nonnegativeInteger, semantics: 'active benefit_publications only' },
        official_count: { ...nonnegativeInteger, semantics: 'active official_verified benefit_publications only' },
        community_count: { ...nonnegativeInteger, semantics: 'active community_reviewed benefit_publications only' },
        categories: {
          ...required, type: 'array', dense: true, item_enum_ref: 'shared.categories',
          min_items: 0, max_items: 10, sorted: 'ascending code-unit order', unique: true,
          semantics: 'categories of active benefit_publications only',
        },
        official_source_reviewed_count: nonnegativeInteger,
        operator_reviewed_count: nonnegativeInteger,
        total_public_benefit_count: nonnegativeInteger,
        public_benefit_categories: {
          ...required, type: 'array', dense: true, item_enum_ref: 'shared.categories',
          min_items: 0, max_items: 10, sorted: 'ascending code-unit order', unique: true,
          semantics: 'union of categories represented by all four active publication tiers',
        },
      },
      invariants: [
        'benefit_count = official_count + community_count',
        'categories.length <= benefit_count',
        '(benefit_count = 0) iff (categories.length = 0)',
        'total_public_benefit_count = official_count + community_count + official_source_reviewed_count + operator_reviewed_count',
        'categories is a subset of public_benefit_categories',
        'public_benefit_categories.length <= total_public_benefit_count',
        '(total_public_benefit_count = 0) iff (public_benefit_categories.length = 0)',
      ],
    },
  },
  detail: {
    exact_keys: ['company', 'publications', 'claims', 'operator_publications'],
    fields: {
      company: { ...required, type: 'object', contract: 'detail.company' },
      publications: { ...required, type: 'array', contract: 'detail.publications' },
      claims: { ...required, type: 'array', contract: 'detail.claims' },
      operator_publications: { ...required, type: 'array', contract: 'detail.operator_publications' },
    },
    invariants: ['company.company_id = requested_company_id'],
    company: {
      exact_keys: ['company_id', 'display_name', 'identity_label', 'industry', 'size_label', 'region', 'summary'],
      fields: {
        company_id: { ...required, rule: 'shared.company_id' },
        display_name: legacyText(200),
        identity_label: { ...required, type: 'string', enum_ref: 'shared.identity_labels' },
        industry: nullableLegacyText(100),
        size_label: { ...required, type: 'string', enum_ref: 'shared.size_labels' },
        region: nullableLegacyText(100),
        summary: nullableLegacyText(500),
      },
    },
    publications: {
      type: 'array', dense: true, min_items: 0, max_items: 200,
      item: 'detail.publication', order: 'server_order_preserved_no_portable_collation',
      unique_by: 'publication_id case-insensitively',
    },
    publication: {
      exact_keys: [
        'publication_id', 'category_id', 'title', 'description', 'eligibility_text',
        'condition_text', 'trust_label', 'revision', 'origin_claim_id',
      ],
      fields: {
        publication_id: { ...required, rule: 'shared.canonical_uuid', output_case: 'preserved' },
        category_id: { ...required, type: 'string', enum_ref: 'shared.categories' },
        title: legacyText(200),
        description: legacyText(5000),
        eligibility_text: nullableLegacyText(2000),
        condition_text: nullableLegacyText(2000),
        trust_label: { ...required, type: 'string', enum_ref: 'shared.trust_labels' },
        revision: nonnegativeInteger,
        origin_claim_id: { ...nullable, type: ['string', 'null'], rule_when_string: 'shared.canonical_uuid', output_case_when_string: 'lowercase' },
      },
    },
    claims: {
      type: 'array', dense: true, min_items: 0, max_items: 200,
      item: 'detail.claim', order: 'server_order_preserved_no_portable_collation',
      unique_by: 'claim_id after lowercase canonicalization',
    },
    claim: {
      exact_keys: [
        'claim_id', 'category_id', 'category_name', 'title', 'description', 'eligibility_text',
        'condition_text', 'status_code', 'status_label', 'nickname', 'submitted_at', 'observed_on',
        'confirm_count', 'dispute_count', 'last_confirmation_at',
      ],
      fields: {
        claim_id: { ...required, rule: 'shared.canonical_uuid', output_case: 'lowercase' },
        category_id: { ...required, type: 'string', enum_ref: 'shared.categories' },
        category_name: { ...required, type: 'string', enum_ref: 'shared.category_names values' },
        title: legacyText(200),
        description: legacyText(1000),
        eligibility_text: nullableLegacyText(500),
        condition_text: nullableLegacyText(500),
        status_code: { ...required, type: 'string', enum_ref: 'shared.public_claim_statuses' },
        status_label: { ...required, type: 'string', enum: ['제보됨', '커뮤니티 확인', '재확인 필요'] },
        nickname: legacyText(200),
        submitted_at: legacyTimestamp,
        observed_on: { ...required, type: 'string', rule: 'shared.calendar_date' },
        confirm_count: nonnegativeInteger,
        dispute_count: nonnegativeInteger,
        last_confirmation_at: nullableLegacyTimestamp,
      },
      invariants: [
        'category_name = shared.category_names[category_id]',
        'status_label = submitted:제보됨 | community_confirmed:커뮤니티 확인 | disputed:재확인 필요',
        'status_code = disputed implies dispute_count >= 1',
        'status_code = community_confirmed implies dispute_count = 0 and confirm_count >= 3',
        'status_code = submitted implies dispute_count = 0 and confirm_count < 3',
        '(confirm_count = 0) iff (last_confirmation_at = null)',
        'last_confirmation_at >= submitted_at when nonnull',
        'observed_on at 00:00:00Z <= submitted_at',
      ],
    },
    preserved_linkage_invariants: [
      'nonnull publication.origin_claim_id values are unique',
      'every nonnull publication.origin_claim_id references exactly one claim.claim_id',
    ],
    operator_publications: {
      type: 'array', dense: true, min_items: 0, max_items: 200, item: 'detail.operator_publication',
      order: {
        direction: 'ascending',
        validation_before_ordering: ['shape', 'bounds', 'canonical_lowercase_publication_id'],
        comparator: [
          { field: 'category_id', comparison: 'enum_ordinal', enum_ref: 'shared.categories' },
          { field: 'title', comparison: 'unsigned_lexicographic_utf8_bytes' },
          { field: 'publication_id', comparison: 'unsigned_lexicographic_utf8_bytes' },
        ],
        decoder_validation: 'compare_adjacent_pairs',
      },
      unique_by: 'publication_id',
    },
    operator_publication: {
      exact_keys: [
        'publication_id', 'category_id', 'title', 'description', 'eligibility_text', 'condition_text',
        'authority', 'revision', 'observed_at', 'reviewed_at', 'limitation_codes', 'sources',
      ],
      fields: {
        publication_id: { ...required, rule: 'shared.canonical_uuid', accepted_case: 'lowercase_only' },
        category_id: { ...required, type: 'string', enum_ref: 'shared.categories' },
        title: operatorV3Text(200),
        description: operatorV3Text(5000),
        eligibility_text: nullableOperatorV3Text(2000),
        condition_text: nullableOperatorV3Text(2000),
        authority: { ...required, type: 'string', enum: ['official_source_reviewed', 'operator_reviewed'] },
        revision: nonnegativeInteger,
        observed_at: nullableOperatorV3Timestamp,
        reviewed_at: operatorV3Timestamp,
        limitation_codes: {
          ...required, type: 'array', dense: true, min_items: 0, max_items: 8,
          item_enum: ['currentness_unknown', 'historical', 'bounded_scope', 'group_scope', 'conflict_disclosed', 'source_unavailable'],
          item_semantics: {
            historical: 'emitted when the upstream reviewed authority classifies the proposition or evidence as historical',
          },
          sorted: {
            direction: 'ascending', comparison: 'item_enum_ordinal', enum_ref: 'item_enum',
          },
          unique: true,
        },
        sources: {
          ...required, type: 'array', dense: true, min_items: 1, max_items: 8,
          item: 'detail.source',
          sorted_by: {
            field: 'source_id', direction: 'ascending',
            comparison: 'unsigned_lexicographic_utf8_bytes',
            validation_before_ordering: ['unicode_scalar_sequence', 'scalar_and_utf8_byte_bounds'],
          },
          unique_by: 'source_id',
        },
      },
      invariants: [
        'observed_at <= reviewed_at when publication observed_at is nonnull',
      ],
      upstream_currentness_binding: {
        authoritative_upstream_field: {
          name: 'currentness', visibility: 'non_public', enum: ['current', 'historical', 'unknown'],
        },
        limitation_matrix: {
          current: { historical: 'absent', currentness_unknown: 'absent' },
          historical: { historical: 'present', currentness_unknown: 'absent' },
          unknown: { currentness_unknown: 'present', historical: 'absent' },
        },
        enforced_independently_at: ['candidate', 'independent_review', 'import', 'database'],
        public_wire_currentness: 'not_exposed',
        public_decoder_validation: 'limitation_codes item enum, order, and uniqueness only',
        public_decoder_currentness_inference: 'MUST NOT infer currentness from age or observed_at',
        generic_freshness_cutoff: 'forbidden',
        other_limitation_codes: 'orthogonal',
      },
    },
    source: {
      exact_keys: ['source_id', 'source_kind', 'title', 'url', 'observed_at', 'checked_at'],
      fields: {
        source_id: operatorV3Text(200),
        source_kind: { ...required, type: 'string', enum: ['company_owned', 'public_agency', 'third_party_public'] },
        title: operatorV3Text(300),
        url: {
          ...required, type: 'string', trimmed: true, unicode_scalar_sequence: true,
          scheme: 'https', credentials: 'forbidden', min_scalars: 1, max_scalars: 2048, max_utf8_bytes: 8192,
        },
        observed_at: nullableOperatorV3Timestamp,
        checked_at: operatorV3Timestamp,
      },
      parent_chronology_invariants: [
        'source.observed_at <= source.checked_at when source observed_at is nonnull',
        'source.checked_at <= parent operator_publication.reviewed_at',
      ],
    },
  },
  forbidden_public_fields: [
    'quote', 'body', 'private_origin', 'private_path', 'source_digest', 'candidate_digest', 'reviewer_identity', 'provenance',
  ],
}

function expectExactContract(actual: unknown, expected: unknown, namespace = 'contract') {
  if (expected !== null && typeof expected === 'object' && !Array.isArray(expected)) {
    expect(actual, `${namespace} must be an object`).not.toBeNull()
    expect(Array.isArray(actual), `${namespace} must not be an array`).toBe(false)
    expect(typeof actual, `${namespace} must be an object`).toBe('object')
    const actualRecord = actual as Record<string, unknown>
    const expectedRecord = expected as Record<string, unknown>
    expect(Object.keys(actualRecord).sort(), `${namespace} exact keys`).toEqual(Object.keys(expectedRecord).sort())
    for (const key of Object.keys(expectedRecord)) {
      expectExactContract(actualRecord[key], expectedRecord[key], `${namespace}.${key}`)
    }
  }
  expect(actual, `${namespace} exact value`).toEqual(expected)
}

describe('benefit directory v3 public contract', () => {
  it('binds the canonical contract raw bytes to the migration-owned marker', () => {
    const fixtureBytes = readFileSync(fixturePath)
    const migration = readFileSync(migrationPath, 'utf8')
    const markerMatches = [...migration.matchAll(/create function private\.benefit_directory_v3_contract_sha256\(\)[\s\S]*?select '([a-f0-9]{64})'::text;[\s\S]*?\$\$;/g)]

    expect(markerMatches).toHaveLength(1)
    expect(createHash('sha256').update(fixtureBytes).digest('hex')).toBe(markerMatches[0][1])
  })

  it('freezes every inherited v1/v2 and additive v3 wire boundary exactly', () => {
    expect(existsSync(fixturePath), 'missing benefit directory v3 contract fixture').toBe(true)
    const contract = JSON.parse(readFileSync(fixturePath, 'utf8'))

    expectExactContract(contract, expectedContract)
    expect(JSON.stringify(contract)).not.toContain('task_2')
    expect(contract.shared).not.toHaveProperty('arrays')
    expect(contract.shared).not.toHaveProperty('object_fields')
    expect(contract.shared).not.toHaveProperty('operator_v3_string')
  })

  it('binds upstream currentness to limitations exactly without widening the public decoder', () => {
    const contract = readContract()
    const publication = contract.detail.operator_publication

    expect(publication.fields.limitation_codes).toEqual({
      ...required, type: 'array', dense: true, min_items: 0, max_items: 8,
      item_enum: ['currentness_unknown', 'historical', 'bounded_scope', 'group_scope', 'conflict_disclosed', 'source_unavailable'],
      item_semantics: {
        historical: 'emitted when the upstream reviewed authority classifies the proposition or evidence as historical',
      },
      sorted: {
        direction: 'ascending', comparison: 'item_enum_ordinal', enum_ref: 'item_enum',
      },
      unique: true,
    })
    expect(publication.invariants).toEqual([
      'observed_at <= reviewed_at when publication observed_at is nonnull',
    ])
    expect(publication.upstream_currentness_binding).toEqual({
      authoritative_upstream_field: {
        name: 'currentness', visibility: 'non_public', enum: ['current', 'historical', 'unknown'],
      },
      limitation_matrix: {
        current: { historical: 'absent', currentness_unknown: 'absent' },
        historical: { historical: 'present', currentness_unknown: 'absent' },
        unknown: { currentness_unknown: 'present', historical: 'absent' },
      },
      enforced_independently_at: ['candidate', 'independent_review', 'import', 'database'],
      public_wire_currentness: 'not_exposed',
      public_decoder_validation: 'limitation_codes item enum, order, and uniqueness only',
      public_decoder_currentness_inference: 'MUST NOT infer currentness from age or observed_at',
      generic_freshness_cutoff: 'forbidden',
      other_limitation_codes: 'orthogonal',
    })
  })

  it('freezes portable v3 operator ordering after validation', () => {
    const contract = readContract()

    expect(contract.detail.operator_publications.order).toEqual({
      direction: 'ascending',
      validation_before_ordering: ['shape', 'bounds', 'canonical_lowercase_publication_id'],
      comparator: [
        { field: 'category_id', comparison: 'enum_ordinal', enum_ref: 'shared.categories' },
        { field: 'title', comparison: 'unsigned_lexicographic_utf8_bytes' },
        { field: 'publication_id', comparison: 'unsigned_lexicographic_utf8_bytes' },
      ],
      decoder_validation: 'compare_adjacent_pairs',
    })
    expect(contract.detail.operator_publication.fields.publication_id).toEqual({
      ...required, rule: 'shared.canonical_uuid', accepted_case: 'lowercase_only',
    })
    expect(contract.detail.operator_publication.fields.sources.sorted_by).toEqual({
      field: 'source_id', direction: 'ascending',
      comparison: 'unsigned_lexicographic_utf8_bytes',
      validation_before_ordering: ['unicode_scalar_sequence', 'scalar_and_utf8_byte_bounds'],
    })
    expect(contract.detail.operator_publication.fields.limitation_codes.sorted).toEqual({
      direction: 'ascending', comparison: 'item_enum_ordinal', enum_ref: 'item_enum',
    })
  })

  it('exposes exact required v3 projections without widening preserved aliases', () => {
    type ExpectedSearchV3 = {
      companyId: string
      displayName: string
      identityLabel: BenefitDirectoryIdentityLabel
      industry: string | null
      sizeLabel: BenefitDirectorySizeLabel
      region: string | null
      summary: string | null
      benefitCount: number
      officialCount: number
      communityCount: number
      categories: BenefitDirectoryCategory[]
      officialSourceReviewedCount: number
      operatorReviewedCount: number
      totalPublicBenefitCount: number
      publicBenefitCategories: BenefitDirectoryCategory[]
    }
    type ExpectedPageV3 = {
      items: BenefitDirectorySearchItemV3[]
      hasMore: boolean
      nextCursor: string | null
      total: number
    }
    type ExpectedOperatorSource = {
      sourceId: string
      sourceKind: BenefitDirectoryOperatorSourceKind
      title: string
      url: string
      observedAt: string | null
      checkedAt: string
    }
    type ExpectedOperatorPublication = {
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
    type ExpectedDetailV3 = {
      company: BenefitDirectoryCompanySummary
      publications: BenefitDirectoryPublicationV2[]
      claims: BenefitDirectoryPublicClaim[]
      operatorPublications: BenefitDirectoryOperatorPublicationV3[]
    }

    type _SearchExact = Expect<Equal<BenefitDirectorySearchItemV3, ExpectedSearchV3>>
    type _PageExact = Expect<Equal<BenefitDirectoryPageV3, ExpectedPageV3>>
    type _SourceExact = Expect<Equal<BenefitDirectoryOperatorSourceV3, ExpectedOperatorSource>>
    type _PublicationExact = Expect<Equal<BenefitDirectoryOperatorPublicationV3, ExpectedOperatorPublication>>
    type _DetailExact = Expect<Equal<BenefitCompanyDetailV3, ExpectedDetailV3>>
    type _DetailOperatorItem = Expect<Equal<BenefitCompanyDetailV3['operatorPublications'][number], BenefitDirectoryOperatorPublicationV3>>
    type _Authority = Expect<Equal<BenefitDirectoryOperatorAuthority, 'official_source_reviewed' | 'operator_reviewed'>>
    type _SourceKind = Expect<Equal<BenefitDirectoryOperatorSourceKind, 'company_owned' | 'public_agency' | 'third_party_public'>>
    type _Limitation = Expect<Equal<BenefitDirectoryOperatorLimitationCode,
      'currentness_unknown' | 'historical' | 'bounded_scope' | 'group_scope' | 'conflict_disclosed' | 'source_unavailable'>>
    type _V2Preserved = Expect<Equal<BenefitCompanyDetailV3['company'], BenefitCompanyDetailV2['company']>>
    type _V2PublicationsPreserved = Expect<Equal<BenefitCompanyDetailV3['publications'], BenefitCompanyDetailV2['publications']>>
    type _V2ClaimsPreserved = Expect<Equal<BenefitCompanyDetailV3['claims'], BenefitCompanyDetailV2['claims']>>
    type _RepositoryAliasCurrent = Expect<Equal<BenefitCompanyDetail, BenefitCompanyDetailV3>>
    type _TrustLabelStillExact = Expect<Equal<BenefitDirectoryTrustLabel, '공식 확인' | '사용자 제보'>>

    const checked: [
      _SearchExact, _PageExact, _SourceExact, _PublicationExact, _DetailExact, _DetailOperatorItem,
      _Authority, _SourceKind, _Limitation, _V2Preserved, _V2PublicationsPreserved,
      _V2ClaimsPreserved, _RepositoryAliasCurrent, _TrustLabelStillExact,
    ] = [true, true, true, true, true, true, true, true, true, true, true, true, true, true]
    expect(checked).toEqual(Array.from({ length: 14 }, () => true))
  })

  it('pins the preserved v1 opaque cursor to the production decoder, including whitespace', () => {
    const wireItem = {
      company_id: 'KR-CRN-1101111111111', display_name: '가나다 공식', identity_label: '법인',
      industry: 'software', size_label: '대기업', region: '서울', summary: '공식 기업',
      benefit_count: 1, official_count: 1, community_count: 0, categories: ['health'],
    }

    const page = decodeBenefitDirectoryPage({
      items: [wireItem], has_more: true, next_cursor: ' \t ', total: 2,
    }, { pageSize: 1 })
    expect(page.hasMore).toBe(true)
    expect(page.nextCursor).toBe(' \t ')

    const contract = readContract()
    expect(contract.shared.legacy_opaque_cursor_v1).toEqual({
      type: 'string', opaque: true, length_unit: 'javascript_array_from_elements',
      min_elements: 1, max_elements: 500, max_utf8_bytes: 2000,
      trimming_required: false, unpaired_utf16_surrogates: 'accepted',
    })
    expect(contract.search.page.fields.next_cursor).toEqual({
      ...nullable, type: ['string', 'null'], rule_when_string: 'shared.legacy_opaque_cursor_v1',
    })
  })

  it('pins preserved v1/v2 bounded text to production acceptance of an unpaired surrogate', () => {
    const displayName = '\uD800legacy'
    const wire = {
      company: {
        company_id: 'KR-CRN-1101111111111', display_name: displayName, identity_label: '법인',
        industry: null, size_label: '대기업', region: null, summary: null,
      },
      publications: [], claims: [],
    }

    expect(decodeBenefitCompanyDetailV2(wire, wire.company.company_id).company.displayName).toBe(displayName)

    const contract = readContract()
    expect(contract.shared.legacy_bounded_wire_text_v1_v2).toEqual({
      type: 'string', length_unit: 'javascript_array_from_elements', min_elements: 1,
      trimming_required: true, utf8_byte_bound: null, unpaired_utf16_surrogates: 'accepted',
    })
    expect(contract.detail.company.fields.display_name).toEqual({
      ...required, rule: 'shared.legacy_bounded_wire_text_v1_v2', max_elements: 200,
    })
  })

  it('pins preserved v2 claim timestamps to production acceptance without a future cutoff', () => {
    const companyId = 'KR-CRN-1101111111111'
    const wire = {
      company: {
        company_id: companyId, display_name: '가나다 공식', identity_label: '법인',
        industry: null, size_label: '대기업', region: null, summary: null,
      },
      publications: [],
      claims: [{
        claim_id: 'b2000000-0000-0000-0000-000000000001', category_id: 'health', category_name: '건강',
        title: '건강 지원', description: '건강 지원 설명', eligibility_text: null, condition_text: null,
        status_code: 'community_confirmed', status_label: '커뮤니티 확인', nickname: '빵친구',
        submitted_at: '9999-01-01T00:00:00Z', observed_on: '2026-11-21',
        confirm_count: 3, dispute_count: 0, last_confirmation_at: '9999-01-02T00:00:00Z',
      }],
    }

    const claim = decodeBenefitCompanyDetailV2(wire, companyId).claims[0]
    expect(claim.submittedAt).toBe('9999-01-01T00:00:00Z')
    expect(claim.lastConfirmationAt).toBe('9999-01-02T00:00:00Z')

    const contract = readContract()
    expect(contract.shared.legacy_postgres_timestamp_v2.future_skew_seconds).toBeNull()
    expect(contract.shared.operator_postgres_timestamp_v3.future_skew_seconds).toBe(300)
    expect(contract.detail.claim.fields.submitted_at.rule).toBe('shared.legacy_postgres_timestamp_v2')
    expect(contract.detail.claim.fields.last_confirmation_at.rule_when_string).toBe('shared.legacy_postgres_timestamp_v2')
    expect(contract.detail.operator_publication.fields.reviewed_at.rule).toBe('shared.operator_postgres_timestamp_v3')
    expect(contract.detail.source.fields.checked_at.rule).toBe('shared.operator_postgres_timestamp_v3')
  })
})
