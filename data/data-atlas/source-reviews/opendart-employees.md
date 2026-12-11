# OpenDART 직원 현황 source review

- 공식 문서 기준 시각(as-of): `2026-12-06T05:49:20+09:00`
- credential 환경 재확인: `2026-12-06T07:11:39+09:00`
- 독립 권리 결정 시각: `2026-12-06T07:18:30+09:00`
- 상태: `approved` — **APPROVED (bounded)**
- source ID: `opendart-employees`
- 결론: 독립 reviewer `conan-rights-reviewer`가 이 제품의 정규화·파생 OpenDART 직원 지표와 레코드에 한정해 승인했다. 초기 구현 조사에서는 명시적 재배포 근거를 독자적으로 확정하지 못해 `research`/`BLOCKED`로 유지했으나, 공식 서비스 소개와 사용자의 API 신청 목적·공개 재배포 적합성 확인을 근거로 별도 decision이 승인되었고 production seal로 registry에 고정했다. credential 값은 읽거나 기록하지 않았으며 실제 API 유효성도 여전히 호출로 확인하지 않았다.

## 공식 자료

| 용도 | 공식 URL |
| --- | --- |
| 직원 현황 개발가이드(정본 locator) | https://opendart.fss.or.kr/guide/detail.do?apiGrpCd=DS002&apiId=2019011 |
| JSON endpoint | https://opendart.fss.or.kr/api/empSttus.json |
| OpenDART 이용약관 | https://opendart.fss.or.kr/intro/terms.do |
| OpenAPI 서비스 소개 | https://opendart.fss.or.kr/intro/main.do |
| 공시검색 개발가이드(정정 lineage) | https://opendart.fss.or.kr/guide/detail.do?apiGrpCd=DS001&apiId=2019001 |
| 정기보고서 주요정보조회/이용 시 주의사항 | https://opendart.fss.or.kr/disclosureinfo/biz/main.do |

## 관찰 자료와 무결성

공식 페이지는 Lightpanda 브라우저에서 로드된 DOM의 `outerHTML`을 저장한 변환 캡처다. 따라서 아래 해시는 원시 HTTP 응답 바이트의 해시가 아니다. 캡처 HTML과 추출 텍스트는 저장소에 넣지 않았다. source-review 요청에 결합된 직원 현황 스냅샷, 약관·서비스 소개 캡처, decision은 제한된 repository-external custody에 보관한다.

| 캡처 | SHA-256 |
| --- | --- |
| 직원 현황 개발가이드 | `6ea18c6f8687ce19009f720fd784bf74ec1ba8a4d1c9c9a4a9e76cac955582b3` |
| 이용약관 | `fa3929a8b3dd50b7e0a64774ed840235749dde32dcbcdb54ab121b3a4656fbe9` |
| OpenAPI 서비스 소개 | `492a696787c60504aa93b4a281adf739ce7fd8a51cef81e4792faf5d638b0654` |
| 공시검색 개발가이드 | `1b27ff3a396d3dfae2ac04ff26bf8dfb436b42b380e84a59bbd0fa9a813d07b8` |
| 정기보고서 주요정보조회 | `80650216b878cdb064ba9f3d0fa14f9501930080fa58e632123444fbd5f3ce49` |

실제 production `data-atlas-source-review.mjs init`로 생성한 요청 파일의 SHA-256은 `1466f0e8b6d71c27dec6fe2f18a82308d5c2cd98e2a206002af46d771595d180`이며, 요청 안의 `snapshotSha256`은 외부 직원 현황 스냅샷 해시와 동일하다. 승인 decision의 SHA-256은 `5ca5f16204bf21dff65121578f9927d4f55ab36cc00efaac07effea1943e8d95`다. production seal은 request·snapshot·decision pin, rule version, chronology, locator, reviewer/implementer 분리를 검증해 이 값을 `reviewSeal`에 고정했다.

## API 계약 조사

- 방식: `GET https://opendart.fss.or.kr/api/empSttus.json`, UTF-8 JSON, pagination 없는 단일 응답.
- 인증: `crtfc_key`(발급받은 40자리 인증키)가 필수다. 현재 프로세스의 `OPENDART_API_KEY`는 40자리로 설정되어 있지만, 값 자체를 출력·보존하지 않았고 API 유효성 probe도 수행하지 않았다. 인증키는 약관상 회원에게 개별 부여되며 제3자가 이용하게 해서는 안 되므로 저장소, 문서, 로그, fixture에 기록하거나 공유하지 않는다.
- 필수 입력: `corp_code`(8자리), `bsns_year`(4자리), `reprt_code`(5자리). 정보 제공 범위는 2015년 이후다.
- 보고서 코드: 1분기 `11013`, 반기 `11012`, 3분기 `11014`, 사업보고서 `11011`.
- 주요 출력: `rcept_no`, `corp_cls`, `corp_code`, `corp_name`, `fo_bbm`, `sexdstn`, 정규직/계약직/단시간 근로자 수, 합계, 평균 근속 연수, 연간 급여 총액, `jan_salary_am`, 비고, 결산기준일.
- `jan_salary_am`은 문서상 **1인평균 급여액**이다. 특정 개인의 급여나 입사 초봉을 뜻하지 않으며 그렇게 표시하거나 추론해서는 안 된다.
- `maxPageSize: 1000`은 endpoint의 공식 페이지 크기가 아니라 단일 응답을 처리할 때 적용할 로컬 response-row 상한이다.

