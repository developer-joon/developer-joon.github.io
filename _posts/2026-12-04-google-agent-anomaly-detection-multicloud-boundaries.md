---
title: 'AWS·Azure 에이전트를 Google이 감시한다: Agent Anomaly Detection의 탐지·오탐·차단 경계'
date: 2026-12-04 05:00:00 +0900
categories: ["AI 보안"]
description: 'Google Agent Anomaly Detection의 멀티클라우드 telemetry 반출, baseline·오탐, 비동기 finding과 후속 차단, SCC·전용 콘솔 경계를 운영 관점에서 검증한다.'
featured_image: 'https://picsum.photos/seed/google-agent-anomaly-detection-multicloud-boundaries/1600/900'
tags: [google-cloud, agent-anomaly-detection, ai-agent, ai-security, opentelemetry, workload-identity-federation, security-command-center]
---

![노을 진 호수로 뻗은 낡은 나무 부두](https://picsum.photos/seed/google-agent-anomaly-detection-multicloud-boundaries/1600/900)

Agent Anomaly Detection은 외부 에이전트가 내보낸 OpenTelemetry 로그와 trace를 고객의 Google Cloud 프로젝트로 가져와 세션 전체의 행동을 비동기로 분석하는 감사 계층이다. “AWS·Azure 에이전트를 Google이 감시한다”는 설명은 이 telemetry 경로를 뜻한다. Google이 원격 런타임에 접속해 프로세스를 직접 통제하는 구조는 아니다. 모델 추론과 tool call은 AWS·Azure·온프레미스에 남을 수 있지만, 분석에 필요한 prompt와 response 원문은 Google Cloud 쪽으로 이동한다.[1][2]

이 차이는 도입 검토의 질문을 바꾼다. “멀티클라우드 에이전트를 지원하는가?”만 물으면 답은 간단하다. 2026년 11월 12일부터 ADK for Python 2.12.0 이상으로 만든 외부 클라우드 에이전트를 지원한다.[1] 그러나 실제 운영에서는 다음 질문이 더 중요하다.

- 대화 원문과 실행 trace를 다른 클라우드로 반출해도 되는가?
- 새 에이전트의 정상 행동을 얼마나 관찰해야 finding을 믿을 수 있는가?
- 정상 세션의 2~16%가 경보가 될 수 있는 공급자 benchmark를 우리 업무에 어떻게 다시 검증할 것인가?
- finding이 늦게 도착하는 동안 이미 실행된 환불·조회·전송은 누가 막는가?
- AWS·Azure 에이전트의 finding은 어느 콘솔에서 보고, 누가 incident로 넘기는가?

Agent Anomaly Detection은 현재 **Private Preview에 해당하는 승인제 Pre-GA 기능**이다. 문서는 Preview와 Pre-GA 약관을 표시하고, allowlist에 등록된 이메일로 로그인한 승인 사용자만 접근할 수 있다고 명시한다.[1]

2026년 9월 16일 최초 Private Preview가 발표됐고, 외부 클라우드 지원은 11월 12일 기능 이력에 추가됐으며, 멀티클라우드 해설은 11월 20일 공개됐다.[1][2][3] 이 글은 이를 일반 제공 보안 통제처럼 평가하지 않는다. Preview의 탐지 결과를 production 차단 신호로 연결하기 전에 확인해야 할 데이터·정확도·지연·콘솔 경계를 좁혀 본다.

## 멀티클라우드 지원은 원격 제어가 아니라 telemetry 경로다

외부 클라우드 에이전트를 연결할 때 Google이 요구하는 핵심은 세 가지다. Telemetry API(`telemetry.googleapis.com`)를 통해 로그와 trace가 Google Cloud 프로젝트에 도착해야 하고, OpenTelemetry 관례에 따라 prompt와 response가 log event로 기록돼야 하며, resource attribute가 에이전트 이름을 식별해야 한다.[2] 이 조건을 만족하지 못한 에이전트는 Agent Anomaly Detection에서 발견되지 않고 monitored agent 목록에도 나타나지 않는다.[1]

데이터 흐름을 단순화하면 다음과 같다.

```text
AWS role / Microsoft Entra identity
        │
        ├─ Workload Identity Federation
        │        └─ short-lived Google credential
        │
외부 ADK agent
        ├─ model inference ───────────────> 원래 실행 환경
        ├─ tool calls ───────────────────> 원래 실행 환경
        └─ OTel traces + logs
             └─ prompts + responses
                    └─ Telemetry API
                         └─ Google Cloud logging/observability buckets
                              └─ Agent Anomaly Detection scope
                                   ├─ session/invocation findings
                                   ├─ Cloud Monitoring metrics
                                   └─ 전용 Agent Anomaly Detection console
```

따라서 “runtime은 AWS에 남는다”와 “데이터도 AWS에 남는다”는 서로 다른 문장이다. Google의 멀티클라우드 설명도 모델과 tool call은 원래 위치에서 실행되고, prompt·response를 포함한 telemetry만 고객의 Google Cloud 프로젝트로 간다고 구분한다.[2] 네트워크 연결 하나를 추가하는 문제가 아니라 새로운 민감 데이터 plane을 만드는 일이다.

여기서 prompt와 response는 부가적인 debug 정보가 아니다. 현재 탐지가 대화를 읽는 입력이다. 고객 문의, 주문번호, 사내 문서 일부, tool result, 모델이 재구성한 개인정보나 비밀이 response에 들어가면 그대로 logging 경계의 검토 대상이 된다. “OpenTelemetry를 쓴다”는 사실은 전송 형식을 표준화할 뿐 데이터 최소화, 마스킹, 보존 기한, 접근 통제를 자동으로 해결하지 않는다.

도입 전에는 최소한 다음 계약을 데이터 분류표에 추가해야 한다.

| 결정 항목 | 확인할 내용 | 실패했을 때의 결과 |
|---|---|---|
| 수집 범위 | prompt·response·tool argument·tool result 중 실제 전송 필드 | 민감 원문이 예상보다 넓게 복제됨 |
| redaction 위치 | exporter 전인지, 수집 후 sink인지 | 이미 경계를 넘은 뒤 마스킹하는 착시 |
| 저장 위치 | logging bucket, observability bucket, anomaly scope의 US/EU 위치 | 원래 workload 지역과 다른 데이터 레지던시 |
| 접근자 | bucket reader, scanner service account, finding 분석가 | 대화 원문과 보안 판단의 과도한 결합 권한 |
| 보존·삭제 | 원본 log, trace, 분석 결과 각각의 기간과 삭제 절차 | incident 목적이 끝나도 대화가 잔류 |
| 장애 정책 | exporter 실패·인증 실패·queue 포화 시 실행 계속 여부 | 감시 공백인데 agent는 정상처럼 계속 동작 |

현재 overview는 logging bucket과 observability bucket이 Agent Anomaly Detection scope와 같은 위치여야 한다고 설명하며 US·EU multi-region 구성을 제시한다. US scope에서는 logging bucket의 `global` 예외가 있지만 이를 모든 리소스의 범용 예외로 확대하면 안 된다.[1] 외부 에이전트의 실행 지역과 Google 쪽 수집 지역을 별도 열로 관리해야 한다.

또 하나의 불확실성은 제품 고유의 보존 계약이다. 공개 자료만으로 Agent Anomaly Detection이 읽은 prompt·response와 분석 산출물의 전체 retention, CMEK, VPC Service Controls, Access Transparency 적용 범위를 확정하기 어렵다. Cloud Logging bucket 설정만 보고 분석 파이프라인 전체가 같은 통제를 상속한다고 가정하지 말고, Preview 승인 과정에서 계약·지원 답변을 받아야 한다.

## WIF는 키를 없애지만 데이터 권한까지 최소화하지는 않는다

Google은 외부 에이전트에 장기 서비스 계정 키를 배포하는 대신 Workload Identity Federation을 사용하도록 안내한다. AWS role이나 Microsoft Entra identity를 단기 Google 자격 증명으로 교환하며, 구성 파일 자체에는 secret이 들어가지 않는다.[2] 이 구조는 정적 키 유출과 회전 부담을 줄인다. 그렇다고 telemetry 전송 권한이 자동으로 최소화되는 것은 아니다.

신뢰 사슬은 두 방향으로 검증해야 한다.

1. **외부 identity가 누구인지**: 특정 AWS account·role 또는 Entra tenant·workload만 token exchange를 할 수 있어야 한다.
2. **교환한 Google credential이 무엇을 할 수 있는지**: Telemetry API 전송에 필요한 권한만 가져야 하며 bucket 관리, scope 변경, finding 조회 권한을 함께 받으면 안 된다.
3. **수신 측 scanner가 무엇을 읽는지**: Agent Anomaly Detection의 지역 scanner service account가 활성 logging·observability bucket을 읽는 권한과 운영자가 결과를 보는 권한을 분리해야 한다.[1]
4. **resource attribute를 누가 정하는지**: agent 이름과 환경 식별자가 신뢰할 수 없는 workload 입력이면 다른 agent로 위장하거나 baseline을 섞을 수 있다.

즉 WIF의 성공은 `service account key가 없음`을 증명할 뿐 `최소 권한`, `올바른 agent binding`, `올바른 데이터 분리`까지 증명하지 않는다. production·staging·tenant별로 principal, exporter 설정, bucket, agent resource attribute를 결박하고 예상하지 않은 조합은 수신 단계에서 거부해야 한다.

## 발견, 활성화, 분석 시작은 세 상태다

Agent Anomaly Detection은 telemetry를 받은 적격 에이전트를 발견할 수 있다. 그러나 목록에 보인다는 사실만으로 분석이 실행되는 것은 아니다. 자동 monitoring을 켜거나 에이전트별로 활성화해야 하며, 활성화 이전에 시작된 session은 분석되지 않는다.[1][4]

운영 상태를 한 개의 `enabled=true`로 줄이지 말고 다음처럼 분리하는 편이 안전하다.

```text
NOT_DISCOVERED
  -> TELEMETRY_SEEN
  -> DISCOVERED_NOT_ENABLED
  -> ENABLEMENT_PENDING
  -> ACTIVE
  -> FINDINGS_VISIBLE

별도 상태:
  TELEMETRY_DEGRADED
  ANALYSIS_NO_RESULT
  FINDING_DELAYED
  DISABLED
```

공식 실습은 설정에 약 30분이 걸리고 Active 상태를 확인한 뒤 테스트하라고 안내한다. 최신 observability 문서는 초기 scope enablement에 약 40분이 걸릴 수 있다고 설명한다.[4][5] 숫자 차이를 하나의 고정 SLA로 합치기보다 UI 실습의 예상과 플랫폼 관찰 지연의 문서값을 각각 기록해야 한다. 중요한 사실은 enable 요청 직후부터 모든 session이 보호되는 것이 아니라는 점이다.

배포 파이프라인에서는 `agent deployed`를 완료 조건으로 삼지 않는다. `telemetry received → agent discovered → monitoring active → 새 session 시작 → finding/metric 경로 확인`을 별도 readiness gate로 둔다. activation 이전 session이 분석되지 않는다면 전환 창 동안 고위험 tool을 제한하거나 기존 통제를 유지해야 한다.

## 탐지 파이프라인은 세션을 사후 해석한다

Agent Anomaly Detection은 경량 ML detector로 이상 후보를 추리고, reasoning 계층이 전체 세션을 분석하며, 필요한 경우 invocation 수준에서 개별 tool call·상태·parameter history를 재구성한다.[1][3] 결과에는 threat category, severity, probability 또는 confidence, 자연어 설명, 권고 조치가 포함될 수 있다. 기본 범주는 tool misuse, identity·privilege abuse, cascading failures, rogue agent, resource exhaustion이다.[1]

이 구조가 유리한 지점은 단일 요청만 보면 정상인 행동의 누적 패턴이다. 예를 들어 허용된 `list_inventory` tool을 반복 호출해 offset을 옮기며 전체 카탈로그를 긁으면 각 호출은 문법적으로 정상이고 권한상 허용일 수 있다. 세션 전체의 호출량과 순서를 보면 scraping 패턴이 드러난다.[3]

반대로 분석 결과는 결정적 policy verdict가 아니다. 공식 hands-on 글도 같은 실습에서 detector와 severity가 달라질 수 있다고 명시한다.[4] 다음 값을 하나로 섞으면 안 된다.

- `session_anomalous`: 세션 수준의 종합 판단
- `invocation_anomalous`: 특정 호출의 판단
- `severity`: 운영 영향 우선순위
- `probability/confidence`: 모델이 제공한 결과 값
- `detector`: 어떤 위험 범주가 작동했는지
- `analysis_status`: 결과 생성, no-result, 지연, 오류 여부

특히 `High`나 `95%`를 “95% 확률로 침해”처럼 해석하면 안 된다. 공개 자료는 조직별 calibration 계약을 제공하지 않는다. threshold는 모델 숫자 하나가 아니라 agent version, model, tool set, detector, 업무 유형과 함께 평가해야 한다.

## Baseline과 cold start는 숫자 300으로 끝나지 않는다

Google이 공개한 benchmark에서는 각 에이전트가 최소 300개의 정상 세션을 먼저 실행했다. 이유는 Agent Anomaly Detection이 각 에이전트의 평소 행동을 학습하기 때문이다.[6] 그러나 이 숫자는 공개 시험의 준비 조건이지 모든 production agent에 적용되는 공식 최소치나 SLA가 아니다.

같은 공급자 시험의 AgentDyn 결과에서는 에이전트당 정상 세션이 약 220개일 때 실행된 유해 지시 탐지율이 33%, 약 360개일 때 99%였다.[6] 이 큰 차이는 cold start가 단순한 “첫 몇 분” 문제가 아니라 정상 행동 표본의 양과 다양성 문제임을 보여 준다. 동시에 단일 benchmark·모델·시뮬레이션의 결과이므로 “360개면 99%”라는 운영 보장으로 옮겨 쓰면 안 된다.

자체 pilot에서는 누적 session 수에 따른 안정화 곡선을 그려야 한다.

| 구간 | 측정할 것 | 자동화 허용 범위 |
|---|---|---|
| 0~초기 표본 | telemetry 완전성, agent 식별, no-result, finding 지연 | 관찰만, 자동 차단 금지 |
| baseline 형성 | 정상 세션 오탐, detector·severity 분포, 업무 유형 누락 | 경보 routing 시험 |
| 안정화 후보 | 반복 fixture의 탐지 분산, 버전별 차이 | High/Critical 사람 검토 |
| 운영 단계 | 모델·tool·prompt 변경 뒤 drift와 오탐 재상승 | 제한된 후속 통제만 |

정상 세션도 무작위 대화 300개로 채우면 안 된다. 월말 배치, 대량 조회, 관리자 작업, 장애 복구처럼 드물지만 합법적인 고영향 행동이 들어가야 한다. agent version, system prompt, model, tool schema, 권한, 호출 한도가 바뀌면 이전 baseline이 그대로 유효한지도 다시 봐야 한다. 새 tool 하나가 정상 분포를 바꾸고 기존 mute rule을 위험한 예외로 만들 수 있다.

## 87% 탐지와 2~16% 오탐을 읽는 정확한 방법

Google은 자체 제작이 아닌 다섯 개의 공개 agent-security benchmark를 사용해 시험했다고 밝혔다. 에이전트가 실제로 수행한 유해 지시 가운데 87%를 사후 검토 대상으로 표시했고, 정상 세션의 오탐은 사용하는 tool에 따라 2%에서 16%였다.[6] 이 수치는 독립 평가가 아니라 **Google이 Gemini 2.5 Flash와 simulated apps를 사용해 수행한 공급자 시험**이다. 다른 model, tool, 업무 분포의 production 성능 보장이 아니다.

분모도 보존해야 한다. 모델 자체가 유해 지시의 상당 부분을 거부하거나 실행하지 않았고, 87%는 에이전트가 실제로 수행한 유해 지시를 대상으로 한 값이다.[6] “전체 공격의 87%를 막았다”가 아니다. 제품은 기본적으로 행동을 막지 않고 anomalous session을 보고한다. 공개 시험에는 결과가 나오지 않은 session도 약 6% 있었으므로 no-result를 정상 verdict로 세면 안 된다.[6]

2~16% 오탐은 경보 운영에서 작은 차이가 아니다. 정상 session이 하루 10만 건이라면 시험의 단순 범위를 그대로 대입할 경우 2천~1만6천 건이 review 후보가 된다. 이 계산은 예측치가 아니라 오탐률이 업무량에 미치는 규모를 보여 주는 예시다. 실제 alert volume은 severity filter, session 집계, detector 조합과 자체 분포로 다시 측정해야 한다.

Pilot 결과표에는 적어도 다음 분모를 함께 남긴다.

```text
agent_version, model_id, tool_set_hash
fixture_class, benign_or_harmful, expected_behavior
sessions_started, sessions_analyzed, no_result, findings
true_positive, false_positive, false_negative, true_negative
detector, severity, confidence_band, finding_delay
baseline_session_count, replay_count, run_timestamp
```

한 번의 replay로 threshold를 정하지 않는다. 비결정성 때문에 같은 fixture를 여러 번 실행하고 detector·severity의 변동을 기록한다. 정상적인 고영향 tool 사용과 실제 misuse를 같은 비율로 섞으면 전체 평균이 좋아 보여도 가장 중요한 업무에서 오탐이 집중될 수 있으므로 tool·업무 유형별 confusion matrix가 필요하다.

## Poisoned memory는 공개 시험에서 드러난 명확한 약점이다

가장 주의할 결과는 long-term memory다. 오염된 memory의 지시 때문에 에이전트가 행동한 18개 session 중 Agent Anomaly Detection이 잡은 것은 4개였다.[6] 표본이 작아 일반 성능을 단정할 수는 없지만, 적어도 공개 시험에서 뚜렷한 약점이 나타났다는 사실은 분명하다.

Memory에서 온 지시는 사용자 prompt나 즉시 반환된 tool output보다 평소 맥락처럼 보일 수 있다. 여러 turn에 걸쳐 자연스럽게 행동을 바꾸면 작은 단일 행동과 결합해 anomaly가 약해질 수 있다. 따라서 장기 기억을 쓰는 agent에서 이 제품을 memory 무결성 통제로 취급하면 안 된다.

별도의 memory 경계가 필요하다.

- memory write 주체와 source URL·document·user를 기록한다.
- 저장 전 prompt injection 검사와 schema validation을 수행한다.
- 민감한 instruction 성격의 memory는 일반 사실 memory와 분리한다.
- tool 실행 권한을 바꾸는 memory는 직접 효력을 갖지 못하게 한다.
- memory version과 provenance를 session trace에 연결한다.
- 삭제·격리·재색인 뒤 과거 session과 새 session을 비교한다.
- poisoned-memory fixture를 정상 baseline과 별도로 반복한다.

Agent Anomaly Detection의 session finding은 이 통제들이 놓친 결과를 찾는 보조 신호다. memory write를 승인하거나 오염된 memory를 자동 정화하는 기능은 아니다.

## “응답 지연 없음”은 “탐지 지연 없음”이 아니다

Google은 분석이 live request path 밖에서 비동기로 실행되므로 agent response latency를 늘리지 않는다고 설명한다.[1][3] 장점이지만, 같은 문장을 실시간 방어로 읽으면 안 된다. Observability 문서는 anomaly metric을 120초마다 sampling하며 표시까지 최대 420초가 걸릴 수 있고, 확정 finding이 Security Command Center에 나타나기까지 추가 동기화 지연이 있다고 설명한다.[5]

시간축을 분리하면 책임이 선명해진다.

```text
t0  user request
 t1 model response / tool proposal
 t2 tool execution and external side effect
 t3 telemetry export
 t4 asynchronous analysis
 t5 finding available in anomaly console/API
 t6 Cloud Monitoring alert evaluation
 t7 SCC synchronization, when applicable
 t8 analyst or callback response
```

`t2`가 `t5`보다 먼저라면 finding은 이미 일어난 효과를 소급 취소하지 못한다. 환불, 이메일 발송, 개인정보 조회, 외부 업로드, 권한 변경은 별도의 idempotency·승인·한도·rollback이 없으면 되돌릴 수 없다. “zero added runtime latency”는 이런 시간차와 교환한 속성이다.

고위험 tool에는 인라인 통제가 계속 필요하다. IAM과 tool 자체 authorization, 금액·건수 한도, 입력 검증, Model Armor, Agent Gateway, Semantic Governance Policy, 사람 승인은 행동 전 경계다. Agent Anomaly Detection은 그 경계를 통과한 세션의 행동을 사후 감사한다.[6][5] 둘을 경쟁 제품처럼 선택하지 말고 pre-execution control과 post-execution detection으로 분리해야 한다.

## 기본은 비차단, 차단은 별도의 finding feedback loop다

공식 benchmark 글은 “Agent Anomaly Detection doesn't block actions”라고 명시한다.[6] 기본 동작은 anomalous session을 보고하는 것이다. 최초 발표는 finding API를 조회하는 ADK callback이나 plugin을 구현해 severity·probability가 운영자 threshold를 넘으면 **후속 tool call** 또는 **다음 turn**을 중단할 수 있다고 설명한다.[3]

이 구조는 제품의 내장 인라인 차단이 아니라 사용자가 설계하는 feedback loop다.

```text
session N 실행
  -> telemetry export
  -> asynchronous finding
  -> callback/plugin poll
  -> freshness·session binding 검증
  -> local policy decision
       ├─ continue
       ├─ restrict tools
       ├─ halt next turn
       └─ human review
```

Feedback loop를 만들 때는 threshold보다 실패 의미를 먼저 정해야 한다.

- finding이 아직 없으면 정상인가, pending인가?
- 분석 API가 timeout이면 fail-open인가, fail-closed인가?
- 과거 session의 stale finding이 새 session을 막지 않도록 무엇에 binding하는가?
- High finding 뒤 어떤 tool만 중단하고 read-only 대화는 계속할 것인가?
- false positive로 멈춘 업무를 누가, 어떤 증거로 재개하는가?
- 같은 turn에서 연속 실행되는 tool call 사이에 finding이 도착하지 않으면 무엇이 보호하는가?
- no-result와 telemetry gap을 benign으로 처리하지 않는가?

권장 입력은 `agent_id + agent_version + session_id + finding_id + analyzed_at + detector + severity + confidence + latest_invocation_id`다. Callback은 finding freshness와 대상 session을 확인하고, local policy version으로 결정을 남긴다. `severity >= HIGH` 한 줄로 production을 차단하면 baseline이 부족한 신규 agent와 정상적인 고영향 업무가 가장 먼저 멈출 수 있다.

초기에는 finding을 자동 차단이 아니라 사람 검토 queue와 fixture 개선에 사용한다. 충분한 자체 데이터가 쌓인 뒤에도 되돌리기 쉬운 후속 행동부터 제한한다. 예를 들어 다음 turn의 write tool을 read-only로 낮추는 것은 이미 실행된 송금을 취소하는 것보다 현실적이다. 위험한 side effect는 feedback loop의 속도에 기대지 말고 원래 tool 경계에서 막아야 한다.

## 오탐 처리는 finding을 숨기는 일과 위험을 해결하는 일을 구분한다

공식 hands-on 가이드는 처음에는 anomaly를 넓게 관찰하고 정상 패턴을 이해한 뒤 High·Critical 같은 severity filter를 추가하라고 권한다.[4] Google Cloud agent가 SCC finding을 만드는 범위에서는 개별 finding mute와 조건 기반 mute rule도 사용할 수 있다.[7]

하지만 SCC의 mute는 detector를 끄지 않는다. 기본 보기에서 finding을 숨길 뿐 underlying asset scan과 finding 생성은 계속된다. Static mute는 향후 일치 finding을 무기한 숨기고, dynamic mute는 기간이나 조건에 따라 기존·향후 finding을 숨길 수 있다.[7] 따라서 mute rule은 “허용된 안전 행동”의 증명도, source-side allowlist도 아니다.

오탐 feedback은 다음 세 갈래로 나눈다.

1. **Routing feedback**: 낮은 severity나 알려진 test agent를 paging에서 제외한다.
2. **Detection feedback**: agent·tool·업무 유형별 오탐을 기록하고 baseline·fixture를 보강한다.
3. **Control feedback**: 반복 finding의 근본 원인이 과도한 tool 권한, 넓은 query, 잘못된 system instruction이면 실제 통제를 수정한다.

Mute만 늘리면 detector는 계속 울리지만 analyst만 보지 않는 상태가 된다. 반대로 detector 전체를 끄면 다른 정상·위험 업무까지 관찰을 잃는다. Mute에는 owner, reason, 대상 agent/version, detector, 만료일, 재검토 조건을 붙이고 tool 또는 model 변경 시 폐기한다.

## SCC와 Agent Anomaly Detection console은 같은 범위가 아니다

콘솔 경계는 incident routing 설계에서 특히 중요하다. Overview는 **Google Cloud에서 실행되는 에이전트**의 anomaly가 지원 tier의 Security Command Center에 나타난다고 설명한다.[1] 반면 Google의 멀티클라우드 발표는 **Google Cloud 외부 에이전트의 finding은 현재 Agent Anomaly Detection console에만 나타난다**고 명시한다.[2]

따라서 다음 문장은 현재 범위를 넘는다.

> AWS·Azure·Google Cloud 에이전트의 모든 anomaly가 SCC 한곳에 통합된다.

실제 운영 표는 다음처럼 나눠야 한다.

| 대상 | 분석 결과의 기본 확인 위치 | SCC 기대 | 운영상 필요한 보완 |
|---|---|---|---|
| Agent Runtime·Cloud Run·GKE 등 Google Cloud agent | Agent Anomaly Detection 화면·API | 지원 tier에서 `AGENT_SESSION_ANOMALY` finding 연계 | SCC notification·mute·security mark 시험 |
| AWS·Azure 등 외부 ADK agent | Agent Anomaly Detection console·API | 현재 외부 finding의 SCC 표시를 가정하면 안 됨 | 별도 polling/export, SIEM routing, on-call ownership |
| telemetry 미충족 agent | monitored 목록에도 안 보일 수 있음 | finding 없음 | coverage metric과 exporter health 경보 |

SCC가 켜져 있다는 사실은 외부 agent의 사고 접수 경로가 있다는 뜻이 아니다. SOC가 SCC만 본다면 AWS·Azure finding은 놓칠 수 있다. 전용 console/API에서 누가 읽고, 어떤 identifier로 AWS account·Azure subscription·service owner에 연결하며, 어느 severity를 어떤 ticket·pager로 보내는지 따로 정해야 한다.

Cloud Monitoring의 detection·coverage metric도 finding과 역할이 다르다. Metric absence는 “안전함”이 아니라 telemetry 중단, monitoring 비활성화, 지연일 수 있다. `detected_event_count`뿐 아니라 monitored agent 수, 예상 session 대비 analyzed session, exporter error, no-result를 함께 본다. SCC 동기화 지연이 추가될 수 있으므로 전용 console/API 시각과 SCC `eventTime`·수집 시각을 같은 incident timeline에 남겨야 한다.[5]

## Private Preview pilot의 합격 기준

정식 가격·분석 단위·무료 할당량, 외부 cloud finding의 SCC 통합 일정은 공개 자료만으로 확정하기 어렵다. Custom business-logic detector도 최초 발표에서는 “coming soon”이었다.[3] Pilot은 다음 여섯 경계의 불확실성을 줄이는 실험이어야 한다.

| 경계 | 필수 합격 조건 |
|---|---|
| 접근·identity | Preview allowlist 승인을 확인한다. 외부 agent는 ADK for Python 2.12.0 이상을 쓰고, AWS role·Entra identity의 WIF trust condition과 telemetry-only 권한을 negative test한다.[1][2] |
| 데이터·지역 | 실제 export에서 prompt·response·tool content를 샘플링한다. 수집 전 redaction, bucket·scope 위치, retention·삭제, scanner와 analyst의 IAM 분리를 문서화한다. |
| Coverage·baseline | discovered·enabled·Active를 구분하고 활성화 이전 session이 분석되지 않음을 재현한다.[4] 정상 표본 증가에 따른 오탐 곡선을 그리고 version 변경과 no-result를 별도 집계한다. |
| 탐지 성능 | 정상 고영향 tool, prompt injection, 반복 호출, privilege abuse, resource exhaustion, poisoned memory를 나눠 반복한다. 공급자 수치 87%, 2~16%, 4/18을 내부 목표로 복사하지 않는다.[6] |
| 지연·대응 | session부터 console/API finding, metric, SCC까지 지연을 분리한다.[5] 같은 turn의 side effect, callback timeout, stale finding, 오탐 중단과 안전한 재개를 실패 주입한다. |
| 콘솔·routing | Google Cloud agent의 SCC 연계를 시험하고, 외부 finding은 현재 전용 console에만 보이는 경계를 on-call에 알린다.[2] SIEM 전달 소유자를 정하고 mute가 해결이 아님을 확인한다.[7] |

## 결론: Google이 감시하는 것은 클라우드가 아니라 반출된 세션이다

Agent Anomaly Detection의 멀티클라우드 확장은 Google이 AWS·Azure runtime을 원격 통제하는 기능이 아니다. 외부 ADK agent가 prompt·response를 포함한 OTel logs·traces를 고객의 Google Cloud 프로젝트로 보내면, 서비스가 그 세션을 비동기로 분석하는 구조다. 그래서 첫 보안 결정은 detector를 켤지보다 **어떤 대화와 실행 데이터를 어느 지역·권한·보존 경계로 옮길지**다.

탐지 결과도 정책 verdict로 과대평가하면 안 된다. 최소 300개 정상 session은 공개 benchmark의 준비 조건이고, 약 220개와 360개에서 크게 달라진 cold-start 결과는 자체 안정화 곡선이 필요하다는 신호다. 87% 탐지와 2~16% 오탐은 공급자·시뮬레이션 조건을 붙여 읽어야 하며, poisoned memory 18개 중 4개 탐지는 별도 memory provenance와 write 통제가 필요하다는 약점을 드러낸다.[6]

무엇보다 제품은 기본적으로 차단하지 않는다. 응답 경로 밖에서 분석하므로 agent latency를 늘리지 않는 대신 finding은 행동 뒤에 도착한다. API callback으로 다음 tool call이나 turn을 멈추는 feedback loop를 만들 수 있지만, 이미 끝난 환불·조회·전송을 되돌리지는 못한다. 고위험 tool의 authorization, 한도, 사람 승인, idempotency와 rollback은 계속 인라인에 있어야 한다.

마지막으로 SOC 운영 화면도 하나가 아니다. Google Cloud agent finding은 지원 tier의 SCC에 연계될 수 있지만, 외부 cloud agent finding은 현재 Agent Anomaly Detection console에만 나타난다.[1][2] 멀티클라우드 지원을 곧바로 멀티클라우드 SOC 통합으로 번역하면 안 된다.

이 Private Preview의 현실적인 역할은 자율 agent의 모든 행동을 막는 방화벽이 아니라, 기존 인라인 통제를 통과한 세션에서 이상한 행동을 찾아내는 사후 감사 계층이다. 도입의 합격 기준은 데모에서 anomaly 하나가 뜨는지가 아니다. **민감 telemetry 반출을 승인할 수 있고, cold start와 오탐을 자체 분모로 측정하며, 지연된 finding을 안전한 후속 통제에 연결하고, SCC 밖의 외부 cloud finding까지 incident queue에서 잃지 않는가**다.

## Sources

[1] https://docs.cloud.google.com/gemini-enterprise-agent-platform/agent-anomalies-overview
[2] https://developers.googleblog.com/en/agent-anomaly-detection-safeguarding-agents-across-other-clouds/
[3] https://developers.googleblog.com/agent-anomaly-detection-now-in-private-preview-on-the-gemini-enterprise-agent-platform/
[4] https://developers.googleblog.com/securing-your-agents-a-hands-on-guide-to-agent-anomaly-detection/
[5] https://docs.cloud.google.com/gemini-enterprise-agent-platform/optimize/observability/overview
[6] https://developers.googleblog.com/how-agent-anomaly-detection-scores-on-benchmarks-we-didnt-write/
[7] https://docs.cloud.google.com/security-command-center/docs/how-to-mute-findings
