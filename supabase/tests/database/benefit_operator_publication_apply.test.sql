begin;
select no_plan();

insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance)
values ('KR-BIZ-9971000001','registered_business','Apply fixture','apply fixture',false,'operator-apply-test','{}');

create function pg_temp.sha(p_value text) returns text language sql immutable as $$
 select encode(extensions.digest(convert_to(p_value,'utf8'),'sha256'),'hex')
$$;
create function pg_temp.json_sha(p_value jsonb) returns text language sql immutable as $$
 select pg_temp.sha(private.operator_apply_canonical_json(p_value)||chr(10))
$$;
create function pg_temp.jsonl_sha(p_value jsonb) returns text language sql immutable as $$
 select pg_temp.sha((select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality)
   from jsonb_array_elements(p_value) with ordinality))
$$;
create function pg_temp.envelope(p_action text default 'approve',p_request_suffix integer default 1,
 p_revision integer default 1,p_publication uuid default '73000000-0000-0000-0000-000000000001',
 p_predecessor uuid default null) returns text
language plpgsql as $$
declare
 candidate text:='APPLY-CANDIDATE'; reviewed_item uuid:='72000000-0000-0000-0000-000000000001';
 predecessor uuid:=case when p_revision>1 then coalesce(p_predecessor,'73000000-0000-0000-0000-000000000001'::uuid) end;
 common jsonb:=jsonb_build_object(
  'candidate_inventory_sha256',repeat('b',64),'reviewed_candidate_digest',repeat('1',64),
  'source_registry_input_sha256',repeat('d',64),'source_binding_digest',repeat('2',64),
  'decision_digest',repeat('3',64),'decision_input_sha256',repeat('e',64),
  'reviewer_receipt_sha256',repeat('f',64),'review_inventory_sha256',repeat('0',64),
  'producer_id','producer-alpha','reviewer_id','reviewer-beta','reviewed_at','2026-11-25T00:00:00Z',
  'import_schema_version','operator-benefit-import-v1');
 item jsonb; publication jsonb; source jsonb; batch jsonb; envelope jsonb;
begin
 item:=common||jsonb_build_object('candidate_id',candidate,'category','health','currentness','unknown',
  'limitation_codes',jsonb_build_array('currentness_unknown'),'final_authority','operator_reviewed');
 publication:=common||jsonb_build_object('candidate_id',candidate,'company_id','KR-BIZ-9971000001',
  'category_id','health','title','Approved benefit','description','Public-only description',
  'eligibility_text',null,'condition_text',null,'currentness','unknown',
  'limitation_codes',jsonb_build_array('currentness_unknown'),'authority','operator_reviewed');
 source:=common||jsonb_build_object('candidate_id',candidate,'source_id','APPLY-SOURCE-1',
  'company_id','KR-BIZ-9971000001','url','https://example.com/apply/1',
  'source_kind','third_party_public','ownership_scope','third_party','rights_status','paraphrase_allowed',
  'record_digest',repeat('4',64),'checked_at','2026-11-24T12:00:00Z');
 batch:=jsonb_build_object('schema_version','operator-benefit-import-v1',
  'import_contract_version','operator-benefit-public-import-v1',
  'import_contract_sha256','185a9318fc5f4f1453370fae22f3afcf3f59fe229297968e95210c4ff0977a69',
  'candidate_inventory_sha256',repeat('b',64),'candidate_manifest_sha256',repeat('c',64),
  'source_registry_input_sha256',repeat('d',64),'decision_input_sha256',repeat('e',64),
  'reviewer_receipt_sha256',repeat('f',64),'review_inventory_sha256',repeat('0',64),
  'producer_id','producer-alpha','reviewer_id','reviewer-beta','reviewed_at','2026-11-25T00:00:00Z',
  'approved_ids',jsonb_build_array(candidate),
  'decision_bindings',jsonb_build_array(jsonb_build_object('candidate_id',candidate,'decision','approved',
    'reviewed_candidate_digest',repeat('1',64),'source_binding_digest',repeat('2',64),'decision_digest',repeat('3',64))),
  'rejected_decisions','[]'::jsonb,
  'counts',jsonb_build_object('approved',1,'publications',1,'rejected',0,'sources',1));
 envelope:=jsonb_build_object('schema_version','operator-benefit-apply-envelope-v1','action',p_action,
  'batch_id','71000000-0000-0000-0000-000000000010',
  'bundle',jsonb_build_object('import_batch',batch,'reviewed_items',jsonb_build_array(item),
    'operator_publications',jsonb_build_array(publication),'operator_publication_sources',jsonb_build_array(source)),
  'transitions',jsonb_build_array(jsonb_build_object('candidate_id',candidate,'reviewed_item_id',reviewed_item,
    'publication_id',p_publication,'revision',p_revision,'predecessor_publication_id',predecessor)));
 return envelope::text;
