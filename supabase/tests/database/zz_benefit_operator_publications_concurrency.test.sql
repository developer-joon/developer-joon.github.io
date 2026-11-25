begin;
select no_plan();
create extension if not exists dblink with schema extensions;
create temporary table race_state(connection_string text,startup_residue integer,one_pid integer,two_pid integer,completed_connection text,import_lock bigint);
create function pg_temp.wait_for_completed(p_timeout interval default interval '4 seconds') returns text language plpgsql as $$
declare deadline timestamptz:=clock_timestamp()+p_timeout;
begin
 loop
  if extensions.dblink_is_busy('bo_one')=0 then return 'bo_one'; end if;
  if extensions.dblink_is_busy('bo_two')=0 then return 'bo_two'; end if;
  if clock_timestamp()>=deadline then return null; end if;
  perform pg_sleep(0.01);
 end loop;
end$$;
create function pg_temp.wait_for_race_waiters(p_one integer,p_two integer,p_expected integer,p_timeout interval default interval '4 seconds') returns boolean language plpgsql as $$
declare deadline timestamptz:=clock_timestamp()+p_timeout;
begin
 loop
  if (select count(*) from pg_stat_activity where wait_event_type='Lock' and pid in (p_one,p_two))>=p_expected then return true; end if;
  if clock_timestamp()>=deadline then return false; end if;
  perform pg_sleep(0.01);
 end loop;
end$$;
insert into race_state(connection_string,startup_residue) select format('hostaddr=%s port=%s dbname=%L user=%L password=postgres options=%L',coalesce(host(inet_server_addr()),'127.0.0.1'),inet_server_port(),current_database(),current_user,'-c statement_timeout=10000 -c lock_timeout=7000'),0;
select extensions.dblink_connect('bo_setup',connection_string) from race_state;
update race_state set startup_residue=(select residue from race_state s cross join lateral extensions.dblink(s.connection_string,$q$
 select ((select count(*) from public.benefit_operator_apply_receipts where request_key like 'race-%')+
 (select count(*) from public.benefit_operator_publication_events where publication_id::text like '79000000-%')+
 (select count(*) from public.benefit_operator_publication_sources where publication_id::text like '79000000-%')+
 (select count(*) from public.benefit_operator_publications where publication_id::text like '79000000-%')+
 (select count(*) from public.benefit_operator_reviewed_items where reviewed_item_id::text like '78000000-%')+
 (select count(*) from public.benefit_operator_review_batches where batch_id::text like '77000000-%')+
 (select count(*) from public.benefit_companies where company_id like 'KR-BIZ-9972%'))::integer$q$)r(residue integer));
update race_state set startup_residue=startup_residue+(select residue from race_state s cross join lateral extensions.dblink(s.connection_string,$q$
 select ((to_regprocedure('private.operator_apply_race_envelope(integer,uuid,text,uuid,uuid,text)') is not null)::integer+
 (to_regprocedure('private.operator_apply_multi_race_envelope(text,uuid,integer)') is not null)::integer)$q$)r(residue integer));
