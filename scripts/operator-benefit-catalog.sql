WITH
names AS (
  SELECT ARRAY[
    'benefit_companies','benefit_operator_apply_receipts','benefit_operator_publication_events',
    'benefit_operator_publication_sources','benefit_operator_publications',
    'benefit_operator_review_batches','benefit_operator_reviewed_items'
  ]::text[] AS tables,
  ARRAY[
    'enforce_benefit_operator_publication_event','enforce_benefit_operator_publication_final_state',
    'enforce_benefit_operator_publication_review_binding','enforce_benefit_operator_publication_source',
    'is_operator_public_https_url','operator_apply_array_is_type','operator_apply_canonical_json',
    'operator_apply_exact_keys','operator_apply_fields_are_type','operator_apply_json_children',
    'reject_benefit_operator_ledger_change','reject_benefit_operator_publication_change',
    'reject_benefit_operator_reviewed_item_change','validate_benefit_operator_authority_timestamps',
    'validate_benefit_operator_publication_source_url','validate_operator_apply_raw_json',
    'valid_operator_limitation_codes'
  ]::text[] AS private_functions
),
relations AS (
 SELECT c.oid,n.nspname,c.relname,c.relkind,pg_get_userbyid(c.relowner) owner,c.relrowsecurity,c.relforcerowsecurity,
        c.relacl::text acl
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace,names x
 WHERE n.nspname='public' AND c.relname=ANY(x.tables) AND c.relkind IN ('r','p')
),
columns AS (
 SELECT r.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod) type,a.attnotnull,
        a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid,true) default_expression,
        col_description(r.oid,a.attnum) description
 FROM relations r JOIN pg_attribute a ON a.attrelid=r.oid
 LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
 WHERE a.attnum>0 AND NOT a.attisdropped
),
constraints AS (
 SELECT r.relname,c.conname,c.contype,c.condeferrable,c.condeferred,c.convalidated,
        pg_get_constraintdef(c.oid,true) definition
 FROM relations r JOIN pg_constraint c ON c.conrelid=r.oid
),
indexes AS (
 SELECT r.relname,i.relname index_name,pg_get_userbyid(i.relowner) owner,
        x.indisunique,x.indisprimary,x.indisexclusion,x.indimmediate,x.indisvalid,x.indisready,x.indislive,
        pg_get_indexdef(i.oid) definition,i.relacl::text acl
 FROM relations r JOIN pg_index x ON x.indrelid=r.oid JOIN pg_class i ON i.oid=x.indexrelid
),
triggers AS (
 SELECT r.relname,t.tgname,t.tgenabled,t.tgisinternal,t.tgtype,
        pn.nspname function_schema,p.proname function_name,pg_get_function_identity_arguments(p.oid) function_identity_arguments,
        pg_get_triggerdef(t.oid,true) definition
 FROM relations r JOIN pg_trigger t ON t.tgrelid=r.oid
 JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
 WHERE NOT t.tgisinternal
),
policies AS (
 SELECT r.relname,p.polname,p.polpermissive,p.polroles::text,p.polcmd,
        pg_get_expr(p.polqual,p.polrelid,true) using_expression,
        pg_get_expr(p.polwithcheck,p.polrelid,true) check_expression
 FROM relations r JOIN pg_policy p ON p.polrelid=r.oid
),
functions AS (
 SELECT p.oid,n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) identity_arguments,
        pg_get_userbyid(p.proowner) owner,l.lanname language,p.prokind,p.pronargs,p.pronargdefaults,
        pg_get_function_result(p.oid) result,p.provolatile,p.proparallel,p.prosecdef,p.proisstrict,p.proleakproof,
        p.proconfig,p.proacl::text acl,pg_get_functiondef(p.oid) definition
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang,names x
 WHERE (n.nspname='public' AND p.proname IN ('apply_operator_benefit_import_v1','apply_operator_benefit_import_v3'))
    OR (n.nspname='private' AND p.proname=ANY(x.private_functions))
),
extension_functions AS (
 SELECT p.oid::regprocedure::text regprocedure,n.nspname,p.proname,
        pg_get_function_identity_arguments(p.oid) identity_arguments,pg_get_function_result(p.oid) result,
        pg_get_userbyid(p.proowner) owner,l.lanname language,p.prokind,p.pronargs,p.pronargdefaults,
        p.prosrc internal_symbol,p.probin library,p.provolatile,p.proparallel,p.prosecdef,p.proisstrict,p.proleakproof,
        p.proconfig,p.proacl::text acl,pg_get_functiondef(p.oid) definition,
        e.extname extension_name,e.extversion extension_version,en.nspname extension_schema,
        pg_get_userbyid(e.extowner) extension_owner,d.deptype extension_dependency_type
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
 JOIN pg_depend d ON d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e'
 JOIN pg_extension e ON e.oid=d.refobjid JOIN pg_namespace en ON en.oid=e.extnamespace
 WHERE p.oid IN ('extensions.digest(bytea,text)'::regprocedure,'extensions.gen_random_uuid()'::regprocedure)
),
extensions AS (
 SELECT e.extname,e.extversion,n.nspname schema_name,pg_get_userbyid(e.extowner) owner,
        e.extrelocatable,e.extconfig::text config,e.extcondition::text condition
 FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='pgcrypto'
),
schemas AS (
 SELECT n.nspname,pg_get_userbyid(n.nspowner) owner,n.nspacl::text acl
 FROM pg_namespace n WHERE n.nspname IN ('public','private','extensions')
)
SELECT jsonb_build_object(
 'contract',jsonb_build_object(
   'migration_version','202611250001',
   'migration_count',(SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version IN ('202611250001','202611290001')),
   'task5_import_contract_sha256','185a9318fc5f4f1453370fae22f3afcf3f59fe229297968e95210c4ff0977a69',
   'task7_rpc','public.apply_operator_benefit_import_v1(p_request_key text, p_envelope text, p_import_batch_sha256 text, p_reviewed_items_sha256 text, p_operator_publications_sha256 text, p_operator_publication_sources_sha256 text)',
   'task11_v3_rpc','public.apply_operator_benefit_import_v3(p_request_key text, p_envelope text, p_import_batch_sha256 text, p_reviewed_items_sha256 text, p_operator_publications_sha256 text, p_operator_publication_sources_sha256 text)',
   'trusted_platform_boundary','immutable pg_catalog builtins supplied by the exact pinned PostgreSQL server only; every non-pg_catalog executable dependency is cataloged',
   'server_version',current_setting('server_version'),'server_version_num',current_setting('server_version_num'),
   'server_major',(current_setting('server_version_num')::integer/10000)
 ),
 'extensions',(SELECT jsonb_agg(to_jsonb(q) ORDER BY q.extname COLLATE "C") FROM extensions q),
 'extension_functions',(SELECT jsonb_agg(to_jsonb(q)-'oid' ORDER BY q.regprocedure COLLATE "C") FROM extension_functions q),
 'schemas',(SELECT jsonb_agg(to_jsonb(s) ORDER BY s.nspname COLLATE "C") FROM schemas s),
 'relations',(SELECT jsonb_agg(to_jsonb(q)-'oid' ORDER BY q.relname COLLATE "C") FROM relations q),
 'columns',(SELECT jsonb_agg(to_jsonb(q) ORDER BY q.relname COLLATE "C",q.attnum) FROM columns q),
 'constraints',(SELECT jsonb_agg(to_jsonb(q) ORDER BY q.relname COLLATE "C",q.conname COLLATE "C") FROM constraints q),
 'indexes',(SELECT jsonb_agg(to_jsonb(q) ORDER BY q.relname COLLATE "C",q.index_name COLLATE "C") FROM indexes q),
 'policies',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.relname COLLATE "C",q.polname COLLATE "C") FROM policies q),'[]'::jsonb),
 'triggers',(SELECT jsonb_agg(to_jsonb(q) ORDER BY q.relname COLLATE "C",q.tgname COLLATE "C") FROM triggers q),
 'functions',(SELECT jsonb_agg(to_jsonb(q)-'oid' ORDER BY q.nspname COLLATE "C",q.proname COLLATE "C",q.identity_arguments COLLATE "C") FROM functions q)
)::text;