end $$;
create function pg_temp.apply(p_key text,p_envelope text) returns jsonb language plpgsql as $$
declare j jsonb:=p_envelope::jsonb; b jsonb:=j->'bundle'; begin
 return public.apply_operator_benefit_import_v1(p_key,p_envelope,
  pg_temp.json_sha(b->'import_batch'),pg_temp.jsonl_sha(b->'reviewed_items'),
  pg_temp.jsonl_sha(b->'operator_publications'),pg_temp.jsonl_sha(b->'operator_publication_sources'));
end $$;
create function pg_temp.rewrite_authority(p_envelope text,p_field text,p_value jsonb) returns text
language plpgsql as $$
declare p jsonb:=p_envelope::jsonb; section text; i integer;
begin
 p:=jsonb_set(p,array['bundle','import_batch',p_field],p_value);
 foreach section in array array['reviewed_items','operator_publications','operator_publication_sources'] loop
  for i in 0..jsonb_array_length(p->'bundle'->section)-1 loop
   p:=jsonb_set(p,array['bundle',section,i::text,p_field],p_value);
  end loop;
 end loop;
 return p::text;
end $$;
create function pg_temp.assert_no_apply_rows(p_batch uuid,p_item uuid,p_publication uuid,p_request text)
returns boolean language sql stable as $$
 select (select count(*) from public.benefit_operator_apply_receipts where request_key=p_request)=0
   and (select count(*) from public.benefit_operator_review_batches where batch_id=p_batch)=0
   and (select count(*) from public.benefit_operator_reviewed_items where reviewed_item_id=p_item)=0
   and (select count(*) from public.benefit_operator_publications where publication_id=p_publication)=0
   and (select count(*) from public.benefit_operator_publication_sources where publication_id=p_publication)=0
   and (select count(*) from public.benefit_operator_publication_events where publication_id=p_publication)=0
$$;

select has_function('public','apply_operator_benefit_import_v1',array['text','text','text','text','text','text'],'raw bounded apply RPC exists');
select function_returns('public','apply_operator_benefit_import_v1',array['text','text','text','text','text','text'],'jsonb','apply RPC returns bounded JSON');
select ok(position('select array[(select count(*) from public.benefit_operator_review_batches)' in
 pg_get_functiondef('public.apply_operator_benefit_import_v1(text,text,text,text,text,text)'::regprocedure))=0,
 'apply verification uses request-owned readback rather than concurrency-unsafe global counts');
select ok(not has_function_privilege('public','public.apply_operator_benefit_import_v1(text,text,text,text,text,text)','EXECUTE')
 and not has_function_privilege('anon','public.apply_operator_benefit_import_v1(text,text,text,text,text,text)','EXECUTE')
 and not has_function_privilege('authenticated','public.apply_operator_benefit_import_v1(text,text,text,text,text,text)','EXECUTE'),
 'browser roles and PUBLIC cannot execute apply');
select ok(has_function_privilege('service_role','public.apply_operator_benefit_import_v1(text,text,text,text,text,text)','EXECUTE'),'service role may execute apply');
set local role anon;
select throws_ok($$select public.apply_operator_benefit_import_v1('forged','{"role":"service_role"}',repeat('0',64),repeat('0',64),repeat('0',64),repeat('0',64))$$,
 '42501','permission denied for function apply_operator_benefit_import_v1','forged body role cannot authorize anon');
reset role;
set local role service_role;
select throws_ok($$select public.apply_operator_benefit_import_v1('bad','{}',repeat('0',64),repeat('0',64),repeat('0',64),repeat('0',64))$$,
 '22023','operator apply payload shape invalid','service role reaches content validator');
