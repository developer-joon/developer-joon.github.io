# Data Atlas Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** 전역 `Data Atlas` 허브와 기업·복지, 국가기술자격, 아파트 관리비, 지원사업, 병원 비급여의 검증 가능한 정적 데이터 서비스를 구현한다.

**Architecture:** 수집기는 승인된 source만 외부 작업공간의 candidate로 만든다. 독립 권리 decision과 검증 receipt가 있어야 publisher가 candidate를 `community-app/public/data-artifacts/<service>/<datasetVersion>/`에 불변 설치하고 current/previous pointer를 생성한다. Vite 목록 shell과 active artifact의 정적 상세 HTML은 `scripts/build-site.sh`가 하나의 `_site`로 조립하며, 최종 바이트 verifier가 route·hash·권리·SEO·성능을 다시 확인한다.

**Tech Stack:** Jekyll, React 19, TypeScript 6, Vite 8, Vitest 5, Zod 4, Node.js 24.15, Python 3 표준 라이브러리, Docker/Jekyll

**Design:** `docs/superpowers/specs/2026-12-05-data-atlas-design.md`

---

## 0. 실행 규칙

- 각 코드 작업은 실패 테스트 → 최소 구현 → 통과 → 커밋 순서로 수행한다.
- collector는 repository 또는 `community-app/public/`에 직접 쓰지 않는다. 출력은 `$TMPDIR/data-atlas-candidates/<service>/<datasetVersion>/`뿐이다.
- publisher만 `community-app/public/data-artifacts/`를 수정한다.
- source 구현자와 권리 decision 작성자는 달라야 한다. 같은 actor ID면 seal을 거부한다.
- API 키, 공식 endpoint, 쿼터, 권리가 하나라도 확인되지 않으면 해당 source를 `research` 또는 `blocked`로 유지한다. 가짜 데이터를 공개하지 않는다.
- 각 서비스는 `source review → wire schema/golden fixture → transport collector → normalizer/renderer → publish → client/UI` 순서다.
- 모든 명령은 repository root 기준이다. `npm` 명령은 `npm --prefix community-app ...` 형식으로 고정한다.
- Docker helper에 `--help`를 전달하지 않는다. 실제 명령은 `scripts/build-site-docker.sh <output-directory>`다.

## 1. 고정 wire 계약

JSON Schema가 producer와 consumer의 단일 wire 계약이다. 모든 schema는 `additionalProperties: false`, 문자열 길이, 배열 최대 길이, 정렬 키를 고정한다. Python producer와 TypeScript/Zod decoder는 같은 golden fixture를 검증한다.

공통 record 키:

```text
id, recordStatus, sourceRefs, sourceObservedAt, provenance
```

공통 `provenance` 키:

```text
sourceRecordKeys, rawSha256, projectionSha256, licenseRefs,
generatorVersion, generatorCommit, algorithmVersion
```

서비스 record 키:

- `company-employment-v1`: `companyId`, `corpCode`, `reportId`, `reportType`, `periodStart`, `periodEnd`, `reportedAt`, `correctedFromReportId`, `rows`, `unsupportedFields`. 각 row는 `division`, `gender`, `employmentType`, `headcount`, `averageTenureMonths`, `salaryTotalKrw`, `averageSalaryKrw`.
- `certification-v1`: `qualificationId`, `name`, `grade`, `jobField`, `schedulePartitions`, `statisticsPartitions`, `fees`, `officialUrl`. 일정 partition은 `year`, `round`, `stage`, `registrationStart`, `registrationEnd`, `examStart`, `examEnd`, `resultDate`, `freshness`.
- `apartment-cost-v1`: `complexId`, `name`, `regionCode`, `address`, `householdCount`, `areaBand`, `heatingType`, `approvalDate`, `month`, `metrics`, `cohort`. metric은 `code`, `amountTotalKrw`, `amountPerSquareMeterKrw`; cohort는 `version`, `sampleCount`, `median`, `comparisonStatus`.
- `support-program-v1`: `programId`, `revisionId`, `title`, `ministry`, `operator`, `officialTargetText`, `applicationStart`, `applicationEnd`, `officialStatus`, `officialUrl`, `derived`, `predecessorRevisionId`. `derived`는 권리 승인 시에만 `summary`, `tags`, `derivedStatus`를 가진다.
- `medical-cost-v1`: `itemId`, `providerId`, `standardCode`, `standardName`, `providerItemName`, `providerName`, `providerType`, `regionCode`, `validFrom`, `validTo`, `amountKrw`, `minimumKrw`, `maximumKrw`, `comparisonKey`, `comparisonStatus`.

`SourcedNumber`는 설계의 discriminated union을 그대로 사용한다. 목록 index는 `{id, shard, label, searchTokens}`만 가지며 `searchTokens`는 정렬·중복제거된다. 상세 lookup은 ID→shard 또는 결정적 prefix 규칙만 허용한다.

## Phase A. 경로와 공통 기반

### Task 1: 기존 Benefit Atlas 경로 계약

**Files:**
- Create: `community-app/src/dataAtlas/routeContract.ts`
- Create: `community-app/src/dataAtlas/routeContract.test.ts`
- Modify: `community-app/src/benefitsRoutes.test.ts`
- Modify: `community-app/src/styles/siteIntegration.test.ts`

**Test first:** 설계 4.3의 모든 경로를 `path`, `owner`, `finalArtifact`, `canonical`, `robots`, `redirectTo`, `preservesQuery`, `preservesHash`, `authReturn`, `internalReturnTarget` 필드로 고정한다. 관리자 benefit 경로와 `/community/auth/callback/`도 포함한다.

**Run:**

```bash
npm --prefix community-app run test -- --run src/dataAtlas/routeContract.test.ts src/benefitsRoutes.test.ts src/styles/siteIntegration.test.ts
```

처음에는 missing module로 FAIL, 구현 후 PASS여야 한다.

**Commit:** `test: freeze data atlas route compatibility`

### Task 2: 전역 메뉴 단일화

