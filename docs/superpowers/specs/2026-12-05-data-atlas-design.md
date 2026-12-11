# Data Atlas 설계

- 작성일: 2026-12-05
- 상태: 사용자 승인, 독립 검토 반영
- 기준 리비전: `63d4a775d7feafb0209d7a85774c7c165f9d1197`
- 작업 브랜치: `feat/data-atlas`

## 1. 배경

현재 사이트에는 기업복지 데이터를 제공하는 Benefit Atlas가 있다. 이를 고립된 단일 기능으로 유지하기보다, 공식 공공데이터를 일반 사용자가 검색·비교할 수 있게 정규화하는 `Data Atlas`로 확장한다.

Data Atlas는 다음 다섯 서비스를 제공한다.

1. 기업·복지
2. 아파트 관리비
3. 국가자격증
4. 병원 비급여
5. 지원사업

다섯 서비스를 전역 메뉴에 각각 추가하지 않는다. 전역에는 `Data Atlas` 하나만 두고 `/data/` 허브에서 다섯 서비스를 탐색한다.

## 2. 목표

- 공식 원천데이터를 사람이 이해할 수 있는 검색·비교 정보로 제공한다.
- 데이터를 표시하는 모든 목록·상세·비교 화면에 기준일, 출처, 범위와 한계를 표시한다.
- 외부 API 장애가 공개 화면 장애로 전파되지 않도록 검증된 정적 산출물을 제공한다.
- 실제 값 `0`, 원천 누락, 미수집, 미공개, 범위 밖을 구분한다.
- 기존 기업복지의 공개·인증·정정·제보 경로와 OAuth 반환 경로를 보존한다.
- 서비스별로 독립적으로 수집·검증·공개·롤백할 수 있게 한다.
- 데이터 처리 과정과 한계를 공개해 사이트의 전문성과 신뢰도를 높인다.

## 3. 비목표

초기 범위에는 다음을 포함하지 않는다.

- 다섯 서비스 통합 검색
- 사용자 위치 자동 수집
- 개인화 추천
- AI의 의료 판단 또는 지원사업 자격 확정
- 근거 없는 기업·병원·아파트 순위
- 브라우저에서 공식 API 직접 호출
- 공식 데이터 범위를 넘어서는 전국 완전성 주장
- 검증되지 않은 샘플·가짜 데이터를 공개 화면에 표시
- 국가전문자격과 과정평가형 자격의 초기 수집

## 4. 정보 구조와 경로 소유권

### 4.1 전역 메뉴

기존 `Benefit Atlas` 메뉴를 `Data Atlas`로 변경하고 `/data/`로 연결한다. Jekyll 헤더와 React 헤더는 하나의 생성 원천 또는 동일성을 검증하는 계약 fixture를 사용한다. `_includes/header.html`에서 특정 메뉴명을 감지해 이름과 URL을 재작성하는 현재 예외는 제거한다.

Data Atlas 현재 상태 판정은 `/data`, `/data/**`, `/benefits`, `/benefits/**`, `/community/benefits`, `/community/benefits/**`를 포함한다. `community/benefits-extra` 같은 유사 prefix는 포함하지 않는다.

### 4.2 신규 경로

신규 Data Atlas 화면은 Vite가 소유하고 Jekyll 입력 경로와 겹치지 않게 최종 정적 산출물에 복사한다.

- Data Atlas 허브: `/data/`
- 기업·복지 목록: 기존 `/benefits/`
- 기업 상세 호환 URL: 기존 `/benefits/company/?id=<company-id>`
- 아파트 관리비 목록: `/data/apartments/`
- 아파트 상세: `/data/apartments/<complex-id>/`
- 국가기술자격 목록: `/data/certifications/`
- 자격 상세: `/data/certifications/<qualification-id>/`
- 병원 비급여 항목 목록: `/data/medical-costs/`
- 비급여 표준 항목 상세: `/data/medical-costs/items/<item-id>/`
- 의료기관 상세: `/data/medical-costs/providers/<provider-id>/`
- 의료기관·항목 가격 상세는 독립 색인 URL을 만들지 않고 항목/기관 화면 내부에서 제공한다.
- 지원사업 목록: `/data/support-programs/`
- 지원사업 상세: `/data/support-programs/<program-id>/`

`community-app/vite.config.ts`에 전용 multi-page entry를 등록하고, release 빌드는 `community-app/dist/data-root/**`를 최종 `/data/**`로 복사한다. `/data-artifacts/**`는 데이터 파일 전용이며 Jekyll 페이지를 두지 않는다. Jekyll과 Vite가 같은 최종 파일 경로를 생성하면 release gate를 실패시킨다.

