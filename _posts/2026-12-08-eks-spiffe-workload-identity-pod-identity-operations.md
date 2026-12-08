---
title: "EKS 에이전트에 SPIFFE 아이덴티티 붙이기: Pod Identity 배포와 단기 자격증명 운영"
date: "2026-12-08 08:25:00 +09:00"
categories: ["개발/인프라"]
description: "EKS Pod Identity association에 SPIFFE workload identity를 추가하고 attestation, SVID 수명, add-on·AMI, pod 재시작과 프리뷰 리전 경계를 검증한다."
featured_image: "https://picsum.photos/seed/eks-spiffe-workload-identity-pod-identity-operations/1600/900"
tags: [EKS, IAM, SPIFFE, PodIdentity, SVID, 워크로드아이덴티티]
---

![회색 외벽에 빨강·노랑·흰색 가로 줄무늬 패널이 반복된다](https://picsum.photos/seed/eks-spiffe-workload-identity-pod-identity-operations/1600/900)

Kubernetes의 service account와 IAM role을 연결했다고 해서 외부 API와 workload-to-workload 통신까지 같은 신원으로 설명할 수 있는 것은 아니다. IAM role은 AWS 안에서 무엇을 할 수 있는지 정하지만, 외부 시스템이 “어떤 workload가 이 요청을 보냈는가”를 확인할 공통 이름은 별도로 필요하다. Amazon EKS의 IAM agent and workload identity 프리뷰는 기존 EKS Pod Identity association에 검증 가능한 SPIFFE ID를 추가한다.

AWS는 이 기능을 2026년 12월 1일 프리뷰로 발표했다. EKS가 pod를 검증한 뒤 IAM이 SPIFFE 호환 identity를 발급하며, workload는 자동 갱신되는 단기 JWT와 X.509 certificate를 받을 수 있다. AWS 호출, workload 상호 인증, 외부 API 인증을 장기 secret 없이 연결하는 것이 목표다. 하지만 이 기능은 기존 IAM role을 대체하는 대신 기존 역할과 함께 작동하며, 기본 설정만으로 모든 pod가 서로 다른 identity를 갖는 것도 아니다.[1]

## 역할은 권한이고 workload identity는 호출자다

기존 EKS Pod Identity와 IRSA는 pod에 IAM role을 제공한다. role policy와 resource policy는 AWS에서 허용할 작업을 결정한다. 새 workload identity는 여기에 “누가 이 role session을 사용했는가”라는 SPIFFE subject를 더한다. AWS 문서는 이를 `what`과 `who`의 관계로 설명한다. role은 허용 작업이고, workload identity는 검증된 호출자다.[2]

따라서 migration 계획도 교체가 아니라 추가여야 한다.

- 기존 Pod Identity role과 trust policy를 유지한다. `pods.eks.amazonaws.com` principal의 action은 기존 `sts:AssumeRole`과 `sts:TagSession` 그대로이며, STS가 workload identity를 붙이기 위해 `sts:SetContext`를 추가할 필요가 없다. 다만 trust policy의 명시적 `Deny`에 `sts:SetContext`가 있으면 여전히 차단된다.[3][4]
- association에 workload identity 설정을 활성화한다.
- provider는 trust domain을 정한다.
- template은 attested fact로 SPIFFE path를 만든다.
- IAM policy는 role 권한과 workload subject 조건을 함께 사용한다.
- 외부 시스템은 issuer, audience, subject 또는 X.509 trust bundle을 신뢰하도록 별도로 구성한다.

표준을 사용한다는 이유만으로 상대 시스템이 credential을 자동 수락하지는 않는다. JWT를 받는 API는 issuer의 공개 키와 `iss`, `aud`, `sub` 검증 정책이 필요하고, mTLS 상대는 trust bundle과 허용 subject가 필요하다. SPIFFE ID는 공유 secret을 없앨 수 있는 수단이며 authorization policy는 그대로 필요하다.

## EKS attestation이 실제로 증명하는 사실

EKS는 cluster name, cluster ARN, namespace, service account, pod name, pod UID, node name을 attestation facts로 검증한다. workload가 스스로 “나는 payments agent다”라고 주장하는 대신 EKS control plane이 확인 가능한 cluster 상태를 IAM에 전달한다. template의 attestation policy는 어떤 workload가 identity를 받을 수 있는지 결정하고, path pattern은 그 사실 가운데 어떤 값을 SPIFFE ID에 넣을지 정한다.[2]

여기에는 중요한 부정 경계가 있다. 현재 attestation facts에는 container image digest가 없다. 따라서 같은 service account로 실행되는 다른 image를 workload identity만으로 구분했다고 말할 수 없다. image provenance와 admission policy, signature verification은 별도 통제다. SPIFFE identity가 맞더라도 배포된 코드가 승인된 artifact인지까지 증명 범위에는 포함되지 않는다.

기본 template은 Region, cluster, namespace, service account를 사용한다. 그래서 같은 service account를 쓰는 pod는 같은 SPIFFE ID를 공유한다. “각 pod가 자동으로 고유 identity를 받는다”는 표현은 기본값에서는 틀리다. workload별 전용 service account를 쓰거나, pod name 또는 pod UID를 path에 포함하는 custom template을 만들어야 더 세밀한 구분이 가능하다.[2][4]

어느 쪽을 선택할지는 identity 안정성과 세분성의 trade-off다. pod UID를 넣으면 replica마다 고유하지만 재생성 때 ID가 바뀐다. service account 수준은 rollout과 replica 교체에도 안정적이지만 여러 pod가 같은 subject를 공유한다. pod name은 StatefulSet처럼 이름이 안정적인 workload와 Deployment처럼 이름이 바뀌는 workload에서 의미가 다르다. 우선 audit과 policy가 “deployment 단위”를 원하는지 “replica 단위”를 원하는지 정해야 한다.

## Pod Identity association에 추가되는 설정

기능 활성화 지점은 별도의 Kubernetes CRD가 아니라 EKS Pod Identity association이다. namespace, service account, role ARN에 더해 workload identity를 켜고 provider ARN과 template ARN을 지정한다. 두 ARN은 함께 필요하며 template이 해당 provider에 속하지 않으면 association이 거부된다. 기존 association을 수정할 수도 있다.[4]

실제 ARN과 attestation policy는 조직 경계에 맞춰야 한다. association creator, X.509 outbound signer 운영자, workload role, node role의 권한은 서로 대체할 수 없다.[4]

| 권한 주체 | 필요한 action | 적용 원칙 |
|---|---|---|
| association creator | `iam:GetRole`, `iam:PassRole`, `iam:PassWorkloadIdentityTemplate`, `iam:GetWorkloadIdentityTemplate`, `iam:GetWorkloadIdentityTemplateAttestationPolicy`, `iam:GetWorkloadIdentityProvider` | 승인된 role·template·provider resource로 제한한다. API가 resource scope를 지원하지 않는 경우에만 문서화된 범위를 사용한다. |
| outbound-signer/CA operator | `iam:CreateWorkloadIdentityProviderOutboundSigner`; `acm-pca:GetCertificateAuthorityCertificate`, `acm-pca:DescribeCertificateAuthority`, `acm-pca:CreateCertificateAuthorityAssociation`, `acm-pca:DeleteCertificateAuthorityAssociation` | provider와 선택한 CA에 제한하고 workload role과 분리한다. 정리에는 signer disable/delete 권한도 별도로 부여한다. |
| workload role — X.509-SVID retrieval | `sts:GetCertificate` | `Resource: *`와 workload subject 조건으로 자신의 SVID 요청만 허용한다. |
| workload role — fresh JWT-SVID | `sts:GetWebIdentityToken` | cache되지 않은 새 JWT-SVID가 필요한 workload에만 허용한다. |
| workload role — Private CA 경유 | `acm-pca:IssueCertificate`, `acm-pca:GetCertificate` | 선택한 CA resource로 제한하고 `Bool` 조건 `aws:ViaAWSService=true`를 적용해 STS 경유 호출만 허용한다. |
| node role — trust bundle | `sts:GetTrustBundles` | node의 trust bundle 전달에 허용한다. |

role trust에는 새 action이 필요하지 않다. 기존 Pod Identity trust statement의 `pods.eks.amazonaws.com` principal과 `sts:AssumeRole`, `sts:TagSession`을 그대로 보존하면 STS가 identity를 session에 붙인다. provider identity가 없는 pod의 role 사용까지 막으려는 선택적 강화만 같은 statement에 `sts:RequestContextProviders`의 `ForAllValues:StringEquals`와 `Null: false`를 함께 둔다. `ForAllValues`만 쓰면 context가 없는 요청도 일치할 수 있다. 명시적 `Deny`의 `sts:SetContext`는 계속 차단하므로 제거 여부를 점검한다.[3][4]

변경은 기존 pod에 자동 주입되지 않는다. 문서는 association을 만든 뒤 또는 수정한 뒤 pod를 재시작하라고 명시한다. 새 설정은 이후 생성된 pod에 적용되므로, rollout 전후에 identity가 다른 두 세대가 동시에 존재할 수 있다. 배포 절차에는 기존 trust policy 보존 확인, association 업데이트, pod rollout, credential 확인, CloudTrail의 `onBehalfOf.subject`와 정책 평가에 쓰는 `aws:OriginIdentity` context 확인, 외부 서비스 인증 확인이 한 묶음으로 들어가야 한다.[4] 이 두 identity 신호가 canary 호출에서 기대한 SPIFFE subject와 일치하기 전에는 rollout을 확대하지 않는다.

## credential은 세 경로로 전달된다

### 1. Decorated SigV4 role session

AWS 서비스 호출에는 기존 EKS Pod Identity credential path가 계속 사용된다. AWS SDK의 기본 credential chain이 role session을 받고, workload identity context가 SigV4 호출에 포함된다. 애플리케이션 코드를 바꾸지 않아도 AWS 측 policy와 CloudTrail에서 workload subject를 사용할 수 있다. 하지만 SDK가 EKS Pod Identity를 지원하는 version인지 확인해야 한다.[2][4]

### 2. JWT-SVID

외부 API나 application-layer 인증에는 JWT-SVID를 쓸 수 있다. `sub`에는 SPIFFE ID가 들어가고 `aud`, `iss`, `iat`, `exp`, `jti`가 포함된다. Pod Identity agent의 SPIFFE Workload API socket에서 받는 JWT-SVID는 audience별로 cache될 수 있어 반복 요청이 같은 token을 반환할 수 있다. token을 한 번만 허용하는 시스템이라면 AWS SDK로 STS `GetWebIdentityToken`을 호출해 매번 새 JWT-SVID를 받아야 하며, 이때 **workload role**에 `sts:GetWebIdentityToken` 허용이 있어야 한다.[2]

AWS Security Blog의 credential 표와 EKS 문서는 Pod Identity agent의 JWT-SVID 수명을 1시간으로 설명한다.[5] relying party는 audience·issuer·subject·만료를 검증하고 `jti`로 replay를 탐지해야 한다.

### 3. X.509-SVID

workload-to-workload mTLS에는 X.509-SVID를 쓴다. 기본 수명은 12시간이며 provider에서 1~12시간으로 설정할 수 있다.[5] workload role에는 `sts:GetCertificate`, node role에는 `sts:GetTrustBundles`가 필요하다.[2][4] 이 STS 권한은 fresh JWT의 `sts:GetWebIdentityToken`과 다르다. 고객 Private CA를 쓰는 X.509 발급에는 workload role에 선택한 CA의 `acm-pca:IssueCertificate`·`acm-pca:GetCertificate`를 허용하되 `aws:ViaAWSService=true`로 STS 경유만 허용한다. Preview 기능은 추가 요금이 없지만 Private CA와 발급 비용은 별도다.

X.509 경로를 켜기 전에는 agent and workload identity용 **service-affiliated mode의 multi-Region AWS Private CA**가 필요하다. Primary CA를 `us-east-1`에 생성·활성화하고, workload가 실행되는 다른 리전마다 replica를 생성해 `ACTIVE` 상태를 확인한다. 별도 operator가 outbound signer를 provider에 연결해야 하며, 새 CA는 연결 후 서명을 시작하기까지 약 1시간이 걸린다. 이 대기 시간은 pod rollout 시간과 구분해 변경 창에 포함한다.[4]

JWT와 X.509-SVID는 node-local SPIFFE Workload API 호환 socket에서 받는다. 문서의 socket 경로는 `/var/run/secrets/pods.eks.amazonaws.com/workloadidentity/agent.sock`이며, EKS가 pod에 mount하고 `SPIFFE_ENDPOINT_SOCKET` 환경 변수를 설정한다. 같은 socket은 Envoy SDS도 지원한다.[2] credential 갱신에는 EKS control plane 도달 가능성이 필요하므로, network policy와 private endpoint, DNS, node egress를 함께 시험해야 한다.

## node prerequisite가 배포 성공을 좌우한다

기능을 켜기 전에 node 유형별 요건을 구분한다.

| node 경로 | 필수 요건 |
|---|---|
| EKS Auto Mode | 2026년 11월 18일 이후 출시된 Auto Mode AMI |
| managed node group | EKS Pod Identity agent add-on `v1.5.0-eksbuild.3` 이상 |
| self-managed node | 같은 add-on 최소 version과 지원 AMI |
| Karpenter node | 같은 add-on 최소 version과 지원 AMI |

지원되는 AMI는 AL2023 기반 EKS optimized AMI와 Bottlerocket이다. Amazon Linux 2는 지원되지 않는다.[2][4] Auto Mode는 Pod Identity agent가 Bottlerocket AMI에 내장되므로 add-on 설치 대신 node를 최신 AMI로 교체해야 한다. “control plane에서 토글이 보인다”와 “모든 node가 credential을 전달할 수 있다”는 다른 상태다.

## service mesh에서는 identity 형식이 추가 제약이다

기본 template의 path가 모든 mesh에서 그대로 동작한다고 가정할 수 없다. IAM 문서는 Istio sidecar mode용 service-mesh template을 별도로 제공하며, trust domain 바로 아래에 `ns/<namespace>/sa/<service-account>` 형태를 요구한다고 설명한다. Istio ambient mode는 지원되지 않는다.[2]

기존 mesh가 SPIRE 또는 자체 CA를 쓴다면 trust domain, rotation, SDS endpoint, authorization policy를 검토하고 두 identity plane의 병행 또는 migration을 명시적으로 선택한다.

## Preview 리전과 partition 경계

출시 공지는 commercial AWS Regions 가운데 Middle East (Bahrain)과 Middle East (UAE)를 제외한다고 명시한다.[1] 즉 `me-south-1`과 `me-central-1`은 지원되지 않는다. GovCloud와 AWS China partition도 현재 지원 범위에 포함되지 않는다. 서울 `ap-northeast-2`은 제외 목록에 없으므로 commercial Region 프리뷰 범위에 들어가지만, multi-Region 운영에서는 모든 대상 Region이 같은 상태라고 가정하지 말고 각 association과 node prerequisite를 확인해야 한다.

“모든 리전”이라는 문구 대신 정확히 **두 중동 리전을 제외한 commercial Regions**라고 써야 한다. provider와 template을 조직 수준으로 관리하더라도 실제 workload가 실행되는 Region의 EKS, node AMI, add-on이 요구사항을 충족해야 한다.

## canary에서 계산할 배포 시간과 비용

공개 자료에는 identity 전환으로 줄어드는 secret rotation 시간, pod 시작 지연, SVID 발급 지연, 갱신 실패율에 대한 workload benchmark가 없다. 또한 Preview 자체는 추가 요금이 없지만 고객 Private CA와 certificate 발급은 별도 비용이며, 이 글의 출처만으로 특정 리전 단가를 확정할 수 없다.[1][2] 따라서 편의성 이득과 금액을 0으로 가정하지 말고 canary에서 측정한다.

`월 운영비 = Private CA 가동·인증서 발급 + CloudTrail/로그 저장·조회 + 추가 telemetry·network + canary/거부 fixture 실행 + node 교체·pod 재시작 인력 + 전환 중 기존 secret·mesh identity의 중복 운영`

각 항목은 견적 시점의 공식 가격표와 실제 사용량으로 채운다. CA를 쓰지 않는 JWT-only 경로에는 CA 항목을 0으로 두되 fresh JWT 호출·로그·운영 시간을 남긴다. Preview에서 GA로 갈 때 기능·과금 조건이 바뀔 수 있으므로 이를 확정 절감액으로 선반영하지 않는다.

배포는 기존 association·role inventory, `sts:AssumeRole`·`sts:TagSession` trust 보존과 `sts:SetContext` 명시적 Deny 부재 확인, actor별 권한, provider/template, AMI·add-on 확인 뒤 canary pod를 재생성하는 순서다. X.509을 쓰면 service-affiliated multi-Region CA 복제와 outbound signer 연결을 먼저 끝내고 약 1시간의 signing 활성화를 기다린다. canary는 `onBehalfOf.subject`·`aws:OriginIdentity`, JWT issuer/audience/subject/만료, X.509 chain과 trust bundle을 확인한다. `sts:GetWebIdentityToken`, `sts:GetCertificate`, node role의 `sts:GetTrustBundles`, workload role의 두 Private CA action을 하나씩 제거한 거부 fixture는 `AccessDenied`여야 하고, `aws:ViaAWSService` 조건 때문에 workload의 Private CA 직접 호출도 거부되어야 한다. control-plane 연결 장애에서는 갱신 실패와 만료 전후 동작을 기록한다. 상대 시스템의 SVID 신뢰와 기존 secret 제거까지 확인하기 전에는 secretless 전환으로 계산하지 않는다.

rollback은 association의 workload identity를 비활성화하고 pod를 다시 생성하는 것만으로 끝나지 않는다. 기존 Pod Identity AWS 권한, 이전 secret 또는 mesh identity, 상대 시스템 trust를 canary 기간에 보존하고, subject 불일치·갱신 실패·허용되지 않은 발급·pod 시작 실패 중 하나가 정한 한도를 넘으면 이전 경로로 traffic을 되돌린다. rollback 시간, 재시작 pod 수, 이중 trust 유지 시간을 운영 부담으로 기록한다.

**도입**은 지원 리전·node 요건을 충족하고 actor별 최소 권한과 상대 trust가 자동화됐으며 갱신 실패를 SLO 안에서 처리할 때다. **파일럿**은 한 namespace와 전용 service account로 제한한다. **대기**는 Bahrain·UAE·GovCloud·China가 필수이거나 AL2·ambient mode를 당장 유지해야 하거나 Private CA 총비용이 미확정인 경우다. 파일럿 종료 조건은 한 credential 수명 이상 연속 관찰하면서 `잘못된 subject 0건`, 거부 fixture의 `AccessDenied 100%`, 사전 정의한 `발급/갱신 성공률`, `pod rollout·rollback 시간`, `월 workload당 총비용 상한`을 모두 충족하는 것이다. 측정 전에는 달성했다고 쓰지 않는다.

## identity가 운영 계약이 되는 시점

EKS의 IAM agent and workload identity는 SPIFFE를 새로운 IAM role로 추가하는 기능과 다르다. 기존 Pod Identity role session에 검증된 workload subject를 싣고, 같은 identity를 JWT-SVID와 X.509-SVID로 외부 통신까지 확장하는 기능이다. EKS가 attestation authority가 되고, IAM provider와 template이 이름을 만들며, node의 Pod Identity agent가 socket과 기존 credential path로 전달한다.

운영 성공의 기준도 설정 화면이 아니다. 기존 trust statement의 `sts:AssumeRole`·`sts:TagSession`을 보존하고 creator·outbound-signer/CA operator·workload·node role 권한을 구분하며, canary의 `onBehalfOf.subject`·`aws:OriginIdentity`와 권한 제거 시 `AccessDenied`를 확인해야 한다. X.509 경로는 service-affiliated multi-Region CA 복제, 약 1시간의 signer 활성화, workload role의 `aws:ViaAWSService=true`까지 포함한다. 기본 template의 service-account 공유를 이해하고 필요하면 pod 수준 path를 선택한다. JWT 1시간과 X.509 기본 12시간 안에서 갱신 실패를 시험한다. 비-Auto Mode add-on, Auto Mode AMI, 지원 OS와 프리뷰 리전·partition 경계도 충족해야 SPIFFE identity가 감사와 authorization에 쓸 수 있는 운영 계약이 된다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/eks-supports-iam-for-agents-preview/
[2] https://docs.aws.amazon.com/eks/latest/userguide/pod-identity-workload-identity.html
[3] https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-control-access.html
[4] https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-getting-started.html
[5] https://aws.amazon.com/blogs/security/aws-iam-now-gives-each-ai-agent-and-workload-its-own-identity-preview/
