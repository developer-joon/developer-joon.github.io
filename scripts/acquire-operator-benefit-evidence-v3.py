#!/usr/bin/env python3
"""Acquire and verify one pinned private evidence shard."""
import argparse
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts.operator_benefits import evidence_v3_acquisition as acquisition
from scripts.operator_benefits import evidence_v3_transport as transport


def main(argv=None):
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest='command', required=True)
    for command in ('acquire-shard', 'verify-shard'):
        sub = commands.add_parser(command)
        for name in ('selection-root', 'selection-sha256', 'shard-id', 'observer-id', 'retention-policy-root', 'retention-policy-sha256'):
            sub.add_argument('--' + name, required=True)
        if command == 'acquire-shard':
            for name in ('output-parent', 'output-leaf', 'checked-at'): sub.add_argument('--' + name, required=True)
        else: sub.add_argument('--shard-root', required=True)
    args = vars(parser.parse_args(argv)); command = args.pop('command')
    try:
        if command == 'acquire-shard': args['fetcher'] = transport.fetch
        result = getattr(acquisition, 'acquire_shard' if command == 'acquire-shard' else 'verify_shard')(**args)
    except (Exception, KeyboardInterrupt):
        print('acquisition failed', file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True, separators=(',', ':')))
    return 0

if __name__ == '__main__': sys.exit(main())
