---
title: 'AWS Nitro Sandboxes: EKS Pod마다 VM 경계를 줄 때의 신뢰 모델'
date: 2026-12-02 04:00:00 +0900
categories: ["개발/인프라"]
description: 'AWS Nitro Sandboxes의 EKS·ECS·EC2 모드 이름과 parent 신뢰 가정을 분리하고, attestation을 KMS 거부로 검증하는 운영 시험과 가용성·스토리지·자체 유출 경계를 정리한다.'
featured_image: 'https://picsum.photos/seed/aws-nitro-sandboxes-trust-boundary/1600/900'
tags: [aws, nitro-sandboxes, eks, ecs, ec2, confidential-computing, attestation, kms]
---

![숲을 가로질러 멀리 뻗은 철도 선로](https://picsum.photos/seed/aws-nitro-sandboxes-trust-boundary/1600/900)

AWS는 2026년 11월 9일 Nitro Sandboxes를 EKS의 pod, ECS의 task, EC2에서 직접 띄우는 lightweight VM에 사용할 수 있다고 발표했다. 각 workload는 Nitro Hypervisor가 만든 hardware-isolated VM 경계를 얻고, 여러 workload가 한 parent EC2 instance의 CPU와 memory를 나눠 쓴다. 발표문은 대부분의 Nitro 기반 instance와 모든 commercial Region에서 추가 사용료 없이 이용할 수 있다고 설명한다.[1]

이 문장을 “container마다 VM이 생겼으니 node를 믿지 않아도 된다”로 줄이면 중요한 조건이 빠진다. Nitro Sandbox는 guest의 memory와 CPU state를 보호할 수 있지만, parent는 lifecycle, device traffic, network, storage 같은 자원을 계속 공급한다. 더구나 EKS·ECS의 mode 이름과 EC2 primitive의 mode 이름도 같지 않다. 운영 설계의 출발점은 제품 기능표가 아니라 **guest workload, parent instance, workload 작성자 가운데 누구를 불신하는가**여야 한다.

## EKS·ECS 모드와 EC2 primitive의 명칭

| Surface | 격리 단위 | 모드 이름 | 핵심 신뢰 가정 |
|---|---|---|---|
| Amazon EKS | pod마다 Nitro Sandbox | `isolated-sandbox`, `confidential-sandbox` | isolated는 parent를 신뢰하고 guest를 불신한다. confidential은 parent를 불신한다. |
| Amazon ECS | task마다 Nitro Sandbox | `ISOLATED_SANDBOX`, `CONFIDENTIAL_SANDBOX` | isolated는 parent의 관측·제어를 허용하고, confidential은 attestation과 KMS로 data-in-use를 보호한다. |
| Amazon EC2 direct 사용 | 직접 관리하는 lightweight VM | **direct mode**, **confidential mode** | direct는 parent와 guest 운영자가 같은 trusted party일 때, confidential은 parent administrator에게 guest를 숨길 때 쓴다. |

EKS에서는 pod spec의 `runtimeClassName`으로 두 mode를 고른다. `isolated-sandbox`는 parent가 신뢰 경계 안에 있어 `exec`, stdin, log, stats, process listing 같은 관측과 제어를 허용한다. `confidential-sandbox`는 parent를 경계 밖에 두고 image digest, argument, environment variable, mount, capability 같은 admission field를 policy에 고정하며, `exec`와 stdin 같은 introspection을 제한한다.[2]

ECS도 같은 위협 모델을 task에 적용하지만 설정 이름은 `TrustedExecutionConfiguration`의 `ISOLATED_SANDBOX`와 `CONFIDENTIAL_SANDBOX`다. 기본 `SHARED` task는 기존 shared container runtime을 계속 쓴다. Confidential task에는 attestation policy가 필요하고 KMS access를 attestation에 묶어야 한다.[3]

EC2 primitive에는 **isolated mode라는 이름이 없다**. 대신 direct mode와 confidential mode가 있다. Direct mode에서는 parent가 sandbox memory를 읽고 쓸 수 있고 NSM과 attestation도 없다. Confidential mode에서는 Nitro System이 sandbox memory를 parent에서 분리하고 NSM이 attestation document를 만든다. EKS/ECS의 isolated를 EC2 direct와 같은 이름처럼 섞어 쓰면, “VM 사이 격리”와 “parent로부터 confidentiality”를 혼동하게 된다.[4]

## 경계는 kernel 공유를 없애지만 parent를 없애지 않는다

일반 EKS pod나 ECS task는 같은 node의 Linux kernel을 공유한다. Nitro Sandbox를 선택하면 각 pod 또는 task가 자체 kernel을 가진 first-level guest에서 실행되고, Nitro Hypervisor가 sandbox 사이의 memory와 CPU 경계를 집행한다. 이는 container escape나 guest kernel 취약점이 곧바로 다른 workload의 memory로 이어지는 경로를 줄이는 보안 경계다.[2][3]

그러나 이 경계는 dedicated host나 성능 예약이 아니다. EKS 문서는 sandbox vCPU가 node에서 time-share되고 전체 sandbox vCPU allocation이 node를 oversubscribe할 수 있다고 명시한다. EC2에서도 sandbox의 vCPU와 memory는 parent가 제공하며, CPU overcommit을 선택할 수 있다.[2][4] “hardware-isolated”를 “전용 core” 또는 “noisy neighbor가 없다”로 번역해서는 안 된다.

Pod spec과 task definition도 자동으로 불신 대상이 되지 않는다. EKS security model에서 pod spec과 그로부터 생성된 Cedar policy는 trusted input이다. Spec 작성자는 image, command, environment, mount를 고를 수 있으므로 sandbox runtime class를 쓰는 spec 작성 권한 자체가 privileged operation이다.[2][5] 따라서 untrusted image 실행과 untrusted spec 제출은 다른 문제다. 전자는 guest 경계로 containment할 수 있지만, 후자는 RBAC와 admission control로 별도 제한해야 한다.

## Confidential도 availability까지 보장하지 않는다

Confidential mode에서 parent는 guest memory나 CPU register state를 읽고 쓸 수 없고 attestation document를 위조할 수 없다. 하지만 parent는 sandbox가 의존하는 자원을 계속 통제한다. Sandbox를 종료하거나 CPU·memory를 고갈시키고, packet을 drop하거나 storage를 손상시킬 수 있다. Region·Availability Zone metadata나 guest clock도 parent가 제공하므로 보안 판단의 신뢰 근거로 쓰면 안 된다.[2]

이 경계는 기밀성과 가용성을 명시적으로 분리하라는 뜻이다. Confidential workload에도 retry, idempotency, checkpoint, queue visibility timeout, 중복 실행 방지 같은 failure 설계가 필요하다. Parent 장애나 악의적 종료를 “격리 실패”로 분류하기보다, 별도 availability SLO와 복구 경로로 관측해야 한다. 한 parent에 여러 sandbox를 bin-pack하면 비용 효율은 올라가지만 parent 종료가 만드는 correlated failure domain도 커진다.

따라서 rollout 전에 최소한 parent drain, reboot, network blackhole, CPU contention 상황의 기대 동작을 적어야 한다. 이 글에서는 그런 실험을 실행하지 않았다. 실제 환경에서는 sandbox 경계를 입증하는 security test와, parent 상실을 견디는 resilience test를 다른 결과표로 운영하는 편이 낫다.

## Attestation은 측정이고 KMS 거부가 집행이다

Confidential mode의 핵심은 “attestation document가 존재한다”가 아니다. NSM은 boot image, launch setting, boot 시점의 virtual device, parent identity 같은 측정값을 서명된 document에 넣는다. EKS에서는 system image와 workload policy의 측정값이 PCR에 들어가고, KMS key policy가 `kms:RecipientAttestation:PCR...` 조건을 확인할 때만 decrypt 응답을 내준다.[2][4][6] 이때 attestation document의 public key를 `Recipient`로 넘기면 KMS는 plaintext 대신 `CiphertextForRecipient`를 반환한다. 이것은 attested guest 안의 대응 private key로만 복호화할 수 있다.[7]

측정만 하고 verifier가 확인하지 않으면 secret release는 막히지 않는다. EKS 문서는 confidential data를 보호하는 KMS key에 policy hash인 PCR17과 system image signer를 나타내는 `PCR8:ServiceName` 조건을 두라고 요구한다. Policy가 바뀌면 PCR17도 달라지고, 예상값을 고정한 KMS가 decrypt를 거부하면서 trust loop가 닫힌다.[2][5][8]

여기서 KMS key ARN, 예상 PCR, image digest, policy generation artifact를 하나의 release evidence로 취급해야 한다. “Attestation 활성화”라는 boolean만 inventory에 남기면 어느 image와 어느 policy가 승인됐는지 재현할 수 없다. 반대로 KMS alias나 parent가 제공한 placement metadata에 의존하면, 검증 경계 밖의 입력을 다시 신뢰하게 된다.

## 운영 승인 조건은 positive보다 negative test다

도입 검증은 정상 workload가 secret을 얻는 positive test만으로 끝내면 안 된다. 다음은 실행 결과가 아니라 **실제 계정에서 수행할 제안 시험**이다.

1. 승인한 image digest와 policy로 confidential pod 또는 task를 띄운다. Guest가 생성한 일회성 public key를 attestation document에 넣어 `kms:Decrypt`의 `Recipient`로 보내고, KMS의 `CiphertextForRecipient` 응답을 받은 뒤 guest 내부의 대응 private key로 이를 복호화해 원래 비민감 fixture와 일치하는지 기록한다. KMS API 호출 성공만으로는 positive evidence가 완성되지 않는다.[6][7]
2. **EKS admission 거부 시험:** 최종 pod spec에서 environment variable 하나만 바꾸고 기존 Cedar policy annotation은 그대로 둔다. 이 경우에는 새 PCR을 논하기 전에 sandbox 내부 admission이 변경된 spec을 거부해야 한다.[8]
3. **EKS stale-PCR KMS 거부 시험:** 2번의 변경된 최종 spec으로 Cedar policy를 다시 생성해 annotation을 교체하되, test key에는 이전 policy의 PCR17만 남긴다. 새 policy와 admission은 일치하므로 pod는 시작할 수 있지만, 새 PCR17이 KMS 조건과 다르므로 같은 ciphertext의 `Decrypt`는 거부되어야 한다.[5][8]
4. ECS에서도 task definition의 environment variable 하나를 바꾼 뒤 기존 `attestationPolicy`를 유지한 경우의 launch 거부와, policy를 다시 생성하되 KMS에 이전 PCR17을 둔 경우의 decrypt 거부를 별도 결과로 남긴다.[9]
5. **조건별 control 시험:** PCR17만 제거한 별도 test key에는 3번의 변경된 policy workload가 접근할 수 있는지 확인해, “policy 변조 ↔ PCR17 제거”를 짝지어 기록한다. `PCR8:ServiceName`만 제거하는 시험을 할 수 있는 별도 검증 환경에서는 승인되지 않은 system-image signer를 가진 guest와 짝지어야 한다. 해당 signer 변조를 만들 수 없는 EKS·ECS 환경이라면 signer condition 제거만으로 control 성공을 주장하지 않는다. 이 결과는 attestation document 자체가 집행 장치가 아니라는 control evidence다.[8][9]
6. 현재 policy에 대해 일부러 잘못된 expected PCR17을 둔 경우, EC2에서 debug mode로 시작한 sandbox에 대해 image 측정값(PCR0·PCR1 또는 `ImageSha384`)을 요구한 경우, 오래된 release artifact에 대해 현재 release의 policy·image 측정값을 요구한 경우를 각각 나눠 모두 fail-closed인지 확인한다.[6]
7. CloudTrail의 KMS event, workload release ID, image digest, policy hash, attestation 검증 결과, `CiphertextForRecipient` 수신과 guest private-key 복호화 결과를 한 evidence record로 결합한다.

시험은 production key가 아니라 격리된 test key와 비민감 fixture로 해야 한다. 특히 EC2 문서는 parent instance 측정값만 맞추는 조건으로는 image 측정값이 없는 debug mode sandbox도 일치할 수 있으므로 key policy에서 image 측정값을 항상 확인하라고 경고한다.[4][6] 승인 기준은 “한 번 decrypt 성공”이 아니라 **승인된 조합만 guest 안에서 fixture 복호화까지 성공하고, 한 요소를 바꾼 조합은 실제로 거부되는가**다.

## Storage와 network는 별도의 plaintext 경계다

Confidential memory가 storage plaintext까지 자동 보호하지는 않는다. EC2에서 parent가 sandbox에 제시하는 block device는 EBS encryption이나 SSE-KMS를 사용해도 parent가 읽을 수 있다. Parent로부터 데이터를 숨기려면 sandbox 안에서 암호화하고, attested sandbox에만 KMS가 key를 내주게 해야 한다.[4]

ECS의 EFS mount는 sandbox 안에서 TLS를 종료하므로 parent가 in-flight NFS traffic을 직접 읽는 경로는 줄어든다. 그래도 parent는 자신의 IAM identity로 같은 filesystem을 out-of-band mount할 수 있다. EFS에 confidential data를 쓸 때 application-level encryption이 필요한 이유다.[3] EKS의 EBS와 EFS도 같은 질문을 받아야 한다. “Guest 안에서 mount했다”와 “parent가 저장된 plaintext에 접근할 수 없다”는 같은 보장이 아니다.[2]

Workload 자체도 confidentiality boundary 안의 trusted code다. 악성 또는 취약한 application은 secret을 stdout에 쓰고, parent가 읽을 수 있는 volume에 평문을 남기거나, TLS로 attacker endpoint에 전송할 수 있다. TLS는 parent의 도청을 막을 뿐 목적지의 plaintext 수신을 막지 않는다. Runtime에 plugin이나 user script를 내려받아 실행하면 attested initial image가 정상이어도 이후 code가 데이터를 유출할 수 있다.[2]

그래서 confidential rollout에는 egress allowlist, certificate verification, image 안에 baked-in trust anchor, log·exec 제한, encrypted persistent data, runtime extension 금지 또는 서명 검증이 함께 필요하다. Nitro Sandbox는 workload를 parent와 이웃 workload로부터 보호하지만, workload의 의도 자체를 검증하는 DLP나 application authorization system은 아니다.

## 선택표와 rollout gate를 남긴다

Untrusted customer code가 node와 다른 tenant를 침범하지 못하게 하는 것이 목표이고 node operator를 신뢰한다면 EKS isolated pod 또는 ECS isolated task가 자연스럽다. Node administrator에게도 model input, key material, regulated data를 숨겨야 한다면 confidential mode와 attestation-gated KMS가 필요하다. 자체 orchestrator, VMM, AMI가 필요하면 EC2 primitive를 직접 사용하되, trusted parent라면 direct mode, untrusted parent라면 confidential mode라는 명칭을 유지해야 한다.[2][3][4]

Production gate는 네 묶음으로 나누는 편이 명확하다.

- **Identity:** image digest, pod spec 또는 task definition, Cedar/attestation policy, KMS key ARN을 고정한다.
- **Enforcement:** 승인 조합의 `CiphertextForRecipient` 수신·guest private-key 복호화·fixture 일치와 변조 조합의 decrypt 거부를 함께 보존한다.
- **Data path:** log, exec, network egress, EBS/EFS, temporary storage마다 parent와 workload가 볼 수 있는 plaintext를 표시한다.
- **Failure domain:** parent 종료, resource starvation, packet drop, storage corruption에서 복구 목표와 correlated blast radius를 측정한다.

Nitro Sandboxes의 실질적인 변화는 container마다 VM을 준다는 데서 끝나지 않는다. EKS·ECS는 기존 orchestration surface에 per-workload hardware boundary를 넣고, EC2는 그 primitive를 직접 조립할 수 있게 한다. 하지만 confidential이라는 이름도 availability, 저장된 plaintext, 악성 workload의 자체 유출을 대신 막아 주지는 않는다. 최종 승인 근거는 제품 체크박스가 아니라 **누구를 불신했는지, 어떤 측정값을 KMS가 확인했는지, 무엇을 바꾸었을 때 secret release가 거부됐는지**여야 한다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/11/nitro-sandboxes-eks-ecs-ec2/
[2] https://docs.aws.amazon.com/eks/latest/userguide/sandboxing.html
[3] https://docs.aws.amazon.com/AmazonECS/latest/developerguide/ict-overview.html
[4] https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/amazon-ec2-nitro-sandboxes.html
[5] https://docs.aws.amazon.com/eks/latest/userguide/sandboxing-security-model.html
[6] https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/nitro-sandboxes-attestation.html
[7] https://docs.aws.amazon.com/kms/latest/APIReference/API_Decrypt.html
[8] https://docs.aws.amazon.com/eks/latest/userguide/sandboxing-confidential-setup.html
[9] https://docs.aws.amazon.com/AmazonECS/latest/developerguide/ict-confidential-policy-configuration.html
