# HIRA 비급여진료비 source review

- 공식 문서 기준 시각(as-of): `2026-12-11T08:09:28+09:00`
- 구현 조사자: `conan-hira-source-preparer`
- review rule: `source-review-v1`
- 권리 상태: **taxonomy는 bounded factual 범위 승인, 의료기관 신고 가격은 제3자 권리 근거 부족으로 차단**
- 수집 상태: **준비 중** — credential 조회, live API 호출, production record 수집, 공개 산출물 생성은 하지 않았다.

## Task 24 범위

공식 catalog dataset `15001700`은 병원급 이상 의료기관의 비급여 항목 코드, 의료기관별 가격, 종별·지역별 집계를 설명하며 제공기관을 건강보험심사평가원으로 표시한다.[1][2]

하나의 catalog 아래 서로 다른 권리 주체와 의미가 섞이지 않도록 다음 두 source로 분리한다.

| sourceId | 승인 요청 범위 | operation |
| --- | --- | --- |
| `hira-nonpayment-item-codes` | 2016년 3월 이후 표준 비급여 항목 taxonomy와 적용기간 | `getNonPaymentItemCodeList2` |
| `hira-nonpayment-provider-prices` | 2016년 3월 이후 병원급 이상 의료기관이 신고한 항목·가격·적용기간 | `getNonPaymentItemHospDtlList`, `getNonPaymentItemHospList2` |

2016년 2월 이전 legacy operation 두 개와 HIRA 제공 종별·지역별 집계 operation 두 개는 초기 승인 범위에서 제외한다. Legacy model은 별도 역사적 의미 검토가 필요하고, 공급자 집계는 Data Atlas가 동일 조건으로 계산할 비교값과 혼동될 수 있어 별도 source review 없이는 사용하지 않는다.

## 공식 범위와 수집 계약

공식 catalog는 coverage를 모든 의료기관이 아니라 **병원급 이상 의료기관**으로 한정한다.[1][2]

공식 문서는 API base를 `https://apis.data.go.kr/B551182/nonPaymentDamtInfoService`로, 응답 형식을 XML로, 인증방식을 공공데이터포털 service key로 설명한다.[1][2]

HIRA Open API 안내는 인증키 신청·승인을 공공데이터포털에서 수행하며 인증키를 타인에게 양도하거나 공유할 수 없다고 명시한다.[4]

Registry의 endpoint별 `maxRequestsPerMinute=10`, `maxPageSize=100`, `pagination=page`, `closure=total-count`는 공급자가 보장한 운영 제한이 아니라 live 검증 전의 보수적 fail-closed 수집 경계다. 실제 credential, transport, schema, total-count 안정성, 중복·수정 중 traversal, 전체 모집단 closure는 검증되지 않았다.

## 권리 경계

Catalog HTML은 이용허락범위를 공공누리 제1유형으로 표시한다.[1]

Schema.org catalog metadata는 같은 license에 **제3자 권리 포함** 문구를 함께 표시한다.[2]

공공누리 제1유형은 출처표시 조건으로 공유, 변경, 영리 이용을 허용하지만 이용조건 변경 가능성과 정확성·지속 제공에 대한 면책을 둔다.[6]

HIRA 공공데이터 이용안내는 공공데이터의 영리 목적 이용을 포함한 자유로운 활용을 보장한다고 설명한다.[3]

반면 HIRA 일반 회원·웹서비스 이용약관은 서비스에서 얻은 정보의 복제·가공·배포·상업적 이용을 제한하는 조항을 포함한다.[7]

Task 24는 공개 API catalog와 HIRA 공공데이터 안내를 데이터 제공의 직접 근거로 검토하되, 일반 웹서비스 약관과의 관계를 임의로 해소하지 않는다. 독립 reviewer는 HIRA-authored taxonomy만 제한 승인했고, 병원이 신고한 이름·가격·적용기간·URL·자유문자열은 source-specific rightsholder authority가 없어 차단했다.

### Item taxonomy 후보 범위

- 포함 후보: 2016년 3월 이후 표준 비급여 코드, 분류 코드·명칭, 적용개시일, 적용종료일.
- 제외: 설명·주석 등 자유서술 필드, catalog prose, 참고문서 원본, raw response 공개 다운로드, 로고·UI 자산.
- 날짜는 grammar와 sentinel 의미를 live schema에서 검증하기 전까지 현재성 판단에 사용하지 않는다.

### Provider price 후보 범위

- 포함 후보: opaque encrypted `ykiho`, 의료기관명·종별·지역, HIRA 비급여 코드·명칭, 적용기간, 신고 금액 또는 범위.
- 별도 권리 근거 없이는 제외: 병원별 URL, 병원 작성 자유문자열, 연락처, 로고·UI 자산, 환자·개인 단위 정보, raw response 공개 다운로드.
- `ykiho`는 공개 식별자·영구 식별자·URL-safe identifier라고 가정하지 않는다. rotation, collision, lifecycle과 재배포 지위를 확인하기 전에는 opaque source value로만 취급한다.
- `curAmt`, `minPrc`, `maxPrc`는 문서와 live response 검증 전에는 실제 환자 청구액, 최종 결제액, 단일 시술 총액 또는 KRW 단위라고 단정하지 않는다.
- `adtFrDd`, `adtEndDd`는 검증된 grammar와 sentinel 의미가 확보된 뒤에도 신고된 적용기간으로만 표시한다. 겹치는 기간은 임의로 병합하지 않고 quarantine한다.