reset role;

-- Raw JSON is bounded and duplicate-safe before jsonb conversion, including nested objects.
select throws_ok($$select public.apply_operator_benefit_import_v1('dup','{"schema_version":"operator-benefit-apply-envelope-v1","schema_version":"operator-benefit-apply-envelope-v1"}',repeat('0',64),repeat('0',64),repeat('0',64),repeat('0',64))$$,
 '22023','operator apply duplicate JSON key','top-level duplicate keys reject');
select throws_ok($$select public.apply_operator_benefit_import_v1('dup-nested','{"a":{"x":1,"x":2}}',repeat('0',64),repeat('0',64),repeat('0',64),repeat('0',64))$$,
 '22023','operator apply duplicate JSON key','nested duplicate keys reject');
select throws_ok($$select public.apply_operator_benefit_import_v1('malformed','{"secret":"SENTINEL"',repeat('0',64),repeat('0',64),repeat('0',64),repeat('0',64))$$,
 '22023','operator apply payload invalid','malformed JSON errors are content-free');
select throws_ok($$select public.apply_operator_benefit_import_v1('oversize',repeat(' ',1048577),repeat('0',64),repeat('0',64),repeat('0',64),repeat('0',64))$$,
 '22023','operator apply payload too large','raw byte ceiling precedes parsing');

create temporary table apply_results(result jsonb);
insert into apply_results select pg_temp.apply('apply-1',pg_temp.envelope());
select is((select result->>'status' from apply_results),'applied','exact Task 5 authority applies');
select is((select import_contract_sha256 from public.benefit_operator_review_batches where batch_id='71000000-0000-0000-0000-000000000010'),
 '185a9318fc5f4f1453370fae22f3afcf3f59fe229297968e95210c4ff0977a69','contract hash is pinned');
select is((select producer_id||':'||reviewer_id from public.benefit_operator_review_batches where batch_id='71000000-0000-0000-0000-000000000010'),
 'producer-alpha:reviewer-beta','producer and reviewer authority are retained');
select is((select count(*) from public.benefit_operator_publication_events where publication_id='73000000-0000-0000-0000-000000000001'),1::bigint,'approval derives one exact lifecycle event');
insert into apply_results select pg_temp.apply('apply-1',pg_temp.envelope());
select is((select result->>'status' from apply_results order by ctid desc limit 1),'replayed','exact byte-and-pin replay converges');

-- Fixed external pins cannot be replaced by self-consistent payload rehashing.
select throws_ok($$select public.apply_operator_benefit_import_v1('fixed-pin',changed,
 pg_temp.json_sha(original::jsonb->'bundle'->'import_batch'),
 pg_temp.jsonl_sha(original::jsonb->'bundle'->'reviewed_items'),
 pg_temp.jsonl_sha(original::jsonb->'bundle'->'operator_publications'),
 pg_temp.jsonl_sha(original::jsonb->'bundle'->'operator_publication_sources'))
 from (select pg_temp.envelope() original,
  jsonb_set(pg_temp.envelope()::jsonb,'{bundle,import_batch,producer_id}','"forged-producer"')::text changed)s$$,
 '22023','operator apply authority digest mismatch','self-consistent authority rewrite with fixed pins rejects');
select throws_ok($$select pg_temp.apply('apply-1',jsonb_set(jsonb_set(jsonb_set(jsonb_set(
 pg_temp.envelope()::jsonb,'{bundle,import_batch,reviewer_id}','"changed-reviewer"'),
 '{bundle,reviewed_items,0,reviewer_id}','"changed-reviewer"'),
 '{bundle,operator_publications,0,reviewer_id}','"changed-reviewer"'),
 '{bundle,operator_publication_sources,0,reviewer_id}','"changed-reviewer"')::text)$$,
 '23505','operator apply request identity conflict','same request key with changed authority conflicts');

-- Every independent Task 5 binding is enforced, not merely counts or self-hashes.
select throws_ok($$select pg_temp.apply('binding-1',jsonb_set(pg_temp.envelope()::jsonb,'{bundle,import_batch,approved_ids}','[]')::text)$$,
 '22023','operator apply authority binding invalid','omitted approved id rejects');
