# Nextick Service Pages Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Add `app: nextick` to the breadlab.ai menu and publish verified Nextick introduction, privacy, terms, and support pages.

**Architecture:** Keep Kkorinote unchanged and add an independent static Jekyll surface for Nextick: one layout, one footer include, one stylesheet, and four `_pages` documents. Extend the existing artifact verifier and its tests first so missing routes, metadata, product copy, and policy boundaries fail closed.

**Tech Stack:** Jekyll/Liquid, Markdown, CSS, Node.js built-in test runner, repository Docker build pipeline.

---

### Task 1: Freeze the Nextick route and menu contracts in failing tests

**Objective:** Make the existing site verifier tests fail specifically because Nextick is not yet implemented.

**Files:**
- Modify: `scripts/verify-site.test.mjs`
- Test: `scripts/verify-site.test.mjs`

**Step 1: Add the expected routes and fixture builder support**

Add a `nextickRoutes` contract with these exact tuples:

```js
const nextickRoutes = [
  ['nextick/index.html', 'Nextick', 'https://breadlab.ai/nextick/', '남이 만든 루틴을 고르고 날짜만 정하면, 필요한 순간에 알려드려요.'],
  ['nextick/privacy/index.html', 'Nextick 개인정보처리방침', 'https://breadlab.ai/nextick/privacy/', '개인정보의 국외 이전'],
  ['nextick/terms/index.html', 'Nextick 이용약관', 'https://breadlab.ai/nextick/terms/', 'Apple 표준 최종 사용자 사용권 계약'],
  ['nextick/support/index.html', 'Nextick 지원', 'https://breadlab.ai/nextick/support/', 'nextick.support@gmail.com'],
]
```

Extend the valid artifact fixture with Nextick HTML and `css/nextick.css`. Extend the source contracts with the four `_pages/nextick-*.md` files and the verified product/policy strings from the design.

Change the fixture menu contract so `app: nextick` follows `app: kkorinote` and carries `js-no-ajax`.

**Step 2: Add focused negative cases**

Add tests that reject:

- each missing Nextick route;
- stale title, canonical, or core copy;
- a missing `app: nextick` menu entry or wrong menu order;
- a policy page containing a forbidden script, private email, or placeholder;
- source documents missing iCloud, AdMob, alert limitation, or support-email contracts.

Use the existing Kkorinote helpers and assertions rather than introducing a second test harness.

**Step 3: Run the focused test and verify RED**

Run:

```bash
node --test scripts/verify-site.test.mjs
```

Expected: FAIL because the verifier does not yet require Nextick and the source documents/routes do not exist. The failure must be a Nextick contract failure, not a syntax or fixture error.

**Step 4: Commit the failing contract**

```bash
git add scripts/verify-site.test.mjs
git commit -m "test: define Nextick service page contracts"
```

### Task 2: Extend the production artifact verifier

**Objective:** Make `verify-site.mjs` enforce the same Nextick route, metadata, copy, and safety contracts as the tests.

**Files:**
- Modify: `scripts/verify-site.mjs`
- Test: `scripts/verify-site.test.mjs`

**Step 1: Add Nextick route checks**

Near the existing `kkorinoteChecks`, add a parallel `nextickChecks` inventory with the four route/title/core-copy tuples. For each route require:

```js
assertRequiredFile(relativePath)
assertContains(relativePath, `<title>${heading}</title>`)
assertContains(relativePath, canonicalUrl)
assertContains(relativePath, coreCopy)
```

Follow the existing verifier helpers and error-reporting format exactly.

**Step 2: Add menu and safety checks**

Require the generated index menu to contain the ordered sequence:

```html
app: kkorinote
app: nextick
```

Require `/nextick/` to use `js-no-ajax`. Apply the existing forbidden-script, private-email, placeholder, and source-contract checks to the four Nextick pages.

**Step 3: Run the focused test and verify the intended partial state**

Run:

```bash
node --test scripts/verify-site.test.mjs
```

