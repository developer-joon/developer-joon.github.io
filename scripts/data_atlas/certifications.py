#!/usr/bin/env python3
"""Compile synthetic fixtures or verified production certification inputs."""
from __future__ import annotations

import argparse
import codecs
import csv
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
import hashlib
import hmac
import io
import json
import os
from pathlib import Path
import re
import shutil
import stat
import sys
import uuid
import subprocess
import time
import urllib.parse
import xml.etree.ElementTree as ET
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker

if __package__ in {None, ""}:
    ROOT=Path(__file__).resolve().parents[2]
    if str(ROOT) not in sys.path: sys.path.insert(0,str(ROOT))
    from scripts.data_atlas.collect import ADAPTERS, CollectionError, _load_registry, _rename_noreplace, _safe_output_parent, _validate_source, HTTPStatusError, AdapterContext
else:
    from .collect import ADAPTERS, CollectionError, _load_registry, _rename_noreplace, _safe_output_parent, _validate_source, HTTPStatusError, AdapterContext

SERVICE="certifications"
SOURCE_IDS=("hrdkorea-ntq-exam-fees","hrdkorea-ntq-exam-schedules","hrdkorea-ntq-qualification-metadata","hrdkorea-ntq-qualification-statistics")
PRODUCTION_SOURCE_IDS=("hrdkorea-ntq-current-items-file","hrdkorea-ntq-general-schedule-2026")
CURRENT_ITEMS,GENERAL_SCHEDULE=PRODUCTION_SOURCE_IDS
METADATA,SCHEDULES,FEES,STATISTICS=SOURCE_IDS[2],SOURCE_IDS[1],SOURCE_IDS[0],SOURCE_IDS[3]
SOURCE_BINDINGS={
    FEES:("15003029","https://openapi.q-net.or.kr/api/service/rest/InquiryTestInformationNTQSVC/getFeeList"),
    SCHEDULES:("15003029","https://openapi.q-net.or.kr/api/service/rest/InquiryTestInformationNTQSVC/getJMList"),
    METADATA:("15003024","https://openapi.q-net.or.kr/api/service/rest/InquiryListNationalQualifcationSVC/getList"),
    STATISTICS:("15089380","https://openapi.q-net.or.kr/api/service/rest/InquiryQualPassRateSVC/getList"),
}
SOURCE_POLICY_PATH=Path(__file__).resolve().parents[2]/"data/data-atlas/certification-source-policy-v1.json"
SOURCE_POLICY_SHA256="9cd3e262c4b55d9f118a59f69f5e2564ee7d9cf9db6eba526f2a7d7f2db85fdd"
LIVE_UNAVAILABLE_REASON="source-readiness-unvalidated"
STAGES={"written":0,"practical":1,"interview":2}
MAX_BYTES=16*1024*1024; MAX_ROWS=1_000_000
RFC3339=re.compile(r"\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)\Z")
DATASET=re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}\Z")

class CertificationError(ValueError): pass

def _select_production_sources(sources):
    if not isinstance(sources,(list,tuple)):
        raise CertificationError("production source authority rejected")
    selected=[source for source in sources if isinstance(source,dict) and source.get("sourceId") in PRODUCTION_SOURCE_IDS]
    if ([source.get("sourceId") for source in selected]!=list(PRODUCTION_SOURCE_IDS)
            or any(source.get("service")!=SERVICE or source.get("status")!="approved" for source in selected)):
        raise CertificationError("production source authority rejected")
    return tuple(selected)

def _select_fixture_sources(sources):
    if not isinstance(sources,(list,tuple)):
        raise CertificationError("certification source authority rejected")
    selected=[source for source in sources if isinstance(source,dict) and source.get("sourceId") in SOURCE_IDS]
    if ([source.get("sourceId") for source in selected]!=list(SOURCE_IDS)
            or any(source.get("service")!=SERVICE or source.get("status")!="approved" for source in selected)):
        raise CertificationError("certification source authority rejected")
    return tuple(selected)

def _validate_source_authority(sources):
    if (not isinstance(sources,(list,tuple)) or len(sources)!=4
            or any(not isinstance(s,dict) or not isinstance(s.get("sourceId"),str) for s in sources)
            or tuple(sorted(s["sourceId"] for s in sources))!=SOURCE_IDS):
        raise CertificationError("certification source authority rejected")
    try:policy_bytes=SOURCE_POLICY_PATH.read_bytes()
    except OSError:raise CertificationError("certification source authority rejected") from None
    if hashlib.sha256(policy_bytes).hexdigest()!=SOURCE_POLICY_SHA256:
        raise CertificationError("certification source authority rejected")
    try: policy=json.loads(policy_bytes)
    except (UnicodeError,json.JSONDecodeError):raise CertificationError("certification source authority rejected") from None
    if not isinstance(policy,dict) or set(policy)!={"schemaVersion","sources"} or policy["schemaVersion"]!="certification-source-policy-v1" or not isinstance(policy["sources"],list):
        raise CertificationError("certification source authority rejected")
    expected={s["sourceId"]:s for s in policy["sources"] if isinstance(s,dict) and isinstance(s.get("sourceId"),str)}
    if tuple(sorted(expected))!=SOURCE_IDS or len(expected)!=4:
        raise CertificationError("certification source authority rejected")
    for source in sources:
        seal=source.get("reviewSeal")
        if not isinstance(seal,dict) or any(not seal.get(k) for k in ("requestPath","requestSha256","snapshotSha256","decisionSha256","reviewerActor","decidedAt","reviewRuleVersion","terms","attribution","notes")):
            raise CertificationError("certification source authority rejected")
        if source!=expected.get(source["sourceId"]):raise CertificationError("certification source authority rejected")
    return tuple(sources)

def _load_source_authority(path,sha256):
    try:value=_load_registry(str(path),sha256)
    except CollectionError:raise CertificationError("certification source authority rejected") from None
    return _validate_source_authority([s for s in value["sources"] if s.get("sourceId") in SOURCE_IDS])

