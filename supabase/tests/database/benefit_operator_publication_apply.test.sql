begin;
select no_plan();

insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance)
values ('KR-BIZ-9971000001','registered_business','Apply fixture','apply fixture',false,'operator-apply-test','{}');

create function pg_temp.sha(p_value jsonb) returns text language sql immutable as $$
  select encode(extensions.digest(convert_to(p_value::text,'utf8'),'sha256'),'hex')
$$;
create function pg_temp.payload(p_action text default 'approve',p_request uuid default '71000000-0000-0000-0000-000000000001')
returns jsonb language plpgsql as $$
declare
  v_items jsonb;
  v_publications jsonb;
  v_sources jsonb;
  v_batch jsonb;
  v_publication uuid:=case p_action when 'replace' then '73000000-0000-0000-0000-000000000002'::uuid else '73000000-0000-0000-0000-000000000001'::uuid end;
  v_revision integer:=case p_action when 'replace' then 2 else 1 end;
  v_predecessor uuid:=case p_action when 'replace' then '73000000-0000-0000-0000-000000000001'::uuid else null end;
begin
  if p_action='withdraw' then
    return jsonb_build_object('schema_version','operator-benefit-apply-v1','request_id',p_request,
      'action','withdraw','batch',null,'items','[]'::jsonb,
      'publications',jsonb_build_array(jsonb_build_object('publication_id','73000000-0000-0000-0000-000000000002','reviewed_item_id','72000000-0000-0000-0000-000000000001','revision',2)),
      'sources','[]'::jsonb);
  end if;
  v_items:=case when p_action='approve' then jsonb_build_array(jsonb_build_object(
    'reviewed_item_id','72000000-0000-0000-0000-000000000001','candidate_id','APPLY-CANDIDATE','company_id','KR-BIZ-9971000001',
    'category_id','health','authority','operator_reviewed','currentness','unknown','limitation_codes',jsonb_build_array('currentness_unknown'),
    'reviewed_candidate_digest',repeat('1',64),'source_binding_digest',repeat('2',64),'decision_digest',repeat('3',64))) else '[]'::jsonb end;
  v_publications:=jsonb_build_array(jsonb_build_object(
    'publication_id',v_publication,'reviewed_item_id','72000000-0000-0000-0000-000000000001','company_id','KR-BIZ-9971000001',
    'candidate_id','APPLY-CANDIDATE','category_id','health','authority','operator_reviewed','title',case when p_action='replace' then 'Replacement benefit' else 'Approved benefit' end,
    'description','Public-only description','eligibility_text',null,'condition_text',null,'currentness','unknown',
    'limitation_codes',jsonb_build_array('currentness_unknown'),'revision',v_revision,'predecessor_publication_id',v_predecessor,
    'observed_at','2026-11-24T00:00:00Z','reviewed_at','2026-11-25T00:00:00Z'));
  v_sources:=jsonb_build_array(jsonb_build_object('publication_id',v_publication,'source_id',case when p_action='replace' then 'APPLY-SOURCE-2' else 'APPLY-SOURCE-1' end,
    'source_kind','third_party_public','title','Public source','url',case when p_action='replace' then 'https://example.com/apply/2' else 'https://example.com/apply/1' end,
    'observed_at','2026-11-23T00:00:00Z','checked_at','2026-11-24T12:00:00Z','source_record_digest',repeat(case when p_action='replace' then '5' else '4' end,64)));
  v_batch:=case when p_action='approve' then jsonb_build_object(
    'batch_id','71000000-0000-0000-0000-000000000010','import_schema_version','operator-benefit-import-v1',
    'import_contract_version','operator-benefit-public-import-v1','import_contract_sha256',repeat('a',64),
    'candidate_inventory_sha256',repeat('b',64),'candidate_manifest_sha256',repeat('c',64),
    'source_registry_input_sha256',repeat('d',64),'decision_input_sha256',repeat('e',64),
    'reviewer_receipt_sha256',repeat('f',64),'review_inventory_sha256',repeat('0',64),'reviewed_at','2026-11-25T00:00:00Z',
    'counts',jsonb_build_object('approved',1,'publications',1,'rejected',0,'sources',1),
    'items_sha256',pg_temp.sha(v_items),'publications_sha256',pg_temp.sha(v_publications),'sources_sha256',pg_temp.sha(v_sources)) else null end;
  return jsonb_build_object('schema_version','operator-benefit-apply-v1','request_id',p_request,'action',p_action,
    'batch',v_batch,'items',v_items,'publications',v_publications,'sources',v_sources);