select throws_ok($$select pg_temp.apply('binding-2',jsonb_set(pg_temp.envelope()::jsonb,'{bundle,reviewed_items,0,decision_digest}',to_jsonb(repeat('9',64)))::text)$$,
 '22023','operator apply authority binding invalid','changed per-row decision binding rejects');
select throws_ok($$select pg_temp.apply('binding-3',jsonb_set(pg_temp.envelope()::jsonb,'{bundle,operator_publication_sources,0,source_binding_digest}',to_jsonb(repeat('9',64)))::text)$$,
 '22023','operator apply authority binding invalid','changed source binding rejects');

-- Transition requests may change only lifecycle metadata. Rewriting every
-- internally repeated authority field and recomputing all four artifact pins
-- must still conflict with the immutable stored batch.
select throws_ok($$select pg_temp.apply('replace-forged-authority',
 pg_temp.rewrite_authority(pg_temp.envelope('replace',2,2,'73000000-0000-0000-0000-000000000002'),
 'producer_id','"producer-forged"'))$$,
 '23505','operator apply authority binding conflict','replace cannot invent a self-consistent producer authority');

insert into apply_results select pg_temp.apply('replace-1',pg_temp.envelope('replace',2,2,'73000000-0000-0000-0000-000000000002'));
select is((select status from public.benefit_operator_publications where publication_id='73000000-0000-0000-0000-000000000001'),'superseded','replace supersedes predecessor');
select is((select status from public.benefit_operator_publications where publication_id='73000000-0000-0000-0000-000000000002'),'active','replace creates adjacent active revision');
select throws_ok($$select pg_temp.apply('withdraw-forged-source',jsonb_set(pg_temp.envelope('withdraw',3,2,
 '73000000-0000-0000-0000-000000000002')::jsonb,'{bundle,operator_publication_sources,0,url}',
 '"https://example.com/apply/forged"')::text)$$,
 '23505','operator apply authority binding conflict','withdraw requires the exact stored source set and fields');
insert into apply_results select pg_temp.apply('withdraw-1',pg_temp.envelope('withdraw',3,2,'73000000-0000-0000-0000-000000000002'));
select is((select status from public.benefit_operator_publications where publication_id='73000000-0000-0000-0000-000000000002'),'withdrawn','withdraw creates exact terminal state');
select is((select count(*) from public.benefit_operator_publication_events where publication_id='73000000-0000-0000-0000-000000000002'),2::bigint,'withdraw adds exactly one derived event');

-- Exercise the inclusive Task 6 ceiling through the production replace and withdraw paths.
set local session_replication_role=replica;
delete from public.benefit_operator_publication_events where publication_id='73000000-0000-0000-0000-000000000002' and event_type='withdrawn';
update public.benefit_operator_publications set status='superseded' where publication_id='73000000-0000-0000-0000-000000000002';
insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,
 description,eligibility_text,condition_text,currentness,limitation_codes,revision,status,predecessor_publication_id,reviewed_at)
