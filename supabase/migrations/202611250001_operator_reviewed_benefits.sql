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
  v_key_lower text;
  v_value text;
  v_equals integer;
begin
  if p_url is null or p_url<>pg_catalog.btrim(p_url)
     or pg_catalog.char_length(p_url) not between 1 and 2048
     or pg_catalog.octet_length(p_url)>8192
     or p_url !~ '^https://[^/?#]+(?:/[^#]*)?(?:\?[^#]*)?$'
     or p_url ~ '[[:space:][:cntrl:]]' or pg_catalog.strpos(p_url,'#')>0 then return false; end if;
  v_authority:=(pg_catalog.regexp_match(p_url,'^https://([^/?#]+)'))[1];
  if v_authority is null or pg_catalog.strpos(v_authority,'@')>0
     or pg_catalog.strpos(v_authority,'[')>0 or pg_catalog.strpos(v_authority,']')>0
     or v_authority !~ '^[A-Za-z0-9.-]+(?::[0-9]{1,5})?$' then return false; end if;
  v_host:=pg_catalog.lower(pg_catalog.split_part(v_authority,':',1));
  v_port:=nullif(pg_catalog.split_part(v_authority,':',2),'');
  if v_port is not null and v_port::integer not between 1 and 65535 then return false; end if;
  if v_host='localhost' or v_host like '%.localhost' or v_host like '%.local'
     or v_host like '%.internal' or v_host like '%.test' or v_host like '%.invalid'
     or v_host ~ '^[0-9.]+$'
     or v_host ~ '^(?:[0-9]+|0x[0-9a-f]+)(?:\.(?:[0-9]+|0x[0-9a-f]+))*$'
     or v_host !~ '^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$' then return false; end if;
  v_query:=case when pg_catalog.strpos(p_url,'?')>0 then pg_catalog.substr(p_url,pg_catalog.strpos(p_url,'?')+1) else null end;
  if v_query is not null then
    if v_query='' or pg_catalog.strpos(v_query,';')>0 then return false; end if;
    foreach v_pair in array pg_catalog.string_to_array(v_query,'&') loop
      v_equals:=pg_catalog.strpos(v_pair,'=');
      v_key:=case when v_equals>0 then pg_catalog.substr(v_pair,1,v_equals-1) else v_pair end;
      v_value:=case when v_equals>0 then pg_catalog.substr(v_pair,v_equals+1) else null end;
      if v_pair='' or v_key='' or v_key !~ '^[A-Za-z0-9._~-]+$' then return false; end if;
      v_key_lower:=pg_catalog.lower(v_key);
      if v_key_lower ~ '(^|[._~-])(token|key|secret|password|passwd|signature|signed|sig|credential|auth|authorization)([._~-]|$)'
         or v_key_lower ~ '^(accesstoken|refreshtoken|idtoken|apikey|clientsecret|secretkey|accesskey|privatekey|signingkey)$' then return false; end if;
      if v_value is not null and (pg_catalog.strpos(pg_catalog.regexp_replace(v_value,'%[0-9A-Fa-f]{2}','','g'),'%')>0
         or v_value ~* '%(?:[01][0-9a-f]|7f|23)') then return false; end if;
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
  import_contract_sha256 text not null check(import_contract_sha256='185a9318fc5f4f1453370fae22f3afcf3f59fe229297968e95210c4ff0977a69'),
  candidate_inventory_sha256 text not null check(candidate_inventory_sha256~'^[0-9a-f]{64}$'),
  candidate_manifest_sha256 text not null check(candidate_manifest_sha256~'^[0-9a-f]{64}$'),
  source_registry_input_sha256 text not null check(source_registry_input_sha256~'^[0-9a-f]{64}$'),
  decision_input_sha256 text not null check(decision_input_sha256~'^[0-9a-f]{64}$'),
  reviewer_receipt_sha256 text not null check(reviewer_receipt_sha256~'^[0-9a-f]{64}$'),
  review_inventory_sha256 text not null check(review_inventory_sha256~'^[0-9a-f]{64}$'),
  producer_id text not null default 'legacy-task6',
  reviewer_id text not null default 'legacy-task6-reviewer',
  approved_ids jsonb not null default '[]'::jsonb,
  decision_bindings jsonb not null default '[]'::jsonb,
  rejected_decisions jsonb not null default '[]'::jsonb,
  counts jsonb not null default '{}'::jsonb,
  import_batch_sha256 text not null default repeat('0',64) check(import_batch_sha256~'^[0-9a-f]{64}$'),
  reviewed_items_sha256 text not null default repeat('0',64) check(reviewed_items_sha256~'^[0-9a-f]{64}$'),
  operator_publications_sha256 text not null default repeat('0',64) check(operator_publications_sha256~'^[0-9a-f]{64}$'),
  operator_publication_sources_sha256 text not null default repeat('0',64) check(operator_publication_sources_sha256~'^[0-9a-f]{64}$'),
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
  company_id text not null references public.benefit_companies(company_id) on delete restrict,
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
  -- Public V3 revisions remain safe integers; this operational ceiling bounds
  -- deferred per-lineage validation while retaining ample audit history.
  constraint benefit_operator_publications_revision_contract_check check(revision between 1 and 10000),
  constraint benefit_operator_publications_status_check check(status in ('active','superseded','withdrawn')),
  constraint benefit_operator_publications_observed_check check(observed_at is null or (pg_catalog.isfinite(observed_at) and observed_at<=reviewed_at)),
  constraint benefit_operator_publications_reviewed_check check(pg_catalog.isfinite(reviewed_at)),
  constraint benefit_operator_publications_created_check check(pg_catalog.isfinite(created_at)),
  constraint benefit_operator_publications_predecessor_self_check check(predecessor_publication_id is null or predecessor_publication_id<>publication_id),
  unique(company_id,candidate_id,revision)
);
create index benefit_operator_publications_reviewed_item_revision_idx on public.benefit_operator_publications(reviewed_item_id,revision);
create index benefit_operator_publications_active_company_idx on public.benefit_operator_publications(company_id,authority,category_id,publication_id) where status='active';
create index benefit_operator_publications_predecessor_idx on public.benefit_operator_publications(predecessor_publication_id) where predecessor_publication_id is not null;

create table public.benefit_operator_publication_sources (
  publication_id uuid not null references public.benefit_operator_publications(publication_id) on delete restrict,
  source_id text not null,
  source_kind text not null,
  ownership_scope text not null default 'legacy-task6',
  rights_status text not null default 'legacy-task6',
  title text not null,
  url text not null,
  observed_at timestamptz,
  checked_at timestamptz not null,
  source_record_digest text not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key(publication_id,source_id),
  constraint benefit_operator_sources_id_check check(pg_catalog.char_length(source_id) between 1 and 200 and pg_catalog.octet_length(source_id)<=800 and source_id=pg_catalog.btrim(source_id)),
  constraint benefit_operator_sources_kind_check check(source_kind in ('company_owned','public_agency','third_party_public')),
  constraint benefit_operator_sources_ownership_check check(char_length(ownership_scope) between 1 and 200 and octet_length(ownership_scope)<=800 and ownership_scope=btrim(ownership_scope)),
  constraint benefit_operator_sources_rights_check check(char_length(rights_status) between 1 and 200 and octet_length(rights_status)<=800 and rights_status=btrim(rights_status)),
  constraint benefit_operator_sources_title_check check(pg_catalog.char_length(title) between 1 and 300 and pg_catalog.octet_length(title)<=1200 and title=pg_catalog.btrim(title)),
  constraint benefit_operator_sources_url_check check(private.is_operator_public_https_url(url)),
  constraint benefit_operator_sources_chronology_check check(pg_catalog.isfinite(checked_at) and (observed_at is null or (pg_catalog.isfinite(observed_at) and observed_at<=checked_at))),
  constraint benefit_operator_sources_digest_check check(source_record_digest~'^[0-9a-f]{64}$'),
  constraint benefit_operator_sources_created_check check(pg_catalog.isfinite(created_at))
);

