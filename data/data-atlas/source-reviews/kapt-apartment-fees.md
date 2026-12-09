# K-apt / 공공데이터포털 공동주택 관리비 source review

- 공식 문서 기준 시각(as-of): `2026-12-09T19:09:42+09:00`
- 구현 조사자: `conan-kapt-source-preparer`
- 권리 상태: **research — 승인·seal 없음**
- 운영 결론: 공공데이터포털의 정확한 3개 OpenAPI와 1개 파일데이터에는 **bounded approval을 추천**한다. K-apt 웹 화면·UI 자체를 별도 수집원으로 재사용하는 것은 **blocked**를 추천한다. 외부 독립 reviewer가 아래 범위와 repository-external snapshot을 decision으로 승인하고 production seal을 완료하기 전에는 registry를 `approved`로 바꾸거나 수집·공개하면 안 된다. API 인증키 호출은 하지 않았다.

## 공통 권리 기준

공공데이터포털의 공식 이용정책은 “저작권 등 제3자 권리가 포함된 공공데이터는 권리자의 정당한 이용허락을 확보해야 합니다.”라고 명시하고, 공공누리 유형에 따라 상업 이용과 2차적 저작물 작성 가능 여부가 달라진다고 설명한다.[1] 공공누리 공식 안내에서 제0유형은 “출처표시 조건 없음”, 상업·비상업 이용 및 변형 가능으로 설명되지만, 아래 개별 데이터 페이지는 공공누리 제0유형 마크를 별도로 표시하지 않고 **“이용허락범위 제한 없음”**만 표시한다.[2] 따라서 이 검토는 개별 데이터의 명시적 이용허락 문구를 근거로 하되, 이를 공공누리 제0유형이라고 단정하지 않는다.

`rawRetentionDays=30`은 공식 문서가 정한 보존기간이 아니라 제품의 보수적 내부정책이다. 원문/API 응답은 공개 저장소가 아닌 owner-restricted external custody에서 최대 30일만 보관하고 삭제한다. 공개 산출물은 검증된 정규화 사실·요약·파생 비교값으로 제한하며 원 API 응답, 원 XLSX 재다운로드, 페이지 문구, 이미지, 로고를 배포하지 않는다.

## source별 권고 행렬

| source | 권고 상태 | `storeRaw` | `quote` | `summarize` | `normalize` | `derive` | `redistribute` | 공개 경계 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `kapt-common-management-cost-api` / dataset `15057937` | bounded approval 추천 | `true` | `false` | `true` | `true` | `true` | `true` | 검증된 공용관리비 사실·단가·비교값만 |
| `kapt-individual-usage-cost-api` / dataset `15059469` | bounded approval 추천 | `true` | `false` | `true` | `true` | `true` | `true` | 검증된 개별사용료 사실·단가·비교값만 |
| `kapt-long-term-repair-reserve-api` / dataset `15059160` | bounded approval 추천 | `true` | `false` | `true` | `true` | `true` | `true` | 검증된 월사용액·잔액·요율·월부과액과 비교값만 |
| `kapt-management-fee-bulk-xlsx` / dataset `3039714` | bounded approval 추천 | `true` | `false` | `true` | `true` | `true` | `true` | 추출일이 고정된 참고용 정규화 스냅샷만; 원 XLSX 재배포 금지 |
| K-apt 웹 화면·UI·페이지 자산 | **blocked** | `false` | `false` | `false` | `false` | `false` | `false` | 탐색·원문 링크·오류신고 경로로만 사용 |

여기서 `redistribute=true`는 **정규화·파생 레코드의 공개**만 뜻한다. raw-response/XLSX 다운로드 기능, 페이지 복제, 원문 인용, 로고 사용까지 허용한다는 뜻이 아니다.

## 1. 공용관리비 OpenAPI (`15057937`)

- 공식 페이지는 제공기관을 국토교통부로 표시하고 이용허락범위를 정확히 “이용허락범위 제한 없음”이라고 한다.[3]
- 문서화된 HTTPS base는 `https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3`이며, 인건비·제세공과금·청소비·경비비·수선비·시설유지비 등 단지별 공용관리비 기능을 열거한다.[3]
- **허용 권고:** 단지코드와 발생년월에 결합된 수치, 항목명, 면적당 단가, 검증된 합계·추세·유사단지 비교의 요약·정규화·파생·재배포.
- **제외:** 문서/응답 설명문 인용, API key, 전체 응답 다운로드, 오류 메시지 복제, 포털/K-apt 로고, 담당부서 연락처.
- **불명확성:** API 응답의 실제 최신 schema·null/0 의미·금액 단위·정정 방식은 인증 호출 없이 확인하지 않았다. 권리 승인과 별개로 수집 readiness는 blocked다.