end $$;

select has_function('public','apply_operator_benefit_import_v1',array['jsonb','text'],'versioned apply RPC exists');
select function_returns('public','apply_operator_benefit_import_v1',array['jsonb','text'],'jsonb','apply RPC returns bounded JSON');
select ok(not has_function_privilege('public','public.apply_operator_benefit_import_v1(jsonb,text)','EXECUTE')
  and not has_function_privilege('anon','public.apply_operator_benefit_import_v1(jsonb,text)','EXECUTE')
  and not has_function_privilege('authenticated','public.apply_operator_benefit_import_v1(jsonb,text)','EXECUTE'),
  'browser roles and PUBLIC cannot execute apply');
select ok(has_function_privilege('service_role','public.apply_operator_benefit_import_v1(jsonb,text)','EXECUTE'),'service role may execute apply');
set local role anon;
select throws_ok($$select public.apply_operator_benefit_import_v1('{}'::jsonb,repeat('0',64))$$,'42501','permission denied for function apply_operator_benefit_import_v1','anon cannot invoke apply');
reset role;
set local role authenticated;
select throws_ok($$select public.apply_operator_benefit_import_v1('{}'::jsonb,repeat('0',64))$$,'42501','permission denied for function apply_operator_benefit_import_v1','authenticated cannot invoke apply');
reset role;
select ok(pg_get_functiondef('public.apply_operator_benefit_import_v1(jsonb,text)'::regprocedure) like '%SECURITY DEFINER%'
  and pg_get_functiondef('public.apply_operator_benefit_import_v1(jsonb,text)'::regprocedure) like '%SET search_path TO %',
  'apply uses SECURITY DEFINER with an empty search path');

create temporary table apply_results(result jsonb);
insert into apply_results select public.apply_operator_benefit_import_v1(p,pg_temp.sha(p)) from (select pg_temp.payload() p)s;
select is((select result->>'status' from apply_results),'applied','initial approval applies');
select is((select result->>'publication_count' from apply_results),'1','result exposes a bounded publication count');
select is((select count(*) from public.benefit_operator_review_batches where batch_id='71000000-0000-0000-0000-000000000010'),1::bigint,'approval inserts one batch');
select is((select count(*) from public.benefit_operator_reviewed_items where reviewed_item_id='72000000-0000-0000-0000-000000000001'),1::bigint,'approval inserts one reviewed item');
select is((select count(*) from public.benefit_operator_publications where publication_id='73000000-0000-0000-0000-000000000001'),1::bigint,'approval inserts one publication');
select is((select count(*) from public.benefit_operator_publication_sources where publication_id='73000000-0000-0000-0000-000000000001'),1::bigint,'approval inserts exact sources');
select is((select count(*) from public.benefit_operator_publication_events where publication_id='73000000-0000-0000-0000-000000000001' and event_type='approved'),1::bigint,'approval emits one event');

insert into apply_results select public.apply_operator_benefit_import_v1(p,pg_temp.sha(p)) from (select pg_temp.payload() p)s;
select is((select result->>'status' from apply_results order by ctid desc limit 1),'replayed','exact replay returns authoritative replay');
select is((select count(*) from public.benefit_operator_publication_events where publication_id='73000000-0000-0000-0000-000000000001'),1::bigint,'exact replay emits no event');
select throws_ok($$select public.apply_operator_benefit_import_v1(p,pg_temp.sha(pg_temp.payload())) from
 (select jsonb_set(pg_temp.payload(),'{publications,0,title}','"changed"') p)s$$,'22023','operator apply request digest mismatch','changed payload with stale digest rejects');
select throws_ok($$select public.apply_operator_benefit_import_v1(p,pg_temp.sha(p)) from
 (select jsonb_set(pg_temp.payload(),'{publications,0,title}','"changed"') p)s$$,'23505','operator apply request identity conflict','changed payload with recomputed digest cannot reuse request id');

select throws_ok($$select public.apply_operator_benefit_import_v1(p,pg_temp.sha(p)) from
 (select jsonb_set(pg_temp.payload('approve','71000000-0000-0000-0000-000000000098'),'{batch,counts,sources}','2') p)s$$,'22023','operator apply count mismatch','count validation precedes writes');
select throws_ok($$select public.apply_operator_benefit_import_v1(p,pg_temp.sha(p)) from
 (select p||jsonb_build_object('private_origin','sentinel') p from (select pg_temp.payload('approve','71000000-0000-0000-0000-000000000099') p)x)s$$,
 '22023','operator apply payload shape invalid','unknown or private top-level fields reject');
