---
title: "에이전트 한 화면이 곧 통제는 아니다: AWS Agent Registry fleet view의 GA·Preview 경계"
date: 2026-12-08 07:20:00 +09:00
categories: ["AI 보안"]
description: "AWS Agent Registry fleet view의 GA 범위와 shadow discovery·비용 가시성 Preview를 분리하고, 발견·승인·격리·복구 상태를 운영 증거로 관리하는 방법을 정리한다."
featured_image: "https://picsum.photos/seed/aws-agent-registry-fleet-view-ga-preview-governance-boundary/1600/900"
tags: ["AWS Agent Registry", "AgentCore", "Fleet View", "Governance", "Quarantine", "Preview"]
---

![나무와 풀밭 사이로 곧게 뻗은 좁은 산책로](https://picsum.photos/seed/aws-agent-registry-fleet-view-ga-preview-governance-boundary/1600/900)

AWS Agent Registry의 fleet view는 AWS Organizations 안에서 실행되는 에이전트를 중앙에서 보고 관리하는 기능이다. 기존에 자동으로 찾던 AgentCore Runtime과 AgentCore Gateway에 더해 Amazon Quick, Amazon EKS, AWS DevOps Agent의 기록을 한 화면에 모은다. 관리자는 조직 고유의 위험 데이터를 레코드에 붙여 승인 흐름에 사용할 수 있고, AgentCore Runtime 에이전트를 클릭 한 번이나 API 호출로 격리할 수 있다. 격리하면 실행 중인 세션을 끝내고 재승격 전까지 새 세션을 막는다.[1]

출시 상태는 기능별로 읽어야 한다. **fleet view와 중앙 거버넌스는 GA**다. 반면 Continuum과 연결된 미등록 EKS 에이전트 발견, fleet 비용·사용량, 일부 identity·visibility 관련 필드는 별도 Preview다. 한 화면에 함께 표시돼도 안정성·리전·정확도 계약은 기능마다 다르다. Registry는 서로 다른 증거 등급을 가진 레코드를 발견→검토→승인→격리→재승격 상태로 관리하는 운영 면이다.

## 관측 fleet와 발행 catalog가 만나는 지점

AWS Agent Registry는 MCP 서버, 도구, 에이전트, 스킬, 사용자 정의 리소스를 레코드로 발행하고, 승인된 항목을 사람과 에이전트가 검색하도록 하는 관리형 discovery 서비스다. 내부 거버넌스 면에서는 조직 안의 승인 레코드를 제공하고, public discovery 면에서는 검증된 Publisher와 추가 승인을 거쳐 조직 밖 검색에 공개할 수 있다. Registry에는 IAM 또는 기업 IdP의 JWT를 이용한 검색 권한, 승인 workflow, hybrid search, MCP endpoint가 있다.[2]

여기서 fleet view는 “무엇이 실제로 실행되고 있는가”를 운영자가 보는 관측·거버넌스 면이다. Registry catalog는 “어떤 리소스를 누구에게 검색 가능하게 할 것인가”를 다루는 발행·큐레이션 면이다. 실행 중인 에이전트의 발견은 catalog 승인을 자동 생성하지 않으며, catalog 승인도 현재 실행 상태의 건강성을 보증하지 않는다.

운영 데이터 모델에는 최소한 다음 축이 필요하다.

| 축 | 예시 상태 | 증거 |
|---|---|---|
| 발견 | observed, stale, missing | source service, account, Region, last seen |
| 소유권 | unclaimed, claimed | owner, team, claim record |
| 큐레이션 | pending, approved, rejected, deprecated | reviewer, policy version, decision time |
| 실행 통제 | active, quarantined, reinstatement pending | quarantine API event, terminated session 수, block 상태 |
| 비용 | unavailable, estimated, billing-reconciled | 집계 창, source, 통화, Cost Explorer 대조 |
| 기능 성숙도 | GA, preview | 기능별 출시 상태와 Region |

이 축들을 `approved=true` 하나로 압축하면 사고가 생긴다. 승인됐지만 지금은 격리된 에이전트, 발견됐지만 owner가 없는 EKS workload, catalog에는 있으나 관측이 오래된 레코드, 비용 추정치가 아직 없는 GA 에이전트를 표현할 수 없기 때문이다.

## 발견 방식이 서비스마다 다르다

fleet view가 여러 AWS 서비스를 한 화면에 모으더라도 모든 레코드가 같은 방식으로 생성되지는 않는다. AgentCore Runtime과 Gateway는 Registry가 자동으로 찾는 관리형 자원이다. EKS 에이전트는 배포 label을 이용해 선언하는 경로가 있으며, Continuum 통합으로 등록되지 않은 shadow agent를 찾는 경로는 Preview다. Quick과 DevOps Agent도 관리 서비스의 자원 정보가 들어온다. 이 차이는 레코드의 신뢰도와 갱신 주기를 결정한다.

따라서 각 레코드에는 `discovery_source`, `discovery_mode`, `last_observed_at`, `evidence_ref`, `preview_feature` 같은 내부 필드를 두는 편이 낫다. 이 이름은 AWS API 필드가 아니라 조직이 운영을 위해 만든 내부 스키마다. 예를 들어 수동 발행 레코드에는 소유자의 설명이 풍부하지만 실제 실행 여부가 오래됐을 수 있다. 반대로 자동 발견 레코드는 실행 증거가 강해도 업무 목적과 owner가 비어 있을 수 있다.

AWS 밖에서 실행되는 에이전트까지 fleet view가 자동으로 찾는다고 확대해서도 안 된다. 멀티클라우드 shadow discovery는 Continuum for agents의 별도 gated preview다. Registry 발표의 GA 범위는 AWS 조직 안의 fleet view와 거버넌스이며, 외부 클라우드 발견 결과가 들어오는 경로는 다른 제품·상태·권한 계약이다. R31의 핵심 질문은 “무엇을 발견할 수 있는가”보다 “AWS fleet 레코드를 어떤 근거로 승인하고 격리할 것인가”다.

## 격리는 강력하지만 적용 범위가 한정된다

발표문에서 가장 직접적인 통제는 AgentCore Runtime 에이전트의 quarantine이다. API 또는 콘솔로 격리하면 실행 중인 세션을 종료하고 새 세션을 막으며, 재승격하기 전까지 차단 상태를 유지한다.[1] 이는 단순히 목록에 경고 배지를 붙이는 것보다 강한 조치다. 적용 대상은 AgentCore Runtime 에이전트이며 fleet view의 모든 제품으로 확대되지 않는다.

운영 절차는 최소 세 단계로 나눠야 한다.

1. **격리 전 증거 캡처**: 레코드 ID, 실행 환경, 현재 세션, 최근 배포 digest, 위험 신호, owner, 조사 티켓을 저장한다.
2. **격리 효과 확인**: 기존 세션이 종료됐는지, 새 세션 생성이 실제로 거부되는지, 다른 Runtime이나 계정의 동명 에이전트는 영향받지 않았는지 확인한다.
3. **재승격 조건 검토**: 수정된 artifact, 권한 축소, 회귀 테스트, owner 승인과 만료 시간을 확인한 뒤 별도 결정으로 복구한다.

격리 API의 성공 응답만으로 효과를 확정하면 안 된다. 통제면 이벤트와 실행면 관찰을 연결해야 한다. CloudTrail의 변경 이벤트, Runtime 세션 상태, 이후 invocation 거부, 배포 artifact 식별자를 같은 incident correlation ID로 묶어야 한다. 또한 에이전트가 호출하던 Gateway, 외부 도구, 큐에 이미 남긴 작업, 별도 credential session은 Registry 격리의 직접 범위 밖일 수 있다. 이들 후속 효과는 서비스별 통제로 정리해야 한다.

## 승인 workflow에는 조직의 위험 신호를 넣되 출처를 보존한다

fleet view는 조직이 만든 risk data를 에이전트 레코드에 추가하고 production 승인 workflow에 사용할 수 있게 한다.[1] 유용한 기능이지만, 단일 risk score를 만드는 순간 근거가 사라질 수 있다. 정적 분석 결과, 모델 평가, IAM 권한 폭, 데이터 민감도, owner 응답 여부, 최근 사고 이력은 서로 다른 시간과 의미를 갖는다.

위험 신호는 `value`만 저장하지 말고 source, observed time, scope, policy version, expiry, evidence link를 함께 보관해야 한다. 예를 들어 “high privilege”는 실제 effective permission 분석인지, 선언된 IAM policy의 정적 분류인지 구분해야 한다. “evaluation passed”도 어떤 dataset·모델·도구·버전에서 어떤 threshold를 통과했는지 없으면 재승격 근거가 되지 못한다.

승인 정책은 GA 레코드와 Preview 증거의 실패 의미도 다르게 취급해야 한다. Preview 비용 값의 공백은 에이전트 존재 여부와 무관하다. shadow discovery Preview의 레코드 공백도 미등록 에이전트의 부재를 증명하지 못한다. 증거가 없을 때는 `not observed`로 남기고 `absent`로 승격하지 않는 것이 안전하다.

## GA 리전과 기능별 리전을 따로 본다

현재 AgentCore 리전 표에서 AWS Agent Registry는 버지니아 북부, 오하이오, 오리건, 프랑크푸르트, 아일랜드, 런던, 시드니, 도쿄, 캐나다 중부, GovCloud US-West에 표시된다.[3] 발표문은 fleet view가 Registry 지원 리전에서 GA라고 설명한다. 이 목록을 “AgentCore의 모든 기능이 같은 리전에서 제공된다”로 읽으면 안 된다. Runtime, Gateway, Identity, Observability, Registry는 표의 지원 셀이 서로 다르다.

특히 서울은 AgentCore의 여러 기능을 지원하지만 현재 표에서 Registry 지원으로 표시되지 않는다. 다중 리전 조직이라면 fleet view의 홈 리전, 발견 대상 자원의 리전, 조직 데이터가 처리되는 위치, 운영자의 SSO 경로를 구분해야 한다. GovCloud에서는 Registry가 표시되더라도 Continuum의 gated preview나 commercial Region의 비용 기능을 동일하게 가정해서는 안 된다.

배포 전에는 정적 문서만 복사하지 말고 대상 계정과 리전에서 API·콘솔 기능을 확인해야 한다. 이 글은 실제 계정에서 기능을 실행한 결과가 아니라 공식 발표와 문서에 기반한 운영 설계다.

## 비용 추정치를 청구 원장과 대조하는 법

fleet-level cost and usage는 별도 Preview다. AWS 발표에 따르면 Registry는 AgentCore Runtime 에이전트의 비용·사용량을 여러 AWS 계정에서 한 화면에 보여 주며, AgentCore Observability는 session·trace·span의 예상 비용을 모델 추론, compute, memory, gateway, tools로 나눠 표시한다. 둘 다 Preview이고 지원 리전은 버지니아 북부, 오하이오, 오리건이다.[4]

fleet view의 비용 열에는 GA 거버넌스 상태와 별개로 `estimated`, `sampled`, `unavailable`, `billing-reconciled` 같은 증거 등급을 붙인다. 그래야 운영자가 near-real-time 추정치를 최종 chargeback 금액으로 오해하지 않는다. OTEL span이 sampling될 수 있고 provider별 token 가격 매핑이 달라질 수 있다는 점도 고려해야 한다.

권장 원장은 세 층으로 구성한다.

- 운영 알림: Observability 추정치와 CloudWatch threshold
- 팀별 분석: agent·session·trace·account의 내부 attribution
- 재무 결산: IAM principal attribution, Cost Explorer, 청구 데이터와의 월말 대조

평가 단가가 built-in evaluator는 10분의 1, custom evaluator는 3분의 1로 바뀌었다는 같은 발표의 수치는 공급자 가격 변경이다. fleet view의 성능이나 조직의 실제 총비용 절감률은 호출량과 evaluator 구성으로 따로 측정한다.

## GA 화면은 채택하되 Preview 열은 결재 근거에서 분리한다

fleet view의 도입 결정은 세 갈래가 적절하다. AgentCore Runtime·Gateway와 발표에 명시된 AWS 서비스가 이미 여러 계정에 흩어져 있고, Registry 지원 리전에서 owner 확인과 quarantine을 운영할 팀이 있다면 **GA 거버넌스 면은 채택**할 수 있다. 반면 Continuum shadow discovery와 fleet 비용 열은 별도 Preview이므로 **제한된 pilot**에만 쓴다. 서울 단일 리전 조직, AWS 밖 에이전트까지 Registry가 직접 찾을 것이라고 기대하는 조직, 격리 뒤 Gateway·도구·credential을 끊을 별도 절차가 없는 조직은 **기다리는 편**이 낫다.[1][3][4]

편의성 이득은 여러 계정의 레코드와 승인·격리를 한 화면에 모으는 데 있다. 그러나 초기 작업은 사라지지 않는다. Organizations 범위, Registry 홈 리전, 서비스별 발견 방식, owner·risk evidence schema, quarantine 권한, CloudTrail과 Runtime read-back을 연결해야 한다. 기존 CMDB나 catalog를 버리고 한 번에 이관하면 되돌리기 어렵다. 먼저 Registry record ID와 기존 원장 ID를 양방향으로 매핑하고, 30일 동안 두 원장을 병행한 뒤 누락률을 보고 전환한다. 롤백은 Registry 레코드 삭제가 아니라 승인 자동화를 중지하고 기존 원장을 다시 권위 원장으로 삼는 방식이어야 한다.

성능도 쿼리 응답 속도가 아니라 운영 시간으로 측정한다. AWS는 fleet view의 MTTR, inventory 최신성, 승인 처리 시간 절감 수치를 공개하지 않았다. 따라서 도입 전 4주와 pilot 4주에 `신규 에이전트 발견→owner 지정`, `위험 신호 등록→승인`, `격리 요청→기존 세션 종료 확인`, `격리→신규 세션 거부 확인` 시간을 각각 p50·p95로 비교한다. quarantine API 성공 시각만 재면 통제면 속도일 뿐 실제 차단 시간은 아니다.

공개된 자료만으로는 Registry GA 화면과 Preview 비용 가시성의 별도 서비스 요금, API 호출 단가, 저장·보존 과금 여부를 완전한 가격표로 확정할 수 없다. 비용 추정식은 `월 총비용 = Registry에 직접 귀속되는 확인된 요금 + CloudTrail data event + CloudWatch 로그·알람 + PrivateLink/전송 + Cost Explorer·CUR 처리 + 운영자 검토 시간 + 이중 원장 기간의 유지비`로 둔다. 직접 요금이 확인되지 않은 항목은 0으로 가정하지 말고 `unknown`으로 남긴다. Preview 비용 열의 값은 이 식의 입력을 설명하는 관측치이지 최종 청구액이 아니다.[4]

채택 뒤 첫 승격 게이트는 구체적으로 잡을 수 있다. 30일 pilot에서 (1) 대상 AWS 관리형 fleet의 100%가 owner와 `last_observed_at`을 갖고, (2) 표본 quarantine 20건 모두에서 기존 세션 종료와 신규 세션 거부가 5분 안에 read-back되며, (3) 동명·타 계정 에이전트 오격리가 0건이고, (4) Preview 비용 추정치와 청구 원장의 월 집계 차이가 조직 허용치 이내이며, (5) 모든 재승격이 새 evidence와 승인자를 남기면 GA 면을 production 기본 inventory로 승격한다. 하나라도 실패하면 GA 화면은 조회용으로 유지하고 자동 승인·자동 격리는 보류한다.

AWS Agent Registry fleet view의 가치는 “한 화면” 자체보다 서로 흩어진 AWS 에이전트에 공통 운영 언어를 적용할 수 있다는 데 있다. 그 언어의 신뢰도는 GA인 fleet view, Preview인 shadow discovery·비용 필드, 레코드 존재·승인·실행 격리·비용 정확도를 독립 상태로 관리할 때 생긴다. 중앙 목록은 통제의 시작점이며, 실제 채택은 상태 전이의 효과와 총비용을 측정해 승격할 때 완성된다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/aws-agent-registry-fleet-view-governance/
[2] https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry.html
[3] https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agentcore-regions.html
[4] https://aws.amazon.com/about-aws/whats-new/2026/12/agentcore-agent-fleet-cost-visibility/