## 2. 개별사용료 OpenAPI (`15059469`)

- 공식 페이지도 이용허락범위를 정확히 “이용허락범위 제한 없음”이라고 한다.[4]
- 문서화된 HTTPS base는 `https://apis.data.go.kr/1613000/AptIndvdlzManageCostServiceV3`이며, 난방비·급탕비·가스사용료·전기료·수도료·생활폐기물수수료·건물보험료 등 기능을 열거한다.[4]
- **허용 권고:** 단지·발생월별 검증된 개별사용료 수치, 단가, 합계·추세·비교의 요약·정규화·파생·재배포.
- **제외:** 개별 세대나 입주민의 사용량·청구액으로 오인시키는 표현, 연락처, 계정·인증키, raw 다운로드, 문구·이미지·로고.
- **불명확성:** 이름과 달리 공개 단위가 개별 세대인지 단지 집계인지 실제 응답으로 검증하지 않았다. 제품 schema에는 단지 집계로 확인된 값만 넣고 개인/세대 추론을 금지한다.

## 3. 장기수선충당금 OpenAPI (`15059160`)

- 공식 페이지도 이용허락범위를 정확히 “이용허락범위 제한 없음”이라고 한다.[5]
- 문서화된 HTTPS base는 `https://apis.data.go.kr/1613000/AptRepairsCostServiceV3`이며, 월사용액·충당금잔액·적립요율·월부과액 조회를 열거한다.[5]
- **허용 권고:** 단지·발생월별 검증된 수치와 요율, 합계·추세·비교의 요약·정규화·파생·재배포.
- **제외:** 적립요율과 금액을 법적 적정성 또는 미래 공사 충족 여부로 단정하는 파생 판단, raw 다운로드, 원문 문구, 연락처, 인증키, 로고.
- **불명확성:** 잔액의 기준일, 음수/0/null, 정정 및 회계기간 의미는 실제 schema 검증 전까지 확정하지 않는다.

## 4. K-apt 관리비 XLSX 파일데이터 (`3039714`)

공식 카탈로그는 XLSX 파일데이터의 이용허락범위를 “이용허락범위 제한 없음”이라고 하고, 전국 단지의 공용관리비·개별사용료·장기수선충당금 등을 연간 단위로 정리해 비교·분석할 수 있도록 개방한다고 설명한다.[6] 다만 연결된 K-apt 공식 자료실은 “엑셀자료는 단순 참고자료로 활용하여 주시기 바랍니다.”라고 하고, 실시간 수정 가능성과 현시점 정확한 자료는 OpenAPI를 참조하라고 명시한다.[7]

- **허용 권고:** 추출일·자료 버전을 고정한 정규화 역사/참고 스냅샷, 검증된 항목별 합계·단가·비교값의 요약·파생·재배포.
- **의무 경계:** `referenceSnapshot=true`, 추출일, 원 catalog URL, K-apt notice URL을 보존하고, OpenAPI와 불일치하면 현재값으로 표시하지 않는다.
- **제외:** 원 XLSX 파일 자체의 재배포/미러링, 파일 안의 문구·서식·이미지, 연락처·개인정보가 발견될 경우 해당 열, 로고.
- **운영 우선순위:** 현재값은 API, XLSX는 과거 재현·검산·누락 탐색용이다.

## 5. K-apt 웹 화면·UI

K-apt 공식 소개는 “공용관리비 등 48개항목 공개”와 비교·검증 기능을 설명하지만, 페이지 footer는 `Copyright(c) 공동주택관리시스템 All right Reserved.`라고 표시한다.[8] 개별 데이터 카탈로그에 부착된 “이용허락범위 제한 없음”을 K-apt 웹 화면의 HTML, 디자인, 지도, 설명문, 이미지, 로고까지 확장하는 공식 문구는 확인하지 못했다.

따라서 웹 화면을 별도의 production 데이터 source로 승인하지 않는다. 공개 레코드 확인, canonical link, 오류신고, 데이터 설명 탐색에만 사용한다. 화면 scraping, HTML/raw 보관, UI 문구 인용, 지도 타일·스크린샷·로고 재사용은 **blocked**다.

## 제3자 권리·개인정보·연락처·로고

