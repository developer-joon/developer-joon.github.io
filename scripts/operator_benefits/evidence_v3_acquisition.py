"""Private v3 acquisition package primitives."""
import os
from pathlib import Path, PurePosixPath
import stat
import uuid

from . import source_review_aggregate as custody
from .evidence_v3_schema import BOUNDS, digest


def shard_assignments(rows):
    """Assign selected rows in their immutable file order, without using provenance."""
    if len(rows) != 235 or len(set(rows)) != 235:
        raise ValueError('selection-count')
    return {f'{shard:02d}': [row for index, row in enumerate(rows) if index % 10 == shard]
            for shard in range(10)}


def package_files(files):
    """Build the checksummed exact tree under v3, rather than v2, limits."""
    if not isinstance(files, dict) or not files or 'SHA256SUMS' in files:
        raise ValueError('output-inventory')
    output = {}
    for name, data in files.items():
        path = custody._safe_relative(name)
        if (not isinstance(name, str) or path.as_posix() != name or not name.isascii() or
                any(c in name for c in ('\n', '\r', '\\')) or len(path.parts) > BOUNDS['tree_depth'] or
                not isinstance(data, bytes) or len(data) > BOUNDS['decoded_bytes']):
            raise ValueError('file-bounds')
        output[path.as_posix()] = data
    sums = b''.join((digest(output[name]) + '  ' + name + '\n').encode('ascii') for name in sorted(output))
    directories = {PurePosixPath(*PurePosixPath(name).parts[:i]).as_posix()
                   for name in output for i in range(1, len(PurePosixPath(name).parts))}
    if (len(output) + len(directories) + 1 > BOUNDS['shard_entries'] or
            sum(map(len, output.values())) + len(sums) > BOUNDS['package_bytes']):
        raise ValueError('package-bounds')
    output['SHA256SUMS'] = sums
    return output


def _readback(root, expected):
    seen = set()
    directories = {PurePosixPath(*PurePosixPath(name).parts[:i]).as_posix() for name in expected for i in range(1, len(PurePosixPath(name).parts))}
    seen_directories = set()
    stack = [(root, '')]
    while stack:
        directory, prefix = stack.pop()
        for name, info in custody.inventory_directory(directory, max_entries=BOUNDS['shard_entries']).items():
            relative = prefix + name
            path = directory / name
            if stat.S_ISDIR(info.st_mode):
                if relative not in directories: raise ValueError('output-inventory')
                seen_directories.add(relative)
                stack.append((path, relative + '/'))
            elif stat.S_ISREG(info.st_mode) and relative in expected:
                fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
                try:
                    before = os.fstat(fd)
                    if any(getattr(before, field) != getattr(info, field) for field in ('st_dev', 'st_ino', 'st_mode', 'st_uid', 'st_nlink', 'st_size', 'st_mtime_ns', 'st_ctime_ns')):
                        raise ValueError('file-changed')
                    if before.st_uid != os.getuid() or before.st_nlink != 1 or stat.S_IMODE(before.st_mode) != 0o600 or before.st_size > BOUNDS['decoded_bytes']:
                        raise ValueError('unsafe-file')
                    chunks = []
                    total = 0
                    while True:
                        chunk = os.read(fd, 65536)
                        if not chunk: break
                        chunks.append(chunk)
                        total += len(chunk)
                        if total > BOUNDS['decoded_bytes']: raise ValueError('file-bounds')
                    after = os.fstat(fd)
                    named = path.stat(follow_symlinks=False)
                    fields = ('st_dev', 'st_ino', 'st_mode', 'st_uid', 'st_nlink', 'st_size', 'st_mtime_ns', 'st_ctime_ns')
                    if any(getattr(before, f) != getattr(after, f) or getattr(before, f) != getattr(named, f) for f in fields) or b''.join(chunks) != expected[relative]:
                        raise ValueError('file-changed')
                    seen.add(relative)
                finally:
                    os.close(fd)
            else:
                raise ValueError('output-inventory')
    if seen != set(expected) or seen_directories != directories: raise ValueError('output-inventory')


