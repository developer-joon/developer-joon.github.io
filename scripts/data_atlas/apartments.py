#!/usr/bin/env python3
"""Compile synthetic K-apt complex-level monthly management costs.

Frozen wire contract ``apartment-management-cost-v1``:

* one record is the exact source-provided ``kaptCode`` × ``referenceMonth``;
  ``kaptCode`` is explicitly non-canonical and no name/address join is allowed;
* decimal values are two-place strings; total ``KRW`` divided by the same
  explicit ``m2`` denominator must equal ``KRW/m2`` under ``ROUND_HALF_UP``;
* statuses are ``reported_value``, ``reported_zero``, ``missing``, ``withheld``,
  ``invalid``, and ``out_of_range``; absence is never normalized to zero;
* freshness is inclusive through 00:00:00 KST on the first day of the second
  month following the dataset month; generated timestamps must spell ``+09:00``;
* output inventory is exactly a generated schema, search index, one shard, and
  private compilation receipt.  It is not a final/public artifact inventory.

Rights are approved, but collection readiness is false.  The registered
production adapter rejects live mode before credentials or transport.  Tests
may instantiate ``ApartmentAdapter(mock_live=True)`` to exercise the common
collector and its injected mock transport without enabling the registered path.
"""
from __future__ import annotations

import argparse
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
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

if __package__ in {None, ""}:
    ROOT=Path(__file__).resolve().parents[2]
    if str(ROOT) not in sys.path:sys.path.insert(0,str(ROOT))
    from scripts.data_atlas.collect import ADAPTERS, CollectionError, HTTPStatusError, _load_registry, _rename_noreplace, _safe_output_parent
    from scripts.data_atlas.http_transport import bounded_json_loads
else:
    from .collect import ADAPTERS, CollectionError, HTTPStatusError, _load_registry, _rename_noreplace, _safe_output_parent
    from .http_transport import bounded_json_loads

SERVICE="apartments"
SOURCE_IDS=("kapt-apartment-basic-information-api","kapt-common-management-cost-api","kapt-individual-usage-cost-api","kapt-long-term-repair-reserve-api")
BASIC,COMMON,INDIVIDUAL,RESERVE=SOURCE_IDS
COST_SOURCES=(COMMON,INDIVIDUAL,RESERVE)
STATUSES=("reported_value","reported_zero","missing","withheld","invalid","out_of_range")
LIVE_UNAVAILABLE_REASON="collection-readiness-false"
MAX_BYTES=16*1024*1024
MAX_ROWS=1_000_000
MAX_DEPTH=64
DATASET=re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}\Z")
MONTH=re.compile(r"(\d{4})-(0[1-9]|1[0-2])\Z")
DECIMAL2=re.compile(r"(?:0|[1-9]\d*)\.\d{2}\Z")
RFC3339=re.compile(r"\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,9}))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)\Z")
GEN_KST=re.compile(r"\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?\+09:00\Z")
KST_TIMESTAMP_PATTERN=r"^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?\+09:00$"
CANONICAL_TEXT_PATTERN=r"^(?!\s)(?![\s\S]*\s$)(?![\s\S]*\u0000)[\s\S]+$"
SHA256=re.compile(r"[a-f0-9]{64}\Z")
FIXTURE_KEYS={"schemaVersion","fixtureKind","mode","scopeText","generatedAt","unitContract","freshnessContract","sources"}
UNIT_CONTRACT={"totalUnit":"KRW","areaUnit":"m2","perAreaUnit":"KRW/m2","decimalScale":2,"rounding":"ROUND_HALF_UP","equation":"amountPerArea=amountTotal/floorArea"}
FRESHNESS_CONTRACT={"zone":"Asia/Seoul","freshThrough":"first-day-of-second-following-month-at-00:00:00+09:00-inclusive"}
BASIC_KEYS={"kaptCode","referenceMonth","name","region","householdCount","floorArea","heatingType","useApprovalDate","sourceObservedAt"}
COST_KEYS={"kaptCode","referenceMonth","kind","status","amountTotal","amountPerArea","sourceObservedAt"}

class ApartmentError(ValueError):pass

def canonical_bytes(value:Any)->bytes:
    return (json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(",",":"))+"\n").encode()

def _exact(value,keys,label):
    if not isinstance(value,dict) or set(value)!=set(keys):raise ApartmentError(f"invalid {label}")
def _text(value,label,maxlen=512):
    if not isinstance(value,str) or not value or value!=value.strip() or len(value)>maxlen or "\0" in value:raise ApartmentError(f"invalid {label}")
    return value
def _integer(value,label,low=0,high=1_000_000):
    if isinstance(value,bool) or not isinstance(value,int) or not low<=value<=high:raise ApartmentError(f"invalid {label}")
    return value
