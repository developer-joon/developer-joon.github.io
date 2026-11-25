-- Public-only operator-reviewed benefit authority and immutable lineage.
begin;

create function private.valid_operator_limitation_codes(p_codes text[],p_currentness text)
returns boolean language sql immutable set search_path='' as $$
  select p_codes is not null
    and pg_catalog.cardinality(p_codes) between 0 and 8
    and not exists(select 1 from pg_catalog.unnest(p_codes) code where code is null or code not in
      ('currentness_unknown','historical','bounded_scope','group_scope','conflict_disclosed','source_unavailable'))
    and p_codes = coalesce((
      select pg_catalog.array_agg(code order by pg_catalog.array_position(
        array['currentness_unknown','historical','bounded_scope','group_scope','conflict_disclosed','source_unavailable']::text[],code))
      from (select distinct code from pg_catalog.unnest(p_codes) code) unique_codes
    ),'{}'::text[])
    and case p_currentness
      when 'current' then not (p_codes && array['currentness_unknown','historical']::text[])
      when 'historical' then p_codes @> array['historical']::text[] and not p_codes @> array['currentness_unknown']::text[]
      when 'unknown' then p_codes @> array['currentness_unknown']::text[] and not p_codes @> array['historical']::text[]
      else false
    end
$$;

create function private.is_operator_public_https_url(p_url text)
returns boolean language plpgsql immutable set search_path='' as $$
declare
  v_authority text;
  v_host text;
  v_port text;
  v_query text;
  v_pair text;
  v_key text;
begin
  if p_url is null or p_url<>pg_catalog.btrim(p_url)
     or pg_catalog.char_length(p_url) not between 1 and 2048
     or pg_catalog.octet_length(p_url)>8192
     or p_url !~ '^https://[^/?#]+(?:/[^#]*)?(?:\?[^#]*)?$'
     or p_url ~ '[[:space:][:cntrl:]]' or pg_catalog.strpos(p_url,'#')>0 then return false; end if;
  v_authority:=(pg_catalog.regexp_match(p_url,'^https://([^/?#]+)'))[1];
  if v_authority is null or v_authority ~ '[@\[\]%]' or v_authority !~ '^[A-Za-z0-9.-]+(?::[0-9]{1,5})?$' then return false; end if;
  v_host:=pg_catalog.lower(pg_catalog.split_part(v_authority,':',1));
  v_port:=nullif(pg_catalog.split_part(v_authority,':',2),'');
  if v_host !~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$'
     or pg_catalog.split_part(v_host,'.',pg_catalog.array_length(pg_catalog.string_to_array(v_host,'.'),1)) !~ '^[a-z]{2,}$'
     or v_host ~ '^[0-9.]+$'
     or (v_port is not null and (v_port::integer<1 or v_port::integer>65535)) then return false; end if;
  v_query:=pg_catalog.split_part(p_url,'?',2);
  if v_query<>'' then
    if v_query ~ ';' then return false; end if;
    foreach v_pair in array pg_catalog.string_to_array(v_query,'&') loop
      v_key:=pg_catalog.split_part(v_pair,'=',1);
      if v_key='' or v_key !~ '^[A-Za-z0-9._~-]+$'
         or pg_catalog.lower(v_key) ~ '(^|[_-])(token|credential|signature|api[_-]?key|access[_-]?key|secret|password|passwd|auth|key)([_-]|$)' then
        return false;
      end if;
    end loop;
  end if;
  return true;
exception when others then
  return false;
end $$;

create table public.benefit_operator_review_batches (
  batch_id uuid primary key,
  import_schema_version text not null check(import_schema_version='operator-benefit-import-v1'),
  import_contract_version text not null check(import_contract_version='operator-benefit-public-import-v1'),
  import_contract_sha256 text not null check(import_contract_sha256~'^[0-9a-f]{64}$'),
  candidate_inventory_sha256 text not null check(candidate_inventory_sha256~'^[0-9a-f]{64}$'),
  candidate_manifest_sha256 text not null check(candidate_manifest_sha256~'^[0-9a-f]{64}$'),
  source_registry_input_sha256 text not null check(source_registry_input_sha256~'^[0-9a-f]{64}$'),
  decision_input_sha256 text not null check(decision_input_sha256~'^[0-9a-f]{64}$'),
  reviewer_receipt_sha256 text not null check(reviewer_receipt_sha256~'^[0-9a-f]{64}$'),
  review_inventory_sha256 text not null check(review_inventory_sha256~'^[0-9a-f]{64}$'),
  reviewed_at timestamptz not null check(pg_catalog.isfinite(reviewed_at)),
  created_at timestamptz not null default pg_catalog.clock_timestamp() check(pg_catalog.isfinite(created_at)),
  unique(import_contract_sha256,candidate_inventory_sha256,reviewer_receipt_sha256)
);

