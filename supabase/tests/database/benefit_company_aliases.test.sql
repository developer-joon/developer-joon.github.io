begin;
select no_plan();

select has_table('private','benefit_company_aliases','private exact company aliases exist');
select has_function('private','normalize_benefit_company_alias',array['text'],'pinned alias normalization exists');
select has_function('private','match_benefit_company_ids',array['text'],'shared company matching primitive exists');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='private.benefit_company_aliases'::regclass),'alias table has RLS enabled');
select ok((select not has_table_privilege('public',oid,'SELECT,INSERT,UPDATE,DELETE')
                   and not has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE')
                   and not has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE')
                   and not has_table_privilege('service_role',oid,'SELECT,INSERT,UPDATE,DELETE')
           from pg_catalog.pg_class where oid='private.benefit_company_aliases'::regclass),
  'PUBLIC and browser/service roles have no alias table rights');
select ok(not has_function_privilege('public','private.normalize_benefit_company_alias(text)','EXECUTE')
          and not has_function_privilege('anon','private.normalize_benefit_company_alias(text)','EXECUTE')
          and not has_function_privilege('authenticated','private.normalize_benefit_company_alias(text)','EXECUTE')
          and not has_function_privilege('service_role','private.normalize_benefit_company_alias(text)','EXECUTE')
          and not has_function_privilege('public','private.match_benefit_company_ids(text)','EXECUTE')
          and not has_function_privilege('anon','private.match_benefit_company_ids(text)','EXECUTE')
          and not has_function_privilege('authenticated','private.match_benefit_company_ids(text)','EXECUTE')
          and not has_function_privilege('service_role','private.match_benefit_company_ids(text)','EXECUTE'),
  'normalization and matching helpers are not browser executable');
select ok((select p.proconfig @> array['search_path=""']
           from pg_catalog.pg_proc p where p.oid='private.match_benefit_company_ids(text)'::regprocedure),
  'matching primitive has an empty search_path');
select ok((select confdeltype='r' from pg_catalog.pg_constraint
           where conrelid='private.benefit_company_aliases'::regclass and contype='f'),
  'alias company foreign key explicitly restricts deletion');
select ok((select pg_catalog.pg_get_indexdef(indexrelid) like '%(normalized_alias)% WHERE is_active'
           from pg_catalog.pg_index where indexrelid='private.benefit_company_aliases_active_normalized_uidx'::regclass
             and indisunique),
  'active normalized aliases have one partial unique lookup index');

select is(private.normalize_benefit_company_alias(E'  (주)\tCJ\n ENM\r '),'cj enm','case, edge legal marker, and enumerated ASCII whitespace normalize');
select is(private.normalize_benefit_company_alias('CJENM'),'cjenm','normalization does not remove internal spaces globally');
select is(private.normalize_benefit_company_alias(U&'CJ\00A0ENM'),U&'cj\00A0enm','non-ASCII whitespace is preserved byte-for-byte');
select is(private.normalize_benefit_company_alias(U&'\00C9COLE'),U&'\00C9cole','accented Latin scalars are not case-folded');
select is(private.normalize_benefit_company_alias(U&'\041C\0418\0420 A'),U&'\041C\0418\0420 a','Cyrillic scalars are not case-folded');
select is(private.normalize_benefit_company_alias('한글 ABC'),'한글 abc','Korean scalars are preserved while ASCII letters fold');
select is(private.normalize_benefit_company_alias(U&'\00C9 A'),U&'\00C9 a','composed accented scalars are preserved');
select is(private.normalize_benefit_company_alias(U&'E\0301 A'),U&'e\0301 a','decomposed accented scalars are preserved without Unicode normalization');
select is(private.normalize_benefit_company_alias(U&'\D83D\DE00 A'),U&'\D83D\DE00 a','supplementary scalars are preserved');
select is(private.normalize_benefit_company_alias('ASCII Variant'),private.normalize_benefit_company_alias('ascii variant'),'ASCII case variants still collide');
select is(private.normalize_benefit_company_alias('씨제이이엔엠 스튜디오스(주)'),'씨제이이엔엠 스튜디오스','only an edge legal marker is removed');
select throws_ok($$select private.normalize_benefit_company_alias(repeat('x',201))$$,'22023','invalid company alias','oversized aliases fail before lookup');