def _decimal(value,label,positive=False):
    if not isinstance(value,str) or not DECIMAL2.fullmatch(value):raise ApartmentError(f"invalid {label}")
    try:number=Decimal(value)
    except InvalidOperation:raise ApartmentError(f"invalid {label}") from None
    if not number.is_finite() or number<0 or positive and number<=0:raise ApartmentError(f"invalid {label}")
    return number
def _timestamp_key(value,label="timestamp"):
    _text(value,label,40);match=RFC3339.fullmatch(value)
    if match is None:raise ApartmentError(f"invalid {label}")
    try:parsed=datetime.fromisoformat(value.replace("Z","+00:00"))
    except ValueError:raise ApartmentError(f"invalid {label}") from None
    if parsed.utcoffset() is None:raise ApartmentError(f"invalid {label}")
    utc=parsed.astimezone(timezone.utc);delta=utc.replace(microsecond=0)-datetime(1970,1,1,tzinfo=timezone.utc)
    return (delta.days*86400+delta.seconds)*1_000_000_000+int((match.group(1) or "").ljust(9,"0") or "0")
def _kst_timestamp_key(value,label="timestamp"):
    if not isinstance(value,str) or GEN_KST.fullmatch(value) is None:raise ApartmentError(f"invalid {label}")
    return _timestamp_key(value,label)
def _month_threshold(month):
    match=MONTH.fullmatch(month) if isinstance(month,str) else None
    if match is None:raise ApartmentError("invalid reference month")
    year,number=int(match.group(1)),int(match.group(2));number+=2
    year+=(number-1)//12;number=(number-1)%12+1
    return f"{year:04d}-{number:02d}-01T00:00:00+09:00"
def _validate_month_time(month,generated_at):
    if not isinstance(generated_at,str) or GEN_KST.fullmatch(generated_at) is None:raise ApartmentError("invalid generated timestamp")
    generated=_timestamp_key(generated_at,"generated timestamp");threshold=_month_threshold(month)
    if generated>_timestamp_key(threshold,"freshness boundary"):raise ApartmentError("expired reference month")
    match=MONTH.fullmatch(month);year,number=int(match.group(1)),int(match.group(2));number+=1;year+=(number-1)//12;number=(number-1)%12+1
    closed=f"{year:04d}-{number:02d}-01T00:00:00+09:00"
    if generated<_timestamp_key(closed,"month closure"):raise ApartmentError("open reference month")
    return threshold,generated

def _read_json(path:Path):
    fd=None
    try:
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC);info=os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size>MAX_BYTES:raise ApartmentError("invalid fixture")
        data=os.read(fd,MAX_BYTES+1)
        if len(data)!=info.st_size or data.startswith(b"\xef\xbb\xbf"):raise ApartmentError("invalid fixture")
        depth=0;quoted=False;escaped=False
        for byte in data:
            if quoted:
                if escaped:escaped=False
                elif byte==0x5c:escaped=True
                elif byte==0x22:quoted=False
            elif byte==0x22:quoted=True
            elif byte in (0x7b,0x5b):
                depth+=1
                if depth>MAX_DEPTH:raise ApartmentError("invalid fixture")
            elif byte in (0x7d,0x5d):depth-=1
            if depth<0:raise ApartmentError("invalid fixture")
        if depth or quoted:raise ApartmentError("invalid fixture")
        def pairs(items):
            result={}
            for key,value in items:
                if key in result:raise ApartmentError("invalid fixture")
                result[key]=value
            return result
        return json.loads(data.decode("utf-8","strict"),object_pairs_hook=pairs)
    except ApartmentError:raise
    except (OSError,UnicodeError,json.JSONDecodeError,RecursionError):raise ApartmentError("invalid fixture") from None
    finally:
        if fd is not None:os.close(fd)

def _validate_source_authority(sources):
    if not isinstance(sources,(list,tuple)) or len(sources)!=4:raise ApartmentError("apartment source authority rejected")
    by_id={}
    for source in sources:
        if not isinstance(source,dict) or not isinstance(source.get("sourceId"),str) or source["sourceId"] in by_id:raise ApartmentError("apartment source authority rejected")
        by_id[source["sourceId"]]=source
    if tuple(sorted(by_id))!=SOURCE_IDS:raise ApartmentError("apartment source authority rejected")
    for source_id in SOURCE_IDS:
        source=by_id[source_id];seal=source.get("reviewSeal");permissions=seal.get("permissions") if isinstance(seal,dict) else None
        if (source.get("service")!=SERVICE or source.get("status")!="approved" or not isinstance(source.get("endpoints"),list)
                or not source["endpoints"] or not isinstance(permissions,dict)
                or permissions!={"storeRaw":True,"quote":False,"summarize":True,"normalize":True,"derive":True,"redistribute":True}
                or not isinstance(seal.get("notes"),str) or "collection readiness remains false" not in seal["notes"]):
            raise ApartmentError("apartment source authority rejected")
    return tuple(by_id[source_id] for source_id in SOURCE_IDS)

