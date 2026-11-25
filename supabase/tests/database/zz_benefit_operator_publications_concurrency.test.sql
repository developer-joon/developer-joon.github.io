begin;
select no_plan();
create extension if not exists dblink with schema extensions;

create temporary table operator_apply_race(connection_string text,second_pid integer);
insert into operator_apply_race
select format('hostaddr=%s port=%s dbname=%L user=%L password=postgres options=%L',
 coalesce(host(inet_server_addr()),'127.0.0.1'),inet_server_port(),current_database(),current_user,
 '-c statement_timeout=10000 -c lock_timeout=7000'),null;
create function pg_temp.wait_for_lock(p_pid integer,p_timeout interval default interval '4 seconds') returns boolean language plpgsql as $$
declare deadline timestamptz:=clock_timestamp()+p_timeout;
begin
 loop
  if exists(select 1 from pg_catalog.pg_stat_activity where pid=p_pid and wait_event_type='Lock') then return true; end if;
  if clock_timestamp()>=deadline then return false; end if;
  perform pg_catalog.pg_sleep(0.01);
 end loop;
end $$;

select extensions.dblink_connect('bo_setup',connection_string) from operator_apply_race;
select extensions.dblink_exec('bo_setup',$sql$
 set session_replication_role=replica;
 delete from public.benefit_operator_apply_receipts where request_id::text like '77%';
 delete from public.benefit_operator_publication_events where publication_id::text like '79%';
 delete from public.benefit_operator_publication_sources where publication_id::text like '79%';
 delete from public.benefit_operator_publications where publication_id::text like '79%';
 delete from public.benefit_operator_reviewed_items where reviewed_item_id::text like '78%';
 delete from public.benefit_operator_review_batches where batch_id::text like '77%';
 delete from public.benefit_companies where company_id like 'KR-BIZ-9972%';
 drop function if exists private.operator_apply_race_payload(text,uuid,text,integer);
 set session_replication_role=origin
$sql$);
select is((select residue from operator_apply_race f cross join lateral extensions.dblink(f.connection_string,$q$
 select ((select count(*) from public.benefit_operator_apply_receipts where request_id::text like '77%')+
 (select count(*) from public.benefit_operator_publications where publication_id::text like '79%')+
 (select count(*) from public.benefit_companies where company_id like 'KR-BIZ-9972%'))::integer$q$)r(residue integer)),0,'reserved race prefix starts clean');

select extensions.dblink_exec('bo_setup',$sql$
 insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance)
 values ('KR-BIZ-9972000001','registered_business','Race fixture','race fixture',false,'operator-race-test','{}');
 create function private.operator_apply_race_payload(p_action text,p_request uuid,p_variant text,p_revision integer default 1)
 returns jsonb language plpgsql set search_path='' as $fn$
 declare items jsonb; pubs jsonb; sources jsonb; batch jsonb; pub_id uuid; item_id uuid:='78000000-0000-0000-0000-000000000001'; predecessor uuid;
 begin
  pub_id:=case when p_revision=1 then ('79000000-0000-0000-0000-00000000000'||case p_variant when 'a' then '1' else '2' end)::uuid when p_revision=2 then '79000000-0000-0000-0000-000000000003'::uuid else '79000000-0000-0000-0000-000000000004'::uuid end;
  predecessor:=case when p_revision=2 then '79000000-0000-0000-0000-000000000001'::uuid when p_revision=3 then '79000000-0000-0000-0000-000000000003'::uuid end;
  if p_action='withdraw' then
   return jsonb_build_object('schema_version','operator-benefit-apply-v1','request_id',p_request,'action','withdraw','batch',null,'items','[]'::jsonb,
    'publications',jsonb_build_array(jsonb_build_object('publication_id',pub_id,'reviewed_item_id',item_id,'revision',p_revision)),'sources','[]'::jsonb);
  end if;
  items:=case when p_revision=1 then jsonb_build_array(jsonb_build_object('reviewed_item_id',item_id,'candidate_id','RACE-CANDIDATE','company_id','KR-BIZ-9972000001','category_id','health','authority','operator_reviewed','currentness','unknown','limitation_codes',jsonb_build_array('currentness_unknown'),'reviewed_candidate_digest',repeat('1',64),'source_binding_digest',repeat('2',64),'decision_digest',repeat('3',64))) else '[]'::jsonb end;
  pubs:=jsonb_build_array(jsonb_build_object('publication_id',pub_id,'reviewed_item_id',item_id,'company_id','KR-BIZ-9972000001','candidate_id','RACE-CANDIDATE','category_id','health','authority','operator_reviewed','title','Race '||p_variant,'description','Race description','eligibility_text',null,'condition_text',null,'currentness','unknown','limitation_codes',jsonb_build_array('currentness_unknown'),'revision',p_revision,'predecessor_publication_id',predecessor,'observed_at','2026-11-24T00:00:00Z','reviewed_at','2026-11-25T00:00:00Z'));
  sources:=jsonb_build_array(jsonb_build_object('publication_id',pub_id,'source_id','RACE-SOURCE-'||p_variant||'-'||p_revision,'source_kind','third_party_public','title','Race source','url','https://example.com/race/'||p_variant||'/'||p_revision,'observed_at','2026-11-23T00:00:00Z','checked_at','2026-11-24T00:00:00Z','source_record_digest',repeat(case p_variant when 'a' then '4' else '5' end,64)));
  batch:=case when p_revision=1 then jsonb_build_object('batch_id',case p_variant when 'a' then '77000000-0000-0000-0000-000000000010' else '77000000-0000-0000-0000-000000000011' end,'import_schema_version','operator-benefit-import-v1','import_contract_version','operator-benefit-public-import-v1','import_contract_sha256',repeat('a',64),'candidate_inventory_sha256',repeat('b',64),'candidate_manifest_sha256',repeat('c',64),'source_registry_input_sha256',repeat('d',64),'decision_input_sha256',repeat('e',64),'reviewer_receipt_sha256',repeat('f',64),'review_inventory_sha256',repeat('0',64),'reviewed_at','2026-11-25T00:00:00Z','counts',jsonb_build_object('approved',1,'publications',1,'rejected',0,'sources',1),'items_sha256',encode(extensions.digest(convert_to(items::text,'utf8'),'sha256'),'hex'),'publications_sha256',encode(extensions.digest(convert_to(pubs::text,'utf8'),'sha256'),'hex'),'sources_sha256',encode(extensions.digest(convert_to(sources::text,'utf8'),'sha256'),'hex')) end;
  return jsonb_build_object('schema_version','operator-benefit-apply-v1','request_id',p_request,'action',case when p_revision=1 then 'approve' else 'replace' end,'batch',batch,'items',items,'publications',pubs,'sources',sources);
 end $fn$;
 revoke all on function private.operator_apply_race_payload(text,uuid,text,integer) from public,anon,authenticated,service_role;
