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
  common:=jsonb_build_object(
  'candidate_inventory_sha256',repeat(case p_offset when 0 then '8' when 2 then 'a' else '1' end,64),
  'source_registry_input_sha256',repeat(case p_offset when 0 then '6' when 2 then 'b' else '2' end,64),
  'decision_input_sha256',repeat(case p_offset when 0 then '5' when 2 then 'c' else '3' end,64),
  'reviewer_receipt_sha256',repeat(case p_offset when 0 then '4' when 2 then 'd' else '4' end,64),
  'review_inventory_sha256',repeat(case p_offset when 0 then '3' when 2 then 'e' else '5' end,64),
  'producer_id','producer-alpha','reviewer_id','reviewer-beta','reviewed_at','2026-11-25T00:00:00Z','import_schema_version','operator-benefit-import-v1');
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
  batch:=jsonb_build_object('schema_version','operator-benefit-import-v1','import_contract_version','operator-benefit-public-import-v1','import_contract_sha256','185a9318fc5f4f1453370fae22f3afcf3f59fe229297968e95210c4ff0977a69','candidate_inventory_sha256',common->>'candidate_inventory_sha256','candidate_manifest_sha256',repeat(case p_offset when 0 then '7' when 2 then 'f' else '6' end,64),'source_registry_input_sha256',common->>'source_registry_input_sha256','decision_input_sha256',common->>'decision_input_sha256','reviewer_receipt_sha256',common->>'reviewer_receipt_sha256','review_inventory_sha256',common->>'review_inventory_sha256','producer_id','producer-alpha','reviewer_id','reviewer-beta','reviewed_at','2026-11-25T00:00:00Z','approved_ids',(select jsonb_agg(value->>'candidate_id' order by ordinality) from jsonb_array_elements(items) with ordinality),'decision_bindings',(select jsonb_agg(jsonb_build_object('candidate_id',value->>'candidate_id','decision','approved','reviewed_candidate_digest',value->>'reviewed_candidate_digest','source_binding_digest',value->>'source_binding_digest','decision_digest',value->>'decision_digest') order by ordinality) from jsonb_array_elements(items) with ordinality),'rejected_decisions','[]'::jsonb,'counts',jsonb_build_object('approved',2,'publications',2,'rejected',0,'sources',2));
  return jsonb_build_object('schema_version','operator-benefit-apply-envelope-v1','action','approve','batch_id',p_batch,'bundle',jsonb_build_object('import_batch',batch,'reviewed_items',items,'operator_publications',pubs,'operator_publication_sources',sources),'transitions',transitions)::text;
 end $fn$;
 revoke all on function private.operator_apply_multi_race_envelope(text,uuid,integer) from public,anon,authenticated,service_role;
$sql$);
select extensions.dblink_connect('bo_one',connection_string),extensions.dblink_connect('bo_two',connection_string) from race_state;
update race_state set one_pid=(select pid from extensions.dblink('bo_one','select pg_backend_pid()')r(pid integer)),
 two_pid=(select pid from extensions.dblink('bo_two','select pg_backend_pid()')r(pid integer));
