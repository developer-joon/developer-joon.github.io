# HRDKorea/Q-Net National Technical Qualification source-review brief

Observed: `2026-12-06T17:39:59+09:00`

Implementer: `conan-certification-source-preparer`

Rule: `source-review-v1`

Review state: **research only**. No decision, approval, or seal is created by this preparation.

## Scope and population boundary

This review is limited to **국가기술자격** qualification items, item-specific current-year exam schedules, item-specific exam/application fees, and qualification statistics. It excludes 국가전문자격, 과정평가형자격, 일학습병행자격, personal applicant data, credentials, raw-response publication, and original-file republication.

The metadata API includes both technical and professional qualifications, so normalized metadata must require `qualgbcd=T` (`T:기술자격`) and reject `qualgbcd=S` (`S:전문자격`). The other proposed records must bind back to that filtered technical-qualification population. Process-assessment and work-learning datasets are not substitutes.

## Shared access and rights triage

- Official portal use policy and terms: <https://www.data.go.kr/ugs/selectPortalPolicyView.do>
- The policy says third-party rights in public data require the rights holder's valid permission and describes public-Nuri license types. The individual catalog pages display `이용허락범위 제한 없음`, but this preparation does **not** convert either statement into redistribution approval.
- Intended public product output: normalized qualification, schedule, fee, and statistic records; attribution to 한국산업인력공단/Q-Net and a source URL; no raw-response downloads, API credentials, personal data, or public contact-person data.
- Raw-retention proposal: at most 30 days in owner-restricted, repository-external custody for reproducibility, then delete. Raw responses are not proposed as public downloads.
- Catalog correction semantics: each catalog page exposes `데이터 개선요청` / `오류신고 및 문의`; refreshes must preserve the source URL and observation time, replace normalized records only after validation, and retain correction lineage rather than silently rewriting history.
- Gateway errors documented on the catalog pages: retry provider codes `01` and `05`; treat `22`/`23` as quota throttling; do not retry authentication/permission codes `20`, `30`, or `31` until configuration is corrected. Conservative HTTP retry set: `429, 500, 502, 503, 504`.
- Credential environment proposal: `DATA_GO_KR_SERVICE_KEY`. Presence at observation time: **false**. No API call was made.
- The catalog literally documents legacy `http://openapi.q-net.or.kr/...` service URLs. The registry requires HTTPS and records the same host/path with `https://` as an **unverified transport candidate**. No API call or TLS probe was made; a reviewer must not treat the HTTPS candidate as operationally validated.

## 1. `hrdkorea-ntq-qualification-metadata`

- Official dataset ID / operation: `15003024:getList`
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
- Current blockers: credential absent; HTTPS candidate and current population closure unverified; rights review pending.
- Reviewer questions: Does the dataset-specific label plus portal policy authorize storing and redistributing the listed normalized fields with attribution? Must any public-Nuri mark or wording be carried? Is 30-day restricted raw retention permitted? Is filtering `qualgbcd=T` sufficient to exclude all professional/non-technical items?

## 2. `hrdkorea-ntq-exam-schedules`

- Official dataset ID / operation: `15003029:getJMList`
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
- Current blockers: credential absent; HTTPS candidate, current-year closure, and interview-stage mapping unverified; rights review pending.
- Reviewer questions: May the date fields be normalized and redistributed with attribution? Does the right cover updates/corrections, not merely interactive access? Is a separate review required for schedule notices linked by the UI? What disclosure is required for item/region variance and amended dates?

## 3. `hrdkorea-ntq-exam-fees`

- Official dataset ID / operation: `15003029:getFeeList`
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
- Current blockers: credential absent; HTTPS candidate and current fee-text grammar unverified; rights review pending.
- Reviewer questions: May exact fee amounts and stage labels be normalized and redistributed? Is the unstructured `contents` field itself copyrightable text that should not be quoted? What correction timestamp or effective date must accompany fee changes? Is restricted 30-day raw retention permissible?

## 4. `hrdkorea-ntq-qualification-statistics`

- Official dataset ID / operation: `15089380:getList`
- Canonical documentation: <https://www.data.go.kr/data/15089380/openapi.do>
- Documented endpoint: `http://openapi.q-net.or.kr/api/service/rest/InquiryQualPassRateSVC/getList`
- Registry HTTPS candidate: `https://openapi.q-net.or.kr/api/service/rest/InquiryQualPassRateSVC/getList`
- Credential: `DATA_GO_KR_SERVICE_KEY` (present: **false**)
- Request fields: `grdCd`, `baseYY`, optional `pageNo`, optional `numOfRows`, and `serviceKey`.
- Response fields: `examPassCnt`, `examTypCcd`, `grdNm`, `implSeq`, `implYy`, `jmFldNm`, `passRate`, `recptNoCnt`, `numOfRows`, `pageNo`, `totalCount`, `resultCode`, `resultMsg`.
- Population/binding: National Technical Qualification rows by grade and base year. The response binds qualifications by `jmFldNm`; the documentation does not expose `jmCd`, so joining to metadata by stable code is unresolved.
- History/currentness: the caller supplies a year and receives year/session rows; the earliest supported year is not documented. Catalog update cadence is real-time.
- Denominator semantics: the official table labels `recptNoCnt` as **응시자수** (exam takers), not receipt/application count. Its sample (`examPassCnt=2`, `recptNoCnt=19`, `passRate=10.5%`) is consistent with passers divided by exam takers. Normalized output must call this `examineeCount`, not `applicationCount`; exact zero/rounding behavior requires API validation. The requested application-count measure is not established by this endpoint.
- Provider quota observation: development account `10,000`; operating traffic increase by application. Period and per-second allowance are not stated.
- Conservative local policy: 10 requests/minute, `numOfRows<=100`, increment `pageNo`, deduplicate rows, and close only when accumulated unique rows equal `totalCount`.
- Pagination/closure: page/`totalCount`.
- Credential-free bulk alternative inspected: Ministry of Employment and Labor National Technical Qualification statistical yearbook, <https://www.data.go.kr/data/15118639/fileData.do>. Its official metadata says annual, 540 items, 1975–2025, and original-file download. The large PDF was **not** downloaded; its exact table fields and denominator semantics need bounded document review.
- Current blockers: credential absent; HTTPS candidate, earliest history, technical-grade-code closure, stable qualification-code binding, application counts, and rate rounding/zero semantics unresolved; rights review pending.
- Reviewer questions: May normalized counts/rates be redistributed? Does the rights label cover derived rates and joins? Is name-only binding acceptable, or must this source remain blocked until a stable item code is available? Does `passRate` use `examPassCnt / recptNoCnt` in all cases, including zero denominators and corrected rows? Can the annual PDF be used as a separate source without republishing the original file?

## Restricted evidence

Repository-external snapshots are under `/home/bread/.hermes/profiles/conan/reviews/data-atlas-hrdkorea/snapshots/`. Each source snapshot is deterministic UTF-8 transformed research content, not raw HTTP bytes. Shared policy text is separately pinned as `hrdkorea-public-data-terms.bin`. Requests pin the source-specific snapshot digests. Decisions and seals are intentionally absent.