select diag(case when startup_residue=0 then 'clean startup' else 'interrupted recovery: reserved residue='||startup_residue end) from race_state;
-- Only nonzero reserved residue authorizes recovery cleanup.
select extensions.dblink_exec('bo_setup',$sql$set session_replication_role=replica; delete from public.benefit_operator_apply_receipts where request_key like 'race-%'; delete from public.benefit_operator_publication_events where publication_id::text like '79000000-%'; delete from public.benefit_operator_publication_sources where publication_id::text like '79000000-%'; delete from public.benefit_operator_publications where publication_id::text like '79000000-%'; delete from public.benefit_operator_reviewed_items where reviewed_item_id::text like '78000000-%'; delete from public.benefit_operator_review_batches where batch_id::text like '77000000-%'; delete from public.benefit_companies where company_id like 'KR-BIZ-9972%'; drop function if exists private.operator_apply_race_envelope(integer,uuid,text,uuid,uuid,text); drop function if exists private.operator_apply_multi_race_envelope(text,uuid,integer); set session_replication_role=origin$sql$) from race_state where startup_residue>0;
select is((select setting from race_state s cross join lateral extensions.dblink(s.connection_string,'select current_setting(''session_replication_role'')')r(setting text)),'origin','shared setting baseline is origin');
select is((select setting from race_state s cross join lateral extensions.dblink(s.connection_string,'select current_setting(''benefit_operator.test_fail_after_write'',true)')r(setting text)),null,'production test GUC is absent');
select extensions.dblink_exec('bo_setup',$sql$
 insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance) values ('KR-BIZ-9972000001','registered_business','Race fixture','race fixture',false,'operator-race-test','{}');
 create function private.operator_apply_race_envelope(p_revision integer default 1,p_publication uuid default '79000000-0000-0000-0000-000000000001',p_action text default null,p_predecessor uuid default null,p_batch uuid default '77000000-0000-0000-0000-000000000010',p_mutation text default null) returns text language plpgsql set search_path='' as $fn$
 declare common jsonb; item jsonb; publication jsonb; source jsonb; batch jsonb; begin
 common:=jsonb_build_object('candidate_inventory_sha256',repeat('b',64),'reviewed_candidate_digest',repeat('1',64),'source_registry_input_sha256',repeat('d',64),'source_binding_digest',repeat('2',64),'decision_digest',repeat('3',64),'decision_input_sha256',repeat('e',64),'reviewer_receipt_sha256',repeat('f',64),'review_inventory_sha256',repeat('0',64),'producer_id','producer-alpha','reviewer_id','reviewer-beta','reviewed_at','2026-11-25T00:00:00Z','import_schema_version','operator-benefit-import-v1');
 item:=common||jsonb_build_object('candidate_id','RACE-CANDIDATE','category','health','currentness','unknown','limitation_codes',jsonb_build_array('currentness_unknown'),'final_authority','operator_reviewed');
 publication:=common||jsonb_build_object('candidate_id','RACE-CANDIDATE','company_id','KR-BIZ-9972000001','category_id','health','title','Race benefit','description',case when p_mutation='description' then 'Changed race description' else 'Race description' end,'eligibility_text',null,'condition_text',null,'currentness','unknown','limitation_codes',jsonb_build_array('currentness_unknown'),'authority','operator_reviewed');
 source:=common||jsonb_build_object('candidate_id','RACE-CANDIDATE','source_id','RACE-SOURCE','company_id','KR-BIZ-9972000001','url','https://example.com/race/source','source_kind','third_party_public','ownership_scope','third_party','rights_status','paraphrase_allowed','record_digest',repeat('4',64),'checked_at','2026-11-24T00:00:00Z');
 batch:=jsonb_build_object('schema_version','operator-benefit-import-v1','import_contract_version','operator-benefit-public-import-v1','import_contract_sha256','185a9318fc5f4f1453370fae22f3afcf3f59fe229297968e95210c4ff0977a69','candidate_inventory_sha256',repeat('b',64),'candidate_manifest_sha256',repeat('c',64),'source_registry_input_sha256',repeat('d',64),'decision_input_sha256',repeat('e',64),'reviewer_receipt_sha256',repeat('f',64),'review_inventory_sha256',repeat('0',64),'producer_id','producer-alpha','reviewer_id','reviewer-beta','reviewed_at','2026-11-25T00:00:00Z','approved_ids',jsonb_build_array('RACE-CANDIDATE'),'decision_bindings',jsonb_build_array(jsonb_build_object('candidate_id','RACE-CANDIDATE','decision','approved','reviewed_candidate_digest',repeat('1',64),'source_binding_digest',repeat('2',64),'decision_digest',repeat('3',64))),'rejected_decisions','[]'::jsonb,'counts',jsonb_build_object('approved',1,'publications',1,'rejected',0,'sources',1));
 return jsonb_build_object('schema_version','operator-benefit-apply-envelope-v1','action',coalesce(p_action,case when p_revision=1 then 'approve' else 'replace' end),'batch_id',p_batch,'bundle',jsonb_build_object('import_batch',batch,'reviewed_items',jsonb_build_array(item),'operator_publications',jsonb_build_array(publication),'operator_publication_sources',jsonb_build_array(source)),'transitions',jsonb_build_array(jsonb_build_object('candidate_id','RACE-CANDIDATE','reviewed_item_id','78000000-0000-0000-0000-000000000001','publication_id',p_publication,'revision',p_revision,'predecessor_publication_id',case when p_revision=1 then null else coalesce(p_predecessor,'79000000-0000-0000-0000-000000000001') end)))::text; end $fn$;
 revoke all on function private.operator_apply_race_envelope(integer,uuid,text,uuid,uuid,text) from public,anon,authenticated,service_role;
 create function private.operator_apply_multi_race_envelope(p_order text,p_batch uuid,p_offset integer default 0) returns text language plpgsql set search_path='' as $fn$
 declare common jsonb; items jsonb; pubs jsonb; sources jsonb; transitions jsonb; batch jsonb;
 begin
  common:=jsonb_build_object('candidate_inventory_sha256',repeat(case when p_offset=0 then '8' else 'a' end,64),'source_registry_input_sha256',repeat(case when p_offset=0 then '6' else 'b' end,64),'decision_input_sha256',repeat(case when p_offset=0 then '5' else 'c' end,64),'reviewer_receipt_sha256',repeat(case when p_offset=0 then '4' else 'd' end,64),'review_inventory_sha256',repeat(case when p_offset=0 then '3' else 'e' end,64),'producer_id','producer-alpha','reviewer_id','reviewer-beta','reviewed_at','2026-11-25T00:00:00Z','import_schema_version','operator-benefit-import-v1');
  with rows as (select n,'RACE-MULTI-'||chr(64+p_offset+n) candidate,
    ('78000000-0000-0000-0000-'||lpad((p_offset+n+1)::text,12,'0'))::uuid item_id,
    ('79000000-0000-0000-0000-'||lpad((p_offset+n+4)::text,12,'0'))::uuid pub_id,
    'MULTI-'||chr(64+p_offset+n) source_id,case n when 1 then '7' else '8' end digit
    from generate_series(1,2)n)
  select
   jsonb_agg(common||jsonb_build_object('candidate_id',candidate,'category','health','currentness','unknown','limitation_codes',jsonb_build_array('currentness_unknown'),'final_authority','operator_reviewed','reviewed_candidate_digest',repeat(digit,64),'source_binding_digest',repeat('2',64),'decision_digest',repeat(digit,64)) order by case when p_order='ab' then n else -n end),
   jsonb_agg(common||jsonb_build_object('candidate_id',candidate,'company_id','KR-BIZ-9972000001','category_id','health','title','Race multi '||candidate,'description','Opposite order race','eligibility_text',null,'condition_text',null,'currentness','unknown','limitation_codes',jsonb_build_array('currentness_unknown'),'authority','operator_reviewed','reviewed_candidate_digest',repeat(digit,64),'source_binding_digest',repeat('2',64),'decision_digest',repeat(digit,64)) order by case when p_order='ab' then n else -n end),
   jsonb_agg(common||jsonb_build_object('candidate_id',candidate,'source_id',source_id,'company_id','KR-BIZ-9972000001','url','https://example.com/race/multi/'||lower(source_id),'source_kind','third_party_public','ownership_scope','third_party','rights_status','paraphrase_allowed','record_digest',repeat(digit,64),'checked_at','2026-11-24T00:00:00Z','reviewed_candidate_digest',repeat(digit,64),'source_binding_digest',repeat('2',64),'decision_digest',repeat(digit,64)) order by case when p_order='ab' then n else -n end),
   jsonb_agg(jsonb_build_object('candidate_id',candidate,'reviewed_item_id',item_id,'publication_id',pub_id,'revision',1,'predecessor_publication_id',null) order by case when p_order='ab' then n else -n end)
  into items,pubs,sources,transitions from rows;
  batch:=jsonb_build_object('schema_version','operator-benefit-import-v1','import_contract_version','operator-benefit-public-import-v1','import_contract_sha256','185a9318fc5f4f1453370fae22f3afcf3f59fe229297968e95210c4ff0977a69','candidate_inventory_sha256',common->>'candidate_inventory_sha256','candidate_manifest_sha256',repeat(case when p_offset=0 then '7' else 'f' end,64),'source_registry_input_sha256',common->>'source_registry_input_sha256','decision_input_sha256',common->>'decision_input_sha256','reviewer_receipt_sha256',common->>'reviewer_receipt_sha256','review_inventory_sha256',common->>'review_inventory_sha256','producer_id','producer-alpha','reviewer_id','reviewer-beta','reviewed_at','2026-11-25T00:00:00Z','approved_ids',(select jsonb_agg(value->>'candidate_id' order by ordinality) from jsonb_array_elements(items) with ordinality),'decision_bindings',(select jsonb_agg(jsonb_build_object('candidate_id',value->>'candidate_id','decision','approved','reviewed_candidate_digest',value->>'reviewed_candidate_digest','source_binding_digest',value->>'source_binding_digest','decision_digest',value->>'decision_digest') order by ordinality) from jsonb_array_elements(items) with ordinality),'rejected_decisions','[]'::jsonb,'counts',jsonb_build_object('approved',2,'publications',2,'rejected',0,'sources',2));
  return jsonb_build_object('schema_version','operator-benefit-apply-envelope-v1','action','approve','batch_id',p_batch,'bundle',jsonb_build_object('import_batch',batch,'reviewed_items',items,'operator_publications',pubs,'operator_publication_sources',sources),'transitions',transitions)::text;
 end $fn$;
 revoke all on function private.operator_apply_multi_race_envelope(text,uuid,integer) from public,anon,authenticated,service_role;