Expected: verifier-unit cases pass, while any fixture intentionally representing missing Nextick content fails as asserted. Production source checks may still fail until Task 3 creates the pages.

**Step 4: Commit**

```bash
git add scripts/verify-site.mjs scripts/verify-site.test.mjs
git commit -m "test: verify Nextick service artifacts"
```

### Task 3: Add the Nextick shell, menu, styling, and introduction page

**Objective:** Publish a distinct, accessible Nextick product surface and expose it from the global menu.

**Files:**
- Create: `_layouts/nextick.html`
- Create: `_includes/nextick-footer.html`
- Create: `css/nextick.css`
- Create: `_pages/nextick-index.md`
- Modify: `_data/settings.yml:21-24`
- Test: `scripts/verify-site.test.mjs`

**Step 1: Add the global menu entry**

Insert immediately after Kkorinote:

```yml
    - title: "app: nextick"
      url: "/nextick/"
      no_ajax: true
```

**Step 2: Add the Nextick document shell**

Create `_layouts/nextick.html` using the Kkorinote shell structure but with:

```html
<html lang="ko">
<title>{{ page.title }}</title>
<meta name="description" content="{{ page.description }}">
<link rel="canonical" href="{{ page.canonical_url }}">
<link rel="stylesheet" href="/css/nextick.css">
<a class="wordmark" href="/nextick/">Nextick</a>
{% include nextick-footer.html %}
```

Do not include analytics, advertising, or application scripts in this static policy shell.

**Step 3: Add the common footer**

Create `_includes/nextick-footer.html` with copyright and these exact links:

```html
<a href="/nextick/privacy/">개인정보처리방침</a>
<a href="/nextick/terms/">이용약관</a>
<a href="/nextick/support/">지원</a>
```

Use `aria-label="Nextick 정책 및 지원"`.

**Step 4: Add the dedicated stylesheet**

Start from the proven Kkorinote responsive contract but use a calm blue palette. Preserve:

- `max-width: 720px`;
- desktop 24px/mobile 16px inline padding;
- `font-size: 17px` and `word-break: keep-all`;
- `overflow-wrap: anywhere`;
- table horizontal containment;
- visible `:focus-visible` outline;
- stacked mobile footer;
- `prefers-color-scheme: dark` variables.

**Step 5: Add the introduction page**

Create `_pages/nextick-index.md` with front matter:

```yml
layout: nextick
title: Nextick
permalink: /nextick/
canonical_url: https://breadlab.ai/nextick/
description: 미리 만든 루틴을 고르고 날짜만 정하면 iPhone과 Apple Watch로 필요한 순간을 알려주는 Nextick입니다.
```

Include the approved lead sentence, routine examples, date-based schedule generation, iPhone alerts, Apple Watch alerts/progress, completion/next-action view, device/iCloud storage boundary, and `개발 중 · 곧 출시`. Do not add a fake App Store button.

**Step 6: Run the focused tests**

Run:

```bash
node --test scripts/verify-site.test.mjs
```

Expected: all verifier tests that do not require the remaining three source documents pass; missing privacy/terms/support source contracts continue to fail for the expected reason.

**Step 7: Commit**

```bash
git add _data/settings.yml _layouts/nextick.html _includes/nextick-footer.html css/nextick.css _pages/nextick-index.md
git commit -m "feat: add Nextick introduction page"
```

### Task 4: Add privacy, terms, and support content

**Objective:** Publish product-accurate policies and troubleshooting guidance without claiming unimplemented purchases or server behavior.

**Files:**
- Create: `_pages/nextick-privacy.md`
- Create: `_pages/nextick-terms.md`
- Create: `_pages/nextick-support.md`
- Test: `scripts/verify-site.test.mjs`

**Step 1: Add privacy content**

Use title `Nextick 개인정보처리방침`, canonical `https://breadlab.ai/nextick/privacy/`, and the confirmed support email. Cover separately:

