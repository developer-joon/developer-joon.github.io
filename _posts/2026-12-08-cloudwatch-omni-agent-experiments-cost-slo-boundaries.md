---
title: "CloudWatch Omni로 에이전트 릴리스 게이트 만들기: 실험·추정 비용·SLO의 실제 범위"
date: "2026-12-08 08:30:00 +09:00"
categories: ["관측성"]
description: "CloudWatch Omni의 Agent Experiments·SLO 정식 기능과 Agent Cost 프리뷰를 릴리스, 추정 비용, 오류 예산 게이트로 분리하고 서울 미지원 경계를 검증한다."
featured_image: "https://picsum.photos/seed/cloudwatch-omni-agent-experiments-cost-slo-boundaries/1600/900"
tags: [CloudWatchOmni, AI에이전트, 실험, 비용관측성, SLO, OpenTelemetry]
---

![밝게 조명된 지하철역의 긴 에스컬레이터를 사람들이 이동한다](https://picsum.photos/seed/cloudwatch-omni-agent-experiments-cost-slo-boundaries/1600/900)

AI 에이전트 운영에서는 품질, 비용, 신뢰성을 한 숫자로 합칠 수 없다. 평가 점수가 좋아도 token 사용량이 급증할 수 있고, 평균 비용이 낮아도 사용자 요청의 tail latency가 SLO를 태울 수 있다. 반대로 error budget이 남아 있다는 이유만으로 새 prompt가 중요한 안전 사례를 통과한다고 말할 수도 없다. CloudWatch Omni의 새 기능은 이 세 문제를 한 제품 화면에 모으지만, 실제 운영에서는 세 개의 서로 다른 gate로 구분해야 한다.

AWS는 2026년 12월 1일 CloudWatch Omni에 Agent Experiments, Agent Cost visibility, Service Level Objectives를 추가했다고 발표했다. 여기서 lifecycle 상태는 같지 않다. Agent Experiments와 SLO는 정식 기능이고, Agent Cost는 프리뷰다. “CloudWatch Omni AI 관측성 세트가 모두 GA”라고 쓰면 비용 기능의 상태를 잘못 전달한다.[1]

세 기능의 역할은 다음처럼 나누는 것이 안전하다.

- **릴리스 전**: Agent Experiments로 control과 candidate를 같은 dataset·evaluator로 비교한다.
- **프로덕션 비용**: Agent Cost로 CloudWatch에 도달한 적격 span에서 정가 기반 비용을 추정한다.
- **운영 신뢰성**: SLO로 availability·latency·custom SLI의 attainment와 error budget, burn rate를 추적한다.

이 연결은 자동으로 완전해지지 않는다. experiment dataset이 실제 traffic을 대표해야 하고, 비용 계산에 필요한 OpenTelemetry attribute가 빠짐없이 들어와야 하며, SLO query가 고객 경험을 반영해야 한다. 데이터가 누락되면 세 화면은 모두 그 누락을 정상처럼 보일 수 있다.

## Gate 1: Agent Experiments는 릴리스 전 회귀 차단 장치다

Agent Experiments에서 version은 새 prompt, 다른 model, 바뀐 tool, 수정된 orchestration처럼 실행 가능한 agent variant다. 한 번의 experiment에서는 한 가지 요소만 바꾸는 것이 좋다. prompt와 model을 동시에 바꾸면 score 변화의 원인을 구분하기 어렵다는 점을 공식 문서도 강조한다.[2]

기본 구조는 dataset의 각 case를 agent에 실행하고 evaluator로 score한 뒤 control run과 비교하는 것이다. 결과는 Passed, Failed, Did not finish 같은 verdict로 남는다. rule을 설정하면 이전에 통과했던 case가 새 version에서 실패했을 때 전체 run을 실패시킬 수 있다. 평균 score만 보는 대신 case-by-case regression을 릴리스 조건으로 만들 수 있다.[1][2]

이 차이는 중요하다. 평균이 올라가도 결제 취소, 권한 요청, 개인정보 처리 같은 핵심 사례 하나가 퇴행할 수 있다. aggregate score는 개선과 퇴행을 상쇄한다. release gate는 전체 평균과 별도로 “이전에 통과한 critical case가 하나라도 실패하면 차단” 같은 규칙을 가져야 한다.

### 실행 표면을 구분해야 한다

공식 발표는 CI pipeline에서 AgentCore Runtime 또는 HTTPS endpoint의 agent를 gate할 수 있다고 설명한다.[1] 그러나 실행 주체가 모두 Omni인 것은 아니다.

- Omni-hosted run은 AgentCore Runtime agent를 대상으로 한다.
- 임의의 접근 가능한 HTTPS endpoint는 SDK가 실행되는 환경에서 호출한다.
- 자체 evaluation code가 계산한 결과를 보고하는 경로도 있다.

따라서 “Omni가 어떤 HTTPS agent든 자기 환경에서 hosted 실행한다”고 표현하면 틀리다. private endpoint, VPN, mTLS, custom header가 필요한 agent는 CI runner 또는 SDK 실행 환경의 network와 credential을 설계해야 한다. experiment 정의가 같아도 호출 위치가 다르면 latency와 접근 가능한 tool이 달라질 수 있다.

### 재현성을 만드는 dataset 계약

experiment를 release gate로 쓰려면 다음을 version control 대상으로 취급한다.

1. dataset version과 case ID
2. 입력, 기대 행동, 금지 행동
3. evaluator 이름과 version
4. score threshold와 regression rule
5. agent prompt/model/tool/orchestration version
6. 외부 tool fixture 또는 snapshot 시점
7. timeout, retry, concurrency 설정
8. control run ID와 마지막 통과 기준

LLM evaluator가 만든 score는 deterministic unit test와 같지 않을 수 있다. 같은 trace도 evaluator model이나 prompt가 바뀌면 score가 달라질 수 있다. 그래서 보안·권한·schema 같은 조건은 가능한 한 rule 기반 evaluator로 두고, 의미 품질은 model evaluator와 human review를 보완적으로 사용하는 편이 낫다. experiment의 Passed는 선택한 dataset과 evaluator 안에서 통과했다는 뜻이지 일반적인 agent 성능 우위를 증명하지 않는다.

### 실행하지 않은 결과를 만들지 않는다

설계 문서에 “candidate가 control보다 12% 향상됐다” 같은 수치를 미리 적어서는 안 된다. 실제 run과 trace가 없다면 결과도 없다. 대신 acceptance criterion을 정의한다. 예를 들어 critical case regression 0건, did-not-finish 0건, 비용 상한 이내, p95 latency 상한 이내처럼 gate를 선언하고 실제 experiment가 반환한 verdict만 기록한다.

## Gate 2: Agent Cost는 청구서 대신 정가 기반 추정치다

Agent Cost는 프리뷰다. 화면은 agent, model, session 또는 model-call span에 기록한 release version 같은 attribute별로 비용을 묶고, 이전의 같은 길이 window와 비교하며, 추정 비용이 threshold에 도달하면 alert를 만들 수 있다. Total, Inference, Evaluations, 가격 정보가 있는 AgentCore resources, session당 평균 같은 card를 제공한다.[3]

여기서 **estimated**를 빼면 안 된다. 계산은 CloudWatch에 도달한 span과 AWS의 list price에 의존한다. 실제 AWS bill, Savings Plans·약정 할인·private pricing, credit, 세금, 전체 인프라 TCO를 나타내지 않는다. provider 정가가 없는 항목은 estimate를 만들 수 없고, telemetry에 잡히지 않는 외부 tool, vector DB, network, human review 비용도 자동으로 더해지지 않는다.

### model call 계산의 prerequisite

공식 범위는 Amazon Bedrock model call을 중심으로 한다. agent가 어디에서 실행되든 span이 CloudWatch에 도달할 수는 있지만 비용 계산에는 적격 OpenTelemetry 구조가 필요하다. 최소한 model ID, CLIENT span, input/output token usage처럼 계산에 필요한 attribute가 있어야 한다. “어디서 실행되는 모든 agent의 모든 model 비용”으로 넓혀 말하면 안 된다.[1][3]

instrumentation checklist는 다음과 같다.

- model call을 CLIENT span으로 기록하는가
- Amazon Bedrock hosted model ID가 정확한가
- input/output token attribute가 존재하는가
- agent, session, release version을 일관된 key로 기록하는가
- evaluation span과 inference span이 구분되는가
- sampling 정책이 비용 합계를 왜곡하지 않는가
- 두 instrumentation library가 같은 호출을 중복 기록하지 않는가
- backfill이 필요한 과거 기간과 신규 telemetry 시작 시점을 구분했는가

이 항목이 하나라도 빠지면 화면에 0 또는 낮은 값이 보여도 비용이 없다는 증거가 아니다. 누락 span은 합계에 들어가지 않는다. sampling된 trace는 관측된 표본이지 전체 호출 원장과 같지 않다. 동일한 Bedrock 호출을 두 library가 각각 CLIENT span으로 만들면 반대로 이중 계산될 수 있다. Agent Cost가 활성화되기 전에 수집된 과거 span에 비용이 소급 기록되지 않는 경계도 고려해야 한다.

### 추정치와 실제 도입비를 같은 식에 넣기

Agent Cost는 빠른 운영 판단용이고 chargeback 원장은 invocation log·원본 span과 Cost Explorer/비용·사용량 데이터로 별도 유지한다. 재현 가능한 내부 견적은 다음처럼 둔다.

`월 총비용 = Σ(적격 Bedrock CLIENT span의 input token×입력 정가 + output token×출력 정가) + evaluation 실행 + 가격 정보가 있는 AgentCore resource + experiment의 control/candidate 반복·retry·did-not-finish + CloudWatch 수집·저장·조회 + cross-Region 전송 + 외부 tool·DB + 운영 인력`

화면이 제공하는 것은 앞부분의 정가 기반 추정 범위이며 나머지 meter와 단가는 해당 서비스 가격표에서 채운다.[3] 서울 workload를 지원 리전으로 보내는 구조라면 전송·residency 검토도 별도 항목이다. sampling·누락 attribute는 과소, 중복 CLIENT span은 과대 추정 원인이다. candidate와 control을 함께 돌리거나 canary와 기존 version을 병행하는 시간도 중복 실행비다. 금액 alert와 함께 `cost-eligible span/전체 invocation`, session당 token·추정 비용, 실제 bill과의 차이를 기록한다.

## Gate 3: SLO는 신뢰성을 직접 보장하는 대신 오류 예산을 계산한다

CloudWatch Omni SLO는 availability, latency 또는 custom PromQL measurement를 바탕으로 request-based 또는 period-based reliability goal을 정의한다. 목표 대비 attainment, remaining error budget, burn rate를 추적하고 error-budget consumption과 burn-rate alert를 만들 수 있다. Slack, PagerDuty, SNS 알림과 Omni AI 또는 DevOps Agent 조사로 이어지는 운영 흐름을 구성할 수 있다.[4]

SLO의 장점은 “장애가 있었는가”를 넘어서 목표를 얼마나 빠르게 소진하는지 보는 데 있다. 짧은 순간의 급격한 burn과 장기간의 완만한 저하를 다른 alert window로 다룰 수 있다. 하지만 SLO가 service reliability를 만들어 주는 것은 아니다. query가 잘못됐거나 telemetry가 빠졌거나 denominator가 부적절하면 attainment가 높아도 사용자는 실패를 겪을 수 있다.

에이전트 서비스에는 최소 세 종류의 SLI가 필요하다.

- **availability**: 유효 요청 중 정책에 맞는 응답 또는 명시된 오류를 반환한 비율
- **latency**: end-to-end 요청이 목표 시간 안에 완료된 비율
- **task correctness proxy**: tool execution 성공, required citation, schema validation, human escalation처럼 운영 중 측정 가능한 조건

세 번째를 “정답률”이라고 과장하면 안 된다. 온라인 telemetry가 포착하는 것은 선택한 proxy다. 실제 업무 성공과 안전성은 experiment dataset, audit, 사용자 feedback을 함께 봐야 한다.

또한 agent 요청의 timeout과 retry를 denominator에서 어떻게 처리할지 정해야 한다. 사용자가 취소한 요청, guardrail이 의도적으로 차단한 요청, downstream tool의 429, model provider 오류를 모두 같은 실패로 볼지 서비스 계약에 맞춰 분류한다. 분류를 바꾸면 SLO가 개선돼 보일 수 있으므로 query와 exclusion도 versioning해야 한다.

## 세 gate를 하나의 릴리스 루프로 연결하기

세 기능을 연결하는 공통 key는 release version, agent ID, session ID, trace ID다. 한 번의 release는 아래 순서로 진행한다.

### 1. 실험

candidate를 유지된 dataset version으로 실행한다. control은 마지막 통과 version이다. critical regression, did-not-finish, aggregate threshold를 확인한다. rule이 실패하면 배포하지 않는다. 실패 trace를 dataset에 추가해 같은 퇴행이 다시 나타나는지 검증한다.[2]

### 2. 비용 canary

통과한 candidate를 작은 traffic에 배포하고 모든 model-call span에 release version을 기록한다. Agent Cost에서 session당 정가 추정치와 token 분포를 이전 version과 비교한다. 이때 estimate coverage도 함께 계산한다. 전체 invocation 수와 cost-eligible span 수를 대조하지 않으면 낮은 비용이 instrumentation 누락인지 최적화인지 알 수 없다.[3]

### 3. SLO canary

같은 release version으로 latency·availability SLI를 구분해 본다. error budget burn이 빠르면 rollout을 멈춘다. 비용이 줄었더라도 latency SLO를 악화시키거나 task failure를 늘리면 성공으로 간주하지 않는다.[4]

### 4. 조사와 증거 보존

experiment run ID, dataset/evaluator version, cost window, span coverage, SLO query version, alert와 조사 링크를 release evidence로 남긴다. 세 화면의 screenshot만 남기지 말고 API 또는 export 가능한 식별자와 원본 trace를 보존한다. 그래야 나중에 evaluator나 가격, query가 바뀌어도 당시 결정의 근거를 재구성할 수 있다.

## status가 다른 기능을 한 change gate에 넣는 법

Agent Experiments와 SLO는 GA이지만 Agent Cost는 Preview다.[1] 따라서 비용 gate를 유일한 fail-closed production control로 만들기 전에 preview 변경 가능성과 data gap을 고려해야 한다. 비용 화면이 unavailable하거나 schema가 바뀌어도 billing limit과 budget control이 사라지지 않도록 별도의 AWS Budgets, Cost Explorer, usage limit을 유지한다.

반대로 GA라는 label도 측정의 정확성을 자동으로 보증하지 않는다. experiment의 verdict는 dataset/evaluator 품질에, SLO는 SLI query에 의존한다. lifecycle status는 제품 지원 상태이고, 조직의 측정 설계가 옳다는 인증으로 볼 수 없다.

권장 release policy는 다음과 같다.

| Gate | 제품 상태 | fail 조건 | 보완 증거 |
|---|---|---|---|
| Experiment | GA | critical regression, rule failure, did-not-finish | trace, deterministic check, human review |
| Cost | Preview | session당 추정 비용 상한, token 급증 | invocation log, Cost Explorer, span coverage |
| SLO | GA | burn-rate 또는 error-budget threshold | raw metric, PromQL/query review, incident evidence |

이 표에서 비용 숫자에는 항상 “정가 기반 추정” label을 붙인다. 실제 bill과 같다는 표현을 피하고, span coverage와 중복 여부를 함께 공개한다. 공식 자료에는 특정 agent의 품질 향상률, p95, 실험 준비 시간이나 장애 조사 시간 절감치가 없으므로 이 값은 도입 근거로 선반영하지 않는다.

통합에는 OTel attribute 정규화, dataset·evaluator versioning, SLI query와 CI 연결이 필요하다. canary 중에는 이전 release와 budget 경로를 유지한다. regression, coverage 저하, burn-rate 초과 시 이전 release로 traffic을 돌리고 candidate experiment와 새 SLO를 비활성화한다. rollback 시간과 이중 telemetry·실험비도 기록한다.

**도입**은 지원 리전에서 telemetry와 billing reconciliation이 자동화된 팀에 적합하다. **파일럿**은 한 agent·release로 제한한다. **대기**는 서울 내 제공이나 Agent Cost GA가 필수이거나 span coverage를 계산할 수 없을 때다. 종료 조건은 사전 등록한 `critical regression 0`, `did-not-finish 0`, `cost-eligible span 비율 하한`, `session당 추정 비용 상한`, `SLO burn-rate 상한`, `rollback 시간`을 모두 충족하는 것이다. 실행 전 결과는 미확정이다.

## 지원 리전: 서울은 현재 목록에 없다

CloudWatch Omni 지원 문서는 12개 리전을 범위로 제시한다. `us-east-1`, `us-east-2`, `us-west-2`, `ca-central-1`, `sa-east-1`, `ap-south-1`, `ap-southeast-1`, `ap-southeast-2`, `ap-northeast-1`, `eu-central-1`, `eu-west-1`, `eu-west-2`다.[5]

서울 `ap-northeast-2`은 이 목록에 없다. 도쿄 `ap-northeast-1`이 있다는 이유로 아시아 태평양 전체에서 쓸 수 있다고 일반화하면 안 된다. 서울에서 agent가 실행되더라도 Omni control/analysis surface를 지원 리전에 구성할 수 있는지, telemetry 전송과 data residency, network egress, latency, IAM, 규정 요구사항을 별도로 검토해야 한다. “agent는 어디서든 span을 보낼 수 있다”는 cost 범위 설명과 “Omni 기능을 어느 Region에서 제공하는가”는 다른 경계다.

멀티리전 시스템은 다음을 문서화해야 한다.

- agent runtime Region
- telemetry가 저장·분석되는 CloudWatch Region
- experiment SDK runner 또는 Omni-hosted 실행 위치
- dataset와 trace의 residency
- cross-Region 전송·장애 시 동작
- SLO가 집계하는 traffic의 Region 범위

서울 미지원 상태에서 서울 리전 console에 동일 기능이 있다고 가정하거나, 리전 이동의 규정 영향을 생략해서는 안 된다.

## 실제 도입 전에 확인할 실패 모드

### Experiment 실패 모드

- dataset가 happy path만 포함한다.
- evaluator version이 바뀌었는데 control을 다시 실행하지 않는다.
- 평균 score가 critical regression을 가린다.
- HTTPS endpoint에 CI runner가 접근하지 못한다.
- tool의 외부 상태가 run마다 달라 재현성이 없다.
- Did not finish를 단순 low score처럼 처리한다.

### Cost 실패 모드

- token attribute가 없어 일부 model call이 빠진다.
- sampling 때문에 총합이 과소 계산된다.
- 이중 instrumentation으로 같은 호출이 두 번 계산된다.
- Bedrock 외 provider와 외부 tool 비용이 포함된 것으로 오해한다.
- list price estimate를 할인 반영 청구액으로 보고한다.
- 과거 span도 자동 backfill된다고 가정한다.

### SLO 실패 모드

- 잘못된 denominator가 실패 요청을 제외한다.
- trace drop을 성공 또는 traffic 감소로 오해한다.
- internal span latency를 사용자 end-to-end latency로 사용한다.
- guardrail 차단과 시스템 오류를 구분하지 않는다.
- 한 Region의 SLI를 전체 서비스 SLO로 표시한다.
- burn-rate alert가 울렸다는 사실을 원인 진단 완료로 취급한다.

이 실패 모드를 chaos와 telemetry mutation test로 검증한다. span의 token attribute를 일부 제거했을 때 cost coverage alert가 울리는지, duplicate CLIENT span을 넣었을 때 reconciliation이 차이를 찾는지, SLI source를 끊었을 때 좋은 attainment로 오인하지 않는지 확인한다. 단, 이러한 테스트를 실제로 실행하지 않았다면 결과를 기록하지 말고 예정된 acceptance test로 명시해야 한다.

## 세 gate가 남기는 최종 증거

CloudWatch Omni의 세 기능은 하나의 만능 AI dashboard로 작동하지 않는다. Agent Experiments는 dataset과 evaluator가 정의한 릴리스 전 회귀 gate다. Agent Cost는 CloudWatch에 도달한 적격 span과 list price로 계산한 프리뷰 추정치다. SLO는 사용자가 정의한 SLI의 attainment, error budget, burn rate를 계산하는 GA 운영 도구다.

안전한 도입은 세 상태와 증거를 구분하는 데서 시작한다. experiment의 Passed를 일반 성능 보증으로 확대하지 않는다. 비용 estimate를 AWS bill이나 완전한 TCO로 부르지 않는다. SLO attainment를 사용자 만족이나 인과적 신뢰성 개선으로 바꾸지 않는다. release version과 trace를 연결하되 각 화면의 누락 조건을 별도로 감시한다.

마지막 경계는 Region이다. 공식 목록은 12개이고 서울은 없다. 서울 workload가 telemetry를 보낼 수 있다는 가능성과 서울에서 Omni가 지원된다는 주장을 혼동하지 않아야 한다. 이 lifecycle·telemetry·Region 경계를 지킨 뒤에야 실험, 비용, SLO가 품질 회귀를 막고 운영 결정을 남기는 하나의 release loop가 된다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/cloudwatch-omni-agent-observability-v2/
[2] https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-agents-experiments.html
[3] https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-agent-cost.html
[4] https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-monitor-service-reliability-with-slos.html
[5] https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-supported-regions.html
