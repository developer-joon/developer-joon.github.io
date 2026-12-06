#!/usr/bin/env python3
"""Compile synthetic certification mechanisms; live routes remain blocked.

Task 15 blockers are deliberate: provider HTTPS/authentication and response
shapes are unvalidated, fee stage semantics are unstructured, and statistics
lack a stable qualification code.  Live collection therefore fails before
credential access or transport construction.
"""
from __future__ import annotations

import argparse
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import sys
import uuid
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker

if __package__ in {None, ""}:
    ROOT=Path(__file__).resolve().parents[2]
    if str(ROOT) not in sys.path: sys.path.insert(0,str(ROOT))
    from scripts.data_atlas.collect import ADAPTERS, CollectionError, _canonical_private_directory, _rename_noreplace
else:
    from .collect import ADAPTERS, CollectionError, _canonical_private_directory, _rename_noreplace

SERVICE="certifications"
SOURCE_IDS=("hrdkorea-ntq-exam-fees","hrdkorea-ntq-exam-schedules","hrdkorea-ntq-qualification-metadata","hrdkorea-ntq-qualification-statistics")
METADATA,SCHEDULES,FEES,STATISTICS=SOURCE_IDS[2],SOURCE_IDS[1],SOURCE_IDS[0],SOURCE_IDS[3]
SOURCE_BINDINGS={
    FEES:("15003029","https://openapi.q-net.or.kr/api/service/rest/InquiryTestInformationNTQSVC/getFeeList"),
    SCHEDULES:("15003029","https://openapi.q-net.or.kr/api/service/rest/InquiryTestInformationNTQSVC/getJMList"),
    METADATA:("15003024","https://openapi.q-net.or.kr/api/service/rest/InquiryListNationalQualifcationSVC/getList"),
    STATISTICS:("15089380","https://openapi.q-net.or.kr/api/service/rest/InquiryQualPassRateSVC/getList"),
}
STAGES={"written":0,"practical":1,"interview":2}
MAX_BYTES=16*1024*1024; MAX_ROWS=1_000_000
RFC3339=re.compile(r"\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)\Z")
DATASET=re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}\Z")

class CertificationError(ValueError): pass

def canonical_bytes(value:Any)->bytes:
    return (json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(",",":"))+"\n").encode()

def _exact(v,keys,label):
    if not isinstance(v,dict) or set(v)!=set(keys): raise CertificationError(f"invalid {label}")
def _text(v,label,maxlen=512):
    if not isinstance(v,str) or not v or v!=v.strip() or len(v)>maxlen or "\0" in v: raise CertificationError(f"invalid {label}")
    return v
def _timestamp(v,label="timestamp"):
    _text(v,label,40)
    if not RFC3339.fullmatch(v): raise CertificationError(f"invalid {label}")
    try: parsed=datetime.fromisoformat(v.replace("Z","+00:00"))
    except ValueError: raise CertificationError(f"invalid {label}") from None
    if parsed.utcoffset() is None: raise CertificationError(f"invalid {label}")
    return parsed.astimezone(timezone.utc)
def _calendar(v,label):
    if v is None:return None
    _text(v,label,10)
    try: date.fromisoformat(v)
    except ValueError: raise CertificationError(f"invalid {label}") from None
    return v
def _integer(v,label,low=0,high=9_007_199_254_740_991):
    if isinstance(v,bool) or not isinstance(v,int) or not low<=v<=high: raise CertificationError(f"invalid {label}")
    return v
def _decimal(raw,label):
    if not isinstance(raw,str) or not re.fullmatch(r"(?:0|[1-9]\d*)(?:\.\d+)?",raw): raise CertificationError(f"invalid {label}")
    try: n=Decimal(raw)
    except InvalidOperation: raise CertificationError(f"invalid {label}") from None
    if not n.is_finite() or n<0:return (_ for _ in ()).throw(CertificationError(f"invalid {label}"))
    return n

def _sourced(n,unit,source):
    if n is None:return {"status":"missing","value":None,"unit":unit,"sourceRefs":[source]}
    value=int(n) if n==n.to_integral() else float(n)
    return {"status":"reported_zero" if value==0 else "reported_value","value":value,"unit":unit,"sourceRefs":[source]}
def _freshness(observed,generated,stale,expire):
    age=max(0,(generated-observed).total_seconds()/3600)
    state="fresh" if age<=stale else "stale" if age<=expire else "expired"
    return {"state":state,"staleAfterHours":stale,"expireAfterHours":expire}
def _validate_dates(values):
    actual=[x for x in values if x is not None]
    if actual!=sorted(actual):raise CertificationError("invalid date order")
