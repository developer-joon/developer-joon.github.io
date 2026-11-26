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

alter function private.normalize_benefit_company_alias(text) owner to postgres;
alter function private.protect_cj_enm_benefit_company_alias_ownership() owner to postgres;
alter function private.seed_cj_enm_benefit_company_aliases() owner to postgres;
alter function private.seed_cj_enm_benefit_company_aliases_after_company_insert() owner to postgres;
alter function private.match_benefit_company_ids(text) owner to postgres;
revoke all on function private.normalize_benefit_company_alias(text) from public,anon,authenticated,service_role;
revoke all on function private.protect_cj_enm_benefit_company_alias_ownership() from public,anon,authenticated,service_role;
revoke all on function private.seed_cj_enm_benefit_company_aliases() from public,anon,authenticated,service_role;
revoke all on function private.seed_cj_enm_benefit_company_aliases_after_company_insert() from public,anon,authenticated,service_role;
revoke all on function private.match_benefit_company_ids(text) from public,anon,authenticated,service_role;

commit;