### 4.3 기존 Benefit Atlas 호환 매트릭스

아래 경로는 모두 Vite가 소유한다. Data Atlas 메뉴 변경은 URL, query, hash, 로그인 반환 URL, 내부 복귀 링크를 바꾸지 않는다.

- `/benefits/`: 기업 검색의 공개 canonical 목록 URL. 색인 유지.
- `/benefits/company/?id=<company-id>`: 기업 상세 호환 URL. query와 hash 보존. 기업별 정적 URL 도입 전에는 `noindex,follow`; 도입 후 해당 정적 URL을 canonical로 지정.
- `/community/benefits/`: 기존 복지 현황. 공개 URL과 canonical 유지.
- `/community/benefits/directory/`: `/benefits/`로 이동하며 query와 hash를 그대로 보존.
- `/community/benefits/company/`: `/benefits/company/`로 이동하며 query와 hash를 그대로 보존.
- `/community/benefits/fit/`: 기존 조건 탐색. 공개 URL과 query 유지.
- `/community/benefits/methodology/`: 조사 기준·정정 이력. 공개 URL과 query 유지.
- `/community/benefits/correction/`: 로그인 가능한 수정 요청. query, hash, OAuth return path 유지. `noindex`.
- `/community/benefits/my-corrections/`: 사용자 수정 요청 내역. OAuth return path 유지. `noindex`.
- `/community/benefits/submit/`: 로그인 가능한 복지 제보. query, hash, OAuth return path 유지. `noindex`.
- `/community/benefits/my-submissions/`: 사용자 제보 내역. OAuth return path 유지. `noindex`.
- `/community/benefits/company-request/`: 기업 추가 요청. query와 OAuth return path 유지. `noindex`.
- `/community/benefits/claim/`: 커뮤니티 claim 작성. query와 OAuth return path 유지. `noindex`.
- `/community/benefits/claim-reaction/`: claim 반응. query와 OAuth return path 유지. `noindex`.

관리자 경로와 `/community/auth/callback/`도 기존 entry와 반환 계약을 유지한다. 전체 경로 fixture는 Vite 입력, 최종 산출물, 라우터, 내부 링크, canonical/noindex 상태를 함께 검증한다.

### 4.4 허브 상태

`/data/`는 다섯 서비스 카드를 고정 순서 `기업·복지 → 아파트 관리비 → 국가자격증 → 병원 비급여 → 지원사업`으로 제공한다. 이 순서는 UI 상수 하나로 관리한다.

공개 준비가 끝난 서비스만 링크를 활성화한다. 준비되지 않은 서비스는 `준비 중` 상태와 예정 범위만 보여 주고 가짜 검색 결과나 클릭 가능한 빈 상세를 만들지 않는다. 공개 구현 순서는 데이터 승인과 운영 난도에 따라 UI 순서와 다를 수 있다.

## 5. 사용자 경험과 상태 모델

### 5.1 공통 화면 구조

- 검색과 최소 필수 필터
- 검색 결과 수와 별도의 데이터 상태
- 카드 또는 행 단위 핵심 정보
- 상세 화면
- 공식 출처 링크
- 데이터 범위와 해석 한계
- 마지막 원천 관찰일과 데이터셋 버전
- 오래됨·미수집·범위 밖·장애 상태
- 레코드별 정정 요청 경로

### 5.2 상태는 한 문자열로 합치지 않는다

상태를 다음 독립 축으로 분리한다.

1. 릴리스 상태: `available | unavailable | corrupt`
2. 신선도: `fresh | stale | expired`
3. 레코드 상태: `in_scope | out_of_scope | not_collected | not_reported`
4. 값 상태: `reported_value | reported_zero | missing | withheld | invalid`

검색 조건에 맞는 결과가 0건인 `empty_result`는 UI 검색 상태일 뿐 데이터가 없다는 판정에 사용하지 않는다. `stale`은 `available`과 동시에 존재할 수 있다.

모든 공개 수치 필드는 다음 discriminated union을 사용한다.

```ts
type SourcedNumber =
  | { status: 'reported_value'; value: number; unit: string; sourceRefs: string[] }
  | { status: 'reported_zero'; value: 0; unit: string; sourceRefs: string[] }
  | { status: 'missing' | 'withheld' | 'invalid'; value: null; unit: string | null; sourceRefs: string[] }
```

런타임 validator도 같은 제약을 강제한다. `reported_zero`는 정확히 `0`, `reported_value`는 0이 아닌 유한수, 그 외 상태는 반드시 `null`이다.

### 5.3 모바일과 접근성