**Files:**
- Modify: `_data/settings.yml`
- Modify: `_includes/header.html`
- Modify: `community-app/src/components/AppHeader.tsx`
- Modify: `community-app/src/components/AppHeader.test.tsx`
- Modify: `community-app/src/styles/siteIntegration.test.ts`

**Test first:** `Data Atlas → /data/`, `/data/**|/benefits/**|/community/benefits/**` current 상태, 유사 prefix 제외, Jekyll의 메뉴명 재작성 예외 제거를 검사한다.

**Run:**

```bash
npm --prefix community-app run test -- --run src/components/AppHeader.test.tsx src/styles/siteIntegration.test.ts
```

**Commit:** `feat: unify global data atlas navigation`

### Task 3: 허브 Vite entry

**Files:**
- Create: `community-app/data-root/index.html`
- Create: `community-app/src/data-main.tsx`
- Create: `community-app/src/DataAtlasApp.tsx`
- Create: `community-app/src/pages/DataAtlasHomePage.tsx`
- Create: `community-app/src/pages/DataAtlasHomePage.test.tsx`
- Create: `community-app/src/dataAtlas/services.ts`
- Modify: `community-app/vite.config.ts`
- Modify: `community-app/src/styles.css`

**Test first:** 카드 순서 `기업·복지 → 아파트 → 자격증 → 비급여 → 지원사업`, 기업·복지만 `/benefits/` 활성, 나머지는 비링크 `준비 중`을 검사한다.

**Run:**

```bash
npm --prefix community-app run test -- --run src/pages/DataAtlasHomePage.test.tsx
npm --prefix community-app run build
test -f community-app/dist/data-root/index.html
```

**Commit:** `feat: add data atlas service hub`

### Task 4: `/data/**`와 `/data-artifacts/**` 최종 조립

**Files:**
- Modify: `_config.yml`
- Modify: `scripts/build-site.sh`
- Modify: `scripts/build-definition.test.mjs`
- Modify: `scripts/verify-site.mjs`
- Modify: `scripts/verify-site.test.mjs`

**Test first:**

- `_config.yml`이 repository의 `data/`를 제외해 source registry·review 문서를 공개하지 않는다.
- `community-app/dist/data-root/**`를 `_site/data/**`에 설치한다.
- `community-app/dist/data-artifacts/**`를 `_site/data-artifacts/**`에 설치한다.
- source/destination과 모든 parent가 symlink가 아니며 path traversal·기존 Jekyll 파일 충돌을 거부한다.
- `_site/community/data-root`와 `_site/community/data-artifacts`를 제거하고 최종 verifier가 두 중복 경로의 부재를 검사한다.
- `_site/data/index.html`은 필수 파일이다.

**Run:**

```bash
node --test scripts/build-definition.test.mjs scripts/verify-site.test.mjs
```

구현 후 `scripts/build-site.sh`의 Vite build 다음, final verifier 이전에 안전한 설치가 실행되어야 한다.

**Commit:** `build: assemble canonical data atlas routes`

### Task 5: 공통 상태·모든 경계 schema·서비스 schema

**Files:**
- Create: `data/data-atlas/schemas/manifest-v1.schema.json`
- Create: `data/data-atlas/schemas/candidate-v1.schema.json`
- Create: `data/data-atlas/schemas/search-index-v1.schema.json`
- Create: `data/data-atlas/schemas/shard-v1.schema.json`
- Create: `data/data-atlas/schemas/page-receipt-v1.schema.json`
- Create: `data/data-atlas/schemas/active-pointer-v1.schema.json`
- Create: `data/data-atlas/schemas/verifier-receipt-v1.schema.json`
- Create: `data/data-atlas/schemas/source-review-request-v1.schema.json`
- Create: `data/data-atlas/schemas/source-review-decision-v1.schema.json`
- Create: `data/data-atlas/schemas/source-decision-set-v1.schema.json`
- Create: `data/data-atlas/schemas/company-employment-v1.schema.json`
- Create: `data/data-atlas/schemas/certification-v1.schema.json`
- Create: `data/data-atlas/schemas/apartment-cost-v1.schema.json`
- Create: `data/data-atlas/schemas/support-program-v1.schema.json`
- Create: `data/data-atlas/schemas/medical-cost-v1.schema.json`
- Create: `scripts/fixtures/data-atlas/contracts/<service>/valid.json`
- Create: `scripts/fixtures/data-atlas/contracts/<service>/invalid.json`
- Create: `community-app/src/dataAtlas/contracts.ts`
- Create: `community-app/src/dataAtlas/contracts.test.ts`

**Test first:** 공통 enum, nullability, bounds, 정렬, unknown key 거부, `reported_zero.value === 0`, 비보고 상태의 `value === null`, service golden fixture를 모두 검사한다. candidate 파일 inventory, index의 `{id, shard, label, searchTokens}`, shard 정렬, page receipt의 `{path, datasetVersion, recordId, recordSha256, htmlSha256}`, pointer의 current/previous binding, verifier receipt, source request/decision, 다중 source decision set의 exact key와 최대 배열 길이도 valid/invalid golden fixture로 고정한다.

**Run:**

```bash
npm --prefix community-app run test -- --run src/dataAtlas/contracts.test.ts
```

**Commit:** `feat: freeze data atlas wire contracts`

### Task 6: 독립 source review custody와 seal

**Files:**
- Create: `data/data-atlas/sources.json`
- Create: `data/data-atlas/source-registry.schema.json`
- Create: `scripts/data-atlas-source-review.mjs`
- Create: `scripts/data-atlas-source-review.test.mjs`
- Create: `scripts/verify-data-atlas-sources.mjs`
- Create: `scripts/verify-data-atlas-sources.test.mjs`

**Workflow:**

```bash
node scripts/data-atlas-source-review.mjs init \
  --source <source-id> \
  --locator <official-url> \
  --snapshot "$DATA_ATLAS_REVIEW_ROOT/snapshots/<source-id>.bin" \
  --request "data/data-atlas/source-reviews/<source-id>.request.json"

node scripts/data-atlas-source-review.mjs seal \
  --request "data/data-atlas/source-reviews/<source-id>.request.json" \
  --decision "$DATA_ATLAS_REVIEW_ROOT/decisions/<source-id>.json" \
  --decision-sha256 <independently-pinned-sha256> \
  --registry data/data-atlas/sources.json
```

