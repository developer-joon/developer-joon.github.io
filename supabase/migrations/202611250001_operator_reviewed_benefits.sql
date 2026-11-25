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
          (v_publication.authority='official_source_reviewed' and source.source_kind in ('company_owned','public_agency'))
          or (v_publication.authority='operator_reviewed' and source.source_kind='third_party_public')
        )
      )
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
 private.enforce_benefit_operator_publication_event(),private.enforce_benefit_operator_publication_final_state()
 from public,anon,authenticated,service_role;

commit;