select extensions.dblink_exec(name,$sql$create function pg_temp.run_apply(p_key text,p_revision integer default 1,p_pub uuid default '79000000-0000-0000-0000-000000000001',p_action text default null,p_pred uuid default null,p_batch uuid default '77000000-0000-0000-0000-000000000010',p_mutation text default null) returns text language plpgsql as $fn$ declare raw text:=private.operator_apply_race_envelope(p_revision,p_pub,p_action,p_pred,p_batch,p_mutation); j jsonb:=raw::jsonb; b jsonb:=j->'bundle'; ib text; ri text; op text; os text; result jsonb; begin ib:=private.operator_apply_canonical_json(b->'import_batch')||chr(10); select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) into ri from jsonb_array_elements(b->'reviewed_items') with ordinality; select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) into op from jsonb_array_elements(b->'operator_publications') with ordinality; select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) into os from jsonb_array_elements(b->'operator_publication_sources') with ordinality; result:=public.apply_operator_benefit_import_v1(p_key,raw,encode(extensions.digest(convert_to(ib,'utf8'),'sha256'),'hex'),encode(extensions.digest(convert_to(ri,'utf8'),'sha256'),'hex'),encode(extensions.digest(convert_to(op,'utf8'),'sha256'),'hex'),encode(extensions.digest(convert_to(os,'utf8'),'sha256'),'hex')); return result->>'status'; exception when others then return sqlstate||':'||sqlerrm; end $fn$$sql$) from unnest(array['bo_one','bo_two']) name;
select extensions.dblink_exec(name,$sql$create function pg_temp.run_apply_multi(p_key text,p_order text,p_batch uuid,p_offset integer default 0) returns text language plpgsql as $fn$ declare raw text:=private.operator_apply_multi_race_envelope(p_order,p_batch,p_offset); j jsonb:=raw::jsonb; b jsonb:=j->'bundle'; ib text; ri text; op text; os text; result jsonb; begin ib:=private.operator_apply_canonical_json(b->'import_batch')||chr(10); select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) into ri from jsonb_array_elements(b->'reviewed_items') with ordinality; select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) into op from jsonb_array_elements(b->'operator_publications') with ordinality; select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) into os from jsonb_array_elements(b->'operator_publication_sources') with ordinality; result:=public.apply_operator_benefit_import_v1(p_key,raw,encode(extensions.digest(convert_to(ib,'utf8'),'sha256'),'hex'),encode(extensions.digest(convert_to(ri,'utf8'),'sha256'),'hex'),encode(extensions.digest(convert_to(op,'utf8'),'sha256'),'hex'),encode(extensions.digest(convert_to(os,'utf8'),'sha256'),'hex')); return result->>'status'; exception when others then return sqlstate||':'||sqlerrm; end $fn$$sql$) from unnest(array['bo_one','bo_two']) name;
create temporary table worker_outcomes(worker text,outcome text);
-- Different request keys with the same batch contend behind an observable barrier.
select pg_advisory_lock(hashtextextended('benefit-operator-apply-batch:77000000-0000-0000-0000-000000000010',0));
select extensions.dblink_exec('bo_one','begin'); select extensions.dblink_exec('bo_two','begin');
select extensions.dblink_send_query('bo_one',$q$select pg_temp.run_apply('race-batch-a')$q$);
select extensions.dblink_send_query('bo_two',$q$select pg_temp.run_apply('race-batch-b')$q$);
select ok((select pg_temp.wait_for_race_waiters(one_pid,two_pid,2) from race_state),'competing activation workers both reach the observable batch lock');
select ok(pg_advisory_unlock(hashtextextended('benefit-operator-apply-batch:77000000-0000-0000-0000-000000000010',0)),'competing activation barrier releases');
update race_state set completed_connection=pg_temp.wait_for_completed();
insert into worker_outcomes select case completed_connection when 'bo_one' then 'batch-a' else 'batch-b' end,value from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select extensions.dblink_exec(completed_connection,'commit') from race_state;
insert into worker_outcomes select case completed_connection when 'bo_one' then 'batch-b' else 'batch-a' end,value from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select extensions.dblink_exec(case completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end,'commit') from race_state;
-- Identical request serializes at request identity and returns both statuses.
select pg_advisory_lock(hashtextextended('benefit-operator-apply-request:race-identical',0));
select extensions.dblink_exec('bo_one','begin'); select extensions.dblink_exec('bo_two','begin');
select extensions.dblink_send_query('bo_one',$q$select pg_temp.run_apply('race-identical',2,'79000000-0000-0000-0000-000000000002')$q$);
select extensions.dblink_send_query('bo_two',$q$select pg_temp.run_apply('race-identical',2,'79000000-0000-0000-0000-000000000002')$q$);
select ok((select pg_temp.wait_for_race_waiters(one_pid,two_pid,2) from race_state),'identical workers both reach the observable request lock');
select ok(pg_advisory_unlock(hashtextextended('benefit-operator-apply-request:race-identical',0)),'identical request barrier releases');
update race_state set completed_connection=pg_temp.wait_for_completed();
insert into worker_outcomes select 'same-first',value from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select extensions.dblink_exec(completed_connection,'commit') from race_state;
insert into worker_outcomes select 'same-second',value from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select extensions.dblink_exec(case completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end,'commit') from race_state;
-- Changed payload under one request key is a real simultaneous two-session race.
select pg_advisory_lock(hashtextextended('benefit-operator-apply-request:race-changed-key',0));
select extensions.dblink_exec('bo_one','begin'); select extensions.dblink_exec('bo_two','begin');
select extensions.dblink_send_query('bo_one',$q$select pg_temp.run_apply_multi('race-changed-key','ab','77000000-0000-0000-0000-000000000030',20)$q$);
select extensions.dblink_send_query('bo_two',$q$select pg_temp.run_apply_multi('race-changed-key','ba','77000000-0000-0000-0000-000000000030',20)$q$);
select ok((select pg_temp.wait_for_race_waiters(one_pid,two_pid,2) from race_state),'changed-key workers both reach the observable request lock');
select ok(pg_advisory_unlock(hashtextextended('benefit-operator-apply-request:race-changed-key',0)),'changed-key request barrier releases');
update race_state set completed_connection=pg_temp.wait_for_completed();
insert into worker_outcomes select case completed_connection when 'bo_one' then 'changed-ab' else 'changed-ba' end,value from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select extensions.dblink_exec(completed_connection,'commit') from race_state;
insert into worker_outcomes select case completed_connection when 'bo_one' then 'changed-ba' else 'changed-ab' end,value from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select extensions.dblink_exec(case completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end,'commit') from race_state;
-- Replacement versus withdrawal of the same active revision permits one legal terminal transition.
select pg_advisory_lock(hashtextextended('benefit-operator-publication-lineage:78000000-0000-0000-0000-000000000001',0));
select extensions.dblink_exec('bo_one','begin'); select extensions.dblink_exec('bo_two','begin');
select extensions.dblink_send_query('bo_one',$q$select pg_temp.run_apply('race-terminal-withdraw',2,'79000000-0000-0000-0000-000000000002','withdraw','79000000-0000-0000-0000-000000000001')$q$);
select extensions.dblink_send_query('bo_two',$q$select pg_temp.run_apply('race-terminal-replace',3,'79000000-0000-0000-0000-000000000003','replace','79000000-0000-0000-0000-000000000002')$q$);
select ok((select pg_temp.wait_for_race_waiters(one_pid,two_pid,2) from race_state),'terminal workers both reach the observable lineage lock');
select ok(pg_advisory_unlock(hashtextextended('benefit-operator-publication-lineage:78000000-0000-0000-0000-000000000001',0)),'terminal lineage barrier releases');
update race_state set completed_connection=pg_temp.wait_for_completed();
insert into worker_outcomes select case completed_connection when 'bo_one' then 'terminal-withdraw' else 'terminal-replace' end,value from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select extensions.dblink_exec(completed_connection,'commit') from race_state;
insert into worker_outcomes select case completed_connection when 'bo_one' then 'terminal-replace' else 'terminal-withdraw' end,value from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select extensions.dblink_exec(case completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end,'commit') from race_state;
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
insert into worker_outcomes select case completed_connection when 'bo_one' then 'digest-a' else 'digest-b' end,value from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select extensions.dblink_exec(completed_connection,'commit') from race_state;
insert into worker_outcomes select case completed_connection when 'bo_one' then 'digest-b' else 'digest-a' end,value from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select extensions.dblink_exec(case completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end,'commit') from race_state;
-- Opposite A,B versus B,A request order must converge through sorted lineage locks.
select pg_advisory_lock(hashtextextended('benefit-operator-publication-lineage:78000000-0000-0000-0000-000000000004',0));
select extensions.dblink_exec('bo_one','begin'); select extensions.dblink_exec('bo_two','begin');
select extensions.dblink_send_query('bo_one',$q$select pg_temp.run_apply_multi('race-multi-ab','ab','77000000-0000-0000-0000-000000000022',2)$q$);
select extensions.dblink_send_query('bo_two',$q$select pg_temp.run_apply_multi('race-multi-ba','ba','77000000-0000-0000-0000-000000000023',2)$q$);
select ok((select pg_temp.wait_for_race_waiters(one_pid,two_pid,2) from race_state)
 and extensions.dblink_is_busy('bo_one')=1 and extensions.dblink_is_busy('bo_two')=1,
 'opposite-order workers are both in flight at the observable canonical lineage boundary');
