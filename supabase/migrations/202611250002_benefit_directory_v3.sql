-- Private exact company aliases and the shared v3 candidate relation.
begin;

create function private.normalize_benefit_company_alias(p_value text)
returns text
language plpgsql
immutable strict
set search_path=''
as $$
declare
  v_normalized text;
begin
  if pg_catalog.char_length(p_value)>200 or pg_catalog.octet_length(p_value)>800 then
    raise exception 'invalid company alias' using errcode='22023';
  end if;

  -- PostgreSQL text has already passed the database encoding boundary. Only
  -- ASCII case, edge legal markers, and explicitly enumerated ASCII whitespace
  -- are changed here; all non-ASCII scalar values remain untouched.
  v_normalized:=pg_catalog.translate(
    p_value,
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    'abcdefghijklmnopqrstuvwxyz'
  );
  v_normalized:=pg_catalog.regexp_replace(
    v_normalized,
    E'^[ \\t\\n\\v\\f\\r]*(\\(주\\)|㈜|주식회사)[ \\t\\n\\v\\f\\r]*',
    ''
  );
  v_normalized:=pg_catalog.regexp_replace(
    v_normalized,
    E'[ \\t\\n\\v\\f\\r]*(\\(주\\)|㈜|주식회사)[ \\t\\n\\v\\f\\r]*$',
    ''
  );
  v_normalized:=pg_catalog.regexp_replace(v_normalized,E'[ \\t\\n\\v\\f\\r]+',' ','g');
  v_normalized:=pg_catalog.btrim(v_normalized,' ');

  if pg_catalog.char_length(v_normalized) not between 1 and 200
     or pg_catalog.octet_length(v_normalized)>800 then
    raise exception 'invalid company alias' using errcode='22023';
  end if;
  return v_normalized;
end
$$;

create table private.benefit_company_aliases (
  alias_id uuid primary key default gen_random_uuid(),
  company_id text not null references public.benefit_companies(company_id) on delete restrict,
  display_alias text not null,
  normalized_alias text not null,
  source text not null,
  audit jsonb not null,
  is_active boolean not null default true,
  activated_at timestamptz not null default pg_catalog.statement_timestamp(),
  deactivated_at timestamptz,
  created_at timestamptz not null default pg_catalog.statement_timestamp(),
  constraint benefit_company_aliases_display_check check (
    pg_catalog.char_length(display_alias) between 1 and 200
    and pg_catalog.octet_length(display_alias)<=800
    and display_alias=pg_catalog.btrim(display_alias,E' \\t\\n\\v\\f\\r')
  ),
  constraint benefit_company_aliases_normalized_check check (
    normalized_alias=private.normalize_benefit_company_alias(display_alias)
  ),
  constraint benefit_company_aliases_source_check check (
    pg_catalog.char_length(source) between 1 and 100
    and pg_catalog.octet_length(source)<=400
    and source=pg_catalog.btrim(source)
  ),
  constraint benefit_company_aliases_audit_check check (pg_catalog.jsonb_typeof(audit)='object'),
  constraint benefit_company_aliases_state_check check (
    (is_active and deactivated_at is null)
    or (not is_active and deactivated_at is not null and deactivated_at>=activated_at)
  ),
  constraint benefit_company_aliases_created_check check (activated_at>=created_at)
);

create unique index benefit_company_aliases_active_normalized_uidx
  on private.benefit_company_aliases(normalized_alias)
  where is_active;
create index benefit_company_aliases_company_idx
  on private.benefit_company_aliases(company_id,alias_id);

alter table private.benefit_company_aliases owner to postgres;
alter table private.benefit_company_aliases enable row level security;
revoke all on table private.benefit_company_aliases from public,anon,authenticated,service_role;

