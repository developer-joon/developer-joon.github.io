begin;
select no_plan();

select has_table('private','benefit_company_aliases','private exact company aliases exist');
select has_function('private','normalize_benefit_company_alias',array['text'],'pinned alias normalization exists');
select has_function('private','protect_cj_enm_benefit_company_alias_ownership',array[]::text[],'deterministic ownership protector exists');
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
          and not has_function_privilege('public','private.protect_cj_enm_benefit_company_alias_ownership()','EXECUTE')
          and not has_function_privilege('anon','private.protect_cj_enm_benefit_company_alias_ownership()','EXECUTE')
          and not has_function_privilege('authenticated','private.protect_cj_enm_benefit_company_alias_ownership()','EXECUTE')
          and not has_function_privilege('service_role','private.protect_cj_enm_benefit_company_alias_ownership()','EXECUTE')
          and not has_function_privilege('public','private.match_benefit_company_ids(text)','EXECUTE')
          and not has_function_privilege('anon','private.match_benefit_company_ids(text)','EXECUTE')
          and not has_function_privilege('authenticated','private.match_benefit_company_ids(text)','EXECUTE')
          and not has_function_privilege('service_role','private.match_benefit_company_ids(text)','EXECUTE'),
  'normalization and matching helpers are not browser executable');
select ok((select p.proconfig @> array['search_path=""']
           from pg_catalog.pg_proc p where p.oid='private.match_benefit_company_ids(text)'::regprocedure),
  'matching primitive has an empty search_path');
select ok((select p.proconfig @> array['enable_seqscan=off']
           from pg_catalog.pg_proc p where p.oid='private.match_benefit_company_ids(text)'::regprocedure),
  'matching primitive pins exact alias lookup planning without changing caller settings');
select ok((select confdeltype='r' from pg_catalog.pg_constraint
           where conrelid='private.benefit_company_aliases'::regclass and contype='f'),
  'alias company foreign key explicitly restricts deletion');
select ok((select pg_catalog.pg_get_indexdef(indexrelid) like '%(normalized_alias)% WHERE is_active'
           from pg_catalog.pg_index where indexrelid='private.benefit_company_aliases_active_normalized_uidx'::regclass
             and indisunique),
  'active normalized aliases have one partial unique lookup index');
select ok((select pg_catalog.bool_and(t.tgenabled='O') and pg_catalog.count(*)=1
           from pg_catalog.pg_trigger t
           where t.tgrelid='private.benefit_company_aliases'::regclass
             and t.tgname='benefit_company_aliases_protect_cj_enm_ownership'
             and not t.tgisinternal
             and (t.tgtype & 1)=1
             and (t.tgtype & 2)=2
             and (t.tgtype & 4)=4
             and (t.tgtype & 8)=8
             and (t.tgtype & 16)=16),
  'one enabled row trigger protects reserved INSERT, DELETE, and structural UPDATE');
select ok((select pg_catalog.bool_and(t.tgenabled='O') and pg_catalog.count(*)=1
           from pg_catalog.pg_trigger t
           where t.tgrelid='private.benefit_company_aliases'::regclass
             and t.tgname='benefit_company_aliases_reject_truncate'
             and not t.tgisinternal
             and (t.tgtype & 1)=0
             and (t.tgtype & 2)=2
             and (t.tgtype & 32)=32),
  'one enabled statement-level BEFORE TRUNCATE trigger protects alias history');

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
select throws_ok(
  $$insert into private.benefit_company_aliases(alias_id,company_id,display_alias,normalized_alias,source,audit,is_active,activated_at)
    values ('a8000000-0000-4000-8000-000000000001','KR-BIZ-9973100001','sensitive foreign alias','sensitive foreign alias','sensitive foreign source','{"sensitive":"foreign"}',true,pg_catalog.clock_timestamp())$$,
  '23514','company alias ownership conflict',
  'a reserved ID rejects a foreign INSERT before uniqueness diagnostics can expose content');

