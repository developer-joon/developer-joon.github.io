"""Pure wire-contract helpers for the synthetic evidence authority v3 lane.

These checks validate structure and declared policy only. They do not establish that
retained evidence exists or grant authority; later stages must verify actual bytes.
"""
import base64
import binascii
import hashlib
import re

from .schema import (SchemaError, canonical_json_bytes, parse_json_bytes,
                     require_identifier, require_lower_sha256,
                     require_canonical_timestamp, require_https_url)

BOUNDS = {'redirects':4,'dns_answers':16,'headers_bytes':65536,'header_fields':128,
          'wire_bytes':8388608,'decoded_bytes':16777216,'expansion_ratio':20,
          'connect_seconds':5,'read_idle_seconds':10,'total_seconds':30,
          'shard_wire_bytes':134217728,'package_bytes':268435456,'shards':10,
          'shard_rows':25,'tree_depth':8,'shard_entries':128,'aggregate_entries':1024,
          'jsonl_line_bytes':65536,'scalar_characters':4096,'scalar_bytes':16384,'url_bytes':2048}
VERSIONS = {'selection':'operator-benefit-priority-selection-v3', 'acquisition':'operator-benefit-evidence-acquisition-v3', 'authority':'operator-benefit-evidence-authority-v3', 'aggregate':'operator-benefit-priority-source-aggregate-v3', 'registry':'operator-benefit-priority-source-registry-v3'}
PINS = frozenset({'priority_selection_sha256','priority_registry_sha256','evidence_authority_package_sha256','evidence_authority_row_sha256'})

def fail(): raise SchemaError('evidence-v3-schema')
def exact(value, keys):
    if not isinstance(value, dict) or set(value) != set(keys): fail()
def digest(data): return hashlib.sha256(data).hexdigest()
def text(value):
    if not isinstance(value,str) or not value or len(value)>4096: fail()
    try: raw=value.encode('utf-8')
    except UnicodeEncodeError: fail()
    if len(raw)>16384 or any(0xD800 <= ord(c) <= 0xDFFF for c in value): fail()
    return value

def parse_canonical_json(data):
    if not isinstance(data,bytes) or len(data)>65536: fail()
    value = parse_json_bytes(data)
    try: encoded = canonical_json_bytes(value)
    except (ValueError, TypeError, UnicodeError): fail()
    if encoded != data: fail()
    return value

def parse_canonical_jsonl(data):
    if not isinstance(data,bytes) or not data.endswith(b'\n'): fail()
    lines=data.split(b'\n')[:-1]
    if not lines or len(lines)>1024 or any(not line or len(line)+1>65536 for line in lines): fail()
    return [parse_canonical_json(line) for line in lines]

def jsonl_digest(data):
    parse_canonical_jsonl(data)
    return digest(data)

def shard_counts(): return [sum(i % 10 == n for i in range(235)) for n in range(10)]
def b64(value):
    if not isinstance(value,str): fail()
    if len(value) > 25000: fail()
    try: raw=base64.b64decode(value,validate=True)
    except (ValueError,binascii.Error): fail()
    if base64.b64encode(raw).decode('ascii') != value: fail()
    return raw

def validate_selection(row):
    exact(row, {'binding_id','binding_sha256','source_url_sha256','canonical_url_utf8_b64','company_id_utf8_b64','binding_material_b64','source_review_shard','source_review_row_sha256'})
    company=b64(row['company_id_utf8_b64']); url=b64(row['canonical_url_utf8_b64']); material=b64(row['binding_material_b64'])
    try: company_text=company.decode('utf-8'); url_text=url.decode('utf-8')
    except UnicodeDecodeError: fail()
    require_identifier(company_text); require_https_url(url_text)
    if len(url)>2048 or material != company+b'\0'+url: fail()
    if row['binding_id'] != 'binding-'+digest(b'operator-benefit-source-binding-v1\0'+material) or row['binding_sha256'] != digest(material) or row['source_url_sha256'] != digest(url): fail()
    if row['source_review_shard'] not in [f'{i:02}' for i in range(10)]: fail()
    require_lower_sha256(row['source_review_row_sha256'])

def validate_receipt(row):
    exact(row, {'binding_id','checked_at','response_sha256','status_code','substantive','credential_free_https'})
    binding(row['binding_id']); require_canonical_timestamp(row['checked_at']); require_lower_sha256(row['response_sha256'])
    if type(row['status_code']) is not int or not 100<=row['status_code']<=599 or type(row['substantive']) is not bool or type(row['credential_free_https']) is not bool: fail()

