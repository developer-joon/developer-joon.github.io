# 기업마당 지원사업 공고 source review

- 공식 문서 기준 시각(as-of): `2026-12-10T04:20:23+09:00`
- 구현 조사자: `conan-bizinfo-source-preparer`
- review rule: `source-review-v1`
- 권리 상태: **제3유형 경계 안의 변경 없는 최소 metadata·링크 재배포만 독립 승인·seal 완료**
- 수집 상태: **준비 중** — `DATA_GO_KR_SERVICE_KEY`가 현재 환경에 없고 credentialed live API 호출·응답 schema 검증·공개 산출물 생성은 하지 않았다.

## Task 21 범위

Task 21의 후보 authority는 공공데이터포털 dataset `15157820`, 「중소벤처기업부_중소기업 지원사업 공고 조회 서비스」다. Catalog는 기업마당에서 제공하는 중앙행정기관·지방자치단체·유관기관의 최신 지원사업 공고를 당해연도 범위에서 일간 갱신한다고 설명한다.[1][2]

등록 source:

- sourceId: `bizinfo-support-program-announcements`
- provider: `중소벤처기업부`
- canonical document: `https://www.data.go.kr/data/15157820/openapi.do`
- endpoint: `https://apis.data.go.kr/1421000/bizinfo`
- credential env name: `DATA_GO_KR_SERVICE_KEY`
- local safety policy: `10 requests/minute`, `100 rows/page`
- pagination/closure candidate: `page` / `total-count`

위 rate와 page size는 provider가 보장한 공식 제한이 아니라 live 수집 전의 보수적 로컬 상한이다. Catalog의 개발계정 트래픽 `10,000`은 일간 신청 가능량으로 표시되며 local per-minute throttle과 동일한 개념이 아니다.[1]

기업마당의 별도 정책정보 개방 문서는 지원사업 API가 `pageUnit`, `pageIndex`, 전체건수 `totCnt`, 공고 ID·공고 URL·기관·신청기간·지원대상·분야·해시태그 등을 제공한다고 문서화한다.[3] 같은 사이트는 정책정보 개방 범위를 마감되지 않은 공고로 한정한다고 설명한다.[4] 반면 공공데이터포털 catalog는 당해연도 데이터라고 설명하므로, 실제 population이 “당해연도 전체”인지 “미마감 공고만”인지 credentialed response와 pagination closure로 확인하기 전에는 전국·연간 전체 공고라고 주장할 수 없다.

## 권리 경계

Catalog와 Schema.org metadata는 이 dataset의 license를 `공공저작물 : 출처표시, 변경금지 (제 3유형)`으로 표시한다.[1][2]

공공누리 제3유형은 상업적 공유·이용은 허용하지만 저작물 변경과 2차적 저작물 작성을 금지하고 출처표시를 요구한다.[6]

공공데이터포털 이용정책도 제3유형을 출처표시·상업/비상업 이용 가능·변형 금지로 설명하며, 제3자 권리가 포함된 데이터에는 별도의 정당한 이용허락이 필요하다고 명시한다.[5]

독립 reviewer는 exact request·source snapshot·terms bundle을 검토해 다음과 같이 결정했다.

| 작업 | decision | 이유 |
| --- | --- | --- |
| owner-private raw retention | 승인 | exact response를 공개하지 않고 접근 제한 custody에 최대 30일 보관하는 범위다. |
| raw response 공개 다운로드 | 금지 | API 응답 전체와 첨부·문의처·제3자 표현물을 일괄 재배포하지 않는다. |
| 원문 인용 | 금지 | 공고 제목·본문·사업개요·지원대상·신청방법은 승인 범위가 아니다. |
| 정규화 | 금지 | 날짜 형식 변경, 번역, 텍스트 재구성, 필드 재명명·결합을 승인하지 않았다. |
| source/generated tag | 금지 | 원본 해시태그와 Data Atlas가 만든 태그 모두 공개 범위에서 제외한다. |
| 요약 | 금지 | 사업개요·지원대상·신청방법을 축약한 새 문장은 승인하지 않았다. |
| 상태 계산 | 금지 | 신청기간으로 `접수 중/마감/현재/만료`를 계산하거나 조기 마감을 추정하지 않는다. |
| 링크와 최소 metadata | 승인 | 공고 ID, canonical 공고 URL, source의 exact timestamp/date 문자열, 소관·수행기관명을 값 변경 없이 출처와 함께 표시하는 범위뿐이다. |

