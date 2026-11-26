begin;
select no_plan();

select has_function('public','search_benefit_companies_v3',array['text','text[]','text','text','text','boolean','integer','text'],'v3 search RPC exists with the frozen signature');
select has_function('public','get_benefit_company_v3',array['text'],'v3 detail RPC exists with the frozen signature');
select has_function('private','benefit_company_v3_candidates',array['text','text[]','text','text','text','boolean'],'v3 total and page share one production candidate relation');
select has_function('private','benefit_company_v3_browse_candidates',array['text[]','text','text','text','boolean'],'v3 null-query browse has an ordered all-corpus relation');
select has_function('private','match_benefit_company_alias_ids',array['text'],'v3 production candidate path has an exact-alias-only matcher');
select has_function('private','benefit_directory_v3_contract_sha256',array[]::text[],'v3 migration installs one private contract marker function');
select ok((select bool_and(p.prosecdef and p.proconfig @> array['search_path=""'] and pg_get_userbyid(p.proowner)='postgres') from pg_proc p where p.oid=any(array['public.search_benefit_companies_v3(text,text[],text,text,text,boolean,integer,text)'::regprocedure,'public.get_benefit_company_v3(text)'::regprocedure])),'v3 RPCs are fixed-owner SECURITY DEFINER with empty search_path');
select ok(not has_function_privilege('public','public.search_benefit_companies_v3(text,text[],text,text,text,boolean,integer,text)','EXECUTE') and not has_function_privilege('service_role','public.search_benefit_companies_v3(text,text[],text,text,text,boolean,integer,text)','EXECUTE') and has_function_privilege('anon','public.search_benefit_companies_v3(text,text[],text,text,text,boolean,integer,text)','EXECUTE') and has_function_privilege('authenticated','public.search_benefit_companies_v3(text,text[],text,text,text,boolean,integer,text)','EXECUTE'),'v3 search is executable only by browser roles');
select ok(not has_function_privilege('public','public.get_benefit_company_v3(text)','EXECUTE') and not has_function_privilege('service_role','public.get_benefit_company_v3(text)','EXECUTE') and has_function_privilege('anon','public.get_benefit_company_v3(text)','EXECUTE') and has_function_privilege('authenticated','public.get_benefit_company_v3(text)','EXECUTE'),'v3 detail is executable only by browser roles');
select ok(not has_function_privilege('public','private.benefit_company_v3_candidates(text,text[],text,text,text,boolean)','EXECUTE') and not has_function_privilege('anon','private.benefit_company_v3_candidates(text,text[],text,text,text,boolean)','EXECUTE') and not has_function_privilege('authenticated','private.benefit_company_v3_candidates(text,text[],text,text,text,boolean)','EXECUTE') and not has_function_privilege('service_role','private.benefit_company_v3_candidates(text,text[],text,text,text,boolean)','EXECUTE'),'shared v3 candidate relation remains private');
select ok((select p.proconfig @> array['search_path=""','enable_seqscan=off'] from pg_proc p where p.oid='private.match_benefit_company_alias_ids(text)'::regprocedure) and not has_function_privilege('anon','private.match_benefit_company_alias_ids(text)','EXECUTE'),'exact-alias-only matcher pins the approved Task 8 lookup-index plan and remains private');
select ok(
  not has_function_privilege('public','private.benefit_directory_v3_contract_sha256()','EXECUTE')
  and not has_function_privilege('anon','private.benefit_directory_v3_contract_sha256()','EXECUTE')
  and not has_function_privilege('authenticated','private.benefit_directory_v3_contract_sha256()','EXECUTE')
  and not has_function_privilege('service_role','private.benefit_directory_v3_contract_sha256()','EXECUTE'),
  'v3 contract marker remains private'
);
select is(
  (pg_catalog.regexp_match(
    pg_catalog.pg_get_functiondef('private.benefit_directory_v3_contract_sha256()'::regprocedure),
    $pattern$select '([a-f0-9]{64})'::text;$pattern$
  ))[1],
  private.benefit_directory_v3_contract_sha256(),
  'installed marker function returns its migration-owned definition literal'
);
select is(
  pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.pg_get_functiondef('private.benefit_directory_v3_contract_sha256()'::regprocedure),'UTF8'),
    'sha256'
  ),'hex'),
  -- Definition-authority pin: intentional helper DDL changes must update this
  -- independently computed catalog hash; this is not the V3 fixture digest.
  '352620f55352b4e47963c48043fef10743db59d38dba1104ca9e0d59046ee9fb',
  'installed marker has the exact independently pinned canonical function definition'
);
select is(
  (select pg_catalog.jsonb_build_array(
    pg_catalog.pg_get_function_identity_arguments(p.oid),
    pg_catalog.pg_get_userbyid(p.proowner),
    l.lanname,
    p.prokind,
    p.pronargs,
    p.provolatile,
    p.proparallel,
    p.prosecdef,
    p.proleakproof,
    p.proisstrict,
    p.prorettype::pg_catalog.regtype::text,
    p.proconfig,
    coalesce(p.proacl::text,'NULL')
  )
  from pg_catalog.pg_proc p
  join pg_catalog.pg_language l on l.oid=p.prolang
  where p.oid='private.benefit_directory_v3_contract_sha256()'::regprocedure),
  $json$["", "postgres", "sql", "f", 0, "i", "u", false, false, false, "text", ["search_path=\"\""], "{postgres=X/postgres}"]$json$::jsonb,
  'installed marker has the exact signature, owner, language, return, execution, configuration, and ACL contract'
);
select is(
  obj_description('public.search_benefit_companies_v3(text,text[],text,text,text,boolean,integer,text)'::regprocedure,'pg_proc'),
  'benefit-directory-v3-contract-sha256:'||private.benefit_directory_v3_contract_sha256()||';method:sha256-exact-fixture-bytes',
  'installed search RPC is catalog-bound to the migration-owned marker'
);
select is(
  obj_description('public.get_benefit_company_v3(text)'::regprocedure,'pg_proc'),
  obj_description('public.search_benefit_companies_v3(text,text[],text,text,text,boolean,integer,text)'::regprocedure,'pg_proc'),
  'installed detail and search RPC definitions share the same marker binding'
);

insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,industry,size_class,region,summary,is_searchable,source_edition,provenance) values
 ('KR-BIZ-9930000001','registered_business','Four Tier Company','four tier company','software','medium','서울','four tiers',true,'v3-test','{"secret":"company"}'),
 ('KR-BIZ-9930000002','registered_business','Operator Only','operator only','software','small','부산',null,true,'v3-test','{}'),
 ('KR-BIZ-9930000003','registered_business','Zero Company','zero company',null,null,null,null,true,'v3-test','{}'),
 ('KR-BIZ-9930000005','registered_business','Revision Company','revision company',null,null,null,null,true,'v3-test','{}'),
 ('KR-CRN-1101111109134','legal_corporation','(주)씨제이이엔엠','(주)씨제이이엔엠',null,'large',null,null,true,'v3-test','{}'),
 ('KR-BIZ-9930000004','registered_business','CJ ENM Studios','cj enm studios',null,null,null,null,true,'v3-test','{}'),
 ('KR-CAN-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','registered_business','Opaque Canonical Company','opaque canonical company',null,null,null,null,true,'v3-test','{}');

insert into public.benefit_publications(publication_id,company_id,category_id,title,description,trust_tier,status,dedupe_key,revision,source_type,provenance,reviewer_id) values
 ('93000000-0000-0000-0000-000000000001','KR-BIZ-9930000001','health','Legacy official','public','official_verified','active','legacy-official',1,'official','{"secret":"legacy"}','private-reviewer'),
 ('93000000-0000-0000-0000-000000000002','KR-BIZ-9930000001','leave','Legacy community','public','community_reviewed','active','legacy-community',1,'claim','{}',null),
 ('93000000-0000-0000-0000-000000000003','KR-BIZ-9930000001','meals','Withdrawn legacy','stale','official_verified','withdrawn','legacy-old',1,'official','{}',null);

insert into public.benefit_operator_review_batches(batch_id,import_schema_version,import_contract_version,import_contract_sha256,candidate_inventory_sha256,candidate_manifest_sha256,source_registry_input_sha256,decision_input_sha256,reviewer_receipt_sha256,review_inventory_sha256,reviewed_at)
values ('93100000-0000-0000-0000-000000000001'::uuid,'operator-benefit-import-v1','operator-benefit-public-import-v1','185a9318fc5f4f1453370fae22f3afcf3f59fe229297968e95210c4ff0977a69',repeat('2',64),repeat('3',64),repeat('4',64),repeat('5',64),repeat('6',64),repeat('7',64),'2026-11-24T00:00:00Z');
insert into public.benefit_operator_reviewed_items(reviewed_item_id,batch_id,candidate_id,company_id,category_id,authority,currentness,limitation_codes,reviewed_candidate_digest,source_binding_digest,decision_digest) values
 ('93200000-0000-0000-0000-000000000001','93100000-0000-0000-0000-000000000001'::uuid,'V3-OFFICIAL','KR-BIZ-9930000001','housing','official_source_reviewed','historical',array['historical'],repeat('8',64),repeat('9',64),repeat('a',64)),
 ('93200000-0000-0000-0000-000000000002','93100000-0000-0000-0000-000000000001'::uuid,'V3-OPERATOR','KR-BIZ-9930000001','growth','operator_reviewed','unknown',array['currentness_unknown','bounded_scope'],repeat('b',64),repeat('c',64),repeat('d',64)),
 ('93200000-0000-0000-0000-000000000003','93100000-0000-0000-0000-000000000001'::uuid,'V3-ONLY','KR-BIZ-9930000002','remote','operator_reviewed','current',array[]::text[],repeat('e',64),repeat('f',64),repeat('0',64)),
 ('93200000-0000-0000-0000-000000000004','93100000-0000-0000-0000-000000000001'::uuid,'V3-REVISED','KR-BIZ-9930000005','inclusion','operator_reviewed','current',array[]::text[],repeat('1',64),repeat('2',64),repeat('3',64)),
 ('93200000-0000-0000-0000-000000000005','93100000-0000-0000-0000-000000000001'::uuid,'V3-WITHDRAWN','KR-BIZ-9930000005','meals','operator_reviewed','current',array[]::text[],repeat('4',64),repeat('5',64),repeat('6',64)),
 ('93200000-0000-0000-0000-000000000006','93100000-0000-0000-0000-000000000001'::uuid,'V3-UTF8-1','KR-BIZ-9930000001','health','operator_reviewed','current',array[]::text[],repeat('7',64),repeat('8',64),repeat('9',64)),
 ('93200000-0000-0000-0000-000000000007','93100000-0000-0000-0000-000000000001'::uuid,'V3-UTF8-2','KR-BIZ-9930000001','health','operator_reviewed','current',array[]::text[],repeat('a',64),repeat('b',64),repeat('c',64)),
 ('93200000-0000-0000-0000-000000000008','93100000-0000-0000-0000-000000000001'::uuid,'V3-UTF8-3','KR-BIZ-9930000001','health','operator_reviewed','current',array[]::text[],repeat('d',64),repeat('e',64),repeat('f',64));
insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,eligibility_text,condition_text,currentness,limitation_codes,revision,status,predecessor_publication_id,observed_at,reviewed_at) values
 ('93300000-0000-0000-0000-000000000001','93200000-0000-0000-0000-000000000001','KR-BIZ-9930000001','V3-OFFICIAL','housing','official_source_reviewed','Historical housing','Historical public paraphrase',null,null,'historical',array['historical'],1,'active',null,'2026-11-20T00:00:00Z','2026-11-24T00:00:00Z'),
 ('93300000-0000-0000-0000-000000000002','93200000-0000-0000-0000-000000000002','KR-BIZ-9930000001','V3-OPERATOR','growth','operator_reviewed','Operator growth','Operator public paraphrase','Employees','Bounded program','unknown',array['currentness_unknown','bounded_scope'],1,'active',null,null,'2026-11-24T00:00:00Z'),
 ('93300000-0000-0000-0000-000000000003','93200000-0000-0000-0000-000000000003','KR-BIZ-9930000002','V3-ONLY','remote','operator_reviewed','Remote work','Remote public paraphrase',null,null,'current',array[]::text[],1,'active',null,'2026-11-21T00:00:00Z','2026-11-24T00:00:00Z'),
 ('93300000-0000-0000-0000-000000000004','93200000-0000-0000-0000-000000000004','KR-BIZ-9930000005','V3-REVISED','inclusion','operator_reviewed','Stale revision','Superseded public paraphrase',null,null,'current',array[]::text[],1,'active',null,'2026-11-20T00:00:00Z','2026-11-24T00:00:00Z'),
 ('93300000-0000-0000-0000-000000000005','93200000-0000-0000-0000-000000000004','KR-BIZ-9930000005','V3-REVISED','inclusion','operator_reviewed','Current revision','Current public paraphrase',null,null,'current',array[]::text[],2,'active','93300000-0000-0000-0000-000000000004','2026-11-21T00:00:00Z','2026-11-24T00:00:00Z'),
 ('93300000-0000-0000-0000-000000000006','93200000-0000-0000-0000-000000000005','KR-BIZ-9930000005','V3-WITHDRAWN','meals','operator_reviewed','Withdrawn revision','Withdrawn public paraphrase',null,null,'current',array[]::text[],1,'active',null,'2026-11-20T00:00:00Z','2026-11-24T00:00:00Z'),
 ('93300000-0000-0000-0000-000000000007','93200000-0000-0000-0000-000000000006','KR-BIZ-9930000001','V3-UTF8-1','health','operator_reviewed','Z title','UTF-8 order fixture',null,null,'current',array[]::text[],1,'active',null,'2026-11-20T00:00:00Z','2026-11-24T00:00:00Z'),
 ('93300000-0000-0000-0000-000000000008','93200000-0000-0000-0000-000000000007','KR-BIZ-9930000001','V3-UTF8-2','health','operator_reviewed','가 title','UTF-8 order fixture',null,null,'current',array[]::text[],1,'active',null,'2026-11-20T00:00:00Z','2026-11-24T00:00:00Z'),
 ('93300000-0000-0000-0000-000000000009','93200000-0000-0000-0000-000000000008','KR-BIZ-9930000001','V3-UTF8-3','health','operator_reviewed','가 title','UUID byte tie fixture',null,null,'current',array[]::text[],1,'active',null,'2026-11-20T00:00:00Z','2026-11-24T00:00:00Z');
insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,observed_at,checked_at,source_record_digest) values
 ('93300000-0000-0000-0000-000000000001','SRC-B','public_agency','Source B','https://example.com/b','2026-11-19','2026-11-23',repeat('1',64)),
 ('93300000-0000-0000-0000-000000000001','SRC-A','company_owned','Source A','https://example.com/a','2026-11-18','2026-11-22',repeat('2',64)),
 ('93300000-0000-0000-0000-000000000001','SRC-C','public_agency','Source C','https://example.com/c2','2026-11-19','2026-11-23',repeat('5',64)),
 ('93300000-0000-0000-0000-000000000001','SRC-D','company_owned','Source D','https://example.com/d2','2026-11-19','2026-11-23',repeat('6',64)),
 ('93300000-0000-0000-0000-000000000001','SRC-E','public_agency','Source E','https://example.com/e','2026-11-19','2026-11-23',repeat('7',64)),
 ('93300000-0000-0000-0000-000000000001','SRC-F','company_owned','Source F','https://example.com/f','2026-11-19','2026-11-23',repeat('8',64)),
 ('93300000-0000-0000-0000-000000000001','SRC-G','public_agency','Source G','https://example.com/g','2026-11-19','2026-11-23',repeat('9',64)),
 ('93300000-0000-0000-0000-000000000001','SRC-H','company_owned','Source H','https://example.com/h','2026-11-19','2026-11-23',repeat('a',64)),
 ('93300000-0000-0000-0000-000000000002','SRC-C','third_party_public','Source C','https://example.com/c',null,'2026-11-23',repeat('3',64)),
 ('93300000-0000-0000-0000-000000000003','SRC-D','third_party_public','Source D','https://example.com/d','2026-11-20','2026-11-23',repeat('4',64)),
 ('93300000-0000-0000-0000-000000000004','SRC-OLD','third_party_public','Old source','https://example.com/old','2026-11-19','2026-11-22',repeat('b',64)),
 ('93300000-0000-0000-0000-000000000005','SRC-NEW','third_party_public','New source','https://example.com/new','2026-11-20','2026-11-23',repeat('c',64)),
 ('93300000-0000-0000-0000-000000000006','SRC-WITHDRAWN','third_party_public','Withdrawn source','https://example.com/withdrawn','2026-11-19','2026-11-22',repeat('d',64)),
 ('93300000-0000-0000-0000-000000000007','SRC-😀','third_party_public','Emoji source','https://example.com/emoji','2026-11-19','2026-11-22',repeat('1',64)),
 ('93300000-0000-0000-0000-000000000007','SRC-가','third_party_public','Korean source','https://example.com/korean','2026-11-19','2026-11-22',repeat('2',64)),
 ('93300000-0000-0000-0000-000000000007','SRC-é','third_party_public','Latin source','https://example.com/latin','2026-11-19','2026-11-22',repeat('3',64)),
 ('93300000-0000-0000-0000-000000000007','SRC-Z','third_party_public','ASCII source','https://example.com/ascii','2026-11-19','2026-11-22',repeat('4',64)),
 ('93300000-0000-0000-0000-000000000008','SRC-ORDER-2','third_party_public','Order source','https://example.com/order-2','2026-11-19','2026-11-22',repeat('5',64)),
 ('93300000-0000-0000-0000-000000000009','SRC-ORDER-3','third_party_public','Order source','https://example.com/order-3','2026-11-19','2026-11-22',repeat('6',64));
insert into public.benefit_operator_publication_events(event_id,publication_id,publication_revision,event_type,from_status,to_status,predecessor_publication_id,source_count,publication_digest,occurred_at) values
 ('93400000-0000-0000-0000-000000000001','93300000-0000-0000-0000-000000000001',1,'approved',null,'active',null,8,repeat('5',64),'2026-11-24T00:00:01Z'),
 ('93400000-0000-0000-0000-000000000002','93300000-0000-0000-0000-000000000002',1,'approved',null,'active',null,1,repeat('6',64),'2026-11-24T00:00:01Z'),
 ('93400000-0000-0000-0000-000000000003','93300000-0000-0000-0000-000000000003',1,'approved',null,'active',null,1,repeat('7',64),'2026-11-24T00:00:01Z'),
 ('93400000-0000-0000-0000-000000000004','93300000-0000-0000-0000-000000000004',1,'approved',null,'active',null,1,repeat('8',64),'2026-11-24T00:00:01Z'),
 ('93400000-0000-0000-0000-000000000005','93300000-0000-0000-0000-000000000005',2,'replaced',null,'active','93300000-0000-0000-0000-000000000004',1,repeat('9',64),'2026-11-24T00:00:01Z'),
 ('93400000-0000-0000-0000-000000000006','93300000-0000-0000-0000-000000000006',1,'approved',null,'active',null,1,repeat('a',64),'2026-11-24T00:00:01Z'),
 ('93400000-0000-0000-0000-000000000007','93300000-0000-0000-0000-000000000006',1,'withdrawn','active','withdrawn',null,null,repeat('b',64),'2026-11-24T00:00:02Z'),
 ('93400000-0000-0000-0000-000000000008','93300000-0000-0000-0000-000000000007',1,'approved',null,'active',null,4,repeat('c',64),'2026-11-24T00:00:01Z'),
 ('93400000-0000-0000-0000-000000000009','93300000-0000-0000-0000-000000000008',1,'approved',null,'active',null,1,repeat('d',64),'2026-11-24T00:00:01Z'),
 ('93400000-0000-0000-0000-000000000010','93300000-0000-0000-0000-000000000009',1,'approved',null,'active',null,1,repeat('e',64),'2026-11-24T00:00:01Z');
update public.benefit_operator_publications set status='superseded' where publication_id='93300000-0000-0000-0000-000000000004';
update public.benefit_operator_publications set status='withdrawn' where publication_id='93300000-0000-0000-0000-000000000006';
set constraints all immediate;
set constraints all deferred;