def _read_json(path:Path):
    try:
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC); info=os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size>MAX_BYTES:raise CertificationError("invalid fixture")
        data=os.read(fd,MAX_BYTES+1); os.close(fd)
        if len(data)!=info.st_size or data.startswith(b"\xef\xbb\xbf"):raise CertificationError("invalid fixture")
        def pairs(items):
            out={}
            for k,v in items:
                if k in out:raise CertificationError("invalid fixture")
                out[k]=v
            return out
        return json.loads(data.decode("utf-8","strict"),object_pairs_hook=pairs)
    except CertificationError:raise
    except (OSError,UnicodeError,json.JSONDecodeError):raise CertificationError("invalid fixture") from None

def load_fixture(path:Path,accept_synthetic=False):
    v=_read_json(path); _exact(v,{"schemaVersion","fixtureKind","mode","scopeText","generatedAt","sources"},"fixture")
    if v["schemaVersion"]!="certifications-fixture-v1" or v["fixtureKind"]!="synthetic" or v["mode"]!="synthetic":raise CertificationError("invalid fixture")
    if not accept_synthetic:raise CertificationError("synthetic input requires explicit acceptance")
    _text(v["scopeText"],"scope",4000); _timestamp(v["generatedAt"])
    if "not real" not in v["scopeText"].lower():raise CertificationError("invalid synthetic scope")
    if not isinstance(v["sources"],dict) or set(v["sources"])!=set(SOURCE_IDS):raise CertificationError("invalid source coverage")
    total=0
    for source in SOURCE_IDS:
        rows=v["sources"][source]
        if not isinstance(rows,list) or total>MAX_ROWS-len(rows):raise CertificationError("invalid fixture rows")
        total+=len(rows)
    return v

def parse_metadata_rows(rows):
    keys={"qualgbcd","qualgbnm","seriescd","seriesnm","jmcd","jmfldnm","obligfldcd","obligfldnm","mdobligfldcd","mdobligfldnm"}; out={}
    if not isinstance(rows,list):raise CertificationError("invalid metadata")
    for row in rows:
        _exact(row,keys,"metadata row")
        for v in row.values():_text(v,"metadata field")
        if row["qualgbcd"]!="T":raise CertificationError("excluded qualification population")
        normalized={"qualificationId":row["jmcd"],"name":row["jmfldnm"],"grade":row["seriesnm"],"jobField":row["obligfldnm"]}
        prior=out.get(row["jmcd"])
        if prior is not None and prior!=normalized:raise CertificationError("divergent qualification duplicate")
        out[row["jmcd"]]=normalized
    return [out[k] for k in sorted(out)]

def parse_schedule_rows(rows,qualification_id,source_observed_at):
    keys={"jmfldmm","implplannm","docregstartdt","docregenddt","docexamstartdt","docexamenddt","docpassdt","docsubmitstartdt","docsubmitenddt","pracregstartdt","pracregenddt","pracexamstartdt","pracexamenddt","pracpassstartdt","pracpassenddt","obligfldcd","obligfldnm","mdobligfldcd","mdobligfldnm"}
    _text(qualification_id,"qualification");_timestamp(source_observed_at);out=[]
    for row in rows:
        _exact(row,keys,"schedule row")
        for v in row.values():_text(v,"schedule field")
        m=re.fullmatch(r"(\d{4})년\s*(\d{1,3})회",row["implplannm"])
        if not m:raise CertificationError("unsupported schedule mapping")
        def d(k):
            raw=row[k]
            try:return date(int(raw[:4]),int(raw[4:6]),int(raw[6:8])).isoformat() if re.fullmatch(r"\d{8}",raw) else (_ for _ in ()).throw(ValueError())
            except ValueError:raise CertificationError("invalid schedule date") from None
        groups=(("written",("docregstartdt","docregenddt","docexamstartdt","docexamenddt","docpassdt")),("practical",("pracregstartdt","pracregenddt","pracexamstartdt","pracexamenddt","pracpassenddt")))
        for stage,names in groups:
            values=[d(x) for x in names];_validate_dates(values)
            out.append({"qualificationId":qualification_id,"year":int(m.group(1)),"round":int(m.group(2)),"stage":stage,"registrationStart":values[0],"registrationEnd":values[1],"examStart":values[2],"examEnd":values[3],"resultDate":values[4],"sourceObservedAt":source_observed_at})
    return out

def parse_fee_rows(rows):
    keys={"jmfldnm","infogb","contents","obligfldcd","obligfldnm","mdobligfldcd","mdobligfldnm"}
    for row in rows:
        _exact(row,keys,"fee row")
        for v in row.values():_text(v,"fee field")
    return {"rows":[],"quarantined":len(rows)}