**Test first:**

- `init`는 locator, snapshot SHA-256, 관찰일, 구현 actor를 고정한 draft만 만든다.
- decision은 고정 경로의 외부 파일이며 reviewer actor, 허용 행위별 decision, 약관 본문 SHA-256, review rule version을 가진다.
- `seal`은 decision bytes를 다시 열어 외부 pin과 비교하고 reviewer와 implementer가 같으면 거부한다.
- snapshot digest가 request와 다르거나 decision이 없는 source는 `approved`가 될 수 없다.
- tracked request/registry만으로 승인을 자체 생성할 수 없다.

**Run:**

```bash
node --test scripts/data-atlas-source-review.test.mjs scripts/verify-data-atlas-sources.test.mjs
```

**Commit:** `feat: require independent data source approval`

### Task 7: 제한된 HTTP transport

**Files:**
- Create: `scripts/data_atlas/__init__.py`
- Create: `scripts/data_atlas/collect.py`
- Create: `scripts/data_atlas/http_transport.py`
- Create: `scripts/tests/test_data_atlas_collect.py`
- Create: `scripts/tests/test_data_atlas_http_transport.py`

**Hard limits:** HTTPS only, redirect 0, allowlisted exact host/port, DNS answers ≤8, private·loopback·link-local·reserved IP 거부, connect 10초, read 30초, headers 32KiB, wire body 16MiB, decoded body 32MiB, 압축비 20:1, pages 10,000, rows 1,000,000, XML/JSON depth 32, archive entries 10,000. 서비스는 이보다 낮은 한도만 설정할 수 있다.

`PinnedHTTPSConnection`은 허용된 DNS 응답 중 검증한 IP로 `socket.create_connection((validated_ip, port))`을 직접 열고, TLS는 원래 hostname을 `server_hostname`으로 사용해 SNI와 인증서를 검증하며, HTTP `Host`도 원래 hostname으로 보낸다. 연결 과정에서 일반 URL client의 두 번째 DNS 조회를 허용하지 않는다. 연결 실패 시 다른 IP를 사용하려면 그 IP도 같은 요청에서 이미 검증된 목록에 있어야 한다.

**Test first:** redirect, 검증 후 DNS 값이 바뀌는 rebinding fixture, 검증 IP와 실제 peer 불일치, TLS hostname 불일치, oversized header/body, 압축비, timeout, depth, page/row 상한, 승인되지 않은 endpoint를 거부한다.

**Run:**

```bash
python3 -m unittest scripts.tests.test_data_atlas_http_transport scripts.tests.test_data_atlas_collect -v
```

모든 운영 collector는 dispatcher의 동일한 CLI를 구현한다.

```bash
python3 -m scripts.data_atlas.collect \
  --service <company-employment|certifications|apartments|support-programs|medical-costs> \
  --mode live \
  --source-registry data/data-atlas/sources.json \
  --dataset-version "$DATASET_VERSION" \
  --raw-root "$RUN_ROOT/raw" \
  --candidate "$RUN_ROOT/candidate" \
  --receipt "$RUN_ROOT/collection-receipt.json"
```

dispatcher는 registry의 `credentialEnv` 이름만 허용하고 secret 값을 receipt·raw metadata·argv에 쓰지 않는다. pagination 종료 조건, 원천 총건수와 실제 수집건수, raw payload SHA-256, 시작·종료 시각, 실패 페이지를 collection receipt에 기록한다. fixture mode와 live mode는 동일 normalizer를 호출한다.

각 서비스 collector 작업은 완료 조건으로 `collect.py`의 명시적 adapter map에 service를 등록하고 `scripts/tests/test_data_atlas_collect_<service>.py`를 추가한다. 테스트는 mock `PinnedHTTPSConnection`과 mock credential environment를 사용해 아래 실제 CLI 형태의 `--mode live`를 실행하고 endpoint 선택, pagination closure, raw snapshot, candidate, 공통 collection receipt까지 검증한다. fixture 단위 테스트만 통과해서는 collector 작업을 완료로 간주하지 않는다.

**Commit:** `feat: bound data atlas source transport`

### Task 8: artifact verifier와 browser reader

**Files:**
- Create: `scripts/verify-data-atlas-artifacts.mjs`
- Create: `scripts/verify-data-atlas-artifacts.test.mjs`
- Create: `scripts/fixtures/data-atlas-artifacts/`
- Create: `community-app/src/dataAtlas/artifactClient.ts`
- Create: `community-app/src/dataAtlas/artifactClient.test.ts`

**Test first:** exact file set, SHA-256, byte/record count, schema SHA, source decision pin, `pages[]`의 record/html hash, current/previous URL·datasetVersion·manifest digest, pointer 1회 재조회, previous fallback, unknown major fail-closed를 검사한다.

**Run:**

```bash
node --test scripts/verify-data-atlas-artifacts.test.mjs
npm --prefix community-app run test -- --run src/dataAtlas/artifactClient.test.ts
```

**Commit:** `feat: verify immutable data atlas artifacts`

### Task 9: candidate publisher와 pointer writer

**Files:**
- Create: `scripts/data-atlas-decision-set.mjs`
- Create: `scripts/data-atlas-decision-set.test.mjs`
- Create: `scripts/publish-data-atlas-artifact.mjs`
- Create: `scripts/publish-data-atlas-artifact.test.mjs`
- Create: `scripts/fixtures/data-atlas-publisher/`
- Modify: `.gitignore` only if generated external candidate paths require it

**Command:**

```bash
node scripts/publish-data-atlas-artifact.mjs \
  --candidate "$TMPDIR/data-atlas-candidates/<service>/<datasetVersion>" \
  --public-root community-app/public/data-artifacts \
  --source-registry data/data-atlas/sources.json \
  --decision-set "$TMPDIR/data-atlas-decision-sets/<service>.json" \
  --receipt-out "$TMPDIR/data-atlas-receipts/<service>-<datasetVersion>.json"
```

