begin;
select no_plan();
create extension if not exists dblink with schema extensions;

create temporary table alias_race_state(
  connection_string text not null,
  startup_residue integer not null default 0,
  second_pid integer
);
insert into alias_race_state(connection_string,startup_residue) select format('hostaddr=%s port=%s dbname=%L user=%L password=postgres options=%L',coalesce(host(inet_server_addr()),'127.0.0.1'),inet_server_port(),current_database(),current_user,'-c statement_timeout=10000 -c lock_timeout=7000'),0;

create function pg_temp.wait_for_alias_lock(p_pid integer,p_timeout interval default interval '3 seconds')
returns boolean language plpgsql as $$
declare v_deadline timestamptz:=pg_catalog.clock_timestamp()+p_timeout;
begin
  loop
    if exists(select 1 from pg_catalog.pg_stat_activity where pid=p_pid and wait_event_type='Lock') then return true; end if;
    if pg_catalog.clock_timestamp()>=v_deadline then return false; end if;
    perform pg_catalog.pg_sleep(0.01);
  end loop;
end $$;

select extensions.dblink_connect('alias_setup',connection_string) from alias_race_state;
update alias_race_state set startup_residue=(select residue from alias_race_state s cross join lateral
  extensions.dblink(s.connection_string,$q$
  select ((select count(*) from private.benefit_company_aliases where alias_id::text like 'a8200000-%' or alias_id::text like 'a8000000-%')+
          (select count(*) from public.benefit_companies where company_id like 'KR-BIZ-99732%' or company_id='KR-CRN-1101111109134'))::integer
$q$) r(residue integer));
select diag(case when startup_residue=0 then 'clean alias race startup'
                 else 'interrupted alias race recovery: reserved residue='||startup_residue end)
from alias_race_state;
select extensions.dblink_exec('alias_setup',$cleanup$
  delete from private.benefit_company_aliases where alias_id::text like 'a8200000-%' or alias_id::text like 'a8000000-%';
  delete from public.benefit_companies where company_id like 'KR-BIZ-99732%' or company_id='KR-CRN-1101111109134'
$cleanup$)
from alias_race_state where startup_residue>0;

select extensions.dblink_exec('alias_setup',$setup$
  insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance) values
    ('KR-BIZ-9973200001','registered_business','Alias Race One','alias race one',false,'alias-race-v1','{}'),
    ('KR-BIZ-9973200002','registered_business','Alias Race Two','alias race two',false,'alias-race-v1','{}'),
    ('KR-CRN-1101111109134','legal_corporation','(주)씨제이이엔엠','(주)씨제이이엔엠',true,'alias-race-v1','{}')
$setup$);
select extensions.dblink_connect('alias_one',connection_string),extensions.dblink_connect('alias_two',connection_string)
from alias_race_state;
select extensions.dblink_exec('alias_two',$fn$
  create function pg_temp.try_activate_alias() returns text language plpgsql as $body$
  begin
    insert into private.benefit_company_aliases(alias_id,company_id,display_alias,normalized_alias,source,audit,is_active,activated_at)
    values ('a8200000-0000-4000-8000-000000000002','KR-BIZ-9973200002','Collision Alias','collision alias','pgTAP race two','{}',true,pg_catalog.clock_timestamp());
    return 'ok';
  exception when others then
    return sqlstate||':'||sqlerrm;
  end $body$
$fn$);

select extensions.dblink_exec('alias_one','begin');
select extensions.dblink_exec('alias_one',$q$
  insert into private.benefit_company_aliases(alias_id,company_id,display_alias,normalized_alias,source,audit,is_active,activated_at)
  values ('a8200000-0000-4000-8000-000000000001','KR-BIZ-9973200001','Collision Alias','collision alias','pgTAP race one','{}',true,pg_catalog.clock_timestamp())
$q$);
select extensions.dblink_exec('alias_two','begin');
update alias_race_state set second_pid=(select pid from extensions.dblink('alias_two','select pg_catalog.pg_backend_pid()') r(pid integer));
select extensions.dblink_send_query('alias_two','select pg_temp.try_activate_alias()');
select ok((select pg_temp.wait_for_alias_lock(second_pid) from alias_race_state),
  'competing activation waits on the unique active alias without deadlock');
