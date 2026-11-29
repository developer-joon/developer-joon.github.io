# 새 공개 페이지 제작 지침 설계

## 목표

Bread Lab에 새 공개 페이지를 추가할 때 URL, 콘텐츠 신뢰성, SEO·AEO·GEO, 보안, 접근성 및 생성 artifact 검증을 빠뜨리지 않도록 저장소 안에 재사용 가능한 운영 지침을 둔다.

## 범위

- `docs/operations/page-publishing-guidelines.md`에 페이지 제작 전·중·후 체크리스트를 작성한다.
- `README.md`의 운영 문서 목록에서 지침으로 연결한다.
- 기존 레이아웃, verifier, 빌드 스크립트 또는 배포 동작은 변경하지 않는다.
- 이 문서는 새 블로그 글, 고정 페이지, 주제 허브 및 독립 애플리케이션 진입 페이지에 공통 적용한다. 페이지 유형별 예외는 명시한다.

## 문서 구조

1. **적용 범위와 핵심 원칙**
   - 사람에게 유용한 콘텐츠를 우선한다.
   - 기존 URL·사실·출처를 보존한다.
   - 발행일, 수정일, 저자, 제품 상태를 사실대로 표시한다.
2. **제작 전 결정사항**
   - 페이지 목적, 유형, 대상 독자, 소유자, 공개 route와 canonical을 먼저 확정한다.
   - 새 route가 기존 페이지와 중복되거나 얇은 검색 유입용 페이지인지 점검한다.
3. **source 계약**
   - front matter 필수·조건부 필드, 제목·설명·날짜·저자·이미지·분류·관련 가이드 규칙을 설명한다.
   - `last_modified_at`은 실제 내용 수정 근거가 있을 때만 사용한다.
4. **콘텐츠·출처 계약**
   - 답변 우선 구조, 사실과 의견의 구분, 원출처 우선, 인용과 정정 원칙을 명시한다.
   - 숨겨진 FAQ, 키워드 변형 페이지, 출처 없는 수치 및 허위 상태를 금지한다.
5. **HTML·보안·접근성 계약**
   - 출력 문맥별 escape, 내부 URL allowlist, JSON-LD script 안전성, 비밀·개인정보 금지를 설명한다.
   - semantic heading, 링크 이름, 키보드 접근, 모바일 overflow 및 대비를 확인한다.
6. **생성 artifact 계약**
   - source front matter, exact exported path, browser-effective title/canonical, 페이지 유형별 JSON-LD identity, sitemap direct entry를 하나의 계약으로 취급한다.
   - verifier에 positive fixture와 삭제·중복·decoy mutation을 추가한다.
7. **검증·배포 체크리스트**
   - focused test, source audit, Docker artifact build, host-side verifier, clean Git status를 확인한다.
   - commit, push, PR, merge, deploy, 검색 제출 상태를 별도로 기록한다.
   - 검색 제출은 배포 후 변경 URL만 대상으로 하며 색인이나 순위를 보장한다고 표현하지 않는다.

## 선택한 배치 방식

운영 지침을 독립 문서로 두고 README에는 링크만 추가한다. README에 전체 체크리스트를 넣는 방식은 문서가 비대해지고, 새 `AGENTS.md`로 강제하는 방식은 사람 운영 문서와 에이전트 규칙을 불필요하게 결합하므로 선택하지 않는다.

## 완료 조건

- 운영 문서가 source → artifact → release 흐름을 끊김 없이 설명한다.
- 기존 저장소의 실제 경로와 명령만 사용한다.
- 허위 freshness, canonical 불일치, 구조화 데이터 오연결, unsafe URL, sitemap 누락 및 검증되지 않은 배포 완료 주장을 명시적으로 방지한다.
- README에서 새 지침을 찾을 수 있다.
- Markdown 링크와 문서 내 경로·명령을 정적 검사하고 관련 기존 계약 테스트를 통과한다.
