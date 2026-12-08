---
title: "AWS IAM 에이전트·워크로드 아이덴티티: SPIFFE 이름은 유지하고 자격 증명은 회전한다"
date: 2026-12-08 06:55:00 +09:00
categories: ["보안"]
description: "IAM 에이전트·워크로드 아이덴티티 프리뷰에서 안정적인 SPIFFE subject와 짧게 회전하는 role session·JWT-SVID·X.509-SVID를 분리해 정책과 감사를 설계한다."
featured_image: "https://picsum.photos/seed/aws-iam-agent-workload-identity-spiffe-credential-boundary/1600/900"
tags: ["AWS IAM", "SPIFFE", "Workload Identity", "JWT-SVID", "X.509-SVID", "Zero Trust"]
---

![나무 책상 위 노트북에 안경과 흰색 마우스가 놓여 있다](https://picsum.photos/seed/aws-iam-agent-workload-identity-spiffe-credential-boundary/1600/900)

AWS IAM의 에이전트 및 워크로드 아이덴티티 프리뷰를 “에이전트용 새 액세스 키”로 이해하면 설계가 거꾸로 간다. 이 기능은 **이름**을 안정적으로 유지하고 **자격 증명**을 짧게 회전시킨다. 실행 플랫폼이 워크로드의 위치·버전·세션 같은 사실을 증명하면 AWS STS가 기존 IAM role session에 workload identity를 더한다. role은 여전히 무엇을 할 수 있는지를 정하고, identity는 그 role을 어떤 워크로드가 사용했는지를 나타낸다.[1] 즉 SPIFFE subject는 권한 행사 주체를 더 세밀하게 식별하며 role의 권한 상한을 그대로 둔다.

AWS 문서는 한 workload가 AWS 호출용 IAM role session, 외부 API용 JWT-SVID, mTLS용 X.509-SVID라는 세 종류의 짧은 수명 자격 증명을 받을 수 있다고 설명한다. 세 값은 갱신 때마다 바뀌지만 template과 path를 만드는 attested facts가 유지되면 identifier는 그대로다.[2] 운영 정책은 토큰 문자열, access key ID, certificate serial 같은 회전값이 아니라 issuer와 subject에 결합해야 한다. 이 구분을 놓치면 자동 갱신을 장애로 오인하거나, 반대로 이름이 같다는 이유로 실행 인스턴스가 바뀌었는데도 동일한 신뢰를 무기한 부여하게 된다.

## 이름·권한·자격 증명을 세 칸으로 나눈다

세 용어에 각각 역할을 부여해야 한다. workload identity provider는 issuer이자 이름 공간의 신뢰 경계다. SPIFFE scheme을 고르면 `spiffe://`로 시작하는 identifier와 trust domain이 생긴다. NONE scheme을 고르면 평문 identifier는 만들 수 있지만 JWT-SVID와 X.509-SVID는 발급되지 않고 AWS role session만 받는다. scheme은 provider 생성 뒤 바꿀 수 없다.[2]

그 위에 workload identity template이 있다. template은 EKS cluster·namespace·service account·pod, AgentCore runtime name·version·session, Gateway ID처럼 플랫폼이 증명한 사실을 조합해 path를 만든다. attestation policy는 어느 AWS 서비스가 어떤 사실을 제출해야 하는지를 정한다. 워크로드 애플리케이션이 자기 이름을 주장하는 구조가 아니라 EKS control plane, Pod Identity Agent, AgentCore control plane이 증명하고 STS가 정책과 대조하는 구조다.

마지막으로 기존 IAM role이 있다. role trust policy와 permission policy는 AWS 권한의 상한을 계속 담당한다. workload identity는 role session에 추가되고 `aws:OriginIdentity/Subject`와 `aws:OriginIdentity/Issuer` 조건으로 리소스 정책과 role 정책에서 더 좁힐 수 있다. 같은 role을 여러 에이전트가 공유하더라도 subject별 허용·거부와 CloudTrail attribution을 만들 수 있다. role의 과도한 권한은 workload identity가 아니라 role policy에서 줄여야 한다.

| 구분 | 오래 유지할 값 | 회전할 값 | 담당 통제 |
|---|---|---|---|
| 이름 공간 | provider ARN, trust domain, template path | 없음 | 조직·계정 경계, path prefix 위임 |
| 워크로드 이름 | issuer와 subject | 실행 사실이 path에 들어가면 새 subject 가능 | attribution, ABAC 조건 |
| AWS 권한 | role과 policy version | IAM role session | AWS API 허용 범위 |
| 외부 API 인증 | issuer와 subject, audience 규칙 | JWT-SVID | bearer API 검증 |
| 서비스 간 인증 | trust bundle과 subject 규칙 | X.509-SVID | mTLS peer 검증 |

“같은 에이전트”가 무엇인지부터 결정해야 한다. AgentCore runtime version까지만 path에 넣으면 여러 session이 같은 subject를 공유할 수 있다. session ID까지 넣으면 매 실행이 다른 subject가 된다. EKS도 service account 단위 이름과 pod UID 단위 이름은 운영 의미가 다르다. 너무 안정적인 이름은 침해된 새 인스턴스까지 과거의 신뢰를 이어받게 하고, 너무 세밀한 이름은 사전 권한 부여와 감사 집계를 어렵게 한다.

## provider와 path prefix가 조직의 이름 충돌을 막는다

provider는 account scope 또는 organization scope로 만들 수 있다. 조직 provider는 하나의 trust domain과 signing key 집합을 공유하며 management account 또는 delegated administrator가 만든다. member account는 provider resource policy가 허용한 path prefix 아래에서 template을 연결한다. 콘솔 기본 정책은 member account가 자기 account ID prefix 아래만 만들게 한다.[3]

이 경계는 provider policy와 SCP가 집행하는 이름 소유권 경계다. 두 팀이 같은 `payments/prod/agent`를 주장하면 relying party 입장에서는 어느 계정이 만든 workload인지 구분하기 어렵다. account ID 또는 팀별 고유 prefix를 강제하고, provider policy와 SCP로 template 연결 권한을 제한해야 한다. provider resource policy에서 새 연결 권한을 제거해도 이미 만들어진 template은 삭제될 때까지 계속 작동할 수 있다는 문서상 동작도 폐기 절차에 넣어야 한다.[3]

권장 등록 원장에는 provider ARN, scheme, trust domain, owner, 허용 path prefix, template definition ARN, attestation policy digest, path에 포함된 facts, 연결 계정, 발급 가능한 credential 종류를 기록한다. 조직 개편으로 계정 소유자가 바뀌면 이름 소유권도 재검토한다. subject 문자열만 보고 팀을 추론하지 말고 provider policy와 template binding을 함께 조회해야 한다.

## JWT와 X.509의 신뢰 배포는 서로 다르다

SPIFFE provider를 만들면 IAM이 ES384와 RS256용 JWT signing key 두 개를 관리한다. workload는 relying party가 지원하는 알고리즘에 맞춰 JWT-SVID를 요청할 수 있다. 반면 X.509-SVID를 발급하려면 고객 소유 AWS Private CA를 outbound signer로 연결해야 한다.[3] 따라서 “SPIFFE를 켰다”와 “mTLS 인증서 발급이 준비됐다”는 서로 다른 준비 상태다.

JWT relying party는 provider의 OIDC issuer와 JWKS를 검증하고 issuer, subject, audience, expiry를 모두 확인해야 한다. subject만 비교하면 다른 issuer가 같은 문자열을 만든 경우를 구분하지 못한다. X.509 relying party는 trust bundle, certificate validity, URI SAN의 SPIFFE ID, revocation·교체 절차를 검증해야 한다. trust bundle 배포가 늦으면 새 signer로 발급된 정상 credential이 거부될 수 있고, 오래된 bundle을 남기면 폐기한 signer를 계속 신뢰할 수 있다.

회전 테스트는 “새 토큰을 받았다”에서 끝내지 않는다. 기존 JWT가 만료 전에는 정책대로 허용되고 만료 뒤 거부되는지, 새 JWT가 같은 issuer·subject를 유지하는지, audience가 다른 토큰이 거부되는지 확인한다. X.509는 새 certificate의 URI SAN, chain, key usage, 만료, mTLS handshake를 확인한다. signer 교체 때 old/new trust가 겹치는 기간과 최종 제거 시점을 기록한다. Private CA와 certificate 발급 비용도 프리뷰 무료라는 IAM 기능 설명과 별개다.[2]

## EKS와 AgentCore의 전달 계약은 동일하지 않다

프리뷰에서 attestation과 전달을 지원하는 compute는 Amazon EKS, AgentCore Runtime, AgentCore Gateway다. IAM capability 자체는 모든 상용 AWS 리전에 제공되지만 실제 통합은 EKS 또는 AgentCore가 있는 리전에서만 쓸 수 있다.[2] 해당 compute의 identity 전달 가능 여부는 IAM 리전 표가 아니라 compute integration이 결정한다.

EKS에서는 Pod Identity Agent v1.5.0-eksbuild.3 이상이 필요하고, 표준 Pod Identity credential에 origin identity가 실린다. 기존 AWS SDK 코드를 바꾸지 않고 AWS 호출에 사용할 수 있으며 agent가 갱신을 맡는다. 하지만 JWT-SVID와 X.509-SVID를 외부 서비스에 쓰려면 해당 전달 경로와 relying party 설정을 별도로 검증해야 한다.

AgentCore Runtime은 AgentCore SDK를 통해 identity가 포함된 AWS credential을 받고, 에이전트 코드가 STS에서 JWT-SVID와 X.509-SVID를 직접 요청한다. AgentCore Gateway는 JWT-SVID만 받는다.[2] Gateway에 X.509-SVID까지 있다고 가정해 mTLS 설계를 만들면 구현 단계에서 막힌다. 지원 표면별로 credential matrix를 유지해야 한다.

| compute | AWS role session | JWT-SVID | X.509-SVID | 갱신 주체 |
|---|---|---|---|---|
| EKS | 표준 Pod Identity 경로 | 지원 | 지원 | Pod Identity Agent |
| AgentCore Runtime | AgentCore SDK | 직접 요청 | 직접 요청 | Runtime·애플리케이션 경로 |
| AgentCore Gateway | execution role 기반 | 지원 | 미지원 | Gateway control plane |

## 안정적인 subject도 변경과 폐기 규칙이 필요하다

“credentials change and the name does not”는 조건부 설명이다. template과 path에 쓰인 attested facts가 같을 때 이름이 유지된다.[2] runtime version, cluster, namespace, service account, session ID 중 무엇을 path에 넣었는지에 따라 배포가 subject를 유지하거나 바꾼다. 배포 파이프라인은 예상 subject를 산출하고 직전 버전과 diff를 보여줘야 한다.

subject가 바뀌면 리소스 정책, 외부 API allowlist, service mesh authorization, 감사 대시보드가 동시에 갱신돼야 한다. 반대로 subject를 유지하는 업그레이드는 새 코드가 이전 권한을 상속한다는 뜻이다. image signing, admission control, runtime version attestation과 함께 보지 않으면 안정적인 이름이 과도한 신뢰의 통로가 될 수 있다.

폐기에는 세 층이 있다. role 권한을 제거해 AWS 호출을 막고, template association 또는 attestation policy를 바꿔 새 identity 발급을 막고, relying party에서 issuer·subject 허용을 제거해 외부 호출을 막는다. 이미 발급된 짧은 수명 credential은 만료까지 살아 있을 수 있으므로 최대 TTL과 긴급 차단 시간을 운영 목표로 둔다. provider 삭제만 기다리는 단일 절차는 충분하지 않다.

## 감사에서는 subject와 session을 함께 남긴다

CloudTrail이 workload identity를 role session 생성 시 기록하므로 이후 호출을 특정 workload로 추적할 수 있다는 것이 기능의 중요한 가치다.[2] 다만 감사 키를 subject 하나로만 만들면 여러 회전 session과 배포를 합쳐 버린다. 최소한 issuer, subject, role ARN, role session ID, compute resource ID, runtime 또는 pod version, session 시작·종료, source account, template ARN을 결합한다.

외부 API와 service mesh 로그에도 같은 issuer·subject를 남기면 AWS와 비AWS 행위를 연결할 수 있다. 원본 JWT나 private key, 전체 certificate를 중앙 로그에 저장할 필요는 없다. 검증 결과, signer key ID, certificate serial, audience, expiry, trace ID 정도를 기록하고 민감 credential은 제외한다. 공통 trace를 쓸 때도 사용자 개인정보와 agent workload identity를 혼동하지 않는다.

탐지 규칙은 안정성과 회전을 모두 이용할 수 있다. 같은 subject가 짧은 시간에 비정상적으로 많은 role session을 만들거나, 예상하지 않은 compute ID·리전에서 나타나거나, JWT audience가 갑자기 바뀌면 경보를 낸다. 반대로 credential ID가 바뀌었다는 이유만으로 경보를 만들면 정상 자동 갱신이 노이즈가 된다.

## SPIFFE identity 파일럿의 시간·비용·중단 기준

이 기능은 preview이며 변경될 수 있다.[2] AWS는 공개 자료에 STS 호출 지연, SVID 갱신 지연, 발급 처리량, 대규모 template 평가 시간이 기존 경로와 얼마나 다른지 싣지 않았다. 따라서 “장기 secret 배포가 사라져 빨라진다”는 것은 운영 가설이지 성능 결과가 아니다. EKS와 AgentCore 각각에서 p50·p95 credential 획득 시간, 갱신 실패율, 만료 직전 retry, 배포 후 첫 AWS 호출 시간, 사람이 secret을 발급·회전·폐기하는 데 쓴 시간을 기존 방식과 같은 기간으로 비교한다. 애플리케이션 latency보다 rotation 장애와 당직 대응 시간이 이 기능의 workload-visible 효과일 수 있다.

설정 편의도 compute마다 다르다. EKS는 지원 Pod Identity Agent, association, provider·template, role trust/permission policy가 필요하고, Runtime은 AgentCore SDK와 직접 SVID 요청 코드, Gateway는 JWT relying party가 필요하다. X.509를 택하면 Private CA, trust bundle 배포와 signer 교체가 추가된다. 도입 순서는 새 provider를 기존 인증과 병행해 만들고, read-only workload 한 개에서 예상 issuer·subject를 관찰한 뒤 relying party allowlist를 이중 등록하고, 마지막에 기존 secret을 폐기하는 방식이 안전하다. 롤백은 template만 삭제하는 동작이 아니다. 새 발급을 중단하고 기존 role 또는 secret 경로로 traffic을 되돌리며, 이미 발급된 credential의 최대 TTL 동안 issuer·subject 차단과 CloudTrail 감시를 유지해야 한다.

preview 기능 자체의 추가 요금이 없다는 설명과 총비용이 0이라는 말은 다르다.[2] 공개 고정 총액을 만들지 말고 다음 식의 변수와 관측값을 월별로 남긴다.

`월 추정액 = (primary CA-month + replica CA-month) × $20 + 발급 certificate validity-hours × $0.001233 + CloudTrail·로그 수집/저장량 × 해당 요율 + cross-region 전송량 × 전송 요율 + (설계·relying party 변경·rotation 대응 시간 × 내부 시간단가)`[4]

Service-affiliated mode는 인증서 건수가 아니라 발급된 인증서의 validity-hour를 과금한다. 따라서 짧은 수명 credential의 회전 횟수만 세지 말고, workload 수와 갱신 정책이 만드는 총 유효시간을 측정해야 한다. Primary와 각 replica의 CA-month도 별도로 합산한다.[4]

JWT만 쓰면 CA 항은 0일 수 있지만 외부 API 검증·JWKS cache 운영은 남는다. EKS·AgentCore 사용료와 관측성 비용은 identity와 별도의 기존 meter다. GA 전 가격, API, 저장 형식이 바뀔 가능성도 예산 오차로 기록한다.

결정은 전면 도입이 아니라 **조건부 파일럿**이다. 이미 EKS Pod Identity 또는 AgentCore를 쓰고, 외부 API나 mTLS에서 workload별 attribution이 필요하며, preview 변경을 흡수할 팀만 비운영 한 workload에 적용한다. provider scheme·trust domain·path 안정성, role 상한, JWT 검증, X.509를 쓸 때 CA와 bundle, 세 층 폐기를 각각 시험한다. 2회 이상의 정상 rotation과 강제 폐기 연습에서 만료 credential 재사용이 없고, p95 발급 시간과 운영자 대응 시간이 팀의 기준을 통과하면 범위를 넓힌다. 장기 호환성 보장이 필요하거나 Private CA·relying party 운영자를 확보하지 못했으면 GA와 가격 확정까지 기다린다. 성공 기준은 같은 subject가 의도한 범위에서만 안정적이고, 회전 credential과 권한·발급·감사·폐기 경계가 독립적으로 검증되는 것이다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/aws-iam-agent-workload-identity/
[2] https://docs.aws.amazon.com/IAM/latest/UserGuide/agent-workload-identity.html
[3] https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-create-provider.html
[4] https://aws.amazon.com/private-ca/pricing/