-- Audit and lifecycle state remain mutable, but the structural tuple that binds
-- each deterministic migration ID to its approved owner cannot be inserted under
-- a foreign tuple, rewritten, or deleted. Alias history is never truncatable.
-- This is deliberately scoped to the three migration IDs so unrelated operator
-- aliases retain their existing lifecycle.
create function private.protect_cj_enm_benefit_company_alias_ownership()
returns trigger
language plpgsql
set search_path=''
as $$
begin
  if tg_op='TRUNCATE' then
    raise exception 'company alias history truncation prohibited' using errcode='23514';
  end if;

  if tg_op='INSERT' and new.alias_id in (
       'a8000000-0000-4000-8000-000000000001'::uuid,
       'a8000000-0000-4000-8000-000000000002'::uuid,
       'a8000000-0000-4000-8000-000000000003'::uuid
     ) and (new.alias_id,new.company_id,new.display_alias,new.normalized_alias,new.source)
         not in (
           ('a8000000-0000-4000-8000-000000000001'::uuid,'KR-CRN-1101111109134','CJ ENM','cj enm','operator-reviewed-benefits-v1'),
           ('a8000000-0000-4000-8000-000000000002'::uuid,'KR-CRN-1101111109134','CJENM','cjenm','operator-reviewed-benefits-v1'),
           ('a8000000-0000-4000-8000-000000000003'::uuid,'KR-CRN-1101111109134','씨제이 ENM','씨제이 enm','operator-reviewed-benefits-v1')
         ) then
    raise exception 'company alias ownership conflict' using errcode='23514';
  end if;

  if tg_op='DELETE' and old.alias_id in (
       'a8000000-0000-4000-8000-000000000001'::uuid,
       'a8000000-0000-4000-8000-000000000002'::uuid,
       'a8000000-0000-4000-8000-000000000003'::uuid
     ) then
    raise exception 'company alias ownership conflict' using errcode='23514';
  end if;

  if tg_op='UPDATE' and old.alias_id in (
       'a8000000-0000-4000-8000-000000000001'::uuid,
       'a8000000-0000-4000-8000-000000000002'::uuid,
       'a8000000-0000-4000-8000-000000000003'::uuid
     )
     and (new.alias_id,new.company_id,new.display_alias,new.normalized_alias,new.source)
         is distinct from
         (old.alias_id,old.company_id,old.display_alias,old.normalized_alias,old.source) then
    raise exception 'company alias ownership conflict' using errcode='23514';
  end if;

  if tg_op='UPDATE' and new.alias_id in (
       'a8000000-0000-4000-8000-000000000001'::uuid,
       'a8000000-0000-4000-8000-000000000002'::uuid,
       'a8000000-0000-4000-8000-000000000003'::uuid
     ) and old.alias_id is distinct from new.alias_id then
    raise exception 'company alias ownership conflict' using errcode='23514';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end
$$;

create trigger benefit_company_aliases_protect_cj_enm_ownership
  before insert or delete or update of alias_id,company_id,display_alias,normalized_alias,source
  on private.benefit_company_aliases
  for each row
  execute function private.protect_cj_enm_benefit_company_alias_ownership();

create trigger benefit_company_aliases_reject_truncate
  before truncate on private.benefit_company_aliases
  for each statement
  execute function private.protect_cj_enm_benefit_company_alias_ownership();

-- The canonical corpus is imported after migrations in some environments. Keep
-- the three migration-owned rows aligned with the exact canonical identity state:
-- drift retires them in place and exact restoration reactivates the same IDs.
-- The company write and all alias state changes share one statement transaction;
-- active-alias uniqueness therefore makes restoration collisions fail closed.
create function private.seed_cj_enm_benefit_company_aliases()
returns void
language plpgsql
set search_path=''
as $$
declare
  v_expected integer;
begin
  if not exists(
    select 1 from public.benefit_companies
    where company_id='KR-CRN-1101111109134'
      and identity_class='legal_corporation'
      and display_name='(주)씨제이이엔엠'
      and normalized_name='(주)씨제이이엔엠'
      and search_name='씨제이이엔엠'
  ) then
    update private.benefit_company_aliases
    set is_active=false,
        deactivated_at=pg_catalog.statement_timestamp()
    where is_active
      and (alias_id,company_id,display_alias,normalized_alias,source) in (
        ('a8000000-0000-4000-8000-000000000001'::uuid,'KR-CRN-1101111109134','CJ ENM','cj enm','operator-reviewed-benefits-v1'),
        ('a8000000-0000-4000-8000-000000000002'::uuid,'KR-CRN-1101111109134','CJENM','cjenm','operator-reviewed-benefits-v1'),
        ('a8000000-0000-4000-8000-000000000003'::uuid,'KR-CRN-1101111109134','씨제이 ENM','씨제이 enm','operator-reviewed-benefits-v1')
      );
    return;
  end if;

  begin
    insert into private.benefit_company_aliases(
      alias_id,company_id,display_alias,normalized_alias,source,audit,is_active,activated_at,created_at
    ) values
    ('a8000000-0000-4000-8000-000000000001','KR-CRN-1101111109134','CJ ENM','cj enm',
     'operator-reviewed-benefits-v1','{"contract":"benefit-company-alias-v1","reason":"approved exact brand alias"}',true,'2026-11-25 00:00:00+00','2026-11-25 00:00:00+00'),
    ('a8000000-0000-4000-8000-000000000002','KR-CRN-1101111109134','CJENM','cjenm',
     'operator-reviewed-benefits-v1','{"contract":"benefit-company-alias-v1","reason":"approved exact brand alias"}',true,'2026-11-25 00:00:00+00','2026-11-25 00:00:00+00'),
    ('a8000000-0000-4000-8000-000000000003','KR-CRN-1101111109134','씨제이 ENM','씨제이 enm',
     'operator-reviewed-benefits-v1','{"contract":"benefit-company-alias-v1","reason":"approved exact brand alias"}',true,'2026-11-25 00:00:00+00','2026-11-25 00:00:00+00')
  on conflict (alias_id) do update
    set is_active=true,
        deactivated_at=null
    where benefit_company_aliases.company_id=excluded.company_id
      and benefit_company_aliases.display_alias=excluded.display_alias
      and benefit_company_aliases.normalized_alias=excluded.normalized_alias
      and benefit_company_aliases.source=excluded.source;

  select pg_catalog.count(*) into v_expected
  from private.benefit_company_aliases
  where (alias_id,company_id,display_alias,normalized_alias,source,is_active) in (
    ('a8000000-0000-4000-8000-000000000001'::uuid,'KR-CRN-1101111109134','CJ ENM','cj enm','operator-reviewed-benefits-v1',true),
    ('a8000000-0000-4000-8000-000000000002'::uuid,'KR-CRN-1101111109134','CJENM','cjenm','operator-reviewed-benefits-v1',true),
    ('a8000000-0000-4000-8000-000000000003'::uuid,'KR-CRN-1101111109134','씨제이 ENM','씨제이 enm','operator-reviewed-benefits-v1',true)
  );
    if v_expected<>3 then
      raise exception 'company alias state conflict' using errcode='23505';
    end if;
  exception when unique_violation then
    raise exception 'company alias state conflict' using errcode='23505';
  end;