create table public.benefit_operator_reviewed_items (
  reviewed_item_id uuid primary key,
  batch_id uuid not null references public.benefit_operator_review_batches(batch_id) on delete restrict,
  candidate_id text not null,
  company_id text not null references public.benefit_companies(company_id) on delete restrict,
  category_id text not null,
  authority text not null,
  currentness text not null,
  limitation_codes text[] not null,
  reviewed_candidate_digest text not null,
  source_binding_digest text not null,
  decision_digest text not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp() check(pg_catalog.isfinite(created_at)),
  constraint benefit_operator_reviewed_items_candidate_check check(
    (candidate_id~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or candidate_id~'^[A-Z0-9](?:[A-Z0-9._:-]{0,198}[A-Z0-9])?$')
    and pg_catalog.char_length(candidate_id) between 1 and 200 and pg_catalog.octet_length(candidate_id)<=800),
  constraint benefit_operator_reviewed_items_category_check check(category_id in ('leave','family','health','growth','housing','commute','remote','retirement','meals','inclusion')),
  constraint benefit_operator_reviewed_items_authority_check check(authority in ('official_source_reviewed','operator_reviewed')),
  constraint benefit_operator_reviewed_items_currentness_check check(currentness in ('current','historical','unknown')),
  constraint benefit_operator_reviewed_items_limitations_check check(private.valid_operator_limitation_codes(limitation_codes,currentness)),
  constraint benefit_operator_reviewed_items_candidate_digest_check check(reviewed_candidate_digest~'^[0-9a-f]{64}$'),
  constraint benefit_operator_reviewed_items_source_digest_check check(source_binding_digest~'^[0-9a-f]{64}$'),
  constraint benefit_operator_reviewed_items_decision_digest_check check(decision_digest~'^[0-9a-f]{64}$'),
  unique(batch_id,candidate_id),
  unique(reviewed_item_id,company_id,candidate_id,category_id,authority,currentness)
);

create table public.benefit_operator_publications (
  publication_id uuid primary key,
  reviewed_item_id uuid not null,
  company_id text not null,
  candidate_id text not null,
  category_id text not null,
  authority text not null,
  title text not null,
  description text not null,
  eligibility_text text,
  condition_text text,
  currentness text not null,
  limitation_codes text[] not null,
  revision integer not null,
  status text not null,
  predecessor_publication_id uuid references public.benefit_operator_publications(publication_id) on delete restrict,
  observed_at timestamptz,
  reviewed_at timestamptz not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  foreign key(reviewed_item_id,company_id,candidate_id,category_id,authority,currentness)
    references public.benefit_operator_reviewed_items(reviewed_item_id,company_id,candidate_id,category_id,authority,currentness) on delete restrict,
  constraint benefit_operator_publications_candidate_check check(
    (candidate_id~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or candidate_id~'^[A-Z0-9](?:[A-Z0-9._:-]{0,198}[A-Z0-9])?$')
    and pg_catalog.char_length(candidate_id) between 1 and 200 and pg_catalog.octet_length(candidate_id)<=800),
  constraint benefit_operator_publications_category_check check(category_id in ('leave','family','health','growth','housing','commute','remote','retirement','meals','inclusion')),
  constraint benefit_operator_publications_authority_check check(authority in ('official_source_reviewed','operator_reviewed')),
  constraint benefit_operator_publications_title_check check(pg_catalog.char_length(title) between 1 and 200 and pg_catalog.octet_length(title)<=800 and title=pg_catalog.btrim(title)),
  constraint benefit_operator_publications_description_check check(pg_catalog.char_length(description) between 1 and 5000 and pg_catalog.octet_length(description)<=20000 and description=pg_catalog.btrim(description)),
  constraint benefit_operator_publications_eligibility_check check(eligibility_text is null or (pg_catalog.char_length(eligibility_text) between 1 and 2000 and pg_catalog.octet_length(eligibility_text)<=8000 and eligibility_text=pg_catalog.btrim(eligibility_text))),
  constraint benefit_operator_publications_condition_check check(condition_text is null or (pg_catalog.char_length(condition_text) between 1 and 2000 and pg_catalog.octet_length(condition_text)<=8000 and condition_text=pg_catalog.btrim(condition_text))),
  constraint benefit_operator_publications_currentness_check check(currentness in ('current','historical','unknown')),
  constraint benefit_operator_publications_limitations_check check(private.valid_operator_limitation_codes(limitation_codes,currentness)),
  constraint benefit_operator_publications_revision_check check(revision>=1),
  constraint benefit_operator_publications_status_check check(status in ('active','superseded','withdrawn')),
  constraint benefit_operator_publications_observed_check check(observed_at is null or (pg_catalog.isfinite(observed_at) and observed_at<=reviewed_at)),
  constraint benefit_operator_publications_reviewed_check check(pg_catalog.isfinite(reviewed_at)),
  constraint benefit_operator_publications_created_check check(pg_catalog.isfinite(created_at)),
  constraint benefit_operator_publications_predecessor_self_check check(predecessor_publication_id is null or predecessor_publication_id<>publication_id),
  unique(company_id,candidate_id,revision)
);
create index benefit_operator_publications_lineage_idx on public.benefit_operator_publications(company_id,candidate_id,revision);
create index benefit_operator_publications_active_company_idx on public.benefit_operator_publications(company_id,authority,category_id,publication_id) where status='active';
create index benefit_operator_publications_predecessor_idx on public.benefit_operator_publications(predecessor_publication_id) where predecessor_publication_id is not null;