-- The reviewed alias authority is bound to the exact canonical identity state,
-- not merely to a reusable company ID.
insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance) values
 ('KR-CRN-1101111109134','legal_corporation','동일 아이디의 다른 회사','동일 아이디의 다른 회사',true,'alias-fixture-v1','{}'),
 ('KR-CRN-1101118254544','group_affiliate','씨제이이엔엠 스튜디오스(주)','씨제이이엔엠 스튜디오스(주)',true,'alias-fixture-v1','{}'),
 ('KR-BIZ-9973100001','registered_business','Paged Alias Before','paged alias before',true,'alias-fixture-v1','{}'),
 ('KR-BIZ-9973100002','registered_business','Paged Alias Middle','paged alias middle',true,'alias-fixture-v1','{}'),
 ('KR-BIZ-9973100003','registered_business','Paged Alias Zulu','paged alias zulu',true,'alias-fixture-v1','{}');

select is((select pg_catalog.count(*) from private.benefit_company_aliases
           where company_id='KR-CRN-1101111109134'),0::bigint,
  'same company ID with the wrong canonical identity state seeds no aliases');
update public.benefit_companies
set display_name='(주)씨제이이엔엠',normalized_name='(주)씨제이이엔엠'
where company_id='KR-CRN-1101111109134';

select is((select pg_catalog.count(*) from private.benefit_company_aliases
           where company_id='KR-CRN-1101111109134' and is_active),3::bigint,
  'an allowed correction to the exact canonical identity state seeds three aliases');
update public.benefit_companies
set display_name='(주)씨제이이엔엠',normalized_name='(주)씨제이이엔엠'
where company_id='KR-CRN-1101111109134';
select is((select pg_catalog.count(*) from private.benefit_company_aliases
           where company_id='KR-CRN-1101111109134' and is_active),3::bigint,
  'replaying the exact canonical state remains idempotent');
select is((select pg_catalog.array_agg(display_alias order by display_alias) from private.benefit_company_aliases
           where company_id='KR-CRN-1101111109134' and is_active),
          array['CJ ENM','CJENM','씨제이 ENM']::text[],
  'the exact approved CJ aliases are seeded');
select ok((select pg_catalog.bool_and(source='operator-reviewed-benefits-v1'
                                     and pg_catalog.jsonb_typeof(audit)='object')
           from private.benefit_company_aliases where company_id='KR-CRN-1101111109134'),
  'seed rows retain deterministic private source and audit fields');

create temporary table alias_queries(query text primary key,expected text);
insert into alias_queries values
 ('CJ ENM','KR-CRN-1101111109134'),('cj enm','KR-CRN-1101111109134'),
 ('CJENM','KR-CRN-1101111109134'),('씨제이 ENM','KR-CRN-1101111109134');
select ok((select pg_catalog.bool_and((select pg_catalog.array_agg(company_id order by company_id)
                                      from private.match_benefit_company_ids(q.query))=array[q.expected])
           from alias_queries q),'all approved alias variants resolve to only the canonical company');
select is((select c.display_name from private.match_benefit_company_ids('CJ ENM') m
           join public.benefit_companies c using(company_id)),
          '(주)씨제이이엔엠','alias lookup returns the canonical display row');
select is((select pg_catalog.array_agg(company_id order by company_id)
           from private.match_benefit_company_ids('씨제이이엔엠 스튜디오스')),
          array['KR-CRN-1101118254544']::text[],
  'the studios company remains a separate canonical result');
select is((select pg_catalog.count(*) from private.match_benefit_company_ids('CJ')),0::bigint,'CJ alone is not globally rewritten');
select is((select pg_catalog.count(*) from private.match_benefit_company_ids('ENM')),0::bigint,'ENM alone is not globally rewritten');
select is((select pg_catalog.count(*) from private.match_benefit_company_ids('CJ ENM Studios')),0::bigint,'alias substrings do not match a longer phrase');
select is((select pg_catalog.count(*) from private.match_benefit_company_ids('ACJ ENM Holdings')),0::bigint,'aliases are not global substring replacements');