end
$$;

create function private.seed_cj_enm_benefit_company_aliases_after_company_insert()
returns trigger
language plpgsql
set search_path=''
as $$
begin
  perform private.seed_cj_enm_benefit_company_aliases();
  return null;
end
$$;

create trigger benefit_companies_seed_cj_enm_aliases
  after insert or update of company_id,identity_class,display_name,normalized_name on public.benefit_companies
  for each row
  when (new.company_id='KR-CRN-1101111109134')
  execute function private.seed_cj_enm_benefit_company_aliases_after_company_insert();

select private.seed_cj_enm_benefit_company_aliases();

-- Task 9 consumes this exact relation before canonical ordering, cursoring,
-- totals, or aggregate hydration. Canonical prefixes retain the existing stored
-- search-key semantics; aliases are whole-value equality after pinned v3
-- normalization. UNION ALL plus the anti-overlap predicate deduplicates canonical
-- IDs before downstream work. At the approved production cardinality (three
-- aliases), PostgreSQL rationally prefers a three-row sequential scan. The stable
-- bounded-candidate contract is more important than that negligible local cost,
-- so this private helper alone disables sequential scans while planning. A
-- function SET clause also prevents SQL inlining and restores the caller's setting
-- automatically on return; no session/global planner state is changed.
create function private.match_benefit_company_ids(p_query text)
returns table(company_id text)
language sql
stable strict
set search_path=''
set enable_seqscan=off
as $$
  select company.company_id
  from public.benefit_companies company
  where company.is_searchable
    and pg_catalog.starts_with(
        company.search_name,
        private.normalize_benefit_company_search(p_query)
    )
  union all
  select alias.company_id
  from private.benefit_company_aliases alias
  join public.benefit_companies company
    on company.company_id=alias.company_id
  where alias.is_active
    and alias.normalized_alias=private.normalize_benefit_company_alias(p_query)
    and company.is_searchable
    and not pg_catalog.starts_with(
        company.search_name,
        private.normalize_benefit_company_search(p_query)
    )
$$;

-- Task 8's shared matcher must retain its exact canonical-plus-alias contract.
-- Task 9 needs the alias branch independently so its canonical prefix can remain
-- inlinable and indexable. This exact-alias helper is intentionally non-inlined:
-- at the approved three-row alias cardinality the local planner setting preserves
-- the active-normalized lookup-index path without changing caller/session state.
create function private.match_benefit_company_alias_ids(p_query text)
returns table(company_id text)
language sql
stable strict
rows 1
set search_path=''
set enable_seqscan=off
as $$
  select alias.company_id
  from private.benefit_company_aliases alias
  join public.benefit_companies company on company.company_id=alias.company_id
  where alias.is_active
    and alias.normalized_alias=private.normalize_benefit_company_alias(p_query)
    and company.is_searchable
$$;

-- Null-query browsing uses a separate simple relation so an outer page limit can
-- be satisfied directly from the canonical ordering index.
create function private.benefit_company_v3_browse_candidates(
  p_categories text[],
  p_industry text,
  p_size text,
  p_region text,
  p_has_benefits_only boolean
) returns table(company_id text,normalized_name text)
language sql stable
as $$
  select company.company_id,company.normalized_name
  from public.benefit_companies company
  where company.is_searchable
    and (p_industry is null or company.industry=p_industry)
    and (p_size is null or company.size_class=p_size)
    and (p_region is null or company.region=p_region)
    and (p_categories is null
      or exists(select 1 from public.benefit_publications legacy
        where legacy.company_id=company.company_id and legacy.status='active' and legacy.category_id=any(p_categories))
      or exists(select 1 from public.benefit_operator_publications operator_publication
        where operator_publication.company_id=company.company_id and operator_publication.status='active' and operator_publication.category_id=any(p_categories)))
    and (not p_has_benefits_only
      or exists(select 1 from public.benefit_publications legacy
        where legacy.company_id=company.company_id and legacy.status='active')
      or exists(select 1 from public.benefit_operator_publications operator_publication
        where operator_publication.company_id=company.company_id and operator_publication.status='active'))
