#!/usr/bin/env python3
"""Fixed-path independent priority evidence adjudication."""
import argparse
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts.operator_benefits import evidence_v3_authority as authority


def main(argv=None):
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest='command', required=True)
    for name in ('init', 'seal', 'verify'):
        sub = commands.add_parser(name)
        sub.add_argument('--shard', required=True, choices=[f'{n:02d}' for n in range(10)])
        if name != 'init': sub.add_argument('--decision-sha256', required=True)
        if name == 'verify': sub.add_argument('--evidence-authority-package-sha256', required=True)
    args = vars(parser.parse_args(argv))
    command = args.pop('command')
    try: result = getattr(authority, command)(**args)
    except (Exception, KeyboardInterrupt):
        print('adjudication failed', file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True, separators=(',', ':')))
    return 0

if __name__ == '__main__': sys.exit(main())
