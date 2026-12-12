# 한국산업인력공단 National Technical Qualification source-review brief

Observed: `2026-12-06T17:39:59+09:00`

Implementer: `conan-certification-source-preparer`

Rule: `source-review-v1`

Review state: **rights approved and sealed** for all four tracked sources. The completed seal transactions changed each registry entry to `approved` and stored only the independently reviewed decision projection and exact request/snapshot/decision pins in `reviewSeal`; decision bytes remain repository-external. This state authorizes only the bounded rights scope below. It does **not** establish collection readiness: credentials are absent, the HTTPS candidates and live schemas are unverified, and the source-specific semantic blockers remain in force.

## Scope and population boundary

The provider is exactly **한국산업인력공단**. Q-Net is the service surface and 공공데이터포털 is the catalog surface; neither is part of the provider name. This review is limited to **국가기술자격** qualification items, item-specific current-year exam schedules, item-specific exam fees, and qualification statistics. It excludes 국가전문자격, 과정평가형자격, 일학습병행자격, personal applicant data, credentials, public contact-person data, raw-response publication, original/reference-file republication, catalog prose, notices, and logos.

The metadata API includes both technical and professional qualifications, so normalized metadata must require `qualgbcd=T` (`T:기술자격`) and reject `qualgbcd=S` (`S:전문자격`). The other proposed records must bind back to that filtered technical-qualification population. Process-assessment and work-learning datasets are not substitutes.

## Shared access and rights triage

- Official portal use policy and terms: <https://www.data.go.kr/ugs/selectPortalPolicyView.do>
- The individual official catalog pages identify 한국산업인력공단, display `이용허락범위 제한 없음`, and link the portal policy. The independent reviewer approved only bounded normalized factual redistribution: search/detail/comparison output, filtering and comparisons, validated aggregation/derivation where stated below, and correction lineage with the exact catalog title/provider attribution carried by each registry entry.
- `storeRaw=true` is limited to owner-restricted, non-public API-response retention for at most 30 days, then deletion. `quote=false`: no catalog/response prose, notices, unstructured fee text as quotation, original/reference files, raw-response downloads, or logos may be published. Credentials and personal/contact data are excluded. Separately identified third-party rights still require permission.
- Catalog correction semantics: each catalog page exposes `데이터 개선요청` / `오류신고 및 문의`; refreshes must preserve the source URL and observation time, replace normalized records only after validation, and retain correction lineage rather than silently rewriting history.
- Gateway errors documented on the catalog pages: retry provider codes `01` and `05`; treat `22`/`23` as quota throttling; do not retry authentication/permission codes `20`, `30`, or `31` until configuration is corrected. Conservative HTTP retry set: `429, 500, 502, 503, 504`.
- Credential environment: `DATA_GO_KR_SERVICE_KEY`. All required credentials were absent at observation time. No API call was made.
- The official catalog documents only legacy `http://openapi.q-net.or.kr/...` service URLs. Because the runtime schema requires HTTPS, the registry preserves the same host/path with `https://` only as an **unverified transport candidate**, not as provider-confirmed HTTPS. The collector must not call any candidate until both HTTPS transport and the credential are operationally validated.

## 1. `hrdkorea-ntq-qualification-metadata`