- Data Atlas 내부 탐색은 모바일에서 2열 이하 카드 또는 세로 목록으로 전환한다.
- 모든 검색 입력과 필터는 명시적 레이블을 가진다.
- 상태 변경은 필요한 경우에만 하나의 `aria-live` 영역으로 알린다.
- 같은 데이터를 데스크톱 표와 모바일 카드로 중복 렌더링할 경우 비활성 표현을 접근성 트리에서 제거한다. 가능하면 하나의 의미 구조를 CSS로 재배치한다.
- 색상만으로 값의 좋고 나쁨 또는 상태를 표현하지 않는다.

## 6. 공통 데이터 아키텍처

### 6.1 데이터 흐름

```text
승인된 공식 원천/API
  → 제한된 수집기
  → 원본 스냅샷 및 수집 영수증
  → 서비스별 정규화기
  → 스키마·의미·권리 검증기
  → 불변 버전의 공개 정적 JSON
  → 최종 Jekyll+Vite 산출물 검증
  → 공개 화면
```

공개 브라우저는 공식 API 키를 가지지 않으며 외부 API 상태에 직접 의존하지 않는다.

### 6.2 데이터 계층

1. **원본 계층**: 외부 응답과 수집 메타데이터
2. **정규화 계층**: 서비스 내부 표준 레코드
3. **검증 계층**: 스키마·식별자·단위·범위·집계·권리 검증
4. **공개 계층**: 비밀, 개인정보, 공개 불가 원문을 제거한 정적 산출물
5. **표현 계층**: 검색, 상세, 비교, 상태 설명

### 6.3 source registry

데이터셋은 수집 전에 registry에 등록하고 운영·권리 상태가 `approved`일 때만 공개 승격한다. `research`, `blocked`, `retired` 상태는 공개 산출물 생성 대상이 아니다.

각 source registry 레코드는 다음을 포함한다.

- 내부 `sourceId`
- 공식 데이터셋 ID와 제공 기관
- canonical 문서 URL과 실제 API endpoint
- 인증 방식과 비밀 참조 이름
- 요청 제한, 페이지 크기, 재시도 조건
- 전체 페이지 수 또는 총건수 폐쇄 검증 방식
- 스키마 관찰일과 샘플 응답 hash
- 이용허락 유형과 공식 약관 URL
- 검토한 약관의 관찰일, 본문 SHA-256, 권리검토 규칙 버전
- 원문 저장, 인용, 요약, 정규화, 파생 계산, 재배포의 허용 범위
- 의무 attribution 문구
- 원본 보존 기간과 삭제·정정 요청 절차
- 운영 승인자, 권리 승인자, 승인 시각
- `research | approved | blocked | retired` 상태

초기 조사 대상은 다음 공식 등록이다. URL은 발견 근거이며 endpoint·할당량·권리 상태를 registry 승인 과정에서 다시 확인한다.

- OpenDART 직원 현황: `https://opendart.fss.or.kr/guide/detail.do?apiGrpCd=DS002&apiId=2019011`
- K-apt 공동주택 관리비 관련 등록: `https://www.data.go.kr/data/15057937/openapi.do`
- 국가기술자격 관련 등록: `https://www.data.go.kr/data/15003029/openapi.do`
- 건강보험심사평가원 비급여: `https://www.data.go.kr/data/15001700/openapi.do`
- 기업마당 지원사업 공고: `https://www.data.go.kr/data/15157820/openapi.do`

K-apt의 단지 기본정보, 공용관리비, 개별사용료, 장기수선충당금처럼 실제 데이터셋이 나뉘면 각각 독립 source로 등록한다. 하나의 서비스 승인으로 여러 원천의 권리를 묶지 않는다.

기업마당처럼 변경금지 조건이 있는 원천은 공식 원문 필드와 자체 생성 요약·태그·상태를 스키마와 UI에서 분리한다. 권리 검토가 파생 요약을 승인하지 않으면 원문 링크와 변경 없는 최소 메타데이터만 공개한다.

### 6.4 provenance

모든 공개 레코드와 파생 계산값은 다음을 통해 재현 가능해야 한다.

- `sourceRefs[]`
- 원천 레코드 키
- 원천 관찰일
- 원본 payload의 SHA-256
- 정규화 projection의 SHA-256
- license registry reference
- 생성기 버전과 Git commit
- 계산 알고리즘·cohort 버전

### 6.5 공통 manifest

각 버전 manifest는 최소한 다음 필드를 가진다.

