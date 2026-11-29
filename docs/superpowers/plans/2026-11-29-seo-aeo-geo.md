# Bread Lab SEO·AEO·GEO Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** 기존 URL과 사실관계를 보존하면서 전체 포스트 메타데이터, 저자 신뢰, 구조화 데이터, 주제 허브, 대표 글 구조, sitemap, IndexNow 운영 도구를 검증 가능하게 개선한다.

**Architecture:** Jekyll `_config.yml`과 `_data`를 사이트/저자 정보의 단일 출처로 사용하고, 공통 레이아웃과 include가 페이지 유형별 메타데이터 및 JSON-LD를 서버 렌더링한다. 기존 340개 포스트에는 defaults를 적용하고, 정보구조는 정적 가이드 페이지 5개와 블로그 인덱스로 보강한다. Node 내장 테스트와 최종 Jekyll artifact verifier가 source 계약과 생성 결과를 독립적으로 검사한다.

**Tech Stack:** Jekyll 4.4, Liquid, SCSS/CSS, Node.js 24 내장 test runner, stdlib 기반 IndexNow CLI, Docker 기반 정적 artifact 빌드·검증

---

### Task 1: SEO 계약 테스트와 감사 도구 RED

**Objective:** 구현 전 전체 검색 계약을 표현하는 실패 테스트를 만든다.

**Files:**
- Create: `scripts/seo-contract.test.mjs`
- Create: `scripts/audit-blog-seo.mjs`
- Test: `scripts/seo-contract.test.mjs`

**Step 1: Write failing tests**

테스트가 다음 source 계약을 검사하도록 작성한다.

- `_config.yml` 기본 author/publisher
- `_layouts/default.html`의 페이지 유형별 JSON-LD include
- `_layouts/post.html`의 byline, 조건부 수정일, author card, related guide
- About 저자·AI 역할·검수 원칙
- `/guides/` 5개 파일
- 대표 글 5개의 `## 핵심 답변`과 guide 링크
- 페이지네이션 sitemap 제외 설정
- IndexNow CLI 입력 검증 모듈

감사 도구는 포스트 수, description/category/tag/author/last_modified_at 누락 수를 JSON으로 출력하되 누락을 허위 보완하지 않는다.

**Step 2: Run test to verify failure**

Run: `node --test scripts/seo-contract.test.mjs`
Expected: FAIL because config, includes, hubs, representative sections and IndexNow tool are absent.

**Step 3: Commit RED tests**

```bash
git add scripts/seo-contract.test.mjs scripts/audit-blog-seo.mjs
git commit -m "test: define blog SEO contracts"
```

### Task 2: Site identity, author trust and JSON-LD

**Objective:** 모든 페이지가 단일 사이트/저자 엔터티를 사용하고 페이지 유형에 맞는 구조화 데이터를 렌더링한다.

**Files:**
- Modify: `_config.yml`
- Modify: `_data/settings.yml`
- Create: `_includes/structured-data.html`
- Modify: `_layouts/default.html`
- Modify: `_layouts/post.html`
- Modify: `_pages/about.md`
- Modify: `css/style.scss` or the owning SCSS partial discovered from the stylesheet entry
- Test: `scripts/seo-contract.test.mjs`

**Step 1: Implement minimal config and include**

- defaults에 post author를 설정한다.
- site author/publisher description/profile fields를 추가한다.
- Liquid `jsonify`를 사용해 user-controlled text를 안전하게 JSON으로 인코딩한다.
- 홈은 `WebSite`/`Organization`, About은 `ProfilePage`/`Person`, post는 `BlogPosting`/`BreadcrumbList`를 출력한다.
- `dateModified`는 `page.last_modified_at`이 있을 때만 출력한다.

**Step 2: Add visible trust UI**

글 제목 아래 byline, 한국어 날짜, category/tag, 조건부 최종 검토일을 렌더링한다. 글 하단에는 저자 카드와 About 링크를 추가한다. About에 사람/AI 역할과 정정·검수 원칙을 추가한다.

**Step 3: Run focused tests**

Run: `node --test scripts/seo-contract.test.mjs`
Expected: identity/structured-data/byline tests PASS; hubs/representative/IndexNow tests remain FAIL.

**Step 4: Commit**

```bash
git add _config.yml _data/settings.yml _includes/structured-data.html _layouts/default.html _layouts/post.html _pages/about.md css _sass
 git commit -m "feat: add trusted author and structured data"
```

### Task 3: Blog index and five topic hubs

