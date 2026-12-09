# K-apt / 공공데이터포털 공동주택 source review

- 공식 문서 기준 시각(as-of): `2026-12-09T19:30:00+09:00`
- 구현 조사자: `conan-kapt-source-preparer`
- review rule: `source-review-v1`
- 권리 상태: **4개 source 모두 bounded normalized factual output 범위로 독립 승인·seal 완료**
- 수집 상태: **준비 중** — `DATA_GO_KR_SERVICE_KEY`를 사용한 인증 호출, live response 검증, 공개 산출물 생성은 하지 않았다.

## Task 18 범위와 결론

Task 18의 승인 단위는 다음 네 개뿐이다. 기본정보를 관리비 API의 결합 보조자료로 묶지 않고 독립 source로 등록했으며, 각 source는 자체 catalog snapshot과 request pin을 갖는다.

| sourceId | dataset | provider | 상태 | 문서화 operation 수 |
| --- | --- | --- | --- | ---: |
| `kapt-apartment-basic-information-api` | `15058453` | 국토교통부 | `approved` | 2 |
| `kapt-common-management-cost-api` | `15057937` | 국토교통부 | `approved` | 17 |
| `kapt-individual-usage-cost-api` | `15059469` | 국토교통부 | `approved` | 10 |
| `kapt-long-term-repair-reserve-api` | `15059160` | 국토교통부 | `approved` | 4 |

기본정보·공용관리비·개별사용료 catalog는 제공기관을 국토교통부로 표시하고 이용허락범위를 “이용허락범위 제한 없음”으로 표시한다.[11][3][4]
장기수선충당금 catalog도 동일한 제공기관과 이용허락범위를 표시한다.[5]
다만 공공데이터포털 이용정책은 제3자 권리가 포함된 공공데이터에는 권리자의 정당한 이용허락이 필요하다고 명시한다.[1] 독립 reviewer는 source별 외부 snapshot과 request를 검토해 raw 비공개 보관, 정규화·요약·파생·재배포만 제한적으로 승인했고 quote와 UI·원문·로고·연락처·개인정보 재사용은 승인하지 않았다. 이 권리 승인은 collection readiness가 아니며 live 수집과 공개를 허용하지 않는다.

`rawRetentionDays=30`은 공식 보존기간이 아니라 보수적 내부정책이다. 승인 후에도 raw API response는 owner-restricted external custody에 최대 30일만 두며, 공개 범위는 검증된 정규화 사실·요약·파생 비교값으로 제한한다. catalog 문구, raw response, 연락처, 로고, 화면 자산은 재배포하지 않는다.

## 공통 registry 수집 계약

- credential env: `DATA_GO_KR_SERVICE_KEY`
- 각 operation별 정확한 HTTPS URL을 독립 endpoint로 등록
- 보수적 제한: endpoint당 `maxRequestsPerMinute=10`, `maxPageSize=1`
- pagination: `none`; closure: `single-response`
- retryable HTTP statuses: `429`, `500`, `502`, `503`, `504`
- terms: `https://data.go.kr/ugs/selectPortalPolicyView.do?polId=POL_00000015`
- correction URL: 각 source의 공공데이터포털 catalog URL
- attribution: 각 catalog의 정확한 제목, 제공기관 `국토교통부`, catalog URL

위 rate, page size, pagination, closure는 live 호출로 확인된 공급자 보장이 아니라 승인 전 fail-closed 수집 경계다. 실제 응답이 페이지 처리나 다른 closure를 요구하면 registry를 조용히 우회하지 말고 source review를 다시 해야 한다.

## 1. 기본정보 API (`kapt-apartment-basic-information-api`)

Catalog는 `https://apis.data.go.kr/1613000/AptBasisInfoServiceV5`를 HTTPS base로 제시하고 기본정보와 상세정보 기능을 문서화한다.[11]

정렬된 endpoint inventory:

1. `https://apis.data.go.kr/1613000/AptBasisInfoServiceV5/getAphusBassInfoV5`
2. `https://apis.data.go.kr/1613000/AptBasisInfoServiceV5/getAphusDtlInfoV5`

권리 검토 대상은 검증된 단지 식별·주소·규모·관리방식·설비·주변시설 사실의 정규화와 관리비 source 결합이다. 계약업체명이나 기타 자유문자열에 제3자 상호·표현물이 포함될 수 있으므로 필드별 검토 없이 공개하지 않는다.