set local role anon;
create temporary table v3_results(name text primary key,payload jsonb);
insert into v3_results values
 ('all',public.search_benefit_companies_v3(null,null,null,null,null,false,50,null)),
 ('benefits',public.search_benefit_companies_v3(null,null,null,null,null,true,50,null)),
 ('alias',public.search_benefit_companies_v3('CJ ENM',null,null,null,null,false,50,null)),
 ('alias-page-1',public.search_benefit_companies_v3('CJ ENM',null,null,null,null,false,1,null)),
 ('false-positive',public.search_benefit_companies_v3('ENM',null,null,null,null,false,50,null)),
 ('operator-category',public.search_benefit_companies_v3(null,array['remote'],null,null,null,false,50,null)),
 ('detail',public.get_benefit_company_v3('KR-BIZ-9930000001')),
 ('revision-detail',public.get_benefit_company_v3('KR-BIZ-9930000005')),
 ('opaque-detail',public.get_benefit_company_v3('KR-CAN-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'));
insert into v3_results
select 'alias-page-2',public.search_benefit_companies_v3('CJ ENM',null,null,null,null,false,1,payload->>'next_cursor')
from v3_results where name='alias-page-1';
select is((select jsonb_object_agg(key,true order by key) from v3_results,jsonb_object_keys(payload) key where name='all'),'{"has_more":true,"items":true,"next_cursor":true,"total":true}'::jsonb,'v3 search page has exact keys');
select is((select jsonb_object_agg(key,true order by key) from v3_results cross join lateral jsonb_array_elements(payload->'items') item cross join lateral jsonb_object_keys(item) key where name='all' and item->>'company_id'='KR-BIZ-9930000001'),'{"benefit_count":true,"categories":true,"community_count":true,"company_id":true,"display_name":true,"identity_label":true,"industry":true,"official_count":true,"official_source_reviewed_count":true,"operator_reviewed_count":true,"public_benefit_categories":true,"region":true,"size_label":true,"summary":true,"total_public_benefit_count":true}'::jsonb,'v3 item has exact keys');
select is((select item from v3_results cross join lateral jsonb_array_elements(payload->'items') item where name='all' and item->>'company_id'='KR-BIZ-9930000001') @> '{"benefit_count":2,"official_count":1,"community_count":1,"official_source_reviewed_count":1,"operator_reviewed_count":4,"total_public_benefit_count":7,"categories":["health","leave"],"public_benefit_categories":["growth","health","housing","leave"]}'::jsonb,true,'four tiers preserve legacy counts and expose the exact union');
select is((select item->'categories' from v3_results cross join lateral jsonb_array_elements(payload->'items') item where name='all' and item->>'company_id'='KR-BIZ-9930000002'),'[]'::jsonb,'operator-only company keeps legacy categories empty');
select is((select item->>'total_public_benefit_count' from v3_results cross join lateral jsonb_array_elements(payload->'items') item where name='all' and item->>'company_id'='KR-BIZ-9930000002'),'1','operator-only company has a public total');
select is((select item from v3_results cross join lateral jsonb_array_elements(payload->'items') item where name='all' and item->>'company_id'='KR-BIZ-9930000003') @> '{"benefit_count":0,"official_count":0,"community_count":0,"official_source_reviewed_count":0,"operator_reviewed_count":0,"total_public_benefit_count":0,"categories":[],"public_benefit_categories":[]}'::jsonb,true,'zero-company legacy and new counts are zero and both category projections are empty');
select ok((select bool_and(
  (item->>'total_public_benefit_count')::integer=
  (item->>'official_count')::integer+(item->>'community_count')::integer+
  (item->>'official_source_reviewed_count')::integer+(item->>'operator_reviewed_count')::integer)
  from v3_results cross join lateral jsonb_array_elements(payload->'items') item where name='all'),'every production search item satisfies the four-tier total equation');
select is((select jsonb_object_agg(field_key,jsonb_typeof(field_value) order by field_key)
  from v3_results cross join lateral jsonb_each(payload) fields(field_key,field_value) where name='all'),
  '{"has_more":"boolean","items":"array","next_cursor":"null","total":"number"}'::jsonb,
  'every search top-level field has its canonical JSON type including nullable cursor');
select is((select jsonb_object_agg(field_key,jsonb_typeof(field_value) order by field_key)
  from v3_results cross join lateral jsonb_array_elements(payload->'items') item
  cross join lateral jsonb_each(item) fields(field_key,field_value) where name='all' and item->>'company_id'='KR-BIZ-9930000001'),
  '{"benefit_count":"number","categories":"array","community_count":"number","company_id":"string","display_name":"string","identity_label":"string","industry":"string","official_count":"number","official_source_reviewed_count":"number","operator_reviewed_count":"number","public_benefit_categories":"array","region":"string","size_label":"string","summary":"string","total_public_benefit_count":"number"}'::jsonb,
  'every search-item field has its canonical JSON type');
select is((select jsonb_object_agg(field_key,jsonb_typeof(field_value) order by field_key)
  from v3_results cross join lateral jsonb_array_elements(payload->'items') item
  cross join lateral jsonb_each(item) fields(field_key,field_value) where name='all' and item->>'company_id'='KR-BIZ-9930000003'),
  '{"benefit_count":"number","categories":"array","community_count":"number","company_id":"string","display_name":"string","identity_label":"string","industry":"null","official_count":"number","official_source_reviewed_count":"number","operator_reviewed_count":"number","public_benefit_categories":"array","region":"null","size_label":"string","summary":"null","total_public_benefit_count":"number"}'::jsonb,
  'nullable search-item fields retain JSON null rather than changing type');