## 정정 보고서 lineage

직원 현황 응답의 `rcept_no`는 원문 공시 접수번호다. 별도 공시검색 API `https://opendart.fss.or.kr/api/list.json`에서 `last_reprt_at=N`(기본값)을 사용하면 정정보고서를 포함한 제출 보고서 전체를 조회한다. 수집 시 원본/정정 관계를 임의로 덮어쓰지 말고, 각 행의 `rcept_no`와 출처 보고서 식별정보를 보존해 어떤 접수 보고서에서 파생되었는지 추적 가능하게 해야 한다.

## 요청량과 오류 처리

직원 현황 가이드는 오류 `020`이 일반적으로 20,000건 이상의 요청에서 발생하지만 요청 제한이 다르게 설정될 수 있다고 명시한다. 약관도 허용량을 게시하고 금융감독원이 변경할 수 있다고 한다. 이는 공식 분당 한도가 아니다. registry의 `maxRequestsPerMinute: 10`은 보수적인 **로컬 throttle**이며 제공기관이 보장한 분당 수치로 해석하지 않는다. `429`, `500`, `502`, `503`, `504`만 재시도 가능 HTTP 상태로 등록한다.

## 권리 검토

서비스 소개는 누구나 공시원문에서 원하는 자료를 자유롭게 추출·사용할 수 있다고 안내하고, 조회 화면은 정보의 이용·가공을 전제로 한다. 별도 reviewer는 이 근거와 사용자가 확인한 API 신청 목적 및 정규화 직원 데이터의 공개 재배포 적합성을 함께 적용해 아래 범위를 승인했다. 약관은 회원/인증키 이용계약, 변경 가능한 허용량, 인증키 공유 금지, OpenAPI 서비스 및 관련 프로그램의 금융감독원 저작권을 규정하고, 명시되지 않은 저작권 사항은 저작권법과 공공데이터법을 따른다고 한다. 이 승인은 법률 일반에 대한 결론이 아니라 decision에 적힌 제품·출력 범위에만 적용된다.

| 행위 | permission | 승인 범위 |
| --- | --- | --- |
| `storeRaw` | `true` | 전체 API 응답은 저장소 밖의 제한된 custody에서만 registry의 30일 이내 보관 |
| `quote` | `false` | 원문 인용은 필요하지 않으며 승인 범위에서 제외 |
| `summarize` | `true` | 이 제품의 직원 현황 요약 |
| `normalize` | `true` | 이 제품의 정규화 직원 현황 레코드 |
| `derive` | `true` | 정규화 레코드에서 계산한 직원 지표 |
| `redistribute` | `true` | 위 정규화·파생 레코드와 지표의 공개 배포 |

공개 출력에는 `금융감독원 전자공시시스템 OpenDART 직원 현황`을 표시하고, `rcept_no`, 출처 보고서 링크, 정정 lineage를 보존해야 한다. API key, 전체 raw API-response 다운로드, 공시 원문은 공개·공유하지 않는다. `jan_salary_am`은 1인평균 급여액이며 개인 급여 또는 입사 초봉으로 표시하거나 추론하지 않는다.

## 정확성·완전성 제한

약관과 정기보고서 주요정보조회 주의사항에 따르면 공시정보는 공시제출인의 책임으로 작성되며 금융감독원은 추출 정보의 정확성 및 완전성을 보장하지 않는다. 이 면책을 공개 출력에 고지해야 한다. 결과를 원문 보고서와 접수번호에 연결하고, 누락·정정·단위·보고기간 차이를 사용자에게 숨기지 않아야 한다.

## 지속 조건과 재검토 트리거

초기 `BLOCKED` 상태의 해제 조건은 독립 decision과 production seal로 충족되었다. 다음 경계는 승인 후에도 계속 적용한다.

1. credential 유효성은 이 decision과 seal이 검증하지 않았다. 실제 수집 전 별도 절차에서 값을 노출하지 않는 최소 probe와 비밀 관리 경계를 확인한다.
2. 약관, API 신청 시 선언한 사용 목적, 공개 출력 범위, registry의 raw 보관 기간 중 하나라도 바뀌면 재검토한다.
3. raw API 응답은 제한된 저장소 외부 custody에서 최대 30일만 보관하고 공개하지 않는다.
4. attribution, `rcept_no`, 출처 보고서 링크, 정정 lineage, 정확성·완전성 면책을 모든 공개 산출물에 유지한다.
