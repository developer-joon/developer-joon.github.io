begin;
select no_plan();

select has_table('public','benefit_operator_review_batches','operator review batches exist');
select has_table('public','benefit_operator_reviewed_items','immutable reviewed items exist');
select has_table('public','benefit_operator_publications','revisioned operator publications exist');
select has_table('public','benefit_operator_publication_sources','bounded public sources exist');
select has_table('public','benefit_operator_publication_events','append-only events exist');

insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance)
values
 ('KR-BIZ-9910000001','registered_business','Operator fixture','operator fixture',false,'operator-test','{}'),
 ('KR-BIZ-9910000002','registered_business','Other fixture','other fixture',false,'operator-test','{}');

insert into public.benefit_operator_review_batches(
  batch_id,import_schema_version,import_contract_version,import_contract_sha256,
  candidate_inventory_sha256,candidate_manifest_sha256,source_registry_input_sha256,
  decision_input_sha256,reviewer_receipt_sha256,review_inventory_sha256,reviewed_at
) values (
  '61000000-0000-0000-0000-000000000001','operator-benefit-import-v1','operator-benefit-public-import-v1',repeat('1',64),
  repeat('2',64),repeat('3',64),repeat('4',64),repeat('5',64),repeat('6',64),repeat('7',64),'2026-11-24T00:00:00Z'
);

insert into public.benefit_operator_reviewed_items(
  reviewed_item_id,batch_id,candidate_id,company_id,category_id,authority,currentness,limitation_codes,
  reviewed_candidate_digest,source_binding_digest,decision_digest
) values (
  '62000000-0000-0000-0000-000000000001','61000000-0000-0000-0000-000000000001','CANDIDATE-ONE','KR-BIZ-9910000001',
  'health','operator_reviewed','unknown',array['currentness_unknown'],repeat('8',64),repeat('9',64),repeat('a',64)
);

insert into public.benefit_operator_publications(
  publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,
  eligibility_text,condition_text,currentness,limitation_codes,revision,status,observed_at,reviewed_at
) values (
  '63000000-0000-0000-0000-000000000001','62000000-0000-0000-0000-000000000001','KR-BIZ-9910000001','CANDIDATE-ONE',
  'health','operator_reviewed','Health support','A public paraphrase',null,'Employees in the stated program','unknown',
  array['currentness_unknown'],1,'active','2026-11-22T00:00:00Z','2026-11-24T00:00:00Z'
);

insert into public.benefit_operator_publication_sources(
  publication_id,source_id,source_kind,title,url,observed_at,checked_at,source_record_digest
) values (
  '63000000-0000-0000-0000-000000000001','SRC-ONE','third_party_public','Public source',
  'https://example.com/benefit','2026-11-21T00:00:00Z','2026-11-23T00:00:00Z',repeat('b',64)
);
insert into public.benefit_operator_publication_events(
  event_id,publication_id,publication_revision,event_type,from_status,to_status,predecessor_publication_id,source_count,publication_digest,occurred_at
) values (
  '64000000-0000-0000-0000-000000000001','63000000-0000-0000-0000-000000000001',1,'approved',null,'active',null,1,repeat('c',64),'2026-11-24T00:00:01Z'
);
set constraints all immediate;
set constraints all deferred;

select ok((select bool_and(relrowsecurity) from pg_class where oid=any(array[
 'public.benefit_operator_review_batches'::regclass,'public.benefit_operator_reviewed_items'::regclass,
 'public.benefit_operator_publications'::regclass,'public.benefit_operator_publication_sources'::regclass,
 'public.benefit_operator_publication_events'::regclass])),'all operator authority tables enable RLS');