`decision-set`은 candidate가 선언한 모든 source와 정확히 같은 집합의 `{sourceId, decisionPath, decisionSha256}`를 가진다. 누락·추가·중복 source를 모두 거부하고 각 decision bytes를 독립 pin으로 다시 연다.

각 서비스는 publish 직전에 다음 형식으로 외부 decision들을 묶는다. `--entry`는 source 수만큼 반복하고 출력 파일에는 decision 내용이 아니라 path와 pin만 둔다.

```bash
node scripts/data-atlas-decision-set.mjs \
  --service <service> \
  --entry <source-id>="$DATA_ATLAS_REVIEW_ROOT/decisions/<source-id>.json":<sha256> \
  --output "$TMPDIR/data-atlas-decision-sets/<service>.json"
```

**Test first:** candidate verify receipt → 모든 source decision 검증 → immutable version install → current/previous pointer 생성 → 최근 3개 보존 순서를 검사한다. existing version byte 변경, symlink, unapproved source, missing page receipt, current 갱신 중 실패를 거부한다. current pointer는 모든 파일 설치가 끝난 뒤 마지막에 temp+rename으로 쓴다.

**Run:**

```bash
node --test scripts/data-atlas-decision-set.test.mjs scripts/publish-data-atlas-artifact.test.mjs scripts/verify-data-atlas-artifacts.test.mjs
npm --prefix community-app run test -- --run src/dataAtlas/contracts.test.ts
```

**Commit:** `feat: publish versioned data atlas artifacts`

### Task 10: 정적 상세 installer와 sitemap consumer

**Files:**
- Create: `scripts/install-data-atlas-pages.mjs`
- Create: `scripts/install-data-atlas-pages.test.mjs`
- Modify: `scripts/build-site.sh`
- Modify: `scripts/build-definition.test.mjs`

**Test first:** active manifest의 `pages[]`만 immutable artifact에서 `_site/data/<route>/index.html`로 설치하고 datasetVersion·record SHA·HTML SHA를 검증한다. `available + in_scope + approved` 페이지만 sitemap에 추가한다. 경로 충돌·escape·누락 페이지는 해당 service 설치를 실패시킨다. Installer의 transaction 단위는 service 하나이며, 실패한 service가 만든 페이지와 sitemap 변경만 rollback한다. 앞서 commit된 service는 invocation 전체 rollback 대상이 아니므로 그대로 유지한다.

**Run:**

```bash
node --test scripts/install-data-atlas-pages.test.mjs scripts/build-definition.test.mjs
```

**Commit:** `build: install active data atlas detail pages`

### 모든 서비스의 publish 완료 절차

Task 13c, 16c, 19d, 22c, 25c는 다음 세 명령을 실제 서비스명·datasetVersion으로 실행해야 완료된다.

```bash
node scripts/data-atlas-decision-set.mjs --service "$SERVICE" \
  --entry <source-id-1>="$DATA_ATLAS_REVIEW_ROOT/decisions/<source-id-1>.json":<pin-1> \
  --entry <source-id-N>="$DATA_ATLAS_REVIEW_ROOT/decisions/<source-id-N>.json":<pin-N> \
  --output "$TMPDIR/data-atlas-decision-sets/$SERVICE.json"

node scripts/publish-data-atlas-artifact.mjs \
  --candidate "$TMPDIR/data-atlas-candidates/$SERVICE/$DATASET_VERSION" \
  --public-root community-app/public/data-artifacts \
  --source-registry data/data-atlas/sources.json \
  --decision-set "$TMPDIR/data-atlas-decision-sets/$SERVICE.json" \
  --receipt-out "$TMPDIR/data-atlas-receipts/$SERVICE-$DATASET_VERSION.json"

node scripts/verify-data-atlas-artifacts.mjs \
  --service-root "$(pwd)/community-app/public/data-artifacts/$SERVICE" \
  --decision-set "$TMPDIR/data-atlas-decision-sets/$SERVICE.json" \
  --source-registry data/data-atlas/sources.json
```

마지막 verifier는 active current/previous datasetVersion, URL, manifest SHA-256과 각 retained candidate의 완전한 immutable inventory를 다시 계산한다. current는 명시적으로 전달한 외부 decision-set과 source registry를 사용해 raw decision pin·source exact equality·seal·permission까지 현재 authority를 재검증하고, prior decision-set을 입력받지 않는 previous는 구조적 무결성만 검증한다. 세 명령 중 하나라도 실패하면 UI 활성화 작업으로 진행하지 않는다.

## Phase B. 기업·복지

### Task 11: OpenDART source draft와 독립 decision

**Files:**
- Create: `data/data-atlas/source-reviews/opendart-employees.request.json`
- Create: `data/data-atlas/source-reviews/opendart-employees.md`
- Modify after seal only: `data/data-atlas/sources.json`

공식 endpoint·인증·쿼터·정정 보고서·재배포 권리를 조사하고 Task 6 workflow를 실행한다. decision이 불명확하거나 키가 없으면 `research`로 커밋하고 다음 작업을 차단한다.

**Verify:** `node scripts/verify-data-atlas-sources.mjs data/data-atlas/sources.json`

**Commit:** 승인 시 `docs: seal opendart employee source review`, 미승인 시 `docs: record blocked opendart source review`.

### Task 12: OpenDART golden fixture와 identity ledger

**Files:**
- Create: `scripts/fixtures/data-atlas/opendart/*.json`
- Create: `data/data-atlas/company-identity-ledger.json`
- Create: `scripts/data_atlas/company_identity.py`
- Create: `scripts/tests/test_data_atlas_company_identity.py`

**Test first:** 강한 공식 식별자만 자동 연결, 이름 매칭은 review candidate, alias 보존, 충돌 quarantine, canonical `KR-BIZ-*` 영속성을 검사한다.

**Run:** Generate only to a new candidate pathname; the compiler never updates the tracked ledger or any existing path. The successful `linkat` is a non-authoritative review-candidate commit, and Task 9 owns later reviewed immutable publication.