select ok(pg_advisory_unlock(hashtextextended('benefit-operator-publication-lineage:78000000-0000-0000-0000-000000000004',0)),'opposite-order synchronization lock releases');
update race_state set completed_connection=pg_temp.wait_for_completed();
select ok((select completed_connection is not null from race_state),'one opposite-order worker completes within the bounded wait');
insert into worker_outcomes select case completed_connection when 'bo_one' then 'multi-ab' else 'multi-ba' end,value from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(s.completed_connection)r(value text);
select extensions.dblink_exec(completed_connection,'commit') from race_state;
insert into worker_outcomes select case completed_connection when 'bo_one' then 'multi-ba' else 'multi-ab' end,value from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select count(*) from race_state s cross join lateral extensions.dblink_get_result(case s.completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end)r(value text);
select extensions.dblink_exec(case completed_connection when 'bo_one' then 'bo_two' else 'bo_one' end,'commit') from race_state;
select diag('opposite-order outcomes: '||coalesce((select outcome from worker_outcomes where worker='multi-ab'),'<missing>')||' / '||coalesce((select outcome from worker_outcomes where worker='multi-ba'),'<missing>'));
-- Store outcomes and authoritative final state as inert text, then disconnect
-- and clean child-to-parent before fallible assertions/casts.
create temporary table race_final_state(snapshot text);
insert into race_final_state select value from race_state s cross join lateral extensions.dblink(s.connection_string,$q$
 select jsonb_build_object(
  'receipts',(select count(*) from public.benefit_operator_apply_receipts where request_key like 'race-%'),
  'receipt_state',(select string_agg(request_key||'|'||batch_id||'|'||action||'|'||reviewed_item_count||'|'||publication_count||'|'||source_count,',' order by request_key) from public.benefit_operator_apply_receipts where request_key like 'race-%'),
  'batch_state',(select string_agg(batch_id::text,',' order by batch_id) from public.benefit_operator_review_batches where batch_id::text like '77000000-%'),
  'item_state',(select string_agg(reviewed_item_id||'|'||candidate_id,',' order by reviewed_item_id) from public.benefit_operator_reviewed_items where reviewed_item_id::text like '78000000-%'),
  'events',(select count(*) from public.benefit_operator_publication_events where publication_id::text like '79000000-%'),
  'event_state',(select string_agg(publication_id||'|'||publication_revision||'|'||event_type||'|'||coalesce(predecessor_publication_id::text,'-')||'|'||coalesce(source_count::text,'-'),',' order by publication_id,event_type) from public.benefit_operator_publication_events where publication_id::text like '79000000-%'),
  'publications',(select count(*) from public.benefit_operator_publications where publication_id::text like '79000000-%'),
  'publication_state',(select string_agg(publication_id||'|'||candidate_id||'|'||revision||'|'||status||'|'||coalesce(predecessor_publication_id::text,'-'),',' order by publication_id) from public.benefit_operator_publications where publication_id::text like '79000000-%'),
  'source_state',(select string_agg(publication_id||'|'||source_id,',' order by publication_id,source_id) from public.benefit_operator_publication_sources where publication_id::text like '79000000-%'),
  'active',(select count(*) from public.benefit_operator_publications where publication_id::text like '79000000-%' and status='active'),
  'withdrawn',(select count(*) from public.benefit_operator_publications where publication_id::text like '79000000-%' and status='withdrawn'),
  'orphans',(select count(*) from public.benefit_operator_publications p left join public.benefit_operator_reviewed_items i on i.reviewed_item_id=p.reviewed_item_id where p.publication_id::text like '79000000-%' and i.reviewed_item_id is null)
 )::text$q$)r(value text);
