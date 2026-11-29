# 새 공개 페이지 제작 지침

새 블로그 글, 고정 페이지, 주제 허브, 독립 SPA 진입 페이지를 사람에게 유용하고 사실에 맞으며 생성 artifact로 검증 가능한 상태로 발행하기 위한 운영 기준이다. 검색 노출만을 위한 페이지보다 독자의 질문과 운영 책임을 우선한다.

## 1. 제작 전에 계약 확정

작업 기록에 다음 항목을 먼저 적고 기존 페이지와 겹치지 않는지 확인한다.

- 페이지의 **목적**, 유형(글/고정 페이지/허브/SPA), 대상 독자, 내용 소유자와 정정 담당자
- `/...` 형식의 정확한 공개 route와 선택한 페이지 유형·layout의 실제 계약에서 도출·확인한 canonical. 일반 Jekyll 블로그·guide는 현재 site 설정과 `page.url | absolute_url`을 따르지만, Kkorinote/Nextick 같은 승인된 서비스 페이지는 layout이 소비하는 명시적 `page.canonical_url`(`https://breadlab.ai/...`)을 보존하고 임의로 `www` 형태로 정규화하지 않는다. 검증 기준은 항상 최종 artifact에 생성된 정확한 canonical이다.
- source 파일과 빌드 후 정확한 export 경로(예: route `/guides/example/`의 `guides/example/index.html`)
- 페이지 유형에 필요한 제목, 설명, 구조화 데이터와 sitemap 계약

키워드만 바꾼 doorway 페이지나 기존 내용을 얇게 반복한 검색 유입용 페이지는 만들지 않는다. 독자에게 보이지 않는 FAQ를 구조화 데이터에만 넣거나 숨겨진 텍스트로 추가하지 않는다.

## 2. source와 콘텐츠

### Jekyll source metadata

Jekyll 페이지는 front matter와 site 설정을 원본으로 삼아 layout과 생성 metadata가 같은 값을 사용하게 한다. 적용되는 필드와 기본값을 먼저 확인한다.

- `title`, `description`은 실제 본문을 구체적으로 설명하고, 명시적 route가 필요할 때만 `permalink`를 둔다.
- post의 발행일은 날짜가 있는 filename과 metadata 계약을 함께 지킨다. `author`는 확인된 값을 쓰거나 layout이 지원하는 configured default를 사용한다.
- 적용되는 페이지에는 권리·출처가 확인된 `featured_image`를 두고, 별도 공유 이미지가 있을 때만 `social_image`를 둔다.
- `categories`, `tags`는 실제 분류만 사용한다. 값이 없다는 audit 결과를 없애려고 분류를 만들지 않는다.
- `last_modified_at`은 오탈자나 빌드 재실행이 아니라 독자가 받는 정보가 실질적으로 바뀌었고 diff·이슈·출처 등 수정 근거가 있을 때만 추가하거나 갱신한다. 근거가 없으면 생략한다.

필드가 해당 페이지 유형에 적용되지 않거나 configured default가 계약에 포함되면 그 계약을 따른다. 존재하지 않는 날짜, 인물, 분류, 제품 상태, 성과 또는 이미지를 만들지 않는다. 내부 관련 URL은 허용된 정확한 prefix와 route 형식으로 좁게 검증한 뒤 만든다.

### 독립 SPA entry metadata

독립 SPA의 entry HTML에는 Jekyll front matter 계약을 적용하지 않는다. title, description, canonical의 원본은 배포되는 정확한 entry HTML의 `<head>` 직접 markup 또는 그 파일을 실제로 생성하는 generator이며, 검증도 해당 emitted entry file에 결속한다.

### 본문과 출처