select extensions.dblink_exec('alias_one','commit');
create temporary table alias_worker_outcomes(worker text primary key,outcome text not null);
insert into alias_worker_outcomes values ('one','ok');
insert into alias_worker_outcomes
select 'two',value from extensions.dblink_get_result('alias_two') r(value text);
select count(*) from extensions.dblink_get_result('alias_two') r(value text);
select extensions.dblink_exec('alias_two','commit');
select diag('alias race outcomes: '||(select pg_catalog.string_agg(worker||'='||outcome,', ' order by worker) from alias_worker_outcomes));

select is((select outcome from alias_worker_outcomes where worker='two'),
          '23505:duplicate key value violates unique constraint "benefit_company_aliases_active_normalized_uidx"',
  'the competing company receives one stable committed alias conflict');
select is((select count(*) from alias_worker_outcomes where outcome='ok'),1::bigint,
  'two concurrent activations have exactly one legal winner');
select is((select count(*)::integer from extensions.dblink((select connection_string from alias_race_state),$q$
  select alias_id from private.benefit_company_aliases where normalized_alias='collision alias' and is_active
$q$) r(alias_id uuid)),1,'the race leaves exactly one active normalized alias');
select is((select company_id from extensions.dblink((select connection_string from alias_race_state),$q$
  select company_id from private.benefit_company_aliases where normalized_alias='collision alias' and is_active
$q$) r(company_id text)),'KR-BIZ-9973200001','the committed first activation is the canonical winner');

-- Audit augmentation may win the row lock before canonical drift. Drift must
-- wait, then classify ownership structurally and preserve the committed metadata.
select extensions.dblink_exec('alias_one','begin');
select extensions.dblink_exec('alias_one',$q$
  update private.benefit_company_aliases
  set audit=audit||'{"concurrent_note":"retained"}'::jsonb
  where alias_id::text like 'a8000000-%'
$q$);
select extensions.dblink_exec('alias_two','begin');
update alias_race_state set second_pid=(select pid from extensions.dblink('alias_two','select pg_catalog.pg_backend_pid()') r(pid integer));
select extensions.dblink_send_query('alias_two',$q$
  update public.benefit_companies set display_name='다른 회사' where company_id='KR-CRN-1101111109134'
$q$);
select ok((select pg_temp.wait_for_alias_lock(second_pid) from alias_race_state),
  'canonical drift waits for concurrent audit augmentation without deadlock');
select extensions.dblink_exec('alias_one','commit');
select is((select status from extensions.dblink_get_result('alias_two') r(status text)),'UPDATE 1',
  'canonical drift converges after concurrent audit augmentation commits');
select count(*) from extensions.dblink_get_result('alias_two') r(value text);
select extensions.dblink_exec('alias_two','commit');
select is((select inactive_count from extensions.dblink('alias_setup',$q$
  select count(*)::integer from private.benefit_company_aliases
  where alias_id::text like 'a8000000-%' and not is_active
    and audit @> '{"concurrent_note":"retained"}'::jsonb
$q$) r(inactive_count integer)),3,
  'concurrent audit augmentation is preserved while all deterministic aliases deactivate');
select is((select match_count from extensions.dblink('alias_setup',$q$
  select count(*)::integer from private.match_benefit_company_ids('CJ ENM')
$q$) r(match_count integer)),0,'concurrent audit augmentation leaves no stale matcher hit');
select extensions.dblink_exec('alias_setup',$q$
  update public.benefit_companies set display_name='(주)씨제이이엔엠' where company_id='KR-CRN-1101111109134';
  update public.benefit_companies set display_name='(주)씨제이이엔엠' where company_id='KR-CRN-1101111109134'
$q$);
select is((select active_count from extensions.dblink('alias_setup',$q$
  select count(*)::integer from private.benefit_company_aliases
  where alias_id::text like 'a8000000-%' and is_active
    and audit @> '{"concurrent_note":"retained"}'::jsonb
$q$) r(active_count integer)),3,
  'restoration and retry reactivate all IDs while preserving concurrent audit metadata');