수집 readiness blocker:

- 인증 호출을 하지 않아 실제 join key, schema, null/빈 문자열, 중복, 전체 단지 closure를 검증하지 않았다.
- 기본/상세 operation 사이의 cardinality와 수정 시점이 확인되지 않았다.
- catalog의 실시간 표시는 record별 최신성이나 역사 보존을 보장하지 않는다.

## 2. 공용관리비 API (`kapt-common-management-cost-api`)

Catalog는 `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3`를 HTTPS base로 제시하며 17개 기능을 열거한다.[3]

정렬된 endpoint inventory:

1. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpCleaningCostInfoV3`
2. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpClothingCostInfoV3`
3. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpConsignManageFeeInfoV3`
4. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpDisasterPreventionCostInfoV3`
5. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpDisinfectionCostInfoV3`
6. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpEduTraingCostInfoV3`
7. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpElevatorMntncCostInfoV3`
8. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpEtcCostInfoV3`
9. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpFacilityMntncCostInfoV3`
10. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpGuardCostInfoV3`
11. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpHomeNetworkMntncCostInfoV3`
12. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpLaborCostInfoV3`
13. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpOfcrkCostInfoV3`
14. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpRepairsCostInfoV3`
15. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpSafetyCheckUpCostInfoV3`
16. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpTaxdueInfoV3`
17. `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3/getHsmpVhcleMntncCostInfoV3`

권리 검토 대상은 단지·발생월에 결합된 검증된 공용관리비 수치, 항목, 면적당 단가, 합계·추세·비교값이다.

수집 readiness blocker:

- 실제 응답의 금액 단위, 면적 기준, null/0, 정정 semantics와 항목 간 중복·합계 관계를 검증하지 않았다.
- 17개 operation의 동일 월·단지 closure와 교차-operation 관찰시점 일관성을 확인하지 않았다.
- 인증키, transport, error body, rate 동작을 검증하지 않았다.

## 3. 개별사용료 API (`kapt-individual-usage-cost-api`)

Catalog는 `https://apis.data.go.kr/1613000/AptIndvdlzManageCostServiceV3`를 HTTPS base로 제시하고 10개 기능을 열거한다.[4]

정렬된 endpoint inventory:

1. `https://apis.data.go.kr/1613000/AptIndvdlzManageCostServiceV3/getHsmpBuildingInsuranceFeeInfoV2`
2. `https://apis.data.go.kr/1613000/AptIndvdlzManageCostServiceV3/getHsmpDomesticWasteFeeInfoV2`
3. `https://apis.data.go.kr/1613000/AptIndvdlzManageCostServiceV3/getHsmpElectionOrpnsInfoV2`
4. `https://apis.data.go.kr/1613000/AptIndvdlzManageCostServiceV3/getHsmpElectricityCostInfoV2`
5. `https://apis.data.go.kr/1613000/AptIndvdlzManageCostServiceV3/getHsmpGasRentalFeeInfoV2`
6. `https://apis.data.go.kr/1613000/AptIndvdlzManageCostServiceV3/getHsmpHeatCostInfoV2`
7. `https://apis.data.go.kr/1613000/AptIndvdlzManageCostServiceV3/getHsmpHotWaterCostInfoV2`
8. `https://apis.data.go.kr/1613000/AptIndvdlzManageCostServiceV3/getHsmpMovingInRepresentationMtgInfoV2`
9. `https://apis.data.go.kr/1613000/AptIndvdlzManageCostServiceV3/getHsmpWaterCostInfoV2`
10. `https://apis.data.go.kr/1613000/AptIndvdlzManageCostServiceV3/getHsmpWaterPurifierTankFeeInfoV3`

권리 검토 대상은 단지·발생월별로 검증된 집계 개별사용료 수치, 단가, 합계·추세·비교값이다. 개인 또는 세대별 사용·청구로 추론하거나 표시하지 않는다.

수집 readiness blocker:

- operation 이름 9개는 `V2`, 1개는 `V3`이고 catalog의 model 이름은 `V3`로 표시된다.[4] live 검증 없이 이름을 “수정”하거나 V3 endpoint를 추정하지 않는다.
- 공개 단위가 실제로 단지 집계인지, 사용량·금액 단위와 null/0 의미가 무엇인지 검증하지 않았다.
- 항목별 closure, 전체 단지 coverage, 정정 semantics를 확인하지 않았다.

