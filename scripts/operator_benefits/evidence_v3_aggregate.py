"""Reconstruct and publish the exact, neutral priority evidence union."""
from pathlib import Path

from . import evidence_v3_acquisition as acq
from . import evidence_v3_authority as authority
from . import evidence_v3_schema as v3
from . import source_review_aggregate as custody
from .schema import canonical_json_bytes, require_lower_sha256


def _compute(selection_sha256, package_pins):
    require_lower_sha256(selection_sha256)
    if len(package_pins) != 10:
        raise ValueError('package-count')
    pins = dict(package_pins)
    if len(pins) != 10 or set(pins) != {f'{n:02}' for n in range(10)}:
        raise ValueError('package-shards')
    for pin in pins.values(): require_lower_sha256(pin)
    workspace, _ = authority._roots()
    selection = acq._selection(workspace/'selection', selection_sha256)
    rows = {}; packages = []; row_digests = set()
    for shard in sorted(pins):
        root = custody._strict_root(workspace/'authority'/shard)
        manifest = v3.parse_canonical_json(acq._read_v3_file(root/'manifest.json'))
        v3.validate_authority_manifest(manifest)
        if manifest['shard_id'] != shard or manifest['priority_selection_sha256'] != selection_sha256:
            raise ValueError('authority-manifest')
        _, reconstructed, count = authority._build(shard, manifest['adjudication_decisions_sha256'])
        expected = acq.package_files(reconstructed)
        acq._readback(root, expected)
        if v3.package_tree_digest(expected) != pins[shard]: raise ValueError('package-pin')
        ledger = v3.parse_canonical_jsonl(expected['authority-row-ledger.jsonl'])
        authority_rows = v3.parse_canonical_jsonl(expected['authority-rows.jsonl'])
        selected = selection[int(shard)::10]
        if count != len(selected) or manifest['authority_row_count'] != count or v3.digest(expected['authority-row-ledger.jsonl']) != manifest['authority_row_ledger_sha256']:
            raise ValueError('ledger-count')
        if [r['binding_id'] for r in authority_rows] != [s['binding_id'] for s in selected] or len(ledger) != count:
            raise ValueError('coverage')
        for row, entry in zip(authority_rows, ledger):
            v3.exact(entry, {'binding_id', 'evidence_authority_row_sha256'})
            if entry['binding_id'] != row['binding_id'] or entry['evidence_authority_row_sha256'] != v3.authority_row_digest(row) or row['binding_id'] in rows:
                raise ValueError('ledger')
            row_digests.add(entry['evidence_authority_row_sha256']); rows[row['binding_id']] = row
        packages.append({'shard_id':shard, 'evidence_authority_package_sha256':pins[shard], 'authority_row_ledger_sha256':manifest['authority_row_ledger_sha256'], 'authority_row_count':count})
    if set(rows) != {s['binding_id'] for s in selection}: raise ValueError('union')
    decisions = []; rework = []; registry = []
    for selected in selection:
        row = rows[selected['binding_id']]
        status = 'accepted' if row['review_status'] == 'complete_independent_authority' else ('rejected' if row['review_status'] == 'rejected' else 'rework')
        reasons = [] if status == 'accepted' else ['REJECTED' if status == 'rejected' else 'REWORK_REQUIRED']
        decisions.append({'binding_id':row['binding_id'], 'status':status, 'reason_codes':reasons})
        if status != 'accepted': rework.append({'binding_id':row['binding_id'], 'reason_codes':reasons})
        else:
            registry.append({'binding_id':row['binding_id'], 'company_id':row['company_id'], 'source_kind':row['source_kind_review'], 'ownership_scope':row['entity_review'], 'rights_status':'paraphrase_allowed', 'checked_at':row['checked_at'], 'quote_publication_allowed':False})
    summary = {'baseline_v2_binding_count':1205, 'priority_selected_count':235, 'priority_adjudicated_count':len(decisions), 'accepted_count':len(registry), 'rejected_count':sum(d['status']=='rejected' for d in decisions), 'rework_count':sum(d['status']=='rework' for d in decisions), 'unselected_v2_rework_count':970, 'full_v2_completion':False}
    registry_bytes = acq._jsonl(registry)
    manifest = {'schema_version':v3.VERSIONS['aggregate'], 'priority_selection_sha256':selection_sha256, 'priority_registry_sha256':v3.digest(registry_bytes), 'packages':packages}
    values = {'manifest':manifest, 'canonical-decisions':decisions, 'priority-rework':rework, 'priority-source-registry':registry, 'aggregate-summary':summary}
    for name, value in values.items(): v3.validate_aggregate_tree(name, value, row_digests)
    files = {'manifest.json':canonical_json_bytes(manifest), 'canonical-decisions.jsonl':acq._jsonl(decisions), 'priority-rework.jsonl':acq._jsonl(rework), 'priority-source-registry.jsonl':registry_bytes, 'aggregate-summary.json':canonical_json_bytes(summary)}
    full = acq.package_files(files)
    v3.validate_aggregate_checksums(full['SHA256SUMS'], files, row_digests)
    return summary, files, row_digests


def _readback(output, files, row_digests):
    root = custody._strict_root(Path(output))
    expected = acq.package_files(files)
    acq._readback(root, expected)
    # Parse and scan the actual bytes after readback as well as before publication.
    actual = {name:acq._read_v3_file(root/name) for name in expected}
    if actual != expected: raise ValueError('output-changed')
    for name in ('manifest', 'aggregate-summary'):
        v3.validate_aggregate_tree(name, v3.parse_canonical_json(actual[name+'.json']), row_digests)
    for name in ('canonical-decisions', 'priority-rework', 'priority-source-registry'):
        data = actual[name+'.jsonl']
        v3.validate_aggregate_tree(name, v3.parse_canonical_jsonl(data) if data else [], row_digests)
    v3.validate_aggregate_checksums(actual.pop('SHA256SUMS'), actual, row_digests)


def build(selection_sha256, package_pins, output):
    summary, files, row_digests = _compute(selection_sha256, package_pins)
    acq.publish_package(Path(output), files)
    _readback(output, files, row_digests)
    # Reopen all inputs after publication to detect changes during the operation.
    again, rebuilt, digests = _compute(selection_sha256, package_pins)
    if again != summary or rebuilt != files or digests != row_digests: raise ValueError('input-changed')
    return summary


def verify(selection_sha256, package_pins, output, priority_registry_sha256):
    require_lower_sha256(priority_registry_sha256)
    summary, files, row_digests = _compute(selection_sha256, package_pins)
    if v3.digest(files['priority-source-registry.jsonl']) != priority_registry_sha256: raise ValueError('registry-pin')
    _readback(output, files, row_digests)
    return summary
