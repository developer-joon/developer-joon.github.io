import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type {
  BenefitCompanyDetailV2,
  BenefitCompanyDetailV3,
  BenefitDirectoryOperatorAuthority,
  BenefitDirectoryOperatorLimitationCode,
  BenefitDirectoryOperatorPublicationV3,
  BenefitDirectoryOperatorSourceKind,
  BenefitDirectoryOperatorSourceV3,
  BenefitDirectoryPageV3,
  BenefitDirectorySearchItem,
  BenefitDirectorySearchItemV3,
} from './benefitDirectory'

type Equal<Left, Right> =
  (<Type>() => Type extends Left ? 1 : 2) extends
  (<Type>() => Type extends Right ? 1 : 2) ? true : false
type Expect<Value extends true> = Value

const fixturePath = resolve(process.cwd(), 'src/data/fixtures/benefit-directory-v3-contract.json')

describe('benefit directory v3 public contract', () => {
  it('ships the canonical machine-readable contract with every frozen boundary', () => {
    expect(existsSync(fixturePath), 'missing benefit directory v3 contract fixture').toBe(true)
    const contract = JSON.parse(readFileSync(fixturePath, 'utf8'))

    expect(Object.keys(contract).sort()).toEqual([
      'detail', 'forbidden_public_fields', 'search', 'shared', 'version',
    ])
    expect(contract.version).toBe(3)
    expect(contract.shared).toEqual({
      categories: ['leave', 'family', 'health', 'growth', 'housing', 'commute', 'remote', 'retirement', 'meals', 'inclusion'],
      nonnegative_safe_integer: { finite: true, integer: true, minimum: 0, maximum: 9007199254740991 },
      arrays: { dense: true },
      object_fields: { required: true, nullable: 'only when the field type explicitly includes null' },
      timestamp: {
        format: 'canonical_postgres_rfc3339',
        finite: true,
        chronology: 'observed_at <= checked_at <= reviewed_at where fields coexist',
        historical_values: 'allowed_with_limitation_code',
        freshness_cutoff: null,
        future_rule: 'reject timestamps beyond the documented small clock skew',
        future_skew_implementation: 'task_2',
      },
    })

    expect(contract.search.page).toEqual({
      exact_keys: ['items', 'has_more', 'next_cursor', 'total'],
      fields: {
        items: { type: 'array', dense: true, item: 'search.item' },
        has_more: { type: 'boolean' },
        next_cursor: { type: ['string', 'null'] },
        total: { rule: 'shared.nonnegative_safe_integer' },
      },
    })
    expect(contract.search.item.exact_keys).toEqual([
      'company_id', 'display_name', 'identity_label', 'industry', 'size_label', 'region', 'summary',
      'benefit_count', 'official_count', 'community_count', 'categories',
      'official_source_reviewed_count', 'operator_reviewed_count', 'total_public_benefit_count', 'public_benefit_categories',
    ])
    expect(contract.search.item.existing_v1_keys).toEqual([
      'company_id', 'display_name', 'identity_label', 'industry', 'size_label', 'region', 'summary',
      'benefit_count', 'official_count', 'community_count', 'categories',
    ])
    expect(contract.search.item.fields).toMatchObject({
      benefit_count: { rule: 'shared.nonnegative_safe_integer', semantics: 'active benefit_publications only' },
      official_count: { rule: 'shared.nonnegative_safe_integer', semantics: 'active benefit_publications only' },
      community_count: { rule: 'shared.nonnegative_safe_integer', semantics: 'active benefit_publications only' },
      categories: { semantics: 'legacy active benefit_publications only', sorted: true, unique: true },
      official_source_reviewed_count: { rule: 'shared.nonnegative_safe_integer' },
      operator_reviewed_count: { rule: 'shared.nonnegative_safe_integer' },
      total_public_benefit_count: { rule: 'shared.nonnegative_safe_integer' },
      public_benefit_categories: { sorted: true, unique: true, union_of_all_four_tiers: true },
    })
    expect(contract.search.item.invariants).toEqual([
      'benefit_count = official_count + community_count',
      'total_public_benefit_count = official_count + community_count + official_source_reviewed_count + operator_reviewed_count',
      'categories.length <= benefit_count',
      'public_benefit_categories.length <= total_public_benefit_count',
      '(benefit_count = 0) iff (categories is empty)',
      '(total_public_benefit_count = 0) iff (public_benefit_categories is empty)',
    ])

    expect(contract.detail.exact_keys).toEqual(['company', 'publications', 'claims', 'operator_publications'])
    expect(contract.detail.preserved_contracts).toEqual({ company: 'v2', publications: 'v2', claims: 'v2' })
    expect(contract.detail.operator_publications).toMatchObject({
      type: 'array', dense: true, max_items: 200,
      order: ['category_id', 'title', 'publication_id'],
      unique_by: 'publication_id',
    })
    expect(contract.detail.operator_publication.exact_keys).toEqual([
      'publication_id', 'category_id', 'title', 'description', 'eligibility_text', 'condition_text',
      'authority', 'revision', 'observed_at', 'reviewed_at', 'limitation_codes', 'sources',
    ])
    expect(contract.detail.operator_publication.fields).toEqual({
      publication_id: { format: 'canonical_uuid' },
      category_id: { enum_ref: 'shared.categories' },
      title: { type: 'string', min_chars: 1, max_chars: 200, max_bytes: 800 },
      description: { type: 'string', min_chars: 1, max_chars: 5000, max_bytes: 20000 },
      eligibility_text: { type: ['string', 'null'], min_chars_when_string: 1, max_chars: 2000, max_bytes: 8000 },
      condition_text: { type: ['string', 'null'], min_chars_when_string: 1, max_chars: 2000, max_bytes: 8000 },
      authority: { enum: ['official_source_reviewed', 'operator_reviewed'] },
      revision: { rule: 'shared.nonnegative_safe_integer' },
      observed_at: { type: ['string', 'null'], rule_when_string: 'shared.timestamp' },
      reviewed_at: { type: 'string', rule: 'shared.timestamp' },
      limitation_codes: {
        type: 'array', dense: true, sorted: true, unique: true, max_items: 8,
        enum: ['currentness_unknown', 'historical', 'bounded_scope', 'group_scope', 'conflict_disclosed', 'source_unavailable'],
      },
      sources: { type: 'array', dense: true, min_items: 1, max_items: 8, sorted_by: 'source_id', unique_by: 'source_id' },
    })
    expect(contract.detail.source.exact_keys).toEqual([
      'source_id', 'source_kind', 'title', 'url', 'observed_at', 'checked_at',
    ])
    expect(contract.detail.source.fields).toEqual({
      source_id: { type: 'string', min_chars: 1, max_chars: 200, max_bytes: 800 },
      source_kind: { enum: ['company_owned', 'public_agency', 'third_party_public'] },
      title: { type: 'string', min_chars: 1, max_chars: 300, max_bytes: 1200 },
      url: { type: 'string', scheme: 'https', credentials: 'forbidden', max_chars: 2048, max_bytes: 8192 },
      observed_at: { type: ['string', 'null'], rule_when_string: 'shared.timestamp' },
      checked_at: { type: 'string', rule: 'shared.timestamp' },
    })
    expect(contract.forbidden_public_fields).toEqual([
      'quote', 'body', 'private_origin', 'private_path', 'source_digest', 'candidate_digest', 'reviewer_identity', 'provenance',
    ])
  })

  it('keeps v1/v2 types frozen and exposes exact explicit v3 projections', () => {
    type SearchV3Keys = keyof BenefitDirectorySearchItem
      | 'officialSourceReviewedCount' | 'operatorReviewedCount'
      | 'totalPublicBenefitCount' | 'publicBenefitCategories'
    type OperatorPublicationKeys =
      | 'publicationId' | 'categoryId' | 'title' | 'description' | 'eligibilityText' | 'conditionText'
      | 'authority' | 'revision' | 'observedAt' | 'reviewedAt' | 'limitationCodes' | 'sources'
    type OperatorSourceKeys = 'sourceId' | 'sourceKind' | 'title' | 'url' | 'observedAt' | 'checkedAt'

    type _SearchKeys = Expect<Equal<keyof BenefitDirectorySearchItemV3, SearchV3Keys>>
    type _PageItem = Expect<Equal<BenefitDirectoryPageV3['items'][number], BenefitDirectorySearchItemV3>>
    type _PublicationKeys = Expect<Equal<keyof BenefitDirectoryOperatorPublicationV3, OperatorPublicationKeys>>
    type _SourceKeys = Expect<Equal<keyof BenefitDirectoryOperatorSourceV3, OperatorSourceKeys>>
    type _SourceItem = Expect<Equal<BenefitDirectoryOperatorPublicationV3['sources'][number], BenefitDirectoryOperatorSourceV3>>
    type _Authority = Expect<Equal<BenefitDirectoryOperatorAuthority, 'official_source_reviewed' | 'operator_reviewed'>>
    type _SourceKind = Expect<Equal<BenefitDirectoryOperatorSourceKind, 'company_owned' | 'public_agency' | 'third_party_public'>>
    type _Limitation = Expect<Equal<BenefitDirectoryOperatorLimitationCode,
      'currentness_unknown' | 'historical' | 'bounded_scope' | 'group_scope' | 'conflict_disclosed' | 'source_unavailable'>>
    type _DetailKeys = Expect<Equal<keyof BenefitCompanyDetailV3, keyof BenefitCompanyDetailV2 | 'operatorPublications'>>
    type _V2Preserved = Expect<Equal<BenefitCompanyDetailV3['publications'], BenefitCompanyDetailV2['publications']>>
    type _ClaimsPreserved = Expect<Equal<BenefitCompanyDetailV3['claims'], BenefitCompanyDetailV2['claims']>>

    const checked: [
      _SearchKeys, _PageItem, _PublicationKeys, _SourceKeys, _SourceItem, _Authority, _SourceKind, _Limitation,
      _DetailKeys, _V2Preserved, _ClaimsPreserved,
    ] = [true, true, true, true, true, true, true, true, true, true, true]
    expect(checked.every(Boolean)).toBe(true)
  })
})