select ('74000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'72000000-0000-0000-0000-000000000001',
 'KR-BIZ-9971000001','APPLY-CANDIDATE','health','operator_reviewed','Approved benefit','Public-only description',null,null,
 'unknown',array['currentness_unknown'],n,case when n=9999 then 'active' else 'superseded' end,
 case when n=3 then '73000000-0000-0000-0000-000000000002'::uuid else ('74000000-0000-0000-0000-'||lpad((n-1)::text,12,'0'))::uuid end,
 '2026-11-25T00:00:00Z' from generate_series(3,9999)n;
insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,ownership_scope,rights_status,title,url,checked_at,source_record_digest)
select ('74000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'APPLY-SOURCE-1','third_party_public','third_party','paraphrase_allowed','Approved benefit',
 'https://example.com/apply/1','2026-11-24T12:00:00Z',repeat('4',64) from generate_series(3,9999)n;
insert into public.benefit_operator_publication_events(event_id,publication_id,publication_revision,event_type,from_status,to_status,
 predecessor_publication_id,source_count,publication_digest,occurred_at)
select ('75000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,
 ('74000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,n,'replaced',null,'active',
 case when n=3 then '73000000-0000-0000-0000-000000000002'::uuid else ('74000000-0000-0000-0000-'||lpad((n-1)::text,12,'0'))::uuid end,
 1,repeat('6',64),'2026-11-25T00:00:00Z' from generate_series(3,9999)n;
set local session_replication_role=origin;
insert into apply_results select pg_temp.apply('replace-10000',pg_temp.envelope('replace',4,10000,
 '74000000-0000-0000-0000-000000010000','74000000-0000-0000-0000-000000009999'));
select is((select revision from public.benefit_operator_publications where publication_id='74000000-0000-0000-0000-000000010000'),10000,'revision 10000 replacement succeeds');
insert into apply_results select pg_temp.apply('withdraw-10000',pg_temp.envelope('withdraw',5,10000,
 '74000000-0000-0000-0000-000000010000','74000000-0000-0000-0000-000000009999'));
select is((select status from public.benefit_operator_publications where publication_id='74000000-0000-0000-0000-000000010000'),'withdrawn','revision 10000 withdrawal succeeds');
select throws_ok($$select pg_temp.apply('replace-10001',pg_temp.envelope('replace',6,10001,
 '74000000-0000-0000-0000-000000010001','74000000-0000-0000-0000-000000010000'))$$,
 '22023','operator apply transition invalid','revision 10001 rejects before locks and writes');

-- A test-installed late trigger fails after meaningful writes; transaction rollback leaves every table clean.
create function pg_temp.reject_late_receipt() returns trigger language plpgsql as $$begin
 if new.request_key='late-failure' then raise exception 'test late failure' using errcode='XX999'; end if; return new; end$$;
create trigger test_late_receipt before insert on public.benefit_operator_apply_receipts for each row execute function pg_temp.reject_late_receipt();
create function pg_temp.late_envelope() returns text language plpgsql as $$declare p jsonb:=pg_temp.envelope()::jsonb; begin
 p:=jsonb_set(p,'{batch_id}','"71000000-0000-0000-0000-000000000090"');
 p:=jsonb_set(p,'{transitions,0,reviewed_item_id}','"72000000-0000-0000-0000-000000000090"');
 p:=jsonb_set(p,'{transitions,0,publication_id}','"73000000-0000-0000-0000-000000000090"');
 p:=jsonb_set(p,'{transitions,0,candidate_id}','"APPLY-LATE"');
 p:=jsonb_set(p,'{bundle,reviewed_items,0,candidate_id}','"APPLY-LATE"');
 p:=jsonb_set(p,'{bundle,operator_publications,0,candidate_id}','"APPLY-LATE"');
 p:=jsonb_set(p,'{bundle,operator_publication_sources,0,candidate_id}','"APPLY-LATE"');
 p:=jsonb_set(p,'{bundle,import_batch,approved_ids,0}','"APPLY-LATE"');
 p:=jsonb_set(p,'{bundle,import_batch,decision_bindings,0,candidate_id}','"APPLY-LATE"');
 p:=jsonb_set(p,'{bundle,import_batch,candidate_inventory_sha256}',to_jsonb(repeat('8',64)));
 p:=jsonb_set(p,'{bundle,reviewed_items,0,candidate_inventory_sha256}',to_jsonb(repeat('8',64)));
 p:=jsonb_set(p,'{bundle,operator_publications,0,candidate_inventory_sha256}',to_jsonb(repeat('8',64)));
 p:=jsonb_set(p,'{bundle,operator_publication_sources,0,candidate_inventory_sha256}',to_jsonb(repeat('8',64)));
 return p::text;
end$$;

-- All caller-controlled validation completes before the first domain write.
-- A write sentinel must remain unreachable for malformed company bindings.
create function pg_temp.reject_any_batch_write() returns trigger language plpgsql as $$begin
 raise exception 'preflight write sentinel reached' using errcode='XX998';
end$$;
create trigger test_preflight_write_sentinel before insert on public.benefit_operator_review_batches
for each row execute function pg_temp.reject_any_batch_write();
create function pg_temp.preflight_outcome(p_key text,p_envelope text) returns text language plpgsql as $$begin
 perform pg_temp.apply(p_key,p_envelope); return 'ok';
exception when others then return sqlstate||':'||sqlerrm; end$$;
select is(pg_temp.preflight_outcome('preflight-company',jsonb_set(pg_temp.late_envelope()::jsonb,
 '{bundle,operator_publications,0,company_id}','"KR-BIZ-DOES-NOT-EXIST"')::text),
 '22023:operator apply authority binding invalid','missing company rejects in preflight before writes');
select is(pg_temp.preflight_outcome('preflight-id',jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(
 pg_temp.late_envelope()::jsonb,'{bundle,reviewed_items,0,candidate_id}','"lower candidate"'),
 '{bundle,operator_publications,0,candidate_id}','"lower candidate"'),
 '{bundle,operator_publication_sources,0,candidate_id}','"lower candidate"'),
 '{bundle,import_batch,approved_ids,0}','"lower candidate"'),
 '{bundle,import_batch,decision_bindings,0,candidate_id}','"lower candidate"')::text),
 '22023:operator apply authority binding invalid','candidate grammar rejects in preflight');