- `schemaVersion`
- `datasetVersion`
- `generatedAt`
- `sourceObservedAt`
- `sources[]`
- `scopeText`
- `coverage`
- `exclusions`
- `freshnessPolicy`
- `recordCount`
- `files[]`: 상대 경로, SHA-256, byte count, record count
- `schemaSha256`
- `generatorVersion`
- `generatorCommit`
- `previousDatasetVersion`
- 생성된 정적 HTML별 경로, 입력 `datasetVersion`, 레코드 SHA-256, HTML SHA-256

시간을 알 수 없는 경우 현재 시각으로 대체하지 않고 `null`과 별도 관찰 시각을 사용한다. manifest가 선언한 파일 집합과 실제 버전 디렉터리 파일 집합은 exact set equality여야 한다.

reader는 지원 가능한 `schemaVersion` 범위를 명시한다. 알 수 없는 major version은 fail-closed하고 이전 검증 버전을 사용한다. 필드 추가는 minor, 필드 제거·의미 변경은 major로 취급한다. major 변경은 최소 한 번의 병행 읽기 기간과 이전 fixture 회귀 테스트를 요구한다.

한 서비스가 일정·통계처럼 서로 다른 source 또는 partition을 합성하면 신선도를 서비스 단일 시각으로 뭉개지 않는다. source와 partition마다 `sourceObservedAt`, `staleAfter`, `expireAfter`를 계산해 보존하고, 화면의 합성 상태는 표시 중인 필드 가운데 가장 보수적인 상태를 사용한다. expired partition은 fresh partition과 함께 현재값으로 합성하지 않는다.

### 6.6 불변 버전과 배포 원자성

- 공개 파일은 `/data-artifacts/<service>/<datasetVersion>/...` 불변 경로에 둔다.
- 버전 파일은 immutable cache 정책을 사용하고 같은 URL의 바이트를 덮어쓰지 않는다.
- 작은 active pointer는 `datasetVersion`, 현재 manifest URL과 SHA-256, 이전 검증 `datasetVersion`, 이전 manifest URL과 SHA-256, pointer 생성시각을 가진다.
- active pointer는 짧은 캐시 또는 재검증 정책을 사용한다.
- pointer verifier는 current/previous URL의 존재, 선언 `datasetVersion`, manifest SHA-256이 실제 바이트와 일치하는지 검사한다.
- release gate는 manifest의 파일 목록·SHA-256·byte count·record count·schema hash를 최종 Jekyll+Vite 배포 디렉터리에서 다시 검증한다.
- 브라우저가 pointer와 manifest 버전 불일치를 발견하면 pointer를 한 번 재조회한다. 그래도 실패하면 이전 검증 버전으로 실패 폐쇄하고 오래됨 상태를 표시한다.
- 일부 shard만 성공한 수집은 active pointer를 바꾸지 않는다.
- 롤백은 이전 pointer만 복원하는 것이 아니라 이전에 검증·보관된 전체 최종 배포 artifact를 배포한다.
- 최근 공개 버전 3개와 각 버전의 verifier receipt를 보존한다. 원본 보존 기간은 source registry의 권리·정책을 따른다.

### 6.7 식별자와 URL 영속성

- 공식 안정 ID를 우선하고 source namespace와 함께 사용한다.
- 합성 ID는 생성 규칙 버전, 입력 필드, 영구 identity ledger를 둔다.
- 이름·주소 변경, 원천 ID 변경, 식별자 충돌·재사용은 자동 병합하지 않고 quarantine한다.
- 별칭, 합병, 분리, 수정 공고는 predecessor/successor 관계로 보존한다.
- 이전 공개 URL은 영구 리디렉션 또는 canonical 정책이 정해질 때까지 제거하지 않는다.

### 6.8 성능 계약

브라우저에서 전체 데이터셋 스캔을 금지한다.

- 목록은 검색용 축약 index와 paginated shard를 분리한다.
- 상세는 ID→shard lookup index 또는 결정적 prefix shard를 사용한다.
- 초기 검색 index 전송 예산: 서비스별 gzip 300KB 이하. 넘으면 지역·prefix 2단계 index로 분할한다.
- 한 번의 결과 shard 전송 예산: gzip 200KB 이하.
- 한 번의 상세 레코드 전송 예산: gzip 150KB 이하.
- Data Atlas 도입으로 추가되는 허브 초기 JS 예산: gzip 100KB 이하.
- 검색 1회가 읽는 data shard는 기본 2개 이하로 제한한다.
- 저사양 모바일 프로파일에서 초기 상호작용 가능 시간, 검색 응답, peak heap을 측정하고 release receipt에 기록한다. 캐시 없는 4G 조건 3초 이내 상호작용, 캐시 후 검색 500ms 이내, Data Atlas 기능 peak heap 128MB 이하는 공개 승격을 막는 release 실패 기준이다. 의도적인 예외는 설계 변경과 독립 검토 없이 완화하지 않는다.