def binding(value):
    if not isinstance(value,str) or not value.startswith('binding-'): fail()
    require_lower_sha256(value[8:])

def role_identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,198}[A-Za-z0-9])?', value): fail()

def validate_evidence(row):
    exact(row, {'binding_id','snapshot_permission','retention_policy_version','body_sha256','extraction_sha256','extraction_version','spans'})
    binding(row['binding_id']); text(row['retention_policy_version']); text(row['extraction_version'])
    if row['snapshot_permission'] not in {'allowed','denied','unavailable'}: fail()
    if row['snapshot_permission'] != 'allowed':
        if row['body_sha256'] is not None or row['extraction_sha256'] is not None or row['spans'] != {}: fail()
        return
    require_lower_sha256(row['body_sha256']); require_lower_sha256(row['extraction_sha256'])
    exact(row['spans'], {'benefit','entity','ownership','rights'})
    for span in row['spans'].values():
        exact(span, {'original_offset','original_length','original_sha256','normalized_offset','normalized_length','normalized_sha256'})
        for key in ('original_offset','original_length','normalized_offset','normalized_length'):
            if type(span[key]) is not int or span[key] < (1 if key.endswith('length') else 0) or span[key] > 16777216: fail()
        for key in ('original_sha256','normalized_sha256'): require_lower_sha256(span[key])

DECISION_KEYS = {'binding_id','observer_id','adjudicator_id','review_status','body_integrity_review','check_time_review','retained_span_entailment','entity_review','source_kind_review','rights_review','quote_publication_allowed','flags','flag_occurrence_counts','blocked_occurrence_count','duplicate_occurrence_count','reason_codes'}
def validate_decision(row):
    exact(row, DECISION_KEYS); binding(row['binding_id']); role_identifier(row['observer_id']); role_identifier(row['adjudicator_id'])
    enums={'review_status':{'complete_independent_authority','pending','rejected'}, 'body_integrity_review':{'verified','unverified'}, 'check_time_review':{'verified','unverified'}, 'retained_span_entailment':{'entailed','unverified'}, 'entity_review':{'exact_entity','public_agency_exact_record','hostname_only','group_only','affiliate_only','brand_only','regional_entity_only','third_party','conflict','unresolved'}, 'source_kind_review':{'company_owned_page','public_agency_record','third_party'}, 'rights_review':{'official_factual_paraphrase_policy','explicit_permissive_reuse','public_access_only','explicit_prohibition','unavailable'}}
    for key, allowed in enums.items():
        if row[key] not in allowed: fail()
    if row['observer_id'] == row['adjudicator_id'] or row['quote_publication_allowed'] is not False: fail()
    if not isinstance(row['flags'],list) or not isinstance(row['flag_occurrence_counts'],dict) or not isinstance(row['reason_codes'],list): fail()
    for s in row['flags']+row['reason_codes']: text(s)
    for key,val in row['flag_occurrence_counts'].items():
        text(key)
        if type(val) is not int or val<0: fail()
    for key in ('blocked_occurrence_count','duplicate_occurrence_count'):
        if type(row[key]) is not int or row[key]<0: fail()

def require_permitting(row, receipt, evidence, body, extraction):
    validate_decision(row); verify_retained_bytes(evidence, receipt, body, extraction)
    if not (row['binding_id']==receipt['binding_id']==evidence['binding_id'] and row['observer_id']!=row['adjudicator_id'] and row['review_status']=='complete_independent_authority' and row['body_integrity_review']=='verified' and row['check_time_review']=='verified' and row['retained_span_entailment']=='entailed' and (row['source_kind_review'],row['entity_review']) in {('company_owned_page','exact_entity'),('public_agency_record','public_agency_exact_record')} and row['rights_review'] in {'official_factual_paraphrase_policy','explicit_permissive_reuse'} and not row['flags'] and not row['flag_occurrence_counts'] and row['blocked_occurrence_count']==0 and row['duplicate_occurrence_count']==0 and 200<=receipt['status_code']<300 and receipt['substantive'] and receipt['credential_free_https'] and evidence['snapshot_permission']=='allowed' and receipt['response_sha256']==evidence['body_sha256']): fail()

def validate_acquisition_manifest(row):
    exact(row, {'schema_version','priority_selection_sha256','observer_id','shard_id','row_count'})
    if row['schema_version'] != VERSIONS['acquisition'] or row['shard_id'] not in [f'{i:02}' for i in range(10)] or type(row['row_count']) is not int or not 0<=row['row_count']<=25: fail()
    require_lower_sha256(row['priority_selection_sha256']); role_identifier(row['observer_id'])