- Official dataset ID: `15003024`; operation scope: `getList`.
- Canonical documentation: <https://www.data.go.kr/data/15003024/openapi.do>
- Documented endpoint: `http://openapi.q-net.or.kr/api/service/rest/InquiryListNationalQualifcationSVC/getList`
- Registry HTTPS candidate: `https://openapi.q-net.or.kr/api/service/rest/InquiryListNationalQualifcationSVC/getList`
- Credential: `DATA_GO_KR_SERVICE_KEY` (present: **false**)
- Fields: `qualgbcd`, `qualgbnm`, `seriescd`, `seriesnm`, `jmcd`, `jmfldnm`, `obligfldcd`, `obligfldnm`, `mdobligfldcd`, `mdobligfldnm`.
- Population: HRDKorea-administered technical and professional national qualifications; normalized output is strictly `qualgbcd=T`. Professional rows are excluded.
- History/currentness: no effective-date or history fields are documented; treat as latest/current list only.
- Provider quota observation: development account `1,000`; operating traffic can be increased by application after registering a use case. The catalog does not state the quota period or per-second allowance.
- Conservative local policy: 2 requests/minute, one full-list response, maximum 10,000 rows, fail if the response shape changes or population closure cannot be proved.
- Pagination/closure: no page fields documented; single response.
- Credential-free alternative inspected: official Q-Net technical qualification list UI, <https://www.q-net.or.kr/crf005.do?id=crf00501>. No machine-readable bulk equivalent was established. The file dataset at <https://www.data.go.kr/data/3038404/fileData.do> is descriptive item information, not an equivalent code/series/field list; it was not downloaded.
- Operational blockers: credential absent; HTTPS transport, current schema, and single-response population closure unverified. No effective-date or history fields are documented, so this source cannot support historical/effective-date claims.
- Rights boundary: normalized factual code/name records, filtering, search/detail/comparison pages, and comparisons are approved only for `qualgbcd=T`, with the exact registry attribution. `qualgbcd=S`, 과정평가형자격, 일학습병행자격, raw publication, prose quotation, original files, credentials, personal/contact data, and logos are excluded.

## 2. `hrdkorea-ntq-exam-schedules`

- Official dataset ID: `15003029`; operation scope: `getJMList`.
- Canonical documentation: <https://www.data.go.kr/data/15003029/openapi.do>
- Documented endpoint: `http://openapi.q-net.or.kr/api/service/rest/InquiryTestInformationNTQSVC/getJMList`
- Registry HTTPS candidate: `https://openapi.q-net.or.kr/api/service/rest/InquiryTestInformationNTQSVC/getJMList`
- Credential: `DATA_GO_KR_SERVICE_KEY` (present: **false**)
- Request binding: required `jmCd`, plus `serviceKey`.
- Fields: `jmfldmm`, `implplannm`; written application (`docregstartdt`, `docregenddt`), written exam (`docexamstartdt`, `docexamenddt`), written result (`docpassdt`), eligibility-document submission (`docsubmitstartdt`, `docsubmitenddt`), practical application (`pracregstartdt`, `pracregenddt`), practical exam (`pracexamstartdt`, `pracexamenddt`), final result window (`pracpassstartdt`, `pracpassenddt`), and occupation codes/names.
- Population/history: item-specific **current-year** National Technical Qualification schedules. The catalog warns item schedules can differ from grade-level schedules. No historical schedule endpoint was established. The endpoint does not separately document interview-only stage semantics.
- Update cadence: catalog says real-time.
- Provider quota observation: development account `1,000`; operating traffic increase by application. Period and per-second allowance are not stated.
- Conservative local policy: 10 requests/minute, one `jmCd` per call, maximum 100 rows per qualification, reject duplicate year/round/stage records.
- Pagination/closure: no page fields documented; single response per `jmCd`.
- Credential-free alternative inspected: official schedule search UI, <https://www.q-net.or.kr/crf021.do?id=crf02103>. It is not an established stable bulk/download channel; no large download was performed.
- Operational blockers: credential absent; HTTPS transport, current-year closure, and interview-only stage mapping unvalidated. Unknown stages must be rejected and item/region changes disclosed until semantics are validated.
- Rights boundary: normalized current-year item dates/stages, update/correction lineage, search/detail/comparison pages, and comparisons are approved with the exact registry attribution. Records must bind by `jmCd` to the `qualgbcd=T` metadata population. Grade-level schedules, linked notices, unknown stages, the excluded qualification populations, raw responses, prose/original files, credentials, personal/contact data, and logos are excluded.

## 3. `hrdkorea-ntq-exam-fees`