## 7. 서비스별 계약

### 7.1 기업·복지

#### 범위

OpenDART 정기보고서 직원 현황의 공시 대상 기업과 기존 기업복지 디렉터리를 안정적인 기업 ID로 연결한다. 공시 의무가 없는 기업은 `out_of_scope`로 표시한다.

#### 제공 항목

- 직원 수와 기준일
- 정규직·계약직·단시간 근로자 등 원문 구분
- 평균 근속연수
- 연간 급여 총액
- 공시 1인 평균 급여
- 성별·사업부문별 공시 행
- 기존 검증 복지
- 과거 채용공고 복지
- 공시 원문 링크와 정정 공시 계보

#### 규칙

- 성별·사업부문 행을 단순 합산해 중복 총계를 만들지 않는다.
- 원문 단위와 화면 표시 단위를 함께 기록한다.
- 공시 평균 급여를 초봉, 직무별 연봉 또는 개인 예상 연봉으로 표현하지 않는다.
- 분기·반기·사업보고서와 정정 공시의 기준 기간을 구분한다.
- 최신 정정본을 표시하되 이전 공시와 lineage를 보존한다.
- 지원하지 않는 고용 구분은 합성하지 않고 `unsupportedFields`에 기록한다.

#### 운영 기본값

- 수집 확인: 주 1회 및 정기보고서 제출 기간 추가 실행
- `staleAfter`: 마지막 성공 관찰 후 120일
- `expireAfter`: 240일
- 공개 계산값 정정 요청 목표 응답: 7일 이내

### 7.2 아파트 관리비

#### 범위

source registry에서 승인된 K-apt 데이터셋별 공개 대상 단지만 제공한다. 기본정보와 각 관리비 원천의 coverage가 다르면 항목별 범위를 별도로 표시한다.

#### 제공 항목

- 단지 기본정보
- 월별 공용관리비
- 개별사용료 중 공개·비교 가능한 항목
- 장기수선충당금
- 전년 동월 대비 변화
- 유사 지역·규모·난방방식 그룹의 중간값

#### 규칙

- 금액의 단지 총액과 면적당 금액을 구분한다.
- 세대수, 면적, 난방방식, 사용승인일 등 비교 조건을 보존한다.
- 미입력과 실제 0원을 구분한다.
- 비교 cohort는 행정구역, 세대수 band, 주거전용면적 band, 난방방식, 기준월을 버전된 알고리즘으로 고정한다.
- 유효 표본 10개 미만이면 중간값과 이상치 표현을 숨긴다.
- 이상치는 통계 신호일 뿐 비효율·부실 관리 판정으로 표현하지 않는다.

#### 운영 기본값

- 수집 확인: 월 1회, 원천 게시 지연을 고려해 7일 간격 재확인
- `staleAfter`: 마지막 기준월 이후 75일
- `expireAfter`: 150일
- 공개 계산값 정정 요청 목표 응답: 7일 이내

### 7.3 국가기술자격

#### 범위

초기에는 한국산업인력공단 국가기술자격 종목과 공식 일정만 제공한다. 국가전문자격과 과정평가형은 별도 source와 화면 계약이 승인되기 전에는 `out_of_scope`로 표시한다.

#### 제공 항목

- 자격명과 종목 코드
- 등급과 직무 분야
- 필기·실기 접수일
- 시험일과 합격자 발표일
- 응시 수수료
- 연도별 응시자·합격자·합격률
- 공식 상세 페이지

#### 규칙

- 시험 시행계획과 종목별 실제 일정을 구분한다.
- 필기·실기·면접 단계를 혼합하지 않는다.
- 기준연도와 시행회차를 보존한다.
- 합격률을 난이도나 취업 성공률로 단정하지 않는다.
- 일정 변경 가능성과 마지막 확인일을 표시한다.

#### 운영 기본값

- 미래 일정 확인: 일 1회
- 통계 확인: 연 1회 및 공식 정정 시
- 미래 일정 `staleAfter`: 48시간
- 미래 일정 `expireAfter`: 7일
- 과거 통계 `staleAfter`: 400일, `expireAfter`: 800일

### 7.4 병원 비급여

#### 범위

승인된 건강보험심사평가원 공개 범위에 포함되는 의료기관과 비급여 표준 항목을 대상으로 한다. 병원급 이상 여부 등 실제 범위는 source registry의 coverage를 화면에 그대로 표시한다.

#### 제공 항목

