# Page Publishing Guidelines Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Add one repository-owned operating guide for creating safe, searchable, verifiable public pages and link it from the README.

**Architecture:** Keep policy in `docs/operations/page-publishing-guidelines.md` and use `README.md` only as a discoverability entry point. The guide binds source metadata, content evidence, generated route metadata, sitemap inclusion, verifier mutations, and release-state reporting into one checklist without changing runtime behavior.

**Tech Stack:** Markdown, Jekyll repository conventions, Node.js contract tests, Git.

---

### Task 1: Write the page publishing operating guide

**Objective:** Create an actionable checklist that covers page planning, source metadata, content evidence, security, accessibility, generated artifact verification, and release reporting.

**Files:**
- Create: `docs/operations/page-publishing-guidelines.md`
- Reference: `docs/superpowers/specs/2026-11-30-page-publishing-guidelines-design.md`
- Reference: `docs/operations/search-discovery.md`
- Reference: `scripts/verify-seo-artifact.mjs`

**Step 1: Write the guide**

Include these exact contract groups:

- purpose, page type, audience, owner, route, canonical;
- truthful title, description, publication date, optional evidence-backed modification date, author and image;
- answer-first content, fact/opinion boundaries, primary sources, corrections and prohibited search-only pages;
- context-aware HTML escaping, script-safe JSON-LD, narrow internal URL validation, and no secrets/private data;
- semantic headings, accessible links and controls, contrast, narrow-screen containment;
- exact exported path, parsed head title/canonical, route-specific JSON-LD identity, direct unique sitemap entry;
- positive verifier fixture plus missing/duplicate/decoy mutations;
- focused tests, audit, Docker artifact build, host-side verification and clean status;
- separate commit/push/PR/merge/deploy/search-submission states.

Use repository commands that exist:

```bash
node scripts/audit-blog-seo.mjs
node --test scripts/seo-contract.test.mjs scripts/verify-seo-artifact.test.mjs scripts/build-definition.test.mjs
./scripts/build-site-docker.sh /absolute/scratch/path
node scripts/verify-site.mjs /absolute/scratch/path
node scripts/verify-seo-artifact.mjs /absolute/scratch/path
```

Do not claim every command applies to every page type; mark post-only and SEO route-matrix changes explicitly.

**Step 2: Inspect for vague or unsafe guidance**

Search for placeholders and reject wording that permits fabricated `last_modified_at`, unsafe external/internal URLs, hidden FAQ markup, keyword doorway pages, source-free claims, or deployment claims based only on a successful command.

**Step 3: Validate Markdown references**

Run a small Node.js check that extracts repository-relative backtick paths and Markdown links introduced by the guide and confirms their targets exist. Expected: exit 0.

### Task 2: Add README discoverability

**Objective:** Make the operating guide easy to find without duplicating its checklist in README.

**Files:**
- Modify: `README.md:55-62`

**Step 1: Add one link**

Add `새 공개 페이지 제작 지침` to the existing operating-document list and point it to `docs/operations/page-publishing-guidelines.md`.

**Step 2: Verify the link**

Run:

```bash
node -e "const fs=require('node:fs');const s=fs.readFileSync('README.md','utf8');if(!s.includes('[새 공개 페이지 제작 지침](docs/operations/page-publishing-guidelines.md)'))process.exit(1)"
```

Expected: exit 0.

### Task 3: Verify and commit the documentation

**Objective:** Prove the document matches current repository contracts and leaves the branch clean.

**Files:**
- Verify: `docs/operations/page-publishing-guidelines.md`
- Verify: `README.md`

**Step 1: Run focused contract tests**

Run:

```bash
node --test scripts/seo-contract.test.mjs scripts/build-definition.test.mjs
```

Expected: all tests pass.

**Step 2: Run content and Git checks**

Run:

```bash
git diff --check
git status --short
```

Expected: only the guide and README are changed, with no whitespace errors.

**Step 3: Commit**

```bash
git add README.md docs/operations/page-publishing-guidelines.md
git commit -m "docs: add public page publishing guidelines"
```

**Step 4: Verify the committed state**

Run:

```bash
git status --short --branch
git show --stat --oneline HEAD
```

Expected: clean branch with one implementation commit after the design and plan commits. Do not push, open a PR, merge, deploy, or submit URLs unless separately requested.