- 질문형·절차형 페이지는 결론 또는 실행 가능한 답을 먼저 쓰고 근거와 예외를 뒤에 둔다.
- 검증 가능한 사실, 작성자의 해석·경험, 앞으로의 계획을 문장 수준에서 구분한다.
- 수치, 규격, 정책, 상태는 가능한 한 공식 문서·원문·실측 기록 같은 1차 출처에 연결한다. 출처 없는 사실이나 상태를 추정해 채우지 않는다.
- 오류를 발견하면 공개 내용을 먼저 바로잡고, 중요한 변경은 무엇이 왜 바뀌었는지 독자가 알 수 있게 정정한다. 발행일을 수정일처럼 바꾸지 않는다.

## 3. HTML, 보안, 접근성

- HTML 텍스트, attribute, URL, JSON/JavaScript 각각의 출력 문맥에 맞게 escape한다. 한 문맥의 escape 결과를 다른 문맥에 재사용하지 않는다.
- JSON-LD는 JSON encoder로 직렬화하고 `</script` 같은 script 종료 경계를 안전하게 처리한다. 문자열 결합으로 사용자 입력을 script에 삽입하지 않는다.
- 내부 URL 입력은 사이트 내부 전체를 포괄적으로 허용하지 말고 기능에 필요한 scheme·host·prefix·경로 형식만 허용한다. 외부 URL도 신뢰하지 말고 scheme과 목적지를 검토한다.
- API 키, 토큰, 비공개 운영 URL, 개인정보, 원본 로그를 source·HTML·JSON-LD·이미지 metadata에 넣지 않는다.
- 제목은 하나의 의미 있는 `h1`에서 시작해 단계 순서를 지키고, 링크 이름은 “여기”가 아니라 목적지를 설명한다.
- 링크와 사용자 컨트롤은 키보드로 도달·실행 가능해야 하며 보이는 focus를 유지한다. 클릭 가능한 `div`로 기본 요소를 대체하지 않는다.
- 텍스트와 상태 표시는 충분한 대비를 유지하고, 긴 URL·표·코드·카드가 좁은 화면에서 viewport를 밀어내지 않도록 줄바꿈 또는 제한된 가로 스크롤을 제공한다.

## 4. source → artifact 단일 계약

발행 완료는 다음 항목이 모두 같은 페이지를 가리킬 때만 성립한다.

1. Jekyll이면 source front matter의 `permalink`(명시한 경우)·제목·설명·날짜·저자·이미지와 파일명에서 계산된 최종 `page.url` 및 layout의 canonical 계약, 독립 SPA이면 정확한 entry HTML 또는 실제 generator의 head metadata
2. 약속한 공개 route에 대응하는 정확한 export 경로에 생성된 파일
3. 브라우저가 실제 `<head>`에서 해석하는 유일하고 비어 있지 않은 title과 정확히 하나의 canonical
4. 페이지 유형에 맞는 정확한 JSON-LD identity와 canonical 기반 `@id`/`url`
5. `sitemap.xml`에 해당 canonical이 직접, 정확히 한 번 존재하는 항목

주석, `template`, `textarea` 또는 본문 문자열의 title·canonical·JSON-LD 모양은 실제 head metadata의 대체 증거가 아니다. 기존 `scripts/verify-seo-artifact.mjs`는 내부의 고정 route matrix만 검사하므로, 모든 새 페이지에는 적절한 verifier/test에 정확한 route·export 파일·canonical을 결속한 페이지별 artifact assertion을 반드시 추가한다. 그 페이지가 고정 SEO identity 계약에 속할 때만 SEO matrix를 확장하며, 이때 JSON-LD type/identity도 함께 추가한다.

verifier 변경에는 완전한 artifact를 통과시키는 positive fixture와 각 필수 요소를 **누락**, **중복**, 또는 inert/본문 **decoy**로만 남긴 mutation이 실패하는 테스트를 둔다. title, canonical, JSON-LD, sitemap entry를 각각 실제 소비 위치에서 검사하며 문자열 존재만으로 통과시키지 않는다.

## 5. 페이지 유형별 예외