def _validate_production_authority(sources):
    expected={
        CURRENT_ITEMS:("15082998","https://www.data.go.kr/data/15082998/fileData.do","https://www.data.go.kr/data/15082998/fileData.do",None,613),
        GENERAL_SCHEDULE:("15074408","https://www.data.go.kr/data/15074408/openapi.do","https://apis.data.go.kr/B490007/qualExamSchd/getQualExamSchdList","DATA_GO_KR_SERVICE_KEY",50),
    }
    if not isinstance(sources,(list,tuple)) or [s.get("sourceId") if isinstance(s,dict) else None for s in sources]!=list(PRODUCTION_SOURCE_IDS):
        raise CertificationError("production source authority rejected")
    for source in sources:
        dataset,document,endpoint,credential,page_size=expected[source["sourceId"]]
        seal=source.get("reviewSeal")
        if (source.get("service")!=SERVICE or source.get("officialDatasetId")!=dataset
                or source.get("canonicalDocumentUrl")!=document or source.get("status")!="approved"
                or not isinstance(source.get("endpoints"),list) or len(source["endpoints"])!=1
                or source["endpoints"][0].get("url")!=endpoint
                or source["endpoints"][0].get("credentialEnv")!=credential
                or source["endpoints"][0].get("maxPageSize")!=page_size
                or (source["sourceId"]==GENERAL_SCHEDULE and source["endpoints"][0].get("maxRequestsPerMinute")!=10)
                or not document.startswith("https://") or not endpoint.startswith("https://")
                or not isinstance(seal,dict) or not isinstance(seal.get("permissions"),dict)
                or seal["permissions"].get("normalize") is not True
                or seal["permissions"].get("redistribute") is not True):
            raise CertificationError("production source authority rejected")
        try:_validate_source(source)
        except CollectionError:raise CertificationError("production source authority rejected") from None
        if seal.get("attribution")!=source.get("license",{}).get("attribution"):
            raise CertificationError("production source authority rejected")
    return tuple(sources)

def preflight_production(sources, metadata_input, metadata_input_sha256=None, source_registry=None, source_registry_sha256=None, metadata_observed_at=None):
    _validate_production_authority(sources)
    root=Path(__file__).resolve().parents[2]
    registry=root/"data/data-atlas/sources.json"
    try:
        if Path(source_registry).resolve()!=registry or not re.fullmatch(r"[a-f0-9]{64}",source_registry_sha256 or ""):
            raise ValueError()
        env={k:v for k,v in os.environ.items() if k!="DATA_GO_KR_SERVICE_KEY"}
        result=subprocess.run(["node",str(root/"scripts/verify-data-atlas-sources.mjs"),"data/data-atlas/sources.json"],cwd=root,env=env,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=60,check=True)
        verified=json.loads(result.stdout)
        if verified.get("status")!="passed" or not hmac.compare_digest(verified.get("registrySha256", ""),source_registry_sha256):raise ValueError()
        loaded=_load_registry(str(registry),source_registry_sha256)
        actual=_select_production_sources(loaded["sources"])
        if actual!=tuple(sources):raise ValueError()
    except Exception:raise CertificationError("production source authority rejected") from None
    if not isinstance(metadata_input_sha256,str) or not re.fullmatch(r"[a-f0-9]{64}",metadata_input_sha256):raise CertificationError("invalid production metadata input")
    try:
        data=_read_regular(Path(metadata_input))
        parsed=parse_current_metadata_csv_bytes(data,metadata_input_sha256,metadata_observed_at,row_limit=MAX_ROWS)
        return parsed,data
    except Exception:raise CertificationError("invalid production metadata input") from None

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
def _timestamp_key(v,label="timestamp"):
    parsed=_timestamp(v,label)
    match=re.fullmatch(r"\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,9}))?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)",v)
    if match is None:raise CertificationError(f"invalid {label}")
    delta=parsed.replace(microsecond=0)-datetime(1970,1,1,tzinfo=timezone.utc)
    return (delta.days*86400+delta.seconds)*1_000_000_000+int((match.group(1) or "").ljust(9,"0") or "0")
def _observed(v,generated_v):
    observed=_timestamp_key(v,"source observation")
    if observed>_timestamp_key(generated_v,"generated timestamp"):
        raise CertificationError("future source observation")
    return observed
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
    if observed>generated:raise CertificationError("future source observation")
    age=generated-observed
    hour_ns=3_600_000_000_000
    state="fresh" if age<=stale*hour_ns else "stale" if age<=expire*hour_ns else "expired"
    return {"state":state,"staleAfterHours":stale,"expireAfterHours":expire}
def _validate_dates(values):
    registration_start,registration_end,exam_start,exam_end,result_date=values
    pairs=((registration_start,registration_end),(exam_start,exam_end))
    if any(start is not None and end is not None and start>end for start,end in pairs):
        raise CertificationError("invalid date order")
    registration=[value for value in (registration_start,registration_end) if value is not None]
    exams=[value for value in (exam_start,exam_end) if value is not None]
    if registration and exams and max(registration)>min(exams):raise CertificationError("invalid date order")
    # CBT results can be announced from the first exam day while the exam window continues.
    if exam_start is not None and result_date is not None and result_date<exam_start:raise CertificationError("invalid date order")
def _parse_json_bytes(data):
    def pairs(items):
        out={}
        for k,v in items:
            if k in out:raise CertificationError("invalid input")
            out[k]=v
        return out
    if data.startswith(b"\xef\xbb\xbf"):raise CertificationError("invalid input")
    return json.loads(data.decode("utf-8","strict"),object_pairs_hook=pairs)