-- Audit is operator-extensible metadata, not migration ownership identity. Keep
-- an exact serialized snapshot so every lifecycle transition proves it untouched.
update private.benefit_company_aliases
set audit=audit||pg_catalog.jsonb_build_object(
  'operator_note','benign retained metadata',
  'review_sequence',pg_catalog.right(alias_id::text,1)::integer
)
where alias_id::text like 'a8000000-%';
create temporary table cj_seed_audit_before as
select alias_id,audit::text audit_text
from private.benefit_company_aliases
where alias_id::text like 'a8000000-%';

-- The deterministic rows follow every identity component trusted by the seed
-- predicate. Drift retires only those rows; returning to the approved identity
-- reactivates the same IDs without adding history rows.
insert into private.benefit_company_aliases(alias_id,company_id,display_alias,normalized_alias,source,audit,is_active,activated_at)
values ('a8100000-0000-4000-8000-000000000003','KR-CRN-1101111109134','Independent Operator Alias','independent operator alias','independent operator fixture','{}',true,pg_catalog.clock_timestamp());
create temporary table cj_seed_ids as
select alias_id from private.benefit_company_aliases where alias_id::text like 'a8000000-%';

update public.benefit_companies set display_name='다른 회사' where company_id='KR-CRN-1101111109134';
select is((select count(*) from private.benefit_company_aliases where alias_id in (select alias_id from cj_seed_ids) and is_active),0::bigint,
  'display-name drift deactivates every deterministic CJ alias');
select is((select count(*) from private.match_benefit_company_ids('CJ ENM')),0::bigint,
  'display-name drift removes the CJ ENM matcher hit');
select ok((select is_active from private.benefit_company_aliases where alias_id='a8100000-0000-4000-8000-000000000003'),
  'display-name drift leaves an unrelated operator alias active');
update public.benefit_companies set display_name='(주)씨제이이엔엠' where company_id='KR-CRN-1101111109134';
select is((select count(*) from private.benefit_company_aliases where alias_id in (select alias_id from cj_seed_ids) and is_active),3::bigint,
  'exact display-name restoration reactivates the same three rows');

update public.benefit_companies set identity_class='group_affiliate' where company_id='KR-CRN-1101111109134';
select is((select count(*) from private.benefit_company_aliases where alias_id in (select alias_id from cj_seed_ids) and is_active),0::bigint,
  'identity-class drift deactivates every deterministic CJ alias');
select is((select count(*) from private.match_benefit_company_ids('CJ ENM')),0::bigint,
  'identity-class drift removes the CJ ENM matcher hit');
update public.benefit_companies set identity_class='legal_corporation' where company_id='KR-CRN-1101111109134';
select is((select count(*) from private.benefit_company_aliases where alias_id in (select alias_id from cj_seed_ids) and is_active),3::bigint,
  'exact identity-class restoration reactivates the same three rows');

update public.benefit_companies set normalized_name='다른 회사' where company_id='KR-CRN-1101111109134';
select is((select count(*) from private.benefit_company_aliases where alias_id in (select alias_id from cj_seed_ids) and is_active),0::bigint,
  'normalized-name and generated search-name drift deactivate every deterministic CJ alias');
select is((select count(*) from private.match_benefit_company_ids('CJ ENM')),0::bigint,
  'normalized-name and generated search-name drift remove the CJ ENM matcher hit');
update public.benefit_companies set normalized_name='(주)씨제이이엔엠' where company_id='KR-CRN-1101111109134';
select is((select count(*) from private.benefit_company_aliases where alias_id in (select alias_id from cj_seed_ids) and is_active),3::bigint,
  'exact normalized/search-name restoration reactivates the same three rows');
select is((select count(*) from private.benefit_company_aliases where alias_id in (select alias_id from cj_seed_ids)),3::bigint,
  'repeated drift and restoration never duplicate deterministic rows');
select is((select array_agg(alias_id order by alias_id) from private.benefit_company_aliases where alias_id::text like 'a8000000-%'),
          (select array_agg(alias_id order by alias_id) from cj_seed_ids),
  'drift and restoration preserve deterministic alias IDs');
select ok((select pg_catalog.bool_and(a.audit::text=b.audit_text)
           from private.benefit_company_aliases a join cj_seed_audit_before b using(alias_id)),
  'drift and restoration preserve augmented audit byte-for-byte');