**Objective:** 일반 블로그 목록을 명확한 전문 주제 탐색 구조로 바꾼다.

**Files:**
- Modify: `blog/index.html`
- Create: `_pages/guides.md`
- Create: `_pages/guide-ai-agent-operations.md`
- Create: `_pages/guide-development-infrastructure.md`
- Create: `_pages/guide-security-response.md`
- Create: `_pages/guide-work-benefits.md`
- Create: `_pages/guide-revenue-products.md`
- Modify: owning SCSS partial
- Test: `scripts/seo-contract.test.mjs`

**Step 1: Add hub test expectations**

각 route, title, description, canonical-compatible permalink와 핵심 섹션을 검사한다.

**Step 2: Verify RED**

Run: `node --test scripts/seo-contract.test.mjs`
Expected: FAIL on missing guide pages and old blog intro.

**Step 3: Implement hubs and index**

블로그 인덱스에 한국어 소개와 5개 허브 카드를 추가한다. 각 허브는 범위, 처음 읽을 글, 핵심 글, 최신 글, 관련 태그를 제공한다. 실제 존재하는 포스트 URL만 링크한다.

**Step 4: Verify GREEN for IA**

Run: `node --test scripts/seo-contract.test.mjs`
Expected: hub and blog-intro assertions PASS.

**Step 5: Commit**

```bash
git add blog/index.html _pages/guide*.md css _sass
git commit -m "feat: add focused blog topic hubs"
```

### Task 4: Five representative answer-first posts

**Objective:** 각 핵심 주제에서 한 글을 답변 엔진과 독자가 빠르게 이해할 수 있게 구조화한다.

**Files:**
- Modify: five selected `_posts/*.md` files
- Test: `scripts/seo-contract.test.mjs`

**Step 1: Select one existing high-quality post per hub**

선택 기준은 출처가 닫혀 있고 본문 결론이 명확하며 현재 route가 sitemap에 있는 글이다. 파일명과 URL을 테스트에 고정한다.

**Step 2: Add failing content assertions**

각 글에 `## 핵심 답변`, 범위/경계, 실행 항목, 해당 guide permalink가 있어야 한다.

**Step 3: Verify RED**

Run: `node --test scripts/seo-contract.test.mjs`
Expected: FAIL on missing answer-first sections.

**Step 4: Add minimal summaries without changing claims**

기존 본문과 출처 번호를 유지하고 이미 본문이 지지하는 결론만 요약한다. 새 수치나 외부 사실을 추가하지 않는다.

**Step 5: Verify and commit**

Run: `node --test scripts/seo-contract.test.mjs`
Expected: representative post assertions PASS.

```bash
git add _posts scripts/seo-contract.test.mjs
git commit -m "docs: add answer-first representative guides"
```

### Task 5: Sitemap pagination exclusion

**Objective:** 포스트와 허브는 유지하면서 `/blog/pageN/`을 sitemap에서 제외한다.

**Files:**
- Modify: `_config.yml`
- Modify: `scripts/verify-site.mjs`
- Modify: `scripts/verify-site.test.mjs`
- Test: `scripts/seo-contract.test.mjs`, `scripts/verify-site.test.mjs`

**Step 1: Write failing artifact verifier tests**

유효 sitemap fixture에는 guide와 post가 있고 pagination이 없다. pagination `<loc>`가 들어간 mutation은 실패해야 한다.

**Step 2: Verify RED**

Run: `node --test scripts/verify-site.test.mjs`
Expected: FAIL because verifier does not reject pagination URLs.

**Step 3: Implement narrow exclusion and verifier**

Jekyll defaults/plugin contract로 pagination의 `sitemap: false`를 적용하고 verifier가 최종 sitemap의 pagination URL을 거부하게 한다.

**Step 4: Verify GREEN**

Run: `node --test scripts/verify-site.test.mjs scripts/seo-contract.test.mjs`
Expected: PASS.

**Step 5: Commit**

```bash
git add _config.yml scripts/verify-site.mjs scripts/verify-site.test.mjs
git commit -m "feat: exclude pagination from sitemap"
```

### Task 6: Optional fail-closed IndexNow tool and operations guide

**Objective:** 키 없이 외부 요청하지 않고 명시적 URL만 안전하게 제출할 수 있는 운영 도구를 제공한다.

**Files:**
- Create: `scripts/indexnow.mjs`
- Create: `scripts/indexnow.test.mjs`
- Create: `docs/operations/search-discovery.md`
- Modify: `.github/workflows/verify.yml` only if a matching test section already exists; otherwise keep the tool manual