create table public.benefit_operator_publication_events (
  event_id uuid primary key,
  publication_id uuid not null references public.benefit_operator_publications(publication_id) on delete restrict,
  publication_revision integer not null,
  event_type text not null check(event_type in ('approved','replaced','withdrawn')),
  from_status text check(from_status is null or from_status in ('active','superseded','withdrawn')),
  to_status text not null check(to_status in ('active','superseded','withdrawn')),
  predecessor_publication_id uuid references public.benefit_operator_publications(publication_id) on delete restrict,
  source_count smallint,
  publication_digest text not null check(publication_digest~'^[0-9a-f]{64}$'),
  occurred_at timestamptz not null check(pg_catalog.isfinite(occurred_at)),
  constraint benefit_operator_events_revision_contract_check check(publication_revision between 1 and 10000),
  constraint benefit_operator_events_shape_check check(
    (event_type='approved' and from_status is null and to_status='active' and predecessor_publication_id is null and source_count between 1 and 8) or
    (event_type='replaced' and from_status is null and to_status='active' and predecessor_publication_id is not null and source_count between 1 and 8) or
    (event_type='withdrawn' and from_status='active' and to_status='withdrawn' and predecessor_publication_id is null and source_count is null)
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

create function private.validate_benefit_operator_authority_timestamps()
returns trigger language plpgsql set search_path='' as $$
declare
  v_row jsonb:=pg_catalog.to_jsonb(new);
  v_limit timestamptz:=pg_catalog.transaction_timestamp()+interval '300 seconds';
  v_first timestamptz;
  v_second timestamptz;
  v_created_at timestamptz;
begin
  if tg_table_name='benefit_operator_review_batches' then
    v_first:=(v_row->>'reviewed_at')::timestamptz;
    v_created_at:=(v_row->>'created_at')::timestamptz;
    if v_first>v_created_at then
      raise exception 'invalid operator authority timestamp' using errcode='23514';
    end if;
  elsif tg_table_name='benefit_operator_reviewed_items' then
    v_created_at:=(v_row->>'created_at')::timestamptz;
  elsif tg_table_name='benefit_operator_publications' then
    v_first:=(v_row->>'observed_at')::timestamptz;
    v_second:=(v_row->>'reviewed_at')::timestamptz;
    v_created_at:=(v_row->>'created_at')::timestamptz;
    if v_first is not null and (not pg_catalog.isfinite(v_first) or v_first>v_second) then
      raise exception 'invalid operator authority timestamp' using errcode='23514';
    end if;
  elsif tg_table_name='benefit_operator_publication_sources' then
    v_first:=(v_row->>'observed_at')::timestamptz;
    v_second:=(v_row->>'checked_at')::timestamptz;
    v_created_at:=(v_row->>'created_at')::timestamptz;
    if v_first is not null and (not pg_catalog.isfinite(v_first) or v_first>v_second) then
      raise exception 'invalid operator authority timestamp' using errcode='23514';
    end if;
  else
    v_first:=(v_row->>'occurred_at')::timestamptz;
  end if;
  if v_first is not null and (not pg_catalog.isfinite(v_first) or v_first>v_limit)
     or v_second is not null and (not pg_catalog.isfinite(v_second) or v_second>v_limit)
     or v_created_at is not null and (not pg_catalog.isfinite(v_created_at) or v_created_at>v_limit) then
    raise exception 'invalid operator authority timestamp' using errcode='23514';
  end if;
  return new;
exception when sqlstate '23514' then
  raise;
when others then
  raise exception 'invalid operator authority timestamp' using errcode='23514';
end $$;

create function private.enforce_benefit_operator_publication_review_binding()
returns trigger language plpgsql set search_path='' as $$
declare v_binding record;
begin
  if new.revision>10000 then
    raise exception 'operator publication revision limit exceeded' using errcode='23514';
  end if;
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

create function private.validate_benefit_operator_publication_source_url()
returns trigger language plpgsql set search_path='' as $$
begin
  if not private.is_operator_public_https_url(new.url) then
    raise exception 'invalid operator publication source URL' using errcode='23514';
  end if;
  return new;
end $$;

create function private.enforce_benefit_operator_publication_source()
returns trigger language plpgsql set search_path='' as $$
declare v_reviewed_at timestamptz; v_count bigint; v_sealed_count smallint;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then
    raise exception 'operator publication writes require read committed isolation' using errcode='25006';
  end if;
  select reviewed_at into v_reviewed_at from public.benefit_operator_publications
  where publication_id=new.publication_id for update;
  if new.checked_at>v_reviewed_at then raise exception 'operator source check cannot follow publication review' using errcode='23514'; end if;
  select pg_catalog.count(*) into v_count from public.benefit_operator_publication_sources where publication_id=new.publication_id;
  select pg_catalog.min(source_count) into v_sealed_count
  from public.benefit_operator_publication_events
  where publication_id=new.publication_id and event_type in ('approved','replaced');
  if v_sealed_count is not null and v_count>=v_sealed_count then
    raise exception 'operator publication sources are sealed at the approved count' using errcode='23514';
  end if;
  if v_count>=8 then raise exception 'operator publication source limit exceeded' using errcode='23514'; end if;
  return new;
end $$;

create function private.enforce_benefit_operator_publication_event()
returns trigger language plpgsql set search_path='' as $$
declare v_publication public.benefit_operator_publications%rowtype; v_count bigint;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then
    raise exception 'operator publication writes require read committed isolation' using errcode='25006';
  end if;
  select * into v_publication from public.benefit_operator_publications
  where publication_id=new.publication_id for update;
  if not found then return new; end if;
  if new.publication_revision<>v_publication.revision or new.occurred_at<v_publication.reviewed_at then
    raise exception 'operator publication event does not match publication revision' using errcode='23514';
  end if;
  if new.event_type in ('approved','replaced') then
    if v_publication.status<>'active'
       or (v_publication.revision=1 and (new.event_type<>'approved' or v_publication.predecessor_publication_id is not null))
       or (v_publication.revision>1 and (new.event_type<>'replaced' or new.predecessor_publication_id is distinct from v_publication.predecessor_publication_id)) then
      raise exception 'operator publication event does not match publication revision' using errcode='23514';
    end if;
    if exists(select 1 from public.benefit_operator_publication_events
      where publication_id=new.publication_id and event_type in ('approved','replaced')) then
      raise exception 'operator publication requires one matching approval event' using errcode='23514';
    end if;
    select pg_catalog.count(*) into v_count from public.benefit_operator_publication_sources
    where publication_id=new.publication_id;
    if v_count>new.source_count then
      raise exception 'operator publication source count does not match approval event' using errcode='23514';
    end if;
  end if;
  return new;
end $$;

create function private.enforce_benefit_operator_publication_final_state()
returns trigger language plpgsql set search_path='' as $$
declare
  v_publication_id uuid;
  v_reviewed_item_id uuid;
  v_publication public.benefit_operator_publications%rowtype;
  v_predecessor public.benefit_operator_publications%rowtype;
  v_count bigint;
  v_event_count bigint;
  v_max_revision integer;
  v_active_count bigint;
  v_latest_status text;
  v_event public.benefit_operator_publication_events%rowtype;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then
    raise exception 'operator publication writes require read committed isolation' using errcode='25006';
  end if;
  if tg_op='DELETE' then v_publication_id:=old.publication_id; else v_publication_id:=new.publication_id; end if;
  select reviewed_item_id into v_reviewed_item_id
  from public.benefit_operator_publications where publication_id=v_publication_id;
  if not found then return null; end if;

  -- The immutable reviewed item is the canonical lineage identity and lock key.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'benefit-operator-publication-lineage:'||v_reviewed_item_id::text,0));

  select pg_catalog.count(*),pg_catalog.max(revision),
    pg_catalog.count(*) filter(where status='active')
  into v_count,v_max_revision,v_active_count
  from public.benefit_operator_publications where reviewed_item_id=v_reviewed_item_id;
  select status into v_latest_status from public.benefit_operator_publications
  where reviewed_item_id=v_reviewed_item_id and revision=v_max_revision;

  if v_active_count>1 then
    raise exception 'operator publication lineage may have at most one active revision' using errcode='23514';
  end if;
  -- Validate predecessor identity before aggregate shape so cross-lineage and
  -- non-adjacent references cannot be hidden behind a secondary gap/status error.
  for v_publication in
    select * from public.benefit_operator_publications
    where reviewed_item_id=v_reviewed_item_id order by revision
  loop
    if v_publication.revision=1 then
      if v_publication.predecessor_publication_id is not null then
        raise exception 'operator publication first revision must be one' using errcode='23514';
      end if;
    else
      select * into v_predecessor from public.benefit_operator_publications
      where publication_id=v_publication.predecessor_publication_id;
      if not found or v_predecessor.reviewed_item_id<>v_reviewed_item_id then
        raise exception 'operator publication predecessor must match company and candidate' using errcode='23514';
      end if;
      if v_predecessor.revision<>v_publication.revision-1 then
        raise exception 'operator publication predecessor must be the adjacent revision' using errcode='23514';
      end if;
    end if;
  end loop;

  if (select pg_catalog.min(revision) from public.benefit_operator_publications where reviewed_item_id=v_reviewed_item_id)<>1
     or v_count<>v_max_revision then
    raise exception 'operator publication lineage has an invalid final state' using errcode='23514';
  end if;

  for v_publication in
    select * from public.benefit_operator_publications
    where reviewed_item_id=v_reviewed_item_id order by revision
  loop
    if (v_publication.revision<v_max_revision and v_publication.status<>'superseded')
       or (v_publication.revision=v_max_revision and v_publication.status not in ('active','withdrawn')) then
      raise exception 'operator publication lineage has an invalid final state' using errcode='23514';
    end if;
    if v_publication.status='superseded' and (
      select pg_catalog.count(*) from public.benefit_operator_publications successor
      where successor.reviewed_item_id=v_reviewed_item_id
        and successor.predecessor_publication_id=v_publication.publication_id
        and successor.revision=v_publication.revision+1
    )<>1 then
      raise exception 'operator publication lineage has an invalid final state' using errcode='23514';
    end if;
  end loop;

  if (v_latest_status='active' and v_active_count<>1)
     or (v_latest_status='withdrawn' and v_active_count<>0) then
    raise exception 'operator publication lineage has an invalid final state' using errcode='23514';
  end if;

  for v_publication in
    select * from public.benefit_operator_publications
    where reviewed_item_id=v_reviewed_item_id order by revision
  loop
    select pg_catalog.count(*) into v_count from public.benefit_operator_publication_sources
    where publication_id=v_publication.publication_id;
    if v_count not between 1 and 8 then
      raise exception 'operator publication must have between one and eight sources' using errcode='23514';
    end if;
    if exists(
      select 1 from public.benefit_operator_publication_sources source
      where source.publication_id=v_publication.publication_id and (
        source.checked_at>v_publication.reviewed_at or not (
          (v_publication.authority='official_source_reviewed' and source.source_kind in ('company_owned','public_agency','third_party_public'))
          or (v_publication.authority='operator_reviewed' and source.source_kind='third_party_public')
        )
      )
    ) then
      raise exception 'operator publication source kind does not match authority' using errcode='23514';
    end if;
    if v_publication.authority='official_source_reviewed' and not exists(
      select 1 from public.benefit_operator_publication_sources source
      where source.publication_id=v_publication.publication_id
        and source.source_kind in ('company_owned','public_agency')
    ) then
      raise exception 'operator publication source kind does not match authority' using errcode='23514';
    end if;

    select pg_catalog.count(*) into v_event_count
    from public.benefit_operator_publication_events
    where publication_id=v_publication.publication_id and event_type in ('approved','replaced');
    if v_event_count<>1 then
      raise exception 'operator publication requires one matching approval event' using errcode='23514';
    end if;
    select * into v_event from public.benefit_operator_publication_events
    where publication_id=v_publication.publication_id and event_type in ('approved','replaced');
    if v_event.source_count<>v_count then
      raise exception 'operator publication source count does not match approval event' using errcode='23514';
    end if;
    if v_event.publication_revision<>v_publication.revision
       or v_event.occurred_at<v_publication.reviewed_at
       or (v_publication.revision=1 and (v_event.event_type<>'approved' or v_event.predecessor_publication_id is not null))
       or (v_publication.revision>1 and (v_event.event_type<>'replaced' or v_event.predecessor_publication_id is distinct from v_publication.predecessor_publication_id)) then
      raise exception 'operator publication requires one matching approval event' using errcode='23514';
    end if;

    select pg_catalog.count(*) into v_event_count
    from public.benefit_operator_publication_events withdrawal
    where withdrawal.publication_id=v_publication.publication_id
      and withdrawal.event_type='withdrawn'
      and withdrawal.publication_revision=v_publication.revision
      and withdrawal.predecessor_publication_id is null
      and withdrawal.occurred_at>=v_event.occurred_at;
    if (v_publication.status='withdrawn' and v_event_count<>1)
       or (v_publication.status<>'withdrawn' and v_event_count<>0)
       or (select pg_catalog.count(*) from public.benefit_operator_publication_events all_events
           where all_events.publication_id=v_publication.publication_id)<>1+v_event_count then
      raise exception 'operator publication lifecycle events do not match final state' using errcode='23514';
    end if;
  end loop;
  return null;