```bash
python3 -m unittest scripts.tests.test_data_atlas_company_identity -v
candidate_dir=$(mktemp -d "$TMPDIR/data-atlas-identity.XXXXXX")
previous_ledger=data/data-atlas/company-identity-ledger.json
previous_ledger_sha256=$(sha256sum "$previous_ledger" | cut -d ' ' -f1)
python3 scripts/data_atlas/company_identity.py \
  --benefit-companies scripts/fixtures/data-atlas/opendart/synthetic-benefit-companies.json \
  --opendart-companies scripts/fixtures/data-atlas/opendart/synthetic-opendart-companies.json \
  --previous-ledger "$previous_ledger" \
  --previous-ledger-sha256 "$previous_ledger_sha256" \
  --output "$candidate_dir/company-identity-ledger.candidate.json"
```

**Commit:** `refactor: publish identity ledgers as candidates`.

### Task 13a: 직원 collector와 pre-render normalizer

**Files:**
- Create: `scripts/data_atlas/opendart_employees.py`
- Create: `scripts/tests/test_data_atlas_opendart_employees.py`
- Modify: `scripts/data_atlas/collect.py`
- Create: `scripts/tests/test_data_atlas_collect_company_employment.py`

Task 12 ledger를 입력으로 받아 source-key raw projection을 canonical company record로 결합한다. 정정 lineage, 성별·사업부문 중복 방지, 단위, 값 상태를 검증한다. 선택적인 이전 `company-employment` shard는 독립 lower-hex SHA-256 pin과 항상 쌍으로 받고, pin을 constant-time으로 확인한 뒤 Task 5 `shard-v1` 및 모든 `company-employment-v1` record를 strict 검증한다. lineage key는 정확히 `(companyId, reportType, reportPeriodStart, reportPeriodEnd)`이며 숫자 report id 순서로 predecessor를 추정하지 않는다. 이 단계의 compiled/pre-render candidate inventory는 정확히 record shard, shard에 결합된 search index, 검증된 service schema, private `compilation/lineage-receipt.json`의 4개 파일이다. Private receipt는 경로나 시각 없이 이전 shard digest/datasetVersion과 current datasetVersion 및 record별 direct lineage pair를 보존한다. Collection receipt는 수집 권한과 정확한 intermediate inventory를 기록하지만 artifact verifier receipt가 아니다. Task 13a는 `manifest.json`, `verification/*`, `candidate-v1.json`, `source-decision-set.json`을 내부나 sibling 경로에 만들지 않으며 Task 8 verifier를 실행하지 않는다.

Fixture wrapper의 strict `observedAt` 날짜가 datasetVersion이다. 아래 standalone 예시는 Task 12의 tracked synthetic ledger를 독립적으로 SHA-256 pin하고, 명시적 synthetic 승인을 요구하며, 부재한 TMP output에만 기록한다.

**Run:**

```bash
python3 -m unittest scripts.tests.test_data_atlas_opendart_employees -v
python3 -m unittest scripts.tests.test_data_atlas_collect_company_employment -v
identity_ledger="scripts/fixtures/data-atlas/opendart/synthetic-previous-ledger.json"
identity_ledger_sha256="$(sha256sum "$identity_ledger" | cut -d ' ' -f 1)"
previous_shard="scripts/fixtures/data-atlas/opendart/previous/synthetic-previous-employment-shard.json"
previous_shard_sha256="$(sha256sum "$previous_shard" | cut -d ' ' -f 1)"
output="$TMPDIR/data-atlas-candidates/company-employment/2026-12-05"
install -d -m 0700 "$(dirname "$output")"
test ! -e "$output"
python3 scripts/data_atlas/opendart_employees.py \
  --fixture scripts/fixtures/data-atlas/opendart/employees-response-linked.json \
  --identity-ledger "$identity_ledger" \
  --identity-ledger-sha256 "$identity_ledger_sha256" \
  --previous-employment-shard "$previous_shard" \
  --previous-employment-shard-sha256 "$previous_shard_sha256" \
  --output "$output" \
  --accept-synthetic-input
```

**Commit:** `feat: preserve employment correction lineage`

### Task 13b: 기업 상세 renderer와 artifact finalizer

**Files:** `scripts/renderers/company_employment.mjs`, corresponding Node test.

Task 13a의 exact 4-file pre-render inventory를 소비해 기업별 HTML을 생성하고 h1·핵심값·기준일·출처·범위·record/html SHA를 검사한다. `compilation/lineage-receipt.json`의 exact schema와 shard lineage equality를 재검증하고 private receipt bytes를 변경 없이 유지하되 public manifest inventory와 배포 경로에서는 제외한다. 모든 page bytes와 `pages[]` totals가 확정된 뒤에만 final `manifest.json`과 `verification/receipt.json`을 생성한다. Task 13b도 source decision set이나 candidate descriptor를 만들지 않고 publish하지 않는다.

**Run:** renderer/finalizer test only; Task 8 final artifact verification is deferred until Task 13c has supplied the external decision set and sibling descriptor.

**Commit:** `feat: render and finalize company employment details`

### Task 13c: 기업 근무 artifact decision, descriptor, verify, publish

OpenDART external `source-decision-set.json`을 먼저 만들고 그 exact digest를 사용해 final artifact의 sibling `<candidate-parent>/candidate-v1.json`을 만든다. 그 descriptor는 Task 13b의 final manifest와 verifier receipt뿐 아니라 private `compilation/lineage-receipt.json`의 exact path/digest도 `files[]`에 pin한다. Task 8 verifier는 이 한 private compiler receipt가 public manifest에는 없고 배포 대상에서도 제외되는 것을 명시적으로 검증하도록 확장한 뒤 실행한다. 그 뒤에만 Task 9 publisher를 실행하고 `community-app/public/data-artifacts/company-employment/active.json`의 current/previous datasetVersion과 manifest SHA를 재확인한다. Individual decision digest를 decision-set digest로 대체하지 않는다.

**Commit:** `data: publish company employment artifact`

### Task 14: 기업 상세 UI

**Files:**
- Create: `community-app/src/dataAtlas/companyEmploymentClient.ts`
- Create: `community-app/src/dataAtlas/companyEmploymentClient.test.ts`
- Create: `community-app/src/components/benefits/CompanyEmploymentPanel.tsx`
- Create: `community-app/src/components/benefits/CompanyEmploymentPanel.test.tsx`
- Modify: `community-app/src/pages/BenefitDirectoryCompanyPage.tsx`
- Modify: `community-app/src/styles.css`