## 4. 장기수선충당금 API (`kapt-long-term-repair-reserve-api`)

Catalog는 `https://apis.data.go.kr/1613000/AptRepairsCostServiceV3`를 HTTPS base로 제시하고 월사용액·잔액·적립요율·월부과액 조회를 열거한다.[5]

정렬된 endpoint inventory:

1. `https://apis.data.go.kr/1613000/AptRepairsCostServiceV3/getHsmpAccumulationTariffInfoV3`
2. `https://apis.data.go.kr/1613000/AptRepairsCostServiceV3/getHsmpMonthFeeInfoV3`
3. `https://apis.data.go.kr/1613000/AptRepairsCostServiceV3/getHsmpMonthRetalFeeInfoV3`
4. `https://apis.data.go.kr/1613000/AptRepairsCostServiceV3/getHsmpReserveBalanceInfoV3`

Catalog가 문서화한 첫 operation 철자는 `getHsmpMonthRetalFeeInfoV3`이므로 의미상 오타로 보여도 그대로 보존한다.[5] 권리 검토 대상은 검증된 단지·발생월 수치와 요율, 합계·추세·비교값이며 법적 적정성이나 미래 공사비 충족 여부를 단정하는 판단은 제외한다.

수집 readiness blocker:

- 잔액 기준일, 월사용액/월부과액 회계기간, 적립요율 단위, 음수·0·null 의미를 검증하지 않았다.
- 네 operation의 관찰시점 일관성, closure, 정정 semantics를 확인하지 않았다.
- 법률·회계 판단에 필요한 맥락은 이 API inventory만으로 충족되지 않는다.

## XLSX와 K-apt 웹 화면의 지위

`3039714` XLSX는 **탐색한 비권위 참고자료**일 뿐 Task 18의 등록·승인 대상 source가 아니다. 공식 catalog는 파일 이용허락범위를 “이용허락범위 제한 없음”으로 표시하지만, K-apt 자료실은 엑셀을 단순 참고자료로 사용하고 정확한 현시점 자료는 OpenAPI를 참조하라고 안내한다.[6][7] 따라서 XLSX는 operation 발견·과거 검산·누락 탐색의 참고로만 취급하며 registry entry, request, decision, current-value authority로 사용하지 않는다. 원 XLSX도 재배포하지 않는다.

K-apt 웹 화면·UI도 Task 18 source가 아니다. 소개 화면은 관리비 공개 기능을 설명하지만 footer 저작권 문구가 있고, catalog의 데이터 이용 문구가 HTML·디자인·지도·이미지·로고까지 확장된다는 근거는 확인하지 못했다.[8] 화면 scraping, UI raw 보관, 문구·지도·스크린샷·로고 재사용은 승인 범위 밖이다.

## 개인정보·연락처·로고 경계

K-apt는 개인정보 처리방침에서 최소한의 개인정보를 수집·처리한다고 밝힌다.[9] Task 18 산출물에는 성명, 전화번호, 이메일, 담당자, 회원·입주민 정보, 관리사무소 개인 연락처가 필요하지 않다. catalog의 관리부서 전화번호도 데이터 값이 아니라 문의 metadata이므로 제외한다. 국토교통부·한국부동산원·K-apt·공공데이터포털·공공누리 로고를 사용하지 않고, 출처는 텍스트와 canonical hyperlink로 표시한다.[2]

## 출처표시와 correction lineage

- 기본정보: `출처: 국토교통부, 「국토교통부_공동주택 기본 정보제공 서비스」, 공공데이터포털 (https://www.data.go.kr/data/15058453/openapi.do)`
- 공용관리비: `출처: 국토교통부, 「국토교통부_공동주택관리비(공용관리비)정보제공서비스」, 공공데이터포털 (https://www.data.go.kr/data/15057937/openapi.do)`
- 개별사용료: `출처: 국토교통부, 「국토교통부_공동주택관리비(개별사용료)정보제공서비스」, 공공데이터포털 (https://www.data.go.kr/data/15059469/openapi.do)`
- 장기수선충당금: `출처: 국토교통부, 「국토교통부_공동주택관리비(장기수선충당금)정보서비스」, 공공데이터포털 (https://www.data.go.kr/data/15059160/openapi.do)`