-- Add one test-only alias that overlaps the canonical-name branch. The shared
-- primitive must emit a canonical ID once even when both indexed arms match.
insert into private.benefit_company_aliases(alias_id,company_id,display_alias,normalized_alias,source,audit,is_active,activated_at)
values ('a8100000-0000-4000-8000-000000000001','KR-CRN-1101111109134','(주)씨제이이엔엠','씨제이이엔엠','pgTAP overlap fixture','{}',true,pg_catalog.clock_timestamp());
select is((select pg_catalog.count(*) from private.match_benefit_company_ids('씨제이이엔엠')
           where company_id='KR-CRN-1101111109134'),1::bigint,
  'overlapping canonical and exact-alias candidates deduplicate before consumers');

-- Production-shaped consumers materialize this one shared relation, then derive
-- total and keyset pages from the same canonical ordering.
insert into private.benefit_company_aliases(alias_id,company_id,display_alias,normalized_alias,source,audit,is_active,activated_at)
values ('a8100000-0000-4000-8000-000000000002','KR-BIZ-9973100002','paged alias','paged alias','pgTAP pagination fixture','{}',true,pg_catalog.clock_timestamp());
create temporary table paged_matches as
select c.company_id,c.normalized_name
from private.match_benefit_company_ids('paged alias') m
join public.benefit_companies c using(company_id)
order by c.normalized_name,c.company_id;
select is((select pg_catalog.count(*) from paged_matches),3::bigint,'the shared matched-company relation defines the full total');
create temporary table alias_pages(page integer,ordinal bigint,company_id text,normalized_name text);
insert into alias_pages
select 1,ordinal,company_id,normalized_name from (
  select *,pg_catalog.row_number() over(order by normalized_name,company_id) ordinal
  from paged_matches order by normalized_name,company_id limit 2
) page_one;
insert into alias_pages
select 2,ordinal,company_id,normalized_name from (
  select *,pg_catalog.row_number() over(order by normalized_name,company_id) ordinal
  from paged_matches
  where (normalized_name,company_id)>(select normalized_name,company_id from alias_pages where page=1 order by ordinal desc limit 1)
  order by normalized_name,company_id limit 2
) page_two;
select is((select pg_catalog.array_agg(company_id order by page,ordinal) from alias_pages),
          (select pg_catalog.array_agg(company_id order by normalized_name,company_id) from paged_matches),
  'two cursor pages preserve every matched company in canonical order');
select is((select pg_catalog.count(distinct company_id) from alias_pages),3::bigint,'cursor continuation has no duplicate or omission');
select ok((select pg_catalog.bool_and(total=3) from (select page,(select count(*) from paged_matches) total from alias_pages group by page) totals),
  'every page total comes from the same logical matched-company relation');

-- Representative 40,053-company/alias corpus. The EXPLAIN target is the exact
-- shared helper Task 9 will consume, not a copied lookup query.
insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance)
select 'KR-BIZ-'||pg_catalog.lpad(n::text,10,'0'),'recruitment_observation',
       'Alias Performance Company '||pg_catalog.lpad((n-3000000000)::text,5,'0'),
       'alias performance company '||pg_catalog.lpad((n-3000000000)::text,5,'0'),true,'alias-performance-v1','{}'::jsonb
from pg_catalog.generate_series(3000000000,3000040052) n;
insert into private.benefit_company_aliases(company_id,display_alias,normalized_alias,source,audit,is_active,activated_at)
select 'KR-BIZ-'||pg_catalog.lpad(n::text,10,'0'),'Performance Alias '||pg_catalog.lpad((n-3000000000)::text,5,'0'),
       'performance alias '||pg_catalog.lpad((n-3000000000)::text,5,'0'),'pgTAP performance fixture','{}'::jsonb,true,pg_catalog.clock_timestamp()
from pg_catalog.generate_series(3000000000,3000040052) n;
analyze public.benefit_companies;
analyze private.benefit_company_aliases;

