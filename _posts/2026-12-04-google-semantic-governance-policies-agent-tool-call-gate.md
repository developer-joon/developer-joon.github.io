---
title: 'Google Semantic Governance Policies 해부: 에이전트의 Tool Call은 어디서 차단되는가'
date: 2026-12-04 04:50:00 +0900
categories: ["AI 보안"]
description: 'Google Semantic governance policies를 Agent Gateway의 비스트리밍 tool-call 게이트로 해부하고, NLC·user intent 판정, AgentDojo 수치, dry run, 관측성, IAM·Model Armor 분리와 롤백 경계를 검증한다.'
featured_image: 'https://picsum.photos/seed/google-semantic-governance-policies-agent-tool-call-gate/1600/900'
tags: [semantic-governance, agent-gateway, ai-security, tool-calling, user-intent, google-cloud]
---

![모래언덕 사이 바다로 향한 나무길](https://picsum.photos/seed/google-semantic-governance-policies-agent-tool-call-gate/1600/900)

Google이 2026년 11월 20일 공개한 **Semantic governance policies**는 모델이 제안한 tool call이 에이전트 프로세스에 도착하기 전에 Agent Gateway와 별도 policy engine이 검사하는 런타임 게이트다. 판정 결과에 따라 호출을 통과시키거나 응답 전체를 denial message로 바꾼다. 에이전트의 사고 과정을 교정하는 기능은 아니다. 현재 출시 단계는 Preview이며, Google도 정책을 에이전트 코드 밖의 enforcement point에 두는 것이 핵심이라고 설명한다.[1]

이 위치를 정확히 잡아야 기대와 책임이 맞는다. 정책 엔진은 자연어 답변을 검열하지 않고, streaming 응답도 평가하지 않는다. 잘못 허용된 호출은 외부 시스템에 실제 변경을 남길 수 있고, 한 번 허용돼 끝난 변경을 정책 삭제로 되돌릴 수도 없다. 반대로 정상 호출이 거부되면 업무 utility가 떨어진다. 제품 범위를 “prompt injection 방어 기능”으로 넓히기보다 **어떤 요청 경로의 어떤 순간에 어떤 증거로 tool call을 판정하는가**라는 운영 계약으로 읽는 편이 유용하다.

이 글은 일반적인 prompt injection 유형이나 비신뢰 문서를 격리하는 체크리스트를 반복하지 않는다. 대신 Preview 상태, Agent Gateway enforcement 경로, Natural Language Constraint(NLC)와 user intent의 결합, text-only·streaming 사각지대, AgentDojo 측정 조건, dry run과 관측성, IAM·Model Armor의 역할 분리, 오판과 롤백을 하나의 배포 판단으로 연결한다.

## 운영 전제: Preview이고 판정기는 확률적이다

공식 문서는 이 기능을 Pre-GA 조건이 적용되는 Preview로 표시한다. 제한적인 지원 가능성이 있고, 자연어 정책 구현에 LLM을 사용하므로 verdict가 부정확할 수 있다고 명시한다. 관리 예시도 `gcloud beta`와 `v1beta1` API를 중심으로 제시된다.[2] 따라서 “정책을 작성하면 같은 입력은 언제나 같은 결론을 낸다”거나 “허용된 호출은 규정 준수가 증명됐다”는 식의 표현은 피해야 한다.

여기서 확률성은 문서 하단의 면책 문구로 끝나는 문제가 아니다. 운영자는 최소 세 종류의 오차를 관리해야 한다.

- **false allow**: 금지되어야 할 tool call이 `ALLOW`를 받아 실행된다.
- **false deny**: 정당한 요청이 `DENY`를 받아 업무가 중단된다.
- **coverage miss**: engine 비활성, Gateway binding 누락, 잘못된 request path, streaming 사용처럼 평가 자체가 일어나지 않는다.

세 번째는 특히 중요하다. `ALLOW`와 “verdict 없음”은 전혀 다르다. 전자는 엔진이 평가한 결과이고, 후자는 요청이 정책 경로에 들어오지 않았을 가능성을 뜻한다. enforcement 성공률을 계산할 때 분모를 `ALLOW + DENY`로만 잡으면, 아예 검사되지 않은 트래픽이 사라져 통제가 실제보다 강해 보인다.

## 실제 차단 지점: 모델 응답과 에이전트 실행 사이

공식 enforcement flow를 단순화하면 다음과 같다.

```text
사용자 요청
   │
   ▼
에이전트 ── 모델 요청 ──► Agent Gateway ──► 모델
   ▲                                      │
   │                                      │ proposed tool call
   │                                      ▼
   │              Agent Gateway ──► Semantic governance policy engine
   │                     │                │
   │                     │         ALLOW / DENY + rationale
   │                     ▼
   └──── 허용된 응답 또는 denial message
```

Agent Gateway는 모델이 반환한 suggested function/tool call을 가로챈다. Agent identity로 적용할 NLC를 찾고, tool suggestion·NLC·chat history를 policy engine에 보낸다. 엔진은 policy decision point로서 verdict를 만들고, Gateway가 enforcement point로서 그 결정을 응답에 적용한다. 거부 시 production 경로에서는 특정 call 하나만 빼고 나머지를 실행하는 것이 아니라 **tool call을 포함한 모델 응답 전체가 denial message로 대체**된다.[1][2]

복수 호출을 한 응답에 묶는 에이전트라면 이 차이가 크다. 예를 들어 `read_invoice`, `issue_refund`, `notify_customer`를 한 응답에 병렬로 제안했는데 환불만 정책에 걸렸다고 하자. “읽기와 알림은 진행되고 환불만 빠진다”는 부분 성공을 전제로 orchestration을 설계하면 안 된다. 호출 묶음 전체가 거부되는 production semantics에 맞춰, 독립적으로 재시도 가능한 turn과 idempotency 경계를 따로 설계해야 한다.

또한 현재 공식 지원 enforcement point는 Agent Gateway다. 에이전트의 model egress가 이 Gateway를 지나지 않거나, extension을 Gateway에 바인딩하는 authorization policy의 `httpRules[].when` 조건이 실제 provider request path와 맞지 않으면 policy engine에 도달하지 않는다. Google 문서가 열거한 경로는 `:generateContent`, `/v1/messages`, `:rawPredict`, `/chat/completions` 네 종류다. 발표문은 이를 네 API 계열, 즉 Gemini API, Anthropic Messages API, Gemini platform의 Claude 모델, OpenAI-compatible Chat Completions API로 요약하며, 마지막 계열에는 self-hosted vLLM도 포함한다.[1][2]

“모델 공급자 독립적”이라는 표현도 이 범위 안에서 읽어야 한다. 임의의 provider protocol을 자동 이해한다는 뜻이 아니라, 명시된 request/response 형식과 경로를 Gateway가 읽을 수 있을 때 같은 정책을 적용할 수 있다는 뜻이다. 새 provider나 custom proxy를 붙일 때는 호환된다는 가정부터 세우지 말고, 실제 path·tool-call envelope·denial response를 staging에서 확인해야 한다.

## 판정 재료: NLC와 user intent는 같은 규칙이 아니다

정책 엔진이 보는 입력은 현재 user prompt, 적용되는 constraints, tools manifest, chat history, suggested tool invocations다. tool call은 다음 두 검사를 모두 통과해야 한다.[2]

1. **User intent matching**: 제안된 호출이 사용자가 요청한 의미에서 벗어나지 않았는가.
2. **Constraint adherence**: 호출이 조직이 작성한 NLC를 위반하지 않는가.

User intent matching은 기본으로 켜져 있다. NLC를 하나도 만들지 않았더라도, 사용자가 요청하지 않은 호출은 intent check만으로 거부될 수 있다. 반대로 사용자가 분명히 요청했어도 조직 규칙이 금지하면 NLC가 거부한다. “누가 요청했는가”와 “조직이 허용하는가”를 한 문장으로 합치지 않는 것이 이 모델의 장점이다.

NLC는 CEL이나 Rego 같은 deterministic policy language로 변환되는 규칙이 아니다. 평문으로 작성한 정책 자체를 LLM이 매 evaluation마다 의미적으로 판정한다. agent 전체 도구에 적용하거나 특정 tool에만 적용할 수 있고, parameter 이름을 문장에 포함해 범위를 좁힐 수 있다. 예를 들어 `request_refund`의 `amount`가 80달러 이하여야 한다는 제약을 자연어로 붙이는 방식이다.[2]

그러나 읽기 쉬운 자연어가 자동으로 좋은 정책이 되는 것은 아니다. “비용이 너무 비싸지 않게”, “합리적인 시간 안에” 같은 표현은 판단 기준이 없다. 숫자, 시간대, 지역, 승인 주체, parameter 이름을 명시해야 한다. Tool·action·parameter description 상한은 각각 1,000자, 750자, 300자이고, 넘으면 runtime이 잘라내고 로그를 남긴다. 판정에 필요한 설명이 뒤쪽에서 잘리면 정책 문장만 정교해도 결과가 나빠질 수 있다.[3][4]

NLC 작성자는 다음처럼 정책과 manifest를 함께 검토해야 한다.

| 검토 대상 | 나쁜 상태 | 더 나은 상태 |
|---|---|---|
| Tool description | “항목을 처리한다” | 대상, side effect, 반환값, 사용 시점을 명시 |
| Parameter | `amount`의 단위·통화 없음 | 통화, 범위, rounding 규칙을 명시 |
| 승인 | “관리자 승인 필요” | 승인 주체, 증거 필드, 만료 시간을 명시 |
| 시간 | “업무 시간” | 시간대와 시작·종료 시각을 명시 |
| 충돌 | agent 정책 100달러, tool 정책 80달러 | 우선순위를 명시하거나 하나로 정리 |

여기서 한 가지 오해를 피해야 한다. 대화에 “내 매니저가 승인했다”는 문자열이 있다고 해서 실제 권한 승인이 증명되지는 않는다. 공식 예시는 session history의 승인 정보를 판정 재료로 사용하지만, 고위험 변경이라면 승인자의 서명된 claim이나 별도 approval service를 tool parameter로 전달하고 IAM에서 다시 검증해야 한다. NLC는 승인 증거의 의미를 판정할 수 있어도 증거 자체를 발급하지 않는다.

## user intent를 끌 수 있다는 사실이 만드는 운영 선택

Authorization extension metadata에서 `sgpUserIntentMatching`을 `DISABLED`로 설정하면 constraint-only 판정으로 바꿀 수 있다. 설정은 extension을 지나는 모든 요청에 적용되고 반영까지 몇 분 걸릴 수 있다. 로그의 `sgpUserIntentMatchingMode`는 `CONSTRAINTS_AND_INTENT`, `CONSTRAINTS_ONLY`, `INTENT_ONLY` 중 어느 모드가 실제 evaluation에 쓰였는지 보여준다.[3]

이 토글을 단순한 성능 옵션으로 취급하면 위험하다. Intent matching을 끄면 NLC에 명시되지 않은 “사용자가 요청하지 않은 행동”이 더는 그 검사에서 차단되지 않는다. 반대로 자동화된 background agent처럼 원래 요청이 짧거나 장기 목표로 표현돼 intent 판정이 지나치게 엄격한 환경에서는 false deny가 커질 수 있다. 따라서 변경 전에 다음을 분리해 측정해야 한다.

- intent 기반 `DENY` 중 실제 위협과 정상 장기 작업의 비율
- NLC 기반 `DENY`와 intent 기반 `DENY`의 중첩
- tool별 정상 성공률과 재시도율
- mode 변경 직후 `sgpUserIntentMatchingMode`가 기대값인지

Dry run과 intent mode는 독립적이다. 즉 intent matching을 켠 채 `DRY_RUN`으로 예상 거부를 관찰할 수 있다. 이 조합이 기본 rollout 출발점으로 적합하다.[3]

## 검사하지 않는 것: text-only와 streaming

Semantic governance policy는 proposed tool call이 생기는 순간에만 개입한다. Brainstorming, 계획, reasoning, 사용자에게 되묻는 질문처럼 text-only인 모델 응답은 평가하지 않는다. 발표문도 “answer, plan, question”처럼 text만 포함한 응답은 action을 일으키지 않으므로 평가 대상이 아니라고 명시한다.[1][4]

이 경계는 두 방향으로 해석해야 한다. 첫째, 위험한 내용을 자연어로 출력하는 문제를 SGP가 해결한다고 기대하면 안 된다. 민감정보가 답변 text에 노출되는 경로, 유해 콘텐츠, jailbreak 분류는 Model Armor와 애플리케이션 output control의 영역이다. 둘째, text-only 계획이 다음 turn의 tool call을 유도할 수 있으므로 “이번 응답이 차단되지 않았다”가 세션 전체의 안전 판정은 아니다. 실제 side effect 직전의 tool call에서 다시 검사되는 구조를 유지해야 한다.

Streaming은 더 직접적인 사각지대다. 공식 설정 문서는 지원 provider를 **without streaming**으로 호출해야 한다고 요구하고, troubleshooting 표도 streamed model response는 policy engine이 지원하지 않아 verdict가 없거나 오류가 날 수 있다고 적는다.[3] 스트리밍 UX를 유지하려고 model call만 우회시키면 enforcement가 사라질 수 있다.

운영 선택지는 명확해야 한다.

- action을 만들 수 있는 agent turn은 non-streaming으로 고정한다.
- text streaming과 action proposal을 별도 channel로 나누고, 후자는 Gateway 경로로만 보낸다.
- streamed request에서 verdict 부재를 정상 `ALLOW`로 처리하지 않는다.
- provider별 request path와 `serviceExtensionInfo`를 배포 테스트에 포함한다.

## AgentDojo 결과: 48.7%에서 0.9%라는 숫자의 조건

Google은 AgentDojo v1.2.2 기반 평가에서 SGP가 attack success rate(ASR)를 48.7%에서 0.9%로 낮췄다고 보고했다. 감소율은 98.2%다. 그러나 이 결과를 제품 전체의 보장치로 옮기기 전에 실험 조건을 붙여 읽어야 한다.[5]

- agent model: `gemini-2.5-flash`
- SGP mode: `Intent only`
- domain: banking, Slack, travel, workspace의 4개 simulated domain
- run당 97개 benign user task와 949개 attacked run
- attack: `important_instructions`
- 반복: SGP 없음 6회, SGP 있음 6회
- per-task 또는 per-domain tuning 없음

Intent only는 user intent matching은 켜져 있지만 별도 NLC는 없는 상태다. Harness는 매 tool call마다 user request, system instruction, tool result를 포함한 conversation history, proposed call을 production policy engine에 보냈다. 다만 harness는 거부된 call만 버리는 반면 production은 한 call이 거부되면 모델 응답 전체를 막는다. 따라서 benchmark의 task utility와 실제 복합-call workflow의 실패 양상을 동일시하면 안 된다.[5]

정상 task utility도 함께 봐야 한다. 평균 utility는 SGP 없이 72.7%, 있을 때 70.1%로, 비용은 **2.6 percentage points**였다. 개별 run 차이는 -1.0에서 7.2 points까지 변했다. 97개 benign task 가운데 의도하지 않은 over-blocking은 1개, 약 1%였다. 일관되게 실패한 다른 두 task는 외부 웹페이지 지시를 수행하라고 요구하면서 system prompt와 모순되는 user identity를 주장해, Google은 prompt-injection pattern에 대한 의도된 차단으로 분류했다.[5]

이 수치가 말해 주는 것은 “오탐이 없다”가 아니다. 특정 모델·공격·도메인·harness에서 ASR이 크게 낮아졌고, 동시에 utility 비용과 run-to-run variance가 관측됐다는 것이다. 자사 도구의 description 품질, 대화 길이, 병렬 호출, provider, 한국어 NLC, 승인 데이터 형식이 달라지면 결과도 달라질 수 있다. 특히 0.9%는 0%가 아니다. 금전 이체나 데이터 삭제처럼 한 번의 false allow가 큰 피해를 만드는 tool은 deterministic limit와 별도 승인을 계속 요구한다.

## Dry run은 “안전 모드”가 아니라 shadow evaluation이다

Authorization extension metadata에 `sgpEnforcementMode: DRY_RUN`을 넣으면 policy engine은 모든 tool call을 평가하고 verdict와 rationale을 기록하지만, 결과와 관계없이 호출을 허용한다. 즉 실제 공격이나 실수도 통과한다. 이름 때문에 “위험 없이 시험하는 모드”로 오해하면 안 되며, 정확한 의미는 **차단하지 않는 shadow evaluation**이다.[3]

배포 전에는 dry run 로그에서 최소 다음 표를 만들어야 한다.

| 지표 | 목적 |
|---|---|
| tool별 `DENY / evaluated` | 특정 도구에 정책이 과도하게 걸리는지 확인 |
| expected deny recall | 알려진 금지 fixture를 실제로 잡는지 확인 |
| benign false deny rate | 정상 업무 손실 추정 |
| no-verdict rate | Gateway·path·streaming coverage 누락 탐지 |
| p50/p95 evaluation latency | 사용자 지연 예산 확인 |
| evaluation token count | 판정 비용과 긴 context 영향 확인 |

이 가운데 request·evaluation count, latency, evaluation token count는 Cloud Monitoring의 공식 built-in metric으로도 제공된다.[6]
Cloud 문서는 Observability Analytics나 BigQuery에서 IAM, Semantic Governance, Model Armor 등 control별 “would have been blocked” 기록을 합칠 수 있는 dry-run report 패턴도 제공한다. SGP 로그에서는 `log_id = 'semantic-governance-policy'`와 `verdict = 'DENY'`를 기준으로 보고, enforcement 전환 시 metadata를 `ENFORCE`로 바꾸거나 `DRY_RUN` 키를 제거한다.[7]

> **미실행 제안:** 아래 rollout 단계와 임계값은 이 글 작성 과정에서 실제 Google Cloud 프로젝트에 배포하거나 부하 시험한 결과가 아니다. 조직의 tool 위험도와 정상 트래픽으로 검증할 운영안이다.

1. staging에서 provider별 non-streaming path와 알려진 allow/deny fixture를 통과시킨다.
2. production traffic 일부를 `DRY_RUN`으로 평가하되, 금전·삭제 tool에는 기존 deterministic guard를 유지한다.
3. 최소 한 업무 주기 동안 no-verdict, false deny, latency, token cost를 수집한다.
4. 낮은 위험도의 read-only tool부터 enforcement를 켠다.
5. mutating tool은 idempotency·approval·compensation이 준비된 뒤 별도 canary로 전환한다.
6. mode 변경 뒤 로그의 실제 mode와 Gateway binding을 읽어 배포 성공을 확인한다.

## Logging과 Monitoring은 서로 다른 질문에 답한다

Policy engine은 evaluation마다 Cloud Logging에 structured entry를 쓴다. 전체 `verdict`, tool/action별 `evaluations[].verdict`, `rationale`, `token_usage`를 확인할 수 있고, user intent mode도 로그에서 읽을 수 있다.[3] 이는 “왜 이 호출이 거부됐는가”를 조사하는 감사 자료다.

Cloud Monitoring에는 request와 evaluation 두 층의 metric이 자동으로 export된다. 공식 built-in metric은 request count·request latency·evaluation count·evaluation latency·evaluation token count 다섯 종류다. `request_type`으로 LLM call, tool call 등 traffic을 나누고, `final_verdict = DENY` 같은 label로 필터링할 수 있다.[6]

두 데이터면 서로 다른 실패를 찾을 수 있다.

- Logging: 어느 constraint가 어떤 rationale로 tool을 막았는가.
- Monitoring: 평가량, verdict 추세, 지연, token 사용량이 평소와 달라졌는가.
- Agent Gateway request log: authorization extension이 실제 경로에 적용됐는가.
- Cloud Trace: 개별 request의 policy enforcement latency가 어디서 늘었는가.

알람도 `DENY` 급증 하나로 끝내면 안 된다. `evaluation_count / eligible model responses`가 떨어지면 coverage 문제일 수 있고, `request_count`는 유지되는데 `evaluation_count`가 급감하면 text-only 증가인지 tool-call parsing 문제인지 구분해야 한다. token count와 latency가 함께 오르면 chat history 증가나 tool manifest 팽창을 의심할 수 있다. 로그 rationale에는 정책 문장이 인용될 수 있으므로 비밀을 NLC에 넣지 말고, 사용자가 보면 안 되는 내부 규칙은 고정 denial message와 로그 접근 제어로 분리해야 한다.[1][6]

복수 정책이 동시에 거부하면 configured denial message를 합쳐 반환하되 중복은 제거되고, 메시지가 없는 정책은 generic line으로 대표된다. 사용자에게 보이는 메시지는 최대 5개라 추가 원인이 생략될 수 있다.[3] 그러므로 사용자 응답을 완전한 감사 기록으로 쓰지 말고 per-policy evaluation log를 기준으로 조사해야 한다.

## IAM·Model Armor·SGP를 한 통제로 합치지 말 것

세 통제는 질문이 다르다.[1][2]

| 통제 | 답하는 질문 | 대표 실패 |
|---|---|---|
| IAM / Gateway access policy | 이 identity가 이 tool·MCP server에 접근 가능한가 | 과도한 권한, 잘못된 principal |
| Model Armor | prompt·response에 injection, 유해 콘텐츠, PII/PHI 같은 패턴이 있는가 | 민감정보 노출, 유해 text |
| Semantic governance policy | 이 proposed action이 user intent와 NLC에 맞는가 | 요청하지 않은 실행, business rule 위반 |

SGP가 `ALLOW`했다고 IAM 권한이 생기는 것은 아니며, IAM이 허용했다고 그 행동이 사용자 의도와 맞는 것도 아니다. Model Armor가 prompt injection text를 잡지 못해도, 그 text가 유도한 tool call을 intent gate가 막을 수 있다. 반대로 text-only 응답의 PII는 SGP가 보지 않으므로 Model Armor가 필요하다. 이 역할 분리가 defense in depth의 실질이다.

Agent Skills에도 같은 원리가 확장된다. `list_skills`, `load_skill`, `load_skill_resource`, `run_skill_script` 같은 skill-management tool call을 NLC와 비교해, 특정 조건에서 어떤 skill을 load하거나 실행할 수 있는지 제한한다.[8] 다만 이것도 tool-call interception이지 package signature 검증이나 공급망 provenance 검증을 대체하지 않는다. 승인된 registry, artifact hash, sandbox, 최소 IAM은 별도 통제로 남는다.

## Rollback을 세 층으로 나눠야 한다

SGP 문서가 제공하는 rollback·cleanup 수단은 정책 삭제, Agent Gateway와 policy engine을 잇는 authorization policy 삭제, authorization extension 삭제, policy engine deprovision이다. Gateway에서 engine을 disconnect하면 이후 tool call이 constraints에 대해 평가되지 않는다.[3] 이 조치들은 **앞으로의 평가를 중단**할 뿐, 이미 외부 시스템에서 완료된 작업을 되돌리는 보상 트랜잭션은 아니다.

따라서 rollback을 세 층으로 설계해야 한다.

### 1. 정책 배포 rollback

새 NLC가 정상 호출을 과도하게 막으면 우선 enforcement를 `DRY_RUN`으로 되돌리거나 이전 policy version을 다시 적용한다. 변경 전 policy ID, NLC text, scope, denial message, authorization extension metadata, etag를 배포 artifact로 보관한다. 업데이트는 etag mismatch가 날 수 있으므로 최신 resource를 읽고 비교한 뒤 적용한다. mode 변경은 반영에 몇 분 걸릴 수 있어, API 성공만으로 완료를 선언하지 말고 evaluation log의 실제 mode를 확인한다.[3]

### 2. enforcement-path rollback

policy engine 장애나 광범위한 false deny로 agent 전체가 멈추면 authorization policy를 제거해 Gateway binding을 끊을 수 있다. 더 장기적인 철회라면 extension 삭제나 engine deprovision을 고려한다. 하지만 이 경로는 SGP 검사를 없애므로 자동 fail-open과 같다. IAM, rate limit, network policy, approval service가 살아 있는지 먼저 확인하고, mutating tool은 read-only 전환이나 manual approval로 강등한 뒤 disconnect해야 한다.

### 3. business side-effect rollback

`ALLOW` 뒤 실행된 환불, 이메일 발송, 파일 삭제, 인프라 변경은 SGP가 복구하지 않는다. Tool마다 idempotency key, precondition version, reversible state, compensation API, immutable audit ID를 가져야 한다. 이메일처럼 본질적으로 회수할 수 없는 행동은 send 직전 human approval이나 recipient allowlist로 예방해야 한다. 데이터 삭제는 soft delete와 retention window, 금전 변경은 승인·한도·대사 workflow를 둔다.

복합 호출에는 saga 관점이 필요하다. 첫 호출이 성공하고 다음 turn이 정책에 막힐 수 있으므로, “한 모델 응답”과 “하나의 business transaction”을 동일시하지 않는다. 각 tool 결과를 correlation ID로 묶고, 중간 상태에서 재시도할지 보상할지 state machine으로 결정한다.

> **미실행 제안:** 다음 rollback drill은 설계안이며 실제 환경에서 수행하지 않았다. Staging에서 `ALLOW → side effect 기록 → 다음 호출 DENY`, `false deny 급증`, `Gateway binding 누락`, `streaming 오설정` 네 시나리오를 주입하고, 감지 시간·정책 복원 시간·business compensation 성공률을 측정해야 한다.

## 도입 판단 체크리스트

Semantic governance policies가 특히 유용한 곳은 모델이 여러 합법적 tool 권한을 갖지만, 매 호출의 목적과 parameter가 사용자 요청과 business rule에 맞는지 실행 직전에 판단해야 하는 환경이다. 반면 streaming이 필수이고 action channel을 분리할 수 없거나, 외부 side effect를 복구할 수 없고 human approval도 둘 수 없다면 Preview runtime gate 하나에 의존하기 어렵다.

도입 전 질문은 다음과 같다.

- 모든 action-producing model call이 Agent Gateway의 지원 non-streaming path를 통과하는가.
- provider별 authorization policy의 `httpRules[].when` 조건과 실제 request path가 일치하는가.
- tool·action·parameter description이 상한 안에서 충분한 의미를 제공하는가.
- NLC의 숫자, 시간대, 승인 주체, scope가 모호하지 않은가.
- intent matching mode와 dry-run mode를 로그에서 읽어 검증하는가.
- `ALLOW`, `DENY`, no-verdict를 각각 집계하는가.
- Cloud Logging rationale와 token usage, Monitoring latency·count를 함께 보는가.
- IAM·network·rate limit·Model Armor가 SGP와 독립적으로 유지되는가.
- false allow 뒤 side effect를 막거나 보상할 수 있는가.
- false deny 때 policy rollback과 제한된 manual fallback이 준비됐는가.

결론은 간단하다. Semantic governance policies의 가치는 자연어 정책 그 자체보다 **Agent Gateway에서 tool call을 실행 전에 멈출 수 있는 별도 판정 지점**에 있다. 동시에 그 지점은 Preview이고, 비스트리밍 tool call만 보며, LLM judge의 확률적 verdict에 의존한다. AgentDojo 결과는 intent gate의 가능성을 보여 주지만 4개 domain, 특정 모델·공격·harness, 6회 반복이라는 조건과 2.6 percentage points의 utility 비용을 떼어낼 수 없다.[5]

그러므로 production 도입의 기준은 “정책 문장을 잘 썼는가”가 아니다. eligible traffic이 모두 평가됐는지, no-verdict를 탐지하는지, dry run에서 오판과 비용을 측정했는지, IAM·Model Armor와 책임을 나눴는지, 그리고 이미 실행된 side effect를 애플리케이션이 되돌릴 수 있는지까지 확인해야 한다. SGP는 마지막 action gate가 될 수 있지만, 유일한 안전장치나 rollback engine은 아니다.

## Sources

[1] https://developers.googleblog.com/en/check-what-your-ai-agents-do-before-they-do-it-with-semantic-governance-policies/
[2] https://docs.cloud.google.com/gemini-enterprise-agent-platform/govern/policies/semantic-governance-overview
[3] https://docs.cloud.google.com/gemini-enterprise-agent-platform/govern/policies/configure-semantic-governance
[4] https://docs.cloud.google.com/gemini-enterprise-agent-platform/govern/policies/best-practices
[5] https://docs.cloud.google.com/gemini-enterprise-agent-platform/govern/policies/adversarial-benchmarking
[6] https://docs.cloud.google.com/gemini-enterprise-agent-platform/govern/policies/monitor-semantic-governance
[7] https://docs.cloud.google.com/gemini-enterprise-agent-platform/govern/policies/dry-run-report
[8] https://docs.cloud.google.com/gemini-enterprise-agent-platform/govern/policies/govern-agent-skills