- routine/schedule/completion data in the device and personal iCloud;
- no operator-hosted recovery promise;
- Apple notification and iCloud platform processing;
- Google AdMob advertising data categories with links to Google policies;
- international transfer and regional consent controls;
- retention/deletion boundaries;
- no sensitive schedule content in support mail.

Use the implementation date as the effective date and identify 김준우 as the individual operator, matching the established Kkorinote policy convention.

**Step 2: Add terms content**

Use title `Nextick 이용약관`, canonical `https://breadlab.ai/nextick/terms/`, and include:

- scheduling/notification tool scope;
- no guarantee that alerts arrive;
- a separate check for important obligations;
- Focus mode, battery, network, and permission limitations;
- Apple account/iCloud storage and recovery limitations;
- advertising behavior;
- no invented subscription or IAP terms;
- Apple standard EULA link;
- links to privacy and support.

**Step 3: Add support content**

Use title `Nextick 지원`, canonical `https://breadlab.ai/nextick/support/`, and include ordered troubleshooting for:

- iPhone notifications;
- Apple Watch notification mirroring and watchOS state;
- iCloud account/sync/storage;
- start-date/target-date and timezone-driven schedule differences;
- advertising privacy settings;
- app data reset/deletion.

Require users to provide app version, iOS/watchOS version, and device model, but not personal schedule content or Apple account details. State a `2~3영업일` response target.

**Step 4: Run focused tests and verify GREEN**

Run:

```bash
node --test scripts/verify-site.test.mjs
```

Expected: PASS with zero failed tests.

**Step 5: Commit**

```bash
git add _pages/nextick-privacy.md _pages/nextick-terms.md _pages/nextick-support.md
git commit -m "feat: add Nextick policy and support pages"
```

### Task 5: Build and verify the exact static artifact

**Objective:** Prove the generated site contains the menu and all four Nextick pages while preserving Kkorinote.

**Files:**
- Verify: `_site/index.html`
- Verify: `_site/nextick/index.html`
- Verify: `_site/nextick/privacy/index.html`
- Verify: `_site/nextick/terms/index.html`
- Verify: `_site/nextick/support/index.html`
- Verify: `_site/kkorinote/index.html`

**Step 1: Run the repository test**

```bash
node --test scripts/verify-site.test.mjs
```

Expected: PASS.

**Step 2: Build the deployment artifact**

Run the pinned Docker build, writing only inside the profile workspace:

```bash
./scripts/build-site-docker.sh /home/bread/.hermes/profiles/conan/cache/scratch/nextick-site-artifact
```

Expected: exit 0 and a complete verified static artifact.

If Docker is unavailable, report the exact blocker and use `./scripts/build-site.sh` only if the pinned Ruby/Node prerequisites are present.

**Step 3: Re-run the production verifier against the artifact**

```bash
node scripts/verify-site.mjs /home/bread/.hermes/profiles/conan/cache/scratch/nextick-site-artifact
```

Expected: successful verification with no missing route, source, or asset errors.

**Step 4: Inspect generated contracts without starting a server**

Programmatically assert:

- `index.html` contains `app: kkorinote` before `app: nextick`;
- `app: nextick` points to `/nextick/` with `js-no-ajax`;
- every Nextick output has its exact title and canonical;
- introduction contains iPhone, Apple Watch, iCloud, and `개발 중 · 곧 출시`;
- policies contain `nextick.support@gmail.com` and no `developer.joon@gmail.com`;
- Kkorinote outputs remain present and pass their existing contracts.

**Step 5: Review the owned diff and commit any verification-only correction**

Run:

```bash
git diff --check
git status --short
git log --oneline origin/master..HEAD
```

Expected: only the design, plan, verifier, menu, Nextick layout/include/CSS/pages, and intentional commits are present. Do not stage generated `_site` or scratch artifacts.

If a correction was needed, commit only its explicit paths with a focused message. Otherwise leave the verified implementation commits unchanged.