create table public.benefit_operator_publication_sources (
  publication_id uuid not null references public.benefit_operator_publications(publication_id) on delete restrict,
  source_id text not null,
  source_kind text not null,
  title text not null,
  url text not null,
  observed_at timestamptz,
  checked_at timestamptz not null,
  source_record_digest text not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key(publication_id,source_id),
  constraint benefit_operator_sources_id_check check(pg_catalog.char_length(source_id) between 1 and 200 and pg_catalog.octet_length(source_id)<=800 and source_id=pg_catalog.btrim(source_id)),
  constraint benefit_operator_sources_kind_check check(source_kind in ('company_owned','public_agency','third_party_public')),
  constraint benefit_operator_sources_title_check check(pg_catalog.char_length(title) between 1 and 300 and pg_catalog.octet_length(title)<=1200 and title=pg_catalog.btrim(title)),
  constraint benefit_operator_sources_url_check check(private.is_operator_public_https_url(url)),
  constraint benefit_operator_sources_chronology_check check(pg_catalog.isfinite(checked_at) and (observed_at is null or (pg_catalog.isfinite(observed_at) and observed_at<=checked_at))),
  constraint benefit_operator_sources_digest_check check(source_record_digest~'^[0-9a-f]{64}$'),
  constraint benefit_operator_sources_created_check check(pg_catalog.isfinite(created_at))
);

create table public.benefit_operator_publication_events (
  event_id uuid primary key,
  publication_id uuid not null references public.benefit_operator_publications(publication_id) on delete restrict,
  event_type text not null check(event_type in ('approved','replaced','withdrawn')),
  from_status text check(from_status is null or from_status in ('active','superseded','withdrawn')),
  to_status text not null check(to_status in ('active','superseded','withdrawn')),
  predecessor_publication_id uuid references public.benefit_operator_publications(publication_id) on delete restrict,
  publication_digest text not null check(publication_digest~'^[0-9a-f]{64}$'),
  occurred_at timestamptz not null check(pg_catalog.isfinite(occurred_at)),
  constraint benefit_operator_events_shape_check check(
    (event_type='approved' and from_status is null and to_status='active' and predecessor_publication_id is null) or
    (event_type='replaced' and from_status='active' and to_status='superseded' and predecessor_publication_id is not null) or
    (event_type='withdrawn' and from_status='active' and to_status='withdrawn')
  )
);
create index benefit_operator_publication_events_publication_idx on public.benefit_operator_publication_events(publication_id,occurred_at,event_id);