select is((select payload->>'total' from v3_results where name='benefits'),'3','has-benefits uses all four tiers');
select is((select payload->>'total' from v3_results where name='operator-category'),'1','category filter uses all four tiers');
select is((select count(*) from v3_results cross join lateral jsonb_array_elements(payload->'items') item where name='alias' and item->>'company_id'='KR-CRN-1101111109134'),1::bigint,'exact alias deduplicates canonical and alias overlap');
select is((select payload->'items'->0->>'company_id' from v3_results where name='alias'),'KR-CRN-1101111109134','alias returns canonical company');
select is((select count(*) from v3_results cross join lateral jsonb_array_elements(payload->'items') item where name='alias' and item->>'company_id'='KR-BIZ-9930000004'),1::bigint,'CJ ENM Studios remains a distinct canonical company');
select is((select array_agg(item->>'company_id' order by name) from v3_results cross join lateral jsonb_array_elements(payload->'items') item where name in ('alias-page-1','alias-page-2')),array['KR-CRN-1101111109134','KR-BIZ-9930000004']::text[],'alias cursor pages preserve canonical order without duplicate or omission');
select ok((select bool_and((payload->>'total')::integer=2) from v3_results where name in ('alias-page-1','alias-page-2')),'alias cursor pages retain the exact full-relation total');
select is((select payload->>'total' from v3_results where name='false-positive'),'0','alias substrings and non-prefix canonical text do not produce false positives');
select is((select jsonb_object_agg(key,true order by key) from v3_results,jsonb_object_keys(payload) key where name='detail'),'{"claims":true,"company":true,"operator_publications":true,"publications":true}'::jsonb,'v3 detail has exact top-level keys');
select is((select jsonb_object_agg(field_key,jsonb_typeof(field_value) order by field_key) from v3_results cross join lateral jsonb_each(payload) fields(field_key,field_value) where name='detail'),'{"claims":"array","company":"object","operator_publications":"array","publications":"array"}'::jsonb,'every detail top-level field has its canonical JSON type');
select is((select jsonb_array_length(payload->'operator_publications') from v3_results where name='detail'),5,'detail returns active operator publications');
select is((select jsonb_object_agg(key,true order by key) from v3_results,jsonb_object_keys(payload->'operator_publications'->0) key where name='detail'),'{"authority":true,"category_id":true,"condition_text":true,"description":true,"eligibility_text":true,"limitation_codes":true,"observed_at":true,"publication_id":true,"reviewed_at":true,"revision":true,"sources":true,"title":true}'::jsonb,'operator publication has exact public keys');
select is((select array_agg(source->>'source_id' order by ordinal) from v3_results cross join lateral jsonb_array_elements(payload->'operator_publications') op cross join lateral jsonb_array_elements(op->'sources') with ordinality sources(source,ordinal) where name='detail' and op->>'publication_id'='93300000-0000-0000-0000-000000000001'),array['SRC-A','SRC-B','SRC-C','SRC-D','SRC-E','SRC-F','SRC-G','SRC-H']::text[],'sources return the exact bound of eight in unsigned UTF-8 source-id order');
select is((select array_agg(source->>'source_id' order by ordinal) from v3_results cross join lateral jsonb_array_elements(payload->'operator_publications') op cross join lateral jsonb_array_elements(op->'sources') with ordinality sources(source,ordinal) where name='detail' and op->>'publication_id'='93300000-0000-0000-0000-000000000007'),array['SRC-Z','SRC-é','SRC-가','SRC-😀']::text[],'non-ASCII source IDs use unsigned lexicographic UTF-8 byte order');
select is((select array_agg(op->>'publication_id' order by ordinal) from v3_results cross join lateral jsonb_array_elements(payload->'operator_publications') with ordinality rows(op,ordinal) where name='detail'),array['93300000-0000-0000-0000-000000000007','93300000-0000-0000-0000-000000000008','93300000-0000-0000-0000-000000000009','93300000-0000-0000-0000-000000000002','93300000-0000-0000-0000-000000000001']::text[],'operator records follow category ordinal, unsigned UTF-8 title bytes, then publication UUID bytes');
select is((select jsonb_object_agg(key,true order by key) from v3_results cross join lateral jsonb_array_elements(payload->'operator_publications') op cross join lateral jsonb_array_elements(op->'sources') source cross join lateral jsonb_object_keys(source) key where name='detail' and op->>'publication_id'='93300000-0000-0000-0000-000000000001' and source->>'source_id'='SRC-A'),'{"checked_at":true,"observed_at":true,"source_id":true,"source_kind":true,"title":true,"url":true}'::jsonb,'source has exact public keys');
select is((select jsonb_object_agg(field_key,jsonb_typeof(field_value) order by field_key) from v3_results cross join lateral jsonb_array_elements(payload->'operator_publications') op cross join lateral jsonb_each(op) fields(field_key,field_value) where name='detail' and op->>'publication_id'='93300000-0000-0000-0000-000000000001'),'{"authority":"string","category_id":"string","condition_text":"null","description":"string","eligibility_text":"null","limitation_codes":"array","observed_at":"string","publication_id":"string","reviewed_at":"string","revision":"number","sources":"array","title":"string"}'::jsonb,'every operator-publication field has its canonical JSON type including nullable fields');
select is((select jsonb_object_agg(field_key,jsonb_typeof(field_value) order by field_key) from v3_results cross join lateral jsonb_array_elements(payload->'operator_publications') op cross join lateral jsonb_array_elements(op->'sources') source cross join lateral jsonb_each(source) fields(field_key,field_value) where name='detail' and op->>'publication_id'='93300000-0000-0000-0000-000000000002' and source->>'source_id'='SRC-C'),'{"checked_at":"string","observed_at":"null","source_id":"string","source_kind":"string","title":"string","url":"string"}'::jsonb,'every operator source field has its canonical JSON type including nullable observed_at');
select is((select op->'limitation_codes' from v3_results cross join lateral jsonb_array_elements(payload->'operator_publications') op where name='detail' and op->>'authority'='official_source_reviewed'),'["historical"]'::jsonb,'historical currentness projects the historical limitation');
select is((select array_agg(op->>'publication_id' order by ordinal) from v3_results cross join lateral jsonb_array_elements(payload->'operator_publications') with ordinality rows(op,ordinal) where name='revision-detail'),array['93300000-0000-0000-0000-000000000005']::text[],'detail exposes only the active final operator revision and excludes superseded and withdrawn history');
select is((select item->>'operator_reviewed_count' from v3_results cross join lateral jsonb_array_elements(payload->'items') item where name='all' and item->>'company_id'='KR-BIZ-9930000005'),'1','search aggregates only the active final operator revision');
select ok((select bool_and(payload::text not like all(array['%source_digest%','%candidate_digest%','%reviewer%','%provenance%','%private_path%','%quote%','%body%'])) from v3_results where name in ('all','detail')),'v3 responses recursively omit private fields');
select is(
  (select pg_catalog.jsonb_agg(item-'official_source_reviewed_count'-'operator_reviewed_count'-'total_public_benefit_count'-'public_benefit_categories' order by item->>'company_id') from v3_results cross join lateral pg_catalog.jsonb_array_elements(payload->'items') item where name='all'),
  (select pg_catalog.jsonb_agg(item order by item->>'company_id') from pg_catalog.jsonb_array_elements(public.search_benefit_companies_v1(null,null,null,null,null,false,50,null)->'items') item),
  'v3 search preserves exact v1 item semantics for the production-shaped zero and mixed cases'
);
select is(
  (select pg_catalog.jsonb_build_object('company',payload->'company','publications',payload->'publications','claims',payload->'claims') from v3_results where name='detail'),
  public.get_benefit_company_v2('KR-BIZ-9930000001'),
  'v3 detail preserves exact v2 company, publication, claim semantics and ordering'
);
select is(public.get_benefit_company_v3('KR-BIZ-9999999999'),'null'::jsonb,'not found remains JSON null for PostgREST singular decoding');
select is((select payload->'company'->>'company_id' from v3_results where name='opaque-detail'),'KR-CAN-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','v3 detail accepts canonical opaque company IDs emitted by search');
select lives_ok($$select public.search_benefit_companies_v3(null,null,null,null,null,false,1,'{"normalized_name":"opaque canonical company","company_id":"KR-CAN-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}')$$,'v3 cursor accepts canonical opaque company IDs emitted by search');
select throws_ok($$select public.search_benefit_companies_v3(null,null,null,null,null,false,51,null)$$,'22023','invalid page size','v3 rejects page sizes above 50');
select throws_ok($$select public.search_benefit_companies_v3(null,null,null,null,null,null,10,null)$$,'22023','invalid has benefits filter','v3 rejects a null benefits filter');
select throws_ok($$select public.search_benefit_companies_v3(null,array['other'],null,null,null,false,10,null)$$,'22023','invalid category','v3 rejects unknown categories');
select throws_ok($$select public.search_benefit_companies_v3(null,null,' ',null,null,false,10,null)$$,'22023','invalid industry','v3 rejects blank industries');
select throws_ok($$select public.search_benefit_companies_v3(null,null,null,'giant',null,false,10,null)$$,'22023','invalid size','v3 rejects unknown size classes');
select throws_ok($$select public.search_benefit_companies_v3(null,null,null,null,' ',false,10,null)$$,'22023','invalid region','v3 rejects blank regions');
select throws_ok($$select public.search_benefit_companies_v3(repeat('x',201),null,null,null,null,false,10,null)$$,'22023','invalid query','v3 rejects oversized queries before lookup');
select throws_ok($$select public.search_benefit_companies_v3(null,null,null,null,null,false,10,'{}')$$,'22023','invalid cursor','v3 rejects malformed cursors content-free');
select throws_ok($$select public.search_benefit_companies_v3(null,null,null,null,null,false,10,'{"normalized_name":"x","company_id":"KR-BIZ-9930000001","extra":true}')$$,'22023','invalid cursor','v3 rejects cursor extra keys');
select throws_ok($$select public.get_benefit_company_v3('bad')$$,'22023','invalid company id','v3 rejects malformed company ids content-free');
reset role;