def validate_contract(row):
    exact(row, {'schema_versions','bounds','baseline_v2_binding_count','priority_selected_count','unselected_v2_rework_count','full_v2_completion','selection_status'})
    if row != {'schema_versions':VERSIONS,'bounds':BOUNDS,'baseline_v2_binding_count':1205,'priority_selected_count':235,'unselected_v2_rework_count':970,'full_v2_completion':False,'selection_status':'untrusted_priority_leads'}: fail()
    if type(row['full_v2_completion']) is not bool: fail()

def package_tree_digest(files):
    if not isinstance(files,dict) or not files: fail()
    records=[]
    for path,data in files.items():
        if not isinstance(path,str) or not path or path.startswith('/') or any(p in ('','.','..') for p in path.split('/')) or '\0' in path or '\n' in path or not isinstance(data,bytes): fail()
        records.append((path.encode('utf-8'),data))
    return digest(b'operator-benefit-evidence-authority-v3-package\0'+b''.join(p+b'\0'+hashlib.sha256(data).digest()+b'\n' for p,data in sorted(records)))

# The authority row is a distinct, digest-free wire object, not a decision.
AUTHORITY_BINDING_KEYS = frozenset({
    'binding_sha256', 'company_id', 'source_url_sha256', 'priority_selection_sha256',
    'selection_row_sha256', 'acquisition_manifest_sha256', 'transport_receipt_sha256',
    'evidence_record_sha256', 'response_sha256', 'canonical_locator_sha256',
    'checked_at', 'snapshot_sha256', 'retention_policy_sha256', 'extraction_sha256',
    'extraction_version', 'spans', 'rights_evidence_sha256', 'snapshot_permission',
})
AUTHORITY_KEYS = DECISION_KEYS | AUTHORITY_BINDING_KEYS
AUTHORITY_MANIFEST_KEYS = frozenset({
    'schema_version', 'shard_id', 'priority_selection_sha256',
    'acquisition_manifest_sha256', 'snapshot_inventory_sha256',
    'adjudication_decisions_sha256', 'authority_row_ledger_sha256',
    'authority_row_count',
})

def validate_authority_row(row):
    exact(row, AUTHORITY_KEYS)
    validate_decision({k: row[k] for k in DECISION_KEYS})
    require_identifier(row['company_id'])
    require_canonical_timestamp(row['checked_at'])
    nullable = {'response_sha256', 'snapshot_sha256', 'extraction_sha256',
                'extraction_version', 'spans', 'rights_evidence_sha256'}
    for key in AUTHORITY_BINDING_KEYS - nullable - {'company_id', 'checked_at', 'snapshot_permission'}:
        require_lower_sha256(row[key])
    if row['snapshot_permission'] in {'denied', 'unavailable'}:
        if row['review_status'] not in {'pending', 'rejected'} or not row['reason_codes'] or any(row[k] is not None for k in nullable): fail()
        return
    if row['snapshot_permission'] != 'allowed': fail()
    text(row['extraction_version'])
    for key in nullable - {'extraction_version', 'spans'}: require_lower_sha256(row[key])
    # Reuse the same exact purpose and span checks as the evidence record.
    validate_evidence({'binding_id': row['binding_id'], 'snapshot_permission': 'allowed',
        'retention_policy_version': 'POLICY', 'body_sha256': row['snapshot_sha256'],
        'extraction_sha256': row['extraction_sha256'], 'extraction_version': row['extraction_version'],
        'spans': row['spans']})
    if row['snapshot_sha256'] != row['response_sha256']: fail()

def validate_authority_manifest(manifest):
    exact(manifest, AUTHORITY_MANIFEST_KEYS)
    if manifest['schema_version'] != VERSIONS['authority'] or manifest['shard_id'] not in [f'{i:02}' for i in range(10)]: fail()
    if type(manifest['authority_row_count']) is not int or not 1 <= manifest['authority_row_count'] <= 25: fail()
    for key in AUTHORITY_MANIFEST_KEYS - {'schema_version', 'shard_id', 'authority_row_count'}:
        require_lower_sha256(manifest[key])

