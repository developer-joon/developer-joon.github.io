"""Test-only fixed importer boundary; never selected by the production controller."""
import importlib.util
import json
import sys
from pathlib import Path

repo=Path(__file__).resolve().parents[3]
spec=importlib.util.spec_from_file_location('task13_controller',repo/'scripts/task13-operator-workflow.py')
controller=importlib.util.module_from_spec(spec)
spec.loader.exec_module(controller)
# Exercise the fixed dependency boundary without requiring the production Node
# installation or a database. The production controller never selects this adapter.
setattr(controller,'NODE',controller.PYTHON)
real_child=controller.child

def fake_importer(argv,root,head):
    if len(argv)>1 and argv[1]==str(repo/'scripts/apply-operator-benefit-import.mjs'):
        values={argv[i][2:]:argv[i+1] for i in range(3,len(argv),2)}
        mode=argv[2][2:]
        result={'protocol':'operator-import-result/v1','mode':mode,'status':'applied',
                'request_key':values['request-key'],'batch_id':values['batch-id'],
                'request_sha256':'a'*64,'reviewed_item_count':1,'publication_count':1,
                'source_count':1,'catalog_sha256':controller.CATALOG,'full_readback':True,
                'rollback_verified':mode=='dry-run'}
        return (json.dumps(result,separators=(',',':'))+'\n').encode(),b''
    return real_child(argv,root,head)

controller.child=fake_importer
try: controller.main()
except Exception: print('workflow:rejected',file=sys.stderr); raise SystemExit(1)
