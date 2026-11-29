"""Offline gate for the selector; the private baseline is operator-only."""
import builtins
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from scripts.tests import test_operator_benefit_evidence_v3_selection as fixtures

SCRIPT = Path(__file__).parents[1] / 'select-operator-benefit-evidence-v3.py'


def snapshot(root):
    result = {}
    for path in [root, *sorted(root.rglob('*'))]:
        st = path.lstat()
        result[str(path.relative_to(root))] = (st.st_dev, st.st_ino, st.st_mode, st.st_uid,
                                               st.st_gid, st.st_nlink, st.st_size,
                                               st.st_atime_ns, st.st_mtime_ns, st.st_ctime_ns)
    return result


def argv_for(args):
    argv = ['inspect']
    for key in ('authority_root', 'authority_manifest_sha256', 'assignment_sha256',
                'aggregate_root', 'aggregate_manifest_sha256', 'canonical_decisions_sha256'):
        argv.extend(('--' + key.replace('_', '-'), str(args[key])))
    for i, (root, pin) in enumerate(zip(args['reviewer_roots'], args['reviewer_manifest_sha256s'])):
        argv.extend((f'--reviewer-{i:02d}-root', str(root), f'--reviewer-{i:02d}-manifest-sha256', pin))
    return argv


class RealGateTests(unittest.TestCase):
    def test_synthetic_inspect_is_read_only_and_aggregate_only(self):
        fixture = fixtures.SelectionEndToEndTests(methodName='test_pins_and_counts_are_enforced')
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        for path in fixture.root.rglob("*"):
            if path.is_file():
                path.read_bytes()
        before = snapshot(fixture.root)
        spec = importlib.util.spec_from_file_location('real_gate_cli', SCRIPT)
        cli = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cli)
        stdout = io.StringIO()
        real_open = os.open
        real_builtin_open = builtins.open
        real_io_open = io.open
        def guard_open(open_fn):
            def guarded(file, mode="r", *args, **kwargs):
                if any(flag in mode for flag in "wax+"):
                    raise AssertionError("write open")
                return open_fn(file, mode, *args, **kwargs)
            return guarded
        def read_only_open(path, flags, *args, **kwargs):
            if flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND):
                raise AssertionError('write open')
            return real_open(path, flags, *args, **kwargs)
        with patch.object(os, 'open', side_effect=read_only_open), \
             patch.object(builtins, 'open', side_effect=guard_open(real_builtin_open)), \
             patch.object(io, 'open', side_effect=guard_open(real_io_open)), \
             patch.object(os, 'write', side_effect=AssertionError('write')), \
             patch.multiple(os, **{name: unittest.mock.Mock(side_effect=AssertionError(name)) for name in
                                   ('mkdir', 'rmdir', 'unlink', 'remove', 'rename', 'replace', 'link',
                                    'symlink', 'chmod', 'chown', 'utime', 'truncate', 'ftruncate')}), \
             patch.object(subprocess, 'Popen', side_effect=AssertionError('subprocess')), \
             patch.object(socket, 'socket', side_effect=AssertionError('network')), \
             patch.object(socket, 'create_connection', side_effect=AssertionError('network')), \
             patch.object(tempfile, 'mkstemp', side_effect=AssertionError('temp')), \
             patch.object(tempfile, 'mkdtemp', side_effect=AssertionError('temp')), \
             patch('importlib._bootstrap_external._write_atomic', side_effect=AssertionError('bytecode')), \
             contextlib.redirect_stdout(stdout):
            self.assertEqual(cli.main(argv_for(fixture.args), _test_only_counts=fixture.args['counts']), 0)
        self.assertEqual(snapshot(fixture.root), before)
        result = json.loads(stdout.getvalue())
        self.assertEqual(set(result), {'baseline_v2_binding_count', 'priority_selected_count',
                                      'selected_set_sha256', 'status', 'unselected_v2_rework_count'})
        self.assertEqual((result['baseline_v2_binding_count'], result['priority_selected_count'],
                          result['unselected_v2_rework_count']), (10, 2, 8))
        self.assertEqual(result['status'], 'untrusted_priority_leads')
        self.assertRegex(result['selected_set_sha256'], r'^[0-9a-f]{64}$')
        self.assertEqual(stdout.getvalue(), json.dumps(result, sort_keys=True, separators=(',', ':')) + '\n')
        self.assertEqual(fixture.selection.SelectionCounts(), fixture.selection.SelectionCounts(1205, 235, 970))

    def test_private_real_tree(self):
        if os.environ.get('PRIORITY_V3_RUN_REAL_GATE') != '1':
            self.skipTest('operator-only: private real-tree gate requires explicit opt-in and external pins; see runbook')
        names = {'authority_root': 'AUTHORITY_V5_ROOT', 'authority_manifest_sha256': 'AUTHORITY_V5_MANIFEST_SHA256',
                 'assignment_sha256': 'AUTHORITY_V5_ASSIGNMENT_SHA256', 'aggregate_root': 'AGGREGATE_V2_ROOT',
                 'aggregate_manifest_sha256': 'AGGREGATE_V2_MANIFEST_SHA256',
                 'canonical_decisions_sha256': 'AGGREGATE_V2_CANONICAL_DECISIONS_SHA256'}
        required = [*names.values(), *[f'REVIEWER_V2_{i:02d}_{suffix}' for i in range(10)
                                        for suffix in ('ROOT', 'MANIFEST_SHA256')]]
        if any(not os.environ.get(name) for name in required):
            self.skipTest('private real-tree paths or pins absent')
        args = {key: os.environ[name] for key, name in names.items()}
        args['reviewer_roots'] = [os.environ[f'REVIEWER_V2_{i:02d}_ROOT'] for i in range(10)]
        args['reviewer_manifest_sha256s'] = [os.environ[f'REVIEWER_V2_{i:02d}_MANIFEST_SHA256'] for i in range(10)]
        result = subprocess.run(['/usr/bin/python3', '-I', '-B', '-s', str(SCRIPT), *argv_for(args)],
                                capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 0, 'private gate failed')
        self.assertEqual(result.stderr, '')
        summary = json.loads(result.stdout)
        self.assertEqual(set(summary), {'baseline_v2_binding_count', 'priority_selected_count', 'selected_set_sha256',
                                        'status', 'unselected_v2_rework_count'})
        self.assertEqual((summary['baseline_v2_binding_count'], summary['priority_selected_count'],
                          summary['unselected_v2_rework_count'], summary['status']),
                         (1205, 235, 970, 'untrusted_priority_leads'))
        self.assertRegex(summary['selected_set_sha256'], r'^[0-9a-f]{64}$')
        self.assertEqual(result.stdout, json.dumps(summary, sort_keys=True, separators=(',', ':')) + '\n')