select ok((select bool_and(
 not has_table_privilege('public',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') and
 not has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') and
 not has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') and
 not has_table_privilege('service_role',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
 from pg_class where oid=any(array[
 'public.benefit_operator_review_batches'::regclass,'public.benefit_operator_reviewed_items'::regclass,
 'public.benefit_operator_publications'::regclass,'public.benefit_operator_publication_sources'::regclass,
 'public.benefit_operator_publication_events'::regclass])),'API roles have zero direct table privileges');
select is((select count(*) from pg_policies where schemaname='public' and tablename like 'benefit_operator_%'),0::bigint,'operator tables expose no RLS policies');
select ok(pg_get_functiondef('private.enforce_benefit_operator_publication_lineage()'::regprocedure) like '%pg_advisory_xact_lock%','active-lineage checks serialize cooperating writers');
select ok(pg_get_functiondef('private.enforce_benefit_operator_publication_source()'::regprocedure) ~ 'for update','source-count checks lock the publication before counting');
select ok(pg_get_functiondef('private.enforce_benefit_operator_publication_lineage()'::regprocedure) like '%transaction_isolation%','lineage writes fail closed outside READ COMMITTED');
select is((select count(*) from pg_constraint c
 join pg_attribute child on child.attrelid=c.conrelid and child.attnum=any(c.conkey)
 join pg_attribute parent on parent.attrelid=c.confrelid and parent.attnum=any(c.confkey)
 where c.conrelid='public.benefit_operator_publications'::regclass
   and c.confrelid='public.benefit_companies'::regclass and c.contype='f' and c.confdeltype='r'
   and child.attname='company_id' and parent.attname='company_id'),1::bigint,
 'publications have a direct company foreign key with ON DELETE RESTRICT');

select throws_ok($$insert into public.benefit_operator_reviewed_items(reviewed_item_id,batch_id,candidate_id,company_id,category_id,authority,currentness,limitation_codes,reviewed_candidate_digest,source_binding_digest,decision_digest)
 values ('62000000-0000-0000-0000-000000000010','61000000-0000-0000-0000-000000000001','BAD-AUTHORITY','KR-BIZ-9910000001','health','official_verified','unknown',array['currentness_unknown'],repeat('1',64),repeat('2',64),repeat('3',64))$$,'23514',null,'invalid authority is rejected');
select throws_ok($$insert into public.benefit_operator_reviewed_items(reviewed_item_id,batch_id,candidate_id,company_id,category_id,authority,currentness,limitation_codes,reviewed_candidate_digest,source_binding_digest,decision_digest)
 values ('62000000-0000-0000-0000-000000000011','61000000-0000-0000-0000-000000000001','BAD-CATEGORY','KR-BIZ-9910000001','other','operator_reviewed','unknown',array['currentness_unknown'],repeat('1',64),repeat('2',64),repeat('3',64))$$,'23514',null,'invalid category is rejected');
select throws_ok($$insert into public.benefit_operator_reviewed_items(reviewed_item_id,batch_id,candidate_id,company_id,category_id,authority,currentness,limitation_codes,reviewed_candidate_digest,source_binding_digest,decision_digest)
 values ('62000000-0000-0000-0000-000000000012','61000000-0000-0000-0000-000000000001','BAD-DIGEST','KR-BIZ-9910000001','health','operator_reviewed','unknown',array['currentness_unknown'],'ABC',repeat('2',64),repeat('3',64))$$,'23514',null,'noncanonical digest is rejected');
select throws_ok($$insert into public.benefit_operator_reviewed_items(reviewed_item_id,batch_id,candidate_id,company_id,category_id,authority,currentness,limitation_codes,reviewed_candidate_digest,source_binding_digest,decision_digest)
 values ('62000000-0000-0000-0000-000000000013','61000000-0000-0000-0000-000000000001','UNKNOWN-COMPANY','KR-BIZ-9999999999','health','operator_reviewed','unknown',array['currentness_unknown'],repeat('1',64),repeat('2',64),repeat('3',64))$$,'23503',null,'company binding uses the exact company foreign key');
select lives_ok($$insert into public.benefit_operator_reviewed_items(reviewed_item_id,batch_id,candidate_id,company_id,category_id,authority,currentness,limitation_codes,reviewed_candidate_digest,source_binding_digest,decision_digest)
 values ('62000000-0000-0000-0000-000000000014','61000000-0000-0000-0000-000000000001','3e2a060e-974b-5926-b35e-4794c62591d4','KR-BIZ-9910000001','health','operator_reviewed','unknown',array['currentness_unknown'],repeat('1',64),repeat('2',64),repeat('3',64))$$,'Task 5 lowercase UUID candidate identities are accepted verbatim');

select throws_ok($$insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000010','62000000-0000-0000-0000-000000000001','KR-BIZ-9910000001','CANDIDATE-ONE','health','operator_reviewed',' x','valid','unknown',array['currentness_unknown'],2,'withdrawn','2026-11-24')$$,'23514',null,'untrimmed public text is rejected');
select throws_ok($$insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000011','62000000-0000-0000-0000-000000000001','KR-BIZ-9910000001','CANDIDATE-ONE','health','operator_reviewed',repeat('😀',201),'valid','unknown',array['currentness_unknown'],2,'withdrawn','2026-11-24')$$,'23514',null,'title scalar and UTF-8 byte bounds are enforced');
select throws_ok($$insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000012','62000000-0000-0000-0000-000000000001','KR-BIZ-9910000001','CANDIDATE-ONE','health','operator_reviewed','valid',repeat('😀',5001),'unknown',array['currentness_unknown'],2,'withdrawn','2026-11-24')$$,'23514',null,'description bounds are enforced');
select throws_ok($$insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,eligibility_text,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000013','62000000-0000-0000-0000-000000000001','KR-BIZ-9910000001','CANDIDATE-ONE','health','operator_reviewed','valid','valid','', 'unknown',array['currentness_unknown'],2,'withdrawn','2026-11-24')$$,'23514',null,'empty nullable text is rejected');
select throws_ok($$insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000014','62000000-0000-0000-0000-000000000001','KR-BIZ-9910000001','CANDIDATE-ONE','health','operator_reviewed','valid','valid','unknown',array['historical','currentness_unknown'],2,'withdrawn','2026-11-24')$$,'23514',null,'currentness and limitations must agree');
select throws_ok($$insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000015','62000000-0000-0000-0000-000000000001','KR-BIZ-9910000001','CANDIDATE-ONE','health','operator_reviewed','valid','valid','unknown',array['bounded_scope','currentness_unknown'],2,'withdrawn','2026-11-24')$$,'23514',null,'limitation enum order is enforced');
select throws_ok($$insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000016','62000000-0000-0000-0000-000000000001','KR-BIZ-9910000001','CANDIDATE-ONE','health','operator_reviewed','valid','valid','unknown',array['currentness_unknown','currentness_unknown'],2,'withdrawn','2026-11-24')$$,'23514',null,'duplicate limitations are rejected');

select throws_ok($$insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000001',repeat('😀',201),'third_party_public','source','https://example.com/id-bound','2026-11-23',repeat('d',64))$$,'23514',null,'source id scalar and UTF-8 bounds are enforced');
select throws_ok($$insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000001','SRC-TITLE-BOUND','third_party_public',repeat('😀',301),'https://example.com/title-bound','2026-11-23',repeat('d',64))$$,'23514',null,'source title scalar and UTF-8 bounds are enforced');
select throws_ok($$insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000001','SRC-BAD','private','source','https://example.com', '2026-11-23',repeat('d',64))$$,'23514',null,'invalid source kind is rejected');
select throws_ok($$insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000001','SRC-CREDENTIAL','third_party_public','source','https://user:pass@example.com/x','2026-11-23',repeat('d',64))$$,'23514',null,'credential-bearing source URL is rejected');
select throws_ok($$insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000001','SRC-ENCODED-CREDENTIAL','third_party_public','source','https://example.com/x?%74oken=value','2026-11-23',repeat('d',64))$$,'23514',null,'encoded credential query keys are rejected');
select throws_ok($$insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000001','SRC-SIGNED-CREDENTIAL','third_party_public','source','https://example.com/x?X-Amz-Credential=value&X-Amz-Signature=value','2026-11-23',repeat('d',64))$$,'23514',null,'signed credential URLs are rejected');
select throws_ok($$insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000001','SRC-HTTP','third_party_public','source','http://example.com/x','2026-11-23',repeat('d',64))$$,'23514',null,'non-HTTPS source URL is rejected');

select is((with invalid_url(url) as (values
 ('https://benefits.local/path'),('https://benefits.internal/path'),('https://benefits.test/path'),
 ('https://benefits.invalid/path'),('https://localhost/path'),('https://127.0.0.1/path'),
 ('https://example.com:/path'),('https://example.com:0/path'),('https://example.com:65536/path'),
 ('https://example.com:+443/path'),('https://example.com:abc/path'),('https://example.com:443:444/path'),
 ('https://user@example.com/path'),('https://user:pass@example.com/path'),('https://user%40example.com/path'),
 ('https:\\example.com/path'),('https://example.com/path?ok=1;token=credential-sentinel'),
 ('https://example.com/path?foo[token]=credential-sentinel'),
 ('https://example.com/path?foo%5Btoken%5D=credential-sentinel'),
 ('https://example.com/path?%74oken=credential-sentinel'),
 ('https://example.com/path?api_key=credential-sentinel'),
 ('https://example.com/path?client-secret=credential-sentinel'),
 ('https://example.com/path?authorization=credential-sentinel'),
 ('https://example.com/path?ok=%23credential-sentinel'),
 ('https://example.com/path?'),('https://-bad.example/path'),('https://bad-.example/path')
) select count(*) from invalid_url where private.is_operator_public_https_url(url)),0::bigint,
'the shared public-source URL policy rejects reserved hosts, malformed authorities, alternate separators, and credential keys');
select is((with valid_url(url) as (values
 ('https://www.moel.go.kr/policy/policyinfo/view.do?bbs_seq=20261124001'),
 ('https://careers.example.co.kr/benefits'),
 ('https://www.example.com:443/jobs/benefits?lang=ko&view=summary'),
 ('https://123company.example/public-program?category=health')
) select count(*) from valid_url where private.is_operator_public_https_url(url)),4::bigint,
'realistic credential-free public HTTPS URLs remain valid');

create temporary table operator_url_diagnostics(message text,detail text,hint text,context text) on commit drop;
create function pg_temp.capture_operator_url_error(p_url text) returns void language plpgsql as $capture$
declare v_message text; v_detail text; v_hint text; v_context text;
begin
  begin
    insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
    values ('63000000-0000-0000-0000-000000000001','SRC-DIAGNOSTIC','third_party_public','source',p_url,'2026-11-23',repeat('d',64));
  exception when others then
    get stacked diagnostics v_message=message_text,v_detail=pg_exception_detail,v_hint=pg_exception_hint,v_context=pg_exception_context;
    insert into operator_url_diagnostics values(v_message,v_detail,v_hint,v_context);
  end;
end $capture$;
select pg_temp.capture_operator_url_error('https://example.com/path?token=credential-sentinel-7f3a');
select is((select count(*) from operator_url_diagnostics),1::bigint,'unsafe URL raises a database exception');
select is((select message from operator_url_diagnostics),'invalid operator publication source URL','unsafe URL uses a stable content-free error');
select is((select coalesce(detail,'')||coalesce(hint,'')||coalesce(context,'')||coalesce(message,'') from operator_url_diagnostics) !~* '(credential-sentinel-7f3a|token=)',true,
'unsafe URL exception diagnostics do not expose rejected credential material');
select throws_ok($$insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,observed_at,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000001','SRC-LATE','third_party_public','source','https://example.com/late','2026-11-24','2026-11-23',repeat('d',64))$$,'23514',null,'source observation cannot follow its check');
select throws_ok($$insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000001','SRC-AFTER-REVIEW','third_party_public','source','https://example.com/after','2026-11-25',repeat('d',64))$$,'23514',null,'source check cannot follow publication review');
select throws_ok($$insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 select '63000000-0000-0000-0000-000000000001','SRC-'||n,'third_party_public','source '||n,'https://example.com/'||n,'2026-11-23',repeat('d',64) from generate_series(2,9)n$$,'23514','operator publication sources are sealed at the approved count','a ninth source is rejected before aggregation');
select throws_ok($$insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000001','SRC-LATE-APPEND','third_party_public','source','https://example.com/late-append','2026-11-23',repeat('d',64))$$,'23514','operator publication sources are sealed at the approved count','sources cannot be appended after publication approval');

select throws_ok($lineage$do $do$ begin
 insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,predecessor_publication_id,reviewed_at)
 values ('63000000-0000-0000-0000-000000000020','62000000-0000-0000-0000-000000000001','KR-BIZ-9910000001','CANDIDATE-ONE','health','operator_reviewed','second active','valid','unknown',array['currentness_unknown'],2,'active','63000000-0000-0000-0000-000000000001','2026-11-24');
 set constraints all immediate;
end $do$$lineage$,'23514','operator publication lineage may have at most one active revision','multiple active revisions are rejected at the deferred boundary');
select throws_ok($lineage$do $do$ begin
 insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,predecessor_publication_id,reviewed_at)
 values ('63000000-0000-0000-0000-000000000022','62000000-0000-0000-0000-000000000001','KR-BIZ-9910000001','CANDIDATE-ONE','health','operator_reviewed','missing source','valid','unknown',array['currentness_unknown'],2,'withdrawn','63000000-0000-0000-0000-000000000001','2026-11-24');
 update public.benefit_operator_publications set status='superseded' where publication_id='63000000-0000-0000-0000-000000000001';
 set constraints all immediate;
end $do$$lineage$,'23514','operator publication must have between one and eight sources','a committed revision without a public source is rejected');
select throws_ok($$insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,predecessor_publication_id,reviewed_at)
 values ('63000000-0000-0000-0000-000000000023','62000000-0000-0000-0000-000000000001','KR-BIZ-9910000001','CANDIDATE-ONE','health','operator_reviewed','binding mismatch','valid','unknown',array['currentness_unknown','bounded_scope'],2,'withdrawn','63000000-0000-0000-0000-000000000001','2026-11-24')$$,'23514','operator publication does not match its reviewed item','publication limitations remain bound to the immutable review');

insert into public.benefit_operator_reviewed_items(reviewed_item_id,batch_id,candidate_id,company_id,category_id,authority,currentness,limitation_codes,reviewed_candidate_digest,source_binding_digest,decision_digest)
values ('62000000-0000-0000-0000-000000000002','61000000-0000-0000-0000-000000000001','CANDIDATE-TWO','KR-BIZ-9910000002','leave','official_source_reviewed','current','{}',repeat('d',64),repeat('e',64),repeat('f',64));
insert into public.benefit_operator_reviewed_items(reviewed_item_id,batch_id,candidate_id,company_id,category_id,authority,currentness,limitation_codes,reviewed_candidate_digest,source_binding_digest,decision_digest) values
 ('62000000-0000-0000-0000-000000000003','61000000-0000-0000-0000-000000000001','CANDIDATE-THREE','KR-BIZ-9910000002','leave','official_source_reviewed','current','{}',repeat('1',64),repeat('2',64),repeat('3',64)),
 ('62000000-0000-0000-0000-000000000004','61000000-0000-0000-0000-000000000001','CANDIDATE-FOUR','KR-BIZ-9910000002','leave','official_source_reviewed','current','{}',repeat('1',64),repeat('2',64),repeat('4',64)),
 ('62000000-0000-0000-0000-000000000005','61000000-0000-0000-0000-000000000001','CANDIDATE-FIVE','KR-BIZ-9910000002','leave','official_source_reviewed','current','{}',repeat('1',64),repeat('2',64),repeat('5',64)),
 ('62000000-0000-0000-0000-000000000006','61000000-0000-0000-0000-000000000001','CANDIDATE-SIX','KR-BIZ-9910000002','leave','official_source_reviewed','current','{}',repeat('1',64),repeat('2',64),repeat('6',64)),
 ('62000000-0000-0000-0000-000000000007','61000000-0000-0000-0000-000000000001','CANDIDATE-SEVEN','KR-BIZ-9910000002','leave','official_source_reviewed','current','{}',repeat('1',64),repeat('2',64),repeat('7',64)),
 ('62000000-0000-0000-0000-000000000008','61000000-0000-0000-0000-000000000001','CANDIDATE-EIGHT','KR-BIZ-9910000001','health','operator_reviewed','unknown',array['currentness_unknown'],repeat('1',64),repeat('2',64),repeat('8',64));

select throws_ok($matrix$do $do$ begin
 insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000030','62000000-0000-0000-0000-000000000002','KR-BIZ-9910000002','CANDIDATE-TWO','leave','official_source_reviewed','official mismatch','valid','current','{}',1,'active','2026-11-24');
 insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000030','SRC-WRONG-OFFICIAL','third_party_public','source','https://example.com/wrong-official','2026-11-23',repeat('1',64));
 set constraints all immediate;
end $do$$matrix$,'23514','operator publication source kind does not match authority','official-source authority rejects third-party sources at the deferred boundary');

select throws_ok($matrix$do $do$ begin
 insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000031','62000000-0000-0000-0000-000000000008','KR-BIZ-9910000001','CANDIDATE-EIGHT','health','operator_reviewed','operator mismatch','valid','unknown',array['currentness_unknown'],1,'active','2026-11-24');
 insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000031','SRC-WRONG-OPERATOR','company_owned','source','https://example.com/wrong-operator','2026-11-23',repeat('1',64));
 set constraints all immediate;
end $do$$matrix$,'23514','operator publication source kind does not match authority','operator-reviewed authority rejects company-owned sources at the deferred boundary');

select throws_ok($matrix$do $do$ begin
 insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000032','62000000-0000-0000-0000-000000000002','KR-BIZ-9910000002','CANDIDATE-TWO','leave','official_source_reviewed','mixed mismatch','valid','current','{}',1,'active','2026-11-24');
 insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest) values
 ('63000000-0000-0000-0000-000000000032','SRC-COMPANY','company_owned','company','https://company.example/benefits','2026-11-23',repeat('1',64)),
 ('63000000-0000-0000-0000-000000000032','SRC-MIXED','third_party_public','third party','https://thirdparty.example/article','2026-11-23',repeat('2',64));
 set constraints all immediate;
end $do$$matrix$,'23514','operator publication source kind does not match authority','a mixed multi-source set cannot bypass the authority matrix');

select throws_ok($seal$do $do$ begin
 insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000033','62000000-0000-0000-0000-000000000002','KR-BIZ-9910000002','CANDIDATE-TWO','leave','official_source_reviewed','unsealed','valid','current','{}',1,'active','2026-11-24');
 insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000033','SRC-UNSEALED','company_owned','source','https://company.example/unsealed','2026-11-23',repeat('1',64));
 set constraints all immediate;
end $do$$seal$,'23514','operator publication requires one matching approval event','a publication with sources but no authoritative sealing event cannot commit');

select lives_ok($seal$do $do$ begin
 set constraints all deferred;
 insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000034','62000000-0000-0000-0000-000000000003','KR-BIZ-9910000002','CANDIDATE-THREE','leave','official_source_reviewed','source first','valid','current','{}',1,'active','2026-11-24');
 insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000034','SRC-SOURCE-FIRST','public_agency','source','https://www.moel.go.kr/source-first','2026-11-23',repeat('1',64));
 insert into public.benefit_operator_publication_events(event_id,publication_id,publication_revision,event_type,from_status,to_status,predecessor_publication_id,source_count,publication_digest,occurred_at)
 values ('64000000-0000-0000-0000-000000000034','63000000-0000-0000-0000-000000000034',1,'approved',null,'active',null,1,repeat('3',64),'2026-11-24T00:00:01Z');
 set constraints all immediate;
 set constraints all deferred;
end $do$$seal$,'source-before-event insertion can atomically seal a publication');

select lives_ok($seal$do $do$ begin
 set constraints all deferred;
 insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000035','62000000-0000-0000-0000-000000000004','KR-BIZ-9910000002','CANDIDATE-FOUR','leave','official_source_reviewed','event first','valid','current','{}',1,'active','2026-11-24');
 insert into public.benefit_operator_publication_events(event_id,publication_id,publication_revision,event_type,from_status,to_status,predecessor_publication_id,source_count,publication_digest,occurred_at)
 values ('64000000-0000-0000-0000-000000000035','63000000-0000-0000-0000-000000000035',1,'approved',null,'active',null,1,repeat('3',64),'2026-11-24T00:00:01Z');
 insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000035','SRC-EVENT-FIRST','company_owned','source','https://company.example/event-first','2026-11-23',repeat('1',64));
 set constraints all immediate;
 set constraints all deferred;
end $do$$seal$,'event-before-source insertion can atomically seal a publication');

select throws_ok($seal$do $do$ begin
 insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000036','62000000-0000-0000-0000-000000000005','KR-BIZ-9910000002','CANDIDATE-FIVE','leave','official_source_reviewed','count mismatch','valid','current','{}',1,'active','2026-11-24');
 insert into public.benefit_operator_publication_events(event_id,publication_id,publication_revision,event_type,from_status,to_status,predecessor_publication_id,source_count,publication_digest,occurred_at)
 values ('64000000-0000-0000-0000-000000000036','63000000-0000-0000-0000-000000000036',1,'approved',null,'active',null,2,repeat('3',64),'2026-11-24T00:00:01Z');
 insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000036','SRC-ONLY-ONE','company_owned','source','https://company.example/only-one','2026-11-23',repeat('1',64));
 set constraints all immediate;
end $do$$seal$,'23514','operator publication source count does not match approval event','the approval event seals the exact final source count');

select throws_ok($$insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000035','SRC-AFTER-SEAL','company_owned','source','https://company.example/after-seal','2026-11-23',repeat('4',64))$$,
'23514','operator publication sources are sealed at the approved count','a source cannot be appended after successful final validation');

select lives_ok($seal$do $do$ begin
 set constraints all deferred;
 insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,reviewed_at)
 values ('63000000-0000-0000-0000-000000000037','62000000-0000-0000-0000-000000000006','KR-BIZ-9910000002','CANDIDATE-SIX','leave','official_source_reviewed','eight sources','valid','current','{}',1,'active','2026-11-24');
 insert into public.benefit_operator_publication_events(event_id,publication_id,publication_revision,event_type,from_status,to_status,predecessor_publication_id,source_count,publication_digest,occurred_at)
 values ('64000000-0000-0000-0000-000000000037','63000000-0000-0000-0000-000000000037',1,'approved',null,'active',null,8,repeat('3',64),'2026-11-24T00:00:01Z');
 insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 select '63000000-0000-0000-0000-000000000037','SRC-EIGHT-'||n,'public_agency','source '||n,'https://www.moel.go.kr/eight/'||n,'2026-11-23',repeat('4',64) from generate_series(1,8)n;
 set constraints all immediate;
 set constraints all deferred;
end $do$$seal$,'the exact upper bound of eight sources can be sealed');
select throws_ok($lineage$do $do$ begin
 insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,predecessor_publication_id,reviewed_at)
 values ('63000000-0000-0000-0000-000000000021','62000000-0000-0000-0000-000000000002','KR-BIZ-9910000002','CANDIDATE-TWO','leave','official_source_reviewed','cross lineage','valid','current','{}',2,'withdrawn','63000000-0000-0000-0000-000000000001','2026-11-24');
 set constraints all immediate;
end $do$$lineage$,'23514','operator publication predecessor must match company and candidate','cross-lineage predecessor is rejected');
select throws_ok($lineage$do $do$ begin
 update public.benefit_operator_publications set status='superseded' where publication_id='63000000-0000-0000-0000-000000000001';
 insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,predecessor_publication_id,reviewed_at)
 values ('63000000-0000-0000-0000-000000000024','62000000-0000-0000-0000-000000000001','KR-BIZ-9910000001','CANDIDATE-ONE','health','operator_reviewed','revision two','valid','unknown',array['currentness_unknown'],2,'active','63000000-0000-0000-0000-000000000001','2026-11-24');
 insert into public.benefit_operator_publication_sources(publication_id,source_id,source_kind,title,url,checked_at,source_record_digest)
 values ('63000000-0000-0000-0000-000000000024','SRC-REVISION-TWO','third_party_public','source','https://example.com/revision-two','2026-11-23',repeat('d',64));
 insert into public.benefit_operator_publication_events(event_id,publication_id,publication_revision,event_type,from_status,to_status,predecessor_publication_id,source_count,publication_digest,occurred_at)
 values ('64000000-0000-0000-0000-000000000024','63000000-0000-0000-0000-000000000024',2,'replaced',null,'active','63000000-0000-0000-0000-000000000001',1,repeat('d',64),'2026-11-24T00:00:01Z');
 insert into public.benefit_operator_publications(publication_id,reviewed_item_id,company_id,candidate_id,category_id,authority,title,description,currentness,limitation_codes,revision,status,predecessor_publication_id,reviewed_at)
 values ('63000000-0000-0000-0000-000000000025','62000000-0000-0000-0000-000000000001','KR-BIZ-9910000001','CANDIDATE-ONE','health','operator_reviewed','branch','valid','unknown',array['currentness_unknown'],3,'withdrawn','63000000-0000-0000-0000-000000000001','2026-11-24');
 set constraints all immediate;
end $do$$lineage$,'23514','operator publication predecessor must be the adjacent revision','lineage cannot branch from an obsolete predecessor');

select throws_ok($$update public.benefit_operator_reviewed_items set reviewed_candidate_digest=repeat('0',64) where reviewed_item_id='62000000-0000-0000-0000-000000000001'$$,'23514','operator reviewed items are immutable','candidate digest binding is immutable');
select throws_ok($$update public.benefit_operator_reviewed_items set candidate_id='OTHER' where reviewed_item_id='62000000-0000-0000-0000-000000000001'$$,'23514','operator reviewed items are immutable','candidate identity is immutable');
select throws_ok($$update public.benefit_operator_publications set title='tampered' where publication_id='63000000-0000-0000-0000-000000000001'$$,'23514','operator publication reviewed fields are immutable','public reviewed fields are immutable');
select throws_ok($$update public.benefit_operator_publications set company_id='KR-BIZ-9910000002' where publication_id='63000000-0000-0000-0000-000000000001'$$,'23514','operator publication reviewed fields are immutable','publication company binding is immutable');
select lives_ok($$update public.benefit_operator_publications set status='withdrawn' where publication_id='63000000-0000-0000-0000-000000000001'$$,'Task 7 can later perform a controlled status transition');
select throws_ok($$delete from public.benefit_operator_review_batches where batch_id='61000000-0000-0000-0000-000000000001'$$,'23514','operator authority ledgers are append-only','batch delete is rejected');
select throws_ok($$delete from public.benefit_operator_reviewed_items where reviewed_item_id='62000000-0000-0000-0000-000000000001'$$,'23514','operator authority ledgers are append-only','item delete is rejected');
select throws_ok($$update public.benefit_operator_publication_sources set title='tampered' where publication_id='63000000-0000-0000-0000-000000000001'$$,'23514','operator authority ledgers are append-only','source update is rejected');
select throws_ok($$delete from public.benefit_operator_publication_sources where publication_id='63000000-0000-0000-0000-000000000001'$$,'23514','operator authority ledgers are append-only','source delete is rejected');
select throws_ok($$delete from public.benefit_operator_publication_events where event_id='64000000-0000-0000-0000-000000000001'$$,'23514','operator authority ledgers are append-only','event delete is rejected');
select throws_ok($$truncate public.benefit_operator_publication_events$$,'23514','operator authority ledgers are append-only','event truncate is rejected');
select throws_ok($$truncate public.benefit_operator_publication_sources$$,'23514','operator authority ledgers are append-only','source truncate is rejected');

select is((select count(*) from information_schema.columns where table_schema='public' and table_name like 'benefit_operator_%' and
 lower(column_name) ~ '(quote|body|statement|private.*path|private.*origin|business.*number|reviewer.*narrative|candidate.*bytes|source.*url.*digest)'),0::bigint,
 'schemas retain no statements, quotes, bodies, private paths/origins, business numbers, reviewer narratives, candidate bytes, or URL digests');
select ok((select pg_get_functiondef(p.oid) not like '%quote%' and pg_get_functiondef(p.oid) not like '%body%' and pg_get_functiondef(p.oid) not like '%private path%'
 from pg_proc p where p.pronamespace='private'::regnamespace and p.proname='reject_benefit_operator_ledger_change'),
 'stable ledger errors contain no retained content');
select is((select count(*) from information_schema.columns where table_schema='public' and table_name='benefit_operator_publication_events' and data_type in ('json','jsonb')),0::bigint,'events have no unbounded payload projection');

select * from finish();
rollback;
