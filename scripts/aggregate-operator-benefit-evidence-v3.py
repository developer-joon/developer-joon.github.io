#!/usr/bin/env python3
"""Build or verify a pinned priority evidence aggregate."""
import argparse
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts.operator_benefits import evidence_v3_aggregate as aggregate


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError('arguments')


def main(argv=None):
    try:
        parser = Parser()
        commands = parser.add_subparsers(dest='command', required=True, parser_class=Parser)
        for command in ('build', 'verify'):
            sub = commands.add_parser(command)
            sub.add_argument('--selection-sha256', required=True)
            sub.add_argument('--shard-package-pin', nargs=2, action='append', required=True, metavar=('SHARD', 'SHA256'))
            sub.add_argument('--output', required=True)
            if command == 'verify': sub.add_argument('--priority-registry-sha256', required=True)
        args = vars(parser.parse_args(argv)); command = args.pop('command')
        args['package_pins'] = args.pop('shard_package_pin')
        result = getattr(aggregate, command)(**args)
    except (Exception, KeyboardInterrupt):
        print('AGGREGATE_FAILED', file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True, separators=(',', ':')))
    return 0

if __name__ == '__main__': sys.exit(main())