select is(pg_temp.preflight_outcome('preflight-uuid',jsonb_set(pg_temp.late_envelope()::jsonb,
 '{transitions,0,publication_id}','"not-a-uuid"')::text),
 '22023:operator apply transition shape invalid','UUID grammar rejects in preflight');
select is(pg_temp.preflight_outcome('preflight-digest',jsonb_set(pg_temp.late_envelope()::jsonb,
 '{bundle,operator_publications,0,decision_digest}','"xyz"')::text),
 '22023:operator apply authority binding invalid','digest grammar rejects in preflight');
select is(pg_temp.preflight_outcome('preflight-enum',jsonb_set(pg_temp.late_envelope()::jsonb,
 '{bundle,operator_publications,0,authority}','"invented"')::text),
 '22023:operator apply authority binding invalid','enum rejects in preflight');
select is(pg_temp.preflight_outcome('preflight-scalar',jsonb_set(pg_temp.late_envelope()::jsonb,
 '{bundle,operator_publications,0,title}',to_jsonb(repeat('x',201)))::text),
 '22023:operator apply authority binding invalid','scalar character boundary rejects in preflight');
select is(pg_temp.preflight_outcome('preflight-url',jsonb_set(pg_temp.late_envelope()::jsonb,
 '{bundle,operator_publication_sources,0,url}','"https://localhost/private"')::text),
 '22023:operator apply authority binding invalid','URL policy rejects in preflight');
select is(pg_temp.preflight_outcome('preflight-time',jsonb_set(pg_temp.late_envelope()::jsonb,
 '{bundle,operator_publication_sources,0,checked_at}','"2026-11-25T00:00:01Z"')::text),
 '22023:operator apply authority binding invalid','source chronology rejects in preflight');
select is(pg_temp.preflight_outcome('preflight-rights',jsonb_set(pg_temp.late_envelope()::jsonb,
 '{bundle,operator_publication_sources,0,rights_status}','"invented"')::text),
 '22023:operator apply authority binding invalid','source rights enum rejects in preflight');
select is(pg_temp.preflight_outcome('preflight-cardinality',jsonb_set(pg_temp.late_envelope()::jsonb,
 '{bundle,operator_publication_sources}','[]')::text),
 '22023:operator apply collection bounds exceeded','collection cardinality rejects in preflight');
select is(pg_temp.preflight_outcome('preflight-null-transition',jsonb_set(pg_temp.late_envelope()::jsonb,
 '{transitions,0,revision}','null')::text),
 '22023:operator apply transition shape invalid','null transition scalar rejects before the first write');