**Test first:** 값 상태, 공시 기준일, 개인 연봉·초봉 아님, out-of-scope, stale/expired, 복지 repository와 직원 artifact 오류 격리를 검사한다.

**Run:**

```bash
npm --prefix community-app run test -- --run src/dataAtlas/companyEmploymentClient.test.ts src/components/benefits/CompanyEmploymentPanel.test.tsx src/pages/BenefitDirectoryCompanyPage.test.tsx
```

**Commit:** `feat: show verified company employment data`

## Phase C. 국가기술자격

### Task 15: 국가기술자격 source review

종목·일정·수수료·통계를 source별로 Task 6 workflow로 검토한다. 국가전문자격·과정평가형은 제외한다.

**Files:** `data/data-atlas/source-reviews/hrdkorea-*.request.json`, `data/data-atlas/source-reviews/hrdkorea-certifications.md`, `data/data-atlas/sources.json`.

**Commit:** 승인 상태에 맞춰 `docs: seal ...` 또는 `docs: record blocked ...`.

### Task 16a: 자격 golden fixture와 collector

**Files:**
- Create: `scripts/fixtures/data-atlas/certifications/`
- Create: `scripts/data_atlas/certifications.py`
- Create: `scripts/tests/test_data_atlas_certifications.py`
- Modify: `scripts/data_atlas/collect.py`
- Create: `scripts/tests/test_data_atlas_collect_certifications.py`

필기·실기·면접, 연도·회차, source/partition freshness, 합격률 분모 0을 검사한다.

**Run:**

```bash
python3 -m unittest scripts.tests.test_data_atlas_certifications -v
python3 -m unittest scripts.tests.test_data_atlas_collect_certifications -v
python3 scripts/data_atlas/certifications.py --fixture-root scripts/fixtures/data-atlas/certifications --output "$TMPDIR/data-atlas-candidates/certifications/fixture-v1"
```

**Commit:** `feat: compile certification artifacts`

### Task 16b: 자격 상세 renderer

`scripts/renderers/certification.mjs`와 테스트를 만들고 상세 HTML·page receipt를 candidate에 추가한다.

**Commit:** `feat: render certification details`

### Task 16c: 자격 artifact publish

종목·일정·수수료·통계의 모든 source decision을 decision-set으로 묶고 publisher를 실행한다. pointer verifier 통과 후에만 Task 17에서 서비스를 활성화한다.

**Commit:** `data: publish certification artifact`

### Task 17: 자격 목록 UI

**Files:** `community-app/data-root/certifications/index.html`, `community-app/src/pages/CertificationsPage.tsx`, corresponding tests/client, `community-app/vite.config.ts`, `services.ts`.

검색, 일정 freshness, 공식 링크, 합격률 한계를 TDD로 구현한다.

**Run:**

```bash
npm --prefix community-app run test -- --run src/dataAtlas/certificationsClient.test.ts src/pages/CertificationsPage.test.tsx
npm --prefix community-app run build
```

**Commit:** `feat: publish certification atlas`

## Phase D. 아파트 관리비

### Task 18: K-apt source reviews

기본정보·공용관리비·개별사용료·장기수선충당금 각각 Task 6 workflow를 실행한다. 어느 하나라도 결합에 필수인데 승인되지 않으면 service는 준비 중으로 유지한다.

**Files:** `data/data-atlas/source-reviews/kapt-*.request.json`, review 문서, `sources.json`.

### Task 19a: 아파트 golden fixture와 collector

**Files:**
- Create: `scripts/fixtures/data-atlas/apartments/`
- Create: `scripts/data_atlas/apartments.py`
- Create: `scripts/tests/test_data_atlas_apartments.py`
- Modify: `scripts/data_atlas/collect.py`
- Create: `scripts/tests/test_data_atlas_collect_apartments.py`

총액/면적당 금액, missing/zero, source coverage, identity, 월별 freshness를 검사한다.

**Run:** `python3 -m unittest scripts.tests.test_data_atlas_apartments scripts.tests.test_data_atlas_collect_apartments -v` 후 fixture candidate를 생성한다. 두 번째 test는 공통 live CLI의 mock transport 통합 경로다.

**Commit:** `feat: compile apartment management costs`

### Task 19b: 아파트 cohort compiler

`scripts/data_atlas/apartment_cohorts.py`와 테스트를 만들고 조건 일치, 최소 표본 10개, invalid 제외, 알고리즘 버전 provenance를 검사한다.

**Commit:** `feat: derive comparable apartment cohorts`

### Task 19c: 아파트 상세 renderer

`scripts/renderers/apartment.mjs`와 테스트를 만들고 상세 HTML과 page receipt를 candidate에 추가한다.

**Commit:** `feat: render apartment cost details`

### Task 19d: 아파트 artifact publish

기본정보·공용관리비·개별사용료·장기수선충당금 전체 source decision-set으로 publisher를 실행하고 pointer를 검증한다.

**Commit:** `data: publish apartment cost artifact`

### Task 20: 아파트 목록 UI

`community-app/data-root/apartments/index.html`, client/page/tests, Vite input, service 상태를 구현한다. 비교 조건·표본 수를 항상 표시한다.

**Run:** focused Vitest와 `npm --prefix community-app run build`.

**Commit:** `feat: publish apartment cost atlas`

## Phase E. 지원사업

### Task 21: 기업마당 독립 권리 review

원문 재게시, 정규화, 태그, 요약, 상태 계산을 각각 decision한다. 변경금지 해석이 불명확하면 링크와 변경 없는 최소 메타데이터만 승인한다.

**Files:** source request/review/registry.

### Task 22a: 지원사업 collector와 normalizer

**Files:** `scripts/fixtures/data-atlas/support-programs/`, `scripts/data_atlas/support_programs.py`, `scripts/tests/test_data_atlas_support_programs.py`, `scripts/tests/test_data_atlas_collect_support_programs.py`; modify `scripts/data_atlas/collect.py`.