-- Search collection work is bounded at the frozen absolute page ceiling before hydration.
insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance)
select 'KR-BIZ-'||(9940000000+n)::text,'registered_business','Page Bound '||lpad(n::text,3,'0'),
  'page bound '||lpad(n::text,3,'0'),true,'v3-test','{}'::jsonb
from generate_series(1,51) n;
set local role anon;
insert into v3_results values ('page-bound-1',public.search_benefit_companies_v3('page bound',null,null,null,null,false,50,null));
insert into v3_results
select 'page-bound-2',public.search_benefit_companies_v3('page bound',null,null,null,null,false,50,payload->>'next_cursor')
from v3_results where name='page-bound-1';
select is((select jsonb_array_length(payload->'items') from v3_results where name='page-bound-1'),50,'v3 search returns exactly the absolute maximum of 50 items');
select ok((select (payload->>'has_more')::boolean and payload->>'next_cursor' is not null and (payload->>'total')::integer=51 from v3_results where name='page-bound-1'),'50-item page uses one-row lookahead while retaining the exact total');
select is((select jsonb_array_length(payload->'items') from v3_results where name='page-bound-2'),1,'cursor continuation returns the one remaining company');
select is((select count(distinct item->>'company_id') from v3_results cross join lateral jsonb_array_elements(payload->'items') item where name in ('page-bound-1','page-bound-2')),51::bigint,'50-bound cursor pages have no duplicate or omission');
reset role;