지원사업의 적격성·선정 가능성·신청 자격을 Data Atlas가 확정하지 않는다. 문의처와 담당자 연락처는 공개 artifact에서 제외한다. 첨부파일, 본문출력 파일, 공고 원문, 로고와 사이트 UI도 재게시하지 않는다. 지원기간이 남아 있어도 예산 소진·조기 마감·기관 정정이 있을 수 있으므로 공식 공고와 신청 사이트를 우선한다.

## Collection readiness blocker

- `DATA_GO_KR_SERVICE_KEY`가 현재 환경에 없어 실제 인증·transport를 검증하지 않았다.
- credentialed live response의 JSON/XML schema, duplicate, null/빈 문자열, 날짜 grammar를 확인하지 않았다.
- 공공데이터포털 endpoint와 기업마당 직접 API 문서의 field·population 동등성을 검증하지 않았다.
- `totCnt`, page stability, 수정일자 incremental query와 당해연도 population closure를 검증하지 않았다.
- 공고 수정·삭제·조기 마감·재공고의 correction lineage 의미를 검증하지 않았다.
- 공고 ID의 장기 안정성과 연도 경계에서의 재사용 여부를 검증하지 않았다.
- Type 3 변경금지 조건에서 정규화·요약·파생 상태를 허용하는 별도 제공기관 승인이 없다.

권리 decision이 제한적으로 승인되더라도 위 운영 blocker는 그대로 남는다. Task 22 collector, public artifact, pointer, service activation은 rights permission과 collection readiness를 모두 충족하기 전까지 시작하지 않는다.

## 외부 custody와 request projection

공식 catalog HTML·Schema.org JSON·기업마당 API 문서·정책정보 개방 문서의 exact HTTPS response body를 repository 밖 owner-private bundle로 보관했다. 이 bundle은 response headers를 포함한 raw HTTP capture라고 주장하지 않는다. 공공데이터포털 이용정책과 공공누리 제3유형 페이지도 별도의 terms bundle로 보관했다.

- custody root: repository 외부, tracked output에 경로를 투영하지 않음
- directory mode: `0700`
- file mode: `0600`
- source snapshot SHA-256: `44787e8e878e7628bfa49ffd5b79887f992efa04cbb52b83fcd96fdf31065c17`
- terms bundle SHA-256: `56a928f5a0a08aba943d21841c7e02c5d703a1057c34995a254f3df8bde788db`
- tracked request SHA-256: `7f0c299084ded25fb9afb7565bda6e4875f41dc83676ef4b74fb129996c3108a`

Request는 production review CLI의 `init` 경로로 생성했다. `conan-bizinfo-rights-reviewer`가 구현자와 독립적으로 exact request·source snapshot·terms bundle을 읽고 `storeRaw=true`, `quote=false`, `summarize=false`, `normalize=false`, `derive=false`, `redistribute=true`로 결정했다. `redistribute=true`는 위의 변경 없는 최소 metadata와 링크에만 적용된다. Decision과 custody 경로는 repository에 넣지 않는다.

## 출처표시 후보

`출처: 중소벤처기업부, 「중소벤처기업부_중소기업 지원사업 공고 조회 서비스」, 공공데이터포털 (https://www.data.go.kr/data/15157820/openapi.do)`

출처표시는 제공기관이 Data Atlas를 후원하거나 자격 판정을 보증하는 것처럼 보이지 않게 한다. 온라인에서는 canonical catalog 링크와 각 공고의 공식 링크를 제공한다.[6]

## Sources

[1] https://www.data.go.kr/data/15157820/openapi.do — 중소기업 지원사업 공고 조회 서비스
[2] https://www.data.go.kr/catalog/15157820/openapi.json — 공공데이터포털 Schema.org metadata
[3] https://www.bizinfo.go.kr/apiDetail.do?id=bizinfoApi — 기업마당 지원사업정보 API
[4] https://www.bizinfo.go.kr/apiList.do — 기업마당 정책정보 개방
[5] https://www.data.go.kr/ugs/selectPortalPolicyView.do?polId=POL_00000015 — 공공데이터포털 이용정책
[6] https://www.kogl.or.kr/info/licenseType3.do — 공공누리 제3유형