공식/파생 필드 분리, 수정 lineage, 기간 종료, 조기 마감 추정 금지, 36h/72h freshness를 검사한다.

**Run:** `python3 -m unittest scripts.tests.test_data_atlas_support_programs scripts.tests.test_data_atlas_collect_support_programs -v` → fixture candidate. 두 번째 test는 공통 live CLI의 mock transport 통합 경로다.

**Commit:** `feat: compile rights-aware support programs`

### Task 22b: 지원사업 상세 renderer

`scripts/renderers/support_program.mjs`와 테스트를 만들고 원문/파생 영역, 상세 HTML과 page receipt를 생성한다.

**Commit:** `feat: render support program details`

### Task 22c: 지원사업 artifact publish

기업마당 관련 전체 source decision-set으로 publisher를 실행하고 pointer를 검증한다.

**Commit:** `data: publish support program artifact`

### Task 23: 지원사업 목록 UI

목록 shell, client/page/tests, Vite input을 구현한다. 공식 원문과 파생 태그를 시각적으로 분리하고 자격 판정이 아님을 고정한다.

**Commit:** `feat: publish support program atlas`

## Phase F. 병원 비급여

### Task 24: HIRA 독립 source review

공개 기관 범위, 금액 의미, 적용기간, provider identifier, 재배포 권리를 Task 6 workflow로 승인한다.

### Task 25a: 비급여 collector와 normalizer

`scripts/fixtures/data-atlas/medical-costs/`, `scripts/data_atlas/medical_costs.py`, `scripts/tests/test_data_atlas_medical_costs.py`, `scripts/tests/test_data_atlas_collect_medical_costs.py`를 만들고 `scripts/data_atlas/collect.py`에 adapter를 등록한다. 표준 코드·조건 비교, 겹치는 기간 quarantine, 신고값/파생 통계 분리, prefix shard와 공통 live CLI mock 통합 경로를 검사한다.

**Commit:** `feat: compile comparable medical costs`

### Task 25b: 비급여 item/provider 상세 renderer

item/provider renderer와 Node tests를 만들고 두 상세 유형의 HTML·page receipt를 candidate에 추가한다.

**Commit:** `feat: render medical cost details`

### Task 25c: 비급여 artifact publish

HIRA 관련 전체 source decision-set으로 publisher를 실행하고 pointer를 검증한다.

**Commit:** `data: publish medical cost artifact`

### Task 26a: 비급여 UI와 분석 비수집 adapter

**Files:**
- Create: `community-app/data-root/medical-costs/index.html`
- Create: client/page/tests and `privateAnalytics.ts` tests
- Modify: `community-app/vite.config.ts`, `services.ts`, `_pages/privacy.md`


GA/AdSense 적용 여부를 명시적으로 정한다. 비급여 화면은 query·검색어·지역·provider/item ID의 외부 전송을 금지한다.

**Run:**

```bash
npm --prefix community-app run test -- --run src/dataAtlas/medicalCostsClient.test.ts src/dataAtlas/privateAnalytics.test.ts src/pages/MedicalCostsPage.test.tsx
```

**Commit:** `feat: publish privacy-safe medical cost atlas`

### Task 26b: 비급여 browser privacy harness

**Files:** `scripts/check-data-atlas-privacy-browser.mjs`와 Node test.

harness는 `--base-url`, 반복 가능한 `--allowed-request-host`, test query/region/provider/item 값을 받고 모든 request URL·body·selected headers를 캡처한다. 허용 host는 local artifact host, `fonts.googleapis.com`, `fonts.gstatic.com`뿐이며 test 값이 어떤 외부 요청에도 있으면 실패한다. 프로세스 종료 전에 pending request가 없음을 확인한다.

**Commit:** `test: verify medical search privacy boundary`

## Phase G. 운영·SEO·release

### Task 27: scheduled collectors와 retention runbook

**Files:**
- Create: `.github/workflows/data-atlas-collect.yml`
- Create: `docs/runbooks/data-atlas-operations.md`
- Create: `scripts/prune-data-atlas-versions.mjs`
- Create: tests for workflow definition and pruning

workflow는 pre-render collector candidate, collection receipt, sanitized status만 repository-access Actions artifact로 남기며 repository 또는 Pages에 자동 write/deploy하지 않는다. 이 public repository의 Actions artifact는 owner-private custody가 아니다. raw provider response는 ephemeral runner workspace에만 두고 업로드하지 않으며, 승인된 external owner-private custody integration이 생기기 전에는 durable retention을 금지한다. 공개 승격은 publisher를 별도 승인해 실행한다. 비밀은 collection step에서 source별 최소 API key만 사용한다.

schedule events는 future wiring을 위한 inert placeholder이며 live collection을 실행하지 않는다. manual `readiness_approved` 입력도 adapter의 code preflight를 우회하지 못한다. 현재 certifications와 apartments는 credential/provider-schema/transport/population-closure evidence 및 code-level adapter readiness가 없어 blocked이며 operationally runnable하지 않다. `company-employment`는 private identity-ledger provisioning 전까지 workflow target에서 제외하고, `support-programs`와 `medical-costs`도 adapter가 없어 제외한다.

정확히 3회의 attempt는 서로 격리된 아래 경로를 사용한다.

- `$RUN_ROOT/attempts/N/run/raw/$SERVICE/` — ephemeral, upload 금지
- `$RUN_ROOT/attempts/N/candidates/$DATASET_VERSION/` — candidate upload 대상
- `$RUN_ROOT/attempts/N/run/collection-receipt.json` — receipt upload 대상
- `$RUN_ROOT/run-status.json` — sanitized status upload 대상

각 attempt는 production collector CLI에 registry digest와 output parent를 명시한다.

```bash
python3 -m scripts.data_atlas.collect \
  --service "$SERVICE" --mode live \
  --source-registry data/data-atlas/sources.json \
  --source-registry-sha256 "$SOURCE_REGISTRY_SHA256" \
  --dataset-version "$DATASET_VERSION" \
  --raw-root "$RUN_ROOT/attempts/$N/run/raw" \
  --candidate "$RUN_ROOT/attempts/$N/candidates/$DATASET_VERSION" \
  --output-parent "$RUN_ROOT/attempts/$N/candidates" \
  --receipt "$RUN_ROOT/attempts/$N/run/collection-receipt.json"
```