def _load_source_authority(path,pin):
    try:registry=_load_registry(str(path),pin)
    except CollectionError:raise ApartmentError("apartment source authority rejected") from None
    return _validate_source_authority([x for x in registry["sources"] if x["service"]==SERVICE])

def load_fixture(path:Path,accept_synthetic=False):
    value=_read_json(path);_exact(value,FIXTURE_KEYS,"fixture")
    if (value["schemaVersion"]!="apartment-management-cost-fixture-v1" or value["fixtureKind"]!="synthetic-golden"
            or value["mode"]!="synthetic" or value["unitContract"]!=UNIT_CONTRACT or value["freshnessContract"]!=FRESHNESS_CONTRACT):raise ApartmentError("invalid fixture")
    _text(value["scopeText"],"scope",2000)
    if "synthetic" not in value["scopeText"].lower() or "not real production data" not in value["scopeText"].lower():raise ApartmentError("invalid synthetic scope")
    if not accept_synthetic:raise ApartmentError("synthetic input requires explicit acceptance")
    if not isinstance(value["sources"],dict) or tuple(sorted(value["sources"]))!=SOURCE_IDS:raise ApartmentError("invalid source coverage")
    total=0
    for source in SOURCE_IDS:
        rows=value["sources"][source]
        if not isinstance(rows,list) or total>MAX_ROWS-len(rows):raise ApartmentError("invalid fixture rows")
        total+=len(rows)
    return value

def _normalize(value,dataset_version,generated_at):
    if not isinstance(dataset_version,str) or DATASET.fullmatch(dataset_version) is None:raise ApartmentError("invalid dataset version")
    sources=value["sources"]
    indexed={source:{} for source in SOURCE_IDS}
    for source in SOURCE_IDS:
        expected=BASIC_KEYS if source==BASIC else COST_KEYS
        for row in sources[source]:
            _exact(row,expected,f"{source} row")
            _text(row["kaptCode"],"kaptCode",128);_text(row["referenceMonth"],"reference month",7)
            key=(row["kaptCode"],row["referenceMonth"])
            if key in indexed[source]:raise ApartmentError("duplicate complex month source row")
            indexed[source][key]=row
    key_sets=[set(indexed[source]) for source in SOURCE_IDS]
    if not key_sets[0] or any(keys!=key_sets[0] for keys in key_sets[1:]):raise ApartmentError("incomplete complex month source coverage")
    records=[]
    for kapt_code,month in sorted(key_sets[0]):
        threshold,generated=_validate_month_time(month,generated_at);basic=indexed[BASIC][(kapt_code,month)]
        for name in ("name","region","heatingType"):_text(basic[name],name,256)
        _integer(basic["householdCount"],"household count",0,1_000_000)
        floor=_decimal(basic["floorArea"],"floor area",positive=True)
        try:date.fromisoformat(basic["useApprovalDate"])
        except (TypeError,ValueError):raise ApartmentError("invalid use approval date") from None
        observations=[]
        for source in SOURCE_IDS:
            observed=indexed[source][(kapt_code,month)]["sourceObservedAt"]
            if _kst_timestamp_key(observed,"source observation")>generated:raise ApartmentError("future source observation")
            observations.append(observed)
        costs=[]
        for source in COST_SOURCES:
            row=indexed[source][(kapt_code,month)];_text(row["kind"],"cost kind",128)
            status=row["status"]
            if status not in STATUSES:raise ApartmentError("invalid cost status")
            if status in {"missing","withheld","invalid","out_of_range"}:
                if row["amountTotal"] is not None or row["amountPerArea"] is not None:raise ApartmentError("invalid absent amount")
                total=per=None
            else:
                total_number=_decimal(row["amountTotal"],"total amount");per_number=_decimal(row["amountPerArea"],"per-area amount")
                if status=="reported_zero" and (total_number!=0 or per_number!=0):raise ApartmentError("invalid zero amount")
                if status=="reported_value" and (total_number<=0 or per_number<=0):raise ApartmentError("invalid reported amount")
                expected=(total_number/floor).quantize(Decimal("0.01"),rounding=ROUND_HALF_UP)
                if per_number!=expected:raise ApartmentError("amount unit contract mismatch")
                total={"value":row["amountTotal"],"unit":"KRW"};per={"value":row["amountPerArea"],"unit":"KRW/m2"}
            costs.append({"kind":row["kind"],"sourceId":source,"status":status,"amountTotal":total,"amountPerArea":per,
                          "denominatorArea":{"value":basic["floorArea"],"unit":"m2"},"sourceObservedAt":row["sourceObservedAt"]})
        payload_hashes={source:hashlib.sha256(canonical_bytes({"rows":[indexed[source][(kapt_code,month)]]})).hexdigest() for source in SOURCE_IDS}
        projection={"kaptCode":kapt_code,"identityScope":"source-provided-kaptCode-noncanonical","referenceMonth":month,
                    "complex":{"name":basic["name"],"region":basic["region"],"householdCount":basic["householdCount"],
                               "floorArea":{"value":basic["floorArea"],"unit":"m2"},"heatingType":basic["heatingType"],"useApprovalDate":basic["useApprovalDate"]},
                    "costs":costs,"freshness":{"state":"fresh","zone":"Asia/Seoul","freshThrough":threshold}}
        observed=max(observations,key=_timestamp_key)
        record={"schemaVersion":"apartment-management-cost-v1","id":f"kapt:{kapt_code}:{month}","recordState":"in_scope",
                "sourceRefs":list(SOURCE_IDS),"sourceObservedAt":observed,"sourcePayloadSha256":hashlib.sha256(canonical_bytes(payload_hashes)).hexdigest(),
                "projectionSha256":hashlib.sha256(canonical_bytes(projection)).hexdigest(),"licenseRefs":[],**projection}
        validate_record(record);records.append(record)
    return records