**Step 1: Write failing unit tests**

- canonical host 외 URL 거부
- HTTP, credential URL, fragments, duplicate/oversized list 거부 또는 정규화
- missing key/keyLocation 거부
- dry-run is network-free
- request payload has exact host/key/keyLocation/urlList

**Step 2: Verify RED**

Run: `node --test scripts/indexnow.test.mjs`
Expected: FAIL because module is absent.

**Step 3: Implement minimal stdlib CLI**

`fetch` 주입 경계를 둬 단위 테스트가 실제 네트워크를 호출하지 않게 한다. 기본 실행은 dry-run이 아니면 명시적 key와 exact host를 요구한다.

**Step 4: Write operations guide**

Search Console, Bing Webmaster Tools, Naver Search Advisor, IndexNow 설정과 측정 항목을 문서화한다. Google 일반 블로그 URL에 Indexing API를 사용하지 않는다고 명시한다.

**Step 5: Verify and commit**

Run: `node --test scripts/indexnow.test.mjs scripts/seo-contract.test.mjs`
Expected: PASS.

```bash
git add scripts/indexnow.mjs scripts/indexnow.test.mjs docs/operations/search-discovery.md
git commit -m "feat: add safe IndexNow submission tool"
```

### Task 7: Generated artifact SEO verifier

**Objective:** source assertions을 넘어 실제 Jekyll 결과에서 SEO 계약을 검증한다.

**Files:**
- Create: `scripts/verify-seo-artifact.mjs`
- Create: `scripts/verify-seo-artifact.test.mjs`
- Modify: `scripts/build-site.sh`
- Test: `scripts/verify-seo-artifact.test.mjs`, `scripts/build-definition.test.mjs`

**Step 1: Write RED fixtures**

검증기는 대표 post/About/home/5 hubs의 정확한 route를 열고 title, canonical, JSON-LD를 파싱한다. duplicate/invalid JSON-LD, canonical mismatch, fabricated `dateModified`, missing author, pagination sitemap mutation을 거부한다.

**Step 2: Verify RED**

Run: `node --test scripts/verify-seo-artifact.test.mjs`
Expected: FAIL because verifier is absent.

**Step 3: Implement bounded parser and build hook**

Node stdlib만 사용하고 exact files/byte bounds를 적용한다. `scripts/build-site.sh`에서 기존 `verify-site.mjs` 다음에 최종 `_site`을 검증한다. build-definition test도 이 호출을 요구하게 한다.

**Step 4: Verify GREEN**

Run: `node --test scripts/verify-seo-artifact.test.mjs scripts/build-definition.test.mjs`
Expected: PASS.

**Step 5: Commit**

```bash
git add scripts/verify-seo-artifact.mjs scripts/verify-seo-artifact.test.mjs scripts/build-site.sh scripts/build-definition.test.mjs
git commit -m "test: verify generated SEO artifact"
```

### Task 8: Full verification and final commit

**Objective:** 최신 HEAD의 전체 사이트 artifact와 회귀 테스트를 검증한다.

**Files:**
- Modify only defects found by verification

**Step 1: Run source audit**

Run: `node scripts/audit-blog-seo.mjs`
Expected: exact post/missing-field counts in JSON; no parser errors.

**Step 2: Run focused suites**

```bash
node --test scripts/seo-contract.test.mjs scripts/indexnow.test.mjs scripts/verify-seo-artifact.test.mjs scripts/verify-site.test.mjs scripts/build-definition.test.mjs
```
Expected: all tests pass.

**Step 3: Run repository tests/release gate appropriate to local mode**

Run the repository-defined local release command discovered from `scripts/release-gate.mjs` with evidence outside the repository. Do not weaken mandatory steps if environment prerequisites are missing; report the exact blocker.

**Step 4: Build final Docker artifact**

Use the checked-in Docker build/helper path with revision-derived timestamp. Export to the profile scratch directory, then run both `verify-site.mjs` and `verify-seo-artifact.mjs` against that exported artifact.

**Step 5: Inspect warnings and git state**

Run: `git diff --check && git status --short --branch`
Expected: no uncommitted implementation changes after final commit; branch only ahead of origin/master.

**Step 6: Commit verification fixes if any**

```bash
git add <owned paths>
git commit -m "fix: close SEO artifact verification gaps"
```

**Step 7: Report state separately**

Report test/build/artifact results, audit counts, commit SHA, and explicitly state push/PR/merge/deploy were not performed.