end $$;

create trigger a_benefit_operator_review_batches_timestamps before insert or update on public.benefit_operator_review_batches for each row execute function private.validate_benefit_operator_authority_timestamps();
create trigger benefit_operator_review_batches_append_only before update or delete on public.benefit_operator_review_batches for each row execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_review_batches_no_truncate before truncate on public.benefit_operator_review_batches for each statement execute function private.reject_benefit_operator_ledger_change();
create trigger a_benefit_operator_reviewed_items_timestamps before insert or update on public.benefit_operator_reviewed_items for each row execute function private.validate_benefit_operator_authority_timestamps();
create trigger benefit_operator_reviewed_items_immutable before update on public.benefit_operator_reviewed_items for each row execute function private.reject_benefit_operator_reviewed_item_change();
create trigger benefit_operator_reviewed_items_append_only before delete on public.benefit_operator_reviewed_items for each row execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_reviewed_items_no_truncate before truncate on public.benefit_operator_reviewed_items for each statement execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_sources_append_only before update or delete on public.benefit_operator_publication_sources for each row execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_sources_no_truncate before truncate on public.benefit_operator_publication_sources for each statement execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_events_append_only before update or delete on public.benefit_operator_publication_events for each row execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_events_no_truncate before truncate on public.benefit_operator_publication_events for each statement execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_publications_immutable before update or delete on public.benefit_operator_publications for each row execute function private.reject_benefit_operator_publication_change();
create trigger benefit_operator_publications_no_truncate before truncate on public.benefit_operator_publications for each statement execute function private.reject_benefit_operator_ledger_change();
create trigger a_benefit_operator_publications_timestamps before insert or update on public.benefit_operator_publications for each row execute function private.validate_benefit_operator_authority_timestamps();
create trigger benefit_operator_publications_review_binding before insert on public.benefit_operator_publications for each row execute function private.enforce_benefit_operator_publication_review_binding();
create constraint trigger z_benefit_operator_publications_final_state after insert or update on public.benefit_operator_publications deferrable initially deferred for each row execute function private.enforce_benefit_operator_publication_final_state();
create trigger a_benefit_operator_sources_url before insert or update of url on public.benefit_operator_publication_sources for each row execute function private.validate_benefit_operator_publication_source_url();
create trigger b_benefit_operator_sources_timestamps before insert or update on public.benefit_operator_publication_sources for each row execute function private.validate_benefit_operator_authority_timestamps();
create trigger benefit_operator_sources_bounds before insert on public.benefit_operator_publication_sources for each row execute function private.enforce_benefit_operator_publication_source();
create constraint trigger z_benefit_operator_sources_final_state after insert or update or delete on public.benefit_operator_publication_sources deferrable initially deferred for each row execute function private.enforce_benefit_operator_publication_final_state();
create trigger a_benefit_operator_events_timestamps before insert or update on public.benefit_operator_publication_events for each row execute function private.validate_benefit_operator_authority_timestamps();
create trigger benefit_operator_events_binding before insert on public.benefit_operator_publication_events for each row execute function private.enforce_benefit_operator_publication_event();
create constraint trigger z_benefit_operator_events_final_state after insert on public.benefit_operator_publication_events deferrable initially deferred for each row execute function private.enforce_benefit_operator_publication_final_state();

-- A bounded immutable receipt is the idempotency authority for the service-only
-- apply RPC. It retains only public aggregate identifiers and fixed authority pins.
create table public.benefit_operator_apply_receipts (
  request_key text primary key check(char_length(request_key) between 1 and 200 and octet_length(request_key)<=800),
  request_sha256 text not null check(request_sha256~'^[0-9a-f]{64}$'),
  import_batch_sha256 text not null check(import_batch_sha256~'^[0-9a-f]{64}$'),
  reviewed_items_sha256 text not null check(reviewed_items_sha256~'^[0-9a-f]{64}$'),
  operator_publications_sha256 text not null check(operator_publications_sha256~'^[0-9a-f]{64}$'),
  operator_publication_sources_sha256 text not null check(operator_publication_sources_sha256~'^[0-9a-f]{64}$'),
  batch_id uuid not null,
  action text not null check(action in ('approve','replace','withdraw')),
  reviewed_item_count integer not null check(reviewed_item_count between 0 and 1000),
  publication_count integer not null check(publication_count between 0 and 1000),
  source_count integer not null check(source_count between 0 and 8000),
  result jsonb not null check(octet_length(result::text)<=4096),
  created_at timestamptz not null default clock_timestamp()
);
create trigger benefit_operator_apply_receipts_append_only before update or delete on public.benefit_operator_apply_receipts
for each row execute function private.reject_benefit_operator_ledger_change();
create trigger benefit_operator_apply_receipts_no_truncate before truncate on public.benefit_operator_apply_receipts
for each statement execute function private.reject_benefit_operator_ledger_change();

create function private.operator_apply_json_children(p_value json)
returns table(child_key text,child_value json)
language plpgsql immutable set search_path='' as $$
begin
  if pg_catalog.json_typeof(p_value)='object' then
    return query select e.key,e.value from pg_catalog.json_each(p_value) e;
  elsif pg_catalog.json_typeof(p_value)='array' then
    return query select null::text,e.value from pg_catalog.json_array_elements(p_value) e;
  end if;
end $$;