def _read_json(path:Path):
    fd=None
    try:
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC); info=os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size>MAX_BYTES:raise CertificationError("invalid fixture")
        data=os.read(fd,MAX_BYTES+1)
        if len(data)!=info.st_size or data.startswith(b"\xef\xbb\xbf"):raise CertificationError("invalid fixture")
        depth=0;in_string=False;escaped=False
        for byte in data:
            if in_string:
                if escaped:escaped=False
                elif byte==0x5c:escaped=True
                elif byte==0x22:in_string=False
            elif byte==0x22:in_string=True
            elif byte in (0x7b,0x5b):
                depth+=1
                if depth>128:raise CertificationError("invalid fixture")
            elif byte in (0x7d,0x5d):depth-=1
            if depth<0:raise CertificationError("invalid fixture")
        if depth or in_string:raise CertificationError("invalid fixture")
        def pairs(items):
            out={}
            for k,v in items:
                if k in out:raise CertificationError("invalid fixture")
                out[k]=v
            return out
        return json.loads(data.decode("utf-8","strict"),object_pairs_hook=pairs)
    except CertificationError:raise
    except (OSError,UnicodeError,json.JSONDecodeError,RecursionError):raise CertificationError("invalid fixture") from None
    finally:
        if fd is not None:os.close(fd)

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

def parse_current_metadata_rows(rows,source_observed_at):
    """Normalize the current bulk list without inventing provider item codes."""
    _timestamp(source_observed_at,"source observation")
    keys={"자격구분코드","자격구분명","계열명","종목명"};out={}
    if not isinstance(rows,list):raise CertificationError("invalid current metadata")
    for row in rows:
        _exact(row,keys,"current metadata row")
        for value in row.values():_text(value,"current metadata field",256)
        if row["자격구분코드"]!="T" or row["자격구분명"]!="국가기술자격":
            raise CertificationError("excluded qualification population")
        identity=canonical_bytes([row["자격구분코드"],row["계열명"],row["종목명"]])
        record_id="hrdkorea-15082998-"+hashlib.sha256(identity).hexdigest()[:32]
        record={"schemaVersion":"certification-staged-metadata-v1","id":record_id,
                "identifierKind":"derived-source-row-key-v1","name":row["종목명"],
                "qualificationType":row["자격구분명"],"seriesName":row["계열명"],
                "sourceRefs":[CURRENT_ITEMS],"sourceObservedAt":source_observed_at,
                "coverage":{"metadata":"collected","itemSchedules":"not_collected","fees":"not_collected","statistics":"not_collected"}}
        if record_id in out:raise CertificationError("duplicate current metadata row")
        out[record_id]=record
    return [out[key] for key in sorted(out)]

def parse_current_metadata_csv_bytes(data,expected_sha256,source_observed_at,*,row_limit=MAX_ROWS):
    """Verify and normalize the official CP949 CSV without publishing raw rows."""
    try:
        if not isinstance(data,bytes) or not isinstance(expected_sha256,str) or not re.fullmatch(r"[a-f0-9]{64}",expected_sha256):raise ValueError()
        payload_sha256=hashlib.sha256(data).hexdigest()
        if not hmac.compare_digest(payload_sha256,expected_sha256):raise ValueError()
        if data.startswith((b"\xef\xbb\xbf",b"\xff\xfe",b"\xfe\xff")):raise ValueError()
        _timestamp(source_observed_at,"source observation")
        if isinstance(row_limit,bool) or not isinstance(row_limit,int) or not 0<row_limit<=MAX_ROWS:raise ValueError()
        text=codecs.decode(data,"cp949","strict")
        reader=csv.reader(io.StringIO(text,newline=""),strict=True)
        header=next(reader)
        expected_header=["자격구분코드","자격구분명","계열명","종목명"]
        if header!=expected_header:raise ValueError()
        rows=[];seen=set();technical_names=set();excluded=0
        valid_pairs={"T":"국가기술자격","S":"국가전문자격"}
        for values in reader:
            if len(rows)>=row_limit or len(values)!=4:raise ValueError()
            row=dict(zip(expected_header,values,strict=True))
            for value in values:_text(value,"current metadata field",256)
            code,name=values[:2]
            if valid_pairs.get(code)!=name:raise ValueError()
            key=tuple(values)
            if key in seen:raise ValueError()
            seen.add(key);rows.append(row)
            if code=="S":excluded+=1
            elif row["종목명"] in technical_names:raise ValueError()
            else:technical_names.add(row["종목명"])
        records=parse_current_metadata_rows([row for row in rows if row["자격구분코드"]=="T"],source_observed_at)
        return {"records":records,"sourceObservedAt":source_observed_at,"providerRowCount":len(rows),"candidateRecordCount":len(records),"excludedProfessionalCount":excluded,"payloadSha256":payload_sha256}
    except CertificationError:raise
    except (ValueError,UnicodeError,csv.Error,StopIteration):raise CertificationError("invalid production metadata input") from None

