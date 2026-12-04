# 2026-12-04 월간 기술 포스트 10편 소스·중복 맵

## 계약

- 기준 시각: 2026-12-04 KST
- 탐색 기간: 최근 30일 우선, 필요 시 90일 보충
- 요청 범위: 사용자가 제시한 1차 후보 10개 전부
- 게시 산출물: `_posts/2026-12-04-*.md` 10개
- 공통 구조: 변경점, 릴리스 상태, 영향 대상, 실제 활용, 운영 경계와 실패 경로, 도입 판단, 검증 체크리스트
- 근거: 공식 발표·제품 문서·릴리스 노트·태그·소스를 우선하며 Preview·Pre-GA·미병합 변경을 GA처럼 쓰지 않는다.
- 배너: 저장소 관례의 고유 고정 seed Picsum 1600×900 URL을 사용하고 `featured_image`와 첫 본문 이미지를 일치시킨다.

정확한 제목·경로·시각·카테고리·배너·중복 금지 경계는 같은 디렉터리의 `2026-12-04-monthly-posts-source-map.json`을 canonical manifest로 사용한다.

## 고정 인벤토리

1. Spring Boot 4.2 GA — 4.1→4.2 운영 업그레이드 경계
2. Kubernetes v1.38 Sneak Peek — CRI RuntimeConfig와 노드 준비
3. AWS IAM Credential Broker — 외부 SaaS 자격증명 경계
4. Amazon OpenSearch Memory GA — 이중 삭제·권한·백업 부재
5. 새 AWS Amplify — PostgreSQL·Better Auth·PostgREST 통합의 잠금 비용
6. Google Semantic Governance Policies — 실행 전 tool-call gate
7. Google Agent Anomaly Detection — 멀티클라우드 telemetry·오탐·비차단 경계
8. OpenJDK 2026년 11월 CSPU — 공급자 build와 컨테이너 runtime provenance
9. Jaeger AI Preview — 9개 MCP 도구와 GenAI trace 검증
10. OpenAI–AWS 확대 — Daybreak·PSP·AI Factories 실행·데이터·비용 경계

## 중요 수정 사항

- Kubernetes v1.38은 2026-12-04 현재 GA가 아니다. stable은 v1.37.3이고 목표일은 12월 16일이다. 핵심 cgroup fallback 변경 PR도 조사 시점에 미병합이다.
- OpenJDK 글은 기존 Java4Shell 인벤토리 글과 중복이 매우 높다. 새 글은 공격·패치 일반론을 반복하지 않고 OpenJDK/Oracle/Temurin 식별자와 이미지·실행 JVM provenance 증거에 한정한다.
- OpenAI–AWS 후보는 조건부 검증을 통과했다. 실제 Bedrock 모델 ID·API·가격·보존 모드·PSP·AI Factories 실행 경계가 공식 자료에서 확인되어 대체 주제를 사용하지 않는다.
- 월간 권장 발행량은 8편이지만 이번 요청은 명시된 후보 10개 전부를 작성하는 일회성 배치다. 이를 향후 매월 10편 운영으로 해석하지 않는다.
