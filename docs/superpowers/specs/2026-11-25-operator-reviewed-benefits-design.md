# 운영자 검토 복지 공개와 기업 검색 별칭 설계

## 배경

Benefits 국내 사업체 디렉터리는 40,053개 사업체를 검색할 수 있지만, 공개 검색 카드와 상세 페이지가 집계하는 활성 복지 정보는 현재 0건이다. 이 상태는 렌더링 오류가 아니다.

- 공개 검색 RPC는 활성 `benefit_publications`만 복지로 센다.
- 기존 950개 연구 projection은 모든 범주의 `specific_benefit_count`가 0이다.
- 공개 검색 인덱스는 승인 복지 0건, 별도 연구 대상 12개 기업·128개 리드를 선언한다.
- 보존된 국내 연구 묶음 중 확인한 `domestic-10`에는 11개 기업·111개 구체 문장이 있지만 모두 `research_only`, `reviewer_needed=true`다.
- 공개 연구 리드에는 문장 원문 대신 private observation 위치와 문장 digest가 있으며, private 원본은 Git 밖의 제한된 보관소에 있다.

또한 `(주)씨제이이엔엠`과 `씨제이이엔엠 스튜디오스(주)`는 검색 인덱스에 존재하지만 `CJ ENM` 검색 별칭이 없어 영문 검색 결과가 0건이다.

## 목표

1. 보존된 연구 자료 중 구체적인 고용주 제공 복지 문장이 있는 항목을 공개 가능한 운영자 검토 정보로 전환한다.
2. 회사 소유·공식 출처, 제3자 출처, 커뮤니티 확인, 기존 공식 검증 정보를 사용자에게 명확히 구분한다.
3. 승인된 운영자 검토 정보가 검색 카드와 상세 화면에 실제로 나타나도록 한다.
4. `CJ ENM`, `CJENM`, `씨제이 ENM` 검색이 `(주)씨제이이엔엠`을 찾도록 한다.
5. 기존 public v1/v2 RPC·타입·ACL·publication authority 계약을 변경하지 않는다.

## 비목표

- 범주명, 출처 제목, 검색 결과 문구를 구체 복지로 승격하지 않는다.
- 운영자 검토 정보를 `official_verified` 또는 `community_reviewed`로 위장하지 않는다.
- 사용자 제보를 관리자 승인만으로 공식 정보로 승격하지 않는다.
- private observation의 원문 quote, 전체 본문, 개인 정보, 사업자등록번호를 공개하거나 데이터베이스에 복사하지 않는다.
- hosted migration, production import, PR, merge, Pages 배포는 별도 승인 없이 수행하지 않는다.
- 현재 확인할 수 없는 시행 여부를 `현재 시행 중`으로 단정하지 않는다.

## 승인 등급

운영자 검토 공개 정보는 기존 `benefit_publications`와 별도 authority로 관리한다.

### `official_source_reviewed`

다음을 모두 충족하는 항목이다.

- 출처가 선택된 동일 법인의 회사 소유 도메인 또는 공공기관의 정확한 법인 자료다.
- 출처가 구체적인 복지 proposition을 직접 뒷받침한다.
- 운영자 검토 receipt가 후보 bytes와 출처 binding을 승인한다.

사용자 문구는 `공식 출처 확인`으로 표시한다. 이는 회사·공공기관 출처를 검토했다는 뜻이며, 서비스가 현재 정책의 지속을 보증한다는 뜻은 아니다.

### `operator_reviewed`

제3자 채용 플랫폼·언론·기타 공개 출처의 구체적인 proposition을 운영자가 검토한 항목이다.

사용자 문구는 `운영자 검토 정보`로 표시한다. 공식 정보나 커뮤니티 합의로 표시하지 않는다.

### 기존 등급

- `official_verified`: 기존 immutable evidence review를 통과한 공식 publication
- `community_reviewed`: 기존 3명 확인·반대 0명 규칙으로 활성화된 publication

네 등급은 화면과 집계에서 구분한다. 운영자 검토 등급은 기존 두 등급의 authority pointer를 재사용하지 않는다.

## 후보 자격

후보 compiler는 Git 밖의 retained observation과 Git의 digest-only research index를 함께 읽는다. 다음 조건을 모두 만족해야 한다.

1. `company_id`가 현재 40,053개 canonical 인덱스에 정확히 존재한다.
2. retained manifest와 observation 파일 digest·행 수·정렬·company membership이 일치한다.
3. 공개 research lead의 `private_origin`, `producer_statement_sha256`, source URL, 회사 ID가 retained row와 정확히 일치한다.
4. statement가 하나의 고용주 제공 행동을 구체적으로 설명한다.
5. 범주명, 페이지 제목, “복리후생 제공”, 검색 결과 요약, 기업 문화 문구만으로 구성되지 않는다.
6. 법인, 적용 대상, 고용 형태, 지역, 시점 중 출처가 밝힌 범위만 구조화하고 나머지는 `미확인`으로 유지한다.
7. credential 없는 HTTPS 출처만 허용한다.
8. 출처가 다른 계열사·그룹·지역·직군에만 해당하면 현재 법인의 일반 복지로 승인하지 않는다.
9. statement는 짧은 사실형 paraphrase여야 하며 private quote나 본문을 복사하지 않는다. quote 또는 긴 원문과 동일하거나 권리 검토가 불명확하면 후보에서 제외한다.
10. 현재성·충돌·출처 접근 실패가 있으면 해당 limitation을 누락하지 않는다.