select extensions.dblink_disconnect('bo_one'); select extensions.dblink_disconnect('bo_two');
select extensions.dblink_exec('bo_setup',$sql$set session_replication_role=replica; delete from public.benefit_operator_apply_receipts where request_key like 'race-%'; delete from public.benefit_operator_publication_events where publication_id::text like '79000000-%'; delete from public.benefit_operator_publication_sources where publication_id::text like '79000000-%'; delete from public.benefit_operator_publications where publication_id::text like '79000000-%'; delete from public.benefit_operator_reviewed_items where reviewed_item_id::text like '78000000-%'; delete from public.benefit_operator_review_batches where batch_id::text like '77000000-%'; delete from public.benefit_companies where company_id like 'KR-BIZ-9972%'; drop function if exists private.operator_apply_race_envelope(integer,uuid,text,uuid,uuid,text); drop function if exists private.operator_apply_multi_race_envelope(text,uuid,integer); set session_replication_role=origin$sql$);
select extensions.dblink_disconnect('bo_setup');
select is((select count(*) from worker_outcomes where worker like 'batch-%' and outcome='applied'),1::bigint,'competing activation has exactly one applied worker');
select is((select count(*) from worker_outcomes where worker like 'batch-%' and outcome='23505:operator apply lineage conflict'),1::bigint,'competing activation has exactly one exact lineage conflict');
select is((select count(*) from worker_outcomes where worker like 'same-%' and outcome='applied'),1::bigint,'identical request has exactly one applied worker');
select is((select count(*) from worker_outcomes where worker like 'same-%' and outcome='replayed'),1::bigint,'identical request has exactly one replayed worker');
select is((select count(*) from worker_outcomes where worker like 'changed-%' and outcome='applied'),1::bigint,'changed same-key race has exactly one applied worker');
select is((select count(*) from worker_outcomes where worker like 'changed-%' and outcome='23505:operator apply request identity conflict'),1::bigint,'changed same-key race has exactly one exact request conflict');
select is((select count(*) from worker_outcomes where worker like 'terminal-%' and outcome='applied'),1::bigint,'replacement versus withdrawal has exactly one applied worker');
select is((select count(*) from worker_outcomes where worker like 'terminal-%' and outcome='23505:operator apply authority binding conflict'),1::bigint,'replacement versus withdrawal has exactly one exact authority conflict');
select is((select count(*) from worker_outcomes where worker like 'digest-%' and outcome='applied'),1::bigint,'same import digest has exactly one applied worker');
select is((select count(*) from worker_outcomes where worker like 'digest-%' and outcome='23505:operator apply lineage conflict'),1::bigint,'same import digest has exactly one exact lineage conflict');
select is((select count(*) from worker_outcomes where worker like 'multi-%' and outcome='applied'),1::bigint,'opposite lineage order has exactly one applied worker');
select is((select count(*) from worker_outcomes where worker like 'multi-%' and outcome='23505:operator apply lineage conflict'),1::bigint,'opposite lineage order has exactly one exact lineage conflict');
select is((select (snapshot::jsonb->>'receipts')::integer from race_final_state),6,'all races create exactly six receipts');
select is((select snapshot::jsonb->>'receipt_state' from race_final_state),
 'race-batch-'||case when (select outcome from worker_outcomes where worker='batch-a')='applied' then 'a' else 'b' end||'|77000000-0000-0000-0000-000000000010|approve|1|1|1,'||
 'race-changed-key|77000000-0000-0000-0000-000000000030|approve|2|2|2,'||
 'race-digest-'||case when (select outcome from worker_outcomes where worker='digest-a')='applied' then 'a|77000000-0000-0000-0000-000000000020' else 'b|77000000-0000-0000-0000-000000000021' end||'|approve|2|2|2,'||
 'race-identical|77000000-0000-0000-0000-000000000010|replace|1|1|1,'||
 'race-multi-'||case when (select outcome from worker_outcomes where worker='multi-ab')='applied' then 'ab|77000000-0000-0000-0000-000000000022' else 'ba|77000000-0000-0000-0000-000000000023' end||'|approve|2|2|2,'||
 'race-terminal-'||case when (select outcome from worker_outcomes where worker='terminal-replace')='applied' then 'replace|77000000-0000-0000-0000-000000000010|replace' else 'withdraw|77000000-0000-0000-0000-000000000010|withdraw' end||'|1|1|1',
 'receipt IDs and bindings exactly match all six race winners');