$sql$);
select extensions.dblink_connect('bo_one',connection_string),extensions.dblink_connect('bo_two',connection_string) from race_state;
update race_state set one_pid=(select pid from extensions.dblink('bo_one','select pg_backend_pid()')r(pid integer)),
 two_pid=(select pid from extensions.dblink('bo_two','select pg_backend_pid()')r(pid integer));
select extensions.dblink_exec(name,$sql$create function pg_temp.run_apply(p_key text,p_revision integer default 1,p_pub uuid default '79000000-0000-0000-0000-000000000001',p_action text default null,p_pred uuid default null,p_batch uuid default '77000000-0000-0000-0000-000000000010',p_mutation text default null) returns text language plpgsql as $fn$ declare raw text:=private.operator_apply_race_envelope(p_revision,p_pub,p_action,p_pred,p_batch,p_mutation); j jsonb:=raw::jsonb; b jsonb:=j->'bundle'; ib text; ri text; op text; os text; begin ib:=private.operator_apply_canonical_json(b->'import_batch')||chr(10); select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) into ri from jsonb_array_elements(b->'reviewed_items') with ordinality; select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) into op from jsonb_array_elements(b->'operator_publications') with ordinality; select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) into os from jsonb_array_elements(b->'operator_publication_sources') with ordinality; perform public.apply_operator_benefit_import_v1(p_key,raw,encode(extensions.digest(convert_to(ib,'utf8'),'sha256'),'hex'),encode(extensions.digest(convert_to(ri,'utf8'),'sha256'),'hex'),encode(extensions.digest(convert_to(op,'utf8'),'sha256'),'hex'),encode(extensions.digest(convert_to(os,'utf8'),'sha256'),'hex')); return 'ok'; exception when others then return sqlstate||':'||sqlerrm; end $fn$$sql$) from unnest(array['bo_one','bo_two']) name;
select extensions.dblink_exec(name,$sql$create function pg_temp.run_apply_multi(p_key text,p_order text,p_batch uuid,p_offset integer default 0) returns text language plpgsql as $fn$ declare raw text:=private.operator_apply_multi_race_envelope(p_order,p_batch,p_offset); j jsonb:=raw::jsonb; b jsonb:=j->'bundle'; ib text; ri text; op text; os text; begin ib:=private.operator_apply_canonical_json(b->'import_batch')||chr(10); select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) into ri from jsonb_array_elements(b->'reviewed_items') with ordinality; select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) into op from jsonb_array_elements(b->'operator_publications') with ordinality; select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) into os from jsonb_array_elements(b->'operator_publication_sources') with ordinality; perform public.apply_operator_benefit_import_v1(p_key,raw,encode(extensions.digest(convert_to(ib,'utf8'),'sha256'),'hex'),encode(extensions.digest(convert_to(ri,'utf8'),'sha256'),'hex'),encode(extensions.digest(convert_to(op,'utf8'),'sha256'),'hex'),encode(extensions.digest(convert_to(os,'utf8'),'sha256'),'hex')); return 'ok'; exception when others then return sqlstate||':'||sqlerrm; end $fn$$sql$) from unnest(array['bo_one','bo_two']) name;
create temporary table worker_outcomes(worker text,outcome text);
-- Different request keys with the same batch and exact import digest contend; one wins.
select extensions.dblink_exec('bo_one','begin'); select extensions.dblink_exec('bo_two','begin');
select extensions.dblink_send_query('bo_one',$q$select pg_temp.run_apply('race-batch-a')$q$); select pg_sleep(0.05);
select extensions.dblink_send_query('bo_two',$q$select pg_temp.run_apply('race-batch-b')$q$); select pg_sleep(0.05);
select ok((select count(*)>=1 from pg_stat_activity where wait_event_type='Lock' and query like '%run_apply%'),'same batch/digest contention reaches deterministic lock');
insert into worker_outcomes select 'one',value from extensions.dblink_get_result('bo_one')r(value text); select count(*) from extensions.dblink_get_result('bo_one')r(value text); select extensions.dblink_exec('bo_one','commit');
insert into worker_outcomes select 'two',value from extensions.dblink_get_result('bo_two')r(value text); select count(*) from extensions.dblink_get_result('bo_two')r(value text); select extensions.dblink_exec('bo_two','commit');
-- Identical request serializes at request identity and replays exactly once.
select extensions.dblink_exec('bo_one','begin'); select extensions.dblink_exec('bo_two','begin');
select extensions.dblink_send_query('bo_one',$q$select pg_temp.run_apply('race-identical',2,'79000000-0000-0000-0000-000000000002')$q$); select pg_sleep(0.05);
select extensions.dblink_send_query('bo_two',$q$select pg_temp.run_apply('race-identical',2,'79000000-0000-0000-0000-000000000002')$q$); select pg_sleep(0.05);
insert into worker_outcomes select 'same-one',value from extensions.dblink_get_result('bo_one')r(value text); select count(*) from extensions.dblink_get_result('bo_one')r(value text); select extensions.dblink_exec('bo_one','commit');
insert into worker_outcomes select 'same-two',value from extensions.dblink_get_result('bo_two')r(value text); select count(*) from extensions.dblink_get_result('bo_two')r(value text); select extensions.dblink_exec('bo_two','commit');
-- Same request key with changed payload/authority has one stable receipt and conflict.
insert into worker_outcomes select 'changed-key',value from extensions.dblink('bo_one',$q$
 select pg_temp.run_apply('race-identical',2,'79000000-0000-0000-0000-000000000002',null,null,'77000000-0000-0000-0000-000000000010','description')$q$)r(value text);