“구체 문장이 있다”는 필요조건이지 자동 승격의 충분조건은 아니다. 위 구조·binding·권리·범위 검사를 통과한 구체 문장만 승인 후보가 된다.

## proposition 정체성과 중복 제거

하나의 공개 복지는 다음 canonical identity로 정의한다.

- company ID
- canonical category
- 정규화된 고용주 제공 action
- 적용 대상·조건

동일 proposition을 여러 출처가 뒷받침하면 카드 수를 늘리지 않고 sources를 묶는다. 동일 문장을 여러 category에 복제하거나 한 문단의 여러 복지를 통째로 여러 category에 배치하지 않는다. 여러 독립 복지를 포함한 문장은 atomic proposition으로 나눈 뒤 각각 검토한다.

## 데이터 모델

### 별도 운영자 publication authority

기존 `benefit_publications`를 확장하지 않고 다음 논리 객체를 추가한다.

- `benefit_operator_review_batches`
  - 입력 inventory digest, compiler version, created/reviewed timestamps, reviewer, 상태
- `benefit_operator_review_items`
  - immutable candidate bytes의 digest와 company/category/source binding
- `benefit_operator_publications`
  - revisioned public proposition, `official_source_reviewed | operator_reviewed`, status, predecessor
- `benefit_operator_publication_sources`
  - credential-free URL, source kind, observation date, content digest, limitation binding
- `benefit_operator_publication_events`
  - append-only approve, replace, withdraw event

현재 revision은 회사·proposition별 하나만 활성화한다. 변경과 철회는 기존 행을 덮어쓰지 않고 새 revision/event를 남긴다.

브라우저 역할은 원본 테이블을 직접 읽지 않는다. 공개 데이터는 bounded RPC projection으로만 제공한다.

### 기존 RPC 보존

- public v1/v2 함수 정의, 결과 key, grant, 의미를 그대로 유지한다.
- 운영자 검토 정보가 필요한 검색·상세에는 v3 RPC를 추가한다.
- v3 검색 항목은 기존 필드에 다음을 추가한다.
  - `operator_reviewed_count`
  - `official_source_reviewed_count`
  - `total_public_benefit_count`
  - `public_benefit_categories`
- v3 상세는 운영자 publication을 exact-key 배열로 제공하고 기존 official/community 배열과 구분한다.
- 배열·문자열·source 수·pagination은 서버와 클라이언트 양쪽에서 제한한다.

`total_public_benefit_count`는 네 등급의 활성 atomic proposition 합계다. `official_count`, `community_count`와 혼동하지 않는다.

## 후보 생성과 승인 흐름

1. retained private roots와 public digest index의 exact inventory를 읽는다.
2. 구조·digest·canonical company binding을 검증한다.
3. 구체 proposition 후보를 atomic하게 추출하고 중복 제거한다.
4. 공개 가능한 paraphrase, category, scope, limitations, source metadata만 candidate bundle에 기록한다.
5. dry-run은 총 후보, 기업 수, 출처 등급, 제외 이유, 중복 수를 출력하되 private 문장·quote를 로그에 출력하지 않는다.
6. 독립 reviewer가 candidate digest, source binding, 법인·범주·구체성·권리-safe paraphrase를 검토한다.
7. reviewer receipt가 exact candidate digest를 승인한 항목만 migration/import bundle에 들어간다.
8. 로컬 DB apply와 read-back으로 exact count, revision, zero private-field leakage를 검증한다.
9. hosted dry-run, hosted apply, public RPC read-back은 각각 별도 승인 단계다.

현재 사용자 결정은 후보 선정 정책과 로컬 구현을 승인한 것이며 hosted apply 승인은 아니다.

## 공개 UI

### 검색 카드

복지 정보가 하나 이상 있으면 다음 순서로 표시한다.

1. `확인된 복지 정보 있음`
2. 전체 atomic proposition 수
3. 출처 등급별 badge와 수
4. concrete category 목록
5. 핵심 회사 metadata

공개 항목이 없으면 기존 문구를 유지한다.

- `공개 확인된 복지 정보 없음`
- `복지가 없다는 뜻은 아닙니다.`

`혜택 있음` 필터는 v3의 `total_public_benefit_count > 0`을 사용한다.

### 기업 상세

운영자 publication 카드는 다음을 표시한다.