def _string_schema(max_length,pattern=None,enum=None,const=None):
    result={"type":"string","minLength":1,"maxLength":max_length}
    if pattern:result["pattern"]=pattern
    if enum is not None:result["enum"]=list(enum)
    if const is not None:result["const"]=const
    return result

def contract_schema():
    """Build the checked wire schema from the same constants as validation."""
    decimal_pattern=r"^(?:0|[1-9]\d*)\.\d{2}$"
    positive_pattern=r"^(?!0\.00$)(?:0|[1-9]\d*)\.\d{2}$"
    def amount(unit, pattern=decimal_pattern, const=None):
        value: dict[str, Any]={"type":"string"}
        if const is not None:value["const"]=const
        else:value.update({"pattern":pattern,"maxLength":64})
        return {"type":"object","properties":{"value":value,"unit":{"const":unit}},"required":["value","unit"],"additionalProperties":False}
    denominator={"type":"object","properties":{"value":_string_schema(64,positive_pattern),"unit":{"const":"m2"}},"required":["value","unit"],"additionalProperties":False}
    def cost_schema(source):
        props={"kind":_string_schema(128),"sourceId":{"const":source},"status":_string_schema(32,enum=STATUSES),"amountTotal":{},"amountPerArea":{},"denominatorArea":denominator,"sourceObservedAt":_string_schema(40,KST_TIMESTAMP_PATTERN)}
        return {"type":"object","properties":props,"required":list(props),"additionalProperties":False,"oneOf":[
            {"properties":{"status":{"const":"reported_value"},"amountTotal":amount("KRW",positive_pattern),"amountPerArea":amount("KRW/m2",positive_pattern)}},
            {"properties":{"status":{"const":"reported_zero"},"amountTotal":amount("KRW",const="0.00"),"amountPerArea":amount("KRW/m2",const="0.00")}},
            {"properties":{"status":{"enum":["missing","withheld","invalid","out_of_range"]},"amountTotal":{"type":"null"},"amountPerArea":{"type":"null"}}},
        ]}
    complex_props={"name":_string_schema(256),"region":_string_schema(256),"householdCount":{"type":"integer","minimum":0,"maximum":1_000_000},
                   "floorArea":{"type":"object","properties":{"value":_string_schema(64,positive_pattern),"unit":{"const":"m2"}},"required":["value","unit"],"additionalProperties":False},
                   "heatingType":_string_schema(256),"useApprovalDate":_string_schema(10,r"^\d{4}-\d{2}-\d{2}$")}
    props={"schemaVersion":{"const":"apartment-management-cost-v1"},"id":_string_schema(128),"recordState":{"const":"in_scope"},
           "sourceRefs":{"type":"array","prefixItems":[{"const":x} for x in SOURCE_IDS],"items":False,"minItems":4,"maxItems":4},
           "sourceObservedAt":_string_schema(40,KST_TIMESTAMP_PATTERN),"sourcePayloadSha256":_string_schema(64,r"^[a-f0-9]{64}$"),"projectionSha256":_string_schema(64,r"^[a-f0-9]{64}$"),
           "licenseRefs":{"type":"array","maxItems":64,"uniqueItems":True,"items":_string_schema(128,CANONICAL_TEXT_PATTERN)},"kaptCode":_string_schema(128),"identityScope":{"const":"source-provided-kaptCode-noncanonical"},
           "referenceMonth":_string_schema(7,r"^\d{4}-(?:0[1-9]|1[0-2])$"),"complex":{"type":"object","properties":complex_props,"required":list(complex_props),"additionalProperties":False},
           "costs":{"type":"array","minItems":3,"maxItems":3,"prefixItems":[cost_schema(source) for source in COST_SOURCES],"items":False},
           "freshness":{"type":"object","properties":{"state":{"const":"fresh"},"zone":{"const":"Asia/Seoul"},"freshThrough":_string_schema(40,KST_TIMESTAMP_PATTERN)},"required":["state","zone","freshThrough"],"additionalProperties":False}}
    return {"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://breadlab.dev/data-atlas/schemas/apartment-management-cost-v1.schema.json","title":"apartment-management-cost-v1","type":"object","properties":props,"required":list(props),"additionalProperties":False}

