-- One transactional release unit. The runner owns BEGIN/COMMIT or ROLLBACK.
do $$begin if pg_catalog.pg_database_size(current_database())>298000000 then raise exception 'insufficient schema headroom'; end if; end$$;

create role benefit_research_ingestor nologin;

create role benefit_research_reviewer nologin;

grant usage on schema private to benefit_research_ingestor, benefit_research_reviewer;

create table private.operator_observation_batches (
 batch_id uuid primary key, manifest_sha256 text unique not null check(manifest_sha256 ~ '^[a-f0-9]{64}$'),
 intake_sha256 text not null check(intake_sha256 ~ '^[a-f0-9]{64}$'), payload_sha256 text not null check(payload_sha256 ~ '^[a-f0-9]{64}$'),
 producer name not null, imported_at timestamptz not null default statement_timestamp()
);

create table private.operator_observations (
 batch_id uuid not null references private.operator_observation_batches on delete restrict,
 line integer not null check(line > 0), primary key(batch_id,line), origin text not null check(length(origin) between 1 and 100),
 company_id text not null references public.benefit_companies on delete restrict,
 paraphrase text not null check(length(paraphrase) between 1 and 2000), scope text not null check(length(scope) between 1 and 2000),
 category_guess text not null check(length(category_guess) between 1 and 200), observed date not null,
 current_entitlement text not null check(current_entitlement='not_verified'), reuse text not null check(reuse='not_cleared'),
 evidence_state text not null check(evidence_state in ('dated_report_only','described_on_live_page'))
);

create index operator_observations_company on private.operator_observations(company_id,batch_id);

create table private.operator_observation_sources (
 batch_id uuid not null, line integer not null, position integer not null check(position>0), primary key(batch_id,line,position),
 foreign key(batch_id,line) references private.operator_observations on delete restrict, unique(batch_id,line,source_url),
 binding_id text not null check(binding_id ~ '^binding-[0-9a-f]{64}$'),
 source_url text not null check(source_url ~ '^https://[a-z0-9.-]+/[^[:space:]]*$'), final_url text not null check(final_url ~ '^https://[a-z0-9.-]+/[^[:space:]]*$'),
 entity_scope text not null check(length(entity_scope) between 1 and 2000), source_date date, detail_limit text,
 fetched timestamptz not null, http smallint not null check(http between 200 and 299), check(source_date <= (fetched at time zone 'UTC')::date),
 entity_sha256 text not null check(entity_sha256 ~ '^[a-f0-9]{64}$'), text_sha256 text not null check(text_sha256 ~ '^[a-f0-9]{64}$'),
 locator text not null check(locator ~ '^[1-9][0-9]*(-[1-9][0-9]*)?(,[1-9][0-9]*(-[1-9][0-9]*)?)*$'),
 rights_basis text not null check(rights_basis in ('explicit_prohibition','public_access_only'))
);

create table private.operator_observation_reviews (
 batch_id uuid not null, line integer not null, revision integer not null check(revision>0), primary key(batch_id,line,revision),
 foreign key(batch_id,line) references private.operator_observations on delete restrict, reviewer name not null,
 decision text not null check(decision in ('hold','reject')), rationale text not null check(rationale in ('rights_not_cleared','currentness_unknown','scope_uncertain')),
 rights text not null default 'discovery_only' check(rights='discovery_only'), currentness text not null default 'unknown' check(currentness='unknown'),
 reviewed_at timestamptz not null default statement_timestamp(), evidence_sha256 text not null check(evidence_sha256 ~ '^[a-f0-9]{64}$')
);

create function private.operator_evidence_immutable() returns trigger language plpgsql set search_path='' as $$begin raise exception 'append only'; end$$;

do $$declare t text; begin foreach t in array array['operator_observation_batches','operator_observations','operator_observation_sources','operator_observation_reviews'] loop
 execute format('alter table private.%I enable row level security',t);
 execute format('revoke all on private.%I from public,anon,authenticated,service_role,benefit_research_ingestor,benefit_research_reviewer',t);
 execute format('create trigger immutable before update or delete or truncate on private.%I for each statement execute function private.operator_evidence_immutable()',t);
end loop; end$$;