def parse_general_schedule_rows(rows,source_observed_at):
    """Build an unbound 2026 grade-level calendar; blanks remain unavailable."""
    _timestamp(source_observed_at,"source observation")
    keys={"description","implYy","implSeq","qualgbCd","qualgbNm","docRegStartDt","docRegEndDt","docExamStartDt","docExamEndDt","docPassDt","pracRegStartDt","pracRegEndDt","pracExamStartDt","pracExamEndDt","pracPassDt"}
    if not isinstance(rows,list):raise CertificationError("invalid general schedule")
    entries=[];seen=set()
    def schedule_date(raw,label):
        if raw=="":return None
        _text(raw,label,8)
        if not re.fullmatch(r"\d{8}",raw):raise CertificationError("invalid general schedule date")
        try:return date(int(raw[:4]),int(raw[4:6]),int(raw[6:])).isoformat()
        except ValueError:raise CertificationError("invalid general schedule date") from None
    for row in rows:
        _exact(row,keys,"general schedule row")
        for value in row.values():
            if not isinstance(value,str) or value!=value.strip() or "\0" in value:raise CertificationError("invalid general schedule field")
        if row["implYy"]!="2026" or row["qualgbCd"]!="T" or row["qualgbNm"]!="국가기술자격":raise CertificationError("excluded schedule population")
        try:round_number=int(row["implSeq"])
        except ValueError:raise CertificationError("invalid general schedule round") from None
        if not 0<=round_number<=9999 or str(round_number)!=row["implSeq"]:raise CertificationError("invalid general schedule round")
        written=[schedule_date(row[key],key) for key in ("docRegStartDt","docRegEndDt","docExamStartDt","docExamEndDt","docPassDt")]
        practical=[schedule_date(row[key],key) for key in ("pracRegStartDt","pracRegEndDt","pracExamStartDt","pracExamEndDt","pracPassDt")]
        _validate_dates(written);_validate_dates(practical)
        identity=tuple(row[key] for key in sorted(keys))
        if identity in seen:raise CertificationError("duplicate general schedule row")
        seen.add(identity)
        def group(values):return {"registrationStart":values[0],"registrationEnd":values[1],"examStart":values[2],"examEnd":values[3],"resultDate":values[4]}
        entries.append({"description":row["description"],"round":round_number,"qualificationTypeCode":"T","qualificationTypeName":"국가기술자격","written":group(written),"practicalOrInterview":group(practical)})
    entries.sort(key=lambda item:(item["round"],item["description"]))
    return {"schemaVersion":"certification-general-calendar-v1","year":2026,"binding":"general-not-item-specific","sourceRefs":[GENERAL_SCHEDULE],"sourceObservedAt":source_observed_at,"entries":entries}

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
    generated=_timestamp_key(generated_at,"generated timestamp"); sources=v["sources"]
    row_keys={
        METADATA:{"qualificationId","name","grade","jobField","officialUrl","sourceObservedAt"},
        SCHEDULES:{"qualificationId","year","round","stage","registrationStart","registrationEnd","examStart","examEnd","resultDate","sourceObservedAt"},
        STATISTICS:{"qualificationId","year","round","stage","examinees","passed","passRate","sourceObservedAt"},
        FEES:{"qualificationId","stage","amount","sourceObservedAt"},
    }
    for source in SOURCE_IDS:
        for row in sources[source]:_exact(row,row_keys[source],f"synthetic {source} row")
    for row in sources[METADATA]:
        for key in ("qualificationId","name","grade","jobField","officialUrl"):_text(row[key],key,2048)
        _observed(row["sourceObservedAt"],generated_at)
    metadata={r["qualificationId"]:r for r in sources[METADATA]}; records=[]
    if len(metadata)!=len(sources[METADATA]):raise CertificationError("duplicate metadata")
    if any(r.get("qualificationId") not in metadata for source in (SCHEDULES,FEES,STATISTICS) for r in sources[source]):
        raise CertificationError("unlinked qualification source row")
    for qid,m in sorted(metadata.items()):
        if not m["officialUrl"].startswith("https://"):raise CertificationError("invalid official URL")
        schedules=[]
        for r in sources[SCHEDULES]:
            if r["qualificationId"]!=qid:continue
            _integer(r["year"],"year",1900,2200);_integer(r["round"],"round",1,100)
            if r["stage"] not in STAGES:raise CertificationError("invalid stage")
            ds=[_calendar(r[k],k) for k in ("registrationStart","registrationEnd","examStart","examEnd","resultDate")];_validate_dates(ds); observed=_observed(r["sourceObservedAt"],generated_at)
            schedules.append({k:r[k] for k in ("year","round","stage","registrationStart","registrationEnd","examStart","examEnd","resultDate")}|{"sourceRefs":[SCHEDULES],"sourceObservedAt":r["sourceObservedAt"],"freshness":_freshness(observed,generated,48,168)})
        statistics=[]
        for r in sources[STATISTICS]:
            if r["qualificationId"]!=qid:continue
            _integer(r["year"],"year",1900,2200);_integer(r["round"],"round",1,100)
            if r["stage"] not in STAGES:raise CertificationError("invalid stage")
            ex=_decimal(r["examinees"],"examinees");pa=_decimal(r["passed"],"passed");rate=None if r["passRate"] is None else _decimal(r["passRate"],"pass rate")
            if ex!=ex.to_integral() or pa!=pa.to_integral() or pa>ex or (ex==0 and rate is not None) or (ex>0 and rate is not None and abs(rate-pa/ex*100)>Decimal("0.1")):raise CertificationError("invalid statistics")
            observed=_observed(r["sourceObservedAt"],generated_at)
            statistics.append({"year":r["year"],"round":r["round"],"stage":r["stage"],"examinees":_sourced(ex,"people",STATISTICS),"passed":_sourced(pa,"people",STATISTICS),"passRate":_sourced(rate,"percent",STATISTICS),"sourceRefs":[STATISTICS],"sourceObservedAt":r["sourceObservedAt"],"freshness":_freshness(observed,generated,9600,19200)})
        fees=[]
        for r in sources[FEES]:
            if r["qualificationId"]!=qid:continue
            if r["stage"] not in STAGES:raise CertificationError("invalid stage")
            amount=_decimal(r["amount"],"fee");_observed(r["sourceObservedAt"],generated_at)
            fees.append({"stage":r["stage"],"amount":_sourced(amount,"KRW",FEES),"sourceRefs":[FEES],"sourceObservedAt":r["sourceObservedAt"]})
        schedules.sort(key=lambda x:(x["year"],x["round"],STAGES[x["stage"]]));statistics.sort(key=lambda x:(x["year"],x["round"],STAGES[x["stage"]]));fees.sort(key=lambda x:STAGES[x["stage"]])
        if len({(x["year"],x["round"],x["stage"]) for x in schedules})!=len(schedules) or len({(x["year"],x["round"],x["stage"]) for x in statistics})!=len(statistics) or len({x["stage"] for x in fees})!=len(fees):raise CertificationError("duplicate partition")
        source_refs=[METADATA]
        if fees:source_refs.append(FEES)
        if schedules:source_refs.append(SCHEDULES)
        if statistics:source_refs.append(STATISTICS)
        source_refs=[s for s in SOURCE_IDS if s in source_refs]
        payload_hashes={s:hashlib.sha256(canonical_bytes({"rows":sources[s]})).hexdigest() for s in source_refs}
        projection={"qualificationId":qid,"name":m["name"],"grade":m["grade"],"jobField":m["jobField"],"schedulePartitions":schedules,"statisticsPartitions":statistics,"fees":fees,"officialUrl":m["officialUrl"]}
        observations=[r["sourceObservedAt"] for s in source_refs for r in sources[s] if r["qualificationId"]==qid]
        observed=max(observations,key=_timestamp_key)
        records.append({"schemaVersion":"certification-v1","id":qid,"recordState":"in_scope","sourceRefs":source_refs,"sourceObservedAt":observed,"sourcePayloadSha256":hashlib.sha256(canonical_bytes(payload_hashes)).hexdigest(),"projectionSha256":hashlib.sha256(canonical_bytes(projection)).hexdigest(),"licenseRefs":[],**projection})
    return records

