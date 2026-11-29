"""Independent, pinned adjudication of one private priority-evidence shard."""
import os
from pathlib import Path

from . import evidence_v3_acquisition as acq
from . import evidence_v3_schema as v3
from . import source_review_aggregate as custody
from .schema import canonical_json_bytes, require_lower_sha256

OBSERVER = 'priority-v3-observer'
ADJUDICATOR = 'priority-v3-adjudicator'


def _roots():
    workspace = custody._strict_root(Path(os.environ['PRIORITY_V3_WORKSPACE']))
    handoff = custody._strict_root(Path(os.environ['OPERATOR_PRIORITY_ADJUDICATION_ROOT']))
    for n in range(10): custody._strict_root(handoff / f'shard-{n:02d}')
    return workspace, handoff


def _inputs(shard):
    if shard not in [f'{n:02d}' for n in range(10)]: raise ValueError('shard')
    workspace, handoff = _roots()
    selection_root = custody._strict_root(workspace / 'selection')
    selection_bytes = acq._read_v3_file(selection_root / 'priority-selection.jsonl')
    selection_pin = v3.digest(selection_bytes)
    selection = acq._selection(selection_root, selection_pin)
    policy_root = custody._strict_root(Path(os.environ['RETENTION_POLICY_ROOT']))
    policy_pin = os.environ['RETENTION_POLICY_MANIFEST_SHA256']
    custody._strict_root(workspace / 'acquisition')
    acquisition_root = custody._strict_root(workspace / 'acquisition' / shard)
    acq.verify_shard(selection_root, selection_pin, shard, OBSERVER, policy_root, policy_pin, acquisition_root)
    manifest = v3.parse_canonical_json(acq._read_v3_file(acquisition_root / 'manifest.json'))
    receipts = v3.parse_canonical_jsonl(acq._read_v3_file(acquisition_root / 'transport-receipts.jsonl'))
    evidence = v3.parse_canonical_jsonl(acq._read_v3_file(acquisition_root / 'evidence-records.jsonl'))
    return workspace, handoff, selection_bytes, selection[int(shard)::10], acquisition_root, manifest, receipts, evidence


def init(shard):
    _, handoff, _, selected, _, _, _, _ = _inputs(shard)
    rows = [dict(binding_id=s['binding_id'], observer_id=OBSERVER, adjudicator_id=ADJUDICATOR,
        review_status='pending', body_integrity_review='unverified', check_time_review='unverified',
        retained_span_entailment='unverified', entity_review='unresolved', source_kind_review='third_party',
        rights_review='unavailable', quote_publication_allowed=False, flags=[], flag_occurrence_counts={},
        blocked_occurrence_count=0, duplicate_occurrence_count=0, reason_codes=['REWORK_REQUIRED']) for s in selected]
    data = acq._jsonl(rows)
    path = handoff / f'shard-{shard}' / 'draft.jsonl'
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        os.fchmod(fd, 0o600)
        view = memoryview(data)
        while view:
            n = os.write(fd, view)
            if n <= 0: raise OSError('write')
            view = view[n:]
        os.fsync(fd)
    finally: os.close(fd)
    custody._fsync_directory(path.parent)
    return {'shard_id': shard, 'row_count': len(rows)}