select is((select snapshot::jsonb->>'batch_state' from race_final_state),
 '77000000-0000-0000-0000-000000000010,'||
 case when (select outcome from worker_outcomes where worker='digest-a')='applied' then '77000000-0000-0000-0000-000000000020' else '77000000-0000-0000-0000-000000000021' end||','||
 case when (select outcome from worker_outcomes where worker='multi-ab')='applied' then '77000000-0000-0000-0000-000000000022' else '77000000-0000-0000-0000-000000000023' end||',77000000-0000-0000-0000-000000000030',
 'exact winner batches persist');
select is((select snapshot::jsonb->>'item_state' from race_final_state),
 '78000000-0000-0000-0000-000000000001|RACE-CANDIDATE,78000000-0000-0000-0000-000000000002|RACE-MULTI-A,78000000-0000-0000-0000-000000000003|RACE-MULTI-B,78000000-0000-0000-0000-000000000004|RACE-MULTI-C,78000000-0000-0000-0000-000000000005|RACE-MULTI-D,78000000-0000-0000-0000-000000000022|RACE-MULTI-U,78000000-0000-0000-0000-000000000023|RACE-MULTI-V',
 'exact reviewed-item IDs and candidate bindings persist');
select is((select (snapshot::jsonb->>'events')::integer from race_final_state),9,'all races create exactly nine lifecycle events');
select is((select snapshot::jsonb->>'publication_state' from race_final_state),
 case when (select outcome from worker_outcomes where worker='terminal-replace')='applied' then
 '79000000-0000-0000-0000-000000000001|RACE-CANDIDATE|1|superseded|-,79000000-0000-0000-0000-000000000002|RACE-CANDIDATE|2|superseded|79000000-0000-0000-0000-000000000001,79000000-0000-0000-0000-000000000003|RACE-CANDIDATE|3|active|79000000-0000-0000-0000-000000000002,79000000-0000-0000-0000-000000000005|RACE-MULTI-A|1|active|-,79000000-0000-0000-0000-000000000006|RACE-MULTI-B|1|active|-,79000000-0000-0000-0000-000000000007|RACE-MULTI-C|1|active|-,79000000-0000-0000-0000-000000000008|RACE-MULTI-D|1|active|-,79000000-0000-0000-0000-000000000025|RACE-MULTI-U|1|active|-,79000000-0000-0000-0000-000000000026|RACE-MULTI-V|1|active|-'
 else
 '79000000-0000-0000-0000-000000000001|RACE-CANDIDATE|1|superseded|-,79000000-0000-0000-0000-000000000002|RACE-CANDIDATE|2|withdrawn|79000000-0000-0000-0000-000000000001,79000000-0000-0000-0000-000000000005|RACE-MULTI-A|1|active|-,79000000-0000-0000-0000-000000000006|RACE-MULTI-B|1|active|-,79000000-0000-0000-0000-000000000007|RACE-MULTI-C|1|active|-,79000000-0000-0000-0000-000000000008|RACE-MULTI-D|1|active|-,79000000-0000-0000-0000-000000000025|RACE-MULTI-U|1|active|-,79000000-0000-0000-0000-000000000026|RACE-MULTI-V|1|active|-' end,
 'terminal winner selects one of two explicitly enumerated complete publication states');