$sql$);

select extensions.dblink_connect('bo_one',connection_string),extensions.dblink_connect('bo_two',connection_string) from operator_apply_race;
select extensions.dblink_exec('bo_one',$sql$create function pg_temp.run_apply(p_action text,p_request uuid,p_variant text,p_revision integer default 1) returns text language plpgsql as $fn$ declare p jsonb; begin p:=private.operator_apply_race_payload(p_action,p_request,p_variant,p_revision); perform public.apply_operator_benefit_import_v1(p,encode(extensions.digest(convert_to(p::text,'utf8'),'sha256'),'hex')); return 'ok'; exception when others then return sqlstate||':'||sqlerrm; end $fn$$sql$);
select extensions.dblink_exec('bo_two',$sql$create function pg_temp.run_apply(p_action text,p_request uuid,p_variant text,p_revision integer default 1) returns text language plpgsql as $fn$ declare p jsonb; begin p:=private.operator_apply_race_payload(p_action,p_request,p_variant,p_revision); perform public.apply_operator_benefit_import_v1(p,encode(extensions.digest(convert_to(p::text,'utf8'),'sha256'),'hex')); return 'ok'; exception when others then return sqlstate||':'||sqlerrm; end $fn$$sql$);

-- Different payloads compete for one lineage; exactly one wins.
select extensions.dblink_exec('bo_one','begin');
create temporary table race_first(value text);
insert into race_first select value from extensions.dblink('bo_one',$q$select pg_temp.run_apply('approve','77000000-0000-0000-0000-000000000001','a')$q$)r(value text);
select extensions.dblink_exec('bo_two','begin');
update operator_apply_race set second_pid=(select pid from extensions.dblink('bo_two','select pg_backend_pid()')r(pid integer));
select extensions.dblink_send_query('bo_two',$q$select pg_temp.run_apply('approve','77000000-0000-0000-0000-000000000002','b')$q$);
select ok((select pg_temp.wait_for_lock(second_pid) from operator_apply_race),'competing activation waits on deterministic lineage lock');
select extensions.dblink_exec('bo_one','commit');
create temporary table race_second(value text);
insert into race_second select value from extensions.dblink_get_result('bo_two')r(value text);
select count(*) from extensions.dblink_get_result('bo_two')r(value text);
select extensions.dblink_exec('bo_two','commit');
select is((select value from race_first),'ok','one competing activation wins');
select matches((select value from race_second),'^23505:operator apply lineage conflict','competing activation loser receives stable conflict');
select is((select n from operator_apply_race f cross join lateral extensions.dblink(f.connection_string,$q$select count(*)::integer from public.benefit_operator_publications where reviewed_item_id='78000000-0000-0000-0000-000000000001' and status='active'$q$)r(n integer)),1,'race leaves one current revision');
select is((select n from operator_apply_race f cross join lateral extensions.dblink(f.connection_string,$q$select count(*)::integer from public.benefit_operator_review_batches where batch_id='77000000-0000-0000-0000-000000000011'$q$)r(n integer)),0,'loser leaves no split batch lineage');