- 비급여 표준 코드와 명칭
- 의료기관과 지역
- 적용 시작·종료일
- 기관이 신고·공개한 금액 또는 최소·최대 금액
- 비교 가능한 조건에서만 계산한 지역·기관 종별 중간값과 범위
- 공식 기관·항목 링크

#### 규칙

- 동일 표준 코드, 적용 조건, 재료·방식이 비교 가능한 경우에만 가격을 비교한다.
- 의료기관 자체 명칭과 표준 항목명을 함께 보존한다.
- 현재값 선택 규칙은 적용기간 안의 최신 승인 레코드로 고정하며 겹치는 기간은 quarantine한다.
- 기관 신고가격과 사이트 파생 집계를 필드와 UI에서 분리한다.
- 가격을 실제 청구액, 의료 품질, 치료 적합성 또는 추천 순위로 변환하지 않는다.
- 조건 차이를 제거할 수 없는 항목은 직접 비교에서 제외한다.
- 상세에 “신고·공개된 가격이며 실제 비용과 다를 수 있음”을 표시한다.

#### 운영 기본값

- 수집 확인: 월 1회
- `staleAfter`: 45일
- `expireAfter`: 120일
- 가격 정정 요청 목표 응답: 3영업일 이내, 위해 가능성이 있으면 표시 중단 후 검토

### 7.5 지원사업

#### 범위

기업마당 등 source registry에서 승인된 공식 기관의 중소기업·소상공인 지원사업 공고를 대상으로 한다.

#### 제공 항목

- 공고명
- 소관기관과 수행기관
- 분야
- 신청기간
- 변경하지 않은 공식 지원대상 필드
- 자체 생성 요약·태그·상태는 별도 파생 영역
- 신청 방법과 공식 URL
- 지역과 마지막 확인일

#### 규칙

- 원문과 파생 요약을 구분한다.
- 신청 가능성을 확정 판정하지 않는다.
- 종료는 공식 신청기간으로 판정할 수 있지만 예산 소진·조기 마감은 공식 구조화 상태나 명시적 정정 공고가 없으면 추정하지 않는다.
- 같은 사업의 수정 공고와 중복 공고를 lineage로 연결하고 원문 이력을 보존한다.
- 변경금지 원천은 권리 승인 범위 밖의 요약·번역·재작성 공개를 금지한다.

#### 운영 기본값

- 수집 확인: 일 1회
- `staleAfter`: 36시간
- `expireAfter`: 72시간
- active 공고가 expired면 신청 가능 상태를 숨기고 공식 원문 확인을 우선한다.

## 8. 수집 실패·재시도·운영

### 8.1 공통 실행 정책

- 일시적 네트워크 오류와 429/5xx는 지수 backoff로 최대 3회 재시도한다.
- 인증·권한·스키마·권리 오류는 자동 재시도하지 않고 fail-closed한다.
- collector workflow 실패는 GitHub Actions 실패로 남기고 repository maintainer 알림 대상으로 한다.
- 연속 2회 실패 또는 `staleAfter` 진입 시 운영 이슈를 만들 수 있는 명확한 runbook 단계를 제공한다.
- 복구 후에도 verifier receipt가 없으면 active pointer를 바꾸지 않는다.

### 8.2 스키마 변화

- 알 수 없는 필드 추가는 원본에 보존하되 공개 스키마에 자동 반영하지 않는다.
- 필수 필드 누락, 타입 변경, 식별자 충돌은 공개 빌드를 중단한다.
- 스키마 major 변경은 마이그레이션, 이전 fixture, rollback fixture를 요구한다.
- 공통 reader 변경은 이미 활성화된 모든 서비스 manifest fixture를 검증한다.

### 8.3 정정과 피해 방지

- 모든 상세는 레코드 ID와 source reference가 포함된 정정 요청 링크를 제공한다.
- 정정은 공식 근거 URL이나 증빙 가능한 공개 원천을 요구한다.
- 원천 정정, 사이트 계산 수정, 표시 일시중단을 서로 다른 이벤트로 기록한다.
- 잘못된 의료 가격처럼 위해 가능성이 높은 신고는 표시를 일시중단할 수 있다.
- correction history에는 이전값, 변경 이유, 근거, 적용 버전, 적용일을 남긴다.

## 9. 보안·개인정보·권리 경계