def verify_retained_bytes(evidence, receipt, body, extraction):
    validate_evidence(evidence); validate_receipt(receipt)
    if evidence['binding_id'] != receipt['binding_id']: fail()
    if evidence['snapshot_permission'] != 'allowed':
        if body is not None or extraction is not None: fail()
        return
    if not isinstance(body, bytes) or not isinstance(extraction, bytes) or len(body) > BOUNDS['decoded_bytes']: fail()
    # The fixture freezes one deterministic, UTF-8 plain-text extraction algorithm.
    try:
        if evidence['extraction_version'] == 'EXTRACT-1':
            normalized = ' '.join(body.decode('utf-8').split()).encode('utf-8')
        elif evidence['extraction_version'] == 'EXTRACT-PDF-1':
            from .evidence_v3_acquisition import _extraction
            normalized, _ = _extraction(body, 'application/pdf')
        else: fail()
    except (UnicodeError, ValueError): fail()
    if extraction != normalized or digest(body) != evidence['body_sha256'] or digest(body) != receipt['response_sha256'] or digest(extraction) != evidence['extraction_sha256']: fail()
    for span in evidence['spans'].values():
        for prefix, data in (('original', body), ('normalized', extraction)):
            start, length = span[prefix + '_offset'], span[prefix + '_length']
            if start + length > len(data) or digest(data[start:start+length]) != span[prefix + '_sha256']: fail()

def authority_row_digest(row):
    validate_authority_row(row)
    return digest(canonical_json_bytes(row))

def verify_shard_join(pins, shard, manifest, files, ledger_bytes, rows, binding_id,
                      expected_package_pin, expected_ledger_pin, expected_selection_pin,
                      expected_registry_pin, assignments):
    exact(pins, PINS)
    for value in (*pins.values(), expected_package_pin, expected_ledger_pin, expected_selection_pin, expected_registry_pin): require_lower_sha256(value)
    validate_authority_manifest(manifest)
    if manifest['shard_id'] != shard or pins['priority_selection_sha256'] != expected_selection_pin or manifest['priority_selection_sha256'] != expected_selection_pin or pins['priority_registry_sha256'] != expected_registry_pin: fail()
    if files.get('manifest.json') != canonical_json_bytes(manifest) or files.get('authority-row-ledger.jsonl') != ledger_bytes or files.get('authority-rows.jsonl') != b''.join(canonical_json_bytes(row)+b'\n' for row in rows): fail()
    if not isinstance(assignments, dict) or {r['binding_id'] for r in rows} != {bid for bid, assigned in assignments.items() if assigned == shard}: fail()
    if package_tree_digest(files) != expected_package_pin or pins['evidence_authority_package_sha256'] != expected_package_pin: fail()
    ledger = parse_canonical_jsonl(ledger_bytes)
    if digest(ledger_bytes) != expected_ledger_pin or manifest['authority_row_ledger_sha256'] != expected_ledger_pin or manifest['authority_row_count'] != len(ledger) or len(rows) != len(ledger): fail()
    ids = []
    for entry, row in zip(ledger, rows):
        exact(entry, {'binding_id', 'evidence_authority_row_sha256'})
        binding(entry['binding_id']); require_lower_sha256(entry['evidence_authority_row_sha256'])
        if entry['binding_id'] != row['binding_id'] or entry['evidence_authority_row_sha256'] != authority_row_digest(row): fail()
        ids.append(entry['binding_id'])
    if ids != sorted(set(ids)) or ids.count(binding_id) != 1: fail()
    if ledger[ids.index(binding_id)]['evidence_authority_row_sha256'] != pins['evidence_authority_row_sha256']: fail()

PUBLIC_KEYS = {
    'registry': {'binding_id', 'source_kind', 'ownership_scope', 'rights_status'},
    'candidate': {'candidate_id', 'category', 'currentness'},
    'publication': {'candidate_id','company_id','category_id','title','description','eligibility_text','condition_text','currentness','limitation_codes','authority'},
    'publication_source': {'candidate_id','source_id','company_id','url','source_kind','ownership_scope','rights_status','record_digest','checked_at'},
    'reviewed_item': {'candidate_id','category','currentness','limitation_codes','final_authority'},
    'persisted': {'candidate_id','company_id','category_id','title','description','eligibility_text','condition_text','currentness','limitation_codes','authority'},
    'rpc': {'candidate_id','company_id','title','description'},
    'dom': {'candidate_id','title','description'},
}
ENVELOPE_KEYS = PINS | {'candidate_inventory_sha256','reviewed_candidate_digest','source_registry_input_sha256','source_binding_digest','decision_digest','decision_input_sha256','reviewer_receipt_sha256','review_inventory_sha256','producer_id','reviewer_id','reviewed_at','import_schema_version'}

