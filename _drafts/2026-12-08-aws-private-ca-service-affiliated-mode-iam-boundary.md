---
title: "AWS Private CA 서비스 제휴 모드 GA: 범용 발급 권한을 없애고 IAM 워크로드 인증서만 남기기"
date: 2026-12-08 06:45:00 +09:00
categories: ["보안"]
description: "AWS Private CA의 service-affiliated 운영 모드 GA와 IAM for agents and workloads preview를 분리하고, 변경 불가능한 제휴와 멀티리전 복제 책임을 살펴본다."
featured_image: https://picsum.photos/seed/aws-private-ca-service-affiliated-mode-iam-boundary/1600/900
tags: [AWS Private CA, IAM, X.509, 워크로드 아이덴티티, PKI, mTLS]
---

![해 질 무렵 나뭇가지가 터널처럼 이어진 길 끝에 집이 보인다](https://picsum.photos/seed/aws-private-ca-service-affiliated-mode-iam-boundary/1600/900)

AWS Private CA에 service-affiliated 운영 모드가 정식 출시됐다. 이 모드로 만든 CA는 계정 안에 고객이 소유하지만, 제휴된 단일 AWS 서비스만 연결된 리소스를 위해 인증서를 요청할 수 있다. 출시 시점의 유일한 제휴 대상은 **preview인 AWS IAM for agents and workloads**다.[1] 따라서 Private CA 모드는 GA이지만 이를 처음 사용하는 IAM 통합의 lifecycle은 preview로 유지된다.

## 생성 시점의 제휴가 발급 surface를 제한한다

기존에는 AWS 서비스가 고객 CA에서 인증서를 발급하도록 넓은 권한을 주고 certificate template 등으로 제한하는 방식이 필요했다. 구성 실수는 고객 책임이었다. Service-affiliated CA는 발급 서비스를 CA 생성 시점에 불변 값으로 지정한다. AWS가 그 서비스에 필요한 설정과 허용 certificate 유형을 강제하고, 연결된 resource를 위한 end-entity certificate만 서비스가 요청한다.[1]

`SERVICE_AFFILIATED` usage mode와 service affiliation은 생성 뒤 변경할 수 없다. 다른 서비스로 전환하거나 general-purpose CA로 바꾸는 in-place migration은 없다.[2] 이 불변성은 제한을 강하게 만드는 장점이지만, 잘못 만든 CA를 수정하는 대신 새 CA와 trust migration을 설계해야 한다는 뜻이기도 하다.

출시 affiliation code는 `IAM_WORKLOAD_IDENTITY`다. 현재 발표 범위는 IAM 한 종류의 affiliation이다. 향후 affiliation이 추가될 수 있어도 현재 지원 계약은 IAM 한 종류로 읽어야 한다.

## 누가 인증서를 발급하는가

IAM affiliation CA는 workload identity provider의 X.509 outbound signer로 연결된다. Workload는 AWS STS 경로를 통해 짧은 수명의 X.509 certificate를 받는다.[3] CA owner가 일반 `IssueCertificate` API로 임의 subject의 end-entity certificate를 뽑는 범용 CA가 아니다. 연결된 IAM workload identity만을 위한 제한 CA다. 문서상 owner가 할 수 있는 발급은 root CA 활성화를 위한 self-signed CA certificate처럼 제한된 operation이다.[2]

이 경계가 code-signing과 document-signing을 막는다. IAM workload identity용 CA에서 다른 목적 certificate를 발급할 수 없으므로, broad policy를 좁게 유지하는 운영 노력보다 구조적인 제한이 강하다. 하지만 “secure by construction”은 침해 감소율을 뜻하지 않으며 AWS가 설명한 설계 특성으로 범위가 한정된다. Affiliated service, STS, workload attestation, trust bundle, application mTLS 설정은 각 계층에서 계속 검증해야 한다.

CloudTrail에는 서비스가 고객을 대신해 발급한 certificate가 기록된다.[1] 감사에서는 CA ARN, workload identity provider, STS request, certificate serial, subject, region, validity를 연결해야 한다. 발급 기록이 있어도 workload가 올바른 peer에 연결했는지, peer가 trust bundle과 name constraint를 정확히 검사했는지는 application evidence가 필요하다.

## GA와 preview를 한 상태로 접지 않기

출시 상태는 두 축이다.

| 축 | 상태 | 의미 |
|---|---|---|
| Private CA service-affiliated mode | GA | 변경 불가능한 service affiliation과 제한된 CA operation 제공 |
| IAM for agents and workloads | Preview | workload identity provider와 STS 기반 X.509 발급 통합은 변경 가능 |

GA 모드를 사용한다고 preview IAM API와 workload behavior가 GA 지원을 얻지는 않는다. 반대로 IAM 통합이 preview라고 해서 Private CA 운영 모드 자체를 preview라고 쓰는 것도 틀리다. Change review, support escalation, rollback 계획에서 두 상태를 별도 dependency로 기록해야 한다.

Production PKI에 넣을 때는 IAM preview가 바뀌거나 종료될 경우의 퇴로를 준비한다. 기존 certificate의 짧은 수명, trust bundle 전환, application restart, issuer rotation을 고려해 이전 경로로 돌아갈 수 있어야 한다. CA mode 자체는 바꿀 수 없으므로 폐기와 신규 CA 생성 절차가 핵심이다.

## 리전마다 ACTIVE replica를 준비한다

IAM workload identity integration은 primary CA를 `us-east-1`에 만들고 workload가 실행되는 각 리전에 replica를 생성하는 topology를 사용한다. 각 replica는 primary의 ID, key material, CA certificate를 공유한다.[3] “모든 상용 리전에서 사용할 수 있다”는 말은 replica가 자동으로 생긴다는 뜻이 아니다. Replica 생성과 ACTIVE 상태 확인은 고객 배포 절차가 맡는다.

Certificate issuance는 workload가 실행되는 리전에서 이뤄진다. 해당 리전에 ACTIVE replica가 없으면 STS가 X.509 certificate를 발급하지 않는다. 새 리전에 workload를 배포할 때 compute deployment만 성공하고 certificate path가 빠지는 상황을 막으려면 replica readiness를 release gate에 넣어야 한다.

운영 원장은 다음 상태를 단계별로 기록하면 좋다.

- primary CA 존재 및 active
- target region replica 생성 중
- replica active
- workload identity provider와 signer association 완료
- STS 발급 성공
- application mTLS handshake 성공

이 상태는 내부 운영 제안이며 AWS API의 여러 API 상태를 묶은 내부 운영 모델이다. 단지 “CA가 active”와 “해당 리전 workload가 certificate를 받을 수 있음”을 구분하기 위한 것이다.

## Root와 subordinate 선택

고객은 service-affiliated CA를 root CA로 운영하거나 기존 root of trust 아래 subordinate CA로 둘 수 있다.[1] Root는 단순하지만 trust anchor 확산과 폐기 영향이 크다. Subordinate는 기존 enterprise PKI에 연결할 수 있지만 상위 CA의 policy, path length, name constraint, renewal 절차를 맞춰야 한다.

어느 쪽이든 affiliation이 application authorization을 대체하지 않는다. Certificate subject가 workload identity를 나타내도 server는 허용 issuer, subject pattern, audience 또는 service-specific attribute를 검사해야 한다. 동일 trust domain 안의 모든 workload가 서로 접근 가능하게 만들면 identity 발급을 좁힌 효과가 authorization에서 사라진다.

Certificate가 짧은 수명이라는 점도 rotation 실패를 자동 해결하지 않는다. Workload가 갱신 전에 새 certificate를 받아 connection pool과 TLS context에 반영하는지, 오래 열린 connection이 만료 후에도 지속되는지, clock skew가 있는지 검사해야 한다.

## Short-lived certificate 모드와 다르다

Private CA에는 general-purpose, short-lived certificate, service-affiliated 세 모드가 있다.[4] Short-lived certificate 모드는 최대 7일 certificate만 발급하는 범용 final CA 성격이다. Service-affiliated mode는 certificate validity만 줄이는 것이 아니라 **어떤 AWS 서비스가 어떤 resource를 위해 발급할 수 있는지**를 고정한다.

따라서 “짧은 certificate가 필요하니 service-affiliated mode를 쓴다”는 선택은 충분하지 않다. 범용 application certificate가 필요하면 short-lived mode가 후보일 수 있고, IAM workload identity만 발급하려면 service affiliation이 맞다. 가격과 revocation 특성도 모드마다 다르므로 목적을 먼저 고정해야 한다.

또 ACM이 short-lived mode private CA에서 certificate를 발급하지 못한다는 문서 제한을 service-affiliated IAM 경로와 혼동하지 않는다.[4] 서로 다른 mode의 operation matrix를 한 표로 검토해야 한다.

## 삭제 방지와 장애 영향

Service affiliation은 resource association이 있는 동안 CA 삭제를 막아 accidental outage를 줄인다.[1] 그러나 deletion protection이 모든 장애를 막지는 않는다. Key policy, IAM permission, replica 상태, STS availability, workload configuration, trust bundle drift가 발급 또는 handshake를 깨뜨릴 수 있다.

CA를 폐기하려면 association 제거, 새 signer 전환, certificate drain, trust bundle 전환 순서를 설계한다. 짧은 certificate가 모두 만료되기 전에 old issuer를 trust store에서 제거하면 실행 중 workload가 끊길 수 있다. 반대로 old issuer를 너무 오래 남기면 폐기 목적이 약해진다.

Emergency response에는 다음 시간을 측정한다.

1. 의심 workload identity 비활성화 시간
2. 새 CA 또는 provider association 준비 시간
3. target region replica가 ACTIVE가 되는 시간
4. workload certificate rotation 시간
5. old trust 제거 전 drain 기간

공개 발표에는 이 시간의 SLA나 보안 개선 수치가 없다. 조직 환경에서 측정해야 할 runbook 지표다.

## 권한과 감사 경계

CA owner, IAM workload identity administrator, workload deployer, application trust administrator를 한 역할로 몰지 않는 편이 좋다. Owner는 CA lifecycle을, IAM administrator는 provider와 signer association을, deployer는 workload identity binding을, application team은 peer authorization을 책임진다.

CloudTrail 발급 event만 보면 “누가 API를 호출했는가”와 “어떤 workload가 certificate를 최종 사용했는가” 사이가 비어 있을 수 있다. STS request와 workload platform attestation, application connection log를 correlation ID 또는 subject로 연결한다. Private key가 workload 안에서 어떻게 보관되고 갱신되는지도 별도 확인한다.

Certificate transparency 같은 공개 log가 private PKI 발급을 자동으로 감시해 주는 것으로 가정하지 않는다. CloudTrail 보존, immutable archive, 경보를 조직이 구성해야 한다. 발급량 급증, 예상 밖 region, 미승인 provider association을 탐지 규칙으로 만들 수 있다.

## 리전 배포 체크리스트

새 workload region을 열 때 다음 순서가 합리적이다.

- `us-east-1` primary CA와 affiliation code를 확인한다.
- target region에 replica를 만들고 ACTIVE 상태를 기다린다.
- IAM workload identity provider에 X.509 outbound signer를 연결한다.
- 최소 권한 workload로 STS certificate 발급을 확인한다.
- certificate chain, subject, validity, issuer를 검증한다.
- 예상 peer와 mTLS positive test를 수행한다.
- 잘못된 issuer, subject, 만료 certificate의 negative test를 수행한다.
- CloudTrail 발급 record와 application handshake log를 연결한다.
- replica가 없거나 inactive일 때 배포가 중단되는지 확인한다.

이 목록은 실행 완료 결과와 구별되는 제안 검증 절차다.

## 비용과 가용성 해석

Service-affiliated mode는 AWS Private CA가 제공되는 모든 상용 리전에서 IAM과 함께 사용할 수 있다고 발표됐다.[1] 그러나 primary topology는 `us-east-1`이고 workload region마다 replica가 필요하다. 공식 가격은 service-affiliated CA 하나당 월 $20이고, service-affiliated certificate는 발급 장수가 아니라 certificate validity-hour당 $0.001233이다. Primary와 각 replica는 각각 CA 월 비용에 포함되며 이 mode에는 무료 평가판이 없다.[5] 재현 가능한 월 공식 비용은 `(primary CA months + replica CA months) × $20 + issued certificate validity-hours × $0.001233`이다. CloudTrail·로그 archive·storage·전송과 rotation·장애훈련 인건비는 이 공식 meter에 포함된 것으로 간주하지 않고 인접 비용으로 별도 더한다. 즉 전체 월 추정식은 `(primary+replica CA months × $20) + issued validity-hours × $0.001233 + adjacent logs/storage/labor`다. “GA이므로 자동 멀티리전”, “short-lived이므로 무료”, “certificate 장수만 세면 된다”고 추론할 근거는 없다.

Preview IAM 통합의 quota, 지원 compute, certificate validity, API 변경 가능성을 최신 계약에서 확인한다. 특히 특정 workload platform의 identity attestation을 쓰는 경우 platform availability가 Private CA 리전보다 좁을 수 있다. Private CA의 상용 리전 목록이 application end-to-end 가용성을 보장하지 않는다. 공개 자료에는 certificate 발급 p95, replica ACTIVE 전환 시간, rotation 성공률의 SLA가 없다. 이 값들은 실제 workload 리전에서 측정하고 기존 credential broker의 발급·회전 시간과 비교해야 한다.

## 결론: 발급 권한을 구성에서 구조로 옮긴다

Service-affiliated mode는 certificate 수명보다 발급 주체와 대상을 구조적으로 제한한다. 고객이 broad `IssueCertificate` 권한과 template 조합을 잘 유지하기를 기대하는 대신, CA가 단일 AWS 서비스와 연결 resource에만 발급되도록 불변 affiliation을 만든다. General-purpose CA의 유연성을 포기하고 발급 surface를 좁히는 선택이다.

다만 현재 affiliation은 IAM for agents and workloads 하나이고 그 통합은 preview다. Primary CA와 region replica 배포도 고객 책임이다. 범용 `IssueCertificate` 권한 제거가 필요하고 새 CA·trust migration을 감당할 수 있는 팀은 한 비프로덕션 리전에서 pilot할 수 있다. ACTIVE replica 준비, STS 발급, mTLS handshake, 자동 rotation을 모두 통과하고 p95 발급 시간이 workload 시작 SLO 이내이며 월 CA·replica·발급 총비용이 기존 PKI 운영 예산 이하일 때만 리전을 늘린다. Preview API 변경을 흡수할 인력이 없거나 replica 없는 리전에서 배포를 막을 gate가 없다면 IAM 통합의 GA를 기다린다. 정확한 운영 문장은 “Private CA mode는 GA이며 IAM workload identity용 제한된 발급 경로를 제공하지만, IAM 통합은 preview이고 target region replica·application authorization·trust rotation은 별도로 검증해야 한다”가 된다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/private-ca-service-affiliated-mode/
[2] https://docs.aws.amazon.com/privateca/latest/userguide/service-affiliated-cas.html
[3] https://docs.aws.amazon.com/privateca/latest/userguide/PcaWorkloadIdentity.html
[4] https://docs.aws.amazon.com/privateca/latest/userguide/ca-usage-mode.html
[5] https://aws.amazon.com/private-ca/pricing/