- API 키는 수집 환경에만 두고 공개 JS·JSON·source map에 포함하지 않는다.
- 원본 데이터에 연락처나 개인 식별 가능 정보가 있더라도 공개 목적에 불필요하면 제거한다.
- 권리 상태가 `approved`가 아닌 source는 공개 승격하지 않는다.
- 비급여 검색어, 항목 ID, 병원 ID, 지역 필터, 상세 query를 GA 이벤트와 `page_location`에 전송하지 않는다.
- Data Atlas 검색 UI는 사용자 입력을 외부 분석 도구로 보내지 않는다. 공개 경로 수준의 집계가 필요하면 query와 식별자를 제거한 허용 목록 이벤트만 사용한다.
- 공식 외부 링크에는 `strict-origin-when-cross-origin` 이상의 referrer 정책을 적용하고 민감 query를 URL에 넣지 않는다.
- 개인정보처리방침에 검색 로그, 분석 도구, 보존기간과 비급여 화면의 수집 제한을 반영한다.
- 병원 비급여는 의료 조언이 아니다.
- 지원사업은 자격 판정이나 신청 성공 보장이 아니다.
- 기업 평균 급여는 개인 연봉 예측이 아니다.
- 아파트 비교는 관리 품질 평가가 아니다.

## 10. SEO와 canonical

### 10.1 canonical origin

사이트 canonical origin은 `CNAME`과 `_config.yml`에 맞춰 `https://www.breadlab.ai` 하나로 고정한다. `https://breadlab.ai`는 같은 path와 query를 보존해 `www` origin으로 301 또는 308 이동하는지 배포 검증에서 확인한다. 신규 HTML에 apex canonical을 쓰지 않는다.

### 10.2 색인 계약

- 색인 대상 상세는 빌드 시 실제 `h1`, 핵심값, 기준일, 출처, 범위 문구가 들어간 HTML을 생성한다.
- 빈 `<div id="app"></div>`만 가진 React shell은 상세 색인 페이지로 간주하지 않는다.
- 실제 HTML을 생성하지 못한 상세, query 기반 검색, 필터, 인증 화면은 `noindex,follow`다.
- `/benefits/company/?id=`는 호환 URL로 유지하되 `noindex,follow`로 시작한다. 기업별 정적 SEO URL을 도입하면 query URL canonical을 해당 정적 URL로 연결한다.
- 목록 필터 URL은 canonical 목록으로 수렴한다.
- sitemap에는 `available`, `in_scope`, 실제 HTML 생성 완료, 권리 승인 완료 조건을 모두 만족한 상세만 포함한다.
- 준비 중, 검색 0건 조합, 손상·미수집·범위 밖 레코드는 sitemap에서 제외한다.
- 데이터가 없는 조합별 얇은 페이지를 대량 생성하지 않는다.

## 11. 테스트 전략

### 11.1 경로·호환 테스트

- Jekyll과 React 전역 메뉴가 `Data Atlas → /data/`로 동일함
- `/data/**`, `/benefits/**`, `/community/benefits/**`에서 Data Atlas가 현재 메뉴로 표시됨
- 유사 prefix는 현재 메뉴로 표시되지 않음
- 4.3의 전체 기존 경로가 최종 artifact에 존재함
- redirect 경로가 query와 hash를 보존함
- OAuth return path와 내부 복귀 링크가 보존됨
- Vite와 Jekyll 최종 출력 경로 충돌이 없음

### 11.2 공통 데이터 테스트

- source registry 권리 상태 fail-closed
- manifest 스키마와 schema version 호환
- SHA-256, byte count, exact file set equality
- active/previous pointer의 URL 존재, datasetVersion, manifest SHA-256 결속
- record 수 재계산
- 안정 ID 결정성과 identity ledger
- 중복·충돌 ID quarantine
- `reported_zero`, `missing`, `withheld`, `invalid` 구분
- 이전 버전 유지와 active pointer rollback
- 공개 산출물의 비밀·개인정보 비노출
- 모든 파생값의 provenance와 알고리즘 버전
- source/partition별 신선도와 합성 시 가장 보수적인 상태 적용

### 11.3 서비스별 의미 테스트

- 기업 성별·사업부문 중복 집계 방지와 정정 공시 우선순위
- 아파트 미입력 0원 오인 방지와 최소 cohort 10건
- 자격증 필기·실기 일정 혼합 방지와 범위 밖 자격 구분
- 비급여 다른 코드·조건 직접 비교 방지와 겹치는 적용기간 quarantine
- 지원사업 수정 공고 lineage, 공식 기간 종료, 추정 조기 마감 금지

### 11.4 UI·접근성·분석 테스트

- 허브의 다섯 서비스 고정 순서
- 준비 중 서비스가 가짜 링크를 제공하지 않음
- 릴리스·신선도·레코드·값 상태가 독립 문구를 가짐
- 데스크톱과 모바일에서 허브·목록·상세 핵심 경로 탐색 가능
- 표와 카드가 보조기기에 중복 노출되지 않음
- 비급여 검색값과 query가 GA·외부 referrer로 전달되지 않음