-- Replacement versus withdrawal of the same active revision permits one legal terminal transition.
select extensions.dblink_exec('bo_one','begin'); select extensions.dblink_exec('bo_two','begin');
select extensions.dblink_send_query('bo_one',$q$select pg_temp.run_apply('race-terminal-withdraw',2,'79000000-0000-0000-0000-000000000002','withdraw','79000000-0000-0000-0000-000000000001')$q$);
select pg_sleep(0.05);
select extensions.dblink_send_query('bo_two',$q$select pg_temp.run_apply('race-terminal-replace',3,'79000000-0000-0000-0000-000000000003','replace','79000000-0000-0000-0000-000000000002')$q$);
select pg_sleep(0.05);
insert into worker_outcomes select 'terminal-withdraw',value from extensions.dblink_get_result('bo_one')r(value text); select count(*) from extensions.dblink_get_result('bo_one')r(value text); select extensions.dblink_exec('bo_one','commit');
insert into worker_outcomes select 'terminal-replace',value from extensions.dblink_get_result('bo_two')r(value text); select count(*) from extensions.dblink_get_result('bo_two')r(value text); select extensions.dblink_exec('bo_two','commit');
-- Different batches with the same exact import bytes must both stop at the import-digest lock.
update race_state set import_lock=(select hashtextextended('benefit-operator-apply-import:'||
 encode(extensions.digest(convert_to(private.operator_apply_canonical_json((private.operator_apply_multi_race_envelope('ab','77000000-0000-0000-0000-000000000020',0)::jsonb)#>'{bundle,import_batch}')||chr(10),'utf8'),'sha256'),'hex'),0));
select pg_advisory_lock(import_lock) from race_state;
select extensions.dblink_exec('bo_one','begin'); select extensions.dblink_exec('bo_two','begin');
select extensions.dblink_send_query('bo_one',$q$select pg_temp.run_apply_multi('race-digest-a','ab','77000000-0000-0000-0000-000000000020',0)$q$);
select extensions.dblink_send_query('bo_two',$q$select pg_temp.run_apply_multi('race-digest-b','ab','77000000-0000-0000-0000-000000000021',0)$q$);
select ok((select pg_temp.wait_for_race_waiters(one_pid,two_pid,2) from race_state)
 and extensions.dblink_is_busy('bo_one')=1 and extensions.dblink_is_busy('bo_two')=1,
 'different batches with one import digest both reach the isolated import lock');
select pg_advisory_unlock(import_lock) from race_state;
update race_state set completed_connection=pg_temp.wait_for_completed();
select ok((select completed_connection is not null from race_state),'one import-digest worker completes within the bounded wait');
insert into worker_outcomes select 'digest-first',value from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select extensions.dblink_exec(completed_connection,'commit') from race_state;
insert into worker_outcomes select 'digest-second',value from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select extensions.dblink_exec(case completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end,'commit') from race_state;
-- Opposite A,B versus B,A request order must converge through sorted lineage locks.
select pg_advisory_lock(hashtextextended('benefit-operator-publication-lineage:78000000-0000-0000-0000-000000000004',0));
select extensions.dblink_exec('bo_one','begin'); select extensions.dblink_exec('bo_two','begin');
select extensions.dblink_send_query('bo_one',$q$select pg_temp.run_apply_multi('race-multi-ab','ab','77000000-0000-0000-0000-000000000022',2)$q$);
select extensions.dblink_send_query('bo_two',$q$select pg_temp.run_apply_multi('race-multi-ba','ba','77000000-0000-0000-0000-000000000023',2)$q$);
select ok((select pg_temp.wait_for_race_waiters(one_pid,two_pid,1) from race_state)
 and extensions.dblink_is_busy('bo_one')=1 and extensions.dblink_is_busy('bo_two')=1,
 'opposite-order workers are both in flight at the observable canonical lineage boundary');
select ok(pg_advisory_unlock(hashtextextended('benefit-operator-publication-lineage:78000000-0000-0000-0000-000000000004',0)),'opposite-order synchronization lock releases');
update race_state set completed_connection=pg_temp.wait_for_completed();
select ok((select completed_connection is not null from race_state),'one opposite-order worker completes within the bounded wait');
insert into worker_outcomes select 'multi-first',value from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select extensions.dblink_exec(completed_connection,'commit') from race_state;
insert into worker_outcomes select 'multi-second',value from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select extensions.dblink_exec(case completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end,'commit') from race_state;
select diag('opposite-order outcomes: '||coalesce((select outcome from worker_outcomes where worker='multi-first'),'<missing>')||' / '||coalesce((select outcome from worker_outcomes where worker='multi-second'),'<missing>'));
-- Store outcomes and authoritative final state as inert text, then disconnect
-- and clean child-to-parent before fallible assertions/casts.
create temporary table race_final_state(snapshot text);
insert into race_final_state select value from race_state s cross join lateral extensions.dblink(s.connection_string,$q$
 select jsonb_build_object(
  'receipts',(select count(*) from public.benefit_operator_apply_receipts where request_key like 'race-%'),
  'events',(select count(*) from public.benefit_operator_publication_events where publication_id::text like '79000000-%'),
  'publications',(select count(*) from public.benefit_operator_publications where publication_id::text like '79000000-%'),
  'active',(select count(*) from public.benefit_operator_publications where publication_id::text like '79000000-%' and status='active'),
  'withdrawn',(select count(*) from public.benefit_operator_publications where publication_id::text like '79000000-%' and status='withdrawn'),
  'orphans',(select count(*) from public.benefit_operator_publications p left join public.benefit_operator_reviewed_items i on i.reviewed_item_id=p.reviewed_item_id where p.publication_id::text like '79000000-%' and i.reviewed_item_id is null)
 )::text$q$)r(value text);
select extensions.dblink_disconnect('bo_one'); select extensions.dblink_disconnect('bo_two');
select extensions.dblink_exec('bo_setup',$sql$set session_replication_role=replica; delete from public.benefit_operator_apply_receipts where request_key like 'race-%'; delete from public.benefit_operator_publication_events where publication_id::text like '79000000-%'; delete from public.benefit_operator_publication_sources where publication_id::text like '79000000-%'; delete from public.benefit_operator_publications where publication_id::text like '79000000-%'; delete from public.benefit_operator_reviewed_items where reviewed_item_id::text like '78000000-%'; delete from public.benefit_operator_review_batches where batch_id::text like '77000000-%'; delete from public.benefit_companies where company_id like 'KR-BIZ-9972%'; drop function if exists private.operator_apply_race_envelope(integer,uuid,text,uuid,uuid,text); drop function if exists private.operator_apply_multi_race_envelope(text,uuid,integer); set session_replication_role=origin$sql$);
select extensions.dblink_disconnect('bo_setup');
select is((select count(*) from worker_outcomes where worker in ('one','two') and outcome='ok'),1::bigint,'same batch/digest has one legal winner');
select is((select count(*) from worker_outcomes where worker in ('one','two') and outcome like '23505:operator apply %'),1::bigint,'same batch with different request keys has one stable loser');
select is((select count(*) from worker_outcomes where worker like 'digest-%' and outcome='ok'),1::bigint,'same import digest across different batches has exactly one mutation');
select is((select count(*) from worker_outcomes where worker like 'digest-%' and outcome like '23505:operator apply %'),1::bigint,'same import digest loser has one stable conflict');
select is((select count(*) from worker_outcomes where worker like 'same-%' and outcome='ok'),2::bigint,'identical concurrent request converges on replay');
select is((select outcome from worker_outcomes where worker='changed-key'),'23505:operator apply request identity conflict','changed payload under the same key has a stable conflict');
select is((select count(*) from worker_outcomes where worker like 'terminal-%' and outcome='ok'),1::bigint,'replacement versus withdrawal has one winner');
select is((select count(*) from worker_outcomes where worker like 'terminal-%' and outcome like '23505:operator apply %'),1::bigint,'replacement versus withdrawal has one stable loser');
select is((select count(*) from worker_outcomes where worker like 'multi-%' and outcome='ok'),1::bigint,'opposite-order requests have one whole winner without deadlock');
select is((select count(*) from worker_outcomes where worker like 'multi-%' and outcome like '23505:operator apply %'),1::bigint,'opposite-order loser has one stable conflict');
select is((select (snapshot::jsonb->>'receipts')::integer from race_final_state),5,'authoritative race state has exact receipt count');
select is((select (snapshot::jsonb->>'events')::integer from race_final_state),7,'authoritative race state has exact event count');
select ok((select (snapshot::jsonb->>'publications')::integer in (6,7)
 and (snapshot::jsonb->>'active')::integer+(snapshot::jsonb->>'withdrawn')::integer=5
 and (snapshot::jsonb->>'orphans')::integer=0 from race_final_state),
 'authoritative race state is one current or truthful withdrawn lineage with no orphan');
select is((select count(*) from unnest(extensions.dblink_get_connections()) name where name like 'bo_%'),0::bigint,'zero test connections remain');
select ok(to_regprocedure('private.operator_apply_race_envelope(integer,uuid,text,uuid,uuid,text)') is null
 and to_regprocedure('private.operator_apply_multi_race_envelope(text,uuid,integer)') is null,
 'zero permanent race helper residue remains');
select is(((select count(*) from public.benefit_operator_apply_receipts where request_key like 'race-%')+(select count(*) from public.benefit_operator_publication_events where publication_id::text like '79000000-%')+(select count(*) from public.benefit_operator_publication_sources where publication_id::text like '79000000-%')+(select count(*) from public.benefit_operator_publications where publication_id::text like '79000000-%')+(select count(*) from public.benefit_operator_reviewed_items where reviewed_item_id::text like '78000000-%')+(select count(*) from public.benefit_operator_review_batches where batch_id::text like '77000000-%')+(select count(*) from public.benefit_companies where company_id like 'KR-BIZ-9972%'))::bigint,0::bigint,'zero reserved residue remains');
select * from finish();
rollback;
