---
title: "AWS Greenlight 프리뷰: '결정론적 에이전트'가 아니라 도구 호출 정책을 검증하는 서비스"
date: 2026-12-08 06:50:00 +09:00
categories: ["보안"]
description: "AWS Greenlight가 형식 검증하는 범위를 한 세션의 도구 호출 순서와 정책 가정으로 한정하고, 모델 추론·도구 내부 효과·외부 IAM 통제와 분리해 운영한다."
featured_image: https://picsum.photos/seed/aws-greenlight-preview-deterministic-tool-policy-boundary/1600/900
tags: [AWS Greenlight, Dogwood, 형식 검증, 에이전트 보안, AgentCore Gateway, Strands Box]
---

![겹겹이 이어진 산과 골짜기 위로 옅은 안개가 깔려 있다](https://picsum.photos/seed/aws-greenlight-preview-deterministic-tool-policy-boundary/1600/900)

AWS Greenlight는 비즈니스 규칙을 agent policy로 바꾸고, 활성화 전에 automated reasoning으로 검사한 뒤 AgentCore Gateway나 Strands Box에 배포하도록 돕는 preview 서비스다.[1] “결정론적 검사”의 검증·집행 범위는 **승인된 정책이 적용되는 도구 호출**이다. 모델의 추론, 도구 내부 부작용, 외부 IAM·resource policy, 실제 사용자 directory는 별도 증거가 담당한다.

## 검증 단위는 도구 호출 정책이다

Greenlight는 자연어 절차와 문서, recorded tool call에서 rule 후보를 만들고 사용자가 검토하도록 한다. Tool schema를 확인하고, 과거 호출 replay, policy analysis, property check, test case를 조합한다. 공식 설명은 정책을 formal logic으로 변환하고 solver가 한 session에서 rule을 깨는 가능한 call sequence를 찾는다고 말한다.[2]

예를 들어 500달러가 넘는 환불 전에 manager approval call이 있어야 한다는 정책을 생각할 수 있다. Solver는 정책과 tool schema, platform이 call을 기록하는 방식에 대한 가정 아래 approval 없이 refund가 허용되는 순서가 있는지 찾는다. 이것은 실제 manager directory가 정확한지, approval tool이 진짜 승인을 반환했는지, refund API가 중복 결제를 하지 않는지까지 증명하지 않는다.

따라서 정책 property를 다음처럼 정확히 적어야 한다.

- “승인 call 없이 500달러 초과 refund tool call은 허용되지 않는다.”
- “승인 call이 있었다는 기록만으로 실제 manager 승인을 보장하지 않는다.”
- “Refund tool이 허용된 인자를 정확히 집행한다는 것은 별도 계약이다.”

첫 문장은 Greenlight 분석 대상이 될 수 있고, 뒤 두 문장은 외부 evidence와 runtime test가 필요하다.

## 모델 밖 강제의 의미

System prompt는 모델을 안내하지만 deterministic enforcement와 역할이 다르다. Greenlight가 만든 policy는 모델 밖의 AgentCore Gateway policy engine 또는 Strands Box에서 call 전에 평가된다.[3] 모델이 규칙을 잊거나 prompt injection에 흔들려도 enforcement point가 call을 거부할 수 있다는 것이 핵심이다.

하지만 Greenlight 서비스가 모든 runtime request를 직접 중계하는 것으로 표현하면 안 된다. Greenlight는 authoring, checking, deployment를 돕고 실제 runtime decision은 target policy engine이 수행한다. Deployment target이 없으면 policy를 만들고 검사해 export할 수 있지만 runtime enforcement는 없다.[3]

Gateway와 Strands Box의 상태 보존 계약도 같다고 일반화하면 안 된다. Strands Box는 call history를 약 1초 단위 batch로 저장한다. Box가 crash하거나 stop하면 아직 저장되지 않은 최근 call이 유실될 수 있고, 재개 뒤 policy engine은 그 call이 없었던 것처럼 이후 요청을 판단한다.[4] 앞선 call 횟수, 승인, 누적 금액처럼 history에 의존하는 sequence policy는 이때 call을 통과시키는 fail-open 결과를 낼 수 있다. 이는 문서화된 **Strands Box 고유 한계**이며, 같은 동작을 AgentCore Gateway에도 적용된다고 추론해서는 안 된다.

이 구분은 incident 조사에서 중요하다. 잘못된 policy authoring인지, Greenlight analysis의 가정 누락인지, deployment drift인지, Gateway·Box enforcement 실패인지 원인을 나눌 수 있어야 한다. Policy source hash, analysis receipt, deployment target, active policy version을 같은 원장에 저장한다.

## 결과 상태를 pass/fail로 줄이지 않기

Greenlight limitation 문서는 analysis result를 여러 상태로 구분한다.[4]

- **Verified**: 허용된 모든 call sequence에서 property가 성립
- **Verified, assuming**: 특정 call이 의도대로 동작했다는 가정 아래 성립
- **Verified, not replayed**: 정책상 가능한 경로가 있지만 replay가 확인하지 못함
- **Holds only for these spellings**: 특정 문자열 표현에서만 성립하며 verified로 취급하지 않음
- **Not verified**: 반례 call trace가 존재
- **Inconclusive**: 시간 제한이나 분석 한계로 결론을 내리지 못함

`Verified assuming`을 Verified로 접으면 tool return에 대한 가정이 사라진다. `Verified not replayed`는 실제 환경에서 실행 가능하다는 확인 전 상태다. `Inconclusive`는 결론이 나지 않은 차단 상태다. 운영 gate는 상태마다 다른 승격 규칙을 가져야 한다.

권장 정책은 unconditional Verified만 자동 승격 후보로 두고, Verified assuming은 명시된 tool contract test와 함께 검토하며, not replayed는 staging replay가 될 때까지 production 승격을 막는 방식이다. Holds only for these spellings는 canonicalization을 보완하고, Not verified는 반례를 test fixture로 저장한다. Inconclusive은 policy 범위를 줄이거나 수동 review가 끝날 때까지 차단한다. 이는 서비스 기본 동작이 아니라 조직이 선택할 승격 규칙이다.

## “every possible sequence”의 우주

공식 설명은 solver가 session 안의 every possible sequence를 탐색한다고 표현한다.[2] 여기서 “possible”은 policy·schema·call record가 정의한 우주에 한정된다. 입력은 policy set, Greenlight가 tool을 위해 만든 schema, platform call record에 대한 가정이다.[4] Schema가 필드를 빠뜨렸거나 tool이 schema 밖에서 행동하면 proof universe에도 없다.

Session boundary도 중요하다. 한 session의 approval을 다른 session이 재사용할 수 있는지, external state가 session 사이에 바뀌는지, replay가 어떤 ordering을 보존하는지 확인해야 한다. Policy가 “이전에 approval call이 있었다”만 검사한다면 approval 대상·금액·사용자·만료가 현재 refund와 연결되는지 별도 조건이 필요하다.

String spelling 문제도 실제 우회가 된다. `USD 500`, `500.00`, locale comma, Unicode normalization, account alias가 같은 의미를 다르게 표현할 수 있다. Holds only for these spellings 상태는 semantic identity가 canonical form으로 정규화되지 않았음을 보여 준다. Model prompt에서만 표기를 강제하지 말고 policy engine 앞의 typed schema에서 정규화하는 편이 안전하다.

## Greenlight가 알 수 없는 것

분석기는 tool이 실제 반환한 값을 항상 볼 수 없다. Approval tool이 성공을 반환했지만 backend에는 반영되지 않았거나, 사용자 directory가 바뀌었거나, external policy가 request를 다시 허용·거부할 수 있다.[4] 이 한계를 세 범주로 나누면 운영하기 쉽다.

1. **관찰 불가 return**: call 기록은 있으나 실제 의미와 진위를 확인하지 못함
2. **외부 state**: IAM, resource policy, directory, database 상태가 분석 model 밖에 있음
3. **tool 내부 효과**: tool 구현이 schema와 다른 부작용을 만들거나 부분 성공함

Greenlight proof만으로는 이 세 항목을 검증할 수 없다. Tool contract test, IAM simulation, integration test, audit log read-back을 함께 써야 한다. 특히 money movement, deletion, credential change처럼 되돌리기 어려운 action은 allowed decision 뒤 실제 effect를 검증하고 idempotency key를 사용한다.

## Recorded trace와 replay의 한계

Recorded call replay는 정책을 과거 traffic에 적용했을 때 무엇이 막혔을지 알려 준다. 과거에 등장하지 않은 input과 ordering은 replay에서 확인되지 않는다. Solver analysis가 그 공백을 넓게 탐색하지만, schema와 assumption이 현실을 충분히 표현해야 한다.

Trace에는 email, card number 같은 customer data가 포함될 수 있다. Setting up 문서는 coding agent가 읽은 recorded tool call과 그 값을 AI model provider로 보낼 수 있으므로 실제 customer data를 쓰기 전에 data handling을 확인하라고 경고한다.[5] S3 test result bucket도 같은 account와 region에 필요하다.

따라서 production trace를 바로 가져오기보다 field-level redaction, synthetic equivalent, retention, bucket policy, KMS, model provider 경로를 검토한다. Redaction이 policy semantics를 없애지 않는지도 확인해야 한다. Amount를 모두 같은 placeholder로 바꾸면 threshold property를 시험할 수 없다.

## Tool schema가 사실상의 명세다

Policy는 schema에 존재하는 tool, argument, type을 대상으로 한다. Optional field, enum, nested object, canonical identifier가 실제 implementation과 맞지 않으면 analysis는 정교해도 다른 시스템을 증명한다. Runtime에서 받아들이는 unknown field와 coercion도 확인한다.

Schema gate에는 최소한 다음 negative test가 필요하다.

- 필수 approval ID 누락
- 다른 사용자 또는 다른 transaction의 approval 재사용
- amount의 음수·NaN·문자열 coercion
- Unicode와 대소문자 변형
- 중복 tool call과 retry
- session을 넘는 replay
- partial success 뒤 재호출
- schema에 없는 HTTP pass-through

공개 문서는 AgentCore Gateway HTTP pass-through request를 Greenlight가 자동 허용하지 않으며 enforce mode에서 고객 policy가 없으면 거부된다고 설명한다. 이 fail-closed 기본값을 우회하기 위해 넓은 catch-all policy를 추가하면 분석 범위가 무너진다.

## Preview 가용성과 도입 전제

Greenlight는 Kiro power, Claude Code plugin, Codex plugin 형태의 preview로 제공된다. 배포 대상은 AgentCore Gateway와 Strands Box다. 가용 리전은 버지니아 북부, 오하이오, 오리건, 프랑크푸르트, 아일랜드, 스톡홀름, 시드니다.[1] 서울은 목록에 없다.

설정에는 Mac 또는 Linux, Rust, source build되는 Dogwood CLI, 같은 account·region의 S3 result bucket, IAM policy가 필요하다. Windows는 아직 지원되지 않는다.[5] 이 전제는 개발 도구 편의가 아니라 reproducibility와 supply-chain review 대상이다. CLI source revision과 build artifact hash를 pin하고, plugin update가 policy output을 바꾸면 재분석해야 한다.

Preview에서는 policy language, result status, plugin interface, supported target이 바뀔 수 있다. Production critical path에 넣으려면 이전 policy version으로 rollback하고 Greenlight 없이 target engine에 policy를 유지할 수 있는 export 경로를 확인한다.

## Property를 작게 써야 하는 이유

“Agent는 안전하다”는 property는 분석할 수 없다. “동일 session에서 manager approval call이 없으면 500달러 초과 refund call을 deny한다”처럼 call sequence와 input을 특정해야 한다. Property가 작을수록 counterexample이 actionable하고 assumption도 읽을 수 있다.

Policy set을 다음 층으로 구성할 수 있다.

- **Capability**: 어떤 identity가 어떤 tool을 부를 수 있는가
- **Sequence**: 어떤 선행 call이 필요한가
- **Parameter**: amount, tenant, resource scope가 어떤 범위인가
- **Budget**: session별 횟수·금액 제한
- **Network**: 승인 endpoint만 접근 가능한가
- **Effect verification**: call 뒤 expected state를 다시 읽는가

Greenlight의 주된 형식 검증 범위는 앞의 call policy 층이다. Effect verification은 tool call sequence로 요구할 수 있어도, read-back 결과가 진실인지에 대한 가정이 남을 수 있다. 결과 상태에 그 assumption을 보존한다.

## 독립 enforcement를 검증하는 배포 원장

Policy authoring과 runtime active state는 다르다. Greenlight에서 approved가 된 파일이 target에 배포되지 않았거나, 오래된 version이 active일 수 있다. 다음 artifact를 연결한다.

1. Source procedure와 rule document version
2. Generated Dogwood policy hash
3. Tool schema hash
4. Property check 결과와 assumption
5. Replay dataset ID와 기간
6. Human approval record
7. Gateway 또는 Box deployment receipt
8. Active policy read-back hash
9. Runtime allow/deny audit event

마지막 active read-back이 없으면 “검증된 policy가 실행 중”이라고 말할 수 없다. 이 원장은 조직이 구현할 배포 계약이며, 실제 환경에서 완료됐다는 실행 결과와는 구별된다.

공개 자료에는 property analysis 시간, 최대 policy·trace 규모, runtime policy evaluation의 p50·p95 지연이나 처리량 SLA가 없다. 성능 pilot은 `authoring 시간`, `analysis 완료 시간`, `Inconclusive 비율`, `Gateway/Box 정책 평가 추가 지연`, `false deny로 인한 재작업 시간`을 현재 수동 review와 비교해야 한다. Greenlight가 규칙 작성을 편하게 해도 source build한 CLI, plugin·schema pinning, trace redaction, target별 배포·read-back 운영은 새 부담이다.

가격과 billable meter도 이 글의 공식 출처에는 공개돼 있지 않다. 월 비용은 `Greenlight 견적(분석·replay·정책 수 등 실제 계약 meter) + 같은 account·region의 S3/KMS 저장 + target Gateway 또는 Box 비용 + 모델 provider로 보내는 작업 + test·검토 인건비`로 산정한다. Preview 무료 여부를 추정하지 말고 견적 항을 범위로 남기며, 상태 손실 crash test와 replay가 만드는 추가 호출비도 포함한다.

## 사고 대응에서 proof를 쓰는 법

Policy 위반 action이 발생하면 active policy와 target enforcement log를 확인한다. Model output을 읽는 것만으로는 policy bypass인지 tool 내부 effect인지 판별하려면 enforcement log가 필요하다. Greenlight가 낸 counterexample과 실제 call sequence를 비교하고, schema drift와 external state를 조사한다.

반대로 legitimate action이 막히면 catch-all allow를 넣기보다 Not verified trace와 rule conflict를 검토한다. 두 문서가 충돌하면 Greenlight는 conflicting passage를 보여 주고 사용자가 resolution을 선택하도록 한다.[3] 이 결정은 policy 변경 ticket과 함께 보존해야 한다. AI가 자동으로 법률·업무 우선순위를 정한 것으로 남겨서는 안 된다.

## 도입 acceptance plan

- 한 개의 좁은 high-risk tool과 명시적 property로 시작한다.
- Tool schema와 runtime implementation을 byte/version 단위로 일치시킨다.
- Positive, negative, cross-user, cross-session trace를 만든다.
- 모든 result status와 assumption을 원문 그대로 저장한다.
- Inconclusive과 spelling-only 결과를 자동 통과시키지 않는다.
- Target deployment 뒤 active policy를 read back한다.
- 실제 allow/deny event와 tool effect audit를 연결한다.
- Strands Box에서는 선행 call 직후 약 1초 batch 저장 전 crash와 명시적 stop을 각각 일으켜 최근 history 유실 여부를 확인한다.
- 같은 session을 재개했을 때 call 횟수·선행 승인·누적 한도에 의존하는 sequence policy가 누락된 history 때문에 허용되는지 검사하고, 허용되면 fail-open으로 기록한다.
- Crash/restart 뒤 session continuity와 history 복구 범위를 증거로 남기며, 이 결과를 Gateway의 내구성 계약으로 일반화하지 않는다.
- Preview plugin·CLI update 때 policy와 property를 재검증한다.
- Greenlight가 보지 못하는 IAM, resource policy, tool 내부 control을 별도 test한다.

이 목록은 공개 문서를 바탕으로 한 검증 계획이며 실행 성과와 구별되는 검증 계획이다.

## 결론: 결정론은 agent 전체가 아니라 경계에 있다

AWS Greenlight의 가치는 LLM의 출력 자체를 결정론적으로 만드는 데 있지 않다. Business rule을 typed tool policy로 옮기고, 한 session의 허용 가능한 call sequence에서 반례를 찾으며, 승인된 policy를 모델 밖 target에서 per-call 평가하는 데 있다. 다만 target 전체에 하나의 상태 보존 보장을 붙일 수는 없다. 특히 Strands Box는 약 1초 단위 batch 저장 전에 crash·stop하면 최근 call history를 잃을 수 있어, 이전 call에 의존하는 sequence policy가 이후 call을 허용하는 fail-open 예외가 있다.[4] 이 Box 한계를 Gateway에도 일반화하지 않고 target별 durability와 restart 동작을 따로 검증해야 한다.

그 proof는 policy, schema, call-record assumption으로 경계 지어진다. 실제 tool return, external IAM, directory, network, 내부 부작용은 별도 증거가 필요하다. 따라서 되돌리기 어려운 tool 하나와 작은 property를 가진 팀만 pilot하고, unconditional Verified, staging replay, active policy hash 일치, 외부 effect read-back, 중대 false allow 0건을 모두 충족할 때만 확대한다. 여기에 사전 p95 runtime 지연 예산과 월 총비용 상한도 만족해야 한다. 가격을 확인할 수 없거나 Strands Box history-loss 시험에서 sequence policy가 fail-open인데 보상 통제를 둘 수 없다면 기다리거나 Gateway 등 다른 target을 별도로 평가한다. `Verified assuming`, `not replayed`, `spelling-only`, `Inconclusive` 상태를 단순한 pass로 합치지 않고 active policy read-back과 effect audit까지 연결할 때 Greenlight를 “결정론적 agent”라는 과장 없이 사용할 수 있다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/aws-greenlight-preview/
[2] https://docs.aws.amazon.com/greenlight/latest/userguide/what-is-greenlight.html
[3] https://aws.amazon.com/greenlight/faqs/
[4] https://docs.aws.amazon.com/greenlight/latest/userguide/limitations.html
[5] https://docs.aws.amazon.com/greenlight/latest/userguide/setting-up.html
