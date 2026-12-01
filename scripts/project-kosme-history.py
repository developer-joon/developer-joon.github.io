"""Print the public projection: python3 project-kosme-history.py IMPORT_DIR OBSERVATIONS_JSONL.

Only import publications select facts. The receipt-bound observation supplies the
employer and vacancy scope omitted by the import serializer, never extra claims.
"""
import hashlib
import json
import re
import sys
from pathlib import Path


def pinned(path, digest):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f'Unexpected input: {path.name}')
    return data


def records(data):
    return [json.loads(line) for line in data.splitlines()]


def project(folder, observations):
    batch = json.loads(pinned(folder / 'import-batch.json', '4a56cfd04eb585112921942ceda8120d5ce19cecab73b70b72112752b10dc100'))
    publications = records(pinned(folder / 'operator-publications.jsonl', '54d14c642b262916135ad2d66c40a092e21669ab0c09670eaa75aae508d2fbca'))
    contexts = {(r['company_id'], r['statement']): r for r in records(pinned(observations, 'c25a9964e04f08db1cf30e21853f54b787486f0d0685b5de287b781ab1835244'))}
    approved = set(batch['approved_ids'])
    rejected = {r['candidate_id'] for r in batch['rejected_decisions']}
    if approved & rejected or {p['candidate_id'] for p in publications} != approved or len(publications) != len(approved):
        raise ValueError('Import decisions and publication inventory differ')
    rows = []
    for p in publications:
        context = contexts[p['company_id'], p['description']]
        statement = re.fullmatch(r'중소벤처기업진흥공단 자료: ([\d-]+) 등록 공고\(15100246, CSV (\d+)행\)에 한해 (.+) 안내\. 현재 전 직원 제도라는 뜻은 아님\.', p['description'])
        scope = re.fullmatch(r'등록 당시 해당 공고만: (.+)\. 고용형태: (.+)\.', context['eligibility_note'])
        if not statement or not scope or p['currentness'] != 'historical' or p['condition_text'] or p['eligibility_text']:
            raise ValueError('Unexpected vacancy scope')
        date, record, benefit = statement.groups()
        job, employment = scope.groups()
        rows.append(dict(companyId=p['company_id'], employer=context['legal_name'], date=date, record=int(record), job=job.removeprefix('[일자리매칭플랫폼]').strip(), employment=employment, benefit=benefit))
    return sorted(rows, key=lambda r: (r['employer'], r['record'], r['benefit']))


if __name__ == '__main__':
    print(json.dumps(project(Path(sys.argv[1]), Path(sys.argv[2])), ensure_ascii=False, indent=2))