- Official dataset ID: `15003029`; operation scope: `getFeeList`.
- Canonical documentation: <https://www.data.go.kr/data/15003029/openapi.do>
- Documented endpoint: `http://openapi.q-net.or.kr/api/service/rest/InquiryTestInformationNTQSVC/getFeeList`
- Registry HTTPS candidate: `https://openapi.q-net.or.kr/api/service/rest/InquiryTestInformationNTQSVC/getFeeList`
- Credential: `DATA_GO_KR_SERVICE_KEY` (present: **false**)
- Request binding: required `jmCd`, plus `serviceKey`.
- Fields: `jmfldnm`, `infogb`, `contents`, `obligfldcd`, `obligfldnm`, `mdobligfldcd`, `mdobligfldnm`. The official sample for `contents` is `1차:18800, 2차: 20200`; the endpoint does not document a structured fee-stage/value pair.
- Population/history: one technical qualification item per `jmCd`; current fee information only, with no date/history field documented.
- Update cadence: catalog says real-time.
- Provider quota observation: development account `1,000`; operating traffic increase by application. Period and per-second allowance are not stated.
- Conservative local policy: 10 requests/minute, one `jmCd` per call, one response item set; reject unknown `contents` grammar rather than guessing that `1차` and `2차` always mean written and practical.
- Pagination/closure: no page fields documented; single response per `jmCd`.
- Credential-free alternative inspected: official Q-Net qualification detail/list surface, <https://www.q-net.or.kr/crf005.do?id=crf00501>. No equivalent bulk/download fee artifact was established; no large download was performed.
- Operational blockers: credential absent; HTTPS transport and current fee-text semantics unvalidated. `contents` has no documented structured stage/value schema or effective-date/history field; unknown grammar must be rejected rather than guessed.
- Rights boundary: only validated fee amounts/stage labels, search/detail/comparison pages, and comparisons are approved with the exact registry attribution. The unstructured `contents` text is parsing input and must not be quoted. Records must bind by `jmCd` to `qualgbcd=T`; inferred written/practical meanings, unknown grammar, excluded qualification populations, raw responses, prose/original files, credentials, personal/contact data, and logos are excluded.

## 4. `hrdkorea-ntq-qualification-statistics`

- Official dataset ID: `15089380`; operation scope: `getList`.
- Canonical documentation: <https://www.data.go.kr/data/15089380/openapi.do>
- Documented endpoint: `http://openapi.q-net.or.kr/api/service/rest/InquiryQualPassRateSVC/getList`
- Registry HTTPS candidate: `https://openapi.q-net.or.kr/api/service/rest/InquiryQualPassRateSVC/getList`
- Credential: `DATA_GO_KR_SERVICE_KEY` (present: **false**)
- Request fields: `grdCd`, `baseYY`, optional `pageNo`, optional `numOfRows`, and `serviceKey`.
- Response fields: `examPassCnt`, `examTypCcd`, `grdNm`, `implSeq`, `implYy`, `jmFldNm`, `passRate`, `recptNoCnt`, `numOfRows`, `pageNo`, `totalCount`, `resultCode`, `resultMsg`.
- Population/binding: National Technical Qualification rows by grade and base year. The response has no `jmCd` and binds qualifications only by `jmFldNm`; name-only joins are forbidden, so stable qualification binding remains unresolved.
- History/currentness: the caller supplies a year and receives year/session rows; the earliest supported year is not documented. Catalog update cadence is real-time.
- Denominator semantics: the official table labels `recptNoCnt` as **응시자수** (exam takers), not receipt/application count. Its sample (`examPassCnt=2`, `recptNoCnt=19`, `passRate=10.5%`) is consistent with passers divided by exam takers. Normalized output must call this `examineeCount`, not `applicationCount`; exact zero/rounding behavior requires API validation. The requested application-count measure is not established by this endpoint.
- Provider quota observation: development account `10,000`; operating traffic increase by application. Period and per-second allowance are not stated.
- Conservative local policy: 10 requests/minute, `numOfRows<=100`, increment `pageNo`, deduplicate rows, and close only when accumulated unique rows equal `totalCount`.
- Pagination/closure: page/`totalCount`.
- Credential-free bulk alternative inspected: Ministry of Employment and Labor National Technical Qualification statistical yearbook, <https://www.data.go.kr/data/15118639/fileData.do>. Its official metadata says annual, 540 items, 1975–2025, and original-file download. The large PDF was **not** downloaded; its exact table fields and denominator semantics need bounded document review.
- Operational blockers: credential absent; HTTPS transport, earliest history, technical-grade-code closure, stable qualification-code binding, zero-denominator/rounding/correction semantics, and annual aggregation remain unvalidated. `recptNoCnt=응시자수`; this endpoint establishes no application counts. No `jmCd` exists in the documented response, and name-only joins are forbidden.
- Rights boundary: annual/session examinee counts, passer counts, supplied or transparently recomputed rates after semantic validation, aggregation, search/detail/comparison pages, and comparisons are approved with the exact registry attribution. Application-count output, name-only joins, yearbook/original-file republication, excluded qualification populations, raw responses, prose, credentials, personal/contact data, and logos are excluded.

