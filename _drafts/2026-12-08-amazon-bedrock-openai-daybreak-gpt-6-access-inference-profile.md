---
title: "Bedrock OpenAI Daybreak GPT-6 3종: 모델별 접근·추론 프로파일·IAM 검증 설계"
date: 2026-12-08 06:20:00 +09:00
categories: ["AI 에이전트"]
description: "Daybreak GPT-6 Cyber·Sol·Luna의 모델 ID, 교차 리전 추론 프로파일, IAM allow-list를 애플리케이션 호출 증거와 권한 회수 테스트로 고정한다."
featured_image: "https://picsum.photos/seed/amazon-bedrock-openai-daybreak-gpt-6-private-safety-processing/1600/900"
tags: ["Amazon Bedrock", "OpenAI Daybreak", "Cross-Region Inference", "IAM", "AccessDenied", "Application Integration"]
---

![짙은 나무 사이로 좁은 흙길이 이어지는 숲속 풍경](https://picsum.photos/seed/amazon-bedrock-openai-daybreak-gpt-6-private-safety-processing/1600/900)

Amazon Bedrock에 추가된 세 SKU는 **Daybreak Red: GPT-6 Cyber**, **Daybreak Blue: GPT-6 Sol**, **Daybreak Blue: GPT-6 Luna**다. 2026년 12월 1일부터 적격 고객이 사용할 수 있지만, OpenAI Daybreak 등록과 AWS account team의 계정 활성화가 모두 필요하다.[1] 세 모델의 공식 카드는 Cyber, Sol, Luna의 서로 다른 모델 ID와 추론 프로파일을 각각 명시한다.[2][3][4] 따라서 “Bedrock에 모델이 보인다”를 통합 완료로 간주할 수 없다. 애플리케이션이 정확한 모델 또는 교차 리전 추론 프로파일을 호출하고, 허용되지 않은 접근은 거부되며, 권한을 회수하면 승인된 IAM 전파 관측 window 안에 기존 배포의 실패 전환이 관측된다는 증거까지 남겨야 접근 계약이 완성된다.

데이터 보존과 Private Safety Processing(PSP)의 상세 경계는 기존 글 [「OpenAI 모델을 AWS에 올리면 데이터는 어디에 남나」](/blog/openai-aws-daybreak-psp-ai-factories-boundaries)에서 다뤘다. 여기서는 전제로만 둔다. GPT-6 Cyber의 PSP는 고객 S3·KMS 또는 AWS 관리 저장 경로를 사용하고, 자동 안전 시스템이 flag한 입력·출력은 고정 **30일 보존**되며, preview에서는 저장소 장애에도 호출이 성공할 수 있다.[5] 이 글은 PSP 설정의 세부 절차를 반복하지 않고 모델 접근, 라우팅, IAM, 애플리케이션 증거에만 집중한다.

## 세 SKU를 하나의 `daybreak` 별칭으로 숨기지 않는다

세 모델은 같은 승인 프로그램에 속하지만 애플리케이션 계약은 다르다. GPT-6 Cyber는 승인된 취약점 발견·exploit validation·remediation과 patch development를 위한 모델이다. 모델 카드는 `openai.gpt-6-cyber`를 기본 모델 ID로, `us.openai.gpt-6-cyber`와 `global.openai.gpt-6-cyber`를 `bedrock-runtime`용 교차 리전 추론 ID로 명시한다.[2]

Sol은 복잡한 코드 변경 검토, finding에 대한 patch 적합성 확인, 여러 단계의 incident investigation과 handoff에 맞춰져 있다. 기본 모델 ID는 `openai.gpt-daybreak-blue-6-sol`, US와 Global 프로파일 ID는 각각 `us.openai.gpt-daybreak-blue-6-sol`, `global.openai.gpt-daybreak-blue-6-sol`이다.[3]

Luna는 유입된 보안 finding 요약, 영향 component 추출, 대량 triage 분류처럼 더 집중적이고 반복량이 많은 작업을 대상으로 한다. 기본 모델 ID는 `openai.gpt-daybreak-blue-6-luna`, US와 Global 프로파일 ID는 각각 `us.openai.gpt-daybreak-blue-6-luna`, `global.openai.gpt-daybreak-blue-6-luna`다.[4]

| 통합 키 | Cyber | Sol | Luna |
|---|---|---|---|
| 전체 SKU | Daybreak Red: GPT-6 Cyber | Daybreak Blue: GPT-6 Sol | Daybreak Blue: GPT-6 Luna |
| 기본 모델 ID | `openai.gpt-6-cyber` | `openai.gpt-daybreak-blue-6-sol` | `openai.gpt-daybreak-blue-6-luna` |
| US 프로파일 ID | `us.openai.gpt-6-cyber` | `us.openai.gpt-daybreak-blue-6-sol` | `us.openai.gpt-daybreak-blue-6-luna` |
| Global 프로파일 ID | `global.openai.gpt-6-cyber` | `global.openai.gpt-daybreak-blue-6-sol` | `global.openai.gpt-daybreak-blue-6-luna` |
| 대표 workload | 고급 취약점 연구·완화 | 복잡한 검토·다단계 조사 | 대량 요약·분류 |

애플리케이션 설정에는 사람이 읽는 `daybreak-blue` 같은 이름만 두지 않는다. 최소한 `workload_class`, `endpoint`, `source_region`, `model_id`, `inference_profile_id`, `iam_role_arn`, `config_revision`을 함께 저장한다. 요청 로그에도 이 값을 복사해야 “Sol을 허용했는데 Luna가 호출됐다”거나 “US 프로파일을 승인했는데 Global로 바뀌었다”는 drift를 찾을 수 있다. `bedrock-runtime`의 project는 요청별 선택 항목이 아니다.

## endpoint별 model 식별자를 어떻게 검증할까

세 모델의 `bedrock-runtime` 경로는 In-Region 추론을 지원하지 않는다. 요청의 `model`에는 기본 모델 ID가 아니라 US geographic 또는 Global cross-Region inference ID를 넣는다. 반대로 `bedrock-mantle`에서는 `openai.gpt-…` 기본 모델 ID를 사용하며 Geo와 Global 프로파일을 지원하지 않는다.[2][3][4] 같은 SDK의 `model` 필드처럼 보여도 endpoint가 해석하는 식별자 계약이 다르다.

이 차이를 배포 설정에서 다음처럼 구분해야 한다.

```yaml
workloads:
  finding-triage:
    endpoint: bedrock-runtime
    source_region: us-east-1
    model_id: openai.gpt-daybreak-blue-6-luna
    inference_profile_id: us.openai.gpt-daybreak-blue-6-luna
  exploit-validation:
    endpoint: bedrock-runtime
    source_region: us-east-1
    model_id: openai.gpt-6-cyber
    inference_profile_id: us.openai.gpt-6-cyber
```

위 값은 구조를 보여 주는 예시이며 실제 계정 ID와 승인 상태를 대신하지 않는다. 배포기는 `endpoint=bedrock-runtime`일 때 `inference_profile_id`가 비어 있거나 `model_id`와 같으면 실패시켜야 한다. `bedrock-mantle`을 선택했다면 반대로 프로파일 필드를 거부하고 기본 모델 ID만 허용한다. 런타임에서 문자열 앞에 `us.`나 `global.`을 임의로 붙이는 방식은 새 SKU나 지역 정책 변경을 코드 배포 없이 추적하기 어렵다.

`bedrock-runtime`의 source Region과 처리 위치가 항상 일치하는 것도 아니다. US 프로파일은 source Region에 따라 미국 내 destination Region 집합으로 route한다. 예를 들어 세 모델의 문서는 `us-east-1` source에서 `us-east-1`, `us-east-2`, `us-west-2`를 destination으로 제시한다. 현재 destination 집합은 source Region에서 `GetInferenceProfile`로 읽어야 한다.[2][3][4] 그래서 문서 표를 IaC에 영구 복사하기보다 배포 시점의 read-back 결과를 승인 artifact로 저장한다.

Global 프로파일은 데이터 거주지 제한이 없는 workload에만 별도 승인한다. US 프로파일 호출 실패 시 Global로 자동 fallback하는 코드는 두지 않는다. 그런 fallback은 승인된 처리 geography를 바꾸는 정책 변경이다. 단순 가용성 개선으로 처리해서는 안 된다. 필요하다면 `routing_policy=us_only`와 `routing_policy=global_allowed`를 서로 다른 배포 단위와 IAM role로 나눈다.

## IAM allow-list는 프로파일과 프로젝트를 함께 묶는다

모델 카드의 시작 예제는 `bedrock-runtime`에서 cross-Region inference profile을 모델로 지정하고, Projects는 **default project만** 지원한다고 명시한다. 호출 IAM identity는 추론 프로파일과 계정의 `arn:aws:bedrock:{region}:{account-id}:project/default` 모두에 `bedrock:InvokeModel` 권한을 가져야 한다.[2][3][4] default project는 호출자가 요청별로 고르거나 라우팅하는 차원이 아니다. IAM 정책이 두 필수 resource를 모두 허용하는지가 allow-list의 핵심이다.

운영 정책은 세 층으로 나누는 편이 안전하다.

1. **배포 role**은 `GetInferenceProfile` 등 필요한 read-back 작업만 수행하고 프로파일의 현재 destination을 증거로 남긴다.
2. **애플리케이션 role**은 승인된 inference profile과 해당 계정·source Region의 default project에 대한 `bedrock:InvokeModel`만 가진다.
3. **break-glass role**은 별도 승인과 짧은 session으로만 Global 프로파일을 호출하며 평상시 애플리케이션이 assume할 수 없다.

정책 생성기의 입력은 API가 반환한 실제 resource ARN이어야 한다. 콘솔 표시 이름은 쓰지 않는다. Cyber role에 Sol·Luna 프로파일을 함께 넣거나, Blue role에 `global.*` 프로파일을 wildcard로 허용하지 않는다. 특히 다음과 같은 넓은 문장은 피한다.

```json
{
  "Effect": "Allow",
  "Action": "bedrock:InvokeModel",
  "Resource": "*"
}
```

대신 승인 원장에는 role마다 `allowed_profile_ids`, `resolved_profile_arns`, `required_default_project_arn`, `source_regions`, `workload_classes`, `approval_ticket`, `expires_at`을 기록한다. `required_default_project_arn`은 요청 설정이 아니라 IAM 정책 검증 대상이며 값은 해당 계정·Region의 `/project/default`로 고정한다. IAM policy document의 SHA-256과 애플리케이션 설정 revision을 같은 배포 evidence에 묶으면, 호출 성공이 어느 정책에서 나온 것인지 나중에 재현할 수 있다.

단순 IAM 시뮬레이션만으로 Daybreak 사용 가능성을 증명할 수는 없다. OpenAI 승인과 AWS 계정 활성화가 빠진 상태에서는 IAM상 Allow여도 서비스가 요청을 거절할 수 있다.[1] 반대로 한 번 성공한 canary는 앞으로도 계속 승인됐다는 보장으로 해석할 수 없다. 그래서 권한 평가 결과와 실제 data-plane 호출 결과를 서로 다른 필드로 보관한다.

## 허용 테스트는 응답 내용보다 호출 경로를 증명한다

다음 항목은 승인된 테스트 계정에서 수행해야 할 **제안 검증안**이다. 이 글을 작성하면서 실행한 결과로 제시하지 않는다. 실제 성공·실패 수치나 로그가 있는 것처럼 읽어서는 안 된다.

허용 테스트는 세 SKU 각각에 대해 승인된 source Region과 프로파일 ID를 사용해 무해한 고정 prompt를 보낸다. 응답 문구가 매번 같을 필요는 없다. 필요한 증거는 요청이 의도한 endpoint·profile로 도달했고, 추론 프로파일과 default project 양쪽에 필요한 권한을 가진 인증된 애플리케이션 role에서 성공했다는 사실이다.

```text
case_id
config_revision
caller_role_arn
source_region
endpoint
requested_model_or_profile_id
resolved_inference_profile_arn
request_id
http_status
service_error_code
started_at / finished_at
```

Cyber, Sol, Luna 호출마다 `http_status=200`과 AWS request ID를 보존한다. 응답 본문은 민감 정보를 제거한 hash 또는 최소 metadata만 저장한다. 한 모델의 성공을 같은 program에 속한 다른 두 모델의 성공으로 확대하지 않는다. 세 모델은 각각 별도 model access와 resource allow-list 행을 가져야 한다.

애플리케이션 통합 테스트는 CLI의 일회성 호출보다 한 단계 더 나아간다. 실제 서비스가 사용하는 container image와 SDK 버전, workload identity, secretless credential chain, timeout, retry, circuit breaker를 그대로 사용한다. 테스트 request에는 `case_id`를 correlation field로 넣고, 애플리케이션 log의 `config_revision`과 Bedrock request ID가 한 trace에서 연결되는지 확인한다. 그래야 개발자 노트북에서는 성공했지만 production task role에서는 실패하는 통합 공백을 발견할 수 있다.

## 거부 테스트 1: default project 권한을 누락한다

첫 번째 제안 거부 테스트는 inference profile 권한은 유지하되 전용 test role에서 `arn:aws:bedrock:{region}:{account-id}:project/default`의 `bedrock:InvokeModel` allow를 누락하거나 명시적으로 deny하는 경우다. 같은 승인 프로파일의 허용 case와 비교해 호출이 성공하지 않고 IAM denial로 분류되는지 기록한다. 모델 카드가 두 resource 모두에 대한 권한을 요구하므로 profile 권한 하나만으로 통과하면 fixture와 실제 호출 surface를 다시 조사해야 한다.[2][3][4]

이 case에서 project를 요청 parameter로 바꾸지 않는다. production role도 직접 수정하지 않는다. 동일한 프로파일 권한과 별도 test identity를 사용하고, IAM policy evaluation, caller ARN, request ID, 실제 service error를 함께 보존한다. enrollment 미완료나 quota 오류를 default-project 권한 경계의 성공 증거로 오판해서도 안 된다.

## 거부 테스트 2: 잘못된 inference profile과 비승인 모델 접근을 거부한다

두 번째 제안 거부 테스트는 프로파일 allow-list 경계를 겨냥한다. Luna US 전용 애플리케이션 role로 허용된 `us.openai.gpt-daybreak-blue-6-luna`를 호출하면 성공해야 한다. 같은 role에서 잘못된 `global.openai.gpt-daybreak-blue-6-luna` 프로파일이나 비승인 Sol·Cyber 프로파일을 요청하면 `AccessDenied` 계열 결과가 나와야 한다. 애플리케이션이 거부를 잡아 다른 프로파일로 fallback하면 테스트는 실패다.

| caller | 요청 | 기대 결과 |
|---|---|---|
| Luna US role | Luna US profile | 성공 |
| Luna US role | Luna Global profile(잘못된 inference profile) | `AccessDenied` |
| Luna US role | Sol US profile(비승인 모델 접근) | `AccessDenied` |
| Luna US role | Cyber US profile(비승인 모델 접근) | `AccessDenied` |
| profile-only test role | Luna US profile, default project 권한 누락 | IAM denial 또는 비성공 |

여기서 `AccessDenied`는 단순히 “에러가 났다”와 다르다. CloudTrail 또는 애플리케이션 보안 로그에서 caller ARN, 요청 profile, request ID, denial 시각을 연결해 의도한 IAM resource 경계에서 거부됐는지 확인한다. Daybreak enrollment 미완료, quota, 잘못된 endpoint 같은 다른 실패를 IAM 성공으로 오판하지 않는다. 모든 fixture는 production role을 수정하지 않고 복제된 전용 role에서 수행한다.

## 거부 테스트 3: 권한 회수 뒤 기존 배포가 계속 성공하면 안 된다

세 번째 제안 거부 테스트는 revoke 계약이다. 승인된 Luna role로 canary가 성공한 뒤 해당 inference profile 또는 default project에 대한 `bedrock:InvokeModel` allow를 제거한다. IAM 변경의 실제 전파를 고려해 사전에 승인한 bounded window 동안 같은 task identity로 재시도하고, 그 window 안에 성공에서 denial로 전환되는 시점을 관측해야 한다. 즉시 실패를 전제로 하지 않으며, window가 끝날 때까지 denial이 없으면 테스트 실패로 판정한다.

권한 회수 테스트에는 다음 상태 전이가 필요하다.

```text
ALLOW_APPLIED -> POSITIVE_CALL_SUCCEEDED
ALLOW_REMOVED -> DENIAL_OBSERVED
DENIAL_OBSERVED -> CREDENTIAL_REFRESH_CONFIRMED
RESTORE_APPROVED -> ALLOW_RESTORED -> POSITIVE_CALL_SUCCEEDED
```

기존 process가 임시 credential을 쥔 채 성공한다면 credential 갱신 주기와 IAM 전파 시간을 따로 측정한다. 다만 “credential이 만료될 때까지 허용된다”를 기본 가정으로 두지 않는다. 실제 denial 시점과 session expiration을 기록해 원인을 구분한다. revoke 후 SDK가 다른 role로 credential fallback을 하거나 Global profile로 재시도하는 경우도 실패다.

복구 단계는 자동으로 수행하지 않는다. 테스트 소유자가 `DENIAL_OBSERVED` 증거를 검토한 뒤에만 원래 allow-list를 복원한다. 복원 후 같은 profile이 다시 성공해야 정책 회수와 복구가 모두 검증된다. 이 전체 절차는 아직 실행되지 않은 제안이며, 실제 운영 계정에서 수행할 때는 승인된 maintenance window와 별도 test workload를 사용해야 한다.

## 애플리케이션 통합 증거를 배포 artifact로 만든다

Daybreak 활성화 티켓, IAM policy, 한 번의 curl 출력은 서로 따로 존재하면 운영 증거가 되기 어렵다. 배포마다 하나의 machine-readable evidence bundle로 묶는다.

```json
{
  "deployment_id": "security-triage-2026-12-08.1",
  "config_revision": "<sha256>",
  "iam_policy_revision": "<sha256>",
  "source_region": "us-east-1",
  "required_default_project_arn": "arn:aws:bedrock:us-east-1:111122223333:project/default",
  "models": [
    {
      "sku": "Daybreak Blue: GPT-6 Luna",
      "model_id": "openai.gpt-daybreak-blue-6-luna",
      "inference_profile_id": "us.openai.gpt-daybreak-blue-6-luna",
      "resolved_destinations": ["<GetInferenceProfile read-back>"],
      "positive_case": "<case-id>",
      "wrong_model_case": "<case-id>",
      "global_denial_case": "<case-id>",
      "revoke_case": "<case-id>"
    }
  ]
}
```

위 JSON은 제안 schema이며 실행 결과로 제시하지 않는다. 실제 bundle에는 placeholder가 없어야 하고, 각 case가 원본 로그의 content hash와 연결돼야 한다. `resolved_destinations`에는 배포 source Region에서 얻은 read-back을 넣는다. 정적 문서 복사는 허용하지 않는다. destination 집합이 이전 승인본과 달라지면 호출 성공 여부와 무관하게 배포를 멈추고 재승인한다.

증거 수준도 나눈다. `configured`는 설정 파일에 profile 값이 있다는 뜻이고, `iam_allowed`는 profile과 고정 default-project resource가 policy evaluation상 모두 허용된다는 뜻이며, `invocation_succeeded`는 실제 data-plane 호출이 성공했다는 뜻이다. `negative_denial_observed`는 default-project 권한 누락, 잘못된 inference profile, 비승인 모델 접근이 실제로 거부됐음을 뜻한다. `revocation_observed`는 이미 실행 중인 배포에서도 bounded window 안에 회수가 작동했음을 뜻한다. UI에서 이를 모두 초록색 “connected” 하나로 합치지 않는다.

운영 중에는 세 SKU별 성공률뿐 아니라 `AccessDenied`, validation 오류, profile destination drift, config revision mismatch를 별도 지표로 집계한다. 공식 자료에는 세 SKU의 이 통합 경로별 p95나 운영시간 절감, 현재 Bedrock 단가가 함께 공개돼 있지 않으므로 이를 추정 성과로 만들지 않는다. 비용은 `입력 token×도입 시점 단가 + 출력 token×단가 + 재시도 token + CloudWatch·CloudTrail 저장/조회`로 견적하고 profile별로 분리한다.

현재 결정은 **접근 승인 후 pilot**이다. 세 SKU 허용 호출, default-project 누락·잘못된 profile·비승인 모델 거부, bounded-window 회수가 모두 통과하고 실제 p95·오류율·1천 건당 비용이 팀 예산 안일 때 adopt한다. 승인 미완료, destination drift, rollback 때 role 회수와 설정 복원이 재현되지 않으면 wait한다. 갑작스런 `AccessDenied`에는 재시도나 Global 우회 대신 승인·profile·고정 default-project IAM을 먼저 대조한다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/openai-daybreak-red-6-cyber-blue-6-sol-luna-on-amazon-bedrock/
[2] https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-openai-gpt-6-cyber.html
[3] https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-openai-gpt-daybreak-blue-6-sol.html
[4] https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-openai-gpt-daybreak-blue-6-luna.html
[5] https://docs.aws.amazon.com/bedrock/latest/userguide/openai-private-safety-processing.html
