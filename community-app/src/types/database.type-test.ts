import type { Database, Tables, TablesInsert, TablesUpdate } from './database'

type Equal<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends
  (<Value>() => Value extends Right ? 1 : 2)
    ? true
    : false

type Expect<Value extends true> = Value

type ProfileRow = Tables<'profiles'>
type ProfileInsert = TablesInsert<'profiles'>
type ProfileUpdate = TablesUpdate<'profiles'>

type ProfileRowHasNullableGithubId = Expect<Equal<ProfileRow['github_user_id'], number | null>>
type ProfileInsertMayOmitOrNullGithubId = Expect<Equal<ProfileInsert['github_user_id'], number | null | undefined>>
type ProfileUpdateMayNullGithubId = Expect<Equal<ProfileUpdate['github_user_id'], number | null | undefined>>
type ProfileRowHasNullableMetadataProvider = Expect<Equal<ProfileRow['metadata_provider'], string | null>>
type ProfileInsertMayOmitOrNullMetadataProvider = Expect<Equal<ProfileInsert['metadata_provider'], string | null | undefined>>
type ProfileUpdateMayNullMetadataProvider = Expect<Equal<ProfileUpdate['metadata_provider'], string | null | undefined>>

type SearchBenefitCompaniesArgs = Database['public']['Functions']['search_benefit_companies_v1']['Args']
type SearchBenefitCompaniesArgsExact = Expect<Equal<SearchBenefitCompaniesArgs, {
  p_categories?: ('leave' | 'family' | 'health' | 'growth' | 'housing' | 'commute' | 'remote' | 'retirement' | 'meals' | 'inclusion')[] | null
  p_cursor?: string | null
  p_has_benefits_only?: boolean
  p_industry?: string | null
  p_page_size?: number
  p_query?: string | null
  p_region?: string | null
  p_size?: 'large' | 'medium' | 'small' | 'large_affiliate' | 'unclassified' | null
}>>
type SearchBenefitCompaniesExplicitNulls = Expect<Equal<{
  [Key in keyof SearchBenefitCompaniesArgs]-?: null extends SearchBenefitCompaniesArgs[Key] ? Key : never
}[keyof SearchBenefitCompaniesArgs], 'p_categories' | 'p_cursor' | 'p_industry' | 'p_query' | 'p_region' | 'p_size'>>

export type ProfileTypeAssertions = [
  SearchBenefitCompaniesArgsExact, SearchBenefitCompaniesExplicitNulls,
  ProfileRowHasNullableGithubId,
  ProfileInsertMayOmitOrNullGithubId,
  ProfileUpdateMayNullGithubId,
  ProfileRowHasNullableMetadataProvider,
  ProfileInsertMayOmitOrNullMetadataProvider,
  ProfileUpdateMayNullMetadataProvider,
]
