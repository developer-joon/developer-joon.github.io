---
title: "등록 안 한 AI 에이전트까지 찾을 수 있나: AWS Continuum의 멀티클라우드 shadow discovery"
date: 2026-12-08 07:25:00 +09:00
categories: ["AI 보안"]
description: "AWS Continuum for agents gated preview의 sensorless 멀티클라우드 발견 범위와 identity·permission evidence, EKS에서 Agent Registry로 이어지는 claim 경계를 검토한다."
featured_image: "https://picsum.photos/seed/aws-continuum-agents-multicloud-shadow-discovery-boundary/1600/900"
tags: ["AWS Continuum", "Shadow Agent", "Multicloud", "Discovery", "Agent Registry", "Gated Preview"]
---

![초록 잎 사이로 파란색 꽃송이가 무리 지어 피어 있다](https://picsum.photos/seed/aws-continuum-agents-multicloud-shadow-discovery-boundary/1600/900)

AWS Continuum for agents는 AWS, Microsoft Azure, Google Cloud에서 실행되는 AI 에이전트를 찾고, 중앙 등록을 거치지 않은 shadow agent까지 inventory에 넣는 기능이다. 개발자가 tag를 붙이거나 registry에 등록하거나 코드를 바꾸지 않아도 identity, permissions, models, tools와 그 근거를 표시한다고 AWS는 설명한다. 현재 상태는 **gated preview**이며, 제공 리전은 버지니아 북부, 오리건, 프랑크푸르트, 아일랜드다.[1]

공식 자료에는 framework별 지원표, 탐지율, false positive, 갱신 지연, serverless·container·VM별 coverage가 공개되지 않았다. `no tagging`, `no registration`, `no code changes`는 배포 방식의 특성이며 완전 탐지를 보장하지 않는다. 발견 결과는 어떤 관측으로 에이전트라고 판정했는지와 owner가 claim하기 전후의 책임 공백을 검토하는 평가 입력이다. 이 글의 범위는 평가 설계이며 실제 preview 계정에서 발견률을 측정한 실행 보고가 아니다.

## shadow agent 문제는 등록 누락보다 넓다

기존 registry 중심 운영은 팀이 리소스를 발행하거나 플랫폼이 관리형 자원을 인식한다는 전제를 둔다. 하지만 에이전트는 container나 serverless function 안에서 일반 애플리케이션처럼 보일 수 있다. LLM 호출, tool invocation, 장기 session, service identity가 결합돼도 리소스 이름에 `agent`가 없을 수 있다. 반대로 모델 API를 한 번 호출하는 배치 작업을 모두 에이전트로 분류하면 inventory가 소음으로 가득 찬다.

AWS 발표는 이런 환경에서 실행 중인 agent를 찾고 의도한 업무보다 넓은 접근 권한을 표시하겠다고 말한다.[1] 운영자는 제품 이름보다 판정 근거를 확인한다. 최소한 다음 관측을 각각 기록해야 한다.

| 관측 | 묻는 질문 | 오판 가능성 |
|---|---|---|
| 실행 identity | 어떤 workload principal이 호출했나 | shared role이면 여러 앱이 섞임 |
| model access | 어떤 model endpoint를 호출했나 | 단순 inference job일 수 있음 |
| tool/API usage | 어떤 외부 동작을 수행했나 | 일반 서비스 호출과 구별 필요 |
| orchestration | 반복 계획·도구 호출·상태 유지가 있나 | 짧은 함수에서는 불완전할 수 있음 |
| deployment context | container, serverless, VM 중 어디인가 | ephemeral workload가 빠질 수 있음 |
| permission evidence | 실제 사용과 허용 권한의 차이는 무엇인가 | 선언 policy와 effective access가 다름 |

Continuum이 identity·permission·model·tool evidence를 제공한다는 설명은 이 표를 채울 출발점이다. 그러나 security team은 최종 classification과 scope를 검토해야 한다. 모델 호출이 있다는 이유만으로 autonomous agent라 부르거나, 한 시점에 호출이 없다는 이유로 에이전트가 아니라고 결론 내리면 안 된다.

## sensorless와 read-only의 정확한 의미

AWS News Blog는 Continuum for agents가 read-only access를 사용하고 설치형 sensor를 요구하지 않으며, 발견한 에이전트의 model, framework, tools, identity를 기록한다고 설명한다.[2] 이는 각 workload image에 보안 agent를 넣거나 개발자 코드를 계측하지 않고도 inventory를 만들려는 접근이다.

`read-only`는 분석 기능이 대상 환경을 변경하지 않는다는 중요한 경계다. 그러나 권한이 작다는 뜻과 같지는 않다. 여러 계정·subscription·project의 metadata와 telemetry를 읽으려면 광범위한 조회 권한이 필요할 수 있다. 읽기 전용이어도 secret 이름, network topology, workload identity, model endpoint, tool 관계 같은 민감한 구조가 중앙 분석면으로 모일 수 있다.

preview 연결을 승인할 때는 cloud별로 다음을 기록해야 한다.

1. 연결에 쓰는 principal과 정확한 read action 목록
2. 조회 가능한 account·subscription·project 범위
3. 수집되는 metadata와 원본 telemetry 종류
4. evidence가 저장·처리되는 AWS Region과 보존 기간
5. 연결 해제 뒤 credential·inventory·cached evidence 처리
6. control plane 장애 때 생산 workload에 영향이 없는지

`no installed sensors`는 workload image에 설치형 sensor를 요구하지 않는다는 의미다. sensorless discovery가 cloud control-plane metadata, identity graph, network signal, API activity 중 무엇을 이용하는지는 평가 계정의 audit log로 확인해야 한다. 공식 발표가 공개하지 않은 내부 구현은 미확인 영역으로 남긴다.

## 발견률은 비에이전트 대조군으로 측정한다

shadow discovery 도입의 핵심 지표는 기준 집합 대비 coverage와 오탐률이다. 실제 존재하는 대상 집합을 별도로 만든 뒤 얼마나 찾았고 무엇을 잘못 분류했는지 측정한다. 이를 위해 제한된 sandbox에 known-positive와 known-negative workload를 배치할 수 있다.

known-positive에는 container 기반 tool-using agent, serverless agent, 장기 session agent, model만 바꾼 동일 framework, custom orchestration을 넣는다. known-negative에는 일반 API worker, 단발성 inference batch, model endpoint를 관리하지만 호출하지 않는 서비스, 이름에 agent만 들어간 비AI workload를 넣는다. 이 fixture는 제안된 검증안이며 이 글에서 실제로 실행하지 않았다.

평가표에는 다음 값을 남긴다.

- 최초 관측까지 걸린 시간과 이후 갱신 주기
- cloud·runtime·framework별 true positive와 miss
- false positive의 판정 근거
- identity, permissions, models, tools 중 비어 있는 필드
- workload가 삭제된 뒤 stale record가 사라지는 시간
- 동일 agent가 재배포됐을 때 record identity가 유지되는지
- 계정 간 이동·autoscaling·ephemeral job의 중복 처리

공식 자료에 수치가 없으므로 목표값은 조직이 정해야 한다. “목록에 없음”을 부재로 해석하려면 최소 coverage가 입증돼야 한다. 그 전까지 Continuum은 보완 inventory로 사용하고 기존 원장을 함께 유지한다.

## 권한 초과 신호는 intended job 정의에 달려 있다

발표문은 각 agent의 의도된 업무보다 넓은 access를 flag한다고 설명한다.[1] 여기에는 기준선이 필요하다. IAM·Azure RBAC·Google Cloud IAM의 선언 권한만 읽어서는 intended job을 알 수 없다. owner가 설명한 업무 목적, 실제 tool 사용, 데이터 classification, 시간·환경 조건을 함께 봐야 한다.

권한 검토에서는 세 집합을 구분한다.

- **허용 권한**: policy graph상 principal이 행사할 수 있는 범위
- **관측 사용**: 평가 기간에 실제로 사용한 model·tool·data
- **업무 필요**: owner와 security review가 승인한 최소 범위

`허용 - 업무 필요`가 잠재적 과권한이고, `관측 사용 - 업무 필요`는 더 강한 정책 위반 신호다. 하지만 관측 기간에 사용하지 않았다는 이유만으로 재해복구나 월말 배치 권한을 즉시 제거해서도 안 된다. 예외에는 owner, 근거, 만료일이 있어야 한다.

cloud마다 identity 합성 방식이 달라 동일한 “agent identity” 필드로 무리하게 평탄화하면 위험하다. AWS role session, Azure managed identity·service principal, Google service account의 token 발급과 impersonation 경로를 원본 식별자와 함께 보존해야 한다. Continuum이 제시한 통합 레코드는 cross-cloud view이고, 실제 revoke·policy change는 각 cloud의 control plane에서 수행한다.

## EKS 발견에서 Registry claim까지의 공백

AWS 환경에서는 Continuum이 Amazon EKS에서 발견한 agent를 AWS Agent Registry에 게시하고 owner가 claim할 수 있게 한다.[1] 이 handoff는 발견과 거버넌스를 연결하지만, 게시됐다는 사실이 승인이나 소유권 확정을 뜻하지 않는다.

claim 전 레코드는 최소 권한으로 격리해서 다뤄야 한다. 누가 만들었는지, 어느 namespace·service account·image digest에서 실행되는지, 어떤 model·tool을 썼는지 확인되지 않은 상태이기 때문이다. 이름이나 label이 비슷하다는 이유로 기존 팀에 자동 귀속하면 다른 workload를 잘못 승인할 수 있다.

권장 상태 흐름은 다음과 같다.

1. `discovered_unclaimed`: Continuum evidence와 발견 시점만 존재
2. `claim_requested`: 후보 owner가 workload와 자신을 연결하는 증거 제출
3. `ownership_verified`: cluster·deployment·repository·team ownership 대조
4. `security_review`: permissions, models, tools, data scope 검토
5. `approved` 또는 `restricted`: Registry 검색·사용 정책에 반영
6. `stale` 또는 `revoked`: workload 변경·삭제·owner 상실 때 재검토

claim은 “이 에이전트를 내가 안다”는 소유권 진술이다. production 승인은 Registry의 큐레이션 workflow에서 별도 이벤트로 남기고 Continuum의 discovery evidence와 연결한다.

## R31의 fleet view와 기능을 섞지 않는다

AWS Continuum 기능 페이지는 code vulnerabilities와 penetration testing을 GA, software supply chain을 Preview, agents와 threats를 gated preview로 구분한다. 각 capability는 자신의 autonomous loop를 실행하고 환경에 대한 공통 이해를 이용한다고 설명한다.[3] 이 상태표가 중요한 이유는 Continuum에서 발견한 EKS agent가 Registry 화면에 나타나도 발견 엔진까지 GA가 되는 것은 아니기 때문이다.

R31의 AWS Agent Registry fleet view는 AWS 조직 안에서 등록·발견된 fleet을 승인하고 AgentCore Runtime을 quarantine하는 GA 거버넌스 면이다. AWS의 fleet view 발표도 중앙 뷰, 조직 risk data, one-click/API quarantine을 GA 범위로 설명한다.[4] R32의 Continuum for agents는 AWS·Azure·Google Cloud에서 미등록 agent의 존재와 구성 evidence를 찾는 gated-preview discovery 면이다. Registry가 모든 멀티클라우드 workload를 직접 scan한다고 말하거나, Continuum이 Registry approval을 대신한다고 말하면 두 제품의 책임이 뒤섞인다.

Continuum for threats의 조사·containment는 별도 기능이다. agent discovery가 제공하는 모델·도구·identity는 위협 판정이나 자동 격리의 완료 증거가 아니라 policy review 입력이다. 실제 변경·차단은 승인된 control plane에서 수행해야 한다.

## 멀티클라우드 inventory의 identity 규칙

세 cloud에서 같은 논리적 에이전트가 여러 복제본으로 실행될 수 있다. 반대로 이름은 같지만 서로 다른 팀·환경의 에이전트일 수도 있다. 단일 display name으로 병합하면 claim과 remediation이 잘못된 대상에 적용된다.

내부 canonical ID는 cloud, tenant/account/project, runtime type, workload UID, deployment artifact digest를 조합해 만드는 편이 안전하다. logical agent group은 별도 관계로 표현한다. 예를 들어 production과 staging, 여러 Region replica, active-passive 배포는 같은 제품 계열이어도 독립 실행 단위다.

각 발견 레코드에는 다음을 요구할 수 있다.

- provider 원본 resource ID와 account boundary
- workload·revision·image 또는 function version
- 실행 identity와 impersonation chain
- model endpoint와 호출 주체
- tool endpoint와 credential source
- 최초·최종 관측 시각과 evidence timestamp
- Continuum classification version
- Registry publication·claim 상태

이 필드명은 조직의 내부 운영 제안이다. AWS가 보장하는 API schema와 구별되도록 문서에서 명시해야 한다.

## shadow discovery는 구매보다 탐지율 계약부터 만든다

이 기능은 아직 gated preview다. AWS·Azure·Google Cloud에 에이전트가 분산돼 있고 기존 원장 밖 workload가 실제 문제이며, 네 preview 리전 중 하나로 metadata와 evidence를 모을 수 있는 조직만 **격리된 pilot**을 진행하는 편이 맞다.[1] AWS EKS만 운영하고 이미 deployment label과 Registry 절차가 잘 정착된 조직은 추가 발견 이득이 작을 수 있으므로 대기한다. 데이터 처리 위치·보존·삭제, cloud별 최소 read action, framework/runtime coverage를 AWS와 계약 또는 preview onboarding에서 확인하지 못한 조직도 기다려야 한다.

편의성은 sensor 설치나 개발자 code change 없이 세 cloud의 후보를 한 inventory로 조사하는 데 있다.[1][2] 대신 연결 principal, subscription·project 범위, 원본 audit log, canonical identity, owner claim workflow를 새로 운영한다. 실제 revoke와 policy 수정은 계속 각 cloud control plane에서 해야 하므로 “한 번 연결하면 한곳에서 remediation”하는 제품이 아니다. 롤백 가능성을 위해 Continuum record를 기존 CMDB ID와 매핑하고, 연결 해제 전 원본 credential 폐기·cached evidence 보존 또는 삭제·미처리 claim 내보내기를 시험한다.

AWS는 발견률, 오탐률, 최초 관측 시간, 갱신 주기, 지원 framework 수를 공개하지 않았다. 성능 판단은 화면 로딩 시간이 아니라 inventory operational time으로 한다. known-positive·negative fixture를 cloud와 runtime별로 배치하고 `배포→최초 관측`, `revision 변경→갱신`, `삭제→stale 전환`, `발견→owner claim 완료`의 p50·p95를 잰다. 기존 수동 조사 시간도 같은 기간에 기록하되, 발견 수 증가를 생산성 향상으로 바꾸지 않는다. 더 많은 후보가 오히려 analyst 검토 시간을 늘릴 수 있기 때문이다.

preview 가격과 GA 이후 가격, 수집 metadata 저장량, cross-cloud API 호출·egress의 완전한 요금은 공개 자료에서 확정할 수 없다. 비용 원장은 `월 총비용 = 확인된 Continuum 요금(미공개면 unknown) + Azure/GCP/AWS audit·API 비용 + cross-cloud 전송 + evidence 저장·보존 + analyst triage 시간 + cloud별 remediation 시간 + 기존 inventory 병행 비용`으로 계산한다. 절약분은 제거된 sensor 운영비와 수동 탐색 시간으로 별도 기록하고 총비용에서 자동 차감하지 않는다. recall이 낮으면 기존 도구를 제거할 수 없어 이중 비용이 계속된다.

pilot 합격선은 숫자로 고정한다. 30일 동안 각 cloud·runtime별 known-positive를 최소 20개씩 두고 전체 recall 95% 이상이면서 어느 한 cohort도 90% 아래로 내려가지 않아야 한다. known-negative false-positive rate는 2% 이하, 배포 뒤 최초 관측 p95는 조직이 정한 inventory SLO(예: 60분) 이내, 삭제 뒤 stale 전환 p95는 24시간 이내로 둔다. 발견 레코드의 100%가 identity·permission·model·tool 중 어떤 근거로 분류됐는지 원본 evidence에 연결되고, EKS 게시·claim·approval을 혼동한 자동 승인이 0건이어야 한다. 이 기준을 두 주 연속 통과하면 보완 inventory로 채택하고, 미통과하면 기존 원장을 권위 원장으로 유지한다. 완전 대체는 GA 상태와 가격, 지원 matrix, 삭제 계약이 나온 뒤 다시 결정한다.

Continuum for agents의 의미는 중앙 registry에 이미 들어온 리소스를 다시 나열하는 데 있지 않다. 등록을 우회한 workload를 멀티클라우드에서 찾아 identity와 권한 근거를 만드는 데 있다. 동시에 gated preview에는 탐지 coverage와 갱신 계약이 공개돼 있지 않다. 그러므로 발견된 에이전트 수가 아니라 무엇을 놓쳤고 그 누락을 어느 비용으로 줄였는지가 채택의 근거다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/aws-continuum-for-agents-gated-preview/
[2] https://aws.amazon.com/blogs/aws/aws-is-making-a-higher-standard-of-security-possible
[3] https://aws.amazon.com/continuum/features/
[4] https://aws.amazon.com/about-aws/whats-new/2026/12/aws-agent-registry-fleet-view-governance/