select throws_ok($$select public.apply_operator_benefit_import_v1(p,pg_temp.sha(p)) from
 (select jsonb_set(pg_temp.payload('approve','71000000-0000-0000-0000-000000000099'),'{items}',
  (pg_temp.payload()->'items')||(pg_temp.payload()->'items')) p)s$$,'22023','operator apply duplicate logical id','duplicate reviewed item ids reject');

insert into apply_results select public.apply_operator_benefit_import_v1(p,pg_temp.sha(p)) from (select pg_temp.payload('replace','71000000-0000-0000-0000-000000000002') p)s;
select is((select status from public.benefit_operator_publications where publication_id='73000000-0000-0000-0000-000000000001'),'superseded','replacement supersedes predecessor');
select is((select status from public.benefit_operator_publications where publication_id='73000000-0000-0000-0000-000000000002'),'active','replacement activates adjacent successor');
select is((select count(*) from public.benefit_operator_publication_events where publication_id='73000000-0000-0000-0000-000000000002' and event_type='replaced'),1::bigint,'replacement emits exact event');

insert into apply_results select public.apply_operator_benefit_import_v1(p,pg_temp.sha(p)) from (select pg_temp.payload('withdraw','71000000-0000-0000-0000-000000000003') p)s;
select is((select status from public.benefit_operator_publications where publication_id='73000000-0000-0000-0000-000000000002'),'withdrawn','withdrawal creates genuine final withdrawn state');
select is((select count(*) from public.benefit_operator_publications where reviewed_item_id='72000000-0000-0000-0000-000000000001' and status='active'),0::bigint,'withdrawal leaves zero active revisions');
select is((select count(*) from public.benefit_operator_publication_events where publication_id='73000000-0000-0000-0000-000000000002' and event_type='withdrawn'),1::bigint,'withdrawal emits exact event');

create function pg_temp.late_failure() returns void language plpgsql as $$
declare p jsonb:=pg_temp.payload('approve','71000000-0000-0000-0000-000000000090'); items jsonb; pubs jsonb; sources jsonb;
begin
  p:=jsonb_set(p,'{batch,batch_id}','"71000000-0000-0000-0000-000000000090"');
  p:=jsonb_set(p,'{batch,import_contract_sha256}',to_jsonb(repeat('9',64)));
  p:=jsonb_set(p,'{batch,candidate_inventory_sha256}',to_jsonb(repeat('8',64)));
  p:=jsonb_set(p,'{batch,reviewer_receipt_sha256}',to_jsonb(repeat('7',64)));
  p:=jsonb_set(p,'{items,0,reviewed_item_id}','"72000000-0000-0000-0000-000000000090"');
  p:=jsonb_set(p,'{items,0,candidate_id}','"APPLY-LATE"');
  p:=jsonb_set(p,'{publications,0,publication_id}','"73000000-0000-0000-0000-000000000090"');
  p:=jsonb_set(p,'{publications,0,reviewed_item_id}','"72000000-0000-0000-0000-000000000090"');
  p:=jsonb_set(p,'{publications,0,candidate_id}','"APPLY-LATE"');
  p:=jsonb_set(p,'{sources,0,publication_id}','"73000000-0000-0000-0000-000000000090"');
  items:=p->'items'; pubs:=p->'publications'; sources:=p->'sources';
  p:=jsonb_set(p,'{batch,items_sha256}',to_jsonb(pg_temp.sha(items)));
  p:=jsonb_set(p,'{batch,publications_sha256}',to_jsonb(pg_temp.sha(pubs)));
  p:=jsonb_set(p,'{batch,sources_sha256}',to_jsonb(pg_temp.sha(sources)));
  perform set_config('benefit_operator.test_fail_after_write','on',true);
  perform public.apply_operator_benefit_import_v1(p,pg_temp.sha(p));
end $$;
select throws_ok('select pg_temp.late_failure()','XX000','operator apply injected late failure','test-only late failure occurs after meaningful writes');
select is((select count(*) from public.benefit_operator_apply_receipts where request_id='71000000-0000-0000-0000-000000000090'),0::bigint,'late failure leaves no receipt');
select is((select count(*) from public.benefit_operator_review_batches where batch_id='71000000-0000-0000-0000-000000000010'),1::bigint,'late failure does not add a batch');

select * from finish();
rollback;