def validate_record(record):
    schema=contract_schema();required=set(schema["required"])
    _exact(record,required,"apartment record")
    if record["schemaVersion"]!="apartment-management-cost-v1" or record["recordState"]!="in_scope":raise ApartmentError("invalid apartment record")
    _text(record["id"],"record id",128);_text(record["kaptCode"],"kaptCode",128)
    if record["id"]!=f"kapt:{record['kaptCode']}:{record['referenceMonth']}" or record["identityScope"]!="source-provided-kaptCode-noncanonical":raise ApartmentError("invalid apartment identity")
    if record["sourceRefs"]!=list(SOURCE_IDS) or not isinstance(record["licenseRefs"],list) or len(record["licenseRefs"])>64:raise ApartmentError("invalid record sources")
    for license_ref in record["licenseRefs"]:_text(license_ref,"license reference",128)
    if record["licenseRefs"]!=sorted(set(record["licenseRefs"])):raise ApartmentError("invalid license references")
    observed_key=_kst_timestamp_key(record["sourceObservedAt"],"source observation")
    for field in ("sourcePayloadSha256","projectionSha256"):
        if not isinstance(record[field],str) or SHA256.fullmatch(record[field]) is None:raise ApartmentError("invalid record hash")
    complex_value=record["complex"]
    _exact(complex_value,{"name","region","householdCount","floorArea","heatingType","useApprovalDate"},"complex")
    for field in ("name","region","heatingType"):_text(complex_value[field],field,256)
    _integer(complex_value["householdCount"],"household count")
    _exact(complex_value["floorArea"],{"value","unit"},"floor area")
    if complex_value["floorArea"]["unit"]!="m2":raise ApartmentError("invalid floor area unit")
    floor=_decimal(complex_value["floorArea"]["value"],"floor area",positive=True)
    try:date.fromisoformat(complex_value["useApprovalDate"])
    except (TypeError,ValueError):raise ApartmentError("invalid use approval date") from None
    if not isinstance(record["costs"],list) or len(record["costs"])!=3:raise ApartmentError("invalid costs")
    cost_observation_keys=[]
    for index,(cost,source) in enumerate(zip(record["costs"],COST_SOURCES,strict=True)):
        _exact(cost,{"kind","sourceId","status","amountTotal","amountPerArea","denominatorArea","sourceObservedAt"},"cost")
        if cost["sourceId"]!=source or cost["status"] not in STATUSES:_=index;raise ApartmentError("invalid cost source")
        _text(cost["kind"],"cost kind",128);cost_observation_keys.append(_kst_timestamp_key(cost["sourceObservedAt"],"source observation"))
        if cost["denominatorArea"]!={"value":complex_value["floorArea"]["value"],"unit":"m2"}:raise ApartmentError("invalid cost denominator")
        if cost["status"] in {"missing","withheld","invalid","out_of_range"}:
            if cost["amountTotal"] is not None or cost["amountPerArea"] is not None:raise ApartmentError("invalid absent amount")
        else:
            for field,unit in (("amountTotal","KRW"),("amountPerArea","KRW/m2")):
                _exact(cost[field],{"value","unit"},field)
                if cost[field]["unit"]!=unit:raise ApartmentError("invalid amount unit")
            total=_decimal(cost["amountTotal"]["value"],"total amount");per=_decimal(cost["amountPerArea"]["value"],"per-area amount")
            if cost["status"]=="reported_zero" and (total or per):raise ApartmentError("invalid zero amount")
            if cost["status"]=="reported_value" and (total<=0 or per<=0):raise ApartmentError("invalid reported amount")
            if per!=(total/floor).quantize(Decimal("0.01"),rounding=ROUND_HALF_UP):raise ApartmentError("amount unit contract mismatch")
    _exact(record["freshness"],{"state","zone","freshThrough"},"freshness")
    threshold,fresh_through_key=_validate_month_time(record["referenceMonth"],record["freshness"]["freshThrough"])
    if record["freshness"]!={"state":"fresh","zone":"Asia/Seoul","freshThrough":threshold}:raise ApartmentError("invalid freshness")
    if observed_key!=max(cost_observation_keys) or any(cost_key>observed_key for cost_key in cost_observation_keys) or observed_key>fresh_through_key:raise ApartmentError("invalid freshness graph")
    projection={key:record[key] for key in ("kaptCode","identityScope","referenceMonth","complex","costs","freshness")}
    if record["projectionSha256"]!=hashlib.sha256(canonical_bytes(projection)).hexdigest():raise ApartmentError("projection hash mismatch")
    return record