$$;

-- Non-null search totals and cursor pages consume this same relation. For a non-null
-- query, canonical-prefix and exact-alias IDs are obtained first, deduplicated,
-- and only then joined to/filter the bounded company set. The null browse branch
-- is handled by the ordered relation above. This function stays SQL/inlinable so
-- production-shaped EXPLAIN ANALYZE tests observe real scan cardinality.
create function private.benefit_company_v3_candidates(
  p_query text,
  p_categories text[],
  p_industry text,
  p_size text,
  p_region text,
  p_has_benefits_only boolean
) returns table(company_id text,normalized_name text)
language sql stable
as $$
  with matched_ids as materialized (
    select company.company_id
    from public.benefit_companies company
    where p_query is not null
      and company.is_searchable
      and pg_catalog.starts_with(
        company.search_name,
        private.normalize_benefit_company_search(p_query)
      )
    union
    select alias.company_id
    from private.match_benefit_company_alias_ids(p_query) alias
    where p_query is not null
  )
  select company.company_id,company.normalized_name
  from matched_ids matched
  join public.benefit_companies company on matched.company_id=company.company_id
  where company.is_searchable
    and (p_industry is null or company.industry=p_industry)
    and (p_size is null or company.size_class=p_size)
    and (p_region is null or company.region=p_region)
    and (p_categories is null
      or exists(select 1 from public.benefit_publications legacy
        where legacy.company_id=company.company_id and legacy.status='active' and legacy.category_id=any(p_categories))
      or exists(select 1 from public.benefit_operator_publications operator_publication
        where operator_publication.company_id=company.company_id and operator_publication.status='active' and operator_publication.category_id=any(p_categories)))
    and (not p_has_benefits_only
      or exists(select 1 from public.benefit_publications legacy
        where legacy.company_id=company.company_id and legacy.status='active')
      or exists(select 1 from public.benefit_operator_publications operator_publication
        where operator_publication.company_id=company.company_id and operator_publication.status='active'))
$$;

-- This is the migration-owned binding for the exact raw bytes of
-- community-app/src/data/fixtures/benefit-directory-v3-contract.json.
create function private.benefit_directory_v3_contract_sha256()
returns text
language sql immutable
set search_path=''
as $$
  select 'aef46957108cc3fc43104623dcc2636c78c20f99a0f00bdfd6dab5db10c73626'::text;
$$;

alter function private.normalize_benefit_company_alias(text) owner to postgres;
alter function private.protect_cj_enm_benefit_company_alias_ownership() owner to postgres;
alter function private.seed_cj_enm_benefit_company_aliases() owner to postgres;
alter function private.seed_cj_enm_benefit_company_aliases_after_company_insert() owner to postgres;
alter function private.match_benefit_company_ids(text) owner to postgres;
alter function private.match_benefit_company_alias_ids(text) owner to postgres;
alter function private.benefit_company_v3_browse_candidates(text[],text,text,text,boolean) owner to postgres;
alter function private.benefit_company_v3_candidates(text,text[],text,text,text,boolean) owner to postgres;
alter function private.benefit_directory_v3_contract_sha256() owner to postgres;
revoke all on function private.normalize_benefit_company_alias(text) from public,anon,authenticated,service_role;
revoke all on function private.protect_cj_enm_benefit_company_alias_ownership() from public,anon,authenticated,service_role;
revoke all on function private.seed_cj_enm_benefit_company_aliases() from public,anon,authenticated,service_role;
revoke all on function private.seed_cj_enm_benefit_company_aliases_after_company_insert() from public,anon,authenticated,service_role;
revoke all on function private.match_benefit_company_ids(text) from public,anon,authenticated,service_role;
revoke all on function private.match_benefit_company_alias_ids(text) from public,anon,authenticated,service_role;
revoke all on function private.benefit_company_v3_browse_candidates(text[],text,text,text,boolean) from public,anon,authenticated,service_role;
revoke all on function private.benefit_company_v3_candidates(text,text[],text,text,text,boolean) from public,anon,authenticated,service_role;
revoke all on function private.benefit_directory_v3_contract_sha256() from public,anon,authenticated,service_role;