### 11.5 산출물·성능 검증

- 프로덕션 Vite 빌드
- Jekyll/Docker 최종 산출물
- 최종 바이트 기준 manifest와 SHA-256 검증
- 공개 번들 내 API 키와 수집 전용 코드 부재
- 색인 상세 HTML의 h1·핵심값·출처·기준일·한계 확인
- 정적 상세 HTML의 입력 datasetVersion·레코드 SHA-256·HTML SHA-256 결속
- canonical host와 apex→www 이동 확인
- 데이터 전송·JS·shard·heap 예산 검증
- 실제 모바일·데스크톱 핵심 경로 브라우저 검증

## 12. 단계별 공개 계획

### 단계 1: Data Atlas 기반

- `/data/` 허브
- 전역 메뉴 단일화
- 기존 Benefit Atlas 전체 경로 fixture
- 상태 모델, source registry, manifest, active pointer 계약
- canonical/noindex 정리

### 단계 2: 기업·복지 확장

- OpenDART source 승인과 직원 현황 수집기
- 공시 기업과 기존 기업 ID 매핑
- 직원·급여·근속 추세
- 기업 상세 통합과 정적 SEO 상세

### 단계 3: 국가기술자격

- 종목, 일정, 수수료, 통계 source 승인·수집
- 자격 검색과 상세
- 일정 신선도 경고

### 단계 4: 아파트 관리비

- K-apt 데이터셋별 source 승인
- 단지 기본정보와 월별 관리비 수집
- 유사 단지 cohort와 월별 추세
- 대규모 shard 성능 검증

### 단계 5: 지원사업

- 권리 검토와 승인된 공개 범위 확정
- 일간 공고 수집
- 수정·마감·중복 lineage
- 원문과 파생 요약 분리

### 단계 6: 병원 비급여

- 표준 항목과 기관 가격 source 승인
- 비교 가능성 판정
- 분석 비수집·의료 비추천 경계
- 가격 이력과 위해 가능 정정 절차

각 단계는 이전 단계의 공개 데이터를 깨지 않고 독립적으로 검증·배포·롤백할 수 있어야 한다.

## 13. 완료 기준

Data Atlas 전체는 다음 조건을 모두 만족할 때 완료로 간주한다.

- 전역 메뉴에는 Data Atlas 하나만 추가되고 기존 메뉴가 모바일·데스크톱에서 정상 동작한다.
- 기존 Benefit Atlas 공개·인증·정정·제보·OAuth 경로가 유지된다.
- 다섯 서비스가 각각 하나 이상의 권리 승인된 공식 데이터셋을 통해 동작한다.
- 모든 서비스에 검색, 상세, 출처, 기준일, 범위 설명이 있다.
- 모든 공개 레코드는 불변 manifest, source registry, provenance에 연결된다.
- 수집 실패와 값 누락이 빈 데이터나 숫자 0으로 노출되지 않는다.
- 색인 상세는 실제 핵심 콘텐츠가 들어간 정적 HTML이다.
- 집중 테스트, 전체 테스트, 타입체크, 린트, Vite 빌드가 통과한다.
- Docker 기반 정적 사이트 빌드와 독립 verifier가 통과한다.
- 공개 산출물에서 API 키·비밀·불필요한 개인정보가 검출되지 않는다.
- 서비스별 성능 예산과 신선도 정책이 release receipt에 기록된다.
- 실제 렌더링에서 데스크톱과 모바일의 허브·목록·상세 핵심 경로가 검증된다.

## 14. 주요 트레이드오프

- **정적 산출물 방식**은 실시간성이 조금 낮아지는 대신 외부 API 장애, 키 노출, 호출 제한 위험을 크게 줄인다.
- **서비스별 순차 공개**는 전체 완성까지 시간이 더 걸리지만 빈 페이지와 미검증 데이터를 공개하지 않는다.
- **하나의 Data Atlas 메뉴**는 개별 서비스의 전역 노출을 줄이는 대신 현재 헤더의 가독성과 제품 일관성을 유지한다.
- **실제 HTML을 생성하는 SEO 계약**은 빌드 복잡도와 파일 수를 늘리지만 얇은 React shell의 잘못된 색인을 막는다.
- **source별 권리 승인**은 출시를 늦출 수 있지만 재배포·변경금지 위반 위험을 줄인다.
- **범위 제한과 상태 축을 명확히 표시**하면 마케팅 문구는 약해지지만 데이터 신뢰성과 장기 운영 가능성이 높아진다.