- 관리비는 공동주택 관리주체가 K-apt에 공개한 정보라고 공식 API 설명이 밝힌다.[3][4][5]
- 제공기관의 “제한 없음” 표시는 데이터 이용의 근거지만, 별도 저작물·상표·디자인·개인정보까지 자동 허락하지 않는다.[1][2]
- K-apt는 별도 개인정보 처리방침에서 “최소한의 개인정보를 수집하여 처리”한다고 밝힌다.[9] 관리비 제품에는 성명, 전화번호, 이메일, 담당자, 회원/입주민 정보, 관리사무소 개인 연락처를 수집·보관·공개할 필요가 없다.
- 카탈로그의 관리부서 전화번호와 포털/K-apt footer 연락처는 데이터 값이 아니라 문의 메타데이터다. 공개 레코드와 raw projection에서 제외한다.
- 국토교통부·한국부동산원·K-apt·공공데이터포털·공공누리 로고와 지도/제3자 자산은 사용하지 않는다. 출처는 텍스트와 canonical hyperlink로 표시하고, 기관의 후원·제휴로 오인시키지 않는다.[2]

## 출처표시 문구

개별 페이지는 공공누리 제1유형의 출처표시 의무가 아니라 “이용허락범위 제한 없음”을 표시한다. 따라서 아래 문구는 법정 의무라고 단정하지 않고 **제품 provenance 의무**로 적용한다.

- 공용관리비: `출처: 국토교통부, 「국토교통부_공동주택관리비(공용관리비)정보제공서비스」, 공공데이터포털 (https://www.data.go.kr/data/15057937/openapi.do), 조회일 YYYY-MM-DD. K-apt 공개자료를 정규화·가공함.`
- 개별사용료: `출처: 국토교통부, 「국토교통부_공동주택관리비(개별사용료)정보제공서비스」, 공공데이터포털 (https://www.data.go.kr/data/15059469/openapi.do), 조회일 YYYY-MM-DD. K-apt 공개자료를 정규화·가공함.`
- 장기수선충당금: `출처: 국토교통부, 「국토교통부_공동주택관리비(장기수선충당금)정보서비스」, 공공데이터포털 (https://www.data.go.kr/data/15059160/openapi.do), 조회일 YYYY-MM-DD. K-apt 공개자료를 정규화·가공함.`
- XLSX: `출처: 국토교통부, 「국토교통부_공동주택 단지 관리비 정보_20240913」, K-apt/공공데이터포털 (https://www.data.go.kr/data/3039714/fileData.do), 추출일·조회일 YYYY-MM-DD. 원자료는 수정될 수 있는 참고용 스냅샷임.`

## 수정·오류신고와 correction lineage

- 각 OpenAPI catalog 페이지의 `데이터 개선요청` / `오류신고 및 문의`를 source별 1차 경로로 사용한다.[3][4][5]
- XLSX file-data catalog의 동일한 신고 경로를 해당 파일 source의 1차 경로로 사용한다.[6]
- K-apt 시스템 오류는 `https://data.molit.go.kr/systemQuality/write?system_id=S0013`, 관리비 공개 내용·시스템 질의는 K-apt `질의응답(Q&A)`를 보조 경로로 사용한다. Q&A는 관리비 공개 등 시스템 관련 질의에 답한다고 명시한다.[10]
- 수정 반영 시 이전 값을 조용히 덮어쓰지 않는다. `sourceId`, 단지코드, 발생월, 원 관찰시각, 새 관찰시각, 변경 전후 값, 신고/정정 reference를 correction lineage에 남긴다.

## 외부 custody와 승인 전제

공식 페이지 11건을 repository-external owner-private custody에 `0600` transformed-browser-DOM snapshot으로 보관했다. 디렉터리는 `0700`이며 원시 HTTP 바이트라고 주장하지 않는다. 주요 source snapshot SHA-256은 다음과 같다.

| snapshot | SHA-256 |
| --- | --- |
| 공공데이터 이용정책 | `2a22657cbfcba9494af4492f4cc65c6b3413ddd0093f32bbaecf6d72931b5590` |
| 공용관리비 API catalog | `86a9971f1ba56e124be9bde4d9c5a3fdf72fb957925804d783e5dc8481d2af0d` |
| 개별사용료 API catalog | `adbcfcacb93eeb0ba90acf5cb952038e2164dfed1862fec6c15439c16e749f03` |
| 장기수선충당금 API catalog | `8729fbc9f8574245d3ef26deaffa4aa44a28ee73a61e378b204fe0714ccc3fad` |
| XLSX file-data catalog | `0bcc59c0508642847de0fc8a9209a06910592c738ee519da5a96f5830069fe6d` |
| K-apt 최신 파일 안내 | `a2c88225e34593bd9cc141c81b3a4e31ecff026519bb4d05c3e170f7b7c804e6` |

이 문서는 구현자의 조사·권고이며 독립 decision이 아니다. 다음 상태 전이는 source별 registry `research` 항목, 정확한 request/snapshot pin, 구현자와 다른 reviewer가 작성한 external decision, production seal 검증을 모두 요구한다. 그 전까지 실제 상태는 네 데이터 source 모두 `research`, K-apt UI source는 `blocked`다.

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
