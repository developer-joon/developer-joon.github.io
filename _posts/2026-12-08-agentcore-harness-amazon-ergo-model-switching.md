---
title: 'AgentCore에서 Amazon Ergo로 세션 중 모델을 바꿀 때 확인할 3가지 경계'
date: 2026-12-08 05:55:00 +09:00
categories: ["AI 에이전트"]
description: 'AgentCore 관리형 harness에서 Ergo를 기본값이나 호출 override로 선택할 때 세션 연속성, 모델 계약, cross-Region 경계를 검증한다.'
featured_image: 'https://picsum.photos/seed/agentcore-harness-amazon-ergo-model-switching/1600/900'
tags: [amazon-ergo, agentcore, agent-harness, model-switching, session, cross-region-inference]
---

![옅은 안개가 수평선을 덮은 잔잔한 바다 풍경](https://picsum.photos/seed/agentcore-harness-amazon-ergo-model-switching/1600/900)

Amazon Bedrock AgentCore의 관리형 harness가 Amazon Ergo-1.0을 지원한다. harness 기본 모델로 설정하거나 `InvokeHarness` 한 번에만 override할 수 있고, 같은 세션 중간에 모델을 바꿔도 대화 context를 이어 간다고 AWS는 설명한다.[1] 핵심은 “Ergo 전용 agent를 새로 만든다”가 아니다. 기존 agent logic과 harness resource를 유지한 채 모델 선택만 바꾸는 운영 surface가 생긴 것이다.

이 편의성을 안전하게 쓰려면 세 경계를 구분해야 한다. **첫째, session context 연속성은 출력 동등성을 증명하지 않는다. 둘째, harness default와 per-invocation override는 서로 다른 변경 범위다. 셋째, Ergo 호출은 in-Region이 아니라 US Geo 또는 Global cross-Region inference profile을 통한다.** 모델 성능을 실행하지 않은 상태에서는 개선을 주장하지 않고 이 세 계약부터 검증한다.

## 경계 1: context가 이어져도 행동은 이어진다고 보장되지 않는다

AgentCore harness 문서는 같은 session의 turn 사이에서 provider나 model을 바꿔도 conversation이 계속되고 context가 전달된다고 설명한다.[2] 이는 이전 user·assistant message와 관리된 context가 다음 호출에 제공된다는 뜻이다. 이전 모델의 hidden reasoning, 확률 분포, tool 선택 습관, refusal 기준, structured-output 안정성까지 다음 모델에 이전된다는 뜻은 아니다.

세션 중 전환 전후로 달라질 수 있는 항목은 많다.

- 동일 instruction의 우선순위 해석
- tool call 이름과 argument 생성 방식
- long context에서 중요한 정보를 선택하는 방식
- 이전 assistant 답변의 오류를 그대로 받아들이는 정도
- guardrail intervention과 refusal 문구
- token 사용량, cache hit, latency
- JSON schema 또는 application parser와의 호환성

따라서 “context carries over”를 “작업을 완전히 같은 상태에서 계속한다”로 보고하면 안 된다. session history는 공유되지만 모델 내부 상태는 공유되지 않는다는 보수적 계약으로 설계한다.

전환 fixture는 최소 세 단계로 만든다.

1. 기존 기본 모델로 plan과 tool state를 만든다.
2. 같은 `runtimeSessionId`에서 Ergo를 단일 호출 override로 선택해 다음 행동을 요청한다.
3. 다시 기존 모델로 돌아와 Ergo가 만든 결과를 읽고 작업을 계속한다.

각 단계에서 session ID, 실제 model profile ID, input message hash, tool call, stop reason, usage, output schema validation을 기록한다. “대화가 끊기지 않았다”뿐 아니라 reference ID, unresolved task, file path, approval state를 보존하는지 확인한다. 실행하지 않은 task 성공률은 기재하지 않는다.

## 경계 2: default 변경과 한 번의 override는 배포 의미가 다르다

harness는 model, system prompt, tools, memory, execution limit의 reusable default를 가진다. `InvokeHarness`에서 override하면 그 호출에만 적용되고 harness resource 자체는 바뀌지 않는다. default를 영구 변경하려면 update 또는 설정 배포가 필요하다.[2]

| 선택 | 범위 | 적합한 용도 | 주요 위험 |
|---|---|---|---|
| harness default | 이후 기본 호출 | 검증 완료 모델의 표준화 | 전체 traffic 회귀 |
| per-invocation override | 단일 호출 | canary·특정 task·fallback | caller 입력을 통한 정책 우회 |
| session 중 override | 같은 session의 특정 turn | 단계별 모델 선택 | context 해석 차이·추적 복잡도 |

Ergo canary는 명시적 override로 시작하고 default 교체는 뒤로 미룬다. traffic의 작은 비율 또는 낮은 위험 task에 `model.bedrockModelConfig.modelId`를 넣고 결과를 비교한다. default는 eval과 routing 검증을 통과한 뒤 바꾼다.

반대로 override를 user input에 그대로 노출해서는 안 된다. harness 문서도 추가 model parameter가 endpoint routing, credential handling, region selection을 바꿀 수 있으므로 caller-supplied configuration을 검증하라고 경고한다.[2] application은 model ID allowlist와 task policy를 갖고, end user가 임의의 `global.*` profile이나 다른 provider endpoint를 주입하지 못하게 해야 한다.

관리형 default 자체도 명시값으로 가정하면 안 된다. API에서 model을 생략하면 partition의 현재 추천 모델을 사용할 수 있고 그 값은 바뀔 수 있다. CLI가 새 project에 기록하는 default는 service default와도 다를 수 있다.[2] 재현성이 필요한 production harness는 모델과 instruction, truncation을 명시적으로 pin한다.

## Ergo를 선택하는 기준: “빠르다”보다 task 경계를 우선 둔다

Ergo-1.0은 software engineering과 agentic workflow를 위해 설계된 text model로 문서화돼 있다. model card는 mixture-of-experts 구조, 1.1T total parameter와 token당 55B active parameter, 1M context, 최대 128K output을 제시한다.[3] 이 수치는 모델 구조와 한도다. 특정 조직의 issue 해결률이나 harness end-to-end 생산성 결과로 제시되지 않았다.

Ergo 선택 후보를 다음처럼 제한할 수 있다.

- codebase 탐색 뒤 변경 계획 만들기
- 여러 tool call이 필요한 장기 software task
- 큰 context에서 artifact를 읽고 수정안 생성하기
- 비용·latency 실험이 필요한 반복적 agent turn

반면 다음은 별도 검증 없이는 자동 전환하지 않는다.

- 규제 보고와 법률·의료 판단
- 기존 모델의 미세한 JSON 관행에 의존하는 parser
- 특정 model/provider의 safety behavior가 승인 조건인 workflow
- in-Region 처리가 필요한 데이터
- deterministic replay가 감사 요건인 session

모델 선택 rule에는 task class, data residency, allowed tools, max token, timeout, fallback model을 함께 넣는다. “코딩이면 Ergo” 같은 한 줄 router는 위험과 비용을 설명하지 못한다.

## 경계 3: model ID는 곧 routing policy다

AgentCore harness는 Ergo를 Bedrock Converse API와 cross-Region inference profile로 호출한다. US Geo는 `us.amazon.ergo-1.0`, Global은 `global.amazon.ergo-1.0`이다.[1] base model ID인 `amazon.ergo-1.0`이 보이더라도 harness 설정에서는 profile ID를 정확히 사용해야 한다.

Ergo model card는 in-Region inference가 지원되지 않는다고 명시한다. US Geo와 Global cross-Region만 제공된다.[3] 즉 서울의 AgentCore harness가 global profile을 호출할 수 있어도 inference가 서울에 명시된다는 뜻은 아니다. Global은 residency constraint가 없는 workload를 위한 경로다.

US Geo로 harness를 실행할 수 있다고 출시 공지가 구체적으로 밝힌 리전은 `us-east-1`, `us-east-2`, `us-west-2`다.[1] model card의 Ergo US Geo source 목록에는 `us-west-1`도 있지만, 현재 AgentCore harness 자체의 지원 리전 표에서는 harness가 `us-west-1`을 지원하지 않는다.[4] **모델 profile source Region 집합과 harness 배포 Region 집합의 교집합**을 사용해야 한다.

배포 전에는 세 표를 각각 확인한다.

1. target Region에서 AgentCore harness가 제공되는가?
2. 그 Region에서 선택한 Ergo inference profile을 source로 쓸 수 있는가?
3. `GetInferenceProfile`이 반환한 현재 destination Region이 조직 정책에 맞는가?

문서의 현재 표를 코드에 영구 복사하는 대신 배포 시 read-back하고 승인된 destination set과 비교한다. model availability와 route는 바뀔 수 있다.

## US Geo와 Global의 선택

US data boundary가 필요하면 `us.amazon.ergo-1.0`을 선택한다. model card의 현재 표에서 US Geo source 요청은 `us-east-2`로 route된다.[3] source Region과 destination Region이 같을 수도, 다를 수도 있다. application log에 source만 남기지 말고 inference profile ARN과 현재 destination policy를 함께 남긴다.

Global은 더 넓은 source Region에서 사용할 수 있지만 worldwide routing 가능성을 허용하는 선택이다. 서울에서 global profile을 쓴다는 것은 서울-local inference가 아니다. privacy review에는 prompt, tool output, attachment, memory summary가 cross-Region model request에 포함되는지까지 표시한다.

비용도 profile에 따라 다르다. model card의 공급자 가격표는 Global Standard의 입력 100만 token당 $1, 출력 $3, US Standard의 입력 $1.10, 출력 $3.30을 제시한다. cache read·write 단가도 별도다.[3] 이 값은 AWS가 공개한 Bedrock 단가이며 실제 agent task 비용은 context, output, cache, tool loop에 따라 달라진다. Global이 저렴하다는 이유만으로 residency requirement를 우회하지 않는다.

한 task의 비교식은 다음과 같이 고정한다.

```text
task_cost =
  input_tokens/1M × input_rate
+ output_tokens/1M × output_rate
+ cache_write_tokens/1M × cache_write_rate
+ cache_read_tokens/1M × cache_read_rate
+ Σ(tool_service_meter × tool_rate)
+ retry_and_failback_cost
+ evaluation_operator_minutes × internal_minute_cost
```

AgentCore harness 자체와 memory·observability·tool backend처럼 모델 외 인접 meter가 있다면 `tool_service_meter`와 별도 행으로 펼친다. 공개 모델 카드만으로는 한 task의 tool 횟수, 재시도, context 성장, AgentCore 인접 비용을 알 수 없다. 따라서 단가표는 estimate의 입력이고 task당 총액은 canary trace에서 계산한다.

## prompt cache와 모델 전환

AgentCore harness는 지원하는 Bedrock `converse_stream` 모델에서 system prompt, tool definition, conversation history에 자동 prompt caching을 적용할 수 있다. 이전 prefix와 선택 tool 등이 같을 때 cache hit가 가능하며 usage metadata에 cache read·write token이 나타난다.[2]

하지만 model을 전환하면 이전 모델의 cache가 새 모델에서도 그대로 재사용된다고 가정하면 안 된다. 모델별 cache 지원, profile, prefix eligibility를 확인한다. canary 원장에는 일반 input token과 cache read·write token을 구분한다. 전환 직후 cache miss로 latency와 비용이 상승할 수 있어 steady-state와 cold-switch 결과를 나눠야 한다.

## 재배포가 없어도 migration은 존재한다

편의성의 prerequisite는 이미 AgentCore 관리형 harness를 사용하고, model ID allowlist·trace·schema validator·tool approval·profile routing 검토를 갖춘 것이다. 이 조건이 없다면 한 줄 override가 운영 단순화가 아니라 우회 경로가 된다. 기존 custom agent runtime에서 harness로 옮기는 일까지 이번 기능이 해결해 주는 것은 아니다.

migration은 application code 재작성 대신 configuration과 acceptance fixture의 변경이다. 기존 모델의 golden task, parser, tool argument, timeout, cache behavior를 Ergo canary와 비교하고 task class별 router를 갱신한다. rollback은 default를 이전 profile로 되돌리는 것만으로 끝나지 않는다. 모델 전환 뒤 생성된 tool side effect와 session checkpoint를 확인하고, 실패 호출에는 idempotency key를 적용한 뒤 같은 session에서 failback해야 한다. Ergo 전용 prompt·output 관행을 application에 퍼뜨리면 나중의 model rollback 부담이 커지므로 model-independent schema를 유지한다.

## 안전한 전환 정책

### 1. 명시적 selection record

모든 호출에 `requested_model`, `effective_profile`, `selection_reason`, `session_id`, `task_class`를 남긴다. harness default를 썼더라도 effective model을 response·trace에서 확인한다. default 생략은 가변 service default를 수용하는 선택이며 “모델 무관”을 의미하지 않는다.

### 2. tool boundary 유지

모델이 바뀌어도 tool permission이 자동으로 넓어지지 않도록 IAM과 tool allowlist를 harness 밖의 강제 경계로 둔다. Ergo가 다른 tool sequence를 제안해도 destructive action에는 동일한 approval gate를 적용한다.

### 3. schema와 checkpoint

각 high-risk tool call 전에 model-independent schema validator를 실행한다. session 중 전환 직전에는 unresolved task, selected resource, approval, last verified artifact를 checkpoint로 남긴다. 전환 뒤 첫 응답이 이를 정확히 재진술하거나 읽었는지 검사한다.

### 4. failback

Ergo가 timeout, throttling, schema failure를 낼 때 이전 모델로 돌아가는 rule을 정한다. failback도 같은 session context를 사용하되 실패한 tool call을 중복 실행하지 않도록 idempotency key를 둔다. “model fallback”이 “action replay”가 되지 않아야 한다.

## eval matrix

| 축 | 비교 방법 | 통과 기준 예시 |
|---|---|---|
| context continuity | 전환 전 만든 ID·constraint 회수 | 필수 상태 누락 0 |
| tool correctness | 동일 fixture의 argument schema | invalid call 0 |
| task quality | blinded reviewer·test suite | 기존 승인선 이상 |
| latency | cold switch와 steady state 분리 | workload SLO 이내 |
| cost | input/output/cache/tool loop 합산 | 예산 상한 이내 |
| routing | profile·destination read-back | 허용 geography만 |
| recovery | Ergo 실패 뒤 원모델 failback | duplicate side effect 0 |

위 기준은 고객이 정할 예시이지 AWS가 보장한 수치가 아니다. 실제 eval을 실행하기 전에는 “Ergo가 더 빠르다”, “더 정확하다”, “비용이 줄었다”는 결과를 쓰지 않는다. model card의 400+ output tokens/s 역시 Bedrock에서 AWS가 제시한 공급자 측 설명이며 harness 전체 작업 latency와 같지 않다.[3]

## 배포 단계

1. **관찰 전용:** 기존 traffic trace로 Ergo replay fixture를 만들되 외부 side effect를 막는다.
2. **단일 호출 canary:** 낮은 위험 session turn에서 per-invocation override를 사용한다.
3. **세션 전환 canary:** 기존 모델→Ergo→기존 모델의 왕복을 시험한다.
4. **task-class routing:** 검증된 software task에만 selection rule을 적용한다.
5. **default 승격:** 회귀·routing·비용 gate 통과 뒤 harness default를 명시적으로 변경한다.
6. **지속 검증:** model lifecycle, profile destination, harness Region, default drift를 정기 확인한다.

각 단계는 configuration write 뒤 read-back과 실제 invocation trace를 남긴다. 설정 API 성공만으로 모델이 호출됐다고 보고하지 않는다.

## 운영 체크리스트

### session

- [ ] 전환 전후 같은 `runtimeSessionId`를 사용했다.
- [ ] context 전달과 출력 동등성을 구분했다.
- [ ] approval·tool result·unresolved task를 checkpoint했다.
- [ ] failback 때 side effect가 중복되지 않는다.
- [ ] parser와 schema가 Ergo output을 검증한다.

### model selection

- [ ] default와 per-call override를 별도 change type으로 관리한다.
- [ ] caller-supplied model config를 allowlist한다.
- [ ] production model·instruction·truncation을 pin했다.
- [ ] task class와 data sensitivity가 selection reason에 남는다.
- [ ] 실제 실행 없는 성능 개선을 주장하지 않는다.

### Region과 비용

- [ ] `us.amazon.ergo-1.0`과 `global.amazon.ergo-1.0`을 정확히 구분한다.
- [ ] in-Region inference가 없음을 privacy review에 반영했다.
- [ ] harness Region과 profile source Region의 교집합을 확인했다.
- [ ] current destination을 API로 read-back했다.
- [ ] token·cache·tool loop 비용을 profile별로 집계한다.

## Ergo를 harness 기본값으로 올리는 문턱

AgentCore harness의 Ergo 지원은 agent를 다시 작성하지 않고 모델 선택을 바꿀 수 있게 한다. 같은 session에서 context가 이어져도 모델 행동, tool call, 결과 품질의 동일성을 보장하지 않으며, default 변경과 한 번의 override는 blast radius가 다르다. Ergo는 AgentCore 내부 전용 host가 아니라 Bedrock Converse API의 US Geo 또는 Global cross-Region profile로 호출된다.

현재 결정은 **in-Region이 필요 없는 software-engineering task에 per-invocation pilot**, 엄격한 단일 리전 처리나 승인된 기존 모델 행동이 필요한 workflow에는 `wait`다. default 채택의 exit criterion은 blinded task acceptance가 기존 승인선 이상이고, invalid tool/schema call과 duplicate side effect가 0이며, p95 wall time이 workload SLO 안에 있고, 위 식의 successful-task당 비용이 예산 상한 이내이며, 실제 profile destination이 허용 geography에만 있는 것이다. 이는 AWS 보장값이 아니라 조직이 canary 전에 정할 기준이다.

기준을 만족한 task class만 default로 승격하고 나머지는 명시적 이전 profile을 유지한다. 회귀·throttling·destination drift가 생기면 설정을 read-back한 뒤 이전 모델로 failback하고 중복 action이 없는지 검증한다. 이 문턱을 통과하지 못했다면 코드 재배포가 필요 없다는 편의성만으로 Ergo를 전체 harness 기본값으로 바꾸지 않는다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/agentcore-harness-amazon-ergo/
[2] https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/harness-models.html
[3] https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html
[4] https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agentcore-regions.html