def compile_fixture(path,dataset_version,generated_at,source_registry,source_registry_sha256,accept_synthetic=False):
    _load_source_authority(source_registry,source_registry_sha256)
    value=load_fixture(Path(path),accept_synthetic)
    if value["generatedAt"]!=generated_at:raise ApartmentError("fixture generation mismatch")
    records=_normalize(value,dataset_version,generated_at)
    payloads=[];counts={}
    for source in SOURCE_IDS:
        body=canonical_bytes({"rows":value["sources"][source]});digest=hashlib.sha256(body).hexdigest()
        payloads.append({"content":body,"sourceId":source,"pageIdentity":f"{source}:{digest}","rowCount":len(value["sources"][source])})
        keys={(row["kaptCode"],row["referenceMonth"]) for row in value["sources"][source]}
        counts[source]={"providerRowCount":len(value["sources"][source]),"candidateRecordCount":sum((r["kaptCode"],r["referenceMonth"]) in keys for r in records),"payloadSha256":digest,"quarantinedCount":0}
    receipt={"schemaVersion":"apartment-compilation-receipt-v1","mode":"synthetic","scopeText":value["scopeText"],"generatedAt":generated_at,"datasetVersion":dataset_version,"generatorVersion":"apartments-v1","generatorCommit":_commit(),
             "authorizedSources":list(SOURCE_IDS),"sourceCounts":counts,"providerRowCount":sum(len(value["sources"][x]) for x in SOURCE_IDS),"candidateRecordCount":len(records),
             "unitContract":dict(UNIT_CONTRACT),"freshnessContract":dict(FRESHNESS_CONTRACT),"operationalBlockers":["collection readiness false","credential unavailable","live response schema unvalidated","operation and population closure unvalidated","kaptCode lifecycle unvalidated"]}
    return records,receipt,payloads

def _commit():
    import subprocess
    try:
        value=subprocess.run(["git","rev-parse","HEAD"],cwd=Path(__file__).resolve().parents[2],capture_output=True,text=True,timeout=5,check=True).stdout.strip()
        return value if SHA256.fullmatch(value) else None
    except Exception:return None

def build_candidate_files(records,receipt,dataset_version):
    if not isinstance(records,list) or not records:raise ApartmentError("invalid apartment records")
    for record in records:validate_record(record)
    schema_bytes=canonical_bytes(contract_schema())
    shard={"schemaVersion":"shard-v1","service":SERVICE,"datasetVersion":dataset_version,"shard":"0000","records":records}
    index={"schemaVersion":"search-index-v1","service":SERVICE,"datasetVersion":dataset_version,"records":[{"id":r["id"],"shard":"shards/0000.json","label":r["complex"]["name"],"searchTokens":sorted({r["complex"]["name"],r["kaptCode"]})} for r in records]}
    payloads={"schemas/apartment-management-cost-v1.schema.json":(schema_bytes,"json-schema-v1",0,0),"search-index.json":(canonical_bytes(index),"search-index-v1",0,len(records)),"shards/0000.json":(canonical_bytes(shard),"shard-v1",len(records),len(records))}
    private=dict(receipt);private["receiptExclusion"]="compilation/apartment-receipt.json"
    private["files"]=[{"path":path,"schemaVersion":version,"sha256":hashlib.sha256(body).hexdigest(),"byteCount":len(body),"recordCount":inventory_count} for path,(body,version,_rows,inventory_count) in sorted(payloads.items())]
    private["inventoryTotals"]={"files":3,"candidateRecords":len(records),"searchRecords":len(records),"schemas":1}
    payloads["compilation/apartment-receipt.json"]=(canonical_bytes(private),"apartment-compilation-receipt-v1",0,0)
    return [{"path":path,"bytes":body,"rows":rows} for path,(body,_version,rows,_count) in sorted(payloads.items())]

