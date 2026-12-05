# OpenDART 직원 현황 source review

- 공식 문서 기준 시각(as-of): `2026-12-06T05:49:20+09:00`
- credential 환경 재확인: `2026-12-06T07:11:39+09:00`
- 상태: `research` — **BLOCKED**
- source ID: `opendart-employees`
- 결론: 현재 프로세스에 40자리 `OPENDART_API_KEY`가 설정되어 있다. 값 자체는 읽거나 기록하지 않았고 실제 API 유효성도 아직 호출로 확인하지 않았다. 확인한 공식 문서에는 정규화한 직원 현황 행의 재배포를 명시적으로 허용하는 문구가 없으므로 Task 12로 진행하지 않으며 `reviewSeal`은 `null`로 유지한다.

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

공식 페이지는 Lightpanda 브라우저에서 로드된 DOM의 `outerHTML`을 저장한 변환 캡처다. 따라서 아래 해시는 원시 HTTP 응답 바이트의 해시가 아니다. 캡처 HTML과 추출 텍스트는 저장소에 넣지 않았으며, source-review 요청에 결합된 직원 현황 스냅샷만 caller-owned 외부 custody에 보관한다.

| 캡처 | SHA-256 |
| --- | --- |
| 직원 현황 개발가이드 | `6ea18c6f8687ce19009f720fd784bf74ec1ba8a4d1c9c9a4a9e76cac955582b3` |
| 이용약관 | `fa3929a8b3dd50b7e0a64774ed840235749dde32dcbcdb54ab121b3a4656fbe9` |
| OpenAPI 서비스 소개 | `492a696787c60504aa93b4a281adf739ce7fd8a51cef81e4792faf5d638b0654` |
| 공시검색 개발가이드 | `1b27ff3a396d3dfae2ac04ff26bf8dfb436b42b380e84a59bbd0fa9a813d07b8` |
| 정기보고서 주요정보조회 | `80650216b878cdb064ba9f3d0fa14f9501930080fa58e632123444fbd5f3ce49` |

실제 production `data-atlas-source-review.mjs init`로 생성한 요청 파일의 SHA-256은 `1466f0e8b6d71c27dec6fe2f18a82308d5c2cd98e2a206002af46d771595d180`이며, 요청 안의 `snapshotSha256`은 외부 직원 현황 스냅샷 해시와 동일하다.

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

서비스 소개는 공시원문에서 원하는 자료를 자유롭게 추출해 사용할 수 있다고 안내하고, 조회 화면은 정보를 이용·가공할 수 있음을 전제로 한다. 반면 약관은 회원/인증키 이용계약, 변경 가능한 허용량, 인증키 공유 금지, OpenAPI 서비스 및 관련 프로그램의 금융감독원 저작권을 규정하고, 명시되지 않은 저작권 사항은 저작권법과 공공데이터법을 따른다고 한다. 확인한 문서에는 정규화된 직원 현황 행을 제3자에게 대량 재배포할 권리가 명시되어 있지 않다. 관련 법률의 적용을 이 문서에서 법적 결론으로 단정하지 않는다.

| 행위 | 검토 상태 | 사유 |
| --- | --- | --- |
| `storeRaw` | `not approved` | 외부 독립 decision과 명시적 허용 범위가 없음 |
| `quote` | `not approved` | 인용 범위에 대한 독립 승인 없음 |
| `summarize` | `not approved` | 요약 이용에 대한 독립 승인 없음 |
| `normalize` | `not approved` | 정규화 이용에 대한 독립 승인 없음 |
| `derive` | `not approved` | 파생 데이터 이용에 대한 독립 승인 없음 |
| `redistribute` | `not approved` | 정규화 행 재배포의 명시적 허용 근거가 없음 |

위 표는 독립 reviewer의 boolean permission decision이 아니라 현재 구현 단계에서 모두 미승인임을 기록한 조사 결과다. decision 파일을 만들거나 승인/차단 decision을 가장하지 않았고 seal도 생성하지 않았다.

## 정확성·완전성 제한

약관과 정기보고서 주요정보조회 주의사항에 따르면 공시정보는 공시제출인의 책임으로 작성되며 금융감독원은 추출 정보의 정확성 및 완전성을 보장하지 않는다. 결과를 원문 보고서와 접수번호에 연결하고, 누락·정정·단위·보고기간 차이를 사용자에게 숨기지 않아야 한다.

## 해제 조건

다음 조건을 모두 충족하기 전에는 Task 12 및 실제 API 수집을 시작하지 않는다.

1. 현재 설정된 인증키가 의도한 사용 목적과 본인/조직 명의로 발급된 키인지 확인하고 비밀 관리 절차를 확정한다. 실제 수집 전에는 값을 노출하지 않는 최소 probe로 유효성도 확인한다.
2. 금융감독원의 서면 확인 또는 공식 라이선스로 정규화한 직원 현황 행의 저장·가공·재배포 허용 범위를 입증한다.
3. 최신 공식 페이지를 독립적으로 다시 캡처하고, 별도 reviewer가 fresh decision을 외부 custody에 작성한다.
4. request·snapshot·decision pin과 reviewer 독립성을 검증한 뒤에만 production `seal` 절차를 실행한다.
