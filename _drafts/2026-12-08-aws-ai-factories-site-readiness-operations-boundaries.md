---
title: 'AWS AI Factories 온프레미스 도입: 모델보다 먼저 확인할 3~6개월 설치·운영 경계'
date: 2026-12-08 05:45:00 +09:00
categories: ["클라우드"]
description: 'AWS AI Factories 도입을 시설 인수 조건, 3~6개월 설치 범위, 전력·공간·연결성, AWS 운영 책임과 인수 검증 중심으로 정리한다.'
featured_image: 'https://picsum.photos/seed/aws-ai-factories-site-readiness-operations-boundaries/1600/900'
tags: [aws-ai-factories, on-premises, data-center, site-readiness, operations, acceptance-test]
---

![숲을 향해 놓인 오래된 차량의 청록색 대시보드와 원형 운전대](https://picsum.photos/seed/aws-ai-factories-site-readiness-operations-boundaries/1600/900)

AWS AI Factories의 모델·데이터 보존·Private Safety Processing 차이는 앞선 글인 [Daybreak·PSP·AI Factories 경계 검증](/blog/openai-aws-daybreak-psp-ai-factories-boundaries)에서 다뤘다. 이 글은 그 기능 설명을 반복하지 않는다. 질문을 하나로 좁힌다. **고객 데이터센터의 공간과 전력을 어떤 상태로 AWS에 넘겨야 하며, AWS가 제시한 약 3~6개월 뒤 무엇을 인수 완료로 판정할 것인가.**

AWS AI Factory는 고객 소유 또는 임차 colocation 시설에 AWS가 배치하고 완전히 관리하는 전용 환경이다. 고객은 준비된 데이터센터 공간과 전력을 제공하고, AWS는 accelerator, network, compute, storage와 AWS 서비스를 설치·운영한다.[1] 공식 FAQ는 이 환경이 단일 고객뿐 아니라 지정된 trusted community를 위한 multi-account·multi-tenant 형태도 지원한다고 설명한다.[2] 2026년 12월 2일 발표는 Anthropic과 OpenAI 모델 inference가 고객 데이터센터 안에서 Bedrock API로 제공된다고 설명한다.[3] 이것은 고객이 rack을 받아 직접 Kubernetes와 모델 서버를 운영하는 appliance 구매가 아니다. 시설 소유자, 전력·냉각 운영자, AWS 서비스 운영자의 책임을 계약과 acceptance test로 나눠야 하는 장기 인프라 인수 프로젝트다.

## 3~6개월의 시작점부터 바로잡기

공식 FAQ는 데이터센터가 준비돼 AWS에 인계된 뒤 배치에 약 3~6개월이 걸린다고 설명한다. 구성 복잡도와 부품 가용성에 따라 달라진다.[2] 따라서 이 숫자는 사업 승인부터 production까지의 총 lead time도, 확정 납기 SLA로도 볼 수 없다. 부지 선정, 전력 증설, 변전 설비, 냉각, 소방, 건축 승인, 통신 회선, 보안 심사, 장비 조달 전 준비 기간은 그 앞에 놓일 수 있다.

프로젝트 일정은 최소 네 시계로 나눠야 한다.

| 시계 | 시작 조건 | 종료 증거 |
|---|---|---|
| 고객 시설 준비 | 부지·용량 승인 | 인계 기준을 충족한 site readiness report |
| AWS 배치 | 준비된 시설의 공식 handover | 설치·통합·서비스 검증 완료 |
| workload onboarding | 계정·network·IAM 준비 | 대표 workload의 성능·보안 시험 통과 |
| 운영 안정화 | production traffic 개시 | 합의한 관찰 기간의 SLO와 runbook 통과 |

“3개월이면 된다”는 일정표는 첫 번째 시계를 지운다. 계약서에는 `site ready`의 정의, handover 승인 주체, 고객 때문에 지연된 날과 공급망 때문에 지연된 날의 계산 방식, 3~6개월이 estimate인지 milestone인지 명시해야 한다. 전력과 공간이 준비됐다는 말도 rack 위치만 비었다는 뜻이어서는 안 된다.

## 시설 handover 조건을 측정값과 인수 증거로 명시한다

AWS는 고객이 데이터센터와 전력을 제공한다고 설명하고, 장기 확장에 충분한 power와 space를 함께 계획한다고 밝힌다.[2] 실제 인계 문서에는 다음 항목이 수치화돼야 한다.

### 전력

- 초기 구성과 확장 구성의 IT load, peak, redundancy 방식
- rack별 power density와 power distribution unit 규격
- utility·UPS·generator 전환 시험과 허용 interruption
- 계량 지점, 전력 비용 owner, capacity reservation
- accelerator refresh 때 증가할 전력과 승인 절차

### 냉각과 환경

- 공급수·공기 온도, 습도, 유량과 허용 범위
- 정상·부분 장애·정전 복구 때 열 제거 용량
- leak detection, fire suppression, 배수와 비상 정지
- rack weight, floor loading, 반입 동선과 작업 공간
- 환경 sensor의 소유권, 보존 기간, alert 담당자

### 물리·통신

- secure cage, 출입 승인, escort와 작업 기록
- 장비 반입·검수·보관·폐기 chain of custody
- AWS Global Network와 연결할 회선, diversity, demarcation
- 고객 on-prem network 연결을 위한 Direct Connect PoP와 경계
- out-of-band 관리 경로와 회선 단절 시험

이 목록은 시설 handover에 필요한 acceptance evidence의 골격이다. 각 행에는 설계값, 실제 측정값, 측정 도구, 실행자, 날짜, 허용 오차, 실패 처리와 재시험 결과를 붙인다. “AWS 기준 충족” 한 줄만 남기면 시설 장애 때 누구의 경계에서 실패했는지 판정할 수 없다.

## 부모 리전 의존성을 설치 전에 그린다

AI Factory는 고객 시설에 있지만 선택한 parent AWS Region과 연결된다. 표준 AWS Management Console과 parent Region의 API endpoint를 통해 접근하며, 계정에서 다른 Availability Zone과 함께 보이도록 구성된다.[2] 또한 AWS Global Network로 parent Region에 연결해 그 리전의 다수 서비스와 통합할 수 있다. 시설 안 inference가 가능하다는 사실과 관리·연동이 외부 연결 없이 완결된다는 주장은 다르다.

설치 설계에서 traffic을 네 부류로 나눈다.

1. 고객 애플리케이션에서 AI Factory data plane으로 가는 경로
2. console·API·IAM 등 관리 요청의 parent Region 경로
3. Region의 S3·DynamoDB·Aurora 등 명시적 서비스 통합 경로
4. monitoring·billing·support·update에 필요한 운영 경로

공식 FAQ는 data plane의 training과 inference가 고객이 Region 서비스 통합을 명시적으로 선택하지 않는 한 AI Factory perimeter 안에 남는다고 설명한다.[2] 그러나 acceptance에서는 문구를 그대로 신뢰하는 대신 정상·단절·부분 장애 상황의 flow log와 service behavior를 확인해야 한다. parent Region 회선 하나를 끊었을 때 기존 inference, 신규 배포, auto scaling, IAM 변경, console 조회, log 전달, support 진단이 각각 어떻게 되는지 시험한다.

## AI Factory 운영 권한은 AWS personnel에 있다

FAQ는 AI Factory infrastructure와 services를 운영할 권한이 AWS personnel에만 있다고 명시한다.[2] 고객이 시설을 소유해도 hypervisor나 서비스 host에 로그인해 직접 패치하는 모델과는 다르다. 이 경계는 보안을 단순화할 수 있지만 장애 대응 권한과 증거 접근을 제한할 수도 있다.

RACI를 최소 다음 행으로 작성한다.

| 사건 | 고객 시설팀 | 고객 cloud팀 | AWS |
|---|---|---|---|
| utility·UPS·냉각 장애 | 감지·복구 | workload 영향 판단 | service 상태·복구 협업 |
| accelerator·host 장애 | 물리 접근 지원 | 영향 확인 | 진단·교체·service 복구 |
| AWS service 배포 실패 | 정보 제공 | account 설정 확인 | platform rollback·수정 |
| IAM 오구성 | 시설 무관 | 정책 수정·승인 | service-side 지원 |
| parent Region 회선 장애 | 통신사·회선 확인 | routing 확인 | AWS network 구간 확인 |
| 보안 사건 | 출입·CCTV 증거 | account·application 조사 | managed infrastructure 조사 |

“fully managed”가 고객 책임 0을 의미하지는 않는다. 고객은 전력·공간·시설 통제, account와 tenant 허용, workload 설정을 책임지고 AWS는 관리형 인프라와 서비스를 운영한다. 경계가 만나는 incident는 양쪽 증거가 필요하다. 시설 BMS, 고객 network flow, CloudTrail·CloudWatch, AWS support timeline의 시계를 동기화해야 한다.

## 설치 뒤 service acceptance를 무엇으로 판정할까

장비가 켜지고 console에 보이는 것은 mechanical completion에 가깝다. production acceptance는 representative workload와 failure injection까지 포함해야 한다.

### 1. 물리·전력 인수

- 정상 load와 peak load에서 전력·열 측정
- 한 power feed, 한 cooling component 장애 시험
- UPS와 generator 전환 중 service 영향 기록
- rack·cable·asset inventory와 serial closure
- 출입 승인·작업 log·escort 절차 재현

### 2. 네트워크 인수

- 고객 network에서 AI Factory endpoint까지 latency·throughput 측정
- Direct Connect와 AWS Global Network 경로 확인
- parent Region 한 경로 장애와 failover 시험
- public internet을 거치지 않는다는 요구의 packet·route 증거
- 명시하지 않은 Region service로 egress가 없는지 flow log 검사

### 3. account·tenant 인수

AI Factories는 multi-account와 multi-tenant 환경을 지원한다고 FAQ가 설명한다.[2] 이 말이 tenant isolation의 자동 완성을 의미하지는 않는다. 허용 account·organization 목록, quota, network segmentation, encryption key, log visibility와 비용 배분을 tenant별로 시험한다. 한 tenant의 capacity burst가 다른 tenant의 SLO에 미치는 영향도 부하 시험에 포함한다.

### 4. 운영 인수

- CloudWatch alarm에서 고객·AWS 호출 체인까지 실제 page를 발생
- host·accelerator 장애 ticket의 acknowledgement와 status update 측정
- patch·firmware·service update의 사전 공지와 rollback 증거 확인
- credential·key rotation 중 workload continuity 검증
- capacity reservation이 실제 account에 보이고 사용 가능한지 확인

AWS는 Nitro의 zero-operator-access 설계가 AWS personnel의 Nitro host 로그인, instance memory, 암호화된 local·EBS data 접근을 막는다고 설명한다.[1][2] 이는 공급자 설계 주장이지 고객 application, log, network, support attachment 전체의 독립 감사 결과로 제시되지 않았다. acceptance에서 customer-managed key, IAM deny, audit event, support 절차를 실제로 확인해야 한다.

## 서비스별 SLA mapping을 어떻게 인수할까

공식 FAQ는 AI Factory에서 실행되는 AWS 서비스가 service-specific SLA의 적용을 받는다고 말한다.[2] “AI Factory 전체 99.99%” 같은 단일 숫자를 임의로 만들 수 없다. EC2, EBS, S3 Express, FSx, EKS, Bedrock, Direct Connect와 고객 시설의 SLA 또는 운영 목표를 workload dependency graph에 매핑해야 한다.

각 dependency에 다음을 붙인다.

- 적용되는 SLA 문서와 service configuration
- service credit 조건과 claim 절차
- 고객 시설 장애가 exclusion인지
- parent Region·network 장애의 책임 구간
- planned maintenance와 emergency update 통보
- RTO·RPO·capacity recovery 목표

서비스 credit은 업무 복구를 대신하지 않는다. 대표 inference application의 SLO는 end-to-end로 별도 정의하고, 어느 구성 요소가 실패해도 고객이 관측할 수 있는 health endpoint와 degraded mode를 둔다.

## 용량 확장과 accelerator 교체도 시설 프로젝트다

AWS는 고객과 장기 확장 요구를 계획하고, 새 EC2 instance와 accelerator generation을 추가할 수 있다고 설명한다. EC2 Capacity Reservations도 지원한다.[2] 그러나 “확장 가능”은 즉시 증설을 보장하지 않는다. power, cooling, floor space, network port, 공급망, change window가 모두 준비돼야 한다.

초기 계약에서 다음 질문에 답을 받아야 한다.

1. 최소 증설 단위와 주문 lead time은 얼마인가?
2. reserved capacity와 실제 설치 capacity의 관계는 무엇인가?
3. 세대가 다른 accelerator를 한 factory에서 어떻게 schedule하는가?
4. 교체 중 기존 workload는 이동·중단·재검증 중 무엇을 거치는가?
5. 퇴역 장비의 disk·firmware·asset 폐기 증거는 누가 제공하는가?
6. 추가 power·cooling 공사가 AWS 배치 시계를 다시 시작시키는가?

capacity acceptance는 catalog에 instance type이 보이는지로 끝내지 않는다. 목표 replica 수를 동시에 기동하고, 대표 model artifact를 load하고, agreed throughput을 지속하는지 시험한다. 공개 페이지의 petabit network, 수천 GPU, 수 exaflops, 수백 GB/s, 수백만 IOPS는 AWS가 제품군을 설명한 수치다.[1] 특정 고객 구성의 보장으로 옮기지 않는다.

## 맞춤 견적을 운영 단위로 해체한다

AI Factories 가격은 location, scale, accelerator, service, 기존 customer infrastructure에 따라 공동 assessment 뒤 맞춤 제공된다. 공개 list price나 최소 규모는 제시되지 않는다.[2] 일반 Bedrock token 가격으로 factory business case를 만들거나 on-demand cloud와 같은 pay-as-you-go라고 가정하면 안 된다. 견적서가 오기 전 비용은 `unknown`이며, 임의의 accelerator 단가나 token 단가로 메우지 않는다.

비용 원장은 다음 bucket을 계약 line item과 연결한다.

- 고객 시설의 전력·냉각·공간·통신과 시설 인력
- 전용 인프라와 capacity commitment, idle·reserved capacity
- 사용 AWS service의 실제 meter
- 설치·인증·변경·확장·철거 비용
- support, service-specific SLA와 spares 조건
- accelerator refresh와 계약 종료·data sanitization
- parent Region·Direct Connect 등 인접 서비스와 data transfer

재현 가능한 연간 추정식은 다음처럼 둔다.

```text
annual_TCO =
  facility_power_kWh × contracted_energy_rate
+ cooling_and_space_contract
+ network_circuits_and_parent_Region_transfer
+ dedicated_capacity_commitment
+ Σ(AWS_service_meter × quoted_rate)
+ install_change_refresh_amortization
+ customer_operator_hours × internal_hourly_cost
+ support_and_spares
+ exit_and_sanitization_reserve
+ unpriced_contract_items
```

`unpriced_contract_items`가 0이 아니면 하나의 확정 TCO로 승인하지 않고 범위를 표시한다. 후보 cloud 경로와 비교할 때도 같은 workload arrival rate, availability target, retention, operator 범위를 사용한다. dedicated capacity의 idle time과 burst 거절 비용을 빼면 on-prem 경로가 유리해 보이는 착시가 생긴다.

S3 Express가 S3 Standard보다 최대 10배 빠르고 request cost가 최대 80% 낮다는 설명도 해당 storage class의 공급자 주장이다.[2] factory 전체 성능이나 비용 절감률이 아니다. workload-visible 성능은 queue time, first-token latency, sustained throughput, failed allocation, recovery time으로 측정한다. 시설 내 data path가 짧아질 수 있어도 parent Region control path와 capacity saturation이 운영 시간을 늘릴 수 있으므로 둘을 별도 SLI로 남긴다.

## 이전과 철수도 시설 변경으로 설계한다

편의성은 AWS가 accelerator·network·compute·storage와 서비스 운영을 맡는 데 있지만, prerequisite는 가볍지 않다. 준비된 space·power·cooling, parent Region 연결, account·tenant topology, 고객/AWS incident RACI, capacity commitment가 모두 선행한다. 기존 Region workload를 옮길 때는 model artifact와 application traffic만 이동하는 것이 아니라 IAM, key, log, quota, deployment pipeline, support escalation을 새 경계에 맞춰야 한다.

migration은 대표 workload의 shadow traffic, tenant별 단계 전환, 기존 Region capacity 유지 순으로 진행한다. rollback 가능 기간에는 DNS·routing과 deployment artifact를 이전 경로로 되돌릴 수 있어야 하며, factory에서만 생성된 state와 log를 어떻게 reconcile할지 정한다. 계약 종료나 철수에는 장비 반출, 저장 매체 sanitization, 잔여 log·backup, 회선 해지, reserved capacity와 시설 복구 책임이 따른다. 공개 자료에는 이 기간과 비용이 없다. 견적과 계약에서 확인하지 못하면 알려지지 않은 migration liability로 남긴다.

## Go-live 전에 실행할 30일 운영 검증

설치 직후 하루의 smoke test보다 최소 한 운영 주기를 둔다. 예를 들어 30일 안정화 기간에 다음을 관찰한다.

- 시간대별 전력·냉각 headroom
- inference latency와 error rate의 p50·p95·p99
- accelerator allocation failure와 queue time
- parent Region 연결 지연·packet loss
- alarm부터 acknowledgement·mitigation까지의 시간
- patch·configuration change의 성공률과 rollback
- account·tenant별 quota·비용·noisy-neighbor 지표

이는 고객 acceptance 설계에 쓰는 30일 예시이며 AWS 보장 기준으로 해석할 수 없다. 계약에는 기간, 표본, 허용 실패 수, 재시험 조건, conditional acceptance와 최종 acceptance의 차이를 명시한다. 측정하지 않은 결과를 성공으로 기록하지 않는다.

## 인수 체크리스트

### handover 전

- [ ] `site ready`의 수치 기준과 서명 주체가 정해졌다.
- [ ] 초기·확장 power, cooling, rack, floor load가 승인됐다.
- [ ] 반입 동선·asset custody·출입 절차를 시험했다.
- [ ] parent Region, Direct Connect, demarcation을 도면에 표시했다.
- [ ] 고객 선행 작업을 제외한 뒤 3~6개월 estimate를 일정에 반영했다.

### 설치·통합

- [ ] mechanical completion과 service acceptance를 구분했다.
- [ ] account·organization allowlist와 tenant isolation을 검증했다.
- [ ] 정상·단절·부분 장애의 control/data path를 관측했다.
- [ ] monitoring·billing·support traffic을 문서화했다.
- [ ] AWS-only 운영 경계와 고객 시설 책임을 RACI로 확정했다.

### production 인수

- [ ] representative workload로 capacity와 latency를 측정했다.
- [ ] 전력·냉각·회선·host 장애 시험을 실행했다.
- [ ] service별 SLA와 application SLO를 매핑했다.
- [ ] 30일 안정화 지표와 재시험 규칙을 승인했다.
- [ ] 증설·refresh·종료·data sanitization 절차가 있다.

## AI Factory 계약을 진행할 조직과 기다릴 조직

AI Factories의 도입 난점은 frontier model 선택보다 고객 시설을 AWS 운영 환경으로 바꾸는 인수 계약에 있다. 공식 3~6개월은 준비된 데이터센터를 AWS에 넘긴 뒤의 대략적인 배치 기간이며, 부지·전력·냉각·회선 준비를 포함한 end-to-end 납기 보장이 아니다.

현재 공개 정보만으로 일반 기업이 곧바로 production을 채택하기에는 가격, 최소 규모, 국가별 모델 availability, 증설·철수 조건이 부족하다. **전용 capacity와 시설 내 data plane이 규제·주권·대규모 지속 사용의 필수 조건이고, 이미 적합한 시설과 24×7 운영 조직을 가진 고객만 assessment와 계약 pilot로 진행**하는 편이 맞다. 단순히 Bedrock API를 가까이 두려는 조직, utilization이 불확실한 조직, 공개 단가가 필요한 조직은 기다리거나 Region 서비스를 유지한다.

pilot에서 production acceptance로 넘어가는 exit criterion은 합의한 30일 동안 representative workload의 latency·throughput·allocation failure가 application SLO를 만족하고, power feed·cooling·parent Region 회선·host 장애 시험에서 RTO/RPO를 지키며, tenant별 quota·비용 귀속과 AWS/customer escalation 시간이 계약값 안에 있고, 연간 TCO의 `unpriced_contract_items`가 해소되는 것이다. 실패하면 기존 Region capacity로 traffic을 되돌리고 시설 인수는 conditional 상태로 남긴다. 이 기준과 철수 책임이 계약에 없으면 모델 성능과 관계없이 `wait`가 제품별 결론이다.

## Sources
[1] https://aws.amazon.com/about-aws/global-infrastructure/ai-factories/
[2] https://aws.amazon.com/about-aws/global-infrastructure/ai-factories/faqs/
[3] https://aws.amazon.com/about-aws/whats-new/2026/12/ai-factories-frontiermodels-on-premises/