update public.benefit_companies set normalized_name='(주)씨제이이엔엠' where company_id='KR-CRN-1101111109134';
select ok((select pg_catalog.bool_and(a.audit::text=b.audit_text)
           from private.benefit_company_aliases a join cj_seed_audit_before b using(alias_id)),
  'idempotent retry preserves augmented audit byte-for-byte');

select throws_ok(
  $$update private.benefit_company_aliases set source='sensitive ownership sentinel' where alias_id='a8000000-0000-4000-8000-000000000001'$$,
  '23514','company alias ownership conflict',
  'deterministic migration source is structurally immutable with a content-free error');
select throws_ok(
  $$update private.benefit_company_aliases set display_alias='sensitive display sentinel' where alias_id='a8000000-0000-4000-8000-000000000001'$$,
  '23514','company alias ownership conflict',
  'deterministic display alias is structurally immutable');
select throws_ok(
  $$update private.benefit_company_aliases set normalized_alias='sensitive normalized sentinel' where alias_id='a8000000-0000-4000-8000-000000000001'$$,
  '23514','company alias ownership conflict',
  'deterministic normalized alias is structurally immutable');
select throws_ok(
  $$update private.benefit_company_aliases set company_id='KR-BIZ-9973100001' where alias_id='a8000000-0000-4000-8000-000000000001'$$,
  '23514','company alias ownership conflict',
  'deterministic canonical company ownership is structurally immutable');
select throws_ok(
  $$update private.benefit_company_aliases set alias_id='a8999999-0000-4000-8000-000000000001' where alias_id='a8000000-0000-4000-8000-000000000001'$$,
  '23514','company alias ownership conflict',
  'deterministic alias IDs cannot be reassigned');
create temporary table reserved_aliases_before as
select alias_id,company_id,display_alias,normalized_alias,source,audit,is_active,activated_at,deactivated_at,created_at
from private.benefit_company_aliases where alias_id::text like 'a8000000-%';
select throws_ok(
  $$delete from private.benefit_company_aliases where alias_id='a8000000-0000-4000-8000-000000000001'$$,
  '23514','company alias ownership conflict',
  'deterministic aliases cannot be deleted');
select set_eq(
  $$select * from private.benefit_company_aliases where alias_id::text like 'a8000000-%'$$,
  $$select * from reserved_aliases_before$$,
  'rejected reserved deletion leaves every field unchanged');
select throws_ok(
  $$truncate table private.benefit_company_aliases$$,
  '23514','company alias history truncation prohibited',
  'direct alias-table TRUNCATE is rejected');
select throws_ok(
  $$truncate table public.benefit_companies cascade$$,
  '23514',null,
  'parent CASCADE TRUNCATE fails closed at the alias table');
select set_eq(
  $$select * from private.benefit_company_aliases where alias_id::text like 'a8000000-%'$$,
  $$select * from reserved_aliases_before$$,
  'rejected direct and cascade truncation leave reserved rows unchanged');
update private.benefit_company_aliases
set audit=audit||'{"mutable_audit":true}'::jsonb,
    is_active=false,
    deactivated_at=pg_catalog.statement_timestamp()
where alias_id='a8000000-0000-4000-8000-000000000001';
select ok((select not is_active and audit @> '{"mutable_audit":true}'::jsonb and deactivated_at is not null
           from private.benefit_company_aliases where alias_id='a8000000-0000-4000-8000-000000000001'),
  'reserved audit and deactivation lifecycle fields remain mutable');
update private.benefit_company_aliases
set is_active=true,
    activated_at=pg_catalog.statement_timestamp(),
    deactivated_at=null
where alias_id='a8000000-0000-4000-8000-000000000001';
select ok((select is_active and audit @> '{"mutable_audit":true}'::jsonb and deactivated_at is null
           from private.benefit_company_aliases where alias_id='a8000000-0000-4000-8000-000000000001'),
  'reserved reactivation and activation timestamp lifecycle remain mutable');
