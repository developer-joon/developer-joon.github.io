---
title: "AgentCore 비용 가시성은 청구서가 아니다: agent·session·fleet 원장 설계"
date: 2026-12-08 06:10:00 +09:00
categories: ["AI 에이전트"]
description: "AgentCore의 preview 비용 추정치를 Cost Explorer 청구 근거와 분리하고, agent·session·fleet 비용을 운영하는 증거 등급별 원장과 10x·3x 평가 가격 변경의 해석법을 제안한다."
featured_image: "https://picsum.photos/seed/agentcore-agent-fleet-cost-visibility-ledger/1600/900"
tags: ["Amazon Bedrock AgentCore", "FinOps", "Cost Explorer", "OpenTelemetry", "CloudWatch", "Agent Registry"]
---

![모래사장의 수건 위에 두 사람이 누워 있고 음료가 놓여 있다](https://picsum.photos/seed/agentcore-agent-fleet-cost-visibility-ledger/1600/900)

AgentCore에 agent·session·AWS account별 비용을 보는 화면이 추가됐다. AgentCore Observability는 model inference, compute, memory, gateway, tools로 나눈 **예상 비용**을 session·trace·span 단위로 보여주며, AWS Agent Registry는 여러 계정의 AgentCore Runtime agent 비용과 사용량을 fleet view로 모은다. 두 비용 가시성 기능은 preview이고, Observability 화면은 오리건·버지니아 북부·오하이오에서 제공된다.[1]

여기서 가장 위험한 오독은 화면에 보이는 숫자를 최종 청구서로 취급하는 것이다. 공식 문서도 비용 운영을 한 경로로 설명하지 않는다. Bedrock IAM principal attribution과 Cost Explorer는 billing-grade allocation, model invocation log는 실시간 분석, OTEL span과 metric filter는 운영 alarm에 적합한 서로 다른 접근법으로 제시된다.[2] 세 경로의 목적, 지연, 누락 가능성을 구분해야 agent 단위 원장이 재무 원장과 충돌하지 않는다.

AgentCore 가격표도 Runtime, Gateway, Policy, Identity, Observability, Evaluations를 서로 다른 meter로 설명한다.[3] 따라서 새 화면의 합계를 하나의 제품 단가로 역산해서는 안 된다.

여기서 다루는 운영 질문은 preview 추정치를 어떤 조건에서 청구 근거로 승격할 것인가다. 새로운 preview 화면을 도입할 때 어떤 값을 추정치로 저장하고, 어떤 값만 청구 근거로 승격하며, 공급자가 발표한 evaluator 가격 인하를 어떻게 월 비용 시나리오에 반영할지 설명하는 운영 설계다.

이 기능의 성능 효과도 청구 절감과 분리한다. AWS는 화면 도입 전후의 FinOps 조사시간, dashboard 응답 p95, 누락률 감소를 발표하지 않았다. pilot에서는 비용 이상 탐지부터 담당 agent·session 식별까지 걸린 시간, 수동 로그 조인 횟수, estimate 생성 지연, reconciliation 작업시간을 기존 Cost Explorer·로그 절차와 같은 기간에 비교한다. 빨라졌다는 결론은 이 측정 뒤에만 낸다.

## 하나의 ‘비용’ 열로는 부족하다

agent 비용을 보려는 질문은 사실 세 가지다.

1. **지금 어떤 session이 비정상적으로 비싼가?** 수분 내 탐지와 중단 판단이 중요하다.
2. **지난달 어느 팀에 얼마를 chargeback할 것인가?** 청구 기간과 계정 원장에 맞는 정확성이 중요하다.
3. **fleet 전체에서 어느 agent·모델·도구가 비용 구조를 바꾸는가?** 여러 계정의 비교 가능한 분류가 중요하다.

첫 질문에는 near-real-time estimate와 OTEL이 유용하다. 두 번째에는 Cost Explorer의 billing data가 필요하다. 세 번째에는 Registry의 fleet view와 조직 표준 태그가 필요하다. 한 숫자를 세 질문에 재사용하면 빠른 값은 청구 정확성을 잃고, 정확한 값은 운영 대응이 늦어진다.

원장에는 적어도 다음 필드를 구분해 저장한다.

| 필드 | 의미 |
|---|---|
| `estimated_cost` | Observability 또는 내부 단가표로 계산한 잠정값 |
| `billed_cost` | Cost Explorer에서 확정 기간·통화로 읽은 청구 근거 |
| `usage_quantity` | token, CPU-second, GB-second, Gateway operation 등 원시 사용량 |
| `evidence_source` | span, invocation log, Cost Explorer, provider invoice |
| `coverage` | 관측된 구성 요소와 누락된 구성 요소 |
| `price_version` | 계산에 적용한 서비스·모델·provider 단가의 유효 시점 |
| `allocation_key` | account, IAM principal, agent, session, team, cost center |
| `reconciliation_state` | estimated, provisional, reconciled, disputed |

`estimated_cost`를 나중에 `billed_cost`로 덮어쓰지 않는다. 둘을 함께 보존하고 차이를 설명해야 추정 모델을 개선할 수 있다.

## 추정치가 청구서와 달라지는 이유

AgentCore Runtime은 agent별 compute를 계측할 수 있지만, AgentCore는 특정 모델 공급자에 종속되지 않는다. agent가 Bedrock뿐 아니라 Anthropic, OpenAI 또는 다른 endpoint를 직접 호출할 수 있고, 외부 provider의 token 청구는 해당 provider 계정에 집계될 수 있다. 공식 비용 문서는 이 때문에 model provider의 합계 청구만으로 어느 agent가 얼마를 썼는지 알기 어렵다고 설명한다.[2]

차이는 다음 경로에서 생긴다.

- OTEL span이 sampling되거나 instrumentation 누락으로 생성되지 않는다.
- model call은 기록됐지만 cache hit, batch, output-token burndown 같은 가격 규칙이 단순 token 곱셈과 다르다.
- 외부 provider 단가가 바뀌었는데 estimate의 price table은 이전 버전이다.
- Runtime compute, Memory, Gateway, tool API, CloudWatch, S3/ECR 비용의 시간 단위가 다르다.
- 실패한 요청, retry, streaming 중단의 과금 규칙이 telemetry 상태와 다르다.
- discount, commitment, credit, tax, 환율은 session span에 배분하기 어렵다.
- 하나의 session이 여러 agent·tool·account를 거치면서 correlation이 끊긴다.

따라서 preview 화면의 합계가 invoice와 맞지 않는다고 곧바로 버그로 판정할 수는 없다. 우선 범위를 비교해야 한다. 양쪽이 같은 기간, 통화, 계정, 서비스, 가격 유효일, 할인 전후 기준을 쓰는지 확인한다.

## 세 가지 증거 등급

### 1. billing-grade: IAM principal과 Cost Explorer

Bedrock은 inference request의 caller IAM principal을 기록하고 이 정보가 Cost Explorer의 비용 할당으로 이어진다. 공식 문서는 이 경로를 코드 변경 없는 billing-grade allocation으로 소개한다.[2] Runtime마다 별도 IAM role을 쓰면 agent 단위 비용 키를 만들기 쉽다. 여러 agent가 같은 role을 공유하면 정확한 배분이 어려워진다.

이 경로의 장점은 AWS 청구 원장과 맞춘다는 점이다. 단점은 지연이 있고, session·trace처럼 세밀한 운영 문맥이 부족하다는 점이다. 그래서 월말 chargeback에는 쓰되 실시간 runaway session 차단 신호로 사용하지 않는다. role naming과 cost allocation tag를 조직 정책으로 명시하고, role 재사용을 예외 승인 대상으로 두는 편이 낫다.

### 2. near-real-time: model invocation log

Bedrock model invocation log에는 request·response token과 모델 호출 문맥을 남길 수 있다. Logs Insights로 agent별 사용량을 빠르게 계산할 수 있지만, 로그 설정과 권한, 민감정보 처리, 지원 모델을 확인해야 한다.[2] prompt나 response 원문을 비용 계산 때문에 무조건 저장해서는 안 된다. 비용 원장에는 token 수와 model ID, request ID만 필요할 수 있다.

invocation log 기반 계산에는 가격표 버전을 명시한다. 같은 model ID도 geography, inference profile, cache, batch 여부에 따라 단가나 처리 규칙이 다를 수 있다. 계산 함수는 “현재 가격”을 과거 사용량에 소급 적용하지 않고, 호출 시점의 유효 단가를 참조해야 한다.

### 3. operational: OTEL span과 alarm

AgentCore Runtime의 OTEL span은 trace·span과 token 사용량을 운영 문맥에 연결하고, CloudWatch metric filter와 alarm으로 threshold를 감시하는 데 적합하다.[2] 그러나 span이 sampling될 수 있고 SDK가 실제 관측한 범위에 한정되므로 최종 청구 근거로 격상하면 안 된다.

alarm은 금액보다 변화율과 절대 ceiling을 함께 본다. 예를 들어 agent별 15분 예상 비용, session당 token, tool retry 횟수, Runtime duration을 각각 감시한다. estimate가 누락돼도 원시 사용량 급증으로 잡을 수 있게 두 종류의 조건을 둔다. alarm이 울리면 즉시 “청구 초과”라고 선언하지 않고, 해당 session을 제한한 뒤 invocation log와 Cost Explorer를 순차 확인한다.

## agent·session·fleet 키를 잃지 않는 법

모든 telemetry에 하나의 상관관계 키가 필요하다. 추천 구조는 `organization/account/runtime/agent/session/trace/span` 계층이다. 모델 호출과 Gateway tool call에 `agent_id`, `session_id`, `trace_id`를 전달하고, 허용된 범위에서 Runtime role과 Registry resource ID를 함께 기록한다.

fleet view는 여러 계정의 agent를 한 화면에 모으는 기능이지만, 조직의 비용 분류 체계를 자동으로 만들어 주지는 않는다. Agent Registry의 새 fleet view는 AgentCore Runtime뿐 아니라 Gateway, Amazon Quick, EKS, AWS DevOps Agent의 발견·위험 신호·quarantine 같은 관리 기능을 넓힌다.[4] 하지만 이번 비용 기능의 launch 설명은 AgentCore Runtime agent의 여러 계정 비용과 사용량을 중심으로 한다.[1] 발견된 모든 agent가 동일한 비용 coverage를 가진다고 가정하면 안 된다.

fleet 원장에는 `coverage_status`를 둔다. 예를 들어 `runtime_full`, `model_only`, `external_provider_partial`, `unattributed`처럼 분류한다. coverage가 다른 agent를 단순 총액 순으로 비교하지 않는다. 외부 provider invoice와 내부 telemetry를 연결하지 못한 agent는 관측 불완전으로 표시한다. 낮은 비용으로 판정해서는 안 된다.

## 10x·3x는 무엇을 뜻하는가

발표는 AgentCore Evaluations의 built-in evaluator 가격을 **10분의 1(10x 인하)**, custom evaluator 가격을 **3분의 1(3x 인하)**로 낮췄다고 명시한다.[1] 이는 공급자 단가 변화다. “모든 agent 평가 비용이 90%와 67% 줄었다”거나 “고객 전체 청구액이 그만큼 줄었다”는 측정 결과로 제시되지 않았다.

월 비용은 다음처럼 구성 요소를 구분해 계산한다.

`평가 월비용 = built-in 평가 사용량 × 새 built-in 단가 + custom 평가 사용량 × 새 custom 단가 + 평가가 소비한 모델·저장·관측 비용`

built-in만 쓰던 workload라면 해당 evaluator 항목의 단가 효과는 크게 나타날 수 있다. custom 비중이 높거나 evaluator가 긴 model output을 소비하면 전체 절감률은 다르다. 가격 인하로 평가 빈도를 늘리면 월 지출이 오히려 증가할 수도 있다. “모든 session을 평가할 수 있다”는 공급자 메시지는 기술·경제적 가능성에 대한 주장이지, 각 조직에서 품질 손실 없이 전수 평가가 최적이라는 결론이 아니다.

AgentCore 가격표는 Runtime의 CPU·memory, Gateway operation, Policy authorization, Identity request, Observability의 CloudWatch ingestion·storage·query, Evaluations 등 meter를 각각 설명한다.[3] 비용 시나리오는 이 meter를 숨기지 않아야 한다. Evaluations 단가만 낮아져도 관련 trace 보존과 CloudWatch query 비용은 별개로 남는다.

## reconciliation을 월말 한 번만 하지 않는다

권장 주기는 세 단계다.

**매시간**에는 Observability estimate와 OTEL usage를 집계한다. 누락률, span sampling 설정, 외부 provider coverage를 함께 기록한다. 이 단계의 상태는 `estimated`다.

**매일**에는 model invocation log와 estimate를 대조한다. model ID, token, cache, failure, retry를 확인하고 단가표 버전 오류를 수정한다. 상태를 `provisional`로 올릴 수 있지만 아직 chargeback하지 않는다.

**청구 기간 종료 후**에는 Cost Explorer와 provider invoice를 가져와 account·IAM principal 기준으로 맞춘다. estimate와 차이를 agent·meter별로 분해하고, 설명 가능한 범위에서 `reconciled`로 승격한다. 차이가 threshold를 넘거나 attribution key가 사라졌다면 `disputed`로 남긴다.

원장 SQL이나 대시보드는 `SUM(cost)` 하나만 제공하지 말고 `SUM(estimated_cost)`, `SUM(billed_cost)`, `coverage_ratio`, `reconciliation_delta`를 함께 보여줘야 한다. 사용자는 숫자의 증거 등급을 화면에서 구분할 수 있어야 한다.

## 실패를 가정한 운영 규칙

비용 telemetry가 끊겼을 때 agent 실행을 모두 중단할지는 업무 위험에 따라 결정한다. 결제·대규모 batch처럼 비용 폭주 위험이 큰 흐름은 관측 부재 자체를 차단 조건으로 둘 수 있다. 고객 지원처럼 가용성이 더 중요한 흐름은 호출량·session duration의 보수적 hard cap을 적용하고 telemetry 복구까지 신규 batch를 줄일 수 있다.

어느 쪽이든 “데이터 없음=비용 0”은 금지한다. estimate가 누락되면 이전 상한 또는 원시 usage를 이용해 보수적으로 예약하고, 원장 상태를 `unattributed`로 둔다. Registry에서 agent를 발견했지만 cost view가 비어 있는 경우도 같은 원칙을 적용한다.

preview 기능 자체의 API와 계산 방식은 바뀔 수 있다. dashboard export를 유일한 보존 경로로 삼지 말고 원시 usage와 가격 버전을 조직 계정에 보관한다. GA 전후의 schema 변화가 reconciliation을 깨뜨리지 않도록 parser와 field mapping을 버전 관리한다.

연동 자체는 새 dashboard를 켜는 것보다 어렵다. Runtime별 IAM principal, Bedrock invocation log, OTEL correlation key, Registry account 연결, Cost Explorer export 권한을 맞춰야 한다. 조회 role에는 원장에 필요한 read 권한만 주고 prompt·response 원문 접근을 분리한다. preview를 중단할 때는 agent 실행을 되돌릴 필요가 없다. estimate ingest와 alarm만 끄고 원시 usage·price version·reconciliation history는 보존한 채 Cost Explorer/provider invoice 경로로 복귀한다. 이 rollback을 가능하게 하려면 preview 전용 field를 재무 원장의 필수 키로 만들지 않는다.

## 비용 원장을 승격할 조건

- Observability 숫자를 `estimated_cost`로 명시하고 청구 필드와 구분했는가.
- Runtime별 IAM role로 billing attribution을 구분했는가.
- invocation log에 필요한 사용량만 남기고 prompt·response 보존을 최소화했는가.
- OTEL sampling률과 누락률을 비용 coverage에 반영했는가.
- 외부 model/tool provider invoice를 별도 원장으로 연결했는가.
- Runtime, Memory, Gateway, tools, Observability, model을 각각 meter로 기록했는가.
- 가격표의 유효일·리전·inference profile·cache 규칙을 명시했는가.
- 10x·3x를 단가 인하로만 표현하고 실제 월 절감률은 시나리오로 계산했는가.
- fleet 비교에서 관측 coverage가 다른 agent를 표시했는가.
- estimate와 invoice 차이에 threshold와 분쟁 처리 절차가 있는가.
- 2개 청구 주기 동안 coverage ratio와 reconciliation delta가 팀의 허용 기준을 지키고, 이상 비용 조사시간이 기존 절차보다 측정 가능하게 줄었는가.

새 비용 화면의 진짜 효용은 청구서를 대체하는 데 있지 않다. session 수준에서 이상 징후를 빨리 찾고, agent와 fleet 단위로 설명 가능한 attribution 후보를 만드는 데 있다. 최종 청구는 Cost Explorer와 provider invoice가 맡고, invocation log와 OTEL은 속도와 운영 문맥을 제공한다. 이 증거 등급을 보존하면 preview estimate를 유용하게 쓰면서도 재무 원장을 오염시키지 않을 수 있다.

결정은 **pilot**이 기본이다. 세 리전 밖이거나 principal 분리가 불가능하면 wait한다. 두 청구 주기 연속으로 원장 coverage·차이·조사시간 기준을 통과하면 운영 탐지에는 adopt하되, chargeback의 최종 근거는 계속 billing-grade 원장으로 제한한다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/agentcore-agent-fleet-cost-visibility/
[2] https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/observability-per-agent-cost.html
[3] https://aws.amazon.com/bedrock/agentcore/pricing/
[4] https://aws.amazon.com/about-aws/whats-new/2026/12/aws-agent-registry-fleet-view-governance/