def _build(shard, decision_pin):
    require_lower_sha256(decision_pin)
    workspace, handoff, selection_bytes, selected, root, manifest, receipts, evidence = _inputs(shard)
    decision_path = handoff / f'shard-{shard}' / 'decisions.jsonl'
    data = acq._read_v3_file(decision_path)
    if v3.digest(data) != decision_pin: raise ValueError('decision-pin')
    decisions = v3.parse_canonical_jsonl(data)
    if [d['binding_id'] for d in decisions] != [s['binding_id'] for s in selected]: raise ValueError('decision-coverage')
    rows, registry, inventory = [], [], []
    for s, r, e, d in zip(selected, receipts, evidence, decisions):
        v3.validate_decision(d)
        if d['observer_id'] != OBSERVER or d['adjudicator_id'] != ADJUDICATOR: raise ValueError('role')
        allowed = e['snapshot_permission'] == 'allowed'
        body = acq._read_v3_file(root / 'bodies' / s['binding_id']) if allowed else None
        extraction = acq._read_v3_file(root / 'extractions' / s['binding_id']) if allowed else None
        v3.verify_retained_bytes(e, r, body, extraction)
        if d['review_status'] == 'complete_independent_authority':
            v3.require_permitting(d, r, e, body, extraction)
            projection = {'binding_id':s['binding_id'], 'source_kind':d['source_kind_review'], 'ownership_scope':d['entity_review'], 'rights_status':'paraphrase_allowed'}
            v3.validate_public_projection('registry', projection)
            registry.append(projection)
        elif not d['reason_codes']: raise ValueError('reason')
        row = dict(d, binding_sha256=s['binding_sha256'], company_id=v3.b64(s['company_id_utf8_b64']).decode('utf-8'),
            source_url_sha256=s['source_url_sha256'], priority_selection_sha256=v3.digest(selection_bytes),
            selection_row_sha256=v3.digest(canonical_json_bytes(s)), acquisition_manifest_sha256=v3.digest(canonical_json_bytes(manifest)),
            transport_receipt_sha256=v3.digest(canonical_json_bytes(r)), evidence_record_sha256=v3.digest(canonical_json_bytes(e)),
            response_sha256=r['response_sha256'] if allowed else None, canonical_locator_sha256=v3.digest(v3.b64(s['canonical_url_utf8_b64'])),
            checked_at=r['checked_at'], snapshot_sha256=e['body_sha256'], retention_policy_sha256=v3.digest(e['retention_policy_version'].encode()),
            extraction_sha256=e['extraction_sha256'], extraction_version=e['extraction_version'] if allowed else None,
            spans=e['spans'] if allowed else None, rights_evidence_sha256=v3.digest(canonical_json_bytes(e['spans']['rights'])) if allowed else None,
            snapshot_permission=e['snapshot_permission'])
        v3.verify_authority_row_closure(row, selection_bytes, manifest, r, e, d)
        rows.append(row)
        inventory.append({'binding_id':s['binding_id'], 'snapshot_sha256':e['body_sha256'], 'extraction_sha256':e['extraction_sha256']})
    ledger = acq._jsonl([{'binding_id':row['binding_id'], 'evidence_authority_row_sha256':v3.authority_row_digest(row)} for row in rows])
    output_manifest = {'schema_version':v3.VERSIONS['authority'], 'shard_id':shard, 'priority_selection_sha256':v3.digest(selection_bytes),
        'acquisition_manifest_sha256':v3.digest(canonical_json_bytes(manifest)), 'snapshot_inventory_sha256':v3.digest(acq._jsonl(inventory)),
        'adjudication_decisions_sha256':decision_pin, 'authority_row_ledger_sha256':v3.digest(ledger), 'authority_row_count':len(rows)}
    v3.validate_authority_manifest(output_manifest)
    files = {'manifest.json':canonical_json_bytes(output_manifest), 'authority-rows.jsonl':acq._jsonl(rows),
        'authority-row-ledger.jsonl':ledger, 'canonical-decisions.jsonl':data, 'registry-candidate.jsonl':acq._jsonl(registry)}
    if acq._read_v3_file(decision_path) != data: raise ValueError('decision-changed')
    return workspace, files, len(rows)


def seal(shard, decision_sha256):
    workspace, files, count = _build(shard, decision_sha256)
    acq.publish_package(custody._strict_root(workspace / 'authority') / shard, files)
    _, reread, _ = _build(shard, decision_sha256)
    if reread != files: raise ValueError('input-changed')
    return {'shard_id':shard, 'row_count':count}


def verify(shard, decision_sha256, evidence_authority_package_sha256):
    require_lower_sha256(evidence_authority_package_sha256)
    workspace, files, count = _build(shard, decision_sha256)
    expected = acq.package_files(files)
    root = custody._strict_root(workspace / 'authority' / shard)
    acq._readback(root, expected)
    if v3.package_tree_digest(expected) != evidence_authority_package_sha256: raise ValueError('package-pin')
    return {'shard_id':shard, 'row_count':count}