create function private.validate_operator_apply_raw_json(p_raw text)
returns jsonb language plpgsql immutable set search_path='' as $$
declare v_json json; v_result jsonb; v_nodes bigint; v_keys bigint;
begin
  if p_raw is null then raise exception 'operator apply payload invalid' using errcode='22023'; end if;
  if pg_catalog.octet_length(p_raw)>1048576 then
    raise exception 'operator apply payload too large' using errcode='22023';
  end if;
  begin v_json:=p_raw::json; exception when others then
    raise exception 'operator apply payload invalid' using errcode='22023';
  end;
  if pg_catalog.json_typeof(v_json)<>'object' then
    raise exception 'operator apply payload shape invalid' using errcode='22023';
  end if;
  with recursive walk(path,value,depth) as (
    select array[1]::integer[],v_json,0
    union all
    select w.path||c.ordinality::integer,c.child_value,w.depth+1
    from walk w cross join lateral private.operator_apply_json_children(w.value) with ordinality c(child_key,child_value,ordinality)
    where w.depth<13
  )
  select count(*),coalesce(sum(case when json_typeof(value)='object' then (select count(*) from json_each(value)) else 0 end),0)
    into v_nodes,v_keys from walk;
  if v_nodes>50000 or v_keys>50000 then raise exception 'operator apply structural bounds exceeded' using errcode='22023'; end if;
  if exists(with recursive walk(path,value,depth) as (
      select array[1]::integer[],v_json,0 union all
      select w.path||c.ordinality::integer,c.child_value,w.depth+1
      from walk w cross join lateral private.operator_apply_json_children(w.value) with ordinality c(child_key,child_value,ordinality)
      where w.depth<13)
    select 1 from walk where depth=13 and json_typeof(value) in ('object','array')) then
    raise exception 'operator apply structural bounds exceeded' using errcode='22023';
  end if;
  if exists(with recursive walk(path,value,depth) as (
      select array[1]::integer[],v_json,0 union all
      select w.path||c.ordinality::integer,c.child_value,w.depth+1
      from walk w cross join lateral private.operator_apply_json_children(w.value) with ordinality c(child_key,child_value,ordinality)
      where w.depth<13)
    select 1 from walk w cross join lateral json_each(w.value) e
    where json_typeof(w.value)='object' group by w.path,e.key having count(*)>1) then
    raise exception 'operator apply duplicate JSON key' using errcode='22023';
  end if;
  if exists(with recursive walk(path,value,depth) as (
      select array[1]::integer[],v_json,0 union all
      select w.path||c.ordinality::integer,c.child_value,w.depth+1
      from walk w cross join lateral private.operator_apply_json_children(w.value) with ordinality c(child_key,child_value,ordinality)
      where w.depth<13)
    select 1 from walk where (json_typeof(value)='array' and json_array_length(value)>8000)
      or (json_typeof(value)='string' and (char_length(value#>>'{}')>20000 or octet_length(value#>>'{}')>80000))) then
    raise exception 'operator apply structural bounds exceeded' using errcode='22023';
  end if;
  v_result:=v_json::jsonb;
  return v_result;
end $$;

create function private.operator_apply_exact_keys(p_value jsonb,p_keys text[])
returns boolean language sql immutable set search_path='' as $$
 select pg_catalog.jsonb_typeof(p_value)='object' and
   coalesce((select array_agg(key order by key collate "C") from jsonb_object_keys(p_value) key),'{}'::text[])=p_keys
$$;

create function private.operator_apply_fields_are_type(p_value jsonb,p_keys text[],p_type text)
returns boolean language sql immutable set search_path='' as $$
 select pg_catalog.jsonb_typeof(p_value)='object' and not exists(
   select 1 from unnest(p_keys) key where pg_catalog.jsonb_typeof(p_value->key) is distinct from p_type)
$$;

create function private.operator_apply_array_is_type(p_value jsonb,p_type text)
returns boolean language sql immutable set search_path='' as $$
 select pg_catalog.jsonb_typeof(p_value)='array' and not exists(
   select 1 from pg_catalog.jsonb_array_elements(p_value) value
   where pg_catalog.jsonb_typeof(value) is distinct from p_type)
$$;

create function private.operator_apply_canonical_json(p_value jsonb)
returns text language plpgsql immutable set search_path='' as $$
declare v_type text:=pg_catalog.jsonb_typeof(p_value); v_result text;
begin
 if v_type='object' then
  select '{'||coalesce(string_agg(to_jsonb(key)::text||':'||private.operator_apply_canonical_json(value),',' order by key collate "C"),'')||'}'
    into v_result from jsonb_each(p_value);
  return v_result;
 elsif v_type='array' then
  select '['||coalesce(string_agg(private.operator_apply_canonical_json(value),',' order by ordinality),'')||']'
    into v_result from jsonb_array_elements(p_value) with ordinality;
  return v_result;
 else return p_value::text;
 end if;
end $$;

create function public.apply_operator_benefit_import_v1(
 p_request_key text,p_envelope text,p_import_batch_sha256 text,p_reviewed_items_sha256 text,
 p_operator_publications_sha256 text,p_operator_publication_sources_sha256 text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v jsonb; v_bundle jsonb; v_batch jsonb; v_items jsonb; v_pubs jsonb; v_sources jsonb; v_transitions jsonb;
 v_action text; v_batch_id uuid; v_fingerprint text; v_existing public.benefit_operator_apply_receipts%rowtype;
 v_row jsonb; v_other jsonb; v_transition jsonb; v_item_id uuid; v_pub_id uuid; v_pred uuid; v_revision integer;
 v_reviewed_at timestamptz; v_now timestamptz:=transaction_timestamp(); v_result jsonb; v_digest text;
 v_item_count integer; v_pub_count integer; v_source_count integer; v_publication_source_count integer; v_event_type text;

 c_batch constant text[]:=array['approved_ids','candidate_inventory_sha256','candidate_manifest_sha256','counts','decision_bindings','decision_input_sha256','import_contract_sha256','import_contract_version','producer_id','rejected_decisions','review_inventory_sha256','reviewed_at','reviewer_id','reviewer_receipt_sha256','schema_version','source_registry_input_sha256'];
 c_item constant text[]:=array['candidate_id','candidate_inventory_sha256','category','currentness','decision_digest','decision_input_sha256','final_authority','import_schema_version','limitation_codes','producer_id','review_inventory_sha256','reviewed_at','reviewed_candidate_digest','reviewer_id','reviewer_receipt_sha256','source_binding_digest','source_registry_input_sha256'];
 c_pub constant text[]:=array['authority','candidate_id','candidate_inventory_sha256','category_id','company_id','condition_text','currentness','decision_digest','decision_input_sha256','description','eligibility_text','import_schema_version','limitation_codes','producer_id','review_inventory_sha256','reviewed_at','reviewed_candidate_digest','reviewer_id','reviewer_receipt_sha256','source_binding_digest','source_registry_input_sha256','title'];
 c_source constant text[]:=array['candidate_id','candidate_inventory_sha256','checked_at','company_id','decision_digest','decision_input_sha256','import_schema_version','ownership_scope','producer_id','record_digest','review_inventory_sha256','reviewed_at','reviewed_candidate_digest','reviewer_id','reviewer_receipt_sha256','rights_status','source_binding_digest','source_id','source_kind','source_registry_input_sha256','url'];
 c_common constant text[]:=array['candidate_inventory_sha256','source_registry_input_sha256','decision_input_sha256','reviewer_receipt_sha256','review_inventory_sha256','producer_id','reviewer_id','reviewed_at'];
begin
 if not ((session_user='postgres' and coalesce(current_setting('role',true),'none') in ('none','postgres'))
         or current_setting('role',true)='service_role') then
  raise exception 'operator apply is service only' using errcode='42501';
 end if;
 if p_request_key is null or p_request_key!~'^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$' or octet_length(p_request_key)>800
    or p_import_batch_sha256!~'^[0-9a-f]{64}$' or p_reviewed_items_sha256!~'^[0-9a-f]{64}$'
    or p_operator_publications_sha256!~'^[0-9a-f]{64}$' or p_operator_publication_sources_sha256!~'^[0-9a-f]{64}$' then
  raise exception 'operator apply authority pins invalid' using errcode='22023';
 end if;
 v:=private.validate_operator_apply_raw_json(p_envelope);
 if not private.operator_apply_exact_keys(v,array['action','batch_id','bundle','schema_version','transitions'])
    or not private.operator_apply_fields_are_type(v,array['action','batch_id','schema_version'],'string')
    or v->>'schema_version'<>'operator-benefit-apply-envelope-v1'
    or jsonb_typeof(v->'bundle')<>'object'
    or not private.operator_apply_exact_keys(v->'bundle',array['import_batch','operator_publication_sources','operator_publications','reviewed_items'])
    or jsonb_typeof(v->'transitions')<>'array' then
  raise exception 'operator apply payload shape invalid' using errcode='22023';
 end if;
 v_action:=v->>'action'; if v_action not in ('approve','replace','withdraw') then raise exception 'operator apply payload shape invalid' using errcode='22023'; end if;
 begin v_batch_id:=(v->>'batch_id')::uuid; exception when others then raise exception 'operator apply payload invalid' using errcode='22023'; end;
 v_bundle:=v->'bundle'; v_batch:=v_bundle->'import_batch'; v_items:=v_bundle->'reviewed_items';
 v_pubs:=v_bundle->'operator_publications'; v_sources:=v_bundle->'operator_publication_sources'; v_transitions:=v->'transitions';
 if not private.operator_apply_exact_keys(v_batch,c_batch) or jsonb_typeof(v_items)<>'array' or jsonb_typeof(v_pubs)<>'array' or jsonb_typeof(v_sources)<>'array' then
  raise exception 'operator apply payload shape invalid' using errcode='22023';
 end if;
 v_item_count:=jsonb_array_length(v_items); v_pub_count:=jsonb_array_length(v_pubs); v_source_count:=jsonb_array_length(v_sources);
 if v_item_count not between 1 and 1000 or v_pub_count<>v_item_count or jsonb_array_length(v_transitions)<>v_item_count
    or v_source_count not between v_item_count and 8000 then raise exception 'operator apply collection bounds exceeded' using errcode='22023'; end if;
 -- Recompute exact Task 5 canonical artifact bytes. JSONL always ends in LF.
 if encode(extensions.digest(convert_to(private.operator_apply_canonical_json(v_batch)||chr(10),'utf8'),'sha256'),'hex')<>p_import_batch_sha256
    or encode(extensions.digest(convert_to((select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) from jsonb_array_elements(v_items) with ordinality),'utf8'),'sha256'),'hex')<>p_reviewed_items_sha256
    or encode(extensions.digest(convert_to((select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) from jsonb_array_elements(v_pubs) with ordinality),'utf8'),'sha256'),'hex')<>p_operator_publications_sha256
    or encode(extensions.digest(convert_to((select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) from jsonb_array_elements(v_sources) with ordinality),'utf8'),'sha256'),'hex')<>p_operator_publication_sources_sha256 then
  raise exception 'operator apply authority digest mismatch' using errcode='22023';
 end if;
 if not private.operator_apply_fields_are_type(v_batch,array['schema_version','import_contract_version','import_contract_sha256',
      'candidate_inventory_sha256','candidate_manifest_sha256','source_registry_input_sha256','decision_input_sha256',
      'reviewer_receipt_sha256','review_inventory_sha256','producer_id','reviewer_id','reviewed_at'],'string')
    or v_batch->>'schema_version'<>'operator-benefit-import-v1'
    or v_batch->>'import_contract_version'<>'operator-benefit-public-import-v1'
    or v_batch->>'import_contract_sha256'<>'185a9318fc5f4f1453370fae22f3afcf3f59fe229297968e95210c4ff0977a69'
    or jsonb_typeof(v_batch->'producer_id')<>'string' or jsonb_typeof(v_batch->'reviewer_id')<>'string'
    or jsonb_typeof(v_batch->'reviewed_at')<>'string'
    or v_batch->>'reviewed_at'!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
    or v_batch->>'producer_id'=v_batch->>'reviewer_id'
    or v_batch->>'producer_id'!~'^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$'
    or v_batch->>'reviewer_id'!~'^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$'
    or v_batch->>'candidate_inventory_sha256'!~'^[0-9a-f]{64}$'
    or v_batch->>'candidate_manifest_sha256'!~'^[0-9a-f]{64}$'
    or v_batch->>'source_registry_input_sha256'!~'^[0-9a-f]{64}$'
    or v_batch->>'decision_input_sha256'!~'^[0-9a-f]{64}$'
    or v_batch->>'reviewer_receipt_sha256'!~'^[0-9a-f]{64}$'
    or v_batch->>'review_inventory_sha256'!~'^[0-9a-f]{64}$'
    or not private.operator_apply_array_is_type(v_batch->'approved_ids','string')
    or jsonb_typeof(v_batch->'decision_bindings')<>'array'
    or jsonb_typeof(v_batch->'rejected_decisions')<>'array' or jsonb_typeof(v_batch->'counts')<>'object' then
  raise exception 'operator apply authority binding invalid' using errcode='22023';
 end if;
 begin v_reviewed_at:=(v_batch->>'reviewed_at')::timestamptz; exception when others then raise exception 'operator apply payload invalid' using errcode='22023'; end;
 if not isfinite(v_reviewed_at) or v_reviewed_at>v_now
    or v_batch->'counts' is distinct from jsonb_build_object('approved',v_item_count,'publications',v_pub_count,
      'rejected',jsonb_array_length(v_batch->'rejected_decisions'),'sources',v_source_count)
    or v_batch->'approved_ids' is distinct from (select jsonb_agg(value->>'candidate_id' order by ordinality) from jsonb_array_elements(v_items) with ordinality)
    or v_batch->'approved_ids' is distinct from (select jsonb_agg(value->>'candidate_id' order by ordinality) from jsonb_array_elements(v_pubs) with ordinality)
    or jsonb_array_length(v_batch->'decision_bindings')<>v_item_count+jsonb_array_length(v_batch->'rejected_decisions') then
  raise exception 'operator apply authority binding invalid' using errcode='22023';
 end if;
 for v_row in select value from jsonb_array_elements(v_items) loop
  if not private.operator_apply_exact_keys(v_row,c_item) then raise exception 'operator apply item shape invalid' using errcode='22023'; end if;
  if not private.operator_apply_fields_are_type(v_row,array['candidate_id','candidate_inventory_sha256','category','currentness',
       'decision_digest','decision_input_sha256','final_authority','import_schema_version','producer_id','review_inventory_sha256',
       'reviewed_at','reviewed_candidate_digest','reviewer_id','reviewer_receipt_sha256','source_binding_digest',
       'source_registry_input_sha256'],'string')
     or jsonb_typeof(v_row->'candidate_id')<>'string'
     or v_row->>'candidate_id'!~'^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Z0-9](?:[A-Z0-9._:-]{0,198}[A-Z0-9])?)$'
     or char_length(v_row->>'candidate_id') not between 1 and 200 or octet_length(v_row->>'candidate_id')>800
     or not private.operator_apply_array_is_type(v_row->'limitation_codes','string')
     or v_row->>'category' not in ('leave','family','health','growth','housing','commute','remote','retirement','meals','inclusion')
     or v_row->>'final_authority' not in ('official_source_reviewed','operator_reviewed')
     or not private.valid_operator_limitation_codes(array(select jsonb_array_elements_text(v_row->'limitation_codes')),v_row->>'currentness')
     or v_row->>'reviewed_candidate_digest'!~'^[0-9a-f]{64}$' or v_row->>'source_binding_digest'!~'^[0-9a-f]{64}$'
     or v_row->>'decision_digest'!~'^[0-9a-f]{64}$' then raise exception 'operator apply authority binding invalid' using errcode='22023'; end if;
  if v_row->>'import_schema_version'<>v_batch->>'schema_version'
     or exists(select 1 from unnest(c_common) k where v_row->k is distinct from v_batch->k)
     or not exists(select 1 from jsonb_array_elements(v_batch->'decision_bindings') d where d->>'candidate_id'=v_row->>'candidate_id' and d->>'decision'='approved'
       and d->>'reviewed_candidate_digest'=v_row->>'reviewed_candidate_digest' and d->>'source_binding_digest'=v_row->>'source_binding_digest' and d->>'decision_digest'=v_row->>'decision_digest') then
   raise exception 'operator apply authority binding invalid' using errcode='22023';
  end if;
 end loop;
 for v_row in select value from jsonb_array_elements(v_pubs) loop
  if not private.operator_apply_exact_keys(v_row,c_pub) then raise exception 'operator apply publication shape invalid' using errcode='22023'; end if;
  if not private.operator_apply_fields_are_type(v_row,array['authority','candidate_id','candidate_inventory_sha256','category_id',
       'company_id','currentness','decision_digest','decision_input_sha256','description','import_schema_version','producer_id',
       'review_inventory_sha256','reviewed_at','reviewed_candidate_digest','reviewer_id','reviewer_receipt_sha256',
       'source_binding_digest','source_registry_input_sha256','title'],'string')
     or jsonb_typeof(v_row->'eligibility_text') not in ('null','string')
     or jsonb_typeof(v_row->'condition_text') not in ('null','string')
     or jsonb_typeof(v_row->'candidate_id')<>'string'
     or v_row->>'candidate_id'!~'^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Z0-9](?:[A-Z0-9._:-]{0,198}[A-Z0-9])?)$'
     or jsonb_typeof(v_row->'company_id')<>'string'
     or jsonb_typeof(v_row->'title')<>'string' or jsonb_typeof(v_row->'description')<>'string'
     or not private.operator_apply_array_is_type(v_row->'limitation_codes','string')
     or char_length(v_row->>'company_id') not between 1 and 200 or octet_length(v_row->>'company_id')>800
     or char_length(v_row->>'title') not between 1 and 200 or octet_length(v_row->>'title')>800 or v_row->>'title'<>btrim(v_row->>'title')
     or char_length(v_row->>'description') not between 1 and 5000 or octet_length(v_row->>'description')>20000 or v_row->>'description'<>btrim(v_row->>'description')
     or (v_row->'eligibility_text'<>'null'::jsonb and (char_length(v_row->>'eligibility_text') not between 1 and 2000 or octet_length(v_row->>'eligibility_text')>8000 or v_row->>'eligibility_text'<>btrim(v_row->>'eligibility_text')))
     or (v_row->'condition_text'<>'null'::jsonb and (char_length(v_row->>'condition_text') not between 1 and 2000 or octet_length(v_row->>'condition_text')>8000 or v_row->>'condition_text'<>btrim(v_row->>'condition_text')))
     or not private.valid_operator_limitation_codes(array(select jsonb_array_elements_text(v_row->'limitation_codes')),v_row->>'currentness') then
    raise exception 'operator apply authority binding invalid' using errcode='22023'; end if;
  if v_row->>'import_schema_version'<>v_batch->>'schema_version'
     or exists(select 1 from unnest(c_common) k where v_row->k is distinct from v_batch->k)
     or not exists(select 1 from jsonb_array_elements(v_items) i where i->>'candidate_id'=v_row->>'candidate_id'
       and i->>'category'=v_row->>'category_id' and i->>'final_authority'=v_row->>'authority'
       and i->>'currentness'=v_row->>'currentness' and i->'limitation_codes'=v_row->'limitation_codes'
       and i->>'reviewed_candidate_digest'=v_row->>'reviewed_candidate_digest' and i->>'source_binding_digest'=v_row->>'source_binding_digest' and i->>'decision_digest'=v_row->>'decision_digest') then
   raise exception 'operator apply authority binding invalid' using errcode='22023';
  end if;
 end loop;
 for v_row in select value from jsonb_array_elements(v_sources) loop
  if not private.operator_apply_exact_keys(v_row,c_source) then raise exception 'operator apply source shape invalid' using errcode='22023'; end if;
  if not private.operator_apply_fields_are_type(v_row,array['candidate_id','candidate_inventory_sha256','checked_at','company_id',
       'decision_digest','decision_input_sha256','import_schema_version','ownership_scope','producer_id','record_digest',
       'review_inventory_sha256','reviewed_at','reviewed_candidate_digest','reviewer_id','reviewer_receipt_sha256','rights_status',
       'source_binding_digest','source_id','source_kind','source_registry_input_sha256','url'],'string')
     or jsonb_typeof(v_row->'candidate_id')<>'string' or jsonb_typeof(v_row->'source_id')<>'string'
     or jsonb_typeof(v_row->'company_id')<>'string' or jsonb_typeof(v_row->'checked_at')<>'string'
     or v_row->>'candidate_id'!~'^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Z0-9](?:[A-Z0-9._:-]{0,198}[A-Z0-9])?)$'
     or v_row->>'checked_at'!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
     or char_length(v_row->>'source_id') not between 1 and 200 or octet_length(v_row->>'source_id')>800 or v_row->>'source_id'<>btrim(v_row->>'source_id')
     or char_length(v_row->>'company_id') not between 1 and 200 or octet_length(v_row->>'company_id')>800
     or v_row->>'source_kind' not in ('company_owned','public_agency','third_party_public')
     or v_row->>'ownership_scope' not in ('exact_entity','public_agency_exact_record','group_only','unresolved','third_party')
     or v_row->>'rights_status' not in ('paraphrase_allowed','quote_allowed','discovery_only','prohibited')
     or char_length(v_row->>'ownership_scope') not between 1 and 200 or octet_length(v_row->>'ownership_scope')>800
     or char_length(v_row->>'rights_status') not between 1 and 200 or octet_length(v_row->>'rights_status')>800
     or not private.is_operator_public_https_url(v_row->>'url') or v_row->>'record_digest'!~'^[0-9a-f]{64}$' then
    raise exception 'operator apply authority binding invalid' using errcode='22023'; end if;
  if v_row->>'import_schema_version'<>v_batch->>'schema_version'
     or exists(select 1 from unnest(c_common) k where v_row->k is distinct from v_batch->k)
     or not exists(select 1 from jsonb_array_elements(v_pubs) p where p->>'candidate_id'=v_row->>'candidate_id'
       and p->>'company_id'=v_row->>'company_id' and p->>'source_binding_digest'=v_row->>'source_binding_digest'
       and v_row->>'rights_status' in ('paraphrase_allowed','quote_allowed')
       and ((p->>'authority'='official_source_reviewed'
             and (v_row->>'source_kind',v_row->>'ownership_scope') in
                 (('company_owned','exact_entity'),('public_agency','public_agency_exact_record'),
                  ('third_party_public','third_party')))
            or (p->>'authority'='operator_reviewed'
                and (v_row->>'source_kind',v_row->>'ownership_scope')=('third_party_public','third_party')))) then
   raise exception 'operator apply authority binding invalid' using errcode='22023';
  end if;
  begin if (v_row->>'checked_at')::timestamptz>v_reviewed_at then raise exception 'operator apply authority binding invalid' using errcode='22023'; end if;
  exception when invalid_text_representation or datetime_field_overflow then raise exception 'operator apply payload invalid' using errcode='22023'; end;
 end loop;
 for v_row in select value from jsonb_array_elements(v_batch->'decision_bindings') loop
  if not private.operator_apply_exact_keys(v_row,array['candidate_id','decision','decision_digest','reviewed_candidate_digest','source_binding_digest'])
     or not private.operator_apply_fields_are_type(v_row,array['candidate_id','decision','decision_digest','reviewed_candidate_digest','source_binding_digest'],'string')
     or v_row->>'decision' not in ('approved','rejected') or v_row->>'decision_digest'!~'^[0-9a-f]{64}$'
     or v_row->>'reviewed_candidate_digest'!~'^[0-9a-f]{64}$' or v_row->>'source_binding_digest'!~'^[0-9a-f]{64}$' then
   raise exception 'operator apply authority binding invalid' using errcode='22023'; end if;
 end loop;
 for v_row in select value from jsonb_array_elements(v_batch->'rejected_decisions') loop
  if not private.operator_apply_exact_keys(v_row,array['candidate_id','decision_digest'])
     or not private.operator_apply_fields_are_type(v_row,array['candidate_id','decision_digest'],'string')
     or v_row->>'decision_digest'!~'^[0-9a-f]{64}$' then
   raise exception 'operator apply authority binding invalid' using errcode='22023'; end if;
 end loop;
 if not private.operator_apply_exact_keys(v_batch->'counts',array['approved','publications','rejected','sources']) then
  raise exception 'operator apply authority binding invalid' using errcode='22023'; end if;
 if not private.operator_apply_fields_are_type(v_batch->'counts',array['approved','publications','rejected','sources'],'number')
    or exists(select 1 from jsonb_each(v_batch->'counts') where value::text!~'^(0|[1-9][0-9]*)$') then
  raise exception 'operator apply authority binding invalid' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(v_pubs) p where
      (select count(*) from jsonb_array_elements(v_sources) s where s->>'candidate_id'=p->>'candidate_id') not between 1 and 8)
    or exists(select 1 from jsonb_array_elements(v_pubs) p where p->>'authority'='official_source_reviewed'
      and not exists(select 1 from jsonb_array_elements(v_sources) s where s->>'candidate_id'=p->>'candidate_id'
        and (s->>'source_kind',s->>'ownership_scope') in
          (('company_owned','exact_entity'),('public_agency','public_agency_exact_record'))))
    or exists(select 1 from jsonb_array_elements(v_items) group by value->>'candidate_id' having count(*)>1)
    or exists(select 1 from jsonb_array_elements(v_sources) group by value->>'candidate_id',value->>'source_id' having count(*)>1)
    or exists(select 1 from jsonb_array_elements(v_batch->'decision_bindings') group by value->>'candidate_id' having count(*)>1)
    or exists(select 1 from jsonb_array_elements(v_batch->'rejected_decisions') r where not exists(
      select 1 from jsonb_array_elements(v_batch->'decision_bindings') d where d->>'candidate_id'=r->>'candidate_id' and d->>'decision'='rejected' and d->>'decision_digest'=r->>'decision_digest')) then
  raise exception 'operator apply authority binding invalid' using errcode='22023';
 end if;
 for v_transition in select value from jsonb_array_elements(v_transitions) loop
  if not private.operator_apply_exact_keys(v_transition,array['candidate_id','predecessor_publication_id','publication_id','reviewed_item_id','revision'])
     or jsonb_typeof(v_transition->'candidate_id')<>'string'
     or jsonb_typeof(v_transition->'reviewed_item_id')<>'string'
     or jsonb_typeof(v_transition->'publication_id')<>'string'
     or jsonb_typeof(v_transition->'revision')<>'number'
     or (v_transition->'revision')::text!~'^(0|[1-9][0-9]*)$'
     or jsonb_typeof(v_transition->'predecessor_publication_id') not in ('null','string')
     or v_transition->>'reviewed_item_id'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or v_transition->>'publication_id'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or (v_transition->'predecessor_publication_id'<>'null'::jsonb and
         v_transition->>'predecessor_publication_id'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     or not exists(select 1 from jsonb_array_elements(v_items) i where i->>'candidate_id'=v_transition->>'candidate_id') then
    raise exception 'operator apply transition shape invalid' using errcode='22023';
  end if;
  begin v_item_id:=(v_transition->>'reviewed_item_id')::uuid; v_pub_id:=(v_transition->>'publication_id')::uuid;
    v_pred:=(v_transition->>'predecessor_publication_id')::uuid; v_revision:=(v_transition->>'revision')::integer;
  exception when others then raise exception 'operator apply payload invalid' using errcode='22023'; end;
  if v_revision not between 1 and 10000 or (v_action='approve' and (v_revision<>1 or v_pred is not null))
     or (v_action in ('replace','withdraw') and (v_revision<1)) then raise exception 'operator apply transition invalid' using errcode='22023'; end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(v_transitions) group by value->>'candidate_id' having count(*)>1)
    or (select jsonb_agg(value->>'candidate_id' order by ordinality) from jsonb_array_elements(v_transitions) with ordinality) is distinct from v_batch->'approved_ids' then
  raise exception 'operator apply transition invalid' using errcode='22023';
 end if;
 v_fingerprint:=encode(extensions.digest(convert_to(jsonb_build_array('operator-benefit-apply-request-v1',p_request_key,p_envelope,
   p_import_batch_sha256,p_reviewed_items_sha256,p_operator_publications_sha256,p_operator_publication_sources_sha256)::text,'utf8'),'sha256'),'hex');
 -- Lock classes: request -> batch -> immutable import digest -> sorted reviewed-item lineages. No authority read precedes these locks.
 perform pg_advisory_xact_lock(hashtextextended('benefit-operator-apply-request:'||p_request_key,0));
 perform pg_advisory_xact_lock(hashtextextended('benefit-operator-apply-batch:'||v_batch_id::text,0));
 perform pg_advisory_xact_lock(hashtextextended('benefit-operator-apply-import:'||p_import_batch_sha256,0));
 for v_item_id in select distinct (value->>'reviewed_item_id')::uuid from jsonb_array_elements(v_transitions) order by 1 loop
  perform pg_advisory_xact_lock(hashtextextended('benefit-operator-publication-lineage:'||v_item_id::text,0));
 end loop;
 select * into v_existing from public.benefit_operator_apply_receipts where request_key=p_request_key;
 if found then
  if v_existing.request_sha256<>v_fingerprint then raise exception 'operator apply request identity conflict' using errcode='23505'; end if;
  return v_existing.result||jsonb_build_object('status','replayed');
 end if;
 -- Locked preflight: resolve external company bindings and compare every stored
 -- authority/public field before the first INSERT or UPDATE.
 if exists(select 1 from jsonb_array_elements(v_pubs) p
   left join public.benefit_companies c on c.company_id=p->>'company_id'
   where c.company_id is null) then
  raise exception 'operator apply authority binding invalid' using errcode='22023';
 end if;
 if v_action<>'approve' and not exists(
   select 1 from public.benefit_operator_review_batches b where b.batch_id=v_batch_id
    and b.import_schema_version=v_batch->>'schema_version'
    and b.import_contract_version=v_batch->>'import_contract_version'
    and b.import_contract_sha256=v_batch->>'import_contract_sha256'
    and b.candidate_inventory_sha256=v_batch->>'candidate_inventory_sha256'
    and b.candidate_manifest_sha256=v_batch->>'candidate_manifest_sha256'
    and b.source_registry_input_sha256=v_batch->>'source_registry_input_sha256'
    and b.decision_input_sha256=v_batch->>'decision_input_sha256'
    and b.reviewer_receipt_sha256=v_batch->>'reviewer_receipt_sha256'
    and b.review_inventory_sha256=v_batch->>'review_inventory_sha256'
    and b.producer_id=v_batch->>'producer_id' and b.reviewer_id=v_batch->>'reviewer_id'
    and b.approved_ids=v_batch->'approved_ids' and b.decision_bindings=v_batch->'decision_bindings'
    and b.rejected_decisions=v_batch->'rejected_decisions' and b.counts=v_batch->'counts'
    and b.import_batch_sha256=p_import_batch_sha256 and b.reviewed_items_sha256=p_reviewed_items_sha256
    and b.operator_publications_sha256=p_operator_publications_sha256
    and b.operator_publication_sources_sha256=p_operator_publication_sources_sha256
    and b.reviewed_at=v_reviewed_at
 ) then
  raise exception 'operator apply authority binding conflict' using errcode='23505';
 end if;
 if v_action<>'approve' and exists(
   select 1 from jsonb_array_elements(v_transitions) t
   join jsonb_array_elements(v_pubs) x on x->>'candidate_id'=t->>'candidate_id'
   left join public.benefit_operator_publications p on p.publication_id=case when v_action='replace'
      then (t->>'predecessor_publication_id')::uuid else (t->>'publication_id')::uuid end
   where p.publication_id is null or p.reviewed_item_id<>(t->>'reviewed_item_id')::uuid
      or p.company_id<>x->>'company_id' or p.candidate_id<>x->>'candidate_id'
      or p.category_id<>x->>'category_id' or p.authority<>x->>'authority'
      or p.title<>x->>'title' or p.description<>x->>'description'
      or p.eligibility_text is distinct from x->>'eligibility_text'
      or p.condition_text is distinct from x->>'condition_text'
      or p.currentness<>x->>'currentness' or to_jsonb(p.limitation_codes)<>x->'limitation_codes'
      or p.observed_at is not null or p.reviewed_at<>v_reviewed_at or p.status<>'active'
      or (v_action='replace' and p.revision<>(t->>'revision')::integer-1)
      or (v_action='withdraw' and p.revision<>(t->>'revision')::integer)
 ) then
  raise exception 'operator apply authority binding conflict' using errcode='23505';
 end if;
 if v_action<>'approve' and (
   exists(
    select 1 from jsonb_array_elements(v_transitions) t
    join public.benefit_operator_publication_sources s on s.publication_id=case when v_action='replace'
      then (t->>'predecessor_publication_id')::uuid else (t->>'publication_id')::uuid end
    where not exists(
      select 1 from jsonb_array_elements(v_sources) x
      join jsonb_array_elements(v_pubs) p on p->>'candidate_id'=x->>'candidate_id'
      where x->>'candidate_id'=t->>'candidate_id' and x->>'source_id'=s.source_id
        and x->>'source_kind'=s.source_kind and x->>'ownership_scope'=s.ownership_scope
        and x->>'rights_status'=s.rights_status and p->>'title'=s.title and x->>'url'=s.url
        and s.observed_at is null and (x->>'checked_at')::timestamptz=s.checked_at
        and x->>'record_digest'=s.source_record_digest))
   or exists(
    select 1 from jsonb_array_elements(v_sources) x
    join jsonb_array_elements(v_transitions) t on t->>'candidate_id'=x->>'candidate_id'
    left join public.benefit_operator_publication_sources s on s.publication_id=case when v_action='replace'
      then (t->>'predecessor_publication_id')::uuid else (t->>'publication_id')::uuid end
      and s.source_id=x->>'source_id'
    where s.publication_id is null)
 ) then
  raise exception 'operator apply authority binding conflict' using errcode='23505';
 end if;
 if exists(select 1 from jsonb_array_elements(v_transitions) group by value->>'reviewed_item_id' having count(*)>1)
    or exists(select 1 from jsonb_array_elements(v_transitions) group by value->>'publication_id' having count(*)>1) then
  raise exception 'operator apply transition invalid' using errcode='22023';
 end if;
 if v_action='approve' and (
    exists(select 1 from public.benefit_operator_review_batches where batch_id=v_batch_id)
    or exists(select 1 from public.benefit_operator_review_batches b
      where (b.import_contract_sha256,b.candidate_inventory_sha256,b.reviewer_receipt_sha256)=
       (v_batch->>'import_contract_sha256',v_batch->>'candidate_inventory_sha256',v_batch->>'reviewer_receipt_sha256'))
    or exists(select 1 from jsonb_array_elements(v_transitions) t join public.benefit_operator_reviewed_items i on i.reviewed_item_id=(t->>'reviewed_item_id')::uuid)
    or exists(select 1 from jsonb_array_elements(v_transitions) t join public.benefit_operator_publications p on p.publication_id=(t->>'publication_id')::uuid)
 ) then
  raise exception 'operator apply lineage conflict' using errcode='23505';
 end if;
 if v_action='replace' and exists(
   select 1 from jsonb_array_elements(v_transitions) t
   join public.benefit_operator_publications p on p.publication_id=(t->>'publication_id')::uuid
 ) then
  raise exception 'operator apply lineage conflict' using errcode='23505';
 end if;
 if v_action in ('approve','replace') and exists(
   select 1 from jsonb_array_elements(v_transitions) t
   join jsonb_array_elements(v_pubs) x on x->>'candidate_id'=t->>'candidate_id'
   join public.benefit_operator_publications p on p.company_id=x->>'company_id'
    and p.candidate_id=x->>'candidate_id' and p.revision=(t->>'revision')::integer
 ) then
  raise exception 'operator apply lineage conflict' using errcode='23505';
 end if;
 if v_action='approve' then
  insert into public.benefit_operator_review_batches(batch_id,import_schema_version,import_contract_version,import_contract_sha256,
   candidate_inventory_sha256,candidate_manifest_sha256,source_registry_input_sha256,decision_input_sha256,reviewer_receipt_sha256,
   review_inventory_sha256,producer_id,reviewer_id,approved_ids,decision_bindings,rejected_decisions,counts,
   import_batch_sha256,reviewed_items_sha256,operator_publications_sha256,operator_publication_sources_sha256,reviewed_at)
  values(v_batch_id,v_batch->>'schema_version',v_batch->>'import_contract_version',v_batch->>'import_contract_sha256',
   v_batch->>'candidate_inventory_sha256',v_batch->>'candidate_manifest_sha256',v_batch->>'source_registry_input_sha256',
   v_batch->>'decision_input_sha256',v_batch->>'reviewer_receipt_sha256',v_batch->>'review_inventory_sha256',
   v_batch->>'producer_id',v_batch->>'reviewer_id',v_batch->'approved_ids',v_batch->'decision_bindings',v_batch->'rejected_decisions',v_batch->'counts',
   p_import_batch_sha256,p_reviewed_items_sha256,p_operator_publications_sha256,p_operator_publication_sources_sha256,v_reviewed_at);
  insert into public.benefit_operator_reviewed_items(reviewed_item_id,batch_id,candidate_id,company_id,category_id,authority,currentness,
    limitation_codes,reviewed_candidate_digest,source_binding_digest,decision_digest)
  select (t->>'reviewed_item_id')::uuid,v_batch_id,i->>'candidate_id',p->>'company_id',i->>'category',i->>'final_authority',i->>'currentness',
    array(select jsonb_array_elements_text(i->'limitation_codes')),i->>'reviewed_candidate_digest',i->>'source_binding_digest',i->>'decision_digest'
  from jsonb_array_elements(v_items) i join jsonb_array_elements(v_pubs) p on p->>'candidate_id'=i->>'candidate_id'
   join jsonb_array_elements(v_transitions) t on t->>'candidate_id'=i->>'candidate_id';
 else
  if exists(select 1 from jsonb_array_elements(v_transitions) t join jsonb_array_elements(v_items) i on i->>'candidate_id'=t->>'candidate_id'
    join jsonb_array_elements(v_pubs) p on p->>'candidate_id'=t->>'candidate_id'
    left join public.benefit_operator_reviewed_items x on x.reviewed_item_id=(t->>'reviewed_item_id')::uuid
    where x.reviewed_item_id is null or x.batch_id<>v_batch_id or x.candidate_id<>i->>'candidate_id' or x.company_id<>p->>'company_id'
      or x.category_id<>i->>'category' or x.authority<>i->>'final_authority' or x.currentness<>i->>'currentness'
      or to_jsonb(x.limitation_codes)<>i->'limitation_codes' or x.reviewed_candidate_digest<>i->>'reviewed_candidate_digest'
      or x.source_binding_digest<>i->>'source_binding_digest' or x.decision_digest<>i->>'decision_digest') then
   raise exception 'operator apply authority binding conflict' using errcode='23505';
  end if;
 end if;
 if v_action in ('approve','replace') then
  for v_transition in select value from jsonb_array_elements(v_transitions) loop
   v_item_id:=(v_transition->>'reviewed_item_id')::uuid; v_pub_id:=(v_transition->>'publication_id')::uuid;
   v_pred:=(v_transition->>'predecessor_publication_id')::uuid; v_revision:=(v_transition->>'revision')::integer;
   select value into v_row from jsonb_array_elements(v_pubs) where value->>'candidate_id'=v_transition->>'candidate_id';
   if v_action='replace' then
    if v_pred is null or not exists(select 1 from public.benefit_operator_publications where publication_id=v_pred and reviewed_item_id=v_item_id and revision=v_revision-1 and status='active') then
     raise exception 'operator apply lineage conflict' using errcode='23505'; end if;
    update public.benefit_operator_publications set status='superseded' where publication_id=v_pred;
   end if;
   insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,
    description,eligibility_text,condition_text,currentness,limitation_codes,revision,status,predecessor_publication_id,observed_at,reviewed_at)
   values(v_pub_id,v_item_id,v_row->>'company_id',v_row->>'candidate_id',v_row->>'category_id',v_row->>'authority',v_row->>'title',
    v_row->>'description',v_row->>'eligibility_text',v_row->>'condition_text',v_row->>'currentness',
    array(select jsonb_array_elements_text(v_row->'limitation_codes')),v_revision,'active',v_pred,null,v_reviewed_at);
   insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,ownership_scope,rights_status,title,url,observed_at,checked_at,source_record_digest)
   select v_pub_id,s->>'source_id',s->>'source_kind',s->>'ownership_scope',s->>'rights_status',v_row->>'title',s->>'url',null,
     (s->>'checked_at')::timestamptz,s->>'record_digest' from jsonb_array_elements(v_sources) s where s->>'candidate_id'=v_row->>'candidate_id';
   select count(*) into v_publication_source_count from jsonb_array_elements(v_sources) s where s->>'candidate_id'=v_row->>'candidate_id';
   v_event_type:=case when v_revision=1 then 'approved' else 'replaced' end;
   v_digest:=encode(extensions.digest(convert_to(private.operator_apply_canonical_json(v_row),'utf8'),'sha256'),'hex');
   insert into public.benefit_operator_publication_events(event_id,publication_id,publication_revision,event_type,from_status,to_status,
     predecessor_publication_id,source_count,publication_digest,occurred_at)
   values(extensions.gen_random_uuid(),v_pub_id,v_revision,v_event_type,null,'active',v_pred,v_publication_source_count,v_digest,greatest(v_now,v_reviewed_at));
  end loop;
 else
  for v_transition in select value from jsonb_array_elements(v_transitions) loop
   v_item_id:=(v_transition->>'reviewed_item_id')::uuid; v_pub_id:=(v_transition->>'publication_id')::uuid; v_revision:=(v_transition->>'revision')::integer;
   select value into v_row from jsonb_array_elements(v_pubs) where value->>'candidate_id'=v_transition->>'candidate_id';
   if not exists(select 1 from public.benefit_operator_publications p where p.publication_id=v_pub_id and p.reviewed_item_id=v_item_id
      and p.revision=v_revision and p.status='active' and p.company_id=v_row->>'company_id' and p.candidate_id=v_row->>'candidate_id'
      and p.title=v_row->>'title' and p.description=v_row->>'description' and p.currentness=v_row->>'currentness') then
    raise exception 'operator apply lineage conflict' using errcode='23505'; end if;
   update public.benefit_operator_publications set status='withdrawn' where publication_id=v_pub_id;
   v_digest:=encode(extensions.digest(convert_to(private.operator_apply_canonical_json(v_row),'utf8'),'sha256'),'hex');
   insert into public.benefit_operator_publication_events(event_id,publication_id,publication_revision,event_type,from_status,to_status,
     predecessor_publication_id,source_count,publication_digest,occurred_at)
   values(extensions.gen_random_uuid(),v_pub_id,v_revision,'withdrawn','active','withdrawn',null,null,v_digest,v_now);
  end loop;
 end if;
 set constraints all immediate; set constraints all deferred;
 -- Complete bidirectional equality over the request-owned projection.
 if (v_action='approve' and (
    not exists(select 1 from public.benefit_operator_review_batches b where b.batch_id=v_batch_id
      and b.import_schema_version=v_batch->>'schema_version' and b.import_contract_version=v_batch->>'import_contract_version'
      and b.import_contract_sha256=v_batch->>'import_contract_sha256' and b.candidate_inventory_sha256=v_batch->>'candidate_inventory_sha256'
      and b.candidate_manifest_sha256=v_batch->>'candidate_manifest_sha256' and b.source_registry_input_sha256=v_batch->>'source_registry_input_sha256'
      and b.decision_input_sha256=v_batch->>'decision_input_sha256' and b.reviewer_receipt_sha256=v_batch->>'reviewer_receipt_sha256'
      and b.review_inventory_sha256=v_batch->>'review_inventory_sha256' and b.producer_id=v_batch->>'producer_id'
      and b.reviewer_id=v_batch->>'reviewer_id' and b.approved_ids=v_batch->'approved_ids'
      and b.decision_bindings=v_batch->'decision_bindings' and b.rejected_decisions=v_batch->'rejected_decisions'
      and b.counts=v_batch->'counts' and b.import_batch_sha256=p_import_batch_sha256 and b.reviewed_items_sha256=p_reviewed_items_sha256
      and b.operator_publications_sha256=p_operator_publications_sha256
      and b.operator_publication_sources_sha256=p_operator_publication_sources_sha256 and b.reviewed_at=v_reviewed_at)
    or exists(select 1 from jsonb_array_elements(v_items) i join jsonb_array_elements(v_pubs) p on p->>'candidate_id'=i->>'candidate_id'
      join jsonb_array_elements(v_transitions) t on t->>'candidate_id'=i->>'candidate_id'
      left join public.benefit_operator_reviewed_items x on x.reviewed_item_id=(t->>'reviewed_item_id')::uuid
      where x.reviewed_item_id is null or x.batch_id<>v_batch_id or x.candidate_id<>i->>'candidate_id' or x.company_id<>p->>'company_id'
       or x.category_id<>i->>'category' or x.authority<>i->>'final_authority' or x.currentness<>i->>'currentness'
       or to_jsonb(x.limitation_codes)<>i->'limitation_codes' or x.reviewed_candidate_digest<>i->>'reviewed_candidate_digest'
       or x.source_binding_digest<>i->>'source_binding_digest' or x.decision_digest<>i->>'decision_digest')
    or exists(select 1 from public.benefit_operator_reviewed_items x where x.batch_id=v_batch_id and not exists(
      select 1 from jsonb_array_elements(v_transitions) t where (t->>'reviewed_item_id')::uuid=x.reviewed_item_id))))
  or exists(select 1 from jsonb_array_elements(v_transitions) t join jsonb_array_elements(v_pubs) x on x->>'candidate_id'=t->>'candidate_id'
   left join public.benefit_operator_publications p on p.publication_id=(t->>'publication_id')::uuid
   where p.publication_id is null or p.reviewed_item_id<>(t->>'reviewed_item_id')::uuid or p.company_id<>x->>'company_id'
    or p.candidate_id<>x->>'candidate_id' or p.category_id<>x->>'category_id' or p.authority<>x->>'authority'
    or p.title<>x->>'title' or p.description<>x->>'description' or p.eligibility_text is distinct from x->>'eligibility_text'
    or p.condition_text is distinct from x->>'condition_text' or p.currentness<>x->>'currentness'
    or to_jsonb(p.limitation_codes)<>x->'limitation_codes' or p.revision<>(t->>'revision')::integer
    or p.predecessor_publication_id is distinct from (t->>'predecessor_publication_id')::uuid
    or p.observed_at is not null or p.reviewed_at<>v_reviewed_at
    or p.status<>case when v_action='withdraw' then 'withdrawn' else 'active' end)
  or (v_action<>'withdraw' and exists(select 1 from jsonb_array_elements(v_transitions) t join public.benefit_operator_publication_sources s
      on s.publication_id=(t->>'publication_id')::uuid where not exists(select 1 from jsonb_array_elements(v_sources) x
       join jsonb_array_elements(v_pubs) p on p->>'candidate_id'=x->>'candidate_id'
       where x->>'candidate_id'=t->>'candidate_id' and x->>'source_id'=s.source_id and x->>'source_kind'=s.source_kind
        and x->>'ownership_scope'=s.ownership_scope and x->>'rights_status'=s.rights_status and p->>'title'=s.title
        and x->>'url'=s.url and s.observed_at is null and (x->>'checked_at')::timestamptz=s.checked_at and x->>'record_digest'=s.source_record_digest)))
  or (v_action<>'withdraw' and exists(select 1 from jsonb_array_elements(v_sources) x join jsonb_array_elements(v_transitions) t on t->>'candidate_id'=x->>'candidate_id'
      left join public.benefit_operator_publication_sources s on s.publication_id=(t->>'publication_id')::uuid and s.source_id=x->>'source_id' where s.publication_id is null))
  or exists(select 1 from jsonb_array_elements(v_transitions) t where
      (select count(*) from public.benefit_operator_publication_events e where e.publication_id=(t->>'publication_id')::uuid
       and e.event_type=case when v_action='withdraw' then 'withdrawn' when (t->>'revision')::integer=1 then 'approved' else 'replaced' end
       and e.publication_revision=(t->>'revision')::integer
       and e.from_status is not distinct from case when v_action='withdraw' then 'active' else null end
       and e.to_status=case when v_action='withdraw' then 'withdrawn' else 'active' end
       and e.predecessor_publication_id is not distinct from case when v_action='withdraw' then null else (t->>'predecessor_publication_id')::uuid end
       and e.source_count is not distinct from case when v_action='withdraw' then null else
         (select count(*)::smallint from jsonb_array_elements(v_sources) s where s->>'candidate_id'=t->>'candidate_id') end
       and e.publication_digest=encode(extensions.digest(convert_to(private.operator_apply_canonical_json(
         (select value from jsonb_array_elements(v_pubs) p where p->>'candidate_id'=t->>'candidate_id')),'utf8'),'sha256'),'hex')
       and e.occurred_at=case when v_action='withdraw' then v_now else greatest(v_now,v_reviewed_at) end)<>1) then
  raise exception 'operator apply persisted comparison failed' using errcode='23514';
 end if;

 v_result:=jsonb_build_object('request_key',p_request_key,'request_sha256',v_fingerprint,'batch_id',v_batch_id,
  'action',v_action,'reviewed_item_count',v_item_count,'publication_count',v_pub_count,'source_count',v_source_count,'status','applied');
 insert into public.benefit_operator_apply_receipts(request_key,request_sha256,import_batch_sha256,reviewed_items_sha256,
  operator_publications_sha256,operator_publication_sources_sha256,batch_id,action,reviewed_item_count,publication_count,source_count,result)
 values(p_request_key,v_fingerprint,p_import_batch_sha256,p_reviewed_items_sha256,p_operator_publications_sha256,
  p_operator_publication_sources_sha256,v_batch_id,v_action,v_item_count,v_pub_count,v_source_count,v_result);
 if not exists(select 1 from public.benefit_operator_apply_receipts r where r.request_key=p_request_key
   and r.request_sha256=v_fingerprint and r.import_batch_sha256=p_import_batch_sha256
   and r.reviewed_items_sha256=p_reviewed_items_sha256 and r.operator_publications_sha256=p_operator_publications_sha256
   and r.operator_publication_sources_sha256=p_operator_publication_sources_sha256 and r.batch_id=v_batch_id
   and r.action=v_action and r.reviewed_item_count=v_item_count and r.publication_count=v_pub_count
   and r.source_count=v_source_count and r.result=v_result) then
  raise exception 'operator apply persisted comparison failed' using errcode='23514';
 end if;
 return v_result;
