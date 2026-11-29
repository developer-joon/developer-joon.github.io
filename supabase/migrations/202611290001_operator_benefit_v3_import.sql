-- Privileged local-only adapter for the evidence-authority v3 transit envelope.
create function public.apply_operator_benefit_import_v3(
 p_request_key text,p_envelope text,p_import_batch_sha256 text,p_reviewed_items_sha256 text,
 p_operator_publications_sha256 text,p_operator_publication_sources_sha256 text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v jsonb; b jsonb; bindings jsonb; projection jsonb; items jsonb; pubs jsonb; sources jsonb; transitions jsonb;
 v1_batch jsonb; v1_items jsonb; v1_pubs jsonb; v1_sources jsonb; v1 jsonb; n integer;
 c_private constant text[]:=array['candidate_inventory_sha256','decision_digest','decision_input_sha256','evidence_authority_package_sha256','evidence_authority_row_sha256','import_schema_version','priority_registry_sha256','priority_selection_sha256','producer_id','review_inventory_sha256','reviewed_at','reviewed_candidate_digest','reviewer_id','reviewer_receipt_sha256','source_binding_digest','source_registry_input_sha256'];
begin
 v:=private.validate_operator_apply_raw_json(p_envelope);
 if not private.operator_apply_exact_keys(v,array['action','authority_projection','batch_id','bundle','private_bindings','schema_version','transitions'])
    or v->>'schema_version'<>'operator-benefit-apply-envelope-v3' or v->>'action'<>'approve'
    or jsonb_typeof(v->'bundle')<>'object' or jsonb_typeof(v->'private_bindings')<>'array'
    or jsonb_typeof(v->'authority_projection')<>'array' or jsonb_typeof(v->'transitions')<>'array' then raise exception 'operator v3 apply payload shape invalid' using errcode='22023'; end if;
 b:=v->'bundle'; bindings:=v->'private_bindings'; projection:=v->'authority_projection'; transitions:=v->'transitions';
 if not private.operator_apply_exact_keys(b,array['import_batch','operator_publication_sources','operator_publications','reviewed_items']) then raise exception 'operator v3 apply payload shape invalid' using errcode='22023'; end if;
 items:=b->'reviewed_items';pubs:=b->'operator_publications';sources:=b->'operator_publication_sources';n:=jsonb_array_length(items);
 if n not between 1 and 1000 or jsonb_array_length(bindings)<>n or jsonb_array_length(projection)<>n or jsonb_array_length(pubs)<>n or jsonb_array_length(transitions)<>n then raise exception 'operator v3 apply cardinality invalid' using errcode='22023'; end if;
 if encode(extensions.digest(convert_to(private.operator_apply_canonical_json(b->'import_batch')||chr(10),'utf8'),'sha256'),'hex')<>p_import_batch_sha256
    or encode(extensions.digest(convert_to((select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) from jsonb_array_elements(items) with ordinality),'utf8'),'sha256'),'hex')<>p_reviewed_items_sha256
    or encode(extensions.digest(convert_to((select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) from jsonb_array_elements(pubs) with ordinality),'utf8'),'sha256'),'hex')<>p_operator_publications_sha256
    or encode(extensions.digest(convert_to((select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) from jsonb_array_elements(sources) with ordinality),'utf8'),'sha256'),'hex')<>p_operator_publication_sources_sha256 then raise exception 'operator v3 artifact digest mismatch' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(bindings) x where not private.operator_apply_exact_keys(x,c_private)
      or x->>'priority_selection_sha256'!~'^[0-9a-f]{64}$' or x->>'priority_registry_sha256'!~'^[0-9a-f]{64}$'
      or x->>'evidence_authority_package_sha256'!~'^[0-9a-f]{64}$' or x->>'evidence_authority_row_sha256'!~'^[0-9a-f]{64}$'
      or x->>'producer_id'=x->>'reviewer_id' or x->>'import_schema_version'<>'operator-benefit-public-import-v1')
    or (select count(distinct x->>'priority_selection_sha256') from jsonb_array_elements(bindings)x)<>1
    or (select count(distinct x->>'priority_registry_sha256') from jsonb_array_elements(bindings)x)<>1
    or (select count(distinct x->>'evidence_authority_row_sha256') from jsonb_array_elements(bindings)x)<>n
    or exists(select 1 from jsonb_array_elements(items) with ordinality i
              join jsonb_array_elements(pubs) with ordinality p using(ordinality)
              join jsonb_array_elements(transitions) with ordinality t using(ordinality)
              join jsonb_array_elements(bindings) with ordinality x using(ordinality)
              join jsonb_array_elements(projection) with ordinality pr using(ordinality)
              where i.value->>'candidate_id' is null
                 or i.value->>'candidate_id'<>p.value->>'candidate_id'
                 or i.value->>'candidate_id'<>t.value->>'candidate_id'
                 or not private.operator_apply_exact_keys(pr.value,array['authority_row','candidate_id','evidence_authority_package_sha256','evidence_authority_row_sha256','ledger_entry','package_descriptor','priority_registry_sha256','priority_selection_sha256','registry_row','source_record'])
                 or pr.value->>'candidate_id'<>i.value->>'candidate_id'
                 or jsonb_build_object('priority_selection_sha256',pr.value->>'priority_selection_sha256','priority_registry_sha256',pr.value->>'priority_registry_sha256','evidence_authority_package_sha256',pr.value->>'evidence_authority_package_sha256','evidence_authority_row_sha256',pr.value->>'evidence_authority_row_sha256')<>jsonb_build_object('priority_selection_sha256',x.value->>'priority_selection_sha256','priority_registry_sha256',x.value->>'priority_registry_sha256','evidence_authority_package_sha256',x.value->>'evidence_authority_package_sha256','evidence_authority_row_sha256',x.value->>'evidence_authority_row_sha256')
                 or not private.operator_apply_exact_keys(pr.value->'ledger_entry',array['binding_id','evidence_authority_row_sha256'])
                 or not private.operator_apply_exact_keys(pr.value->'package_descriptor',array['authority_row_ledger_sha256','package_sha256','shard_id'])
                 or not private.operator_apply_exact_keys(pr.value->'registry_row',array['binding_id','checked_at','company_id','ownership_scope','quote_publication_allowed','rights_status','source_kind'])
                 or not private.operator_apply_exact_keys(pr.value->'source_record',array['checked_at','company_id','ownership_scope','record_digest','rights_status','source_binding_id','source_kind','url'])
                 or not private.operator_apply_exact_keys(pr.value->'authority_row',array['acquisition_manifest_sha256','adjudicator_id','binding_id','binding_sha256','blocked_occurrence_count','body_integrity_review','canonical_locator_sha256','check_time_review','checked_at','company_id','duplicate_occurrence_count','entity_review','evidence_record_sha256','extraction_sha256','extraction_version','flag_occurrence_counts','flags','observer_id','priority_selection_sha256','quote_publication_allowed','reason_codes','response_sha256','retained_span_entailment','retention_policy_sha256','review_status','rights_evidence_sha256','rights_review','selection_row_sha256','snapshot_permission','snapshot_sha256','source_kind_review','source_url_sha256','spans','transport_receipt_sha256'])
                 or pr.value->'registry_row'->>'binding_id'<>pr.value->'authority_row'->>'binding_id'
                 or pr.value->'registry_row'->>'binding_id'<>pr.value->'ledger_entry'->>'binding_id'
                 or pr.value->'registry_row'->>'company_id'<>p.value->>'company_id'
                 or pr.value->'registry_row'->>'source_kind'<>pr.value->'source_record'->>'source_kind'
                 or pr.value->'registry_row'->>'ownership_scope'<>pr.value->'source_record'->>'ownership_scope'
                 or pr.value->'registry_row'->>'rights_status'<>pr.value->'source_record'->>'rights_status'
                 or pr.value->'registry_row'->>'checked_at'<>pr.value->'source_record'->>'checked_at'
                 or pr.value->'registry_row'->'quote_publication_allowed'<>'false'::jsonb
                 or pr.value->'ledger_entry'->>'evidence_authority_row_sha256'<>x.value->>'evidence_authority_row_sha256'
                 or pr.value->'authority_row'->>'priority_selection_sha256'<>x.value->>'priority_selection_sha256'
                 or pr.value->'authority_row'->>'company_id'<>p.value->>'company_id'
                 or encode(extensions.digest(convert_to(private.operator_apply_canonical_json(pr.value->'authority_row'),'utf8'),'sha256'),'hex')<>x.value->>'evidence_authority_row_sha256'
                 or pr.value->'package_descriptor'->>'package_sha256'<>x.value->>'evidence_authority_package_sha256'
                 or pr.value->'package_descriptor'->>'authority_row_ledger_sha256'!~'^[0-9a-f]{64}$'
                 or pr.value->'package_descriptor'->>'shard_id'!~'^(0[0-9])$')
    or exists(select 1 from jsonb_array_elements(sources) s
              where not exists(select 1 from jsonb_array_elements(pubs) p where p->>'candidate_id'=s->>'candidate_id'))
    or exists(select 1 from jsonb_array_elements(pubs) p
              where not exists(select 1 from jsonb_array_elements(sources) s where s->>'candidate_id'=p->>'candidate_id'))
    or (select count(distinct value->>'candidate_id') from jsonb_array_elements(items))<>n
    or (select count(distinct value->'registry_row'->>'binding_id') from jsonb_array_elements(projection))<>n
    or exists(select 1 from jsonb_array_elements(projection) pr
              where not exists(select 1 from jsonb_array_elements(sources) s
                where s->>'candidate_id'=pr->>'candidate_id'
                  and s->>'source_id'=pr->'source_record'->>'source_binding_id'
                  and s->>'record_digest'=pr->'source_record'->>'record_digest'
                  and s->>'url'=pr->'source_record'->>'url'))
 then raise exception 'operator v3 authority closure invalid' using errcode='22023'; end if;
 select jsonb_agg(i.value||(x.value-array['priority_selection_sha256','priority_registry_sha256','evidence_authority_package_sha256','evidence_authority_row_sha256'])||jsonb_build_object('import_schema_version','operator-benefit-import-v1') order by i.ordinality)
 into v1_items from jsonb_array_elements(items) with ordinality i join jsonb_array_elements(bindings) with ordinality x using(ordinality);
 select jsonb_agg(p.value||(x.value-array['priority_selection_sha256','priority_registry_sha256','evidence_authority_package_sha256','evidence_authority_row_sha256'])||jsonb_build_object('import_schema_version','operator-benefit-import-v1') order by p.ordinality)
 into v1_pubs from jsonb_array_elements(pubs) with ordinality p join jsonb_array_elements(bindings) with ordinality x using(ordinality);
 select jsonb_agg(s.value||(select (x.value-array['priority_selection_sha256','priority_registry_sha256','evidence_authority_package_sha256','evidence_authority_row_sha256'])||jsonb_build_object('import_schema_version','operator-benefit-import-v1') from jsonb_array_elements(items) with ordinality i join jsonb_array_elements(bindings) with ordinality x using(ordinality) where i.value->>'candidate_id'=s.value->>'candidate_id') order by s.ordinality)
 into v1_sources from jsonb_array_elements(sources) with ordinality s;
 v1_batch:=jsonb_build_object('schema_version','operator-benefit-import-v1','import_contract_version','operator-benefit-public-import-v1','import_contract_sha256','185a9318fc5f4f1453370fae22f3afcf3f59fe229297968e95210c4ff0977a69','candidate_inventory_sha256',bindings->0->>'candidate_inventory_sha256','candidate_manifest_sha256',bindings->0->>'candidate_inventory_sha256','source_registry_input_sha256',bindings->0->>'source_registry_input_sha256','decision_input_sha256',bindings->0->>'decision_input_sha256','reviewer_receipt_sha256',bindings->0->>'reviewer_receipt_sha256','review_inventory_sha256',bindings->0->>'review_inventory_sha256','producer_id',bindings->0->>'producer_id','reviewer_id',bindings->0->>'reviewer_id','reviewed_at',bindings->0->>'reviewed_at','approved_ids',(select jsonb_agg(value->>'candidate_id' order by ordinality) from jsonb_array_elements(items) with ordinality),'decision_bindings',(select jsonb_agg(jsonb_build_object('candidate_id',i.value->>'candidate_id','decision','approved','reviewed_candidate_digest',x.value->>'reviewed_candidate_digest','source_binding_digest',x.value->>'source_binding_digest','decision_digest',x.value->>'decision_digest') order by i.ordinality) from jsonb_array_elements(items) with ordinality i join jsonb_array_elements(bindings) with ordinality x using(ordinality)),'rejected_decisions','[]'::jsonb,'counts',jsonb_build_object('approved',n,'publications',n,'rejected',0,'sources',jsonb_array_length(sources)));
 v1:=jsonb_build_object('schema_version','operator-benefit-apply-envelope-v1','action','approve','batch_id',v->'batch_id','bundle',jsonb_build_object('import_batch',v1_batch,'reviewed_items',v1_items,'operator_publications',v1_pubs,'operator_publication_sources',v1_sources),'transitions',transitions);
 return public.apply_operator_benefit_import_v1(p_request_key,private.operator_apply_canonical_json(v1),
  encode(extensions.digest(convert_to(private.operator_apply_canonical_json(v1_batch)||chr(10),'utf8'),'sha256'),'hex'),
  encode(extensions.digest(convert_to((select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) from jsonb_array_elements(v1_items) with ordinality),'utf8'),'sha256'),'hex'),
  encode(extensions.digest(convert_to((select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) from jsonb_array_elements(v1_pubs) with ordinality),'utf8'),'sha256'),'hex'),
  encode(extensions.digest(convert_to((select string_agg(private.operator_apply_canonical_json(value)||chr(10),'' order by ordinality) from jsonb_array_elements(v1_sources) with ordinality),'utf8'),'sha256'),'hex'));
end $$;
revoke all on function public.apply_operator_benefit_import_v3(text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.apply_operator_benefit_import_v3(text,text,text,text,text,text) to service_role;