def parse_statistics_rows(rows):
    keys={"examPassCnt","examTypCcd","grdNm","implSeq","implYy","jmFldNm","passRate","recptNoCnt"};zero=0
    for row in rows:
        _exact(row,keys,"statistics row")
        for v in row.values():_text(v,"statistics field")
        examinees=_decimal(row["recptNoCnt"],"examinees");passed=_decimal(row["examPassCnt"],"passed");rate=_decimal(row["passRate"],"pass rate")
        if examinees!=examinees.to_integral() or passed!=passed.to_integral() or passed>examinees or rate>100:raise CertificationError("invalid statistics row")
        if examinees==0: zero+=1
        elif abs(rate-(passed/examinees*100))>Decimal("0.1"):raise CertificationError("invalid pass rate")
    return {"rows":[],"quarantined":len(rows),"zeroDenominatorRows":zero}

def _normalize_fixture(v,dataset_version,generated_at):
    generated=_timestamp(generated_at,"generated timestamp"); sources=v["sources"]
    metadata={r["qualificationId"]:r for r in sources[METADATA]}; records=[]
    if len(metadata)!=len(sources[METADATA]):raise CertificationError("duplicate metadata")
    if any(r.get("qualificationId") not in metadata for source in (SCHEDULES,FEES,STATISTICS) for r in sources[source]):
        raise CertificationError("unlinked qualification source row")
    for qid,m in sorted(metadata.items()):
        _exact(m,{"qualificationId","name","grade","jobField","officialUrl","sourceObservedAt"},"synthetic metadata")
        for k in ("qualificationId","name","grade","jobField","officialUrl"):_text(m[k],k,2048)
        _timestamp(m["sourceObservedAt"])
        if not m["officialUrl"].startswith("https://"):raise CertificationError("invalid official URL")
        schedules=[]
        for r in sources[SCHEDULES]:
            _exact(r,{"qualificationId","year","round","stage","registrationStart","registrationEnd","examStart","examEnd","resultDate","sourceObservedAt"},"synthetic schedule")
            if r["qualificationId"]!=qid:continue
            _integer(r["year"],"year",1900,2200);_integer(r["round"],"round",1,100)
            if r["stage"] not in STAGES:raise CertificationError("invalid stage")
            ds=[_calendar(r[k],k) for k in ("registrationStart","registrationEnd","examStart","examEnd","resultDate")];_validate_dates(ds); observed=_timestamp(r["sourceObservedAt"])
            schedules.append({k:r[k] for k in ("year","round","stage","registrationStart","registrationEnd","examStart","examEnd","resultDate")}|{"sourceRefs":[SCHEDULES],"sourceObservedAt":r["sourceObservedAt"],"freshness":_freshness(observed,generated,48,168)})
        statistics=[]
        for r in sources[STATISTICS]:
            _exact(r,{"qualificationId","year","round","stage","examinees","passed","passRate","sourceObservedAt"},"synthetic statistics")
            if r["qualificationId"]!=qid:continue
            _integer(r["year"],"year",1900,2200);_integer(r["round"],"round",1,100)
            if r["stage"] not in STAGES:raise CertificationError("invalid stage")
            ex=_decimal(r["examinees"],"examinees");pa=_decimal(r["passed"],"passed");rate=None if r["passRate"] is None else _decimal(r["passRate"],"pass rate")
            if ex!=ex.to_integral() or pa!=pa.to_integral() or pa>ex or (ex==0 and rate is not None) or (ex>0 and rate is not None and abs(rate-pa/ex*100)>Decimal("0.1")):raise CertificationError("invalid statistics")
            observed=_timestamp(r["sourceObservedAt"])
            statistics.append({"year":r["year"],"round":r["round"],"stage":r["stage"],"examinees":_sourced(ex,"people",STATISTICS),"passed":_sourced(pa,"people",STATISTICS),"passRate":_sourced(rate,"percent",STATISTICS),"sourceRefs":[STATISTICS],"sourceObservedAt":r["sourceObservedAt"],"freshness":_freshness(observed,generated,9600,19200)})
        fees=[]
        for r in sources[FEES]:
            _exact(r,{"qualificationId","stage","amount","sourceObservedAt"},"synthetic fee")
            if r["qualificationId"]!=qid:continue
            if r["stage"] not in STAGES:raise CertificationError("invalid stage")
            amount=_decimal(r["amount"],"fee");_timestamp(r["sourceObservedAt"])
            fees.append({"stage":r["stage"],"amount":_sourced(amount,"KRW",FEES),"sourceRefs":[FEES],"sourceObservedAt":r["sourceObservedAt"]})
        schedules.sort(key=lambda x:(x["year"],x["round"],STAGES[x["stage"]]));statistics.sort(key=lambda x:(x["year"],x["round"],STAGES[x["stage"]]));fees.sort(key=lambda x:STAGES[x["stage"]])
        if len({(x["year"],x["round"],x["stage"]) for x in schedules})!=len(schedules) or len({(x["year"],x["round"],x["stage"]) for x in statistics})!=len(statistics) or len({x["stage"] for x in fees})!=len(fees):raise CertificationError("duplicate partition")
        payload_hashes={s:hashlib.sha256(canonical_bytes({"rows":sources[s]})).hexdigest() for s in SOURCE_IDS}
        projection={"qualificationId":qid,"name":m["name"],"grade":m["grade"],"jobField":m["jobField"],"schedulePartitions":schedules,"statisticsPartitions":statistics,"fees":fees,"officialUrl":m["officialUrl"]}
        observed=max((r["sourceObservedAt"] for s in SOURCE_IDS for r in sources[s] if r.get("qualificationId")==qid),default=m["sourceObservedAt"])
        records.append({"schemaVersion":"certification-v1","id":qid,"recordState":"in_scope","sourceRefs":list(SOURCE_IDS),"sourceObservedAt":observed,"sourcePayloadSha256":hashlib.sha256(canonical_bytes(payload_hashes)).hexdigest(),"projectionSha256":hashlib.sha256(canonical_bytes(projection)).hexdigest(),"licenseRefs":[],**projection})
    return records