## Restricted evidence

Repository-external snapshots and independent decisions remain under the owner-private HRDKorea review custody root. Each source snapshot is deterministic UTF-8 transformed research content, not raw HTTP bytes. Shared policy text is separately pinned as `hrdkorea-public-data-terms.bin` and may serve all four decisions because the exact retained bytes are shared. Requests pin source-specific snapshot digests. The external decisions remain read-only authority inputs; the tracked non-null `reviewSeal` values bind their exact digests and projections, and all four tracked statuses are `approved`. Full registry verification therefore requires both the existing OpenDART custody root and this HRDKorea custody root. None of these seals removes the operational no-call blockers documented above.

## Staged production replacement authorities (rights approved and sealed)

Two newly discovered interfaces are independently approved and sealed. They do not inherit any of the four earlier seals, and their exact requests, source snapshots, decisions, terms evidence, reviewer identity, and permissions are pinned separately:

- `hrdkorea-ntq-current-items-file` (dataset `15082998`) is the annual, credential-free 국가자격 종목 목록 file catalog. The retained CP949 file has the exact columns 자격구분코드, 자격구분명, 계열명, and 종목명, with 613 rows: 513 exact `T`/`국가기술자격` rows and 100 excluded `S`/`국가전문자격` rows. Approval covers normalization and redistribution only for the 513 technical rows, with a derived identifier based solely on the exact factual row fields. `storeRaw`, quotation, and summarization remain prohibited; raw bytes are ephemeral operator input and are not published.
- `hrdkorea-ntq-general-schedule-2026` (dataset `15074408`) is the HTTPS `getQualExamSchdList` operation. Approval covers only the normalized 2026 `T`/`국가기술자격` factual schedule fields. A bounded readiness observation found `resultCode=00`, an effective maximum page size of 50, and exact closure at 74 rows (50, 24, then 0), with no duplicates. The rows contain no `jmCd` or item name, so this source supports only a separate general calendar. Blank dates map to unavailable (`null`). The practical fields remain labelled `practicalOrInterview`; item binding, interview-only inference, missing-date inference, derived status, raw retention, quotation, and summarization are prohibited.

The staged activation contract is intentionally partial: searchable current technical-qualification metadata plus a separate general calendar. Item-specific schedules, fees, and statistics are `not_collected`, not zero, none, or unpublished. The source-rights gate is now closed, but rights approval does not prove collection readiness. Production still requires the pinned official CSV bytes, live credential and provider checks, exact schema and pagination closure, candidate/finalization verification, immutable publication, and pointer activation. No production artifact or active pointer is created by the seal transaction.