기본정보·공용관리비·개별사용료 catalog의 `데이터 개선요청` / `오류신고 및 문의`를 source별 correction URL로 사용한다.[11][3][4]
장기수선충당금도 해당 catalog의 동일 경로를 correction URL로 사용한다.[5]
승인 후 수정 반영 시 이전 값을 조용히 덮어쓰지 않고 `sourceId`, 단지 식별자, 발생월, 이전·새 관찰시각, 변경 전후 값, 신고/정정 reference를 lineage에 남긴다. K-apt Q&A는 관리비 공개 등 시스템 관련 질의의 보조 경로일 뿐 source별 correction authority를 대체하지 않는다.[10]

## 외부 custody와 request projection

공식 catalog의 transformed-browser-DOM 텍스트를 source별 `.bin`으로 byte-for-byte 복사해 repository-external owner-private custody에 보관했다. root와 하위 디렉터리는 `0700`, source snapshot은 `0600`이다. 이 파일을 원시 HTTP bytes라고 주장하지 않는다.

| sourceId | external snapshot | SHA-256 | tracked request SHA-256 |
| --- | --- | --- | --- |
| `kapt-apartment-basic-information-api` | `snapshots/kapt-apartment-basic-information-api.bin` | `3c26bca0ab3d76ddf523d36edde4ac3ee56e67eb86b6f4010299677a3dd990c8` | `501cb800d05b1725dd9b64f960bc8afb2bf28e81b28b18a638ee81b54a84ff42` |
| `kapt-common-management-cost-api` | `snapshots/kapt-common-management-cost-api.bin` | `ea08ef86ba00aeb8148ebda62f769cd8453ba5f6bf7f581fdd28b3cdac8e7a4b` | `7f3412c213802661309bc85a4dddda9a8aac28339fc231d028cc3bca75a8f92f` |
| `kapt-individual-usage-cost-api` | `snapshots/kapt-individual-usage-cost-api.bin` | `0905bdd4e52313f3327a681838710a912fcdc6a47197fdac831704497839ae89` | `9ade2373436eab419f3d7c7b666a705e3762f6eb8d42edba59271332a73657c9` |
| `kapt-long-term-repair-reserve-api` | `snapshots/kapt-long-term-repair-reserve-api.bin` | `d44db17ab3e5469564bd39271deada729133bfa177246160b92152ee941c13d4` | `80eb58e6f450947bcf2ccac3e64b7b58ce7f3a90b9693d8f44519312654133cc` |

네 request는 `data-atlas-source-review.mjs init`으로 생성했으며 `observedAt=2026-12-09T19:30:00+09:00`, implementer `conan-kapt-source-preparer`, rule `source-review-v1`, status `draft`를 고정한다. 구현자와 다른 `conan-kapt-rights-reviewer`가 `2026-12-09T19:33:23+09:00`에 source별 external decision을 작성했고, seal은 exact request·snapshot·decision·terms digest를 registry에 투영했다. Decision 원문과 custody 경로는 repository에 넣지 않는다. 승인 후에도 credential, live schema, 단위, `kaptCode` 수명주기, operation·모집단 closure, 정정 semantics가 미검증이므로 collection readiness는 false다.

## Sources

[1] https://data.go.kr/ugs/selectPortalPolicyView.do?polId=POL_00000015 — 공공데이터 이용정책
[2] https://www.kogl.or.kr/info/license.do — 공공누리 유형안내
[3] https://www.data.go.kr/data/15057937/openapi.do — 국토교통부 공동주택 공용관리비 API
[4] https://www.data.go.kr/data/15059469/openapi.do — 국토교통부 공동주택 개별사용료 API
[5] https://www.data.go.kr/data/15059160/openapi.do — 국토교통부 공동주택 장기수선충당금 API
[6] https://www.data.go.kr/data/3039714/fileData.do — 국토교통부 공동주택 단지 관리비 파일데이터
[7] https://www.k-apt.go.kr/web/board/webReference/boardView.do?seq=21&boardSecret=0&boardType=03&pageNo=1&keyword=&board_pwd=&scodeT=03 — K-apt 관리비정보 자료실
[8] https://www.k-apt.go.kr/cmmn/kaptsystemintro.do — K-apt 개요 및 체계
[9] https://www.k-apt.go.kr/cmmn/knew_privacyGuide.do — K-apt 개인정보 처리방침
[10] https://www.k-apt.go.kr/web/board/webQna/boardList.do — K-apt 질의응답
[11] https://www.data.go.kr/data/15058453/openapi.do — 국토교통부 공동주택 기본정보 API