def compile_fixture(path,dataset_version,generated_at,accept_synthetic=False):
    if not isinstance(dataset_version,str) or not DATASET.fullmatch(dataset_version):raise CertificationError("invalid dataset version")
    v=load_fixture(path,accept_synthetic); records=_normalize_fixture(v,dataset_version,generated_at)
    payloads=[]; counts={}
    for s in SOURCE_IDS:
        body=canonical_bytes({"rows":v["sources"][s]});payloads.append({"content":body,"sourceId":s,"pageIdentity":s+":"+hashlib.sha256(body).hexdigest(),"rowCount":len(v["sources"][s])});counts[s]={"providerRowCount":len(v["sources"][s]),"candidateRecordCount":sum(1 for r in records if s in r["sourceRefs"]),"payloadSha256":hashlib.sha256(body).hexdigest(),"partitionCount":sum(len(r["schedulePartitions"] if s==SCHEDULES else r["statisticsPartitions"] if s==STATISTICS else r["fees"] if s==FEES else [r]) for r in records),"quarantinedCount":0}
    receipt={"schemaVersion":"certification-compilation-receipt-v1","mode":"synthetic","scopeText":v["scopeText"],"generatedAt":generated_at,"datasetVersion":dataset_version,"generatorVersion":"certifications-v1","generatorCommit":_commit(),"sourceCounts":counts,"candidateRecordCount":len(records),"operationalBlockers":["credential unavailable","HTTPS transport unvalidated","provider response schemas unvalidated","fee stage mapping unvalidated","statistics stable qualification binding unavailable"]}
    return records,receipt,payloads

def _commit():
    import subprocess
    try:
        x=subprocess.run(["git","rev-parse","HEAD"],cwd=Path(__file__).resolve().parents[2],capture_output=True,text=True,timeout=5,check=True).stdout.strip();return x if re.fullmatch(r"[a-f0-9]{40}",x) else None
    except Exception:return None

def build_candidate_files(records,receipt,dataset_version,schema_bytes):
    try:
        schema=json.loads(schema_bytes);Draft202012Validator.check_schema(schema); validator=Draft202012Validator(schema,format_checker=FormatChecker())
        for r in records:
            errors=list(validator.iter_errors(r))
            if errors:raise CertificationError("invalid certification record")
    except CertificationError:raise
    except Exception:raise CertificationError("invalid certification schema") from None
    shard={"schemaVersion":"shard-v1","service":SERVICE,"datasetVersion":dataset_version,"shard":"0000","records":records}
    index={"schemaVersion":"search-index-v1","service":SERVICE,"datasetVersion":dataset_version,"records":[{"id":r["id"],"shard":"shards/0000.json","label":r["name"],"searchTokens":sorted(set([r["name"],r["qualificationId"]]))} for r in records]}
    values={"compilation/certification-receipt.json":(receipt,0),"schemas/certification-v1.schema.json":(None,0),"search-index.json":(index,0),"shards/0000.json":(shard,len(records))}
    return [{"path":p,"bytes":schema_bytes if v is None else canonical_bytes(v),"rows":n} for p,(v,n) in sorted(values.items())]