def compile_fixture(path,dataset_version,generated_at,source_registry,source_registry_sha256,accept_synthetic=False):
    if not isinstance(dataset_version,str) or not DATASET.fullmatch(dataset_version):raise CertificationError("invalid dataset version")
    _load_source_authority(source_registry,source_registry_sha256)
    v=load_fixture(path,accept_synthetic); records=_normalize_fixture(v,dataset_version,generated_at)
    payloads=[]; counts={}
    for s in SOURCE_IDS:
        body=canonical_bytes({"rows":v["sources"][s]});payloads.append({"content":body,"sourceId":s,"pageIdentity":s+":"+hashlib.sha256(body).hexdigest(),"rowCount":len(v["sources"][s])})
        partition_count=sum((len(r["schedulePartitions"]) if s==SCHEDULES else len(r["statisticsPartitions"]) if s==STATISTICS else len(r["fees"]) if s==FEES else 1) for r in records if s in r["sourceRefs"])
        counts[s]={"providerRowCount":len(v["sources"][s]),"candidateRecordCount":sum(1 for r in records if s in r["sourceRefs"]),"payloadSha256":hashlib.sha256(body).hexdigest(),"partitionCount":partition_count,"quarantinedCount":0}
    receipt={"schemaVersion":"certification-compilation-receipt-v1","mode":"synthetic","scopeText":v["scopeText"],"generatedAt":generated_at,"datasetVersion":dataset_version,"generatorVersion":"certifications-v1","generatorCommit":_commit(),"authorizedSources":list(SOURCE_IDS),"sourceCounts":counts,"candidateRecordCount":len(records),"operationalBlockers":["credential unavailable","HTTPS transport unvalidated","provider response schemas unvalidated","fee stage mapping unvalidated","statistics stable qualification binding unavailable"]}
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
    payloads={
        "schemas/certification-v1.schema.json":(schema_bytes,"json-schema-v1",0,0),
        "search-index.json":(canonical_bytes(index),"search-index-v1",0,len(records)),
        "shards/0000.json":(canonical_bytes(shard),"shard-v1",len(records),len(records)),
    }
    private=dict(receipt)
    private["receiptExclusion"]="compilation/certification-receipt.json"
    private["files"]=[{"path":path,"schemaVersion":version,"sha256":hashlib.sha256(body).hexdigest(),"byteCount":len(body),"recordCount":inventory_rows} for path,(body,version,_descriptor_rows,inventory_rows) in sorted(payloads.items())]
    private["inventoryTotals"]={"files":len(payloads),"candidateRecords":len(records),"searchRecords":len(index["records"]),"schemas":1}
    payloads["compilation/certification-receipt.json"]=(canonical_bytes(private),"certification-compilation-receipt-v1",0,0)
    return [{"path":path,"bytes":body,"rows":descriptor_rows} for path,(body,_version,descriptor_rows,_inventory_rows) in sorted(payloads.items())]

def build_production_candidate_files(records, calendar, receipt, dataset_version):
    root=Path(__file__).resolve().parents[2]/"data/data-atlas/schemas"
    names=("certification-staged-metadata-v1", "certification-general-calendar-v1")
    schemas=[(root/(name+".schema.json")).read_bytes() for name in names]
    try:
        for value,schema in [(r,schemas[0]) for r in records]+[(calendar,schemas[1])]:
            Draft202012Validator(json.loads(schema),format_checker=FormatChecker()).validate(value)
    except Exception:raise CertificationError("invalid production candidate") from None
    shard={"schemaVersion":"shard-v1","service":SERVICE,"datasetVersion":dataset_version,"shard":"0000","records":records}
    index={"schemaVersion":"search-index-v1","service":SERVICE,"datasetVersion":dataset_version,"records":[{"id":r["id"],"shard":"shards/0000.json","label":r["name"],"searchTokens":sorted(set([r["name"],r["seriesName"]]))} for r in records]}
    payloads={"schemas/"+names[i]+".schema.json":(schemas[i],"json-schema-v1",0,0) for i in range(2)}
    payloads.update({"search-index.json":(canonical_bytes(index),"search-index-v1",0,len(records)),"shards/0000.json":(canonical_bytes(shard),"shard-v1",len(records),len(records)),"calendar/general-2026.json":(canonical_bytes(calendar),"certification-general-calendar-v1",0,len(calendar["entries"]))})
    private=dict(receipt);private["receiptExclusion"]="compilation/certification-receipt.json"
    private["files"]=[{"path":path,"schemaVersion":version,"sha256":hashlib.sha256(body).hexdigest(),"byteCount":len(body),"recordCount":count} for path,(body,version,_,count) in sorted(payloads.items())]
    private["inventoryTotals"]={"files":len(payloads),"candidateRecords":len(records),"searchRecords":len(records),"schemas":2}
    payloads["compilation/certification-receipt.json"]=(canonical_bytes(private),"certification-compilation-receipt-v1",0,0)
    return [{"path":path,"bytes":body,"rows":rows} for path,(body,_,rows,_) in sorted(payloads.items())]

def _schedule_transport(context, endpoint, url):
    response=context.transport(GENERAL_SCHEDULE,endpoint).request(url,content_types={"application/json","application/xml","text/xml"})
    if response.status!=200:raise HTTPStatusError(response.status)
    return response.body

