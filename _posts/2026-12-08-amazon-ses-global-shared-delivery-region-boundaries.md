---
title: 'Amazon SES Global Shared Delivery: 발송 IP 리전과 이메일 처리 리전은 다르다'
date: 2026-12-08 05:50:00 +09:00
categories: ["클라우드"]
description: 'SES Global Shared Delivery의 글로벌 shared IP 선택과 메시지 처리·로그 리전을 분리하고, 설정 집합 canary와 규제 증거를 설계한다.'
featured_image: 'https://picsum.photos/seed/amazon-ses-global-shared-delivery-region-boundaries/1600/900'
tags: [amazon-ses, email, deliverability, shared-ip, aws-regions, compliance]
---

![흐린 하늘 아래 바위 해안에 선 등대를 흑백으로 촬영한 모습](https://picsum.photos/seed/amazon-ses-global-shared-delivery-region-boundaries/1600/900)

Amazon SES Global Shared Delivery는 shared IP로 보내는 메일마다 우선 발송 요청 리전의 IP를 선호하되, SES가 deliverability에 유리하다고 판단하면 같은 AWS partition의 다른 리전에 있는 warmed shared IP를 선택할 수 있게 한다. 여기서 가장 중요한 문장은 다음이다. **메일을 인터넷으로 내보내는 IP의 리전과 SES가 메시지를 받아 처리하고 로그를 남기는 리전은 다를 수 있다.** AWS는 alternate IP를 써도 acceptance, processing, logging은 고객이 전송한 리전에 남는다고 명시한다.[1]

이 구분을 놓치면 두 방향으로 잘못 판단한다. 보안팀은 “다른 리전 IP가 보였으니 메시지 데이터도 그 리전에서 처리됐다”고 오해할 수 있고, deliverability팀은 “global이니 application failover도 된다”고 오해할 수 있다. 이 기능의 제어 대상은 shared pool의 per-message egress IP 선택이다. multi-Region endpoint failover와 SES Global Endpoints는 범위 밖이다.

## 세 가지 리전을 따로 기록한다

한 통의 메일에는 최소 세 지리가 관여한다.

1. **Sending Region:** 애플리케이션이 SES API 또는 SMTP endpoint로 메시지를 제출한 리전이다.
2. **Shared sending IP Region:** SES가 실제 SMTP 전달에 사용한 shared IP가 속한 리전이다.
3. **Recipient infrastructure geography:** Gmail, Yahoo, Outlook 등 mailbox provider가 수신을 처리하는 위치다.

Global Shared Delivery가 바꾸는 것은 두 번째다. 첫 번째의 acceptance·processing·logging 리전을 옮기는 기능과는 다르다.[1] 세 번째는 AWS가 통제하는 데이터 거주지 경계로 작동하지 않는다. 컴플라이언스 문서에는 “sending IP geography”와 “message processing region”을 별도 필드로 써야 한다.

예를 들어 애플리케이션이 `eu-west-1`의 SES endpoint로 보내고 SES가 같은 partition의 다른 리전 warmed IP를 선택했다고 하자. 수신 서버가 관찰하는 source IP의 위치 정보는 달라질 수 있지만, AWS 설명상 SES의 메시지 acceptance·processing·logging은 `eu-west-1`에 남는다. 반대로 IP가 현지 리전이라는 사실만으로 recipient provider까지 모든 데이터가 그 국가 안에 남는다고 보장할 수 없다.

## SES 기본값은 account×Region inventory로 확인한다

Global Shared Delivery는 2026년 11월 19일 이후 특정 리전에서 SES를 처음 사용하기 시작한 계정에 기본 활성화된다. 그보다 우선 사용한 계정은 직접 활성화하기 전까지 꺼져 있다.[2] 같은 AWS account라도 리전마다 시작 시점과 설정이 다를 수 있다는 뜻이다.

따라서 조직 inventory를 `account_id` 하나로 만들면 부족하다. 다음 tuple로 읽어야 한다.

```text
(account_id, partition, sending_region, account_delivery_mode,
 configuration_set, effective_shared_pool_mode)
```

출시 공지는 2026년 12월 2일이지만 기본값 경계일은 11월 19일이다.[1] 공지일 전후로 account를 나누면 실제 상태를 잘못 추정한다. console의 표시나 `GetAccount` 응답을 리전별로 읽어 현재값을 증거로 남긴다.

신규 리전 enablement runbook에도 이 read-back을 넣는다. sandbox·production 계정의 생성일이 같아도 해당 리전에서 SES를 처음 사용한 시점은 다를 수 있다. “새 계정은 global, 기존 계정은 regional”이라는 축약도 부정확하다.

## account 기본값과 configuration set override

account-level mode는 `PutAccountDeliveryAttributes`에서 `GLOBAL` 또는 `REGIONAL`로 설정한다. `GLOBAL`이면 sending Region을 우선 사용하고 deliverability 개선이 예상될 때 같은 partition의 다른 리전 shared IP도 사용할 수 있다. `REGIONAL`이면 sending Region의 shared IP만 사용한다.[3][4]

configuration set의 `DeliveryOptions.SharedPoolDeliveryMode`는 세 값을 지원한다.

- `GLOBAL`: configuration set traffic에 global shared pool 정책을 적용한다.
- `REGIONAL`: 해당 traffic은 sending Region shared IP로 제한한다.
- `ACCOUNT`: 리전의 account-level 설정을 따른다.

configuration set 값은 account 설정을 override하며, 값을 생략하면 account mode를 사용한다.[3] 이 계층 덕분에 전체 트래픽을 한 번에 바꾸지 않고 tenant·campaign·transactional stream별 canary를 운영할 수 있다. 반대로 설정이 여러 곳에 흩어져 effective mode를 착각하기 쉽다.

변경 원장에는 요청값뿐 아니라 적용 후 read-back과 configuration set 목록을 함께 보관한다. IaC가 account mode를 `GLOBAL`로 바꿨더라도 중요한 configuration set이 `REGIONAL`로 명시돼 있으면 실제 traffic은 변하지 않는다. 반대로 account를 regional로 되돌려도 configuration set의 명시적 `GLOBAL`은 계속 alternate IP를 사용할 수 있다.

## 이 기능은 dedicated IP에 적용되지 않는다

문서의 `SharedPoolDeliveryMode`는 shared IP address에서 보내는 이메일을 대상으로 한다. `DeliveryOptions`의 `SendingPoolName`은 dedicated IP pool을 지정하는 별도 필드다.[3] dedicated sender의 warming·pool 선택·managed dedicated IP 정책을 Global Shared Delivery와 섞으면 안 된다.

migration inventory에서 identity나 configuration set 이름만 보지 말고 실제 sending pool을 확인한다. shared traffic과 dedicated traffic이 같은 domain·configuration set 체계에 섞여 있을 수 있다. global mode를 켰는데 지표가 변하지 않는 이유가 dedicated pool 사용일 수도 있다.

또한 같은 partition이라는 제한을 기록해야 한다. API 문서는 `GLOBAL`이 다른 AWS Region의 shared IP를 사용하더라도 같은 AWS partition 안에서 선택한다고 설명한다.[3] 상용 partition의 정책을 GovCloud나 China partition으로 확장해 해석하지 않는다. 출시 범위도 SES가 제공되는 모든 상용 AWS 리전이다.[1]

## SES deliverability 개선을 canary로 어떻게 판정할까

AWS는 warmed IP와 established sending history를 활용해 inbox placement와 deliverability를 개선할 수 있다고 설명한다.[1][2] 하지만 uplift 비율, mailbox provider별 표본, traffic mix, confidence interval은 공개하지 않았다. mailbox provider가 최종 acceptance와 spam placement를 결정하므로 기능 활성화가 inbox 도착을 보장하지 않는다.

독립 평가 없이 “전달률이 오른다”고 승인 문서에 쓰지 않는다. controlled canary를 설계한다.

| cohort | mode | 목적 |
|---|---|---|
| control | `REGIONAL` | 기존 shared pool 기준선 |
| treatment | `GLOBAL` | alternate warmed IP 선택 효과 |
| fallback | `ACCOUNT` | account 기본값 변화 감지 |

cohort는 동일한 domain reputation, content class, recipient mix, send time, volume을 가능한 한 맞춘다. transaction mail과 marketing mail을 한 지표로 섞지 않는다. 관측치는 delivery event, hard·soft bounce, complaint, mailbox provider별 inbox placement test, latency를 포함한다. 단순 `250 OK`는 inbox placement가 아니다.

결과를 해석할 때도 selection bias를 고려한다. SES가 deliverability 개선을 예상할 때만 alternate IP를 고를 수 있으므로 “global mode의 모든 메일이 다른 리전에서 나갔다”고 가정할 수 없다. 실제 egress IP를 수집하지 못한 상태에서 cohort 평균만으로 리전별 결과를 단정하지 않는다.

## 컴플라이언스 증거를 두 층으로 만든다

보안·개인정보 검토에서 중요한 것은 정책 설명과 실제 account 상태다.

### 정책 층

- alternate shared IP는 같은 partition의 다른 리전에서 선택될 수 있다.
- message acceptance·processing·logging은 sending Region에 남는다.
- 기능은 shared pool delivery에만 적용된다.
- 상용 SES 리전에서 제공된다.

### 실행 층

- 애플리케이션이 호출한 endpoint와 signing Region
- account와 configuration set의 effective mode
- 사용한 shared 또는 dedicated pool
- SES event publishing과 log destination
- 수신자가 관찰한 source IP와 timestamp
- 설정 변경 CloudTrail event와 승인 ticket

정책 층만 있으면 우리 계정이 실제로 어떤 mode였는지 증명할 수 없고, 실행 층의 외부 IP만 있으면 메시지 처리 위치를 오판할 수 있다. 두 층을 같은 message/campaign ID와 change record로 연결한다.

“IP 지리정보” 자체도 완벽한 권위로 삼을 수 없다. third-party geolocation DB가 오래됐거나 network ownership과 physical location을 다르게 표시할 수 있다. compliance 결론에는 AWS의 처리 리전 계약, endpoint·configuration 증거와 필요한 계약 문구를 사용한다. IP lookup 하나로 판정하지 않는다.

## regional 명시가 필요한 workload

다음과 같은 경우에는 configuration set을 명시적 `REGIONAL`로 두는 것이 단순하다.

- 고객 allowlist가 source IP의 리전 또는 명시 범위를 요구한다.
- 규제·계약 문서가 outbound network geography까지 제한한다.
- 수신 파트너가 지역별 IP reputation 정책을 운영한다.
- canary 결과 global mode의 이점이 검증되지 않았다.
- incident 분석에서 egress 리전 변동을 허용하기 어렵다.

반대로 mailbox provider가 다양한 global recipient이고 shared IP reputation의 초기 cold start가 문제라면 `GLOBAL` canary를 검토할 수 있다. 결정 근거는 workload의 recipient·규제·관측 가능성이다. “global이 최신 기본값”이라는 사실만으로 선택하지 않는다.

configuration set은 좋은 blast-radius 경계다. tenant 또는 mail class별로 mode를 나누고, 문제가 생기면 account 전체를 바꾸지 않고 해당 set을 `REGIONAL`로 되돌린다. rollback 전에 변경 전 account mode와 override를 저장해야 `ACCOUNT`로 복귀했을 때 예상치 못한 global 상태로 가지 않는다.

## 배포 절차

### 1. inventory

모든 commercial sending Region에서 account mode, configuration set override, shared/dedicated pool을 수집한다. 11월 19일 이후 시작 여부를 추정값으로 쓰지 말고 현재 설정을 읽는다.

### 2. canary 구분

대표 traffic의 작은 비율을 전용 configuration set으로 보내고 `GLOBAL`을 명시한다. control은 동일 리전에서 `REGIONAL`로 유지한다. 두 cohort가 같은 suppression·DKIM·content policy를 쓰는지 확인한다.

### 3. 관측

SES delivery·bounce·complaint event와 mailbox provider별 결과를 비교한다. source IP가 달라졌는지, 처리·로그 resource가 여전히 sending Region에 있는지 evidence를 모은다. 기능을 실행하지 않았다면 전달률 향상 결과를 쓰지 않는다.

### 4. 승인과 확대

최소 표본과 관찰 기간을 사전에 정한다. uplift뿐 아니라 complaint, blocklist, latency, compliance deviation을 함께 gate로 둔다. 통과한 mail class만 비율을 늘린다.

### 5. rollback

configuration set을 `REGIONAL`로 바꾸고 read-back한다. 변경 직전 queue에 있던 message와 이후 message를 구분한다. DNS·DKIM 변경이 필요한 rollback이 아니므로 deliverability incident에서 빠르게 실행할 수 있지만, application이 올바른 configuration set을 계속 보내는지도 확인한다.

## 추가 기능 요금 0과 전환 비용은 다르다

출시 공지는 Global Shared Delivery 기능에 추가 charge가 없다고 설명한다.[1] 이것이 SES message 전송, data transfer, Virtual Deliverability Manager, event destination, logging, 분석 도구의 전면 무료를 의미하지는 않는다. 공식 자료는 이 기능 때문에 별도의 cross-Region IP 선택 요금이 붙는다고 밝히지 않지만, 인접 서비스와 고객 운영비의 단가는 각 계정·리전 구성에서 확인해야 한다.

canary 월 추정식은 다음처럼 재현한다.

```text
monthly_canary_cost =
  sent_messages × SES_message_rate
+ message_payload_GB × applicable_transfer_rate
+ deliverability_monitoring_units × monitoring_rate
+ event_and_log_ingest_GB × observability_rate
+ retained_log_GB_month × storage_rate
+ operator_hours × internal_hourly_cost
+ Global_Shared_Delivery_feature_charge(0 during stated launch terms)
```

전환 prerequisite는 shared-pool traffic 식별, account×Region 상태 read-back, configuration set 분리, event publishing, mailbox-provider별 placement evidence다. 기존 application이 configuration set을 전달하지 않으면 canary 격리가 되지 않는다. dedicated IP traffic은 전환 대상에서 제외한다.

migration 부담은 작지만 0은 아니다. 기존 `ACCOUNT` 동작을 snapshot하고, control은 `REGIONAL`, treatment는 `GLOBAL`로 명시한 뒤 mail class별로 이동한다. rollback은 treatment set을 `REGIONAL`로 바꾸고 read-back하는 방식이지만, 변경 직전 queue의 message는 이전 정책으로 나갈 수 있으므로 전환 timestamp와 message ID를 함께 보존한다. recipient allowlist 변경, compliance review, monitoring 구축, incident 조사는 운영 비용이다. deliverability 개선이 확인되지 않으면 기본값 통일만을 위해 변경할 이유가 약하다.

## 검증 체크리스트

### 상태

- [ ] account×Region별 현재 mode를 API로 읽었다.
- [ ] configuration set의 `GLOBAL`·`REGIONAL`·`ACCOUNT` override를 수집했다.
- [ ] shared pool과 dedicated pool traffic을 구분했다.
- [ ] 2026-11-19를 기본값 경계로만 사용했다.
- [ ] 상용 partition 밖으로 범위를 확대하지 않았다.

### 데이터 경계

- [ ] sending Region과 shared sending IP Region을 별도 필드로 기록한다.
- [ ] processing·logging이 sending Region에 남는다는 정책 근거가 있다.
- [ ] endpoint, signing Region, event destination을 message ID와 연결했다.
- [ ] IP geolocation만으로 데이터 처리 리전을 판정하지 않는다.
- [ ] recipient provider의 처리 위치를 SES 경계로 오인하지 않는다.

### deliverability

- [ ] regional control과 global treatment를 같은 조건으로 비교한다.
- [ ] mailbox provider별 bounce·complaint·placement를 본다.
- [ ] AWS의 “improved deliverability”를 보장 수치로 쓰지 않는다.
- [ ] configuration set 단위 rollback을 실행해 봤다.
- [ ] 실행하지 않은 canary의 향상 결과를 보고하지 않는다.

## 어떤 발송 스트림을 GLOBAL로 승격할까

Global Shared Delivery는 SES endpoint나 message processing을 multi-Region으로 옮기는 기능이 아니다. shared-IP email의 egress IP를 per-message로 선택해 다른 리전의 warmed reputation을 활용한다. alternate IP를 사용해도 acceptance, processing, logging은 sending Region에 남는다.

제품별 판단은 **shared IP를 쓰며 global recipient가 많고 cold reputation 문제가 관측되는 mail class에는 configuration-set pilot**, source-IP geography가 계약에 묶이거나 partner allowlist가 엄격한 stream에는 `REGIONAL` 유지다. dedicated IP sender에는 채택 대상 기능이 아니다. current mode를 읽을 수 없거나 placement evidence를 수집할 수 없는 계정은 먼저 관측 prerequisite를 해결할 때까지 기다린다.

승격 exit criterion은 사전에 정한 관찰 기간과 표본에서 mailbox-provider별 inbox placement 또는 delivery 지표가 control 대비 조직의 최소 개선폭을 넘고, bounce·complaint·latency·blocklist가 각 guardrail을 넘지 않으며, processing/logging Region 증거와 compliance 승인이 유지되는 것이다. AWS는 최소 개선폭을 제공하지 않으므로 숫자는 조직이 기존 baseline과 사업 가치로 정한다. 기준을 못 넘으면 treatment configuration set을 `REGIONAL`로 되돌린다. 기능 추가 요금이 0이어도 개선이 없으면 `GLOBAL`을 채택하지 않는 것이 이 기능의 비용 기준이다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/amazon-ses-global-shared-delivery/
[2] https://docs.aws.amazon.com/ses/latest/dg/global-shared-delivery.html
[3] https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_DeliveryOptions.html
[4] https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_PutAccountDeliveryAttributes.html