select is((select snapshot::jsonb->>'event_state' from race_final_state),
 case when (select outcome from worker_outcomes where worker='terminal-replace')='applied' then
 '79000000-0000-0000-0000-000000000001|1|approved|-|1,79000000-0000-0000-0000-000000000002|2|replaced|79000000-0000-0000-0000-000000000001|1,79000000-0000-0000-0000-000000000003|3|replaced|79000000-0000-0000-0000-000000000002|1,79000000-0000-0000-0000-000000000005|1|approved|-|1,79000000-0000-0000-0000-000000000006|1|approved|-|1,79000000-0000-0000-0000-000000000007|1|approved|-|1,79000000-0000-0000-0000-000000000008|1|approved|-|1,79000000-0000-0000-0000-000000000025|1|approved|-|1,79000000-0000-0000-0000-000000000026|1|approved|-|1'
 else
 '79000000-0000-0000-0000-000000000001|1|approved|-|1,79000000-0000-0000-0000-000000000002|2|replaced|79000000-0000-0000-0000-000000000001|1,79000000-0000-0000-0000-000000000002|2|withdrawn|-|-,79000000-0000-0000-0000-000000000005|1|approved|-|1,79000000-0000-0000-0000-000000000006|1|approved|-|1,79000000-0000-0000-0000-000000000007|1|approved|-|1,79000000-0000-0000-0000-000000000008|1|approved|-|1,79000000-0000-0000-0000-000000000025|1|approved|-|1,79000000-0000-0000-0000-000000000026|1|approved|-|1' end,
 'terminal winner selects one of two explicitly enumerated complete event states');