class CertificationAdapter:
    def preflight(self,context):
        if tuple(sorted(s["sourceId"] for s in context.sources))!=SOURCE_IDS:raise CertificationError("invalid certification source coverage")
        for s in context.sources:
            dataset,endpoint=SOURCE_BINDINGS[s["sourceId"]]
            if (s.get("service")!=SERVICE or s.get("officialDatasetId")!=dataset
                    or [item.get("url") for item in s.get("endpoints",[])]!=[endpoint]):
                raise CertificationError("certification source binding rejected")
            permissions=s["reviewSeal"]["permissions"]
            if not all(permissions.get(k) is True for k in ("normalize","derive","redistribute")):raise CertificationError("certification permission rejected")
        if context.mode=="live":raise CertificationError("certification live collection unavailable")
    def fixture(self,context):
        records,receipt,payloads=compile_fixture(Path(context.fixture_input),context.dataset_version,context.generated_at,context.accept_synthetic_input)
        context._certification_records=records;context._certification_receipt=receipt
        summaries=[]
        for s in SOURCE_IDS:
            pages=[p for p in payloads if p["sourceId"]==s]; rows=sum(p["rowCount"] for p in pages)
            summaries.append({"sourceId":s,"declaredTotal":rows,"rowCount":rows,"pageCount":len(pages),"paginationClosure":True,"pageIdentities":[p["pageIdentity"] for p in pages]})
        return {"rawPayloads":payloads,"pageCount":len(payloads),"rowCount":sum(p["rowCount"] for p in payloads),"candidateRecordCount":len(records),"sources":summaries}
    def live(self,context):raise CertificationError("certification live collection unavailable")
    def normalize(self,raw_result,context):
        schema=(Path(__file__).resolve().parents[2]/"data/data-atlas/schemas/certification-v1.schema.json").read_bytes()
        return build_candidate_files(context._certification_records,context._certification_receipt,context.dataset_version,schema)
ADAPTER=CertificationAdapter();ADAPTERS[SERVICE]=ADAPTER

class _Parser(argparse.ArgumentParser):
    def error(self,message):raise CertificationError("invalid arguments")
def _parser():
    p=_Parser(add_help=False,allow_abbrev=False,exit_on_error=False);p.add_argument("--fixture",type=Path,required=True);p.add_argument("--dataset-version",required=True);p.add_argument("--generated-at",required=True);p.add_argument("--output",type=Path,required=True);p.add_argument("--accept-synthetic",action="store_true");return p
def _same_tree(path,files):
    actual={p.relative_to(path).as_posix():p.read_bytes() for p in path.rglob("*") if p.is_file()}; expected={f["path"]:f["bytes"] for f in files};return actual==expected
def main(argv=None):
    supplied=list(sys.argv[1:] if argv is None else argv)
    try:
        opts=[x.split("=",1)[0] for x in supplied if x.startswith("--")]
        if len(opts)!=len(set(opts)):raise CertificationError("invalid arguments")
        a=_parser().parse_args(supplied); records,receipt,_=compile_fixture(a.fixture,a.dataset_version,a.generated_at,a.accept_synthetic)
        expected=Path(os.path.realpath(os.environ.get("TMPDIR","/tmp")))/"data-atlas-candidates"/SERVICE/a.dataset_version
        if a.output!=expected:raise CertificationError("invalid candidate path")
        _canonical_private_directory(a.output.parent,"candidate parent"); schema=(Path(__file__).resolve().parents[2]/"data/data-atlas/schemas/certification-v1.schema.json").read_bytes();files=build_candidate_files(records,receipt,a.dataset_version,schema)
        if a.output.exists():
            if _same_tree(a.output,files):return 0
            raise CertificationError("output collision")
        stage=a.output.parent/f".stage-{uuid.uuid4().hex}";stage.mkdir(mode=0o700)
        try:
            for f in files:
                target=stage/f["path"];target.parent.mkdir(parents=True,exist_ok=True,mode=0o700);target.write_bytes(f["bytes"]);target.chmod(0o600)
            _rename_noreplace(stage,a.output)
        finally:shutil.rmtree(stage,ignore_errors=True)
        return 0
    except (CertificationError,CollectionError,OSError,argparse.ArgumentError):
        print("certifications: compilation-failed",file=sys.stderr);return 1
if __name__=="__main__":raise SystemExit(main())