## 제품 표현 제한

비급여 공개 가격은 의료 품질, 안전성, 적합성, 추천, 가성비 또는 실제 환자 부담액을 뜻하지 않는다. 병원 순위나 최저가 추천을 파생하지 않는다.

`0`, missing, withheld, invalid, 범위값을 서로 다른 상태로 보존한다. 평균·중앙값·최저·최고는 같은 항목 코드, 적용기간, 의료기관 종별·지역 조건이 검증된 cohort 안에서만 별도 파생값으로 표시한다.

병원 검색어, 항목 ID, provider ID, 지역 필터와 상세 query는 분석 도구·광고 도구·외부 referrer에 전송하지 않는다.

## 외부 custody와 request projection

공식 HTTPS 문서의 exact response bodies를 redirect 이후 bytes로 owner-private external custody에 보관했다. root와 하위 디렉터리는 `0700`, snapshot과 terms bundle은 current UID의 regular file, mode `0600`, link count `1`이다.

두 source는 동일한 공식 catalog·HIRA 공공데이터 안내 bundle을 source별 독립 snapshot 파일로 고정했다. Snapshot SHA-256은 모두 `f6386685afe25661d8d61931b4459783c80e7f64025671337950c6f6b77cc502`다.

Tracked request SHA-256:

- `hira-nonpayment-item-codes`: `04af9217b0bb48fea1e0371f7355a2646beeb2bfbd6e42f4bdf92b58f6ab439d`
- `hira-nonpayment-provider-prices`: `c56354b29aebe24883e91f9ece8a73ccd237bc8edb94c2b3d3fa3c1d19d334be`

Terms bundle SHA-256은 `eba5255fc86ee6f5bef17478047a21fbac499af5a44620c84cdcd3c8209a66e2`이며, 공공데이터포털 정책, 공공누리 제1유형, HIRA 일반 이용약관을 함께 보존했다.[5][6][7]

독립 reviewer `conan-hira-rights-reviewer`는 taxonomy source를 `approved`, provider-price source를 `blocked`로 판정했다. Taxonomy 승인은 `getNonPaymentItemCodeList2`의 HIRA-authored factual code·분류명·항목명·적용기간에 한정되며 prose·provider-submitted data·raw 공개는 제외한다. Provider-price decision은 제3자 rightsholder authority가 새로 확보되기 전까지 quote·summarize·normalize·derive·redistribute를 모두 금지한다.

Decision SHA-256:

- `hira-nonpayment-item-codes`: `bb1a6c340c4b9015cb3cd2fc3fd832f5a6a105b48d729ae2d289ecd35c6add9e`
- `hira-nonpayment-provider-prices`: `6cbbac10879b4cd43a88d27fd959faa1a6ab1f92fee7faf07d0861d01877f13a`

두 decision 모두 exact request·snapshot·terms digest, reviewer/implementer 분리와 chronology를 seal에 결속한다. `storeRaw=true`는 owner-private custody의 감사·처리용 최대 30일 보관만 뜻하며 공개 raw-response 배포를 허용하지 않는다.

## Collection-readiness blockers

- `DATA_GO_KR_SERVICE_KEY`는 현재 환경에 없으며 credential 값은 조회·출력·보존하지 않았다.
- Live status, redirects, content type, XML schema, error body, throttling behavior를 검증하지 않았다.
- page/total-count traversal 중 mutation, duplicate, exact termination, population closure를 검증하지 않았다.
- encrypted `ykiho`의 안정성·수명주기·재배포 지위를 검증하지 않았다.
- 가격 단위, 0/missing/withheld, 최소·최대·현재금액의 의미, 적용기간 sentinel과 정정 semantics를 검증하지 않았다.
- 병원급 이상 coverage가 현재 HIRA 웹 화면의 전체 의료기관 공개 범위와 같다고 가정하지 않는다.
- 권리 승인은 collection readiness나 publication approval을 자동으로 의미하지 않는다.

## Sources

[1] https://www.data.go.kr/data/15001700/openapi.do
[2] https://www.data.go.kr/catalog/15001700/openapi.json
[3] https://opendata.hira.or.kr/op/opc/selectOpenDataInfoView.do
[4] https://opendata.hira.or.kr/op/opc/selectOpenApiInfoView.do
[5] https://www.data.go.kr/ugs/selectPortalPolicyView.do?polId=POL_00000015
[6] https://www.kogl.or.kr/info/licenseType1.do
[7] https://opendata.hira.or.kr/op/opb/selectUseAgrmtInfoView.do