def _schedule_envelope(body):
    try:
        if body.lstrip().startswith(b"<"):
            if b"<!" in body:raise ValueError()
            root=ET.fromstring(body)
            def convert(node):
                children=list(node)
                if not children:return node.text or ""
                result={}
                for child in children:
                    key=child.tag; value=convert(child)
                    if key in result:
                        if not isinstance(result[key],list):result[key]=[result[key]]
                        result[key].append(value)
                    else:result[key]=value
                return result
            obj={root.tag:convert(root)}
        else:obj=_parse_json_bytes(body)
        if not isinstance(obj,dict):raise ValueError()
        response=obj.get("response",obj)
        if not isinstance(response,dict):raise ValueError()
        header=response.get("header"); payload=response.get("body")
        if not isinstance(header,dict) or not isinstance(payload,dict):raise ValueError()
        if str(header["resultCode"]) not in ("00","0000"):raise ValueError()
        items=payload.get("items",[])
        if isinstance(items,dict):rows=items.get("item",[])
        elif isinstance(items,list):rows=items
        else:raise ValueError()
        if isinstance(rows,dict):rows=[rows]
        if not isinstance(rows,list) or any(not isinstance(x,dict) for x in rows):raise ValueError()
        rows=[{k: ("" if v is None else str(v)) for k,v in row.items()} for row in rows]
        total=payload.get("totalCount")
        if total is not None:
            if isinstance(total,bool) or not str(total).isdigit():raise ValueError()
            total=int(total)
        return rows,total
    except Exception:raise CertificationError("invalid schedule response") from None

def _collect_production(context):
    metadata,metadata_bytes=context._certification_metadata
    _observed(metadata["sourceObservedAt"],context.generated_at)
    records=metadata["records"]
    endpoint="https://apis.data.go.kr/B490007/qualExamSchd/getQualExamSchdList"
    credential=context.credential_for(GENERAL_SCHEDULE,endpoint)
    if not credential:raise CertificationError("schedule credential unavailable")
    payloads=[{"content":metadata_bytes,"sourceId":CURRENT_ITEMS,"pageIdentity":"metadata:"+metadata["payloadSha256"],"rowCount":metadata["providerRowCount"]}]
    rows=[];total=None;aggregate=len(metadata_bytes);observed=context.generated_at
    total_mode=None
    last_start=None
    source=next(s for s in context.sources if s["sourceId"]==GENERAL_SCHEDULE)
    rate=next(e["maxRequestsPerMinute"] for e in source["endpoints"] if e["url"]==endpoint)
    interval=60.0/rate
    monotonic=getattr(context,"_monotonic",time.monotonic); sleep=getattr(context,"_sleep",time.sleep)
    def request(url):
        nonlocal last_start
        if last_start is not None:
            while (delay := last_start+interval-monotonic())>0:sleep(delay)
        last_start=monotonic()
        return _schedule_transport(context,endpoint,url)
    for page in range(1,101):
        query=urllib.parse.urlencode({"serviceKey":credential,"numOfRows":50,"pageNo":page,"dataFormat":"json","implYy":"2026","qualgbCd":"T"})
        body=context.fetch_page(lambda:request(endpoint+"?"+query),GENERAL_SCHEDULE)
        if not isinstance(body,bytes):raise CertificationError("invalid schedule response")
        aggregate+=len(body)
        if aggregate>min(MAX_BYTES,context.decoded_bytes_limit or MAX_BYTES) or credential.encode() in body:raise CertificationError("invalid schedule response")
        batch,declared=_schedule_envelope(body)
        if len(batch)>50 or len(rows)+len(batch)>min(MAX_ROWS,context.effective_row_limit or MAX_ROWS):raise CertificationError("schedule limit exceeded")
        if declared is not None:
            if total_mode is False or (total is not None and total!=declared):raise CertificationError("schedule closure rejected")
            total_mode=True;total=declared
        else:
            if total_mode is True:raise CertificationError("schedule closure rejected")
            total_mode=False
        rows.extend(batch)
        payloads.append({"content":body,"sourceId":GENERAL_SCHEDULE,"pageIdentity":f"schedule:{page}","rowCount":len(batch)})
        if total is not None:
            if len(rows)>total or (len(batch)<50 and len(rows)!=total):raise CertificationError("schedule closure rejected")
            if len(rows)==total:break
        elif len(batch)<50:break
    else:raise CertificationError("schedule closure rejected")
    calendar=parse_general_schedule_rows(rows,observed)
    counts={CURRENT_ITEMS:{"providerRowCount":metadata["providerRowCount"],"candidateRecordCount":len(records),"excludedProfessionalCount":metadata["excludedProfessionalCount"],"payloadSha256":metadata["payloadSha256"]},GENERAL_SCHEDULE:{"providerRowCount":len(rows),"calendarEntryCount":len(calendar["entries"]),"payloadSha256":[hashlib.sha256(p["content"]).hexdigest() for p in payloads[1:]],"paginationClosure":True,"declaredTotal":total,"pageRowCounts":[p["rowCount"] for p in payloads[1:]],"closureKind":"total-count" if total is not None else "terminal-short-page"}}
    receipt={"schemaVersion":"certification-compilation-receipt-v1","mode":"production","generatedAt":context.generated_at,"datasetVersion":context.dataset_version,"generatorVersion":"certifications-v1","generatorCommit":_commit(),"authorizedSources":list(PRODUCTION_SOURCE_IDS),"sourceCounts":counts,"candidateRecordCount":len(records),"calendarEntryCount":len(calendar["entries"]),"calendarPaginationClosure":True}
    context._certification_records=records;context._certification_calendar=calendar;context._certification_receipt=receipt
    summaries=[{"sourceId":source,"declaredTotal":(total if source==GENERAL_SCHEDULE else metadata["providerRowCount"]),"rowCount":sum(p["rowCount"] for p in payloads if p["sourceId"]==source),"pageCount":sum(p["sourceId"]==source for p in payloads),"paginationClosure":True,"pageIdentities":[p["pageIdentity"] for p in payloads if p["sourceId"]==source]} for source in PRODUCTION_SOURCE_IDS]
    return {"rawPayloads":payloads,"pageCount":len(payloads),"rowCount":sum(p["rowCount"] for p in payloads),"candidateRecordCount":len(records),"sources":summaries}