create function private.reject_benefit_operator_ledger_change()
returns trigger language plpgsql set search_path='' as $$
begin
  raise exception 'operator authority ledgers are append-only' using errcode='23514';
end $$;

create function private.reject_benefit_operator_reviewed_item_change()
returns trigger language plpgsql set search_path='' as $$
begin
  raise exception 'operator reviewed items are immutable' using errcode='23514';
end $$;

create function private.reject_benefit_operator_publication_change()
returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then raise exception 'operator publications cannot be deleted' using errcode='23514'; end if;
  if new.publication_id is distinct from old.publication_id
    or new.reviewed_item_id is distinct from old.reviewed_item_id
    or new.company_id is distinct from old.company_id
    or new.candidate_id is distinct from old.candidate_id
    or new.category_id is distinct from old.category_id
    or new.authority is distinct from old.authority
    or new.title is distinct from old.title
    or new.description is distinct from old.description
    or new.eligibility_text is distinct from old.eligibility_text
    or new.condition_text is distinct from old.condition_text
    or new.currentness is distinct from old.currentness
    or new.limitation_codes is distinct from old.limitation_codes
    or new.revision is distinct from old.revision
    or new.predecessor_publication_id is distinct from old.predecessor_publication_id
    or new.observed_at is distinct from old.observed_at
    or new.reviewed_at is distinct from old.reviewed_at
    or new.created_at is distinct from old.created_at then
      raise exception 'operator publication reviewed fields are immutable' using errcode='23514';
  end if;
  if not ((old.status='active' and new.status in ('superseded','withdrawn')) or old.status=new.status) then
    raise exception 'invalid operator publication status transition' using errcode='23514';
  end if;
  return new;
end $$;

create function private.enforce_benefit_operator_publication_lineage()
returns trigger language plpgsql set search_path='' as $$
declare v_row public.benefit_operator_publications%rowtype; v_pre public.benefit_operator_publications%rowtype;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then
    raise exception 'operator publication writes require read committed isolation' using errcode='25006';
  end if;
  select * into v_row from public.benefit_operator_publications where publication_id=new.publication_id;
  if not found then return null; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'benefit-operator-publication-lineage:'||pg_catalog.jsonb_build_array(v_row.company_id,v_row.candidate_id)::text,0));
  if (select pg_catalog.count(*) from public.benefit_operator_publications p where p.company_id=v_row.company_id and p.candidate_id=v_row.candidate_id and p.status='active')>1 then
    raise exception 'operator publication lineage may have at most one active revision' using errcode='23514';
  end if;
  if v_row.predecessor_publication_id is not null then
    select * into v_pre from public.benefit_operator_publications where publication_id=v_row.predecessor_publication_id;
    if not found then raise exception 'operator publication predecessor does not exist' using errcode='23503'; end if;
    if v_pre.company_id<>v_row.company_id or v_pre.candidate_id<>v_row.candidate_id then
      raise exception 'operator publication predecessor must match company and candidate' using errcode='23514';
    end if;
    if v_pre.revision<>v_row.revision-1 then raise exception 'operator publication predecessor must be the adjacent revision' using errcode='23514'; end if;
    if v_pre.status not in ('superseded','withdrawn') then raise exception 'operator publication predecessor must be retired' using errcode='23514'; end if;
  elsif v_row.revision<>1 then
    raise exception 'operator publication first revision must be one' using errcode='23514';
  end if;
  return null;
end $$;

create function private.enforce_benefit_operator_publication_review_binding()
returns trigger language plpgsql set search_path='' as $$
declare v_binding record;
begin
  select item.company_id,item.candidate_id,item.category_id,item.authority,item.currentness,item.limitation_codes,batch.reviewed_at
  into v_binding
  from public.benefit_operator_reviewed_items item
  join public.benefit_operator_review_batches batch on batch.batch_id=item.batch_id
  where item.reviewed_item_id=new.reviewed_item_id;
  if not found or new.company_id<>v_binding.company_id or new.candidate_id<>v_binding.candidate_id
    or new.category_id<>v_binding.category_id or new.authority<>v_binding.authority
    or new.currentness<>v_binding.currentness or new.limitation_codes is distinct from v_binding.limitation_codes
    or new.reviewed_at<>v_binding.reviewed_at then
    raise exception 'operator publication does not match its reviewed item' using errcode='23514';
  end if;
  return new;