- concrete benefit statement
- category
- 출처 등급
- 출처 링크
- 확인·관찰 시점
- 출처가 밝힌 적용 대상과 조건
- 현재성·범위·충돌 limitation

원문 quote는 권리 검토가 명시적으로 완료된 경우에만 별도 필드로 제공한다. 기본 공개 payload에는 포함하지 않는다.

### 집계 언어

- `공식 출처 확인`: 회사·공공기관 출처에 근거한 운영자 검토
- `운영자 검토 정보`: 제3자 공개 출처에 근거한 운영자 검토
- `커뮤니티 확인`: 사용자 확인 규칙 충족
- `공식 확인`: 기존 독립 evidence review를 통과한 official publication

승인, 조사, reference, evidence record, atomic proposition 수를 서로 더해 하나의 숫자로 표현하지 않는다.

## CJ ENM 검색 별칭

검색 별칭은 데이터 기반 exact company binding으로 관리한다.

- private alias table: canonical company ID, display alias, normalized alias, source, active flag
- direct browser table 권한 없음
- `(주)씨제이이엔엠`에 `CJ ENM`, `CJENM`, `씨제이 ENM`을 bind한다.
- case, ASCII whitespace, 법인 표기 차이를 정규화한다.
- alias index와 canonical name index에서 bounded candidate를 각각 얻고 union/deduplicate한 뒤 canonical 정렬·pagination을 적용한다.
- alias로 찾은 결과는 canonical display name과 company ID를 반환한다.
- `씨제이이엔엠 스튜디오스(주)`는 별도 canonical 결과로 유지한다.

전체 문자열 치환으로 모든 `CJ`나 `ENM`을 바꾸지 않는다. exact alias binding을 사용해 오탐과 향후 별칭 충돌을 통제한다.

## 실패 처리

- retained source 부재·digest 불일치: 후보 전체 fail-closed
- canonical company 불일치: 해당 bundle fail-closed
- private quote·민감 필드 누출: release blocker
- 같은 alias가 여러 활성 회사에 연결됨: migration/compile 실패
- 같은 proposition의 conflicting scope: 자동 승인하지 않고 review queue로 이동
- currentness unknown: 승인 가능하되 limitation 필수
- source unavailable: 기존 retained evidence가 검토 가능한 경우에만 historical/bounded 상태로 승인; 그 외 제외
- RPC v3 미설치: UI는 “준비 중” 오류를 표시하며 0건으로 위장하지 않음

## 테스트 전략

### RED→GREEN 데이터/compiler

- 구체적인 atomic statement 통과
- category-only, title-only, generic welfare prose 거부
- wrong affiliate, cross-company replay, cross-category replay 거부
- statement/source/private-origin digest mismatch 거부
- raw quote/body/private path/credential-bearing URL 거부
- duplicate proposition source grouping
- currentness/scope limitation 보존
- complete retained inventory count reconciliation

### 데이터베이스

- 새 authority table의 constraints, immutable audit, revision uniqueness
- anon direct table read 거부
- v3 bounded list/detail RPC exact keys와 ACL
- v1/v2 definition·grant·result compatibility
- zero/mixed source tier count
- withdraw/replace revision lineage
- alias exact company binding과 collision 거부
- `CJ ENM`, `CJENM`, `씨제이 ENM` 검색
- canonical Korean search와 pagination 회귀
- bounded query plan과 indexed alias lookup

### 프런트엔드

- production-shaped v3 decoder
- unknown/private/oversized/sparse payload 거부
- four source tiers를 정확히 분리 표시
- zero-publication과 RPC-not-installed 상태 분리
- 운영자 publication이 search count, filter, category, detail에 일관되게 나타남
- raw quote·private provenance가 DOM에 없음
- 기존 official/community 카드와 promoted claim 중복 없음

### release gate

- private retained source가 없으면 candidate generation fail-closed
- candidate/reviewer/import digests와 revision 결속
- public artifact sensitive scanner
- actual v3 decoder 실행
- database suite의 positive count 필수
- constituent 검증과 composite release 상태 구분

## 완료 기준

1. 전체 retained research inventory에서 후보·제외·중복 수가 재현 가능하게 산출된다.
2. 승인 후보는 모두 구체 atomic proposition이며 exact company/source/reviewer binding을 가진다.
3. 공개 payload와 DOM에 private quote, 본문, 경로, 민감정보가 없다.
4. v1/v2 호환성을 유지하면서 v3 검색·상세가 운영자 publication을 노출한다.
5. `CJ ENM` 검색이 `(주)씨제이이엔엠`을 반환한다.
6. 검색 카드와 상세의 count/category/source tier가 동일한 publication 집합에서 파생된다.
7. 로컬 reset, pgTAP, concurrency, compiler, frontend, typecheck, lint, build, verifier가 통과한다.
8. 로컬 구현·push·PR·merge·hosted migration·import·Pages 배포 상태를 각각 분리 보고한다.