collector 내부에서 service adapter의 `verify_staged_candidate`가 staged candidate를 raw/candidate/receipt commit 전에 검증한다. collector exit 0이 collection-candidate verification boundary다. 이 pre-render candidate에는 candidate-v1/finalization authority가 없으므로 final artifact verifier를 실행하지 않는다. workflow upload는 candidate/receipt/status only이며 raw를 포함하지 않는다.

public retention은 directory 이름의 lexical order가 아니라 각 immutable version의 production `manifest.json`에 있는 `generatedAt` chronology를 사용하고, 동률은 `datasetVersion`으로 결정한다. 모든 version의 manifest는 production schema와 service/version/path binding을 통과해야 하며 하나라도 missing/malformed이면 삭제 전에 fail closed한다. 그 순서의 latest three와 active pointer의 `current`/`previous`를 보존하고, dry-run 검토 후에만 `--apply`한다.

**Commit:** `ops: add data atlas collection runbook`

### Task 28: canonical·SEO·sitemap gate

**Files:**
- Create: `scripts/verify-data-atlas-seo.mjs` and tests
- Modify: `scripts/verify-seo-artifact.mjs` and tests
- Modify: `community-app/benefits-root/index.html`
- Modify: `community-app/benefits-root/company/index.html`

두 benefits shell 모두 `https://www.breadlab.ai` canonical을 사용한다. 상세 HTML h1·핵심값·기준일·출처·범위, page receipt binding, query/auth noindex, sitemap 조건, HTML escaping을 검사한다.

**Commit:** `feat: gate indexable data atlas pages`

### Task 29: release gate 연결

**Files:** `scripts/release-gate.mjs`, `scripts/release-gate.test.mjs`, `scripts/verify-data-atlas-performance.mjs`, `scripts/verify-data-atlas-performance.test.mjs`, `community-app/package.json`.

검증 순서는 source decisions → immutable artifacts/pointers → active pages → SEO → privacy → gzip/heap/latency → secret scan → 기존 gate다. 기존 Supabase/Benefit gate를 약화하지 않는다. pointer 갱신은 release gate가 아니라 Task 9 publisher만 수행한다.

release gate에 `--site-root <absolute-final-artifact>`를 추가한다. path는 존재하는 일반 directory, repository 밖, symlink 없음, single resolved root 조건을 검증한다. Data Atlas 검증은 이 경로의 바이트만 읽으며 내부에서 별도의 더 오래된 `_site`를 재사용하지 않는다.

**Run:**

```bash
node --test scripts/release-gate.test.mjs scripts/verify-data-atlas-performance.test.mjs
```

**Commit:** `feat: gate data atlas release artifacts`

### Task 30: 최종 검증

1. `npm --prefix community-app run check`
2. `npm --prefix community-app run build`
3. `python3 -m unittest discover -s scripts/tests -p 'test_data_atlas_*.py' -v`
4. `node --test scripts/*data-atlas*.test.mjs scripts/renderers/*.test.mjs scripts/build-definition.test.mjs scripts/verify-site.test.mjs scripts/verify-seo-artifact.test.mjs`
5. `scripts/build-site-docker.sh "$TMPDIR/data-atlas-site"`로 Docker/Jekyll artifact 하나를 생성한다.
6. 같은 artifact에서 route, duplicate absence, source registry 비노출, manifest/hash/page receipt, canonical/noindex, secret, size를 검증한다. 이어서 통합 release gate를 실제 실행하고 exit 0과 외부 evidence의 HEAD·site root digest 일치를 확인한다.

```bash
node scripts/release-gate.mjs \
  --mode local \
  --site-root "$TMPDIR/data-atlas-site" \
  --evidence "$TMPDIR/data-atlas-release-gate-evidence.json"
```

Expected: exit 0. evidence는 final HEAD, final artifact root SHA-256 inventory, 각 service pointer/manifest/page receipt, SEO/privacy/performance/secret 단계 결과를 포함한다.
7. 명시적 결과 화면 검증이므로 아래 명령으로 최종 `_site`와 동일한 Docker output만 서비스한다. privacy harness가 종료되면 같은 서버를 Lightpanda 데스크톱·모바일 확인에 재사용하고 반드시 종료한다.

```bash
python3 -m http.server 4173 --bind 127.0.0.1 --directory "$TMPDIR/data-atlas-site" \
  >"$TMPDIR/data-atlas-http.log" 2>&1 &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true; wait "$server_pid" 2>/dev/null || true' EXIT

node scripts/check-data-atlas-privacy-browser.mjs \
  --base-url http://127.0.0.1:4173 \
  --allowed-request-host 127.0.0.1:4173 \
  --allowed-request-host fonts.googleapis.com \
  --allowed-request-host fonts.gstatic.com \
  --query __atlas_private_query__ \
  --region __atlas_private_region__ \
  --provider-id __atlas_private_provider__ \
  --item-id __atlas_private_item__

kill "$server_pid"
wait "$server_pid" 2>/dev/null || true
trap - EXIT
```

Lightpanda 검증은 hub, 각 목록·상세, benefits deep link, query/hash redirect를 확인한다. privacy harness는 허용되지 않은 host, test 값 노출, 종료 시 pending request가 있으면 non-zero로 끝난다.
8. 설계 준수, 데이터 의미·권리, 코드 품질·보안 독립 리뷰에서 Critical/Important 0건을 만든다.
9. 최종 수정 커밋 후 HEAD를 고정하고 동일 HEAD로 전체 검증을 다시 실행한다. evidence는 repository 밖에 기록한다.

## 완료 보고

- implemented / verified / blocked를 서비스별로 분리
- approved source와 decision pin
- datasetVersion, sourceObservedAt, recordCount, manifest SHA-256
- route·test·typecheck·lint·build·Docker·browser·privacy 결과
- 성능 실측과 예산 판정
- API key·비밀·개인정보 scan 결과
- 커밋 목록
- push, PR, merge, deploy 여부를 각각 분리