def publish_package(output, files):
    """Fsync and atomically publish an absent v3 package, retaining indeterminate outputs."""
    output = Path(output)
    if not output.is_absolute(): raise ValueError('unsafe-output')
    parent = custody._strict_root(output.parent)
    if output.parent != parent or output.name in ('', '.', '..'): raise ValueError('unsafe-output')
    expected = package_files(files)
    stage = parent / f'.{output.name}.stage-{uuid.uuid4().hex}'
    owner = None
    renamed = False
    try:
        stage.mkdir(mode=0o700)
        fd = os.open(stage, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        info = os.fstat(fd)
        owner = custody.StageCustody(stage, fd, (info.st_dev, info.st_ino), {})
        directories = {PurePosixPath(*PurePosixPath(name).parts[:i]) for name in expected for i in range(1, len(PurePosixPath(name).parts))}
        for directory in sorted(directories, key=lambda p: (len(p.parts), str(p))):
            (stage / directory).mkdir(mode=0o700)
            custody._record_stage_entry(owner, directory.as_posix())
        for name, data in expected.items():
            file_fd = os.open(stage / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            try:
                view = memoryview(data)
                while view:
                    count = os.write(file_fd, view)
                    if count <= 0: raise OSError('write')
                    view = view[count:]
                os.fsync(file_fd)
            finally:
                os.close(file_fd)
            custody._record_stage_entry(owner, name)
        for directory in sorted(directories, key=lambda p: (len(p.parts), str(p)), reverse=True):
            custody._record_stage_entry(owner, directory.as_posix())
        custody._fsync_tree(stage)
        custody._rename_noreplace(stage, output)
        renamed = True
        custody._fsync_directory(parent)
        _readback(output, expected)
        custody._fsync_tree(output)
        custody._fsync_directory(parent)
    except BaseException:
        if not renamed and owner is not None:
            custody._cleanup_owned_stage(owner)
            custody._fsync_directory(parent)
        raise
    finally:
        if owner is not None: os.close(owner.fd)

# Policy is a canonical JSON object in policy.json, pinned by its exact bytes.
# Each decision is claim-specific and allowed decisions include pre-reviewed byte spans.
import base64
from . import evidence_v3_schema as v3
from . import evidence_v3_transport as transport
from .schema import canonical_json_bytes, require_identifier, require_canonical_timestamp, require_lower_sha256


def _jsonl(rows):
    return b''.join(canonical_json_bytes(row) + b'\n' for row in rows)


def _load_flat(root, names):
    root = custody._strict_root(Path(root))
    if set(custody.inventory_directory(root, max_entries=len(names))) != set(names):
        raise ValueError('input-inventory')
    files = {name: custody._read(root / name, allow_empty=True) for name in names}
    _readback(root, files)
    return files


def load_retention_policy(retention_policy_root, retention_policy_sha256):
    require_lower_sha256(retention_policy_sha256)
    data = _load_flat(retention_policy_root, {'policy.json'})['policy.json']
    if digest(data) != retention_policy_sha256: raise ValueError('policy-pin')
    policy = v3.parse_canonical_json(data)
    v3.exact(policy, {'version', 'decisions'})
    v3.text(policy['version'])
    if not isinstance(policy['decisions'], list) or len(policy['decisions']) > 235: raise ValueError('policy-decisions')
    result = {}
    for row in policy['decisions']:
        v3.exact(row, {'binding_id', 'snapshot_permission', 'spans'})
        v3.binding(row['binding_id'])
        if row['binding_id'] in result or row['snapshot_permission'] not in ('allowed', 'denied', 'unavailable'): raise ValueError('policy-decision')
        if row['snapshot_permission'] == 'allowed':
            # Reuse the exact evidence span contract without trusting its hashes.
            v3.validate_evidence({'binding_id': row['binding_id'], 'snapshot_permission': 'allowed',
                'retention_policy_version': policy['version'], 'body_sha256': '0'*64,
                'extraction_sha256': '0'*64, 'extraction_version': 'EXTRACT-1', 'spans': row['spans']})
        elif row['spans'] != {}: raise ValueError('policy-spans')
        result[row['binding_id']] = row
    if list(result) != sorted(result): raise ValueError('policy-order')
    return policy['version'], result


def _selection(root, pin):
    require_lower_sha256(pin)
    files = _load_flat(root, {'manifest.json', 'priority-selection.jsonl', 'SHA256SUMS'})
    data = files['priority-selection.jsonl']
    if digest(data) != pin or package_files({k:v for k,v in files.items() if k != 'SHA256SUMS'})['SHA256SUMS'] != files['SHA256SUMS']: raise ValueError('selection-pin')
    manifest = v3.parse_canonical_json(files['manifest.json'].removesuffix(b'\n'))
    if manifest.get('priority_selection_sha256') != pin or manifest.get('selected_set_sha256') != pin or manifest.get('schema_version') != v3.VERSIONS['selection']: raise ValueError('selection-manifest')
    rows = v3.parse_canonical_jsonl(data)
    for row in rows: v3.validate_selection(row)
    ids = [r['binding_id'] for r in rows]
    if ids != sorted(set(ids)) or len(ids) != 235: raise ValueError('selection-count')
    return rows


def _extraction(body, kind):
    if kind in ('text/plain', 'text/html'):
        return ' '.join(body.decode('utf-8').split()).encode('utf-8'), 'EXTRACT-1'
    if kind == 'application/pdf':
        import re
        if not body.startswith(b'%PDF-') or b'%%EOF' not in body[-1024:]: raise ValueError('pdf')
        parts = re.findall(rb'\(([^()\\]{3,})\)\s*Tj', body)
        return ' '.join(b' '.join(parts).decode('latin-1').split()).encode('utf-8'), 'EXTRACT-PDF-1'
    raise ValueError('content-type')


def _inputs(selection_root, selection_sha256, shard_id, retention_policy_root, retention_policy_sha256):
    if shard_id not in [f'{i:02d}' for i in range(10)]: raise ValueError('shard')
    rows = _selection(selection_root, selection_sha256)
    version, policy = load_retention_policy(retention_policy_root, retention_policy_sha256)
    if set(policy) - {row['binding_id'] for row in rows}: raise ValueError('policy-binding')
    return rows[int(shard_id)::10], version, policy


def acquire_shard(selection_root, selection_sha256, shard_id, observer_id, retention_policy_root, retention_policy_sha256, output_parent, output_leaf, fetcher, checked_at):
    v3.role_identifier(observer_id); require_canonical_timestamp(checked_at)
    if not isinstance(output_leaf, str) or output_leaf in ('', '.', '..') or Path(output_leaf).name != output_leaf: raise ValueError('output-leaf')
    rows, version, policy = _inputs(selection_root, selection_sha256, shard_id, retention_policy_root, retention_policy_sha256)
    receipts, evidence, files = [], [], {}
    budget = transport.AcquisitionBudget()
    for row in rows:
        binding = row['binding_id']
        decision = policy.get(binding, {'snapshot_permission':'unavailable', 'spans':{}})
        try:
            url = base64.b64decode(row['canonical_url_utf8_b64'], validate=True).decode('utf-8')
            body, meta = fetcher(url, budget=budget)
            if not isinstance(body, bytes) or len(body) > BOUNDS['decoded_bytes'] or type(meta['wire_bytes']) is not int or meta['wire_bytes'] < 0 or meta['decoded_bytes'] != len(body): raise ValueError('fetch-result')
            if fetcher is not transport.fetch: budget.add_wire(meta['wire_bytes'])
            if meta['credential_free_https'] is not True or meta['substantive'] is not True or type(meta['status_code']) is not int or not 200 <= meta['status_code'] < 300: raise ValueError('fetch-result')
            receipt = {'binding_id':binding, 'checked_at':checked_at, 'response_sha256':digest(body), 'status_code':meta['status_code'], 'substantive':True, 'credential_free_https':True}
            permission = decision['snapshot_permission']
            if permission == 'allowed':
                extraction, extraction_version = _extraction(body, meta['content_type'])
                record = {'binding_id':binding, 'snapshot_permission':'allowed', 'retention_policy_version':version, 'body_sha256':digest(body), 'extraction_sha256':digest(extraction), 'extraction_version':extraction_version, 'spans':decision['spans']}
                v3.verify_retained_bytes(record, receipt, body, extraction)
                files['bodies/'+binding] = body
                files['extractions/'+binding] = extraction
            else:
                record = {'binding_id':binding, 'snapshot_permission':permission, 'retention_policy_version':version, 'body_sha256':None, 'extraction_sha256':None, 'extraction_version':'EXTRACT-1', 'spans':{}}
        except transport.TransportError as exc:
            if str(exc) == 'budget_overflow': raise
            receipt = {'binding_id':binding, 'checked_at':checked_at, 'response_sha256':digest(b''), 'status_code':599, 'substantive':False, 'credential_free_https':False}
            record = {'binding_id':binding, 'snapshot_permission':'unavailable', 'retention_policy_version':version, 'body_sha256':None, 'extraction_sha256':None, 'extraction_version':'EXTRACT-1', 'spans':{}}
        v3.validate_receipt(receipt); v3.validate_evidence(record)
        receipts.append(receipt); evidence.append(record)
    manifest = {'schema_version':v3.VERSIONS['acquisition'], 'priority_selection_sha256':selection_sha256, 'observer_id':observer_id, 'shard_id':shard_id, 'row_count':len(rows)}
    files.update({'manifest.json':canonical_json_bytes(manifest), 'transport-receipts.jsonl':_jsonl(receipts), 'evidence-records.jsonl':_jsonl(evidence)})
    publish_package(Path(output_parent) / output_leaf, files)
    return verify_shard(selection_root, selection_sha256, shard_id, observer_id, retention_policy_root, retention_policy_sha256, Path(output_parent) / output_leaf)


def _read_v3_file(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        before = os.fstat(fd)
        named = path.stat(follow_symlinks=False)
        fields = ('st_dev', 'st_ino', 'st_mode', 'st_uid', 'st_nlink', 'st_size', 'st_mtime_ns', 'st_ctime_ns')
        if (not stat.S_ISREG(before.st_mode) or before.st_uid != os.getuid() or
                before.st_nlink != 1 or stat.S_IMODE(before.st_mode) != 0o600 or
                before.st_size > BOUNDS['decoded_bytes'] or
                any(getattr(before, f) != getattr(named, f) for f in fields)):
            raise ValueError('unsafe-file')
        chunks = []
        remaining = before.st_size
        while remaining:
            chunk = os.read(fd, min(65536, remaining))
            if not chunk: raise ValueError('file-changed')
            chunks.append(chunk)
            remaining -= len(chunk)
        after = os.fstat(fd)
        named = path.stat(follow_symlinks=False)
        if any(getattr(before, f) != getattr(after, f) or getattr(before, f) != getattr(named, f) for f in fields):
            raise ValueError('file-changed')
        return b''.join(chunks)
    finally:
        os.close(fd)


def verify_shard(selection_root, selection_sha256, shard_id, observer_id, retention_policy_root, retention_policy_sha256, shard_root):
    v3.role_identifier(observer_id)
    rows, version, policy = _inputs(selection_root, selection_sha256, shard_id, retention_policy_root, retention_policy_sha256)
    root = custody._strict_root(Path(shard_root))
    # Discover only expected names; _readback rejects extras, symlinks and unsafe modes.
    fixed = ['manifest.json', 'transport-receipts.jsonl', 'evidence-records.jsonl', 'SHA256SUMS']
    files = {name:custody._read(root/name, allow_empty=True) for name in fixed}
    manifest = v3.parse_canonical_json(files['manifest.json'])
    v3.validate_acquisition_manifest(manifest)
    if manifest != {'schema_version':v3.VERSIONS['acquisition'], 'priority_selection_sha256':selection_sha256, 'observer_id':observer_id, 'shard_id':shard_id, 'row_count':len(rows)}: raise ValueError('manifest')
    receipts = v3.parse_canonical_jsonl(files['transport-receipts.jsonl']); records = v3.parse_canonical_jsonl(files['evidence-records.jsonl'])
    if len(receipts) != len(rows) or len(records) != len(rows): raise ValueError('row-count')
    for directory in ('bodies', 'extractions'):
        if (root / directory).exists(): custody._strict_root(root / directory)
    for row, receipt, record in zip(rows, receipts, records):
        v3.validate_receipt(receipt); v3.validate_evidence(record)
        bid = row['binding_id']; decision = policy.get(bid, {'snapshot_permission':'unavailable', 'spans':{}})
        if receipt['binding_id'] != bid or record['binding_id'] != bid or record['retention_policy_version'] != version: raise ValueError('row-binding')
        failed = not receipt['substantive'] and not receipt['credential_free_https'] and receipt['status_code'] == 599 and receipt['response_sha256'] == digest(b'')
        if not failed and (not receipt['substantive'] or not receipt['credential_free_https'] or not 200 <= receipt['status_code'] < 300): raise ValueError('receipt')
        if record['snapshot_permission'] != ('unavailable' if failed else decision['snapshot_permission']) or record['spans'] != (decision['spans'] if record['snapshot_permission'] == 'allowed' else {}): raise ValueError('policy-mismatch')
        if record['snapshot_permission'] == 'allowed':
            for prefix in ('bodies/', 'extractions/'):
                name = prefix + bid
                # _readback uses bounded, race-checked reads for the final verification.
                files[name] = _read_v3_file(root/name)
            v3.verify_retained_bytes(record, receipt, files['bodies/'+bid], files['extractions/'+bid])
        else: v3.verify_retained_bytes(record, receipt, None, None)
    expected = package_files({k:v for k,v in files.items() if k != 'SHA256SUMS'})
    if expected != files: raise ValueError('checksums')
    _readback(root, expected)
    return {'shard_id':shard_id, 'row_count':len(rows), 'retained_count':sum(r['snapshot_permission']=='allowed' for r in records)}