class CertificationAdapter:
    def select_production_sources(self,sources):return _select_production_sources(sources)
    def select_fixture_sources(self,sources):return _select_fixture_sources(sources)
    def source_status(self,source_id):
        if source_id in SOURCE_IDS:return {"sourceId":source_id,"registered":True,"operational":False,"reason":LIVE_UNAVAILABLE_REASON}
        if source_id in PRODUCTION_SOURCE_IDS:return {"sourceId":source_id,"registered":True,"operational":False,"reason":"independent-authority-required"}
        raise CertificationError("unknown certification source")
    def preflight(self,context):
        if context.mode=="live":
            if not context.metadata_input or not context.metadata_input_sha256 or not context.metadata_observed_at or context.fixture_input or context.accept_synthetic_input:raise CertificationError("production metadata input required")
            context._certification_metadata=preflight_production(context.sources,context.metadata_input,context.metadata_input_sha256,context.source_registry,context.source_registry_sha256,context.metadata_observed_at)
        else:
            if context.metadata_input or context.metadata_input_sha256 or context.metadata_observed_at:raise CertificationError("invalid fixture input")
            _validate_source_authority([source for source in context.sources if source.get("sourceId") in SOURCE_IDS])
    def fixture(self,context):
        records,receipt,payloads=compile_fixture(Path(context.fixture_input),context.dataset_version,context.generated_at,context.source_registry,context.source_registry_sha256,context.accept_synthetic_input)
        context._certification_records=records;context._certification_receipt=receipt
        summaries=[]
        for s in SOURCE_IDS:
            pages=[p for p in payloads if p["sourceId"]==s]; rows=sum(p["rowCount"] for p in pages)
            summaries.append({"sourceId":s,"declaredTotal":rows,"rowCount":rows,"pageCount":len(pages),"paginationClosure":True,"pageIdentities":[p["pageIdentity"] for p in pages]})
        return {"rawPayloads":payloads,"pageCount":len(payloads),"rowCount":sum(p["rowCount"] for p in payloads),"candidateRecordCount":len(records),"sources":summaries}
    def live(self,context):return _collect_production(context)
    def normalize(self,raw_result,context):
        if context.mode=="live":return build_production_candidate_files(context._certification_records,context._certification_calendar,context._certification_receipt,context.dataset_version)
        schema=(Path(__file__).resolve().parents[2]/"data/data-atlas/schemas/certification-v1.schema.json").read_bytes()
        return build_candidate_files(context._certification_records,context._certification_receipt,context.dataset_version,schema)
    def verify_staged_candidate(self,stage):
        receipt=json.loads(_read_regular(stage/"compilation/certification-receipt.json"))
        if receipt.get("receiptExclusion")!="compilation/certification-receipt.json" or not isinstance(receipt.get("files"),list):raise CertificationError("candidate inventory mismatch")
        expected={"schemas/certification-v1.schema.json":("json-schema-v1",0),"search-index.json":("search-index-v1",receipt["candidateRecordCount"]),"shards/0000.json":("shard-v1",receipt["candidateRecordCount"])}
        schemas=1
        if receipt.get("mode")=="production":
            count=receipt.get("calendarEntryCount")
            expected={"schemas/certification-staged-metadata-v1.schema.json":("json-schema-v1",0),"schemas/certification-general-calendar-v1.schema.json":("json-schema-v1",0),"search-index.json":("search-index-v1",receipt["candidateRecordCount"]),"shards/0000.json":("shard-v1",receipt["candidateRecordCount"]),"calendar/general-2026.json":("certification-general-calendar-v1",count)}
            schemas=2
        elif receipt.get("mode")!="synthetic":raise CertificationError("candidate inventory mismatch")
        if [item.get("path") for item in receipt["files"]]!=sorted(expected):raise CertificationError("candidate inventory mismatch")
        for item in receipt["files"]:
            path=item["path"];body=_read_regular(stage/path);version,count=expected[path]
            if item!={"path":path,"schemaVersion":version,"sha256":hashlib.sha256(body).hexdigest(),"byteCount":len(body),"recordCount":count}:raise CertificationError("candidate inventory mismatch")
        if receipt.get("inventoryTotals")!={"files":len(expected),"candidateRecords":receipt["candidateRecordCount"],"searchRecords":receipt["candidateRecordCount"],"schemas":schemas}:raise CertificationError("candidate inventory mismatch")
ADAPTER=CertificationAdapter();ADAPTERS[SERVICE]=ADAPTER

class _Parser(argparse.ArgumentParser):
    def error(self,message):raise CertificationError("invalid arguments")
def _parser():
    p=_Parser(add_help=False,allow_abbrev=False,exit_on_error=False)
    group=p.add_mutually_exclusive_group(required=True)
    group.add_argument("--fixture",type=Path)
    group.add_argument("--metadata-input",type=Path)
    p.add_argument("--metadata-input-sha256")
    p.add_argument("--metadata-observed-at")
    p.add_argument("--source-registry",type=Path,required=True)
    p.add_argument("--source-registry-sha256",required=True)
    p.add_argument("--dataset-version",required=True)
    p.add_argument("--generated-at",required=True)
    p.add_argument("--output-parent",type=Path,required=True)
    p.add_argument("--accept-synthetic",action="store_true")
    return p

def _read_regular(path):
    fd=None
    try:
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC);info=os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size>MAX_BYTES:raise CertificationError("invalid candidate file")
        chunks=[];remaining=info.st_size
        while remaining:
            chunk=os.read(fd,min(65536,remaining));
            if not chunk:raise CertificationError("invalid candidate file")
            chunks.append(chunk);remaining-=len(chunk)
        return b"".join(chunks)
    except OSError:raise CertificationError("invalid candidate file") from None
    finally:
        if fd is not None:os.close(fd)

def _expected_tree(files):
    expected={".":("directory",0o700,None)}
    for item in files:
        parts=Path(item["path"]).parts
        for end in range(1,len(parts)):expected["/".join(parts[:end])]=("directory",0o700,None)
        expected[item["path"]]=("regular",0o600,item["bytes"])
    return expected