-- Every Task 5 scalar class is type-exact before ->> extraction or casts.
-- pg_temp.apply recomputes all four artifact hashes so these reach semantic preflight.
create temporary table scalar_type_mutations(
 test_name text primary key,path text[],bad_value jsonb,expected text
);
insert into scalar_type_mutations values
 ('envelope-string-number',array['schema_version'],'1','22023:operator apply payload shape invalid'),
 ('action-string-boolean',array['action'],'true','22023:operator apply payload shape invalid'),
 ('batch-id-string-object',array['batch_id'],'{}','22023:operator apply payload shape invalid'),
 ('batch-schema-string-array',array['bundle','import_batch','schema_version'],'[]','22023:operator apply authority binding invalid'),
 ('batch-digest-string-number',array['bundle','import_batch','candidate_manifest_sha256'],'7','22023:operator apply authority binding invalid'),
 ('batch-timestamp-string-boolean',array['bundle','import_batch','reviewed_at'],'false','22023:operator apply authority binding invalid'),
 ('approved-id-element-string-object',array['bundle','import_batch','approved_ids','0'],'{}','22023:operator apply authority binding invalid'),
 ('count-number-string',array['bundle','import_batch','counts','approved'],'"1"','22023:operator apply authority binding invalid'),
 ('count-number-boolean',array['bundle','import_batch','counts','sources'],'true','22023:operator apply authority binding invalid'),
 ('decision-id-string-array',array['bundle','import_batch','decision_bindings','0','candidate_id'],'[]','22023:operator apply authority binding invalid'),
 ('item-enum-string-number',array['bundle','reviewed_items','0','category'],'1','22023:operator apply authority binding invalid'),
 ('item-digest-string-object',array['bundle','reviewed_items','0','decision_digest'],'{}','22023:operator apply authority binding invalid'),
 ('limitation-element-string-boolean',array['bundle','reviewed_items','0','limitation_codes','0'],'true','22023:operator apply authority binding invalid'),
 ('publication-title-string-number',array['bundle','operator_publications','0','title'],'17','22023:operator apply authority binding invalid'),
 ('publication-description-string-boolean',array['bundle','operator_publications','0','description'],'false','22023:operator apply authority binding invalid'),
 ('eligibility-nullable-object',array['bundle','operator_publications','0','eligibility_text'],'{}','22023:operator apply authority binding invalid'),
 ('condition-nullable-array',array['bundle','operator_publications','0','condition_text'],'[]','22023:operator apply authority binding invalid'),
 ('source-url-string-number',array['bundle','operator_publication_sources','0','url'],'3','22023:operator apply authority binding invalid'),
 ('source-timestamp-string-object',array['bundle','operator_publication_sources','0','checked_at'],'{}','22023:operator apply authority binding invalid'),
 ('transition-candidate-string-boolean',array['transitions','0','candidate_id'],'true','22023:operator apply transition shape invalid'),
 ('transition-revision-number-string',array['transitions','0','revision'],'"1"','22023:operator apply transition shape invalid'),
 ('transition-revision-integer-fraction',array['transitions','0','revision'],'1.5','22023:operator apply transition shape invalid'),
 ('transition-nullable-predecessor-object',array['transitions','0','predecessor_publication_id'],'{}','22023:operator apply transition shape invalid');

select is_empty($$
 select test_name||':'||actual||':'||expected
 from scalar_type_mutations m
 cross join lateral (select pg_temp.preflight_outcome('type-'||test_name,
   jsonb_set(pg_temp.late_envelope()::jsonb,path,bad_value)::text) actual) r
 where actual<>expected
$$,'wrong JSON scalar types reject with their stable content-free pre-write error');
select ok(not exists(select 1 from public.benefit_operator_apply_receipts where request_key like 'type-%')
 and pg_temp.assert_no_apply_rows('71000000-0000-0000-0000-000000000090','72000000-0000-0000-0000-000000000090',
 '73000000-0000-0000-0000-000000000090','type-envelope-string-number'),
 'type mutation matrix leaves zero receipt and domain residue');

select is(pg_temp.preflight_outcome('preflight-uuid-canonical',jsonb_set(pg_temp.late_envelope()::jsonb,
 '{transitions,0,publication_id}','"73000000-0000-0000-0000-00000000009A"')::text),
 '22023:operator apply transition shape invalid','transition UUIDs require one canonical spelling before uniqueness checks');
select is(pg_temp.preflight_outcome('preflight-future-review',pg_temp.rewrite_authority(pg_temp.late_envelope(),
 'reviewed_at',to_jsonb(to_char(clock_timestamp()+interval '1 minute','YYYY-MM-DD"T"HH24:MI:SS"Z"')))),
 '22023:operator apply authority binding invalid','future review timestamp rejects before the first write');