create function pg_temp.alias_explain_match(p_query text) returns jsonb language plpgsql as $$
declare v_plan jsonb; v_sql text;
begin
  select pg_catalog.regexp_replace(p.prosrc,E'\\mp_query\\M',pg_catalog.quote_literal(p_query),'g')
  into v_sql
  from pg_catalog.pg_proc p
  where p.oid='private.match_benefit_company_ids(text)'::regprocedure;
  execute 'explain (analyze,buffers,format json,costs off,timing off,summary off) '||v_sql into v_plan;
  return v_plan;
end $$;
create function pg_temp.alias_plan_nodes(p_plan jsonb) returns setof jsonb language sql immutable as $$
  with recursive nodes(node) as (
    select p_plan->0->'Plan'
    union all
    select child from nodes cross join lateral pg_catalog.jsonb_array_elements(coalesce(node->'Plans','[]'::jsonb)) child
  ) select node from nodes
$$;
create temporary table alias_plans(name text primary key,plan jsonb);
insert into alias_plans values
  ('alias',pg_temp.alias_explain_match('Performance Alias 20000')),
  ('canonical',pg_temp.alias_explain_match('Alias Performance Company 20000'));
select diag(pg_catalog.format('%s EXPLAIN: %s',name,plan::text)) from alias_plans order by name;
select ok((select exists(
    select 1 from alias_plans p cross join lateral pg_temp.alias_plan_nodes(p.plan) node
    where p.name='canonical'
      and node->>'Index Name'='benefit_companies_search_name_idx'
      and node->>'Relation Name'='benefit_companies'
      and (node->>'Actual Rows')::integer between 1 and 2
  )),'realistic-corpus canonical prefix search uses its search-name index with bounded rows');
select ok((select exists(
    select 1 from alias_plans p cross join lateral pg_temp.alias_plan_nodes(p.plan) node
    where p.name='alias'
      and node->>'Index Name'='benefit_company_aliases_active_normalized_uidx'
      and node->>'Relation Name'='benefit_company_aliases'
      and (node->>'Actual Rows')::integer<=1
  )),'realistic-corpus exact alias lookup uses the active normalized-alias index with bounded rows');
select ok((select exists(
    select 1 from alias_plans p cross join lateral pg_temp.alias_plan_nodes(p.plan) node
    where p.name='alias'
      and node->>'Index Name'='benefit_companies_pkey'
      and node->>'Relation Name'='benefit_companies'
      and (node->>'Actual Rows')::integer<=1
  )),'alias candidates perform an exact indexed company primary-key lookup');
select ok((select not exists(
    select 1 from alias_plans p cross join lateral pg_temp.alias_plan_nodes(p.plan) node
    where node->>'Node Type'='Seq Scan'
      and node->>'Relation Name' in ('benefit_company_aliases','benefit_companies')
  )),'the production shared helper performs no unbounded company or alias sequential scan');
select ok((select not exists(
    select 1 from alias_plans p cross join lateral pg_temp.alias_plan_nodes(p.plan) node
    where node->>'Node Type'='Sort'
  )),'the production shared helper performs no full candidate sort');
select ok((select pg_catalog.bool_and(
    (plan->0->'Plan'->>'Actual Rows')::integer<=2
    and coalesce((plan->0->'Plan'->>'Shared Hit Blocks')::integer,0)
       +coalesce((plan->0->'Plan'->>'Shared Read Blocks')::integer,0)<=64
  ) from alias_plans),'production helper probes return bounded rows and buffers');
select is((select pg_catalog.array_agg(company_id) from private.match_benefit_company_ids('Performance Alias 20000')),
          array['KR-BIZ-3000020000']::text[],'indexed realistic-corpus lookup returns the exact canonical ID');

set local role anon;
select throws_like($$select * from private.benefit_company_aliases limit 1$$,'%permission denied%','anon cannot read aliases directly');
select throws_like($$select * from private.match_benefit_company_ids('CJ ENM')$$,'%permission denied%','anon cannot invoke the private matcher');
reset role;

select * from finish();
rollback;
