---
title: 'Amazon Ergo는 오픈소스가 아니다: 가중치·라이선스·Bedrock 경계 읽기'
date: 2026-12-08 06:00:00 +09:00
categories: ["AI 에이전트"]
description: 'Amazon Ergo의 공개 가중치, 커스텀 Open-Weights License, MaaS 조건, Bedrock 관리형 경로와 self-hosted 책임을 분리한다.'
featured_image: 'https://picsum.photos/seed/amazon-ergo-open-weight-license-bedrock-boundary/1600/900'
tags: [amazon-ergo, open-weight, model-license, bedrock, self-hosting, open-source]
---

![안개 낀 해협 위로 붉은 현수교가 이어진다](https://picsum.photos/seed/amazon-ergo-open-weight-license-bedrock-boundary/1600/900)

Amazon Ergo-1.0은 가중치를 내려받을 수 있는 open-weight 모델이다. 소프트웨어 엔지니어링과 agentic workflow용으로 출시됐고 Amazon Bedrock에서도 사용할 수 있다.[1] 그러나 “가중치가 공개됐다”를 “오픈소스 모델이다”로 바꾸면 라이선스·재현성·운영 책임을 모두 잘못 읽게 된다.

정확한 분류는 세 층으로 나눠야 한다. **모델 가중치에 접근할 수 있는가, 어떤 조건으로 사용·수정·재배포할 수 있는가, 학습 데이터·recipe·code·checkpoint까지 독립 재현 가능한가.** Ergo는 첫 번째를 충족하고 커스텀 Amazon Ergo Open-Weights License 아래 두 번째 권리를 제공한다. 하지만 이 사실만으로 OSI식 오픈소스 소프트웨어나 완전 재현 가능한 open model이 되지는 않는다.

## open-weight와 open source는 다른 질문이다

AWS는 Ergo 가중치를 Hugging Face에서 내려받아 own hardware에 self-host하고, 자체 데이터로 customize할 수 있다고 설명한다. Bedrock model card도 open weights와 self-hosting 경로를 명시한다.[2] 여기까지는 artifact 접근성에 관한 사실이다.

반면 오픈소스라는 말은 보통 source code를 승인된 license 아래 사용·수정·재배포할 수 있다는 소프트웨어 분류를 가리킨다. 모델에서는 training code뿐 아니라 data, preprocessing, full recipe, intermediate checkpoint, evaluation harness가 공개돼야 같은 결과를 독립적으로 재현할 수 있는지도 별도다. 최종 weight 파일 하나만으로는 학습 corpus의 권리, 데이터 정제, optimizer schedule, 실패 실험, alignment 과정을 재구성할 수 없다.

도입 문서에는 다음 표현을 구분한다.

| 표현 | Ergo에 대해 말할 수 있는 범위 |
|---|---|
| downloadable weights | 가능 |
| self-host·수정·fine-tune | license 조건 아래 가능 |
| 상업적 사용 | license 조건 아래 가능 |
| OSI 오픈소스 모델 | 그렇게 분류하지 않음 |
| 완전 재현 가능한 모델 | 공개 artifact만으로 입증되지 않음 |
| Bedrock managed model | 별도 제공 경로로 가능 |

이 분류는 custom license review와 구매 승인을 좌우하는 procurement 통제다. “오픈소스”로 잘못 등록하면 custom license review, AUP, 재배포 notice, MaaS 제한을 건너뛸 수 있다.

## Ergo artifact의 재현 가능 범위를 어디까지 승인할까

model card는 Ergo-1.0을 mixture-of-experts transformer로 설명하며 총 1.1T parameter, token당 55B active parameter, 1M token context, 최대 128K token output, 2026년 5월 knowledge cutoff를 제시한다. lifecycle은 Active다.[2] 이 수치들은 배포 용량과 API 한도를 이해하는 데 유용하지만 학습 과정을 재현하는 recipe는 아니다.

AWS responsible AI 문서는 모델의 의도된 용도, 평가, 위험과 완화 정보를 제공한다.[3] 이런 문서는 governance 입력이지 독립적 안전 인증서가 아니다. 공개·내부 benchmark도 공급자가 선택한 dataset, harness, sampling, hardware 조건에 묶인다. 자체 codebase와 tool stack에서 성공률을 실행하지 않았다면 결과를 주장하지 않는다.

모델 카드의 “400+ output tokens/s”와 가격 수치도 Bedrock 제공 조건의 AWS 발표다.[2] self-hosted cluster에서 같은 속도가 나온다는 보장이 없고, agent가 tool을 기다리는 end-to-end task latency와도 다르다.

## 커스텀 license가 허용하는 것

Amazon Ergo Open-Weights License는 model과 derivative를 사용·복제·수정·배포하고 상업적으로 활용할 수 있는 폭넓은 권리를 제공한다. 하지만 표준 퍼미시브 소프트웨어 license와 같은 무조건적 허가와는 다르다. Acceptable Use Policy가 결합되고, redistribution과 서비스 제공에 조건이 있으며, 특정 규모의 Model-as-a-Service에는 별도 계약이 필요하다.[4]

도입 검토에서 최소 네 가지를 읽는다.

1. **정의:** Model, Derivative Model, Model-as-a-Service가 무엇을 포함하는가.
2. **재배포:** weight 또는 derivative를 전달할 때 license·notice·제한을 어떻게 함께 제공하는가.
3. **AUP:** 금지 use case와 downstream user에 대한 통제 의무가 무엇인가.
4. **규모 조건:** 연속 12개월 총매출 기준과 MaaS 별도 서면 계약 조건이 어느 법인·서비스에 적용되는가.

manifest에 나온 핵심 경계는 연속 12개월 총매출이 2천만 달러를 넘는 사업자가 Ergo를 Model-as-a-Service로 제공하려면 Amazon과 별도 서면 계약이 필요하다는 점이다.[4] 이는 “매출이 2천만 달러를 넘으면 내부 사용도 금지”라는 뜻이 아니며, 반대로 작은 회사라고 AUP와 재배포 조건이 사라지는 것도 아니다. 정확한 서비스 형태와 법인 매출을 법무 검토에 연결해야 한다.

## 내부 도구, 제품 기능, MaaS를 구분한다

license 의사결정표는 고객에게 제공하는 대상과 방식을 중심으로 만든다. deployment architecture만으로 판정하지 않는다.

### 내부 사용

직원이 self-hosted Ergo를 이용해 code review나 업무 자동화를 수행하고 model access를 외부에 제공하지 않는 경우다. 상업 회사의 내부 사용이 가능하더라도 AUP, data handling, security, third-party component 검토는 남는다.

### 제품에 내장된 기능

고객이 제품 기능을 사용하지만 범용 model endpoint나 weight를 직접 받지 않는 경우다. 이것이 license 정의상 MaaS인지 단정하지 말고, service가 model capability 자체를 판매하는지 application outcome을 제공하는지 검토한다. derivative fine-tune을 배포한다면 notice와 redistribution 의무도 본다.

### Model-as-a-Service

고객이 API나 유사 surface로 Ergo inference를 소비하는 제공 형태다. 회사가 매출 threshold를 넘는다면 별도 서면 계약 조건이 직접 중요해진다.[4] reseller, managed hosting, dedicated endpoint도 정의에 포함되는지 계약 문구로 판정해야 한다.

### weight 또는 derivative 재배포

container image, VM, appliance, downloadable checkpoint에 weight가 포함되면 SaaS와 다른 배포 의무가 생긴다. artifact inventory와 SBOM에 model license를 넣고, downstream recipient가 license와 AUP를 볼 수 있게 한다.

## 학습 데이터 역공학과 AUP 경계

커스텀 license는 폭넓은 수정 권한을 주더라도 학습 데이터 복원·역공학이나 허용 불가 용도를 무제한 허가하는 문서가 아니다.[4] “weight를 받았으니 무엇이든 연구할 수 있다”는 결론은 위험하다. model inversion, memorization extraction, dataset reconstruction experiment는 보안·개인정보·license review를 별도로 거쳐야 한다.

AUP 집행은 self-hosted 환경에서 Amazon이 자동으로 대신해 주지 않는다. 고객이 endpoint authentication, abuse monitoring, content policy, rate limit, incident response를 설계해야 한다. derivative를 외부에 제공한다면 downstream user가 금지 용도를 실행하지 못하게 하는 control과 신고 절차도 필요하다.

정책팀은 use case만 승인하지 말고 다음 evidence를 요구한다.

- model·derivative digest와 license version
- serving endpoint owner와 tenant
- allowed·denied task taxonomy
- prompt·output log의 보존과 접근 정책
- abuse report와 emergency disable 절차
- fine-tune dataset provenance와 삭제 대응

## Bedrock과 self-hosting은 같은 모델의 다른 책임 계약이다

Bedrock에서 Ergo를 호출하는 것과 weight를 내려받아 운영하는 것은 별도 배포 경로다. model card는 Bedrock의 Ergo가 Zero Data Retention과 Zero Operator Access로 실행되고 고객 데이터를 training에 사용하지 않는다고 설명한다.[2] 이 통제는 AWS 관리형 service 계약에 속한다. Hugging Face weight를 고객 cluster에 올렸다고 자동으로 ZDR·ZOA나 AWS의 운영 통제가 생기지 않는다.

| 항목 | Bedrock 경로 | self-hosted 경로 |
|---|---|---|
| infrastructure 운영 | AWS | 고객·hosting provider |
| model artifact patch | AWS lifecycle에 따름 | 고객이 pin·업데이트 |
| ZDR·ZOA | Bedrock 문서의 service 통제 | 고객이 architecture로 구현 |
| inference routing | US Geo·Global CRIS | 고객 배치 위치 |
| IAM·audit | AWS control과 고객 설정 | 고객 stack 전체 책임 |
| scaling·quota | Bedrock service quota | accelerator·scheduler 책임 |
| license 검토 | AWS Agreement와 service terms | Open-Weights License 직접 적용 |
| safety control | Bedrock 기능과 고객 정책 | 고객 구현 |

Bedrock에서는 in-Region inference를 지원하지 않고 `us.amazon.ergo-1.0` 또는 `global.amazon.ergo-1.0` profile을 사용한다.[2] strict single-Region residency가 필요하면 managed path가 맞지 않을 수 있다. self-hosting은 위치를 직접 고를 수 있지만 model serving, network, storage, key, log, backup 전체를 운영해야 한다.

## Bedrock 단가와 self-hosted TCO를 같은 식에 억지로 넣지 않는다

model card의 Standard on-demand 가격은 Global CRIS 기준 입력 100만 token당 $1, 출력 $3, cache read $0.03, 30분 cache write $1.25다. US CRIS는 각각 $1.10, $3.30, $0.033, $1.375다.[2] 이것은 AWS가 공개한 managed inference 단가다. Bedrock 경로는 호출량이 주 meter이고, self-hosted 경로는 capacity와 운영 시간이 먼저 비용을 만든다.

```text
Bedrock_monthly =
  input_tokens/1M × input_rate
+ output_tokens/1M × output_rate
+ cache_read_tokens/1M × cache_read_rate
+ cache_write_tokens/1M × cache_write_rate
+ adjacent_AWS_services
+ cross_Region_transfer_if_applicable

Self_hosted_monthly =
  accelerator_lease_or_depreciation
+ idle_capacity
+ power + cooling + rack_or_cloud_compute
+ storage + network + backup
+ serving_observability_security_services
+ operator_hours × internal_hourly_cost
+ upgrade_incident_and_license_compliance_reserve
```

Bedrock의 `adjacent_AWS_services`에는 application이 실제 쓰는 log, storage, network, agent runtime을 넣는다. self-hosted 쪽에는 model server만이 아니라 registry, scheduler, autoscaling, key, abuse monitoring, backup을 포함한다. cross-Region transfer 적용 여부와 self-host accelerator 가격·최소 구성은 공개 model card만으로 확정할 수 없으므로 실제 견적이 없으면 `unknown`으로 둔다.

1.1T total·55B active라는 구조만 보고 단일 GPU에서 운영 가능하다고 추론해서도 안 된다. weight precision, expert placement, KV cache, context length, concurrency, serving framework를 실제 artifact와 hardware에서 검증해야 한다. 비교 fixture는 같은 task set에 대해 successful task당 input·output·cache token, first-token·output·end-to-end latency, concurrent session별 accelerator memory, tool wait를 제외한 model time, failed·retried request, 운영 인력과 reserved capacity를 측정한다.

AWS의 블로그가 Ergo를 다른 모델보다 빠르거나 저렴하다고 비교하더라도 공급자 측 평가 조건에 한정한다.[5] 400+ output tokens/s도 Bedrock 공급자 수치이며 self-hosted throughput이나 tool을 포함한 task wall time이 아니다. 자체 환경에서 실행하지 않은 절감률을 business case에 쓰지 않는다.

## artifact와 license를 함께 pin한다

open-weight 채택의 장점 중 하나는 특정 artifact를 보관하고 self-host할 수 있다는 점이다. 하지만 “Ergo-1.0” 이름만 기록하면 나중에 같은 bytes를 재현하지 못할 수 있다.

model registry에 다음을 저장한다.

```text
model_name
weight repository and revision
file inventory and hashes
license text and version/hash
AUP URL and reviewed snapshot
serving code revision
quantization/conversion recipe
fine-tune dataset and checkpoint lineage
deployment owner and approved use cases
```

weight를 quantize하거나 merge하거나 fine-tune하면 derivative lineage를 새로 만든다. base license와 추가 dataset·code license가 서로 충돌하지 않는지 확인한다. container의 serving code가 Apache·MIT라고 해서 weight license도 같아지는 것은 아니다.

## 다운로드 편의 뒤의 migration prerequisite

open-weight 경로를 쓰려면 license·AUP 승인만이 아니라 exact weight revision, 충분한 accelerator·storage·network, 호환 serving stack, tokenizer, quantization 검증, endpoint security, abuse response가 선행한다. Bedrock에서 self-host로 옮길 때 managed ZDR·ZOA, IAM, quota, scaling, patch, audit를 고객 통제로 다시 만들어야 한다. 반대로 self-host에서 Bedrock으로 옮기면 custom fine-tune·quantization·local routing을 그대로 가져갈 수 없을 수 있다.

rollback 단위도 model name이 아니라 artifact와 application contract다. 이전 weight digest, serving image, tokenizer, prompt template, schema, safety policy를 함께 보존하고 traffic을 cohort별로 되돌린다. stateful agent라면 migration 전후 session을 섞지 않거나 explicit checkpoint를 변환한다. output byte equality를 요구하지 않되 승인된 task·tool·safety 결과가 유지되는지 검증한다.

## exit test

open weight는 provider exit option을 넓히지만 migration 완료를 보장하지 않는다. Bedrock에서 self-host로 나갈 수 있는지 다음을 시험한다.

1. 동일 model revision과 tokenizer를 확보한다.
2. representative prompt·tool schema를 두 경로에서 실행한다.
3. task acceptance를 비교하고 output byte equality를 합격 조건으로 삼지 않는다.
4. context, max output, structured output, tool use 차이를 기록한다.
5. ZDR·logging·key·network control을 self-hosted architecture에서 재구현한다.
6. capacity와 incident runbook을 실행한다.

반대 방향인 self-host에서 Bedrock으로의 진입도 시험한다. custom fine-tune이나 quantization이 Bedrock SKU에 없으면 완전한 이동이 아닐 수 있다. 어떤 artifact와 application contract가 portable한지 증명한다. “open weight라 lock-in 없음”은 증거가 될 수 없다.

## procurement 판단표

### Bedrock이 맞는 경우

- accelerator와 serving 운영을 피하고 싶다.
- US Geo 또는 Global cross-Region routing을 수용한다.
- managed ZDR·ZOA와 AWS audit surface가 필요하다.
- usage-based token 과금이 workload에 맞는다.
- base Ergo-1.0으로 요구를 충족한다.

### self-host가 맞을 수 있는 경우

- 지정 facility·Region에 model을 명시해야 한다.
- weight 수정·fine-tune·serving optimization이 필요하다.
- stable high utilization로 capacity 운영 능력이 있다.
- custom license와 AUP 집행을 직접 감당한다.
- patch·security·abuse response team이 있다.

### 재검토가 필요한 경우

- 외부 MaaS를 제공하면서 revenue condition을 검토하지 않았다.
- “오픈소스”라는 label만으로 법무 review를 생략했다.
- 학습 데이터와 재현 recipe가 공개됐다고 가정한다.
- Bedrock의 ZDR·ZOA를 self-hosted path에 그대로 표시한다.
- 공급자 benchmark를 자체 task 결과로 보고한다.

## 승인 체크리스트

### 분류와 license

- [ ] Ergo를 open-weight로 분류하고 open source와 구분했다.
- [ ] license와 AUP의 exact snapshot을 검토했다.
- [ ] 내부 사용·제품 기능·MaaS·재배포를 구분했다.
- [ ] 12개월 총매출과 MaaS 별도 계약 조건의 적용을 법무가 판정했다.
- [ ] derivative와 downstream 배포 의무를 registry에 남겼다.

### artifact와 재현성

- [ ] weight revision·file hash·tokenizer를 pin했다.
- [ ] serving code license와 weight license를 구분했다.
- [ ] fine-tune data provenance와 checkpoint lineage가 있다.
- [ ] 공개 weight가 training recipe 공개를 뜻하지 않는다고 표시했다.
- [ ] 실행하지 않은 benchmark 결과를 주장하지 않는다.

### 운영 경로

- [ ] Bedrock과 self-hosted 책임표를 별도로 승인했다.
- [ ] Bedrock의 US Geo·Global routing을 검토했다.
- [ ] self-host에서 ZDR·access·log·backup을 직접 설계했다.
- [ ] AUP 집행과 abuse response owner가 있다.
- [ ] 양방향 exit test의 acceptance criteria가 있다.

## Ergo 배포 경로 판정

Amazon Ergo-1.0은 self-host·수정·fine-tune할 수 있는 **open-weight 모델**이다. 이는 OSI 오픈소스나 완전한 학습 재현성과 같지 않다. Open-Weights License도 AUP, 학습 데이터 관련 제한, redistribution 의무, 일정 규모 이상 MaaS의 별도 계약 조건을 가진 커스텀 license다.

제품별로는 세 갈래다. **US Geo 또는 Global routing을 수용하고 base model로 충분하면 Bedrock pilot**, strict location·fine-tune·serving customization이 필수이고 운영팀이 있으면 self-hosted pilot이다. 외부 MaaS에 매출 조건의 법무 판정과 Amazon 계약이 없거나 “오픈소스”라며 review를 생략하려면 `wait`다.

production 채택의 exit criterion은 exact license·AUP snapshot과 배포 형태가 법무 승인되고, pinned weight 또는 Bedrock profile로 representative task acceptance가 기존 기준 이상이며, p95 latency·successful-task당 비용이 각 예산 안에 있고, abuse·security·rollback rehearsal을 통과하며, 양방향 exit test에서 필수 schema와 tool contract가 유지되는 것이다. self-host는 추가로 목표 동시성에서 capacity headroom과 장애 복구 시간을 충족해야 한다. Bedrock은 profile destination이 허용 geography에만 있어야 한다.

기준을 못 맞추면 이전 모델을 유지한다. Bedrock의 ZDR·ZOA를 self-hosted에 옮기거나 open-weight를 open source로 표시하거나 공급자 benchmark만으로 capacity를 사는 것은 근거가 아니다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/11/amazon-ergo-open-weight-foundation-model-amazon-bedrock/
[2] https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html
[3] https://docs.aws.amazon.com/ai/responsible-ai/amazon-ergo/overview.html
[4] https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0-license.html
[5] https://aws.amazon.com/blogs/aws/aws-builds-for-more-ambitious-agents/
