---
title: 'AWS IAM Credential Broker Public Preview 검증: AI 에이전트의 외부 SaaS 자격증명 경계는 어디까지인가'
date: 2026-12-04 04:20:00 +0900
categories: ["AI 에이전트"]
description: 'AWS IAM Credential Broker Public Preview의 3LO·OBO·M2M 흐름과 bearer token·API key의 마지막 노출 경계, IAM·FAS·KMS·CloudTrail 운영 조건을 검증한다.'
featured_image: 'https://picsum.photos/seed/aws-iam-credential-broker-agent-saas-credential-boundary/1600/900'
tags: [aws, iam, credential-broker, oauth, ai-agent, identity, cloud-security]
---

![짙은 푸른빛의 고요한 바닷속](https://picsum.photos/seed/aws-iam-credential-broker-agent-saas-credential-boundary/1600/900)

AWS는 2026년 11월 29일 AWS IAM Credential Broker를 Public Preview로 공개했다. 발표 시점의 범위는 모든 commercial AWS Region이며, Preview 동안 Credential Broker 자체에는 추가 요금이 없다. 지원하는 큰 흐름은 client credentials를 이용하는 machine-to-machine(M2M), authorization code를 이용하는 사용자 위임, token exchange를 이용하는 on-behalf-of(OBO) 세 가지다.[1]

OAuth client secret, authorization code, refresh token을 애플리케이션 코드에서 떼어 낼 수 있다는 점은 크다. 사용자 위임에서는 외부 시스템이 공유 계정 대신 실제 사용자를 식별해 사용자별 권한과 감사를 적용할 수도 있다.[2] 그러나 token은 외부 IdP·authorization server·SaaS가 발급하며, Broker는 이를 획득·캐시·갱신해 workload에 돌려줄 뿐이다.[3]

이 제품의 검증 질문은 다음 한 문장으로 모인다.

> 에이전트가 외부 시스템에 도달하는 동안 어떤 비밀은 사라지고, 어떤 bearer token 또는 API key가 마지막 실행 경계에 남으며, 그 값을 누가 어떤 근거로 가져갈 수 있는가?

이 글은 일반론 대신 3LO·OBO·M2M, FAS, KMS, CloudTrail 감사, 장애·철회·비용을 제품 경계에 맞춰 연결한다. 여기서 검증은 공식 문서와 API 계약의 교차 검토를 뜻한다. 정책과 테스트는 **운영 제안**이며 실행하지 않은 fixture는 제안으로 표시한다.

## 한 장으로 보는 신뢰 경계

Credential Broker를 capability proxy로 오해하면 안 된다. 외부 SaaS API를 대신 호출해 결과만 돌려주는 서비스가 아니라, 자격증명 획득 API다. OAuth 경로에서 workload가 받는 것은 실제 access token이고, API key 경로에서는 정적 key 자체다.

```text
사용자 또는 workload
    │
    ├─ AWS IAM credential + SigV4
    │
    ▼
AWS IAM Credential Broker
    ├─ IAM: provider ARN의 GetOAuthToken / GetApiKey 허용 여부
    ├─ Secrets Manager: OAuth client secret 또는 API key 보관
    ├─ KMS: cached access/refresh token 암호화
    └─ 외부 IdP·authorization server와 통신
             │
             ▼
       access token 또는 API key
             │
             ▼
신뢰된 executor ──────────────> 외부 SaaS API
   마지막 노출 경계              실제 권한·감사·철회 경계
```

호출 workload는 자신의 AWS IAM credential로 Broker 요청을 SigV4 서명한다. IAM identity-based policy는 특정 credential provider ARN의 `credentialbroker:GetOAuthToken` 또는 `credentialbroker:GetApiKey`를 허용한다. Authorization code와 일부 token exchange 구성에는 세션 시작·binding 완료·provider 조회 권한도 필요하다.[4] 이 IAM 결정은 “어느 provider에서 값을 가져갈 수 있는가”를 통제할 뿐, 외부 SaaS에서 어떤 레코드를 읽고 수정할지는 정하지 않는다. 외부 권한은 OAuth client 등록, scope, 사용자 role, tenant 정책이 결정한다.

AWS 감사는 IAM principal과 provider를, SaaS 감사는 token principal의 효과를 보여 준다. 두 기록을 연결하지 않으면 token 획득과 외부 변경 사이가 빈다.

## M2M: 사용자가 없는 application 권한

Client credentials grant는 application 또는 agent가 자기 자신으로 외부 서비스를 호출하는 흐름이다. 최종 사용자도 동의 화면도 없고, 권한은 사용자별이 아니라 application 수준이다. Broker는 token을 캐시하고 필요할 때 다시 획득한다.[5]

이 흐름은 백그라운드 동기화처럼 작업 주체가 서비스인 경우에 적합하다. 사용자 A의 권한으로 처리할 작업에 쓰면 attribution과 권한이 application으로 합쳐진다.

M2M 도입 시 다음 세 단위를 같은 것으로 취급하지 않아야 한다.

1. **AWS caller**: Broker를 호출하는 Lambda·ECS task·EKS workload 등의 IAM role
2. **OAuth client**: 외부 authorization server에 등록된 client ID와 secret
3. **SaaS principal**: 발급된 token이 나타내는 application 또는 service identity

여러 agent가 role과 OAuth client를 공유하면 양쪽 기록이 한 주체로 뭉친다. 책임 추적 단위를 role, provider, 외부 client, downstream principal 중 어디에 둘지 정해야 한다. 사용자별 권한이 필요하면 M2M이 아니라 3LO 또는 OBO를 검토한다.

## 3LO: 동의보다 어려운 것은 사용자 session binding이다

Authorization code grant, 흔히 3-legged OAuth(3LO)라 부르는 흐름에서는 사용자가 브라우저에서 외부 서비스에 동의한다. 애플리케이션은 authorization code, client secret, refresh token을 받지 않는다. 그러나 최종 access token은 받는다. 또한 현재 release에는 Broker가 제공하는 consent portal이 없으므로 애플리케이션이 redirect와 binding handler를 구성해야 한다.[6]

여기서 핵심은 OAuth state 검증만이 아니다. Broker flow를 시작한 AWS 측 사용자와 브라우저에서 동의를 마친 사용자를 일치시켜야 한다. AWS 문서는 이 추가 단계를 session binding이라 부른다. 공격자가 flow를 시작한 뒤 authorization URL을 피해자에게 보내 동의를 유도하는 상황을 막기 위한 절차다. 두 identity가 다르면 Broker는 요청을 거부하고 token을 폐기한다.[7]

운영 흐름은 다음처럼 읽어야 한다.

```text
1. 사용자 A의 identity가 들어 있는 per-user IAM session으로 OAuth session 시작
2. A가 브라우저에서 외부 IdP 로그인과 동의 수행
3. 등록된 application handler가 로그인된 A의 session과 custom state 검증
4. 같은 사용자 identity가 든 IAM session으로 session binding 완료
5. 일치할 때만 사용자 A용 access token 획득
```

애플리케이션 자체 role session 하나를 모든 사용자에게 재사용하면 이 모델을 만족하지 못한다. 사용자 A와 B의 IAM session, OAuth session, application login session, token cache key를 분리해야 한다. 불일치는 `AccessDeniedException`과 `SESSION_BINDING_IDENTITY_MISMATCH`로 실패하고 token이 보관되지 않는다. 이미 binding됐거나 만료됐거나 대기 상태가 아닌 session은 `ConflictException`과 `SESSION_STATE_CONFLICT`로 실패한다.[6]

이 두 오류는 일시 장애가 아니다. 자동 재시도나 더 넓은 role로의 fallback 대상이 아니라 보안 사건 또는 상태 충돌로 분류해야 한다. 특히 “binding이 실패했으니 M2M 공유 token으로 계속 진행”하는 fallback은 사용자 위임의 의미를 없앤다.

## OBO: 이미 가진 사용자 identity를 downstream token으로 교환한다

OBO token exchange는 사용자가 이미 로그인한 환경에서 subject token을 찾아 downstream 서비스용 token으로 교환하는 흐름이다. 공식 문서에 명시된 token exchange vendor는 Microsoft, Okta, Salesforce, custom OAuth 2.0 authorization server다. Microsoft Entra ID 경로처럼 공급자별 grant 차이도 있으므로 “OAuth 2.0이면 모두 같은 교환”으로 일반화하면 안 된다.[8]

OBO도 per-user IAM session이 필요하다. Broker는 최종 사용자를 직접 인증하는 것이 아니라 IAM federation 또는 IAM Identity Center가 session에 넣은 사용자 identity context를 신뢰한다. 이 context와 외부 subject token이 맞물려야 한다. 사용자별 session 없이 애플리케이션 role만 보내면 사용자 위임의 근거가 사라진다.

Subject token이 없는 사용자는 `SUBJECT_TOKEN_MISSING`으로 실패할 수 있다. 브라우저를 표시할 수 없는 headless caller는 필요한 동의를 완료할 수 없다. 문서는 사용자 상호작용이 없는 caller에 IAM Identity Center source 사용을 제안한다.[8] 운영팀은 이 실패를 “아직 로그인하지 않았음”으로 분류하고 사용자에게 상호작용을 요청하거나 작업을 보류해야 한다. background job에서 무한 재시도하거나 공유 service token으로 조용히 대체해서는 안 된다.

새 동의와 browser redirect가 필요하면 3LO, 기존 subject token을 downstream token으로 교환하면 OBO다. 둘 모두 사용자 identity가 포함된 per-user IAM session이 필요하다.

## 마지막 경계 1: OAuth도 workload에 bearer token을 준다

OAuth 경로가 제거하는 것은 client secret과 refresh token의 애플리케이션 보관이다. 외부 API를 호출하는 access token까지 제거하지는 않는다. `GetOAuthToken` 응답을 받은 코드에는 bearer token과 만료 정보가 들어오며, 그 순간부터 Broker 밖의 메모리·로그·trace·도구 인자가 새로운 노출 면이 된다.

Broker는 access token을 자체 만료까지, lifetime이 한 시간보다 길면 최대 한 시간까지 캐시한다. 유효한 cache는 같은 token을 반환하며 `forceAuthentication`은 cache를 우회한다.[9] 그러나 이는 기존 token의 downstream revoke가 아니다. Cache에서 사라졌거나 workload로 복사된 token은 외부 서비스에서 계속 유효할 수 있다.

따라서 에이전트 runtime 안에서도 모델과 executor를 나누는 편이 안전하다.

```text
모델·planner
  └─ "Salesforce에서 고객 123을 읽어라"라는 구조화된 요청만 생성

정책·executor
  ├─ tenant, user, operation, resource 재검증
  ├─ Broker에서 access token 획득
  ├─ Authorization 헤더를 메모리에서만 구성
  ├─ 외부 API 호출
  └─ token을 제거한 결과만 모델에 반환
```

Access token을 prompt, 모델 context, 일반 tool argument, stdout, exception message, APM span에 넣지 않는다. HTTP client의 verbose logging과 자동 header capture도 점검한다. 이 executor 분리는 AWS가 강제하는 제품 기능이 아니라, bearer token이 workload에 반환된다는 제품 경계에 대응하는 **조직의 보완 통제 제안**이다.

DPoP처럼 sender-constrained token이 필수인 환경도 주의해야 한다. 현재 getting-started 문서는 DPoP를 지원하지 않는다고 명시한다. 탈취된 bearer token의 재사용을 허용할 수 없는 기준이라면 Preview를 도입 대상에서 제외하거나 별도 egress·workload 격리 통제를 설계해야 한다.

## 마지막 경계 2: API key는 짧아지지도, 사용자별이 되지도 않는다

외부 서비스가 OAuth를 지원하지 않으면 API key provider를 쓸 수 있다. Provider에는 정적 API key 하나가 저장되고 workload는 `GetApiKey`로 key 자체를 받는다. Provider type은 생성 시 고정된다.[10]

중앙 보관과 retrieval 권한은 개선되지만 key가 단기 credential이나 사용자 identity로 바뀌지는 않는다. 반환된 key는 agent process에 남고 철회는 외부 서비스의 회전 기능에 달렸다.

그래서 API key provider에는 OAuth보다 강한 보완 통제가 필요하다.

- provider ARN별 `GetApiKey` 허용 role을 최소화한다.
- key를 받을 수 있는 executor의 network egress를 대상 SaaS endpoint로 제한한다.
- prompt, trace, crash dump, support bundle에서 secret canary가 검출되지 않는지 검사한다.
- rotation 전후 두 key의 동시 유효 구간과 rollback 절차를 기록한다.
- SaaS audit가 key 단위만 제공한다면 agent run과 tool call을 내부 correlation ID로 연결한다.

“Broker를 썼으므로 secretless”라는 표현은 API key 경로에서는 특히 부정확하다. Secret custody가 애플리케이션 설정 파일에서 Secrets Manager와 IAM retrieval path로 이동했을 뿐이다.

## IAM·Secrets Manager FAS: 생성 성공과 런타임 성공이 다르다

Credential provider가 가진 OAuth client secret 또는 API key는 고객 AWS 계정의 Secrets Manager에 저장된다. Broker는 이 secret을 읽을 때 원래 호출 IAM identity의 forward access session을 사용한다. 즉 `credentialbroker.amazonaws.com` service principal만 secret이나 KMS key에 허용한다고 끝나지 않는다. 실제 agent role의 identity policy, secret resource policy, KMS key policy가 함께 맞아야 한다.[11]

Provider 생성은 성공했어도 runtime role에 Secrets Manager read 경로가 없으면 첫 cache miss에서 실패할 수 있다. Control plane의 create 성공을 readiness로 쓰면 안 된다.

직접 secret read 우회도 막아야 한다. Runtime role이 Broker를 통하지 않고 Secrets Manager API로 client secret을 꺼낼 수 있으면, Broker의 provider 정책과 감사 경로를 건너뛴다. 운영 정책은 `aws:CalledVia`가 Credential Broker인 FAS 경로만 허용하고, 같은 role의 직접 `GetSecretValue`는 거부하는 형태를 검토할 수 있다. 정확한 condition key 조합과 resource policy는 계정 구성에 맞춰 IAM Policy Simulator와 실제 계정에서 검증해야 한다.

**제안 fixture — 아직 실행하지 않음**

1. runtime role로 `GetOAuthToken`을 호출해 cache miss 경로가 성공하는지 확인한다.
2. 같은 role로 Secrets Manager의 `GetSecretValue`를 직접 호출해 거부되는지 확인한다.
3. FAS 조건을 제거한 임시 검증 환경에서는 Broker 호출도 실패하는지 확인한다.
4. 거부 event의 principal, provider ARN, secret ARN을 CloudTrail에서 연결한다.

이 fixture는 실행 결과가 아니라 검증 설계다. Preview API와 계정 policy를 대상으로 실제 수행하기 전에는 “FAS가 fail-closed로 검증됐다”고 결론 내릴 수 없다.

## KMS: 암호화 선택이 장애와 재동의 범위를 바꾼다

Broker가 얻은 access token과 사용자 흐름의 refresh token은 기본적으로 AWS owned key, 또는 pool/provider에 설정한 customer managed KMS key로 암호화된다. Customer managed key를 끄거나 삭제 예약하거나 Broker 경로의 접근 권한을 제거하면 cached token을 복호화할 수 없다.[11]

AWS owned key는 설정 부담이 작지만 고객이 key policy를 직접 통제하기 어렵다. Customer managed key는 세밀한 정책과 disable 수단을 주는 대신 잘못된 policy·rotation·삭제가 provider 장애와 사용자 재동의로 이어질 수 있다.

KMS key disable을 “즉시 전체 철회”로 오해해서는 안 된다. Broker가 cached token을 읽지 못하게 만들 뿐, workload가 이미 받은 bearer token이나 외부 SaaS가 인정하는 session을 직접 취소하지 않는다. 사고 대응에서는 KMS 차단과 downstream revoke·deny를 별도 단계로 실행해야 한다.

Pool은 계정당 하나이며 provider별 key override가 가능하다.[12] 격리가 필요하면 provider override와 key ownership을 설계하되, key 수만큼 policy·비용·rotation 부담이 늘어남을 반영한다.

## Provider 수명주기: 202 Accepted는 READY가 아니다

`CreateCredentialProvider`는 항상 202 Accepted를 반환하며 생성은 비동기다. Provider는 transitional status에서 `READY` 또는 `FAILED`로 전이하고, 실제 상태는 `GetCredentialProvider`로 polling해야 한다. Cached credential은 기본적으로 parent pool의 encryption 구성을 상속하되 provider가 override할 수 있다.[13]

배포 gate는 실제 API의 `READY`만 통과시키고 timeout·`FAILED`·삭제 중 상태에는 traffic을 열지 않아야 한다. Provider vendor와 type이 고정되므로 grant를 바꿀 때는 새 provider 생성, 정책 전환, old provider 철회 순서를 사용한다.

## CloudTrail: event 종류를 실제 계정에서 분리한다

Credential Broker 호출을 감사하려면 CloudTrail 분류를 정확히 봐야 한다. CloudTrail은 `AWS::CredentialBroker::CredentialProvider` 리소스 유형의 provider-level data event를 지원한다. Data event는 trail이나 event data store에서 기본 기록되지 않으며, 수집할 resource type을 명시적으로 추가해야 하고 추가 요금이 적용된다.[14] 한편 AWS 시작 가이드는 `GetOAuthToken` 요청을 CloudTrail Event history에서 찾는 절차를 제공한다.[12] 따라서 provider data event 지원과 개별 token API의 event category를 같은 것으로 단정하면 안 된다.

따라서 “CloudTrail이 켜져 있다”는 점검은 부족하다. `GetOAuthToken`, `GetApiKey`, provider control-plane 작업을 각각 한 번 성공·거부시키고 실제 `eventCategory`, `eventSource`, provider ARN을 read-back해야 한다. Provider data event가 필요한 감사 범위에는 selector를 명시하되, management event로 기록되는 호출을 data event라고 재분류하지 않는다.

감사 chain에는 최소한 다음 연결이 필요하다.

```text
agent_run_id / tool_call_id
  -> AWS IAM principal / role session
  -> Credential Broker request ID / provider ARN
  -> 사용자 subject 또는 application principal
  -> downstream SaaS request / audit event
```

`agent_run_id`와 `tool_call_id`는 AWS 표준 필드가 아니라 조직의 correlation 모델이다. 원문 token이나 API key를 correlation 값으로 쓰면 안 된다. Broker event만으로 외부 변경 결과를 입증할 수도 없다. SaaS audit에서 actor, object, action, 결과를 읽어 와 같은 operation record에 연결해야 한다.

## 장애: 재시도할 것과 즉시 중단할 것을 나눈다

Data plane의 공통 실패에는 `AccessDeniedException`, `ThrottlingException`, `ServiceUnavailable` 등이 있다.[15] 자격증명 획득은 외부 authorization server, AWS 서비스, KMS, Secrets Manager를 함께 지나므로 HTTP status만이 아니라 원인별 정책이 필요하다.

| 실패 분류 | 예시 | 권장 처리 |
|---|---|---|
| 일시적 공급자·서비스 장애 | throttling, timeout, service unavailable, IdP 5xx | jitter가 있는 bounded backoff, 전체 deadline, circuit breaker |
| 정책 거부 | IAM deny, secret/KMS deny | 재시도 중단, 정책 변경 없이 scope 확대 금지 |
| 사용자 identity 오류 | binding mismatch, subject token missing | 사용자 상호작용 또는 보안 검토로 전환 |
| 상태 충돌 | session replay·expiry, provider not ready | 새 상태를 read-back하고 기존 session 재사용 금지 |
| 외부 권한 거부 | invalid scope, SaaS role deny | 외부 client·사용자 role 검토, M2M fallback 금지 |

Broker 장애 중에도 이미 발급된 token은 workload에 남아 있을 수 있다. 반대로 cache가 비어 있고 IdP도 장애라면 새 token을 구할 수 없다. 이 두 상태를 한 health check로 합치면 안 된다. 운영 지표는 최소한 **신규 credential 획득 성공률**, **cache 반환 성공률**, **downstream API 성공률**, **철회 확인 성공률**을 분리해야 한다.

사용자 위임 실패를 M2M이나 API key로 자동 대체하면 권한과 attribution이 넓어진다. 기본값은 작업을 queue 또는 중단하고, 제한된 fallback만 별도 승인하는 것이다.

## 철회와 사고 대응: Broker cache 삭제만으로 끝나지 않는다

철회는 적어도 다섯 면을 가진다.

1. AWS IAM role의 `GetOAuthToken`·`GetApiKey` 권한 제거
2. IAM 획득 권한 제거, provider 삭제 또는 FAS secret/KMS 접근 차단
3. 외부 IdP의 consent·refresh token·client secret 철회
4. 이미 발급된 access token 또는 API key의 downstream revoke·rotation
5. Workload memory·queue·retry·active run에서 복사본 제거

첫 두 단계는 신규 획득을, 세 번째와 네 번째는 외부 유효성을, 다섯 번째는 전달된 복사본의 재사용을 막는다. `forceAuthentication`은 기존 token 철회 증거가 아니다.

사용자 퇴사나 계정 disable도 실제로 측정해야 한다. IdP에서 사용자를 비활성화한 시각, Broker의 cached token 반환 여부, SaaS가 기존 access token을 거부하기 시작한 시각은 다를 수 있다. 가장 늦은 시각이 실질적인 침해 창이다. API key는 사용자 계정과 연결되지 않을 수 있으므로 별도 rotation과 old-key read-back이 필요하다.

**제안 사고 대응 연습 — 아직 실행하지 않음:** 사용자 disable 뒤 cache hit·`forceAuthentication`·기존 token의 SaaS 거부 시각을 각각 측정하고, KMS disable과 API-key rotation 후에도 기존 credential의 downstream 유효성을 read-back한다. 실행 전에는 즉시 철회를 보장할 수 없다.

## 비용: Preview 무료는 전체 경로 무료가 아니다

발표가 보장하는 것은 Preview 동안 **Credential Broker 자체에 추가 비용이 없다**는 범위다.[1] 다음 비용까지 무료라는 뜻은 아니다.

- OAuth client secret 또는 API key를 보관하는 Secrets Manager
- Customer managed KMS key와 암호화 작업
- 명시적으로 활성화한 CloudTrail data event와 event data store
- 외부 IdP·SaaS의 API·OAuth·감사 로그 요금
- NAT Gateway, cross-AZ·인터넷 egress, PrivateLink 등 network 경로
- Token 획득 실패·재동의·운영 대응에 드는 인력 비용

GA 이후 Credential Broker 가격도 현재 근거로 확정할 수 없다. 공개 자료에서 quota와 기본 TPS가 명확하지 않다면 처리량 모델 역시 임의 숫자로 채우면 안 된다. 비용 예측표에는 Region, meter, 단위, 가격 기준일, workload mapping을 기록하고 하나라도 지역별 근거가 없으면 총액 대신 `missing_meters`를 반환하는 편이 안전하다.

월간 비용은 agent 요청 수가 아니라 실제 meter와 연결한다. Cache hit로 외부 발급이 줄어도 CloudTrail, Secrets Manager, KMS 사용량이 같은 비율로 줄어든다고 가정하지 말고 CUR와 selector로 관측한다.

## 도입 판단: 어떤 팀에 Preview가 맞는가

다음 조건이면 제한된 Preview 검증 가치가 있다.

- AWS compute에서 실행되는 workload가 여러 외부 OAuth provider를 사용한다.
- Client secret과 refresh token을 agent code에서 제거하는 효과가 크다.
- M2M과 사용자 위임을 provider·IAM role·외부 client 수준에서 분리할 수 있다.
- Per-user IAM session 또는 IAM Identity Center identity context를 이미 운영한다.
- Access token을 모델에서 격리하는 신뢰된 executor를 둘 수 있다.
- CloudTrail data event와 downstream SaaS audit를 함께 수집할 예산이 있다.

반대로 다음 조건에서는 보류가 합리적이다.

- DPoP 등 sender-constrained token이 필수다.
- Agent가 AWS 밖에서 실행되며 지원 인증 경로가 검증되지 않았다.
- 외부 서비스가 static API key만 제공하고 workload에서 key 원문을 격리할 수 없다.
- 사용자별 IAM session 없이 application role 하나를 모든 사용자에게 공유한다.
- SaaS가 기존 token 철회나 actor-level audit를 제공하지 않는다.
- Preview API 변경, 미확인 quota, GA 가격 변동을 감당하기 어렵다.
- GovCloud·China·ISO partition 지원을 commercial Region 발표에서 추론해야만 한다.

Credential Broker는 token acquisition과 AWS IAM 통합을 제공한다. 외부 API를 대신 호출해 비밀을 workload에 주지 않는 capability proxy는 실행 권한을 더 좁힐 수 있지만 SaaS connector를 직접 운영해야 한다. 둘은 자격증명 획득과 업무 실행이라는 다른 층이며, 고위험 write에는 Broker 뒤에 정책 executor를 두는 조합이 적합하다.

## 운영 체크리스트

### 제품·권한

- [ ] Commercial Region, 계정당 pool 하나, Identity Center association을 확인했다.
- [ ] Provider별 vendor, grant, tenant, OAuth client, scope, owner를 inventory로 고정했다.
- [ ] 202 응답 뒤 `READY`를 read-back하기 전 traffic을 열지 않는다.
- [ ] Setup role과 runtime role을 분리하고 provider ARN별 획득 권한만 허용했다.
- [ ] Secret 직접 read는 거부하고 Broker FAS 경로만 허용하는 positive·negative test를 계획했다.
- [ ] Customer managed key에 실제 caller와 FAS 조건을 반영하고 key disable의 장애 반경을 기록했다.

### 사용자·자격증명

- [ ] M2M은 application scope에만 쓰고 사용자 작업으로 자동 대체하지 않는다.
- [ ] 3LO의 A→B binding, replay, expiry가 거부되고 token이 남지 않는지 시험한다.
- [ ] OBO의 subject token 부재를 무한 재시도하지 않는다.
- [ ] 사용자별 IAM·OAuth session과 cache가 병렬 실행에서도 교차하지 않는다.
- [ ] Token·key는 executor에서만 쓰고 prompt, log, trace, crash dump에서 secret canary로 검사한다.
- [ ] API key egress·rotation·old-key 폐기와 DPoP 미지원 수용 여부를 정했다.

### 감사·복구·비용

- [ ] `GetOAuthToken`·`GetApiKey`·provider 관리 호출의 실제 event category를 확인하고, 필요한 provider data-event selector를 read-back한다.
- [ ] Broker request, IAM principal, user subject, tool call, SaaS audit를 연결한다.
- [ ] 일시 장애만 bounded backoff하고 정책·identity 오류에는 권한을 확대하지 않는다.
- [ ] 사용자 disable, consent revoke, client-secret·API-key rotation 뒤 downstream 거부를 측정한다.
- [ ] Secrets Manager, KMS, CloudTrail, network, SaaS meter와 `missing_meters`를 관리한다.
- [ ] Preview 종료 전 가격, quota, Region, vendor, DPoP, API schema를 재검증한다.

## 결론

Credential Broker는 client secret과 refresh token을 agent 코드에서 떼고 IAM role·사용자 identity를 token 획득 정책에 연결한다. 그래도 OAuth workload는 bearer token을, API-key workload는 정적 key 자체를 받는다.

최종 경계는 IAM 권한, per-user session, 외부 scope·consent, FAS, KMS, executor, downstream 철회·감사, 실제 event category를 확인한 CloudTrail 기록의 폐루프다. 하나라도 비면 사용자 혼선, secret 우회, 로그 유출, 철회·감사 공백이 남는다.

Preview에서는 작은 provider와 test tenant에서 identity mismatch, FAS deny, KMS disable, IdP 장애, token 철회, API-key 회전, data-event 누락을 재현하고 예상대로 실패한 뒤 production 후보로 올려야 한다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/11/aws-iam-credential-broker-preview/

[2] https://aws.amazon.com/iam/credential-broker/

[3] https://docs.aws.amazon.com/IAM/latest/UserGuide/credential-broker.html

[4] https://docs.aws.amazon.com/IAM/latest/UserGuide/credential-broker-permissions.html

[5] https://docs.aws.amazon.com/IAM/latest/UserGuide/credential-broker-m2m.html

[6] https://docs.aws.amazon.com/IAM/latest/UserGuide/credential-broker-3lo.html

[7] https://docs.aws.amazon.com/IAM/latest/UserGuide/credential-broker-session-binding.html

[8] https://docs.aws.amazon.com/IAM/latest/UserGuide/credential-broker-obo.html

[9] https://docs.aws.amazon.com/credentialbroker/latest/APIReference/API_GetOAuthToken.html

[10] https://docs.aws.amazon.com/IAM/latest/UserGuide/credential-broker-api-keys.html

[11] https://docs.aws.amazon.com/IAM/latest/UserGuide/credential-broker-security.html

[12] https://docs.aws.amazon.com/IAM/latest/UserGuide/credential-broker-setup.html

[13] https://docs.aws.amazon.com/credentialbroker-control/latest/APIReference/API_CreateCredentialProvider.html

[14] https://docs.aws.amazon.com/awscloudtrail/latest/userguide/logging-data-events-with-cloudtrail.html

[15] https://docs.aws.amazon.com/credentialbroker/latest/APIReference/CommonErrors.html