select is(pg_temp.preflight_outcome('preflight-batch-authority-unique',pg_temp.rewrite_authority(
 pg_temp.late_envelope(),'candidate_inventory_sha256',to_jsonb(repeat('b',64)))),
 '23505:operator apply lineage conflict','stored batch authority uniqueness rejects before the first write');
select is(pg_temp.preflight_outcome('preflight-publication-tuple',jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(
 pg_temp.late_envelope()::jsonb,'{transitions,0,candidate_id}','"APPLY-CANDIDATE"'),
 '{bundle,reviewed_items,0,candidate_id}','"APPLY-CANDIDATE"'),
 '{bundle,operator_publications,0,candidate_id}','"APPLY-CANDIDATE"'),
 '{bundle,operator_publication_sources,0,candidate_id}','"APPLY-CANDIDATE"'),
 '{bundle,import_batch,approved_ids,0}','"APPLY-CANDIDATE"'),
 '{bundle,import_batch,decision_bindings,0,candidate_id}','"APPLY-CANDIDATE"')::text),
 '23505:operator apply lineage conflict','publication lineage tuple collision rejects before the first write');
select is(pg_temp.preflight_outcome('preflight-publication-collision',jsonb_set(pg_temp.late_envelope()::jsonb,
 '{transitions,0,publication_id}','"73000000-0000-0000-0000-000000000001"')::text),
 '23505:operator apply lineage conflict','publication identity collision rejects before the first write');
select ok(pg_temp.assert_no_apply_rows('71000000-0000-0000-0000-000000000090','72000000-0000-0000-0000-000000000090',
 '73000000-0000-0000-0000-000000000090','preflight-company')
 and not exists(select 1 from public.benefit_operator_apply_receipts where request_key like 'preflight-%'),
 'every invalid preflight class leaves all six apply tables empty');
drop trigger test_preflight_write_sentinel on public.benefit_operator_review_batches;

select throws_ok($$select pg_temp.apply('late-failure',pg_temp.late_envelope())$$,
 'XX000','operator apply failed','test trigger fails after domain writes');
select is((select array[
 (select count(*) from public.benefit_operator_apply_receipts where request_key='late-failure'),
 (select count(*) from public.benefit_operator_review_batches where batch_id='71000000-0000-0000-0000-000000000090'),
 (select count(*) from public.benefit_operator_reviewed_items where reviewed_item_id='72000000-0000-0000-0000-000000000090'),
 (select count(*) from public.benefit_operator_publications where publication_id='73000000-0000-0000-0000-000000000090'),
 (select count(*) from public.benefit_operator_publication_sources where publication_id='73000000-0000-0000-0000-000000000090'),
 (select count(*) from public.benefit_operator_publication_events where publication_id='73000000-0000-0000-0000-000000000090')]),array[0::bigint,0,0,0,0,0],
 'late failure leaves zero residue in every Task 6/7 table');

-- Trigger rewrites/additions are detected by bidirectional read-back and roll back.
create function pg_temp.rewrite_apply_source() returns trigger language plpgsql as $$begin
 if new.publication_id='73000000-0000-0000-0000-000000000090' then new.url:='https://example.com/rewritten'; end if;
 return new; end$$;
create trigger test_rewrite_apply_source before insert on public.benefit_operator_publication_sources
for each row execute function pg_temp.rewrite_apply_source();
select throws_ok($$select pg_temp.apply('rewrite-failure',pg_temp.late_envelope())$$,
 '23514','operator apply persisted comparison failed','trigger-rewritten import-owned source rejects');
select is((select count(*) from public.benefit_operator_publications where publication_id='73000000-0000-0000-0000-000000000090'),
 0::bigint,'read-back failure rolls back rewritten domain rows');
drop trigger test_rewrite_apply_source on public.benefit_operator_publication_sources;

select throws_ok($$select pg_temp.apply('wrong-contract',jsonb_set(pg_temp.late_envelope()::jsonb,
 '{bundle,import_batch,import_contract_sha256}',to_jsonb(repeat('9',64)))::text)$$,
 '22023','operator apply authority binding invalid','fake import contract hash rejects');

select * from finish();
rollback;