-- V3 keeps the v1 signature and validation surface, but uses the shared
-- canonical/alias matcher and hydrates only the bounded page with four-tier
-- public aggregates. Exact total and page predicates intentionally remain the
-- same logical relation without materializing all matched rows for hydration.
create function public.search_benefit_companies_v3(
  p_query text default null,
  p_categories text[] default null,
  p_industry text default null,
  p_size text default null,
  p_region text default null,
  p_has_benefits_only boolean default false,
  p_page_size integer default 20,
  p_cursor text default null
) returns jsonb
language plpgsql stable security definer
set search_path=''
set plan_cache_mode='force_custom_plan'
as $$
declare
  v_query text;
  v_categories text[];
  v_industry text;
  v_region text;
  v_cursor jsonb;
  v_cursor_name text;
  v_cursor_company text;
  v_items jsonb;
  v_has_more boolean;
  v_next_cursor text;
  v_total bigint;
begin
  if p_page_size is null or p_page_size not between 1 and 50 then
    raise exception 'invalid page size' using errcode='22023';
  end if;
  if p_has_benefits_only is null then
    raise exception 'invalid has benefits filter' using errcode='22023';
  end if;
  if p_query is not null and (pg_catalog.char_length(p_query)>200 or pg_catalog.octet_length(p_query)>800) then
    raise exception 'invalid query' using errcode='22023';
  end if;
  v_query:=pg_catalog.btrim(p_query);
  if v_query='' then v_query:=null; end if;

  if p_categories is not null then
    if pg_catalog.cardinality(p_categories) not between 1 and 10
       or exists(select 1 from pg_catalog.unnest(p_categories) c where c is null) then
      raise exception 'invalid category' using errcode='22023';
    end if;
    if exists(select 1 from pg_catalog.unnest(p_categories) c where pg_catalog.char_length(c)>32 or pg_catalog.octet_length(c)>128) then
      raise exception 'invalid category length' using errcode='22023';
    end if;
    if exists(select 1 from pg_catalog.unnest(p_categories) c where c not in ('leave','family','health','growth','housing','commute','remote','retirement','meals','inclusion')) then
      raise exception 'invalid category' using errcode='22023';
    end if;
    select pg_catalog.array_agg(distinct c order by c) into v_categories from pg_catalog.unnest(p_categories) c;
  end if;
  if p_industry is not null then
    if pg_catalog.char_length(p_industry)>100 or pg_catalog.octet_length(p_industry)>400 or pg_catalog.btrim(p_industry)='' then
      raise exception 'invalid industry' using errcode='22023';
    end if;
  end if;
  v_industry:=pg_catalog.btrim(p_industry);
  if p_size is not null then
    if pg_catalog.char_length(p_size)>32 or pg_catalog.octet_length(p_size)>128 then
      raise exception 'invalid size length' using errcode='22023';
    end if;
    if p_size not in ('large','medium','small','large_affiliate','unclassified') then
      raise exception 'invalid size' using errcode='22023';
    end if;
  end if;
  if p_region is not null then
    if pg_catalog.char_length(p_region)>100 or pg_catalog.octet_length(p_region)>400 or pg_catalog.btrim(p_region)='' then
      raise exception 'invalid region' using errcode='22023';
    end if;
  end if;
  v_region:=pg_catalog.btrim(p_region);

  if p_cursor is not null then
    if pg_catalog.char_length(p_cursor)>500 or pg_catalog.octet_length(p_cursor)>2000 then
      raise exception 'invalid cursor' using errcode='22023';
    end if;
    begin v_cursor:=p_cursor::jsonb;
    exception when others then raise exception 'invalid cursor' using errcode='22023'; end;
    if pg_catalog.jsonb_typeof(v_cursor)<>'object'
       or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(v_cursor))<>2
       or not (v_cursor ? 'normalized_name' and v_cursor ? 'company_id')
       or pg_catalog.jsonb_typeof(v_cursor->'normalized_name')<>'string'
       or pg_catalog.jsonb_typeof(v_cursor->'company_id')<>'string' then
      raise exception 'invalid cursor' using errcode='22023';
    end if;
    v_cursor_name:=v_cursor->>'normalized_name';
    v_cursor_company:=v_cursor->>'company_id';
    if pg_catalog.char_length(v_cursor_name) not between 1 and 200
       or pg_catalog.octet_length(v_cursor_name)>800
       or pg_catalog.char_length(v_cursor_company)>64
       or pg_catalog.octet_length(v_cursor_company)>256
       or v_cursor_name<>pg_catalog.lower(pg_catalog.btrim(v_cursor_name))
       or not private.is_benefit_company_id(v_cursor_company) then
      raise exception 'invalid cursor' using errcode='22023';
    end if;
  end if;

  select pg_catalog.count(*) into v_total
  from (
    select matched.company_id from private.benefit_company_v3_browse_candidates(v_categories,v_industry,p_size,v_region,p_has_benefits_only) matched where v_query is null
    union all
    select matched.company_id from private.benefit_company_v3_candidates(v_query,v_categories,v_industry,p_size,v_region,p_has_benefits_only) matched where v_query is not null
  ) all_candidates;

  with candidates as materialized (
    select matched.company_id,matched.normalized_name from (
      (select browse.company_id,browse.normalized_name
       from private.benefit_company_v3_browse_candidates(v_categories,v_industry,p_size,v_region,p_has_benefits_only) browse
       where v_query is null and (v_cursor_name is null or (browse.normalized_name,browse.company_id)>(v_cursor_name,v_cursor_company))
       order by browse.normalized_name,browse.company_id limit p_page_size+1)
      union all
      (select searched.company_id,searched.normalized_name
       from private.benefit_company_v3_candidates(v_query,v_categories,v_industry,p_size,v_region,p_has_benefits_only) searched
       where v_query is not null and (v_cursor_name is null or (searched.normalized_name,searched.company_id)>(v_cursor_name,v_cursor_company))
       order by searched.normalized_name,searched.company_id limit p_page_size+1)
    ) matched
    order by matched.normalized_name,matched.company_id
    limit p_page_size+1
  ), page as materialized (
    select company_id,normalized_name from candidates order by normalized_name,company_id limit p_page_size
  ), legacy_aggregates as materialized (
    select bp.company_id,
      pg_catalog.count(*) benefit_count,
      pg_catalog.count(*) filter(where bp.trust_tier='official_verified') official_count,
      pg_catalog.count(*) filter(where bp.trust_tier='community_reviewed') community_count,
      pg_catalog.jsonb_agg(distinct bp.category_id order by bp.category_id) categories
    from page p join public.benefit_publications bp on bp.company_id=p.company_id and bp.status='active'
    group by bp.company_id
  ), operator_aggregates as materialized (
    select op.company_id,
      pg_catalog.count(*) filter(where op.authority='official_source_reviewed') official_source_reviewed_count,
      pg_catalog.count(*) filter(where op.authority='operator_reviewed') operator_reviewed_count
    from page p join public.benefit_operator_publications op on op.company_id=p.company_id and op.status='active'
    group by op.company_id
  ), public_categories as materialized (
    select represented.company_id,pg_catalog.jsonb_agg(represented.category_id order by represented.category_id collate "C") public_benefit_categories
    from (
      select distinct p.company_id,bp.category_id from page p join public.benefit_publications bp on bp.company_id=p.company_id and bp.status='active'
      union
      select distinct p.company_id,op.category_id from page p join public.benefit_operator_publications op on op.company_id=p.company_id and op.status='active'
    ) represented group by represented.company_id
  ), hydrated as (
    select p.normalized_name,p.company_id,pg_catalog.jsonb_build_object(
      'company_id',c.company_id,
      'display_name',c.display_name,
      'identity_label',case c.identity_class when 'legal_corporation' then '법인' when 'registered_business' then '등록 사업자' when 'recruitment_observation' then '채용 관찰 사업자' when 'group_affiliate' then '공시대상기업집단 소속 법인' end,
      'industry',c.industry,
      'size_label',case c.size_class when 'large' then '대기업' when 'medium' then '중견기업' when 'small' then '중소기업' when 'large_affiliate' then '대규모기업집단 소속' else '분류 미확인' end,
      'region',c.region,'summary',c.summary,
      'benefit_count',coalesce(l.benefit_count,0),
      'official_count',coalesce(l.official_count,0),
      'community_count',coalesce(l.community_count,0),
      'categories',coalesce(l.categories,'[]'::jsonb),
      'official_source_reviewed_count',coalesce(o.official_source_reviewed_count,0),
      'operator_reviewed_count',coalesce(o.operator_reviewed_count,0),
      'total_public_benefit_count',coalesce(l.official_count,0)+coalesce(l.community_count,0)+coalesce(o.official_source_reviewed_count,0)+coalesce(o.operator_reviewed_count,0),
      'public_benefit_categories',coalesce(pc.public_benefit_categories,'[]'::jsonb)
    ) item
    from page p join public.benefit_companies c using(company_id)
    left join legacy_aggregates l using(company_id)
    left join operator_aggregates o using(company_id)
    left join public_categories pc using(company_id)
  )
  select coalesce(pg_catalog.jsonb_agg(item order by normalized_name,company_id),'[]'::jsonb),
    (select pg_catalog.count(*)>p_page_size from candidates),
    case when (select pg_catalog.count(*)>p_page_size from candidates) then
      (select pg_catalog.jsonb_build_object('normalized_name',normalized_name,'company_id',company_id)::text from page order by normalized_name desc,company_id desc limit 1)
    else null end
  into v_items,v_has_more,v_next_cursor from hydrated;

  return pg_catalog.jsonb_build_object('items',v_items,'has_more',v_has_more,'next_cursor',v_next_cursor,'total',v_total);
