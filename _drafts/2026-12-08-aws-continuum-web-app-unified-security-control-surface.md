---
title: "보안 finding을 한 화면에 모으면 무엇이 달라질까: AWS Continuum web app의 통합·권한 경계"
date: 2026-12-08 07:30:00 +09:00
categories: ["AI 보안"]
description: "AWS Continuum web app gated preview가 여러 capability와 Security Hub finding을 한 UI에 모을 때 SSO, 증거, 권한, 제품별 실행면을 어떻게 분리해야 하는지 검토한다."
featured_image: "https://picsum.photos/seed/aws-continuum-web-app-unified-security-control-surface/1600/900"
tags: ["AWS Continuum", "Security Hub", "Web App", "SSO", "Security Operations", "Gated Preview"]
---

![좌우로 좌석이 늘어선 비어 있는 대중교통 차량 내부](https://picsum.photos/seed/aws-continuum-web-app-unified-security-control-surface/1600/900)

AWS Continuum web app은 Continuum의 보안 finding과 action을 한곳에서 다루는 통합 agentic interface다. 보안 팀은 자연어로 질문하고, 환경 맥락에서 finding을 검토하며, 권장 수정안을 탐색할 수 있다. code vulnerabilities, penetration testing, software supply chain, agents, threats의 finding에 AWS Security Hub finding까지 결합한다. 전용 URL과 SSO credential로 접속하며 현재 상태는 **gated preview**, 제공 리전은 버지니아 북부, 오리건, 프랑크푸르트, 아일랜드다.[1]

“한 화면”은 운영 편의를 제공한다. 권한과 실행면은 각 Continuum capability의 GA·Preview·gated preview 상태, 대상 리전, 계정 연결, 데이터 범위, 조치 권한을 그대로 따른다. Security Hub도 자체 finding·automation·권한 모델을 유지한다. web app의 정확한 역할은 서로 다른 제품의 증거와 권장 action을 조회·대화·조정하는 presentation/control surface다.

## UI 통합과 control plane 통합을 구분한다

통합 UI에서 사용자는 하나의 대화창으로 여러 finding을 볼 수 있다. 그러나 그 대화가 참조하는 데이터와 실제 변경을 수행하는 시스템은 다를 수 있다. code vulnerability의 patch pull request, penetration testing의 재현 증거, supply-chain package 차단, agent inventory, threat containment, Security Hub workflow는 서로 다른 객체와 승인 규칙을 가진다.

최소한 다음 네 층을 독립 계약으로 다룬다.

| 층 | 역할 | 운영 질문 |
|---|---|---|
| presentation | 검색, 자연어 질문, finding 요약 | 어떤 원본과 시점에서 답했나 |
| evidence | exploit proof, identity graph, telemetry, Security Hub finding | 원본 객체와 무결성을 추적할 수 있나 |
| decision | 우선순위, 권장 수정, human approval | 누가 어떤 policy로 승인했나 |
| execution | PR 생성, package 차단, session 종료, instance 격리 | 어느 서비스 role이 어떤 대상에 실행했나 |

web app에서 버튼 하나로 보인다고 이 네 층을 같은 권한으로 합치면 안 된다. 사용자가 finding을 볼 수 있는 권한과 action을 승인할 권한, 실제 서비스가 변경을 실행할 권한을 따로 검사해야 한다. UI authorization이 underlying service authorization을 우회해서도 안 되고, underlying service의 넓은 service role이 UI의 좁은 사용자 권한을 무시해서도 안 된다.

## capability마다 출시 상태가 다르다

Continuum 제품 페이지는 code vulnerabilities와 penetration testing을 GA, software supply chain을 Preview, agents와 threats를 gated preview로 분류한다. web app도 gated preview다.[2] 하나의 화면에서 이 항목이 나란히 보이면 사용자는 기능 성숙도가 같다고 오해하기 쉽다.

finding 카드에는 적어도 `capability`, `maturity`, `Region`, `source account`, `evidence time`, `action mode`를 표시해야 한다. 이 이름은 조직의 내부 표시 규칙이며 AWS API 필드와 구별한다. Preview finding은 schema와 동작이 바뀔 수 있고, gated preview는 접근 승인과 지원 범위가 제한된다. web app gated preview에 표시된 GA capability는 GA 상태를 유지하고, GA UI에 표시된 preview capability도 preview 상태를 유지한다.

Region도 한 축으로 합치지 않는다. web app 접속 리전, finding을 생성한 capability 리전, 보호 대상 workload 리전, Security Hub aggregation 리전이 다를 수 있다. 운영자는 화면의 리전 선택이 데이터 residency, API endpoint, action target 중 무엇을 뜻하는지 확인해야 한다.

## SSO는 입구일 뿐, 실제 권한은 여러 번 평가된다

발표문은 전용 URL과 single sign-on credential로 web app에 접속한다고 설명한다.[1] SSO는 사용자 identity를 통합하는 좋은 출발점이지만, 실제 authorization 전체를 설명하지 않는다. 로그인 성공 뒤에도 tenant, account, capability, finding, action별 권한이 필요하다.

권한 검증은 다음 질문으로 구성할 수 있다.

1. IdP의 group·claim이 어떤 Continuum role로 매핑되는가?
2. 사용자가 볼 수 있는 account·Region·repository·application 범위는 무엇인가?
3. 자연어 질문의 retrieval이 권한 밖 finding을 요약하거나 존재 여부를 누출하지 않는가?
4. 권장 action 조회자와 실행 승인자가 각각 지정되는가?
5. underlying capability의 service role은 어떤 resource까지 변경할 수 있는가?
6. Security Hub finding의 suppression·workflow status 변경은 누가 수행하는가?
7. 세션 종료·instance 격리·PR 생성 같은 서로 다른 action에 step-up approval이 필요한가?

특히 자연어 interface는 검색 결과와 답변 생성 context를 함께 보호해야 한다. 권한 밖 자료가 context에 들어가면 요약으로 노출될 수 있다. retrieval 전 필터, model context, 답변 citation, export, 대화 기록 모두 같은 entitlement를 따라야 한다. 결과 화면의 숨김 처리는 이 경로 중 마지막 단계만 다룬다.

## 공통 finding schema는 원본 의미를 지우면 안 된다

여러 제품을 한 UI에 표시하려면 공통 필드가 필요하다. severity, asset, account, Region, status, recommended action 같은 항목이 그 예다. 문제는 서로 다른 finding의 의미를 억지로 동일하게 만들 때 생긴다.

code vulnerability의 exploitability proof와 agent discovery의 과권한 신호, GuardDuty 기반 threat narrative, Security Hub의 imported finding은 같은 `HIGH`라도 근거와 확률이 다르다. penetration test는 실제 exploit path를 재현했을 수 있지만 supply-chain signal은 package 설치 전 차단 후보일 수 있다. severity만 정렬하면 증거 강도와 action urgency가 뒤섞인다.

공통 view에는 원본 식별자를 반드시 남겨야 한다.

- source capability와 native finding ID
- 원본 상태·severity·confidence와 정규화된 표시값
- evidence type, observed time, target snapshot
- recommendation을 만든 agent/model/policy version
- action을 실행할 underlying service와 target
- 원본 console 또는 API로 돌아가는 reference

정규화는 검색과 우선순위를 돕는 projection이어야 한다. 원본 finding을 대체하는 새 진실 원장이 되어서는 안 된다. UI에서 수정한 status가 원본 제품과 동기화되는지, 단순한 local annotation인지도 명시해야 한다.

## evidence가 답변과 action을 이어야 한다

AWS는 각 finding에 근거를 제공하고, Continuum의 model-generated fix를 행동 전 검증할 가설로 취급한다고 설명한다. Continuum과 Security Hub는 finding을 공유해 기존 보안 운영에서 progression을 관리할 수 있다고 AWS News Blog는 말한다.[3] 이 원칙이 web app에서도 유지되려면 자연어 답변이 원본 evidence를 가리켜야 한다.

“이 위험을 즉시 격리해야 하는가?”라는 질문에 단순 결론만 보여 주면 analyst는 검증할 수 없다. 답변에는 source finding, 대상 resource snapshot, 관측 시간, attack path 또는 permission evidence, 권장 action의 전제, 예상 영향이 연결돼야 한다. 화면에서 citation을 눌렀을 때 요약본이 아니라 원본 capability의 증거까지 내려갈 수 있어야 한다.

또한 evidence snapshot과 현재 상태를 구분해야 한다. finding 생성 뒤 resource가 재배포됐거나 role이 바뀌었다면 과거 증거로 현재 action을 실행해서는 안 된다. action 직전에는 target identity, version, permission, current state를 다시 확인하는 precondition check가 필요하다.

## guardrail은 제품별 action 의미를 알아야 한다

Continuum은 사용자가 정의한 guardrail 안에서 위험을 해결하는 서비스로 소개된다. “high severity면 자동 승인” 같은 공통 규칙은 capability 차이를 지우기 쉽다. PR 생성에는 review·merge가 뒤따르고, package 차단은 build를 멈출 수 있으며, session 종료나 EC2 격리는 생산 traffic에 직접 영향을 준다.

따라서 guardrail은 최소한 action class, target environment, blast radius, reversibility, evidence strength를 입력으로 사용해야 한다.

| action class | 기본 모드 | 추가 조건 |
|---|---|---|
| finding 요약·조회 | 자동 | entitlement와 citation 필요 |
| patch PR 생성 | 자동 또는 승인 후 | branch 보호, 테스트, reviewer 지정 |
| package 설치 차단 | learn → enforce | package identity, 예외 만료, build 영향 |
| agent claim·권한 검토 | human review | owner와 workload binding |
| session 종료 | 명시 승인 | 현재 session·사용자 영향 확인 |
| instance 격리 | 고위험 승인 | network 영향, 복구 경로, incident commander |

이 표는 조직이 적용할 운영 제안이다. AWS의 기본 policy schema와 구별하고 실제 capability가 노출하는 action과 승인 기능에 맞춰 구현해야 한다. UI는 underlying capability가 지원하는 action만 호출할 수 있다는 전제로 설계한다.

## Security Hub와 공유해도 상태 충돌이 생길 수 있다

AWS는 Continuum과 Security Hub가 같은 finding을 공유한다고 설명한다.[3] 이는 기존 SOC workflow와 연결하는 데 유용하다. 동시에 두 surface에서 status, assignment, suppression, note를 변경할 때 어느 쪽이 권위 있는지 정해야 한다.

예를 들어 Security Hub에서 `SUPPRESSED`로 바꾼 finding이 Continuum web app에서는 여전히 권장 action 대상으로 보일 수 있다. 반대로 Continuum에서 remediation을 완료했지만 Security Hub workflow status가 갱신되지 않을 수 있다. 이 경우 마지막 수정 시간이 최신인 값을 무조건 채택하면 안 된다. 각 필드별 authority와 conflict precedence가 필요하다.

권장 reconciliation record에는 source system, native ID, field, old/new value, actor, timestamp, reason, correlation ID를 넣는다. suppression은 finding이 거짓이라는 뜻인지, risk acceptance인지, 중복 제거인지 reason code를 보존해야 한다. 완료 상태도 “patch 제안”, “PR merge”, “배포”, “재검증”을 구분해야 한다.

## 통합 UI가 대체하지 않는 제품별 control plane

R32의 Continuum for agents는 멀티클라우드에서 미등록 agent를 찾는 discovery plane이다. R27 범주의 Continuum for threats는 GuardDuty와 telemetry를 엮어 위협을 조사하고 승인된 containment action을 수행하는 engine이다. code vulnerability는 repository와 runtime context를 연결해 patch를 제안한다. web app은 이 기능들을 한곳에서 조회하고 대화하는 surface지만, 각 기능의 discovery·validation·execution loop 자체를 대체하지 않는다.

Continuum 기능 문서도 각 capability가 자체 autonomous loop를 실행하면서 환경에 대한 공통 이해를 사용한다고 설명한다.[4] 이를 운영 문서에 명확히 써야 한다.

- agent를 발견하는 곳과 claim·govern하는 곳은 다를 수 있다.
- threat verdict를 만든 근거와 containment를 실행하는 서비스는 구분된다.
- code fix를 보여 주는 UI와 PR review·merge 권한은 별도다.
- Security Hub 집계와 Continuum 원본 finding lifecycle은 동기화 규칙이 필요하다.
- web app 접근 승인은 각 underlying capability의 preview access를 자동 부여하지 않는다.

하나의 UI가 여러 API를 호출할 수 있어도 실제 authority는 제품별 role과 resource policy에 남는다. 장애 시에도 web app이 안 된다고 원본 control plane까지 사용할 수 없는지, 반대로 원본에서 변경한 상태가 UI에 언제 반영되는지 확인해야 한다.

## 감사 로그는 질문에서 효과까지 이어져야 한다

agentic UI에서는 조회와 실행 사이의 단계가 많다. 사용자의 질문, retrieval된 evidence, model 답변, 추천 action, 승인자, underlying API call, 결과 확인을 하나의 correlation ID로 연결해야 한다. 대화 transcript만 남기면 실제로 무엇이 변경됐는지 알 수 없고, API audit만 남기면 어떤 근거로 승인했는지 알 수 없다.

최소 audit event는 다음과 같다.

1. 사용자 SSO identity와 effective entitlement
2. 질문과 참조한 finding ID 목록
3. 답변·추천을 만든 capability와 policy/model version
4. 표시된 evidence snapshot과 target current state
5. 승인·거절·수정 결정과 이유
6. underlying service API, resource ID, request ID
7. 실행 결과와 read-back 확인
8. rollback·재검증 결과

민감한 prompt나 finding 세부가 로그에 과도하게 남을 수 있으므로 보존·마스킹 정책도 필요하다. 감사 가능성과 최소 수집을 함께 설계해야 한다.

## 통합 화면은 analyst pilot로 시작하고 실행 권한은 늦게 연다

Continuum의 여러 capability와 Security Hub를 이미 함께 쓰고, 네 preview 리전 중 하나에서 SSO·감사·데이터 처리를 승인할 수 있는 SOC라면 web app을 **조회 전용 pilot**으로 시작할 수 있다.[1] 한 capability만 쓰는 팀, Security Hub 상태 권위를 정하지 못한 팀, 자연어 답변에 들어가는 evidence를 entitlement로 필터링할 수 있는지 확인하지 못한 팀은 **대기**가 낫다. production action 권한은 조회 pilot이 합격한 뒤 capability별로 따로 연다. web app 자체가 gated preview이므로 GA인 code vulnerability나 penetration-testing 기능이 화면에 보인다는 이유로 UI까지 GA 운영면으로 승격해서는 안 된다.[2]

편의성 가설은 도구 전환 감소다. 그 대가로 SSO claim 매핑, capability별 role, retrieval filter, 원본 finding deep link, Security Hub 상태 reconciliation, action별 step-up approval, transcript 보존·마스킹을 구성해야 한다. 원본 console과 API runbook은 없애지 않는다. web app 장애나 잘못된 정규화가 발생하면 원본 control plane으로 돌아가야 하기 때문이다. 롤백은 SSO 접근과 action binding을 제거하되 원본 finding·workflow status를 변경하지 않았음을 대조하는 절차로 검증한다.

AWS는 web app의 전환 시간 감소, 조사 정확도, analyst 생산성 수치를 공개하지 않았다. 그러므로 성능은 동일한 사건 묶음으로 측정한다. 기존 workflow와 web app workflow에 난이도와 capability 구성이 같은 사건을 무작위 배정하고, `finding 수신→첫 유효 triage`, `원본 evidence 확인`, `승인 결정`, `underlying API read-back` 시간을 p50·p95로 비교한다. context switch 수, 근거 없는 추천률, 잘못된 target 선택, entitlement 오류, 상태 충돌도 함께 센다. 자연어 답변이 빠르더라도 원본 evidence 확인률이 떨어지면 합격이 아니다.

web app preview의 별도 가격, GA 가격, 대화·저장·모델 사용 meter는 검토한 공식 자료에서 확정할 수 없다. `월 총비용 = 확인된 web app/Continuum 요금(미공개면 unknown) + underlying capability 요금 + Security Hub + 모델·로그·transcript 저장 + SSO/감사 + analyst 시간 + 잘못된 action의 복구 비용`으로 원장을 만든다. 편의성으로 줄어든 analyst 분은 `기준 workflow 시간 - pilot 시간`으로 따로 계산하고, 권한 검토·reconciliation에 새로 든 시간을 차감한다. 한 UI라는 이유로 underlying 서비스 비용을 중복에서 제외하면 안 된다.

조회 pilot의 출구는 30일 또는 최소 100개 finding 처리 후 판단한다. 권한 밖 finding·요약·export 노출 0건, 모든 답변의 원본 evidence 연결률 100%, capability·maturity·Region 표시 누락 0건, Security Hub 상태 충돌의 미해결률 1% 미만, time-to-valid-triage p50 20% 이상 단축, 잘못된 action 추천률 1% 미만을 요구한다. 통과하면 patch PR처럼 가역적인 한 action class만 승인 후 실행으로 연다. session 종료나 instance 격리는 추가 20건의 dry-run에서 target·role·blast radius·read-back이 100% 일치한 뒤에도 incident commander 승인을 유지한다. 기준을 못 채우면 web app은 검색 보조로만 남기고 원본 control plane을 권위 면으로 유지한다.

AWS Continuum web app의 가장 큰 가능성은 finding을 더 많이 만드는 데 있지 않다. 서로 다른 capability의 증거와 action을 한 조사 흐름으로 연결하는 데 있다. 다만 통합 surface가 신뢰를 얻으려면 차이를 감추지 말아야 한다. SSO 뒤의 실제 권한, capability별 출시 상태, 원본 finding 의미, 제품별 실행면을 명시하고, 줄어든 조사 시간과 늘어난 통합 비용을 함께 측정해야 한다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/aws-continuum-web-app-gated-preview/
[2] https://aws.amazon.com/continuum/
[3] https://aws.amazon.com/blogs/aws/aws-is-making-a-higher-standard-of-security-possible
[4] https://aws.amazon.com/continuum/features/