end $$;

create function private.enforce_benefit_operator_publication_source_count()
returns trigger language plpgsql set search_path='' as $$
declare v_count bigint;
begin
  select pg_catalog.count(*) into v_count
  from public.benefit_operator_publication_sources where publication_id=new.publication_id;
  if v_count not between 1 and 8 then
    raise exception 'operator publication must have between one and eight sources' using errcode='23514';
  end if;
  return null;
end $$;

create function private.enforce_benefit_operator_publication_source()
returns trigger language plpgsql set search_path='' as $$
declare v_reviewed_at timestamptz; v_count bigint;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then
    raise exception 'operator publication writes require read committed isolation' using errcode='25006';
  end if;
  select reviewed_at into v_reviewed_at from public.benefit_operator_publications
  where publication_id=new.publication_id for update;
  if exists(select 1 from public.benefit_operator_publication_events where publication_id=new.publication_id) then
    raise exception 'operator publication sources are sealed after the first event' using errcode='23514';
  end if;
  if new.checked_at>v_reviewed_at then raise exception 'operator source check cannot follow publication review' using errcode='23514'; end if;
  select pg_catalog.count(*) into v_count from public.benefit_operator_publication_sources where publication_id=new.publication_id;
  if v_count>=8 then raise exception 'operator publication source limit exceeded' using errcode='23514'; end if;
  return new;
end $$;

create trigger benefit_operator_review_batches_append_only before update or delete on public.benefit_operator_review_batches for each row execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_review_batches_no_truncate before truncate on public.benefit_operator_review_batches for each statement execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_reviewed_items_immutable before update on public.benefit_operator_reviewed_items for each row execute function private.reject_benefit_operator_reviewed_item_change();
create trigger benefit_operator_reviewed_items_append_only before delete on public.benefit_operator_reviewed_items for each row execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_reviewed_items_no_truncate before truncate on public.benefit_operator_reviewed_items for each statement execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_sources_append_only before update or delete on public.benefit_operator_publication_sources for each row execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_sources_no_truncate before truncate on public.benefit_operator_publication_sources for each statement execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_events_append_only before update or delete on public.benefit_operator_publication_events for each row execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_events_no_truncate before truncate on public.benefit_operator_publication_events for each statement execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_publications_immutable before update or delete on public.benefit_operator_publications for each row execute function private.reject_benefit_operator_publication_change();
create trigger benefit_operator_publications_no_truncate before truncate on public.benefit_operator_publications for each statement execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_publications_review_binding before insert on public.benefit_operator_publications for each row execute function private.enforce_benefit_operator_publication_review_binding();
create constraint trigger a_benefit_operator_publications_lineage after insert or update on public.benefit_operator_publications deferrable initially deferred for each row execute function private.enforce_benefit_operator_publication_lineage();
create constraint trigger z_benefit_operator_publications_source_count after insert on public.benefit_operator_publications deferrable initially deferred for each row execute function private.enforce_benefit_operator_publication_source_count();
create trigger benefit_operator_sources_bounds before insert on public.benefit_operator_publication_sources for each row execute function private.enforce_benefit_operator_publication_source();

alter table public.benefit_operator_review_batches enable row level security;
alter table public.benefit_operator_reviewed_items enable row level security;
alter table public.benefit_operator_publications enable row level security;
alter table public.benefit_operator_publication_sources enable row level security;
alter table public.benefit_operator_publication_events enable row level security;
revoke all on table public.benefit_operator_review_batches,public.benefit_operator_reviewed_items,
  public.benefit_operator_publications,public.benefit_operator_publication_sources,
  public.benefit_operator_publication_events from public,anon,authenticated,service_role;
revoke all on function private.valid_operator_limitation_codes(text[],text),private.is_operator_public_https_url(text),
 private.reject_benefit_operator_ledger_change(),private.reject_benefit_operator_reviewed_item_change(),private.reject_benefit_operator_publication_change(),
 private.enforce_benefit_operator_publication_lineage(),private.enforce_benefit_operator_publication_review_binding(),
 private.enforce_benefit_operator_publication_source_count(),private.enforce_benefit_operator_publication_source()
 from public,anon,authenticated,service_role;

commit;
