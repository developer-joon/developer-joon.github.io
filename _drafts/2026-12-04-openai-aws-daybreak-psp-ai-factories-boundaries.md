---
title: 'OpenAI 모델을 AWS에 올리면 데이터는 어디에 남나: Daybreak·PSP·AI Factories 경계 검증'
date: 2026-12-04 05:30:00 +0900
categories: ["클라우드"]
description: 'OpenAI 모델의 Amazon Bedrock 실행 surface, 이중 승인, 보존 모드, PSP의 S3·KMS 경계, 가격, AI Factories의 온프레미스 추론과 FDE 결과물 귀속을 분리해 도입 조건을 검증한다.'
featured_image: 'https://picsum.photos/seed/openai-aws-daybreak-psp-ai-factories-boundaries/1600/900'
tags: [openai, aws, amazon-bedrock, daybreak, psp, ai-factories, data-retention, fde]
---

![푸른 안개가 겹친 산 능선](https://picsum.photos/seed/openai-aws-daybreak-psp-ai-factories-boundaries/1600/900)

OpenAI와 AWS가 re:Invent 2026에서 발표한 협력 확대는 한 제품의 출시가 아니다. 승인 고객용 보안 모델, Amazon Bedrock의 두 실행 엔드포인트, 보존 정책, Private Safety Processing(PSP), 고객 데이터센터 안의 AI Factories, 공동 Forward Deployed Engineering(FDE), AWS Marketplace의 ChatGPT Enterprise가 한 발표에 묶였다.[1] 이들을 모두 “AWS에서 OpenAI를 쓴다”로 합치면 데이터 위치도, 계약 상대도, 비용 단위도 잘못 판단한다.

상태 구분이 도입 검토의 출발점이다. 2026년 12월 1일 기준 Daybreak Red의 GPT-6 Cyber와 Daybreak Blue의 GPT-6 Sol·Luna는 적격 고객에게 Bedrock에서 제공되지만, GPT-6.2 Cyber는 아직 `coming soon`이다. PSP와 Amazon Bedrock Managed Agents for OpenAI는 public preview다.[1] 지금 운영 계약으로 평가할 수 있는 범위는 현재 제공 중인 모델과 문서화된 API다. 예고 모델이나 preview 동작은 GA 보증에 포함되지 않는다.

이 글은 기존 글에서 다룬 Daybreak 기반 SOC의 평균 대응 시간이나 고객 성공 수치를 반복하지 않는다. 대신 실제 도입 회의에서 빠지기 쉬운 다섯 경계를 확인한다. **누가 모델 접근을 승인하는가, 어느 Bedrock API로 실행하는가, 어떤 데이터가 어디에 얼마나 남는가, 비용은 어떤 계량기에서 발생하는가, 온프레미스와 공동 엔지니어링 뒤 무엇이 고객에게 남는가**다.

## 여섯 surface의 서로 다른 계약

같은 OpenAI 로고를 보더라도 구매·실행·데이터 경계는 서로 다르다.

| surface | 실제로 얻는 것 | 실행 위치·인터페이스 | 확인할 계약 |
|---|---|---|---|
| Daybreak Red / Blue on Bedrock | GPT-6 Cyber·Sol·Luna 추론 | Bedrock `bedrock-runtime` 또는 `bedrock-mantle` | OpenAI Daybreak 승인과 AWS 계정 접근 |
| PSP | 안전 검토용 보존 데이터의 저장 위치 통제 | 고객 S3·KMS 또는 AWS 관리 버킷 | preview 조건, 30일 보존, fail-open |
| Responses API 저장 상태 | 응답 조회와 `previous_response_id` 연속성 | 호출을 처리한 AWS 리전의 durable storage | `store`, project, retention mode |
| AWS AI Factories | 고객 데이터센터 안 전용 관리형 AI 인프라 | 고객 데이터센터의 Bedrock API | 지리별 모델 제공, 용량·가격·운영 책임 |
| 공동 FDE | 고객 환경에서의 생산 시스템 공동 개발 | 고객 AWS/현장 환경 | Sprint Letter, Developed Content, Background IP |
| ChatGPT Enterprise in AWS Marketplace | OpenAI SaaS 구매·청구 채널 | ChatGPT Enterprise 서비스 | Marketplace 계약·commitment 처리 |

AWS Marketplace의 ChatGPT Enterprise는 기존 AWS 구매·청구 관계로 OpenAI SaaS를 사는 경로다. Bedrock 모델 endpoint나 보존 모드가 생기는 것이 아니다.

## 실제 Bedrock 모델과 이중 승인

AWS의 12월 1일 출시 공지에 따르면 현재 대상은 세 모델이다. Daybreak Blue의 GPT-6 Sol과 Luna는 방어적 보안 업무를 위한 모델이며, Daybreak Red의 GPT-6 Cyber는 취약점 연구·exploit 재현·완화 개발 같은 더 높은 위험의 승인된 작업을 겨냥한다.[2] 여기서 “Bedrock 콘솔에 보인다”와 “호출할 수 있다”는 같은 상태가 아니다.

접근 절차는 사실상 두 단계다.

1. OpenAI의 Daybreak access에 등록해 적격성 승인을 받는다.
2. 승인 뒤 AWS account team과 해당 AWS 계정의 Bedrock 접근을 요청한다.[2]

IAM에 `bedrock:InvokeModel`을 부여했다고 심사가 끝나는 것이 아니다. 공개 문서는 심사 기간, 거절 사유, 고객별 기본 quota를 보장하지 않는다. **OpenAI 승인, AWS 활성화, 대상 리전 canary 성공**을 별도 milestone으로 둬야 한다.

GPT-6 Cyber 모델 카드는 모델 ID를 `openai.gpt-6-cyber`로 명시한다. `bedrock-runtime`에서는 `us.openai.gpt-6-cyber` 또는 `global.openai.gpt-6-cyber` 같은 cross-Region inference profile을 모델로 지정하고, `bedrock-mantle`에서는 in-Region 모델 ID를 쓴다.[3] Seoul에서 global profile을 호출할 수 있다는 사실은 Seoul 안에서만 처리된다는 뜻이 아니다. 모델 카드에서 서울은 `bedrock-runtime`의 Global 경로는 지원하지만 In-Region과 Geo 경로는 지원하지 않는 것으로 표시된다.[3]

## API surface는 “OpenAI 호환” 한 줄로 끝나지 않는다

세 모델은 `bedrock-runtime`과 `bedrock-mantle`을 모두 지원한다. 그러나 지원 API와 기능은 endpoint에 따라 다르다.

| endpoint | Responses | Chat Completions | Converse / Invoke | 호출 경계 |
|---|---:|---:|---:|---|
| `bedrock-runtime` | 지원 | 지원 | 지원 | SigV4/IAM, cross-Region inference profile 사용 가능 |
| `bedrock-mantle` | 지원 | 지원 | 미지원 | OpenAI 호환 endpoint, in-Region 모델 ID |

`bedrock-mantle`의 base path는 일반 OpenAI 예제의 `/v1`이 아니라 `/openai/v1`이다. Responses는 `/openai/v1/responses`, Chat Completions는 `/openai/v1/chat/completions`를 쓴다. AWS 문서는 새 애플리케이션에는 가능하면 `bedrock-runtime`을 권장한다.[3]

기능도 endpoint별로 확인해야 한다. GPT-6 Cyber의 Guardrails는 `bedrock-runtime`의 Converse에서 지원된다. `bedrock-mantle`은 server-side tool calling을 지원하지만 Converse와 Invoke는 지원하지 않는다.[3] 제품 수준의 “지원” 문장만으로 architecture를 고르면 실제 API에서 통제가 빠질 수 있다.

Daybreak Blue도 두 endpoint를 지원한다. Sol과 Luna의 모델 ID는 각각 `openai.gpt-daybreak-blue-6-sol`, `openai.gpt-daybreak-blue-6-luna`이고, `bedrock-runtime`에서는 US 또는 Global inference ID를 사용한다.[4][5] 운영 전에는 모델별로 다음을 고정한다.

```text
model_id
endpoint
API (Responses / Chat Completions / Converse / Invoke)
inference profile (In-Region / Geo / Global)
source Region과 허용 destination Region
retention mode와 store 값
필요한 IAM resource ARN
```

이 값을 하나의 설정으로 축약하면 데이터 거주지와 기능 차이를 배포 뒤에 발견한다.

## 가격은 모델명보다 context와 routing에서 갈린다

GPT-6 Sol과 Luna의 공개 모델 카드는 Standard tier의 100만 token당 가격을 제시한다. 272K input token 이하의 short context에서 Sol은 Global 기준 input $2.00, 30분 cache write $2.50, cache read $0.20, output $10.00다. US Geo는 각각 $2.20, $2.75, $0.22, $11.00다.[4]

Luna의 short-context Global 가격은 input $0.10, cache write $0.125, cache read $0.01, output $0.50이며, US Geo는 각각 $0.11, $0.1375, $0.011, $0.55다.[5] 두 모델 모두 272K input token을 넘으면 요청 전체에 long-context 가격이 적용된다. Sol Global은 input $4.00·cache write $5.00·cache read $0.40·output $15.00이고, US Geo는 $4.40·$5.50·$0.44·$16.50이다. Luna Global은 $0.20·$0.25·$0.02·$0.75, US Geo는 $0.22·$0.275·$0.022·$0.825다.[4][5]

| Standard, 100만 token당 | Sol Global | Sol US Geo | Luna Global | Luna US Geo |
|---|---:|---:|---:|---:|
| short input | $2.00 | $2.20 | $0.10 | $0.11 |
| 30분 cache write | $2.50 | $2.75 | $0.125 | $0.1375 |
| cache read | $0.20 | $0.22 | $0.01 | $0.011 |
| output | $10.00 | $11.00 | $0.50 | $0.55 |
| long-context input | $4.00 | $4.40 | $0.20 | $0.22 |
| long-context cache write | $5.00 | $5.50 | $0.25 | $0.275 |
| long-context cache read | $0.40 | $0.44 | $0.02 | $0.022 |
| long-context output | $15.00 | $16.50 | $0.75 | $0.825 |

따라서 cache write·read를 별도 meter로 집계하고, 272K를 넘는 요청 비율과 routing을 함께 기록해야 한다. Global은 더 싸지만 전 세계 상용 리전으로 처리·저장될 수 있어 데이터 거주지 workload의 기본값으로 삼기 어렵다.

GPT-6 Cyber 모델 카드도 Standard tier 가격을 공개한다. Global short context는 input $20, cache write $25, cache read $2, output $100이고, long context는 각각 $40, $50, $4, $150이다.[3] US Geo에는 별도 10% premium이 반영된다. Sol·Luna 가격을 Cyber에 대입하거나 “Daybreak 세 모델이 같은 가격”이라고 예산을 만들면 안 된다. 계정 활성화 뒤 실제 pricing과 Cost and Usage Report dimension을 확인하고, load test의 input·output·cache mix로 계산해야 한다.

OpenAI는 적격 essential-services 고객에게 qualifying Daybreak 모델용 고객당 $50,000, 총액 최대 $25 million의 AWS credit을 제공하며 만료일을 2027년 3월 31일로 밝혔다.[1] 이 credit은 가격표가 아니다. 적격 산업, 적용 모델, 소진 순서, 다른 할인과의 중복을 account team에 서면 확인하고, credit 소진 뒤의 정상 run rate로 go/no-go를 판단해야 한다.

## `store=false`와 ZDR은 다른 통제다

Bedrock의 data retention mode는 리전별 account 또는 project 설정이다. `none`, `default`, `aws_review`, legacy인 `provider_data_share`, `inherit`가 있고, 현재 어떤 mode에서도 고객 콘텐츠를 모델 제공자와 공유하지 않는다고 AWS는 명시한다.[6]

핵심 차이는 다음과 같다.

- `none`: AWS durable storage에 request/response를 쓰지 않는 Zero Data Retention(ZDR)이다. Responses API의 `store` 기본값이 `false`이고 `store=true`는 거부된다. background mode도 쓸 수 없다.[6]
- `default`: 모델별 기본 보존 정책을 따른다. Responses API의 `store` 기본값은 `true`다. `store=false`를 지정해도 일부 모델은 safety review를 위해 데이터를 보존할 수 있다.[6]
- `aws_review`: 모델이 요구하는 AWS의 automated 또는 human review를 허용한다. trusted access program이 검토 주체를 바꿀 수 있지만 콘텐츠를 모델 제공자에게 넘기는 mode는 아니다.[6]
- `inherit`: project에서 더 넓은 account scope 설정으로 위임한다. 미설정 리전은 모델 기본값으로 떨어질 수 있다.[6]

`store`는 Responses API의 **애플리케이션 상태 저장**을 제어한다. `store=true`면 input과 output을 30일 동안 저장해 response ID로 조회하거나 `previous_response_id`로 다음 turn을 연결할 수 있다. `store=false`면 이 저장과 연속성을 끈다.[7] 반면 retention mode는 safety·abuse prevention을 포함한 scope 전체의 보존 허용 수준을 정한다.

그래서 `store=false`는 ZDR의 동의어가 아니다. `default + store=false`에서는 고객이 response를 다시 조회할 수 없더라도 모델 정책상 safety review용 보존이 남을 수 있다. 보존 금지가 요구사항이면 유효 mode가 `none`인지 읽어 확인해야 한다. GPT-6 Cyber은 기본적으로 보존을 요구하므로 일반 계정의 `none` scope에서는 호출이 거부될 수 있다. 다만 OpenAI와 AWS의 모델별 ZDR 승인을 받은 계정에는 `none`이 `allowed_modes`에 포함될 수 있으므로, 기본 정책과 승인 예외를 effective configuration에서 구분해야 한다.[6]

또 하나의 경계는 cross-Region이다. `bedrock-mantle`의 stored response는 요청 리전에 저장되지만, `bedrock-runtime`의 cross-Region 요청은 실제 처리 리전에 response가 저장된다. Global inference profile은 어느 상용 리전으로든 route할 수 있으므로, 데이터 거주지 요구가 있으면 geographic profile을 선택하라고 AWS는 안내한다.[7] “호출을 서울에서 시작했다”는 증거만으로 저장 위치를 입증할 수 없다.

## PSP는 ZDR이 아니라 보존 위치를 바꾸는 preview다

GPT-6 Cyber는 safety review를 위한 보존이 필요한 모델이다. PSP는 이 요구를 없애는 것이 아니라 **flagged input/output이 보존될 때 저장 위치와 encryption key를 고객이 통제**하게 한다. 현재 preview에서 지원 모델은 GPT-6 Cyber이며, Daybreak Red 승인도 별도로 필요하다.[8]

고객 관리형 PSP는 같은 리전의 S3 bucket과 KMS key를 사용한다. Amazon Bedrock이 자동 검토를 위해 읽지만 AWS·OpenAI 직원은 prompt와 response를 읽지 않고, OpenAI에는 safety label과 정책 관련 metadata만 전달된다고 문서는 설명한다.[8] CloudTrail의 KMS 사용 기록과 S3 data event를 켜면 접근 흔적을 고객 계정에서 볼 수 있다.

하지만 “내 bucket이니 자동으로 삭제된다”는 해석은 틀리다. 고객 관리형 bucket에서는 고객이 30일 lifecycle rule을 구성해야 하고, S3와 KMS 표준 요금을 고객이 낸다. AWS 관리형 bucket을 선택하면 Bedrock이 30일 뒤 삭제하고 별도 storage charge는 없지만, 고객 계정에서 객체를 읽거나 bucket 접근을 직접 감사할 수 없다.[8]

| 항목 | 고객 관리형 PSP | AWS 관리형 저장소 |
|---|---|---|
| 위치 | 고객 계정 S3 | AWS 관리 bucket |
| 암호화 | 고객 KMS key | AWS 관리 key |
| 삭제 | 고객 lifecycle rule | Bedrock이 30일 뒤 삭제 |
| 직접 가시성 | KMS 및 선택한 S3 data event | 고객 계정에 없음 |
| 추가 비용 | S3·KMS 표준 요금 | 별도 storage charge 없음 |

preview에서 가장 위험한 경계는 fail-open이다. Bedrock이 일시적으로 고객 bucket이나 KMS key를 사용할 수 없어도 요청은 성공한다. 또한 PSP bucket만 사용하도록 강제하는 SCP 지원은 GA에 제공할 예정이며 현재 preview에는 없다.[8] 즉 bucket policy나 key policy를 깨뜨리는 장애 시험에서 “모델 호출 성공”은 “고객 bucket에 보존 성공”을 뜻하지 않는다.

규제상 고객 관리형 저장이 필수라면 애플리케이션 앞에 별도 fail-closed gate가 필요하다. 매 배포 전에 storage configuration의 현재 상태, KMS decrypt 권한, bucket write/read/delete test, lifecycle rule, CloudTrail data event를 검증하고 하나라도 불명확하면 Cyber traffic을 막는다. 문서의 `active` 상태도 설정 저장 시점에 key와 bucket을 사용할 수 있었다는 뜻일 뿐, 계속 사용 가능하다는 보장은 아니다.[8]

PSP scope도 주의해야 한다. OpenAI ZDR 승인을 받은 account에서는 PSP가 retention-required 모델에 적용된다. ZDR 승인이 없다면 enrolled scope의 다른 OpenAI 모델에서 Bedrock이 보존하는 콘텐츠도 PSP storage configuration을 따른다.[8] 한 workload만 Cyber 보존을 허용하려면 account 전체를 바꾸지 말고 전용 project를 만들고, 그 project에만 `default` 또는 필요한 mode와 PSP를 적용하는 편이 낫다.

## AI Factories의 “온프레미스”가 의미하는 것

AWS AI Factories는 OpenAI 모델을 고객 데이터센터 안에서 추론하도록 제공한다. accelerator, 고성능 network, compute, storage와 AWS 서비스를 전용·완전관리형 인프라로 결합하고, 애플리케이션은 익숙한 Bedrock API를 사용한다.[9] AWS는 Nitro System이 AWS operator와 모델 제공자를 포함한 운영자의 민감 데이터 접근을 막도록 zero-operator access 제한을 집행한다고 설명한다.[9]

이는 단순히 cloud Region을 고객 사옥으로 옮긴 appliance가 아니다. 평가해야 할 축이 세 개다.

1. **물리 위치:** inference가 고객 데이터센터에서 실행된다.
2. **관리 plane:** 전용 인프라이지만 AWS가 완전관리형으로 제공한다.
3. **모델·API 계약:** Bedrock API와 지리별 제공 모델을 따른다.

공식 페이지는 지리별 모델 가용성이 다르다고만 밝히며 국가별 목록, 최소 규모, 가격, 설치 lead time과 SLO를 공개하지 않는다.[9] proposal에서 다음을 확인해야 한다.

- 설치 국가, 정확한 model ID, 정상·peak throughput
- control plane·telemetry·support data의 외부 경로
- update·rollback 및 network 단절 중 inference 책임
- retention·PSP·logging 적용 범위
- 고정 용량, 전력·rack·network 비용과 최소 계약 기간

AI Factories는 데이터 주권 선택지지만 모든 데이터가 건물 안에 머문다고 보증할 수 없다. inference payload, telemetry, billing metadata, support access를 diagram에 표시하고 계약 답변을 받아야 한다.

## 공동 FDE 뒤 무엇이 고객에게 남는가

OpenAI와 AWS는 AWS·OpenAI·OpenAI Deployment Company의 FDE가 고객 팀 안에서 공동으로 일하는 프로그램을 발표했다.[1] AWS FDE 설명은 시스템이 고객 환경에서 고객의 identity, network, security control 아래 실행되고 고객 팀이 이후 운영·확장한다고 말한다.[10]

그러나 “함께 만들었으니 모든 IP가 고객 것”이라고 축약하면 안 된다. FDE Terms는 고객이 제공한 콘텐츠와 고객 business/code에 관한 기록을 고객 소유로 두고, sprint에서 고객을 위해 새로 만들어 전달한 문서·diagram·software·sample code·script·machine learning model 등의 Developed Content를 고객이 소유한다고 규정한다. 반면 범용 skill, agent definition, prompt, template, check definition, script, configuration 같은 AWS Delivery Tools는 AWS Background IP다. 고객 전용 customization이 Developed Content여도 그 밑의 AWS Delivery Tool은 AWS Background IP로 남는다.[11]

또한 운영 책임은 자동으로 FDE 팀에 귀속되지 않는다. 고객은 deliverable의 production readiness, deployment·operation·maintenance, AWS account와 pipeline, deployment gate, log, 접근 권한을 책임진다.[11] 계약 전에는 최소한 다음 deliverable matrix를 Sprint Letter에 붙여야 한다.

| 결과물 | 귀속·license | 고객이 받아야 할 형태 |
|---|---|---|
| 고객용 source code와 IaC | Developed Content인지 확인 | 고객 repository의 source와 build 절차 |
| eval dataset·test harness | 고객 콘텐츠/개발 결과물 경계 확인 | schema, seed, expected result |
| prompt·agent definition | 고객 전용인지 AWS Delivery Tool인지 확인 | export 가능 형식과 사용 license |
| 운영 dashboard·runbook | 고객 소유 deliverable인지 확인 | 계정 내 구성, alert, rollback 절차 |
| reusable AWS accelerator | AWS Background IP 가능 | 포함 license, update·종료 시 사용권 |
| third-party model·tool | 별도 terms | 공급자, region, retention, 비용 |

종료 acceptance test에는 FDE 없이 고객 엔지니어가 배포, 장애 재현, credential rotation, model 교체, 비용 조회를 수행하는 시험을 넣는다.

## AWS Marketplace와 Bedrock을 구분한다

ChatGPT Enterprise의 AWS Marketplace 등록은 procurement 변화다. 기존 AWS 구매·billing 관계로 ChatGPT Enterprise를 발견·구매·관리하고, 적격 spend를 AWS commitment에 반영할 수 있다.[12] 구매한 서비스는 OpenAI가 직접 제공하는 것과 같은 모델·기능을 받는다고 공지는 설명한다.[12]

이것은 다음을 의미하지 않는다.

- ChatGPT Enterprise prompt가 Bedrock endpoint를 통과한다.
- Bedrock의 `data_retention_mode`나 PSP가 ChatGPT Enterprise에 적용된다.
- Marketplace 계약만으로 Daybreak model access가 승인된다.
- ChatGPT Enterprise seat 비용이 Bedrock token 비용을 대체한다.

업무 사용자가 ChatGPT·Codex를 쓰는 SaaS 요구라면 Marketplace listing을 검토한다. 제품에 model inference를 내장하고 IAM, VPC, Bedrock logging, model routing을 통제하려면 Bedrock을 검토한다. 두 경로를 함께 사더라도 DPA, audit log, identity federation, data residency, cost center를 별도 행으로 관리해야 한다.

## 도입 판단: 네 가지 패턴

### 1. 일반 개발·분석 workload

Cyber 전용 capability가 필요하지 않다면 먼저 일반 OpenAI 모델과 `data_retention_mode=none` 가능 여부를 확인한다. Responses의 대화 상태가 필요 없다면 `store=false`를 명시하고, CI에서 누락 요청을 차단한다. 다만 `store=false`만으로 ZDR이라고 보고하지 말고 effective mode의 read-back을 evidence로 남긴다.

### 2. 승인된 방어 보안 workload

대부분의 방어 workflow에는 Daybreak Blue부터 평가하고, exploit 재현·chain 분석처럼 더 높은 위험의 작업만 Red로 분리한다. OpenAI 승인과 AWS 활성화를 production 일정의 선행 조건으로 둔다. model ID, endpoint, project, destination Region, retention mode를 allowlist하고 개발자의 임의 Global 전환을 막는다.

### 3. GPT-6 Cyber와 고객 관리형 보존

Cyber은 ZDR 모델로 가정하지 않는다. 전용 project에 PSP를 등록하고 리전별 S3·KMS를 구성한다. 30일 lifecycle과 versioned object의 noncurrent expiration, incomplete multipart upload 처리까지 검사한다. preview fail-open을 받아들일 수 없다면 저장 경로 health gate가 실패할 때 inference를 차단한다.

### 4. 데이터센터 내부 추론

데이터 위치가 cloud Region도 허용하지 않는다면 AI Factories의 정식 proposal을 받아 비교한다. 단순 token 단가가 아니라 최소 용량, hardware refresh, 전력·rack, 전용 network, support, model upgrade와 유휴 비용을 포함한다. 공개 문서에 없는 국가별 model availability와 가격은 “미정”으로 두고 account team의 서면 답변 전에는 business case를 확정하지 않는다.

## 계약 전 체크리스트

### 접근과 release 상태

- [ ] 사용할 모델이 GPT-6 Cyber, Sol, Luna 중 무엇인지 model ID로 기록했다.
- [ ] GPT-6.2 Cyber와 Managed Agents preview를 현재 제공 기능으로 계산하지 않았다.
- [ ] OpenAI Daybreak 승인과 AWS 계정 활성화를 각각 완료했다.
- [ ] 대상 project·Region에서 canary 호출과 quota를 확인했다.
- [ ] preview 기능의 변경·종료 조건과 GA migration 계획이 있다.

### API와 리전

- [ ] `bedrock-runtime`과 `bedrock-mantle` 중 하나를 명시했다.
- [ ] Responses, Chat Completions, Converse, Invoke 지원 여부를 실제 endpoint 기준으로 확인했다.
- [ ] base path가 `/openai/v1`인지 검증했다.
- [ ] In-Region·Geo·Global profile의 destination Region을 읽어 allowlist했다.
- [ ] Seoul source Region과 실제 처리·저장 Region을 구분해 기록했다.

### 보존과 PSP

- [ ] account가 아니라 workload 전용 project에 retention mode를 설정할지 검토했다.
- [ ] effective mode를 API로 read-back하며 `inherit`를 성공으로 간주하지 않는다.
- [ ] Responses 호출마다 `store` 값을 명시한다.
- [ ] `store=false`와 ZDR을 같은 control로 문서화하지 않았다.
- [ ] Cyber의 `allowed_modes`를 read-back하고, 일반 보존 계정에서는 `none` 거부를, ZDR 승인 계정에서는 승인된 예외 동작을 각각 확인한다.
- [ ] PSP S3와 KMS가 호출 리전마다 존재한다.
- [ ] 30일 lifecycle, versioning, delete marker, multipart cleanup을 시험했다.
- [ ] CloudTrail KMS event와 S3 data event를 켰다.
- [ ] bucket/key 장애 때 preview가 fail-open임을 반영한 별도 차단 장치가 있다.
- [ ] GA 전 SCP가 PSP bucket 사용을 강제한다고 가정하지 않는다.

### 비용

- [ ] input, output, cache write, cache read를 모두 원장에 기록한다.
- [ ] 272K 초과 long-context 비율을 측정한다.
- [ ] Geo premium과 Global의 데이터 거주지 trade-off를 함께 승인한다.
- [ ] Cyber 모델 카드의 context·cache별 가격과 계정의 실제 AWS 가격 근거를 대조했다.
- [ ] $50,000 credit의 적격성·만료·대상 모델을 서면 확인했다.
- [ ] credit 소진 후 월간 run rate와 quota burndown을 계산했다.
- [ ] PSP의 S3·KMS·CloudTrail 비용을 모델 token 비용과 분리했다.

### AI Factories와 FDE

- [ ] AI Factories의 설치 국가, model list, 최소 용량, 가격, lead time을 받았다.
- [ ] inference 외 telemetry와 support data egress를 diagram에 표시했다.
- [ ] 장애·단절·update·rollback의 운영 책임을 정했다.
- [ ] FDE Sprint Letter에 Developed Content 목록을 명시했다.
- [ ] AWS Background IP와 고객 소유 customization을 구분했다.
- [ ] source, IaC, eval, runbook, dashboard의 인도 형식을 정했다.
- [ ] FDE 종료 뒤 고객 팀 단독 운영 시험을 acceptance gate로 넣었다.

### 구매 surface

- [ ] ChatGPT Enterprise Marketplace와 Bedrock을 별도 계약·데이터 흐름으로 그렸다.
- [ ] Marketplace commitment 반영 가능성을 실제 계약에서 확인했다.
- [ ] seat 비용과 Bedrock token 비용을 서로 상계되는 비용으로 가정하지 않는다.
- [ ] 각 surface의 identity, audit, retention, DPA owner가 지정돼 있다.

## 결론

이번 OpenAI–AWS 확대의 실질은 “OpenAI 모델이 AWS에 들어왔다”보다 훨씬 세분돼 있다. Daybreak 모델은 OpenAI와 AWS의 이중 승인 뒤 두 Bedrock endpoint에서 실행되고, API별 기능과 cross-Region 경로가 다르다. Sol·Luna·Cyber 모두 context 길이와 cache·routing에 따라 가격이 달라지며, 공개 모델 카드와 실제 AWS 비용 dimension을 함께 대조해야 한다.

데이터 경계도 한 문장으로 줄일 수 없다. `store=false`는 Responses 상태 저장을 끄지만 ZDR을 보장하지 않는다. ZDR은 effective retention mode가 `none`일 때의 scope 정책이고, GPT-6 Cyber은 보존이 필요한 모델이다. PSP는 그 보존을 없애지 않고 고객 S3·KMS로 옮길 수 있게 하지만, preview에서는 저장소 장애가 fail-open이고 고객 bucket 강제 SCP도 아직 없다.

AI Factories는 inference를 고객 데이터센터 안으로 가져오지만 관리 plane, telemetry, 모델 제공 지역과 가격은 별도 계약으로 확인해야 한다. 공동 FDE는 고객에게 새로 만든 결과물을 남기지만 AWS Delivery Tools 같은 Background IP까지 넘기는 것은 아니다. AWS Marketplace의 ChatGPT Enterprise는 구매 채널이며 Bedrock 실행 surface가 아니다.

따라서 도입 결정은 파트너십 이름이 아니라 **`모델 × endpoint × Region × project × retention mode × storage owner × 계약 결과물`** 조합으로 내려야 한다. 이 조합을 한 줄씩 증명할 수 있을 때만 “데이터가 어디에 남는가”라는 질문에도 운영 가능한 답을 할 수 있다.

## Sources

[1] https://openai.com/index/openai-aws-reinvent-2026/
[2] https://aws.amazon.com/about-aws/whats-new/2026/12/openai-daybreak-red-6-cyber-blue-6-sol-luna-on-amazon-bedrock
[3] https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-openai-gpt-6-cyber.html
[4] https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-openai-gpt-daybreak-blue-6-sol.html
[5] https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-openai-gpt-daybreak-blue-6-luna.html
[6] https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html
[7] https://docs.aws.amazon.com/bedrock/latest/userguide/inference-responses-api.html
[8] https://docs.aws.amazon.com/bedrock/latest/userguide/openai-private-safety-processing.html
[9] https://aws.amazon.com/about-aws/whats-new/2026/12/ai-factories-frontiermodels-on-premises/
[10] https://aws.amazon.com/professional-services/forward-deployed-engineering
[11] https://aws.amazon.com/legal/fde_terms
[12] https://openai.com/index/chatgpt-enterprise-aws-marketplace/