def _envelope_from_rows(sources,generated_at):
    return {"schemaVersion":"apartment-management-cost-fixture-v1","fixtureKind":"synthetic-golden","mode":"synthetic","scopeText":"Synthetic golden K-apt-shaped complex-level aggregates for tests only; not real production data.","generatedAt":generated_at,"unitContract":dict(UNIT_CONTRACT),"freshnessContract":dict(FRESHNESS_CONTRACT),"sources":sources}

class ApartmentAdapter:
    def __init__(self,mock_live=False):self._mock_live=mock_live
    def source_status(self,source_id):
        if source_id not in SOURCE_IDS:raise ApartmentError("unknown apartment source")
        return {"sourceId":source_id,"registered":True,"operational":False,"reason":LIVE_UNAVAILABLE_REASON}
    def preflight(self,context):
        _validate_source_authority(context.sources)
        if context.mode=="live" and not self._mock_live:raise ApartmentError("apartment live collection unavailable")
    def fixture(self,context):
        records,receipt,payloads=compile_fixture(Path(context.fixture_input),context.dataset_version,context.generated_at,context.source_registry,context.source_registry_sha256,context.accept_synthetic_input)
        return self._result(records,receipt,payloads,context)
    def live(self,context):
        if not self._mock_live:raise ApartmentError("apartment live collection unavailable")
        sources={};payloads=[];aggregate_bytes=0
        byte_limit=context.decoded_bytes_limit
        if isinstance(byte_limit,bool) or not isinstance(byte_limit,int) or byte_limit<=0:raise ApartmentError("invalid aggregate byte limit")
        by_id={x["sourceId"]:x for x in context.sources}
        for source_id in SOURCE_IDS:
            endpoint=by_id[source_id]["endpoints"][0]["url"]
            def request():
                transport=context.transport(source_id,endpoint);response=transport.request(endpoint,content_types={"application/json"})
                if response.status!=200:raise HTTPStatusError(response.status)
                return response.body
            body=context.fetch_page(request,source_id)
            if not isinstance(body,bytes) or aggregate_bytes>byte_limit-len(body):raise ApartmentError("aggregate response limit exceeded")
            aggregate_bytes+=len(body)
            try:parsed=bounded_json_loads(body,max_rows=MAX_ROWS)
            except Exception:raise ApartmentError("invalid mock live response") from None
            _exact(parsed,{"rows"},"mock live envelope")
            if not isinstance(parsed["rows"],list):raise ApartmentError("invalid mock live rows")
            sources[source_id]=parsed["rows"];canonical=canonical_bytes({"rows":parsed["rows"]});digest=hashlib.sha256(canonical).hexdigest()
            payloads.append({"content":canonical,"sourceId":source_id,"pageIdentity":f"{source_id}:{digest}","rowCount":len(parsed["rows"])})
        envelope=_envelope_from_rows(sources,context.generated_at);records=_normalize(envelope,context.dataset_version,context.generated_at)
        counts={source:{"providerRowCount":len(sources[source]),"candidateRecordCount":len(records),"payloadSha256":hashlib.sha256(canonical_bytes({"rows":sources[source]})).hexdigest(),"quarantinedCount":0} for source in SOURCE_IDS}
        receipt={"schemaVersion":"apartment-compilation-receipt-v1","mode":"mock-live","scopeText":envelope["scopeText"],"generatedAt":context.generated_at,"datasetVersion":context.dataset_version,"generatorVersion":"apartments-v1","generatorCommit":_commit(),"authorizedSources":list(SOURCE_IDS),"sourceCounts":counts,"providerRowCount":sum(len(x) for x in sources.values()),"candidateRecordCount":len(records),"unitContract":dict(UNIT_CONTRACT),"freshnessContract":dict(FRESHNESS_CONTRACT),"operationalBlockers":["production live adapter remains disabled"]}
        return self._result(records,receipt,payloads,context)
    def _result(self,records,receipt,payloads,context):
        context._apartment_records=records;context._apartment_receipt=receipt
        summaries=[{"sourceId":source,"declaredTotal":sum(p["rowCount"] for p in payloads if p["sourceId"]==source),"rowCount":sum(p["rowCount"] for p in payloads if p["sourceId"]==source),"pageCount":sum(1 for p in payloads if p["sourceId"]==source),"paginationClosure":True,"pageIdentities":[p["pageIdentity"] for p in payloads if p["sourceId"]==source]} for source in SOURCE_IDS]
        return {"rawPayloads":payloads,"pageCount":len(payloads),"rowCount":sum(p["rowCount"] for p in payloads),"candidateRecordCount":len(records),"sources":summaries}
    def normalize(self,raw_result,context):return build_candidate_files(context._apartment_records,context._apartment_receipt,context.dataset_version)
    def verify_staged_candidate(self,stage):
        receipt=json.loads(_read_regular(stage/"compilation/apartment-receipt.json"));expected={"schemas/apartment-management-cost-v1.schema.json":("json-schema-v1",0),"search-index.json":("search-index-v1",receipt["candidateRecordCount"]),"shards/0000.json":("shard-v1",receipt["candidateRecordCount"])}
        if receipt.get("receiptExclusion")!="compilation/apartment-receipt.json" or [x.get("path") for x in receipt.get("files",[])]!=sorted(expected):raise ApartmentError("candidate inventory mismatch")
        for item in receipt["files"]:
            body=_read_regular(stage/item["path"]);version,count=expected[item["path"]]
            if item!={"path":item["path"],"schemaVersion":version,"sha256":hashlib.sha256(body).hexdigest(),"byteCount":len(body),"recordCount":count}:raise ApartmentError("candidate inventory mismatch")
        shard=json.loads(_read_regular(stage/"shards/0000.json"))
        if not isinstance(shard,dict) or not isinstance(shard.get("records"),list):raise ApartmentError("invalid apartment shard")
        for record in shard["records"]:validate_record(record)