create function private.ingest_operator_observations_v1(payload text) returns jsonb language plpgsql security definer set search_path='' as $$
declare b constant uuid := 'c3a3e935-731f-e0c9-4fa1-616f16870b84'; h constant text := 'cc0f6b478a77fa13ae9e22b9f39b92b1272972b6c5145ae9280c792fba71be43'; p jsonb; n integer; s integer; k integer;
begin
 if octet_length(payload)>500000 or encode(sha256(convert_to(payload,'UTF8')),'hex') is distinct from h then raise exception 'unapproved intake bytes'; end if;
 p:=payload::jsonb;
 perform pg_advisory_xact_lock(20261201,1);
 if pg_database_size(current_database())>298000000 then raise exception 'insufficient intake headroom'; end if;
 perform 1 from public.benefit_companies where company_id in(select jsonb_object_keys(p->'roster')) order by company_id for share;
 if (select jsonb_object_agg(company_id,display_name) from public.benefit_companies where company_id in(select jsonb_object_keys(p->'roster'))) is distinct from p->'roster' then raise exception 'issuer mismatch'; end if;
 if not exists(select from private.operator_observation_batches where batch_id=b) then
 insert into private.operator_observation_batches(batch_id,manifest_sha256,intake_sha256,payload_sha256,producer) values(b,'c3a3e935731fe0c94fa1616f16870b84bc278fc60e3553aea1ad4e580da4e079','5f2e7cd40dfdd8cfd5b9207c6e63a0de8b77fe1ed245b0fa75ed63e11512a54b',h,session_user);
 insert into private.operator_observations select x.* from jsonb_array_elements(p->'observations') a cross join lateral jsonb_populate_record(null::private.operator_observations,a||jsonb_build_object('batch_id',b)) x;
 insert into private.operator_observation_sources select x.* from jsonb_array_elements(p->'links') a cross join lateral jsonb_populate_record(null::private.operator_observation_sources,a||jsonb_build_object('batch_id',b)) x;
 end if;
 select count(*) into n from private.operator_observations where batch_id=b;
 select count(*),count(distinct binding_id) into s,k from private.operator_observation_sources where batch_id=b;
 if (n,s,k)<>(166,173,11) or exists(select x.* from jsonb_array_elements(p->'observations') a cross join lateral jsonb_populate_record(null::private.operator_observations,a||jsonb_build_object('batch_id',b)) x except select * from private.operator_observations where batch_id=b) or exists(select x.* from jsonb_array_elements(p->'links') a cross join lateral jsonb_populate_record(null::private.operator_observation_sources,a||jsonb_build_object('batch_id',b)) x except select * from private.operator_observation_sources where batch_id=b) then raise exception 'persisted evidence mismatch'; end if;
 if pg_database_size(current_database())>300000000 then raise exception 'database budget exceeded'; end if;
 return jsonb_build_object('batch',b,'observations',n,'bindings',k,'links',s,'sha256',h);
end$$;

create function private.record_operator_observation_review_v1(b uuid,l integer,expected_revision integer,decision text,rationale text) returns integer language plpgsql security definer set search_path='' as $$
declare rev integer; batch private.operator_observation_batches;
begin
 select * into strict batch from private.operator_observation_batches where batch_id=b;
 if batch.producer=session_user then raise exception 'separate principal required'; end if;
 perform 1 from private.operator_observations where batch_id=b and line=l for update;
 if not found then raise exception 'missing observation'; end if;
 select coalesce(max(revision),0) into rev from private.operator_observation_reviews where batch_id=b and line=l;
 if rev is distinct from expected_revision then raise exception 'stale review'; end if;
 insert into private.operator_observation_reviews(batch_id,line,revision,reviewer,decision,rationale,evidence_sha256) values(b,l,rev+1,session_user,$4,$5,batch.payload_sha256);
 return rev+1;
end$$;

revoke all on function private.operator_evidence_immutable(),private.ingest_operator_observations_v1(text),private.record_operator_observation_review_v1(uuid,integer,integer,text,text) from public,anon,authenticated,service_role;

grant execute on function private.ingest_operator_observations_v1(text) to benefit_research_ingestor;

grant execute on function private.record_operator_observation_review_v1(uuid,integer,integer,text,text) to benefit_research_reviewer;

do $$begin if pg_catalog.pg_database_size(current_database())>300000000 then raise exception 'database budget exceeded'; end if; end$$;