- **블로그 글:** post front matter와 발행일·저자 계약을 따르고 `BlogPosting`과 `BreadcrumbList` identity를 canonical에 결속한다. `node scripts/audit-blog-seo.mjs`의 직접 대상이다.
- **고정 페이지:** 목적에 맞는 page layout과 stable permalink를 사용한다. 홈·About처럼 route matrix가 identity를 고정한 페이지는 각각 요구되는 JSON-LD type을 정확히 유지한다. 모든 고정 페이지에 `BlogPosting`을 붙이지 않는다.
- **주제 허브:** 중복 본문 대신 검증된 하위 콘텐츠를 의미 있게 분류·설명하고 semantic list와 내부 링크를 제공한다. 현재 guide route처럼 JSON-LD가 요구되지 않는 계약에는 임의 type을 추가하지 않는다.
- **독립 SPA 진입 페이지:** 앱 내부 client route가 아니라 배포 artifact의 실제 entry HTML을 검사한다. server가 제공하는 head title·description·canonical, 좁은 화면과 키보드 초기 동작을 확인하고, 해당 entry file에 대한 페이지별 artifact assertion을 verifier/test에 둔다.

따라서 post 전용 audit나 SEO 고정 route matrix 변경을 모든 페이지에 기계적으로 요구하지 않는다. 선택한 페이지 유형의 기존 계약을 확인하되, 모든 새 페이지는 관련 source와 적절한 페이지별 verifier/test를 함께 갱신한다. 고정 SEO identity 계약을 새로 추가할 때만 SEO matrix를 확장한다.

## 6. 검증과 릴리스 상태 기록

저장소 루트에서 해당 변경에 적용되는 검사를 실행한다. 첫 명령은 블로그 글 변경에 적용하고, 전체 SEO test 명령은 verifier 또는 SEO 계약 변경 때 실행한다. `node scripts/audit-blog-seo.mjs`의 exit 0은 front matter parse/audit가 완료됐다는 뜻이지 모든 선택·명시 필드가 존재한다는 뜻이 아니다. 출력 JSON의 필드별 count와 path를 페이지 계약에 따라 검토한다. `author`는 configured default를 사용할 수 있고, 근거 없는 `last_modified_at`은 계속 없어야 하며, `categories`·`tags`는 count를 줄이려고 만들지 않는다.

`scripts/build-site-docker.sh`는 copy 전에 전달받은 출력 경로를 `rm -rf`로 재귀 삭제한다. 사용자의 scratch 영역 아래에 이번 실행만을 위해 새로 할당한 전용 disposable child directory를 전달하고, 저장소 root·home·공유 경로·가치 있는 경로는 절대 전달하지 않는다. 아래 `/absolute/scratch/path`는 문자 그대로 실행할 값이 아닌 placeholder이며, 위 조건을 만족하는 새 절대 경로로 바꾼다.

```bash
node scripts/audit-blog-seo.mjs
node --test scripts/seo-contract.test.mjs scripts/verify-seo-artifact.test.mjs scripts/build-definition.test.mjs
./scripts/build-site-docker.sh /absolute/scratch/path
node scripts/verify-site.mjs /absolute/scratch/path
node scripts/verify-seo-artifact.mjs /absolute/scratch/path
```

검사 결과에는 source audit, test, Docker build, host-side site verifier, SEO artifact verifier, `git diff --check`, 최종 `git status --short`를 각각 기록한다. 한 명령의 성공을 배포 성공으로 해석하지 않는다.

다음 상태는 합치지 말고 각각 `미실행`/`성공`/`실패`와 근거를 기록한다.

- commit 생성
- 원격 push
- PR 생성·검토
- merge
- production deploy 및 공개 URL 확인
- 검색 서비스 제출

검색 제출 절차는 [검색 발견·색인 운영 가이드](search-discovery.md)를 따른다. IndexNow는 **배포와 공개 URL 확인 후**, 이번 배포에서 실제로 추가·수정·삭제·정정된 URL만 제출한다. 접수 성공은 크롤링 요청의 접수일 뿐 색인이나 검색 순위를 보장하지 않는다.