select is((select snapshot::jsonb->>'source_state' from race_final_state),
 case when (select outcome from worker_outcomes where worker='terminal-replace')='applied' then
 '79000000-0000-0000-0000-000000000001|RACE-SOURCE,79000000-0000-0000-0000-000000000002|RACE-SOURCE,79000000-0000-0000-0000-000000000003|RACE-SOURCE,79000000-0000-0000-0000-000000000005|MULTI-A,79000000-0000-0000-0000-000000000006|MULTI-B,79000000-0000-0000-0000-000000000007|MULTI-C,79000000-0000-0000-0000-000000000008|MULTI-D,79000000-0000-0000-0000-000000000025|MULTI-U,79000000-0000-0000-0000-000000000026|MULTI-V'
 else
 '79000000-0000-0000-0000-000000000001|RACE-SOURCE,79000000-0000-0000-0000-000000000002|RACE-SOURCE,79000000-0000-0000-0000-000000000005|MULTI-A,79000000-0000-0000-0000-000000000006|MULTI-B,79000000-0000-0000-0000-000000000007|MULTI-C,79000000-0000-0000-0000-000000000008|MULTI-D,79000000-0000-0000-0000-000000000025|MULTI-U,79000000-0000-0000-0000-000000000026|MULTI-V' end,
 'source IDs and publication bindings exactly match the terminal winner');
select is((select (snapshot::jsonb->>'orphans')::integer from race_final_state),0,'all exact winner states have zero orphan publications');
select is((select count(*) from unnest(extensions.dblink_get_connections()) name where name like 'bo_%'),0::bigint,'zero test connections remain');
select ok(to_regprocedure('private.operator_apply_race_envelope(integer,uuid,text,uuid,uuid,text)') is null
 and to_regprocedure('private.operator_apply_multi_race_envelope(text,uuid,integer)') is null,
 'zero permanent race helper residue remains');
select is(((select count(*) from public.benefit_operator_apply_receipts where request_key like 'race-%')+(select count(*) from public.benefit_operator_publication_events where publication_id::text like '79000000-%')+(select count(*) from public.benefit_operator_publication_sources where publication_id::text like '79000000-%')+(select count(*) from public.benefit_operator_publications where publication_id::text like '79000000-%')+(select count(*) from public.benefit_operator_reviewed_items where reviewed_item_id::text like '78000000-%')+(select count(*) from public.benefit_operator_review_batches where batch_id::text like '77000000-%')+(select count(*) from public.benefit_companies where company_id like 'KR-BIZ-9972%'))::bigint,0::bigint,'zero reserved residue remains');
select * from finish();
rollback;
