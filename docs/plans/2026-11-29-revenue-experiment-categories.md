# 수익실험실 카테고리 상태·목표 애니메이션 구현 계획

> **For Hermes:** 승인된 마이크로 설계를 TDD로 구현하고, 기존 작업 트리 변경을 보존한다.

**Goal:** 상단 목표 금액은 유지하면서 수익화 시도를 세 카테고리로 단순화하고 접근 가능한 동기부여 애니메이션을 추가한다.

**Architecture:** `_pages/lab.md`의 정적 HTML/CSS만 수정한다. 별도 JavaScript나 의존성을 추가하지 않고, Node 내장 테스트 러너가 소스 계약을 검증한다.

**Tech Stack:** Jekyll, HTML, CSS keyframes, Node.js `node:test`

---

### Task 1: 상태 대시보드 계약 테스트

**Objective:** 목표 금액 유지, 세 카테고리, 표준 상태, 애니메이션 접근성 계약을 테스트로 고정한다.

**Files:**
- Create: `scripts/revenue-lab-status.test.mjs`
- Test: `scripts/revenue-lab-status.test.mjs`

**Steps:**
1. `_pages/lab.md`의 `<!-- 상태 대시보드 -->`와 `<!-- 과거 공개 스냅샷 -->` 사이만 추출한다.
2. `₩10,000,000,000`, `aria-valuenow="0.03085757"`가 존재하는지 검사한다.
3. `data-revenue-category` 카드가 정확히 세 개이며 레이블과 상태가 승인된 값인지 검사한다.
4. 독립 포지션·꼬리노트·Nextick 카드가 상단에 없는지 검사한다.
5. 애니메이션 키프레임과 `prefers-reduced-motion` 규칙을 검사한다.
6. `node --test scripts/revenue-lab-status.test.mjs`를 실행해 구현 전 실패를 확인한다.

### Task 2: 카테고리 카드와 목표 애니메이션 구현

**Objective:** 테스트를 통과하는 최소 정적 HTML/CSS 변경을 적용한다.

**Files:**
- Modify: `_pages/lab.md:10-62`

**Steps:**
1. 기존 목표 금액·스냅샷·진척도 접근성 값을 유지한다.
2. 목표 금액, 진행 막대, 빛 이동용 클래스를 추가한다.
3. CSS keyframes와 감속 모션 대체 규칙을 대시보드 내부 `<style>`에 추가한다.
4. 상단 카드를 자동매매, 블로그·콘텐츠, 모바일 앱 세 개로 교체한다.
5. 각 상태를 중단, 진행 중, 개발 중으로 표시한다.
6. 집중 테스트를 재실행해 통과를 확인한다.

### Task 3: 전체 정적 검증

**Objective:** 기존 브랜딩과 Jekyll 생성 결과에 회귀가 없는지 확인한다.

**Files:**
- Modify if required by existing pending rename: `scripts/revenue-lab-branding.test.mjs`

**Steps:**
1. 기존 `Lab` 메뉴 변경과 테스트 기대값이 불일치하면 기대값만 일치시킨다.
2. `node --test scripts/revenue-lab-status.test.mjs scripts/revenue-lab-branding.test.mjs`를 실행한다.
3. 프로젝트의 Jekyll 빌드 명령으로 사이트를 생성한다.
4. `git diff --check`와 `git status`를 확인한다.
5. 요청 범위와 기존 작업 트리 변경을 함께 커밋한다.