def validate_public_projection(artifact, value):
    if artifact not in PUBLIC_KEYS: fail()
    exact(value, PUBLIC_KEYS[artifact])
    for key, val in value.items():
        if key == 'limitation_codes':
            if not isinstance(val, list) or len(val) > 128: fail()
            for item in val: text(item)
        else:
            text(val)
    if artifact in {'registry', 'candidate'}:
        for val in value.values():
            if not all(c.isascii() and (c.isalnum() or c in '-_:.' ) for c in val): fail()
    if artifact == 'registry':
        binding(value['binding_id'])
        if (value['source_kind'], value['ownership_scope']) not in {('company_owned_page','exact_entity'), ('public_agency_record','public_agency_exact_record')} or value['rights_status'] != 'paraphrase_allowed': fail()
    if 'record_digest' in value: require_lower_sha256(value['record_digest'])
    if 'checked_at' in value: require_canonical_timestamp(value['checked_at'])
    if 'url' in value: require_https_url(value['url'])

def validate_envelope(value):
    exact(value, ENVELOPE_KEYS)
    for key, val in value.items():
        if key in {'producer_id', 'reviewer_id'}: role_identifier(val)
        elif key == 'reviewed_at': require_canonical_timestamp(val)
        elif key == 'import_schema_version':
            if val != 'operator-benefit-public-import-v1': fail()
        else: require_lower_sha256(val)
    if value['producer_id'] == value['reviewer_id']: fail()

# Aggregate wire objects have separate contracts at each location.  In particular,
# package pins cannot migrate into registry/decision rows or arbitrary sidecars.
AGGREGATE_SCHEMAS = {
    'manifest': {'schema_version': 'version', 'priority_selection_sha256': 'digest',
                 'priority_registry_sha256': 'digest', 'packages': ['package']},
    'package': {'shard_id': 'shard', 'evidence_authority_package_sha256': 'digest',
                'authority_row_ledger_sha256': 'digest', 'authority_row_count': 'count'},
    'canonical-decisions': [{'binding_id': 'binding', 'status': 'status', 'reason_codes': ['code']}],
    'priority-rework': [{'binding_id': 'binding', 'reason_codes': ['code']}],
    'priority-source-registry': [{'binding_id': 'binding', 'company_id': 'identifier',
        'source_kind': 'source_kind', 'ownership_scope': 'ownership_scope',
        'rights_status': 'rights_status', 'checked_at': 'timestamp', 'quote_publication_allowed': 'false'}],
    'aggregate-summary': {'baseline_v2_binding_count': 'baseline', 'priority_selected_count': 'selected',
        'priority_adjudicated_count': 'count', 'accepted_count': 'count', 'rejected_count': 'count',
        'rework_count': 'count', 'unselected_v2_rework_count': 'unselected', 'full_v2_completion': 'false'},
}

def validate_aggregate_tree(artifact, value, row_digests):
    if artifact not in AGGREGATE_SCHEMAS or artifact == 'package': fail()
    if not isinstance(row_digests, (set, frozenset, list, tuple)): fail()
    for pin in row_digests: require_lower_sha256(pin)
    def privacy(v):
        if isinstance(v, dict):
            for key, item in v.items():
                if not isinstance(key, str) or any(pin in key for pin in row_digests): fail()
                privacy(item)
        elif isinstance(v, list):
            for item in v: privacy(item)
        elif isinstance(v, str):
            if any(pin in v for pin in row_digests): fail()
        elif type(v) not in (int, bool, type(None)): fail()
    def check(v, spec):
        if isinstance(spec, str) and spec in AGGREGATE_SCHEMAS:
            return check(v, AGGREGATE_SCHEMAS[spec])
        if isinstance(spec, dict):
            exact(v, spec)
            for key, child in spec.items(): check(v[key], child)
        elif isinstance(spec, list):
            if not isinstance(v, list) or len(v) > BOUNDS['aggregate_entries']: fail()
            for item in v: check(item, spec[0])
        elif spec == 'digest': require_lower_sha256(v)
        elif spec == 'binding': binding(v)
        elif spec == 'identifier': require_identifier(v)
        elif spec == 'timestamp': require_canonical_timestamp(v)
        elif spec == 'code':
            text(v)
            if not all(c.isascii() and (c.isupper() or c.isdigit() or c == '_') for c in v): fail()
        elif spec == 'version':
            if v != VERSIONS['aggregate']: fail()
        elif spec == 'shard':
            if v not in [f'{i:02}' for i in range(10)]: fail()
        elif spec == 'count':
            if type(v) is not int or not 0 <= v <= 1205: fail()
        elif spec in ('baseline', 'selected', 'unselected'):
            if type(v) is not int or v != {'baseline':1205, 'selected':235, 'unselected':970}[spec]: fail()
        elif spec == 'false':
            if v is not False: fail()
        elif spec in ('status', 'source_kind', 'ownership_scope', 'rights_status'):
            allowed = {'status': {'accepted','rejected','rework'},
                'source_kind': {'company_owned_page','public_agency_record'},
                'ownership_scope': {'exact_entity','public_agency_exact_record'},
                'rights_status': {'paraphrase_allowed'}}
            if v not in allowed[spec]: fail()
        else: fail()
    privacy(value)
    check(value, AGGREGATE_SCHEMAS[artifact])
    if artifact == 'priority-source-registry':
        for row in value:
            if (row['source_kind'], row['ownership_scope']) not in {('company_owned_page','exact_entity'), ('public_agency_record','public_agency_exact_record')}: fail()