exception
 when unique_violation then
  if sqlerrm in ('operator apply request identity conflict','operator apply lineage conflict','operator apply authority binding conflict') then raise; end if;
  raise exception 'operator apply conflict' using errcode='23505';
 when invalid_text_representation or datetime_field_overflow or numeric_value_out_of_range or check_violation
   or foreign_key_violation or not_null_violation or string_data_right_truncation then
  if sqlerrm in ('operator apply persisted comparison failed') then raise; end if;
  raise exception 'operator apply payload invalid' using errcode='22023';
 when others then
  if sqlerrm in ('operator apply payload invalid','operator apply payload too large','operator apply payload shape invalid',
   'operator apply duplicate JSON key','operator apply structural bounds exceeded','operator apply authority pins invalid',
   'operator apply authority digest mismatch','operator apply authority binding invalid','operator apply collection bounds exceeded',
   'operator apply item shape invalid','operator apply publication shape invalid','operator apply source shape invalid',
   'operator apply transition shape invalid','operator apply transition invalid','operator apply request identity conflict',
   'operator apply lineage conflict','operator apply authority binding conflict','operator apply persisted comparison failed',
   'operator apply is service only') then raise; end if;
  raise exception 'operator apply failed' using errcode='XX000';
end $$;

alter table public.benefit_operator_apply_receipts enable row level security;
revoke all on table public.benefit_operator_apply_receipts from public,anon,authenticated,service_role;
revoke all on function public.apply_operator_benefit_import_v1(text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.apply_operator_benefit_import_v1(text,text,text,text,text,text) to service_role;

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
 private.validate_benefit_operator_authority_timestamps(),private.enforce_benefit_operator_publication_review_binding(),
 private.validate_benefit_operator_publication_source_url(),private.enforce_benefit_operator_publication_source(),
 private.enforce_benefit_operator_publication_event(),private.enforce_benefit_operator_publication_final_state(),
 private.operator_apply_json_children(json),private.validate_operator_apply_raw_json(text),
 private.operator_apply_exact_keys(jsonb,text[]),private.operator_apply_fields_are_type(jsonb,text[],text),
 private.operator_apply_array_is_type(jsonb,text),private.operator_apply_canonical_json(jsonb)
 from public,anon,authenticated,service_role;

commit;