-- Identical concurrent request converges on replay.
select extensions.dblink_exec('bo_one','begin');
create temporary table same_first(value text);
insert into same_first select value from extensions.dblink('bo_one',$q$select pg_temp.run_apply('replace','77000000-0000-0000-0000-000000000003','a',2)$q$)r(value text);
select extensions.dblink_exec('bo_two','begin');
update operator_apply_race set second_pid=(select pid from extensions.dblink('bo_two','select pg_backend_pid()')r(pid integer));
select extensions.dblink_send_query('bo_two',$q$select pg_temp.run_apply('replace','77000000-0000-0000-0000-000000000003','a',2)$q$);
select ok((select pg_temp.wait_for_lock(second_pid) from operator_apply_race),'identical requests serialize without deadlock');
select extensions.dblink_exec('bo_one','commit');
create temporary table same_second(value text);
insert into same_second select value from extensions.dblink_get_result('bo_two')r(value text);
select count(*) from extensions.dblink_get_result('bo_two')r(value text);
select extensions.dblink_exec('bo_two','commit');
select is((select value from same_first),'ok','first identical request applies');
select is((select value from same_second),'ok','second identical request replays authoritative result');
select is((select n from operator_apply_race f cross join lateral extensions.dblink(f.connection_string,$q$select count(*)::integer from public.benefit_operator_publication_events where publication_id='79000000-0000-0000-0000-000000000003' and event_type='replaced'$q$)r(n integer)),1,'identical requests produce one domain event set');

-- Replacement and withdrawal race on the same active revision: one legal terminal transition.
select extensions.dblink_exec('bo_one','begin');
create temporary table terminal_first(value text);
insert into terminal_first select value from extensions.dblink('bo_one',$q$select pg_temp.run_apply('withdraw','77000000-0000-0000-0000-000000000004','a',2)$q$)r(value text);
select extensions.dblink_exec('bo_two','begin');
update operator_apply_race set second_pid=(select pid from extensions.dblink('bo_two','select pg_backend_pid()')r(pid integer));
select extensions.dblink_send_query('bo_two',$q$select pg_temp.run_apply('replace','77000000-0000-0000-0000-000000000005','b',3)$q$);
select ok((select pg_temp.wait_for_lock(second_pid) from operator_apply_race),'replacement versus withdrawal serializes without deadlock');
select extensions.dblink_exec('bo_one','commit');
create temporary table terminal_second(value text);
insert into terminal_second select value from extensions.dblink_get_result('bo_two')r(value text);
select count(*) from extensions.dblink_get_result('bo_two')r(value text);
select extensions.dblink_exec('bo_two','commit');
select is((select value from terminal_first),'ok','withdrawal terminal transition wins');
select matches((select value from terminal_second),'^23505:operator apply lineage conflict','replacement loser observes stable conflict');
select is((select n from operator_apply_race f cross join lateral extensions.dblink(f.connection_string,$q$select count(*)::integer from public.benefit_operator_publications where reviewed_item_id='78000000-0000-0000-0000-000000000001' and status='active'$q$)r(n integer)),0,'terminal race leaves no active split lineage');

select extensions.dblink_exec('bo_setup',$sql$
 set session_replication_role=replica;
 delete from public.benefit_operator_apply_receipts where request_id::text like '77%';
 delete from public.benefit_operator_publication_events where publication_id::text like '79%';
 delete from public.benefit_operator_publication_sources where publication_id::text like '79%';
 delete from public.benefit_operator_publications where publication_id::text like '79%';
 delete from public.benefit_operator_reviewed_items where reviewed_item_id::text like '78%';
 delete from public.benefit_operator_review_batches where batch_id::text like '77%';
 delete from public.benefit_companies where company_id like 'KR-BIZ-9972%';
 drop function private.operator_apply_race_payload(text,uuid,text,integer);
 set session_replication_role=origin
$sql$);
select is((select residue from operator_apply_race f cross join lateral extensions.dblink(f.connection_string,$q$select ((select count(*) from public.benefit_operator_apply_receipts where request_id::text like '77%')+(select count(*) from public.benefit_operator_publications where publication_id::text like '79%')+(select count(*) from public.benefit_companies where company_id like 'KR-BIZ-9972%'))::integer$q$)r(residue integer)),0,'race fixtures leave zero residue');
select extensions.dblink_disconnect('bo_one');
select extensions.dblink_disconnect('bo_two');
select extensions.dblink_disconnect('bo_setup');
select is((select count(*) from unnest(extensions.dblink_get_connections()) name where name like 'bo_%'),0::bigint,'zero test-owned dblink connections remain');
select * from finish();
rollback;