ADAPTER=ApartmentAdapter();ADAPTERS[SERVICE]=ADAPTER

class _Parser(argparse.ArgumentParser):
    def error(self,message):raise ApartmentError("invalid arguments")
def _parser():
    parser=_Parser(add_help=False,allow_abbrev=False,exit_on_error=False)
    parser.add_argument("--fixture",type=Path,required=True);parser.add_argument("--source-registry",type=Path,required=True);parser.add_argument("--source-registry-sha256",required=True)
    parser.add_argument("--dataset-version",required=True);parser.add_argument("--generated-at",required=True);parser.add_argument("--output-parent",type=Path,required=True);parser.add_argument("--accept-synthetic",action="store_true")
    return parser

def _read_regular(path):
    fd=None
    try:
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC);info=os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size>MAX_BYTES:raise ApartmentError("invalid candidate file")
        data=os.read(fd,MAX_BYTES+1)
        if len(data)!=info.st_size:raise ApartmentError("invalid candidate file")
        return data
    except OSError:raise ApartmentError("invalid candidate file") from None
    finally:
        if fd is not None:os.close(fd)

def _same_tree(path,files):
    try:
        expected={item["path"]:item["bytes"] for item in files};actual={}
        for entry in path.rglob("*"):
            info=entry.lstat()
            if stat.S_ISLNK(info.st_mode) or not (stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode)):return False
            if stat.S_ISDIR(info.st_mode):
                if stat.S_IMODE(info.st_mode)!=0o700:return False
            else:
                if stat.S_IMODE(info.st_mode)!=0o600:return False
                actual[entry.relative_to(path).as_posix()]=_read_regular(entry)
        return stat.S_IMODE(path.stat().st_mode)==0o700 and actual==expected
    except (OSError,ApartmentError):return False

def main(argv=None):
    supplied=list(sys.argv[1:] if argv is None else argv)
    try:
        options=[x.split("=",1)[0] for x in supplied if isinstance(x,str) and x.startswith("--")]
        if len(options)!=len(set(options)):raise ApartmentError("invalid arguments")
        args=_parser().parse_args(supplied);parent=_safe_output_parent(args.output_parent);output=parent/args.dataset_version
        records,receipt,_=compile_fixture(args.fixture,args.dataset_version,args.generated_at,args.source_registry,args.source_registry_sha256,args.accept_synthetic);files=build_candidate_files(records,receipt,args.dataset_version)
        if output.exists():
            if _same_tree(output,files):return 0
            raise ApartmentError("output collision")
        stage=parent/f".stage-{uuid.uuid4().hex}";stage.mkdir(mode=0o700)
        try:
            for item in files:
                target=stage/item["path"];target.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
                with target.open("xb") as handle:
                    os.chmod(handle.fileno(),0o600);handle.write(item["bytes"]);handle.flush();os.fsync(handle.fileno())
            if not _same_tree(stage,files):raise ApartmentError("candidate inventory mismatch")
            _rename_noreplace(stage,output);stage=None
            if not _same_tree(output,files):raise ApartmentError("candidate inventory mismatch")
        finally:
            if stage is not None:shutil.rmtree(stage,ignore_errors=True)
        return 0
    except Exception:
        print("apartments: compilation-failed",file=sys.stderr);return 1

if __name__=="__main__":raise SystemExit(main())