-- Collection ceilings are enforced before JSON aggregation.
insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance) values
 ('KR-BIZ-9930000200','registered_business','Operator Bound 200','operator bound 200',true,'v3-test','{}'),
 ('KR-BIZ-9930000201','registered_business','Operator Bound 201','operator bound 201',true,'v3-test','{}');
insert into public.benefit_operator_reviewed_items(reviewed_item_id,batch_id,candidate_id,company_id,category_id,authority,currentness,limitation_codes,reviewed_candidate_digest,source_binding_digest,decision_digest)
select ('93510000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'93100000-0000-0000-0000-000000000001'::uuid,'BOUND200-'||n,'KR-BIZ-9930000200','health','operator_reviewed','current','{}'::text[],repeat('1',64),repeat('2',64),repeat('3',64) from generate_series(1,200) n
union all
select ('93520000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'93100000-0000-0000-0000-000000000001'::uuid,'BOUND201-'||n,'KR-BIZ-9930000201','health','operator_reviewed','current','{}'::text[],repeat('4',64),repeat('5',64),repeat('6',64) from generate_series(1,201) n;
insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
select ('93610000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,('93510000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'KR-BIZ-9930000200','BOUND200-'||n,'health','operator_reviewed','Bound 200 '||n,'bounded','current','{}'::text[],1,'active','2026-11-24'::timestamptz from generate_series(1,200) n
union all
select ('93620000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,('93520000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'KR-BIZ-9930000201','BOUND201-'||n,'health','operator_reviewed','Bound 201 '||n,'bounded','current','{}'::text[],1,'active','2026-11-24'::timestamptz from generate_series(1,201) n;
insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
select ('93610000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'SOURCE-'||n,'third_party_public','Bound source','https://example.com/bound/'||n,'2026-11-23'::timestamptz,repeat('7',64) from generate_series(1,200) n
union all
select ('93620000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'SOURCE-'||n,'third_party_public','Bound source','https://example.com/bound/'||n,'2026-11-23'::timestamptz,repeat('8',64) from generate_series(1,201) n;
insert into public.benefit_operator_publication_events(event_id,publication_id,publication_revision,event_type,from_status,to_status,source_count,publication_digest,occurred_at)
select ('93710000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,('93610000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,1,'approved',null::text,'active',1,repeat('9',64),'2026-11-24 00:00:01+00'::timestamptz from generate_series(1,200) n
union all
select ('93720000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,('93620000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,1,'approved',null::text,'active',1,repeat('a',64),'2026-11-24 00:00:01+00'::timestamptz from generate_series(1,201) n;
set constraints all immediate;
set constraints all deferred;
set local role anon;
select is(jsonb_array_length(public.get_benefit_company_v3('KR-BIZ-9930000200')->'operator_publications'),200,'v3 detail returns exactly 200 operator publications');
select throws_ok($$select public.get_benefit_company_v3('KR-BIZ-9930000201')$$,'P0001','operator benefit publication limit exceeded','v3 detail fails closed at 201 operator publications');
select ok(pg_get_functiondef('public.search_benefit_companies_v3(text,text[],text,text,text,boolean,integer,text)'::regprocedure) like '%limit p_page_size+1%','v3 search takes only page-size plus lookahead before hydration');
select ok(pg_get_functiondef('public.get_benefit_company_v3(text)'::regprocedure) ~ 'limit 201' and pg_get_functiondef('public.get_benefit_company_v3(text)'::regprocedure) ~ 'limit 8','v3 detail bounds operator overflow probes and source aggregation');
reset role;

select * from finish();
rollback;