def _tree_inventory(path,max_entries,max_bytes,max_depth=8):
    inventory={};entries=0;total_bytes=0
    root_fd=os.open(path,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC)
    try:
        root_info=os.fstat(root_fd)
        if root_info.st_uid!=os.getuid():raise CertificationError("invalid candidate tree")
        def visit(directory_fd,relative,depth):
            nonlocal entries,total_bytes
            if depth>max_depth:raise CertificationError("invalid candidate tree")
            info=os.fstat(directory_fd)
            if not stat.S_ISDIR(info.st_mode):raise CertificationError("invalid candidate tree")
            inventory[relative]=("directory",stat.S_IMODE(info.st_mode),None)
            with os.scandir(directory_fd) as children:
                for child in children:
                    entries+=1
                    if entries>max_entries:raise CertificationError("invalid candidate tree")
                    child_relative=child.name if relative=="." else f"{relative}/{child.name}"
                    before=os.stat(child.name,dir_fd=directory_fd,follow_symlinks=False)
                    if stat.S_ISDIR(before.st_mode):
                        child_fd=os.open(child.name,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC,dir_fd=directory_fd)
                        try:
                            opened=os.fstat(child_fd)
                            if (before.st_dev,before.st_ino)!=(opened.st_dev,opened.st_ino):raise CertificationError("invalid candidate tree")
                            visit(child_fd,child_relative,depth+1)
                        finally:os.close(child_fd)
                    elif stat.S_ISREG(before.st_mode):
                        child_fd=os.open(child.name,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC,dir_fd=directory_fd)
                        try:
                            opened=os.fstat(child_fd)
                            if (before.st_dev,before.st_ino)!=(opened.st_dev,opened.st_ino):raise CertificationError("invalid candidate tree")
                            chunks=[];size=0
                            while True:
                                chunk=os.read(child_fd,min(65536,max_bytes-total_bytes-size+1))
                                if not chunk:break
                                size+=len(chunk)
                                if total_bytes+size>max_bytes:raise CertificationError("invalid candidate tree")
                                chunks.append(chunk)
                            if size!=opened.st_size:raise CertificationError("invalid candidate tree")
                            inventory[child_relative]=("regular",stat.S_IMODE(opened.st_mode),b"".join(chunks));total_bytes+=size
                        finally:os.close(child_fd)
                    else:raise CertificationError("invalid candidate tree")
        visit(root_fd,".",0)
        return inventory
    finally:os.close(root_fd)

def _same_tree(path,files):
    expected=_expected_tree(files)
    try:return _tree_inventory(path,len(expected)-1,sum(len(f["bytes"]) for f in files))==expected
    except (OSError,CertificationError):return False

def main(argv=None):
    supplied=list(sys.argv[1:] if argv is None else argv)
    try:
        opts=[x.split("=",1)[0] for x in supplied if x.startswith("--")]
        if len(opts)!=len(set(opts)):raise CertificationError("invalid arguments")
        a=_parser().parse_args(supplied)
        if not isinstance(a.dataset_version,str) or not DATASET.fullmatch(a.dataset_version):raise CertificationError("invalid dataset version")
        parent=_safe_output_parent(a.output_parent);output=parent/a.dataset_version
        if a.fixture:
            if a.metadata_input_sha256 or a.metadata_observed_at:raise CertificationError("invalid arguments")
            records,receipt,_=compile_fixture(a.fixture,a.dataset_version,a.generated_at,a.source_registry,a.source_registry_sha256,a.accept_synthetic)
            schema=(Path(__file__).resolve().parents[2]/"data/data-atlas/schemas/certification-v1.schema.json").read_bytes();files=build_candidate_files(records,receipt,a.dataset_version,schema)
        else:
            if a.accept_synthetic or not a.metadata_input_sha256 or not a.metadata_observed_at:raise CertificationError("invalid arguments")
            registry=_load_registry(str(a.source_registry),a.source_registry_sha256)
            sources=_select_production_sources(registry["sources"])
            context=AdapterContext(SERVICE,"live",a.dataset_version,sources,metadata_input=str(a.metadata_input),metadata_input_sha256=a.metadata_input_sha256,metadata_observed_at=a.metadata_observed_at,generated_at=a.generated_at,source_registry=str(a.source_registry),source_registry_sha256=a.source_registry_sha256,decoded_bytes_limit=MAX_BYTES,effective_row_limit=MAX_ROWS)
            ADAPTER.preflight(context)
            key=os.environ.get("DATA_GO_KR_SERVICE_KEY")
            if not key:raise CertificationError("schedule credential unavailable")
            endpoint="https://apis.data.go.kr/B490007/qualExamSchd/getQualExamSchdList"
            context._credentials={(GENERAL_SCHEDULE,endpoint):key}
            raw=ADAPTER.live(context);files=ADAPTER.normalize(None,context)
            from scripts.data_atlas.collect import _reject_credentials
            _reject_credentials(raw,(key.encode(),))
            _reject_credentials(files,(key.encode(),))
        if output.exists():
            if _same_tree(output,files):return 0
            raise CertificationError("output collision")
        stage=parent/f".stage-{uuid.uuid4().hex}";stage.mkdir(mode=0o700)
        try:
            for f in files:
                target=stage/f["path"];target.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
                with target.open("xb") as handle:
                    os.chmod(handle.fileno(),0o600);handle.write(f["bytes"]);handle.flush();os.fsync(handle.fileno())
                if _read_regular(target)!=f["bytes"]:raise CertificationError("candidate write verification failed")
            if not _same_tree(stage,files):raise CertificationError("candidate inventory mismatch")
            _rename_noreplace(stage,output)
            if not _same_tree(output,files):raise CertificationError("candidate inventory mismatch")
        finally:shutil.rmtree(stage,ignore_errors=True)
        return 0
    except Exception:
        print("certifications: compilation-failed",file=sys.stderr);return 1
if __name__=="__main__":raise SystemExit(main())
