# Bread Lab SEO·AEO·GEO 개선 설계

## 목표

기존 글 URL과 사실관계를 보존하면서 사이트 전체의 검색 이해도, 저자 신뢰, 주제 탐색, 답변 인용 가능성을 개선한다. 검색엔진 전용 편법보다 사람에게 유용한 구조와 검증 가능한 메타데이터를 우선한다.

## 승인된 범위

- 기존 340개 글: 기본 저자와 렌더링 메타데이터를 전면 보강한다.
- 기존 글의 발행일과 본문은 보존한다. 실제 수정 기록이 없는 글에 수정일을 만들지 않는다.
- 대표 글 5개와 주제 허브 5개를 우선 개선한다.
- 공개 저자명은 `김준우(리아&서아파파)`로 통일한다.
- 구현, 검증, 기능 브랜치 커밋까지 수행한다. push, PR, merge, 배포는 하지 않는다.

## 기준선과 격리

작업은 최신 `origin/master`에서 생성한 `feat/seo-aeo-geo` worktree에서 수행한다. 기존 체크아웃과 다른 작업 브랜치는 수정하지 않는다.

## 사이트 엔터티

`_config.yml`에 사이트와 기본 저자 정보를 단일 출처로 둔다.

- 사이트/출판자: `Bread Lab`
- 기존 화면 브랜드: `Ria & Seoa PaPa` 유지
- 기본 저자: `김준우(리아&서아파파)`
- 저자 URL: `/about`
- 공개 프로필: 기존 GitHub 링크

About 페이지는 사람과 AI의 역할, 사람의 최종 검토 책임, 전문 영역, 조사·정정 원칙을 설명한다. Bread AI를 사람이나 독립 전문가로 표현하지 않는다.

## 메타데이터와 구조화 데이터

공통 레이아웃은 페이지 종류에 맞는 JSON-LD를 렌더링한다.

- 홈페이지: `WebSite`, `Organization`
- About: `ProfilePage`, `Person`
- 블로그 글: `BlogPosting`, `BreadcrumbList`

`BlogPosting`은 `headline`, `description`, canonical `url`, `mainEntityOfPage`, `datePublished`, `author`, `publisher`, 적용 가능한 `image`, 카테고리와 태그를 포함한다. `last_modified_at`이 명시된 경우에만 `dateModified`와 화면의 최종 검토일을 렌더링한다.

HTML 메타데이터는 `og:type`, 발행 시각, 실제 수정 시각, 작성자, 섹션, 태그를 보강한다. URL 생성은 `absolute_url`을 사용해 slash 결합 오류를 방지한다.

## 기존 글 전면 보강

동일 저자를 340개 파일에 반복 삽입하지 않고 posts 기본값으로 적용한다. 개별 글이 저자를 명시하면 해당 값을 우선한다. description 누락 글은 개별 보완한다. 카테고리와 태그 누락은 허위 값으로 채우지 않으며, SEO 감사 도구가 누락 수를 보고한다.

## 글 화면

글 제목 아래에 저자, 한국어 발행일, 카테고리·태그를 표시한다. 실제 수정일이 있는 경우에만 최종 검토일을 추가한다. 글 하단에는 저자 요약, About 링크, 상위 가이드와 같은 주제의 제한된 관련 글을 제공한다.

## 정보구조

블로그 인덱스의 일반적인 영문 소개를 한국어 전문 소개로 교체한다. 다음 주제 허브 5개를 `/guides/` 아래에 만든다.

1. AI 에이전트 운영과 보안
2. 개발·인프라 운영
3. 보안 대응과 검증
4. 일·채용·기업 복지
5. 수익실험과 제품 운영

각 허브는 범위, 처음 읽을 글, 핵심 가이드, 최신 글과 관련 태그를 제공한다. 기존 포스트 URL은 변경하지 않는다.

## 대표 글 개선

각 허브에서 대표 글 하나를 선정해 총 5개 글에 다음 구조를 추가한다.

- 핵심 답변
- 적용 범위 또는 사실 경계
- 지금 해야 할 일
- 관련 가이드 링크

기존 출처 번호와 본문 결론은 보존하며 새로운 사실을 발명하지 않는다.

## sitemap과 크롤링

robots 허용 정책은 유지한다. 포스트, 핵심 페이지와 허브는 sitemap에 유지하고 `/blog/pageN/` 페이지네이션은 sitemap에서 제외한다. `lastmod`는 Jekyll이 가진 실제 문서 날짜만 사용한다. `llms.txt`, 숨겨진 FAQ, 검색어 변형 페이지는 만들지 않는다.

## IndexNow와 운영

외부 계정 또는 키 없이 네트워크 제출을 실행하지 않는다. 변경 URL을 명시적으로 받아 제출하는 선택적 IndexNow 도구를 추가하며, 키와 host 검증이 없으면 요청 전에 실패한다. Search Console, Bing Webmaster Tools, Naver Search Advisor의 등록·측정 체크리스트를 문서화한다.

## 테스트

프로덕션 코드보다 먼저 실패하는 계약 테스트를 추가한다.

- 포스트 기본 저자와 화면 byline
- 포스트의 유효한 `BlogPosting`과 `BreadcrumbList`
- 수정 기록이 없는 글에는 `dateModified`와 최종 검토일이 없음
- About의 `ProfilePage`와 저자 정보 일치
- 홈의 `WebSite`와 `Organization`
- canonical과 JSON-LD URL 일치
- 허브 5개 route/title/canonical
- 블로그 소개 교체
- 페이지네이션 sitemap 제외
- 대표 글 5개의 핵심 답변과 가이드 링크
- IndexNow 입력 검증과 네트워크 호출 전 실패

기존 테스트, Jekyll 빌드, 저장소 release gate와 최종 생성 artifact 검증을 실행한다. 준우의 기본 원칙에 따라 로컬 HTTP·dev·CDP 서버는 시작하지 않는다.

## 완료 조건

- 새 계약 테스트가 RED에서 의도한 이유로 실패하고 구현 후 GREEN이 된다.
- 기존 테스트와 release gate가 통과한다.
- 최종 artifact에서 대표 포스트, About, 홈, 허브 경로의 title/canonical/JSON-LD를 파싱해 확인한다.
- sitemap에 포스트와 허브는 있고 페이지네이션은 없다.
- 기존 포스트 permalink가 변경되지 않는다.
- 기능 브랜치에 검증된 커밋이 존재한다.
- push, PR, merge, 배포는 수행하지 않는다.