end
$$;

create function public.get_benefit_company_v3(p_company_id text)
returns jsonb
language plpgsql stable security definer
set search_path=''
as $$
declare
  v_base jsonb;
  v_count integer;
  v_company jsonb;
  v_publications jsonb;
  v_claims jsonb;
  v_operator_publications jsonb;
begin
  if p_company_id is null or pg_catalog.char_length(p_company_id)>64 or pg_catalog.octet_length(p_company_id)>256
     or not private.is_benefit_company_id(p_company_id) then
    raise exception 'invalid company id' using errcode='22023';
  end if;
  if p_company_id not like 'KR-CAN-%' then
    v_base:=public.get_benefit_company_v2(p_company_id);
  else
    select pg_catalog.jsonb_build_object(
      'company_id',c.company_id,'display_name',c.display_name,
      'identity_label',case c.identity_class when 'legal_corporation' then '법인' when 'registered_business' then '등록 사업자' when 'recruitment_observation' then '채용 관찰 사업자' when 'group_affiliate' then '공시대상기업집단 소속 법인' end,
      'industry',c.industry,
      'size_label',case c.size_class when 'large' then '대기업' when 'medium' then '중견기업' when 'small' then '중소기업' when 'large_affiliate' then '대규모기업집단 소속' else '분류 미확인' end,
      'region',c.region,'summary',c.summary
    ) into v_company
    from public.benefit_companies c
    where c.company_id=p_company_id and c.is_searchable;
    if v_company is null then return 'null'::jsonb; end if;

    select pg_catalog.count(*)::integer into v_count
    from (select 1 from public.benefit_publications bp where bp.company_id=p_company_id and bp.status='active' limit 201) bounded;
    if v_count>200 then raise exception 'benefit publication limit exceeded' using errcode='P0001'; end if;
    with bounded as materialized (
      select bp.publication_id,bp.category_id,bp.title,bp.description,bp.eligibility_text,bp.condition_text,bp.trust_tier,bp.revision
      from public.benefit_publications bp where bp.company_id=p_company_id and bp.status='active'
      order by bp.category_id,bp.title,bp.publication_id limit 200
    ), hydrated as (
      select pg_catalog.jsonb_build_object(
        'publication_id',b.publication_id,'category_id',b.category_id,'title',b.title,'description',b.description,
        'eligibility_text',b.eligibility_text,'condition_text',b.condition_text,
        'trust_label',case b.trust_tier when 'official_verified' then '공식 확인' else '사용자 제보' end,
        'revision',b.revision,'origin_claim_id',binding.claim_id
      ) item,b.category_id,b.title,b.publication_id
      from bounded b
      left join lateral (
        select c.claim_id from public.benefit_publications bp
        join public.benefit_claims c on
          (bp.source_type='claim_reaction' and c.active_publication_id=bp.publication_id)
          or (bp.source_type='claim_official' and c.official_publication_id=bp.publication_id)
        where bp.publication_id=b.publication_id and bp.status='active'
          and bp.source_type in ('claim_reaction','claim_official')
          and c.status in ('submitted','community_confirmed','disputed')
          and bp.provenance=pg_catalog.jsonb_build_object('claim_id',c.claim_id)
          and bp.company_id=c.company_id and bp.category_id=c.category_id
          and bp.dedupe_key='claim-'||c.claim_id::text
      ) binding on true
    )
    select coalesce(pg_catalog.jsonb_agg(item order by category_id,title,publication_id),'[]'::jsonb)
    into v_publications from hydrated;

    select pg_catalog.count(*)::integer into v_count
    from (select 1 from public.benefit_claims c where c.company_id=p_company_id and c.status in ('submitted','community_confirmed','disputed') limit 201) bounded;
    if v_count>200 then raise exception 'benefit claim limit exceeded' using errcode='P0001'; end if;
    with bounded as materialized (
      select c.claim_id,c.submitter_id,c.category_id,c.title,c.description,c.eligibility_text,c.condition_text,c.status,c.created_at,c.observed_on
      from public.benefit_claims c where c.company_id=p_company_id and c.status in ('submitted','community_confirmed','disputed')
      order by c.category_id,c.title,c.claim_id limit 200
    ), hydrated as (
      select b.*,p.display_name,
        pg_catalog.count(r.*) filter(where r.reaction='confirm')::integer confirm_count,
        pg_catalog.count(r.*) filter(where r.reaction='dispute')::integer dispute_count,
        pg_catalog.max(r.updated_at) filter(where r.reaction='confirm') last_confirmation_at
      from bounded b left join public.profiles p on p.id=b.submitter_id
      left join public.benefit_claim_reactions r on r.claim_id=b.claim_id
      group by b.claim_id,b.submitter_id,b.category_id,b.title,b.description,b.eligibility_text,b.condition_text,b.status,b.created_at,b.observed_on,p.display_name
    )
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'claim_id',h.claim_id,'category_id',h.category_id,
      'category_name',case h.category_id when 'leave' then '휴가' when 'family' then '가족' when 'health' then '건강' when 'growth' then '성장' when 'housing' then '주거' when 'commute' then '통근' when 'remote' then '유연근무' when 'retirement' then '퇴직' when 'meals' then '식사' when 'inclusion' then '포용' end,
      'title',h.title,'description',h.description,'eligibility_text',h.eligibility_text,'condition_text',h.condition_text,
      'status_code',h.status,'status_label',case h.status when 'submitted' then '제보됨' when 'community_confirmed' then '커뮤니티 확인' when 'disputed' then '재확인 필요' end,
      'nickname',coalesce(nullif(pg_catalog.btrim(h.display_name),''),'탈퇴한 사용자'),
      'submitted_at',h.created_at,'observed_on',h.observed_on,'confirm_count',h.confirm_count,
      'dispute_count',h.dispute_count,'last_confirmation_at',h.last_confirmation_at
    ) order by h.category_id,h.title,h.claim_id),'[]'::jsonb) into v_claims from hydrated h;
    v_base:=pg_catalog.jsonb_build_object('company',v_company,'publications',v_publications,'claims',v_claims);
  end if;
  if v_base='null'::jsonb then return v_base; end if;

  select pg_catalog.count(*)::integer into v_count
  from (
    select 1 from public.benefit_operator_publications op
    where op.company_id=p_company_id and op.status='active'
      and exists (
        select 1 from public.benefit_operator_publication_events event
        where event.publication_id=op.publication_id
          and event.publication_revision=op.revision
          and event.event_type in ('approved','replaced') and event.to_status='active'
          and event.source_count=(select pg_catalog.count(*) from public.benefit_operator_publication_sources source where source.publication_id=op.publication_id)
      )
    limit 201
  ) bounded;
  if v_count>200 then raise exception 'operator benefit publication limit exceeded' using errcode='P0001'; end if;

  with bounded as materialized (
    select op.publication_id,op.category_id,op.title,op.description,op.eligibility_text,op.condition_text,
      op.authority,op.revision,op.observed_at,op.reviewed_at,op.limitation_codes
    from public.benefit_operator_publications op
    where op.company_id=p_company_id and op.status='active'
      and exists (
        select 1 from public.benefit_operator_publication_events event
        where event.publication_id=op.publication_id
          and event.publication_revision=op.revision
          and event.event_type in ('approved','replaced') and event.to_status='active'
          and event.source_count=(select pg_catalog.count(*) from public.benefit_operator_publication_sources source where source.publication_id=op.publication_id)
          and event.source_count between 1 and 8
      )
    limit 200
  ), hydrated as (
    select b.*,sources.items sources
    from bounded b
    cross join lateral (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'source_id',source.source_id,'source_kind',source.source_kind,'title',source.title,'url',source.url,
        'observed_at',source.observed_at,'checked_at',source.checked_at
      ) order by source.source_id collate "C") items
      from (
        select s.source_id,s.source_kind,s.title,s.url,s.observed_at,s.checked_at
        from public.benefit_operator_publication_sources s
        where s.publication_id=b.publication_id
        order by s.source_id collate "C" limit 8
      ) source
    ) sources
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'publication_id',h.publication_id,'category_id',h.category_id,'title',h.title,'description',h.description,
    'eligibility_text',h.eligibility_text,'condition_text',h.condition_text,'authority',h.authority,
    'revision',h.revision,'observed_at',h.observed_at,'reviewed_at',h.reviewed_at,
    'limitation_codes',to_jsonb(h.limitation_codes),'sources',h.sources
  ) order by pg_catalog.array_position(array['leave','family','health','growth','housing','commute','remote','retirement','meals','inclusion']::text[],h.category_id),h.title collate "C",h.publication_id::text collate "C"),'[]'::jsonb)
  into v_operator_publications from hydrated h;

  return pg_catalog.jsonb_build_object('company',v_base->'company','publications',v_base->'publications','claims',v_base->'claims','operator_publications',v_operator_publications);
end
$$;

alter function public.search_benefit_companies_v3(text,text[],text,text,text,boolean,integer,text) owner to postgres;
alter function public.get_benefit_company_v3(text) owner to postgres;
revoke all on function public.search_benefit_companies_v3(text,text[],text,text,text,boolean,integer,text) from public,anon,authenticated,service_role;
revoke all on function public.get_benefit_company_v3(text) from public,anon,authenticated,service_role;
grant execute on function public.search_benefit_companies_v3(text,text[],text,text,text,boolean,integer,text) to anon,authenticated;
grant execute on function public.get_benefit_company_v3(text) to anon,authenticated;

do $comment$
declare
  v_comment text:='benefit-directory-v3-contract-sha256:'
    ||private.benefit_directory_v3_contract_sha256()
    ||';method:sha256-exact-fixture-bytes';
begin
  execute pg_catalog.format(
    'comment on function public.search_benefit_companies_v3(text,text[],text,text,text,boolean,integer,text) is %L',
    v_comment
  );
  execute pg_catalog.format(
    'comment on function public.get_benefit_company_v3(text) is %L',
    v_comment
  );
end
$comment$;

commit;