def validate_aggregate_checksums(data, files, row_digests):
    """Check the fixed aggregate sidecar against exact supplied artifact bytes."""
    expected = {'manifest.json', 'canonical-decisions.jsonl', 'priority-rework.jsonl',
                'priority-source-registry.jsonl', 'aggregate-summary.json'}
    if not isinstance(files, dict) or set(files) != expected or not isinstance(data, bytes): fail()
    for pin in row_digests: require_lower_sha256(pin)
    if any(not isinstance(value, bytes) for value in files.values()): fail()
    wanted = b''.join((digest(files[name]) + '  ' + name + '\n').encode('ascii') for name in sorted(expected))
    if data != wanted or any(pin.encode('ascii') in data for pin in row_digests): fail()

def verify_authority_row_closure(row, selection_bytes, acquisition_manifest, receipt, evidence, decision):
    """Verify source-object bindings only; retained-byte verification is separate.

    Row/record pins hash canonical JSON without LF. Selection pins hash the entire
    canonical JSONL file with LF. Locator and policy pins hash their UTF-8 bytes;
    rights evidence pins hash the canonical rights span object.
    """
    validate_authority_row(row); validate_acquisition_manifest(acquisition_manifest)
    validate_receipt(receipt); validate_evidence(evidence); validate_decision(decision)
    selections = parse_canonical_jsonl(selection_bytes)
    for selection in selections: validate_selection(selection)
    matches = [s for s in selections if s['binding_id'] == row['binding_id']]
    if len(matches) != 1: fail()
    selection = matches[0]
    if (any(obj['binding_id'] != row['binding_id'] for obj in (receipt, evidence, decision))
        or acquisition_manifest['priority_selection_sha256'] != digest(selection_bytes)
        or acquisition_manifest['shard_id'] != f'{selections.index(selection) % BOUNDS["shards"]:02d}'
        or acquisition_manifest['observer_id'] != decision['observer_id']): fail()
    retained = evidence['snapshot_permission'] == 'allowed'
    expected = {
        'binding_sha256': selection['binding_sha256'],
        'company_id': b64(selection['company_id_utf8_b64']).decode('utf-8'),
        'source_url_sha256': selection['source_url_sha256'],
        'priority_selection_sha256': digest(selection_bytes),
        'selection_row_sha256': digest(canonical_json_bytes(selection)),
        'acquisition_manifest_sha256': digest(canonical_json_bytes(acquisition_manifest)),
        'transport_receipt_sha256': digest(canonical_json_bytes(receipt)),
        'evidence_record_sha256': digest(canonical_json_bytes(evidence)),
        'response_sha256': receipt['response_sha256'] if retained else None,
        'canonical_locator_sha256': digest(b64(selection['canonical_url_utf8_b64'])),
        'checked_at': receipt['checked_at'], 'snapshot_sha256': evidence['body_sha256'],
        'retention_policy_sha256': digest(evidence['retention_policy_version'].encode('utf-8')),
        'extraction_sha256': evidence['extraction_sha256'],
        'extraction_version': evidence['extraction_version'] if retained else None,
        'spans': evidence['spans'] if retained else None,
        'rights_evidence_sha256': digest(canonical_json_bytes(evidence['spans']['rights'])) if retained else None,
        'snapshot_permission': evidence['snapshot_permission'],
    }
    if any(row[k] != v for k, v in expected.items()) or any(row[k] != decision[k] for k in DECISION_KEYS): fail()
