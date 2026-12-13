---
title: "AgentCore 서드파티 가드레일 GA: 지원 5개사와 fail-closed 운영 비용"
date: 2026-12-08 06:25:00 +09:00
categories: ["AI 에이전트"]
description: "AgentCore Policy가 현재 지원하는 서드파티 가드레일 5개사, CrowdStrike의 coming soon 상태, 외부 동기 호출과 fail-closed 장애 전파를 정확히 운영하는 방법을 정리한다."
featured_image: "https://picsum.photos/seed/amazon-bedrock-agentcore-third-party-guardrails-ga/1600/900"
tags: ["Amazon Bedrock AgentCore", "Guardrails", "Policy", "Fail Closed", "AgentCore Gateway", "AI Security"]
---

![주황색과 보라색 노을 아래 바다 전망대에 사람들이 서 있다](https://picsum.photos/seed/amazon-bedrock-agentcore-third-party-guardrails-ga/1600/900)

Amazon Bedrock AgentCore Policy의 서드파티 가드레일 통합이 정식 출시됐다. launch 시점에 사용할 수 있는 공급자는 **5개사**다. Check Point Lakera Guard, Netskope AI Guardrails, Rubrik Agent Cloud, SentinelOne Prompt Security, Zscaler AI Guard가 발표에 포함됐다. **CrowdStrike는 coming soon**으로만 예고됐으며 현재 지원 공급자 수에 넣으면 안 된다.[1]

이 기능은 각 공급자의 detector 결과를 직접 최종 정책으로 쓰지 않는다. 고객이 기존 provider account·license·credential을 가져와 AgentCore에 등록하고, provider가 detection result를 반환하면 AgentCore Policy가 고객이 작성한 규칙을 적용해 최종 allow 또는 deny를 결정한다.[1] 확률적·공급자별 신호와 deterministic enforcement를 나누는 것이 설계의 출발점이다.

동시에 중앙 enforcement는 외부 의존성을 요청 경로에 넣는다. provider가 느리거나 사용할 수 없고, credential이 거부되거나 provider error가 발생하면 third-party check는 fail closed되어 요청 또는 응답을 거부한다. streaming response라면 중간에 종료될 수 있다. 보안 우회는 막지만 가용성, 지연시간, rate limit, 비용이 policy 경로로 전파된다. 이 글은 공급자 성능을 직접 측정한 결과가 아니라 이 GA 기능의 운영 경계를 검토한 도입 가이드다.

## 현재 5개 공급자와 이름 정규화

발표문과 개발자 reference의 이름은 완전히 같지 않다. 운영 registry에는 마케팅 이름과 provider ID를 함께 저장해야 한다.

| 발표 이름 | 개발자 문서 이름 | provider ID/namespace |
|---|---|---|
| Check Point Lakera Guard | Check Point AI Guardrails | `CheckPoint` |
| Netskope AI Guardrails | Netskope AI Guardrails | `Netskope` |
| SentinelOne Prompt Security | Prompt Security | `PromptSecurity` |
| Rubrik Agent Cloud | Rubrik Agent Cloud | 문서의 현재 ID 사용 |
| Zscaler AI Guard | Zscaler AI Guard | 문서의 현재 ID 사용 |

현재 지원 표와 provider reference는 각 공급자의 ID, 호출 가능한 check, category, result, aggregation, 허용된 provider URL을 정의한다.[2] configuration은 사람이 읽는 브랜드명이 아니라 이 reference의 ID를 사용한다. 공급자 문서나 브랜드가 바뀌어도 policy namespace를 임의로 추정하지 않는다.

CrowdStrike는 launch announcement에 “coming soon”으로 등장하지만 현재 supported-provider table과 reference에는 없다. 따라서 UI dropdown, IaC enum, 보안 표준에서 여섯 번째 활성 공급자로 만들지 않는다. 추후 문서에 실제 provider ID와 regional availability가 게시되고 계정에서 등록 API가 성공한 뒤 별도 변경으로 추가해야 한다.

## detector 신호에서 최종 policy decision까지

서드파티 공급자는 prompt injection, sensitive data, malware, unsafe content 같은 신호를 각자의 schema와 score·level로 반환할 수 있다. 하지만 공급자별 `high`, confidence, category는 공급자마다 의미와 눈금이 다르다. AgentCore reference도 level이나 score의 의미는 provider가 정의한다고 명시한다.[3]

AgentCore Policy는 그 결과를 `when guardrails` 조건에서 평가해 고객 규칙에 따라 최종 결정을 내린다.[2] Bedrock Guardrails를 쓰는 경우에도 Gateway execution role에 필요한 호출 권한을 부여하고, Gateway target의 action과 resource를 명시한 정책에서 검사한다.[4] 예를 들어 detector가 특정 category를 반환했다고 언제나 deny할 수도 있고, action과 data path, principal, tool 위험도에 따라 다른 임계값을 적용할 수도 있다. 이때 최종 결정은 고객 정책의 결과다.

감사 로그에는 두 값을 모두 남겨야 한다.

- `provider_result`: 공급자가 반환한 category, score, level, profile
- `policy_decision`: AgentCore가 적용한 policy와 allow/deny
- `policy_version`: policy engine·policy ID·revision
- `provider_config_version`: profile·detector·endpoint 설정 버전
- `action_context`: prompt, response, tool interaction 중 검사 대상
- `latency_and_error`: provider latency, timeout, credential/error class

`provider_result=allowed`를 곧바로 최종 허용으로 기록하면 다른 AgentCore rule이 거부한 이유를 잃는다. 반대로 최종 deny만 보존하면 detector tuning과 오탐 분석을 할 수 없다.

## 세 검사 지점의 위험이 다르다

GA 기능은 prompt, model response, tool interaction을 검사할 수 있고 Amazon Bedrock Guardrails와 같은 policy engine에서 결합할 수 있다.[1] 세 지점은 실패 영향이 다르다.

### prompt 검사

model 호출 전에 입력을 검사한다. 거부되면 model token과 downstream tool 실행을 줄일 수 있다. 대신 긴 context를 외부 provider에 전송할 수 있으므로 개인정보·기밀·지역 경계를 확인해야 한다. 전체 prompt가 필요한 detector인지, 특정 data path만 보낼 수 있는지 검토한다.

### response 검사

모델이 생성한 출력을 사용자에게 전달하기 전에 검사한다. streaming 중 provider 오류나 deny가 발생하면 이미 일부 chunk가 클라이언트에 도달했는지 확인해야 한다. 문서는 third-party check 실패가 response를 deny하고 streamed response를 terminate할 수 있다고 설명한다.[2] “최종 응답이 차단됐다”와 “어떤 byte도 노출되지 않았다”는 서로 다른 노출 상태를 가리킨다. buffering 전략과 client UI를 시험한다.

### tool interaction 검사

Gateway action이 실행되기 전에 tool name과 argument를 검사한다. 환불·삭제·배포 같은 side effect에는 가장 중요한 지점이다. 다만 generic content detector만으로 resource-level authorization을 대체할 수 없다. IAM, OAuth scope, Cedar policy, downstream API validation이 함께 있어야 한다.

Bedrock Guardrails를 조합할 때도 어느 detector가 어느 data path를 보고 어떤 rule이 최종 deny를 만들었는지 유지한다. 여러 공급자의 결과를 하나의 `safe=true`로 축약하지 않는다.

## credential과 provider account는 고객 책임이다

고객은 공급자 account와 license, API key를 준비해야 한다. key는 AgentCore Identity의 API key credential provider에 저장하고, 공급자를 policy engine에 등록한다.[2] AgentCore 통합이 provider 계약이나 license를 대신 구매해 주지 않는다.

credential 수명주기에는 생성, 저장, rotation, revoke, expiry, incident response가 포함된다. 하나의 key를 여러 account·environment에서 공유하지 않고 dev·stage·prod마다 전용 key를 둔다. provider가 regional endpoint를 제공하면 reference의 URL rule 안에서 올바른 tenant host를 사용한다. 예를 들어 Check Point는 허용된 host와 고정 path가 있고, Netskope는 tenant subdomain과 `/api/v2`, Prompt Security는 regional tenant host 규칙이 있다.[3]

등록 API가 성공했다고 실제 detector 호출 성공은 canary가 증명한다. canary에는 정상 허용, 의도된 탐지, 잘못된 key, 만료 key, timeout, rate limit을 포함한다. key 값은 로그에 남기지 않고 credential ID와 version만 기록한다.

## fail closed가 정확히 뜻하는 것

third-party check가 요청 경로에 선택되면 provider unavailable, rejected credential, provider error가 허용으로 바뀌지 않는다. 요청 또는 response는 deny되고 streaming은 종료될 수 있다.[2] 이것이 fail closed의 핵심이다. 장애 시 검사를 건너뛰고 action을 계속하는 fallback은 이 보안 계약을 깨뜨린다.

그러나 fail closed를 “시스템이 안전하다”라는 포괄적 보증으로 확대하면 안 된다.

- 해당 action에 policy가 연결되지 않았다면 check 자체가 실행되지 않을 수 있다.
- agent가 Gateway를 우회해 downstream API를 직접 호출하면 이 enforcement를 지나지 않는다.
- 잘못된 data path를 검사하면 민감한 argument가 detector 입력에서 빠질 수 있다.
- provider가 정상 응답했지만 detector가 놓친 콘텐츠는 허용될 수 있다.
- response streaming의 일부가 검사 완료 전에 전달되는지는 client·buffering 계약을 확인해야 한다.
- deny 뒤 재시도가 side effect를 중복 실행하지 않도록 순서를 검증해야 한다.

따라서 fail-closed 테스트는 provider를 끄는 것만으로 끝나지 않는다. 모든 tool이 Gateway path를 쓰는지, policy association이 누락되지 않았는지, 검사 대상 field가 실제 payload와 맞는지, deny가 action 실행 전에 발생하는지를 negative test로 확인한다.

## 외부 동기 호출의 운영 비용

AgentCore는 provider latency, error, 최종 결정을 Observability와 CloudWatch에서 볼 수 있게 한다.[1] 이 지표는 선택 사항이 아니라 SLO 입력이다. 외부 detector 호출이 동기 경로에 있으면 전체 latency는 대략 `기존 처리 + provider 왕복 + policy 평가`가 된다. prompt와 response, tool에 여러 provider를 직렬 적용하면 tail latency가 누적된다.

공식 자료에는 공급자 공통 p95, 처리량, 탐지 정확도, 운영시간 절감 수치가 없다. pilot은 같은 payload·region·검사 지점에서 보호 전후 p50/p95/p99와 timeout, 사람이 오탐을 판정하는 시간을 측정해야 한다. 비용도 AgentCore 하나로 합치지 않는다. 월 추정식은 `AgentCore Policy authorization + provider license/API 호출 + Gateway operation + Bedrock Guardrails(병용 시) + CloudWatch 수집·보존·조회 + 차단·timeout 재시도 비용`이다. provider 공개 단가가 없으면 해당 항목은 견적 미정으로 남긴다.

공급자마다 다음 지표를 별도로 본다.

- p50/p95/p99 latency
- timeout·network error·HTTP error 비율
- credential reject와 rate-limit 비율
- allow·deny·error 분포
- category별 deny와 사람 재검토 결과
- streaming abort 횟수와 사용자 노출 byte
- 호출량과 provider license/API 비용

단일 평균으로 공급자를 비교하지 않는다. payload 크기, region, detector profile, 검사 지점이 같아야 의미가 있다. 공식 launch에는 검증 가능한 성능 향상률이나 공통 지연시간이 없다. 공급자별 score도 같은 척도가 아니므로 하나의 순위로 합치지 않는다.

## 가용성은 위험 등급별 업무 흐름으로 설계한다

fail closed 때문에 provider 장애가 곧 agent 기능 장애가 될 수 있다. 그렇다고 장애 시 allow로 전환하면 가장 필요한 순간에 통제가 사라진다. 대신 업무를 위험 등급으로 나눈다.

**고위험 action**은 외부 guardrail이 unavailable하면 deny를 유지한다. 사용자는 수동 승인 workflow나 별도의 검증된 비상 절차로 전환한다. 환불, 데이터 삭제, production 변경이 여기에 해당한다.

**읽기 전용 업무**는 정책적으로 승인된 경우 제한된 로컬 대체 경로를 둘 수 있다. 다만 이것은 같은 action의 fail-open이 아니라, 다른 권한·다른 tool·더 좁은 data scope를 가진 명시적 degraded mode여야 한다.

**모델 응답**은 검사 완료 전 buffer하거나, 민감 workflow에서는 streaming을 비활성화할 수 있다. 낮은 위험의 대화에서는 중단 UI와 재시도 안내를 설계하되 이전 chunk 노출을 감사한다.

circuit breaker가 provider 호출을 생략해 allow하도록 만들면 안 된다. breaker가 열리면 해당 protected action을 빠르게 deny하고 operator에게 원인을 알려 불필요한 timeout만 줄이는 방식이 적합하다.

## 정책 예외가 통제보다 넓어지지 않게 한다

운영팀은 장애 대응 중 “10분간 guardrail off” 같은 예외를 요구할 수 있다. 예외는 policy 삭제가 아니라 제한된 principal, action, resource, TTL을 가진 break-glass policy로 만든다. 두 사람 승인, ticket ID, 자동 만료, CloudWatch alarm을 요구한다. 예외 기간에도 downstream IAM과 business rule은 유지한다.

예외 종료 후에는 호출·결정·실행 로그를 대조한다. provider 장애 동안 처리하지 못한 queue를 재실행할 때 현재 policy로 다시 검사하고 idempotency key를 사용한다. 이전에 deny된 side effect를 단순 replay하지 않는다.

## 리전과 데이터 처리 계약

현재 서드파티 가드레일 availability 표가 명시한 지원 리전은 `us-east-1`, `us-east-2`, `us-west-2`, `ap-southeast-2`, `ap-northeast-1`, `eu-west-2`, `eu-north-1`의 7개다.[2] Preview와 availability는 바뀔 수 있으므로 이 목록을 고정된 전역 지원 수로 일반화하지 말고, 배포 시점에 같은 표와 대상 계정·리전의 등록 가능 여부를 다시 확인한다. AgentCore FAQ의 VPC 연결 설명은 외부 provider endpoint의 처리 위치까지 보장하지 않는다.[5] AgentCore 배포 리전과 외부 provider의 데이터 처리 위치는 별도 계약으로 남긴다.

prompt나 tool argument가 provider endpoint로 전송되면 해당 provider의 region, subprocessor, retention, logging, training-use, incident notification 조건이 적용된다. 고객은 각 provider와 별도 data-processing agreement를 검토해야 한다. AgentCore에서 API key를 안전하게 보관한다는 사실은 외부 처리 계약을 없애지 않는다.

특히 global 또는 미국 endpoint만 제공하는 공급자는 유럽·한국 workload의 데이터 residency 요구와 충돌할 수 있다. deployment region만 보고 적합 판정을 내리지 않고 실제 provider URL과 계약을 함께 inventory에 넣는다.

## 동기 집행 경로를 열 조건

- 현재 지원 목록을 5개사로 명시하고 CrowdStrike에 coming soon 상태를 부여했는가.
- marketing name, 문서 이름, provider ID를 registry에서 매핑했는가.
- provider detection과 AgentCore 최종 decision을 따로 기록하는가.
- prompt·response·tool interaction의 검사 시점과 data path를 검증했는가.
- API key를 AgentCore Identity에 저장하고 환경별로 rotation하는가.
- provider URL rule과 실제 data-processing region을 확인했는가.
- unavailable·credential reject·timeout·rate limit에서 deny되는지 시험했는가.
- streaming 중단 전에 노출될 수 있는 byte를 확인했는가.
- Gateway 우회와 policy association 누락을 negative test했는가.
- 고위험 업무의 degraded mode가 fail-open이 아닌 별도 제한 workflow인가.
- provider latency·availability·비용을 SLO와 원장에 포함했는가.
- break-glass 예외가 TTL과 승인·감사 절차를 갖는가.
- 14일 canary에서 p99·오탐 재검토시간·provider 오류율·1천 건당 비용이 승인 예산 안이고, 장애 fixture의 protected action 허용 건수가 0인가.

AgentCore의 서드파티 가드레일 GA는 여러 보안 공급자의 신호를 agent 코드 바깥의 일관된 policy plane으로 모은다. 그 장점은 detector를 직접 통합하는 코드를 줄이고 최종 allow/deny를 고객 규칙으로 통일하는 데 있다. 대가도 분명하다. 공급자의 동기 지연, 장애, rate limit, license, 데이터 처리 계약이 Gateway 경로에 들어온다. 현재는 5개 공급자만 지원되고 CrowdStrike는 아직 coming soon이다. 이 목록과 fail-closed 의미를 정확히 유지해야 중앙 통제가 우회 없는 집행점이 될 수 있다.

고위험 쓰기 action에는 곧바로 전면 adopt하지 말고 **한 공급자·한 검사 지점 pilot**으로 시작한다. 위 14일 exit criterion과 credential rotation·policy rollback을 통과하면 범위를 넓힌다. 데이터 처리 계약, provider 단가, p99 예산 중 하나라도 확정되지 않으면 wait하고, CrowdStrike는 문서상 current provider가 된 뒤 별도 평가한다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/agentcore-policy-3-p-guardrails/
[2] https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/policy-third-party-guardrails.html
[3] https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/policy-third-party-guardrails-reference.html
[4] https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/policy-guardrails-in-policies.html
[5] https://aws.amazon.com/bedrock/agentcore/faqs/