-- Drift may free a deterministic normalized alias only at commit. A competing
-- activation waits, then wins; a later canonical restoration must fail and roll
-- back rather than leave the company exact with a partial/stale seed.
select extensions.dblink_exec('alias_two',$fn$
  create function pg_temp.try_activate_drift_alias() returns text language plpgsql as $body$
  begin
    insert into private.benefit_company_aliases(alias_id,company_id,display_alias,normalized_alias,source,audit,is_active,activated_at)
    values ('a8200000-0000-4000-8000-000000000003','KR-BIZ-9973200002','CJ ENM','cj enm','pgTAP drift race','{}',true,pg_catalog.clock_timestamp());
    return 'ok';
  exception when others then
    return sqlstate||':'||sqlerrm;
  end $body$
$fn$);
select extensions.dblink_exec('alias_setup',$fn$
  create function pg_temp.try_restore_cj_identity() returns text language plpgsql as $body$
  begin
    update public.benefit_companies set display_name='(주)씨제이이엔엠' where company_id='KR-CRN-1101111109134';
    return 'ok';
  exception when others then
    return sqlstate||':'||sqlerrm;
  end $body$
$fn$);
select extensions.dblink_exec('alias_one','begin');
select extensions.dblink_exec('alias_one',$q$
  update public.benefit_companies set display_name='다른 회사' where company_id='KR-CRN-1101111109134'
$q$);
select extensions.dblink_exec('alias_two','begin');
update alias_race_state set second_pid=(select pid from extensions.dblink('alias_two','select pg_catalog.pg_backend_pid()') r(pid integer));
select extensions.dblink_send_query('alias_two','select pg_temp.try_activate_drift_alias()');
select ok((select pg_temp.wait_for_alias_lock(second_pid) from alias_race_state),
  'alias activation waits for concurrent canonical drift to commit');
select extensions.dblink_exec('alias_one','commit');
create temporary table drift_worker_outcomes(worker text primary key,outcome text not null);
insert into drift_worker_outcomes
select 'activation',value from extensions.dblink_get_result('alias_two') r(value text);
select count(*) from extensions.dblink_get_result('alias_two') r(value text);
select extensions.dblink_exec('alias_two','commit');
select is((select outcome from drift_worker_outcomes where worker='activation'),'ok',
  'competing alias activation proceeds only after deterministic deactivation commits');
insert into drift_worker_outcomes
select 'restoration',value from extensions.dblink('alias_setup','select pg_temp.try_restore_cj_identity()') r(value text);
select is((select outcome from drift_worker_outcomes where worker='restoration'),
          '23505:company alias state conflict',
  'canonical restoration loses the committed alias collision without partial state');
select is((select display_name from extensions.dblink('alias_setup',$q$
  select display_name from public.benefit_companies where company_id='KR-CRN-1101111109134'
$q$) r(display_name text)),'다른 회사','failed concurrent restoration rolls back company identity');
select is((select active_count from extensions.dblink('alias_setup',$q$
  select count(*)::integer from private.benefit_company_aliases where alias_id::text like 'a8000000-%' and is_active
$q$) r(active_count integer)),0,'failed concurrent restoration leaves all deterministic aliases inactive');
select is((select match_count from extensions.dblink('alias_setup',$q$
  select count(*)::integer from private.match_benefit_company_ids('CJ ENM') where company_id='KR-CRN-1101111109134'
$q$) r(match_count integer)),0,'failed concurrent restoration exposes no stale CJ ENM match');
select extensions.dblink_exec('alias_setup',$q$
  delete from private.benefit_company_aliases where alias_id='a8200000-0000-4000-8000-000000000003';
  update public.benefit_companies set display_name='(주)씨제이이엔엠' where company_id='KR-CRN-1101111109134'
$q$);
select is((select state from extensions.dblink('alias_setup',$q$
  select display_name||':'||(select count(*) from private.benefit_company_aliases where alias_id::text like 'a8000000-%' and is_active)
  from public.benefit_companies where company_id='KR-CRN-1101111109134'
$q$) r(state text)),'(주)씨제이이엔엠:3','retry converges to exact identity and three active deterministic aliases');

select extensions.dblink_exec('alias_setup',$cleanup$
  delete from private.benefit_company_aliases where alias_id::text like 'a8200000-%' or alias_id::text like 'a8000000-%';
  delete from public.benefit_companies where company_id like 'KR-BIZ-99732%' or company_id='KR-CRN-1101111109134'
$cleanup$);
select is((select residue from extensions.dblink('alias_setup',$q$
  select ((select count(*) from private.benefit_company_aliases where alias_id::text like 'a8200000-%' or alias_id::text like 'a8000000-%')+
          (select count(*) from public.benefit_companies where company_id like 'KR-BIZ-99732%' or company_id='KR-CRN-1101111109134'))::integer
$q$) r(residue integer)),0,'all committed alias race fixtures are removed child-to-parent');
select extensions.dblink_disconnect('alias_one');
select extensions.dblink_disconnect('alias_two');
select extensions.dblink_disconnect('alias_setup');
select is(pg_catalog.cardinality(coalesce(extensions.dblink_get_connections(),array[]::text[])),0,
  'all alias race dblink connections close');

select * from finish();
rollback;