update private.benefit_company_aliases
set display_alias='Independent Operator Alias Updated',normalized_alias='independent operator alias updated'
where alias_id='a8100000-0000-4000-8000-000000000003';
select is((select display_alias from private.benefit_company_aliases where alias_id='a8100000-0000-4000-8000-000000000003'),
          'Independent Operator Alias Updated',
  'structural immutability does not constrain unrelated operator aliases');
delete from private.benefit_company_aliases where alias_id='a8100000-0000-4000-8000-000000000003';
select is((select count(*) from private.benefit_company_aliases where alias_id='a8100000-0000-4000-8000-000000000003'),0::bigint,
  'unrelated operator aliases retain ordinary DELETE lifecycle');

-- A restoration collision must abort the company correction and retain a wholly
-- inactive deterministic seed, rather than exposing a split identity state.
update public.benefit_companies set display_name='다른 회사' where company_id='KR-CRN-1101111109134';
insert into private.benefit_company_aliases(alias_id,company_id,display_alias,normalized_alias,source,audit,is_active,activated_at)
values ('a8100000-0000-4000-8000-000000000004','KR-BIZ-9973100001','CJ ENM','cj enm','collision rollback fixture','{}',true,pg_catalog.clock_timestamp());
select throws_ok(
  $$update public.benefit_companies set display_name='(주)씨제이이엔엠' where company_id='KR-CRN-1101111109134'$$,
  '23505','company alias state conflict',
  'alias collision fails canonical restoration closed');
select is((select display_name from public.benefit_companies where company_id='KR-CRN-1101111109134'),'다른 회사',
  'failed restoration rolls back the authoritative company update');
select is((select count(*) from private.benefit_company_aliases where alias_id in (select alias_id from cj_seed_ids) and is_active),0::bigint,
  'failed restoration leaves no partially active deterministic aliases');
delete from private.benefit_company_aliases where alias_id='a8100000-0000-4000-8000-000000000004';
update public.benefit_companies set display_name='(주)씨제이이엔엠' where company_id='KR-CRN-1101111109134';
select is((select count(*) from private.benefit_company_aliases where alias_id in (select alias_id from cj_seed_ids) and is_active),3::bigint,
  'retry after collision removal restores all deterministic aliases exactly once');

-- Reserved rows cannot be removed and replaced by a foreign structural owner.
-- A drift/restoration cycle reuses the protected canonical row in place.
update public.benefit_companies set display_name='다른 회사' where company_id='KR-CRN-1101111109134';
select throws_ok(
  $$delete from private.benefit_company_aliases where alias_id='a8000000-0000-4000-8000-000000000003'$$,
  '23514','company alias ownership conflict',
  'inactive reserved row still rejects destructive deletion');
select throws_ok(
  $$insert into private.benefit_company_aliases(alias_id,company_id,display_alias,normalized_alias,source,audit,is_active,activated_at)
    values ('a8000000-0000-4000-8000-000000000003','KR-BIZ-9973100001','Foreign Ownership Clash','foreign ownership clash','foreign structural owner','{"foreign":true}',true,pg_catalog.clock_timestamp())$$,
  '23514','company alias ownership conflict',
  'foreign replacement under an inactive reserved ID is rejected');
select is((select company_id||':'||display_alias||':'||normalized_alias||':'||source
           from private.benefit_company_aliases where alias_id='a8000000-0000-4000-8000-000000000003'),
          'KR-CRN-1101111109134:씨제이 ENM:씨제이 enm:operator-reviewed-benefits-v1',
  'rejected reserved delete and foreign replacement preserve canonical structure');
update public.benefit_companies set display_name='(주)씨제이이엔엠' where company_id='KR-CRN-1101111109134';
select is((select count(*) from private.benefit_company_aliases where alias_id in (select alias_id from cj_seed_ids) and is_active),3::bigint,
  'restoration reactivates the same three protected deterministic IDs');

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

set local role anon;
select throws_like($$select * from private.benefit_company_aliases limit 1$$,'%permission denied%','anon cannot read aliases directly');
select throws_like($$select * from private.match_benefit_company_ids('CJ ENM')$$,'%permission denied%','anon cannot invoke the private matcher');
reset role;

select * from finish();
rollback;
