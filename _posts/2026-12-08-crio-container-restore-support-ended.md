---
title: 'CRI-O가 컨테이너 단위 restore 지원을 끝낸 이유와 노드 점검법'
date: 2026-12-08 01:25:00 +0900
categories: ["개발/인프라"]
description: '체크포인트의 권한·seccomp·프로세스 상태가 목적지 Pod 정책과 충돌하는 경계를 설명하고, checkpoint_only 적용 여부를 실행 중인 CRI-O에서 점검하는 절차를 제안한다.'
featured_image: 'https://picsum.photos/seed/crio-container-restore-support-ended/1600/900'
tags: [cri-o, kubernetes, checkpoint-restore, criu, seccomp, pod-security, container-runtime, devops]
---

![높은 건물 사이에서 올려다본 푸른 하늘](https://picsum.photos/seed/crio-container-restore-support-ended/1600/900)

CRI-O 유지보수진은 2026년 12월 4일 **컨테이너 단위 restore를 모든 지원 CRI-O 버전에서 비지원 기능으로 전환했다**고 밝혔다. 중요한 것은 “체크포인트 기능 전체 삭제”가 아니라는 점이다. 실행 중인 컨테이너의 상태를 저장하는 checkpoint 생성은 계속 지원한다. 반면 저장된 상태로 개별 컨테이너를 되살리는 기존 restore 경로는 Kubernetes가 기대하는 신뢰·권한 경계를 강제할 수 없어 지원 범위에서 빠졌다.[1]

운영자는 CRIU 패키지 삭제나 포렌식 checkpoint 중단보다 각 노드의 effective config 확인부터 수행한다. **실행 중인 CRI-O가 실제로 어떤 설정을 사용 중인지** 확인하고, `container_level_enabled = "checkpoint_only"` 또는 더 강한 `none`인지 판정해야 한다. 파일 한 장만 읽어서는 배포판 drop-in이나 명령행 인자가 덮어쓴 값을 놓칠 수 있다.

아래 명령, 판정표, 변경 절차는 공식 발표와 구성 문서를 바탕으로 만든 **미실행 점검안**이다. 실제 적용 전 배포판의 CRI-O 패키지, systemd unit, 구성 관리 정책, 유지보수 창에 맞춰 검토해야 한다.

## 왜 일반 컨테이너 이미지와 checkpoint는 신뢰 수준이 다른가

일반 컨테이너 이미지는 파일시스템과 새 프로세스를 시작하기 위한 설정을 공급한다. kubelet과 CRI-O는 Pod spec의 `securityContext`, seccomp profile, capability, 사용자 ID 같은 목적지 정책을 바탕으로 새 프로세스를 구성한다. 이미지가 실행 파일을 포함하더라도 “어떤 권한으로 시작할지”는 목적지의 실행 경로가 다시 결정한다.

checkpoint는 다르다. 메모리 페이지, 레지스터, 프로세스 트리, 열린 리소스와 함께 **이미 실행 중이던 프로세스의 상태**를 직렬화한다. CRI-O의 보안 공지는 restore된 프로세스가 원본 checkpoint의 UID, Linux capability, `NoNewPrivs`, seccomp filter를 유지하면서 목적지 컨테이너 구성의 security context를 무시할 수 있다고 설명한다. 더 까다로운 점은 Kubernetes control plane과 CRI-O가 요청된 security context를 보고하므로, 선언 상태와 실제 복원 프로세스 상태가 달라질 수 있다는 것이다.[2]

경계를 단순화하면 다음과 같다.

```text
[출발지 컨테이너]
  UID / capabilities / NoNewPrivs / seccomp / memory / process tree
                         |
                         v
                  [checkpoint archive]
                         |
        일반 image pull·container create 경로
                         |
                         v
[목적지 Pod가 요청한 정책]  !=  [restore가 재구성한 실제 프로세스 상태]
```

예를 들어 출발지에서 강한 capability를 가진 프로세스를 저장한 뒤, 목적지 Pod에는 `runAsNonRoot`, capability drop, 더 엄격한 seccomp profile을 선언했다고 하자. 정상적인 새 프로세스 시작이라면 목적지 정책이 적용돼야 한다. 하지만 restore는 “새 프로세스를 목적지 정책으로 만든다”기보다 “저장된 프로세스 상태를 재구성한다”에 가깝다. 목적지 선언만 확인하는 admission, 감사 로그, 모니터링은 실제 privilege·seccomp 상태와의 차이를 놓칠 수 있다.

따라서 문제는 checkpoint의 출처·무결성·목적지 권한·복원 결과를 잇는 신뢰 검증이다. checkpoint를 누가 만들었는지, 전송 중 바뀌지 않았는지, 목적지에서 허용하는 권한인지, 복원 결과가 선언 정책과 일치하는지를 restore 전에 강제해야 한다. 기존 컨테이너 단위 경로는 특별한 Kubernetes restore API가 아니라 checkpoint archive를 특수한 OCI image로 포장해 일반 `image` 필드와 container create 경로로 넣는 방식이었다. 이 경로로는 restore에 필요한 별도 승인과 정책 검증을 충분히 표현하기 어렵다는 것이 지원 종료의 핵심이다.[1]

## 이것은 CRIU 전체의 취약점 선언이 아니다

여기서 책임 경계를 정확히 그어야 한다. CRIU는 저장된 프로세스 상태를 복원하는 저수준 도구이며 checkpoint image를 신뢰된 입력으로 가정한다. 이미지의 진본성, 무결성, 기밀성을 runtime·orchestrator·storage 계층이 보장해야 한다는 보안 모델이다. CRI-O의 결정은 기존 통합 경로의 집행 한계를 대상으로 한다. **기존 CRI-O 통합이 신뢰된 checkpoint만 CRIU에 도달하도록 강제하지 못한다**는 판단이다.[1]

같은 이유로 “checkpoint/restore 기술은 모두 위험하다”거나 “Podman도 같은 기능을 즉시 비지원으로 돌렸다”고 일반화해서는 안 된다. CRI-O 유지보수진은 이번 결정을 프로젝트별 지원 정책으로 한정했다. Podman과 다른 `container-libs` 사용자는 서로 다른 threat model과 지원 약속을 가질 수 있다. 공유 코드에서 문제를 찾았다면 해당 프로젝트의 보안 절차와 지원 범위를 별도로 확인해야 한다.[1]

보안 공지와 지원 정책도 구분해야 한다. 2026년 9월 공개된 CRI-O advisory는 목적지 security context bypass에 대해 영향 버전을 `<=1.36.5`, `<=1.35.8`, `<=1.34.13`으로, 조치 버전을 `1.37.0`, `1.36.6`, `1.35.9`, `1.34.14`로 적었다.[2] 이후 유지보수진의 12월 발표는 더 넓은 운영 결론을 내렸다. 해당 버전에서 restore가 기본 비활성화됐더라도, **컨테이너 단위 restore 자체는 모든 지원 버전에서 비지원**이다.

비지원 restore 경로 안에서만 발생하는 문제는 더 이상 CRI-O 취약점으로 취급하지 않지만, restore를 껐는데도 그 경로에 도달할 수 있거나 지원 기능에 영향을 주는 문제는 여전히 보안 범위에 들어간다.[1]

## 세 가지 설정값을 운영 의미로 읽기

현재 CRI-O 구성 문서의 `[crio.checkpoint_restore]`에는 `container_level_enabled`가 있고 값은 세 가지다. 기본값은 `checkpoint_only`다. 문서는 `checkpoint_restore`를 사용할 경우 Pod 보안 설정을 우회해 host root로 코드를 실행할 수 있다고 경고한다.[3]

| `container_level_enabled` | checkpoint 생성 | 컨테이너 단위 restore | 운영 판정 |
|---|---:|---:|---|
| `checkpoint_only` | 허용 | 차단 | 권장 기본값. 포렌식 생성은 유지하고 restore 경로는 닫음 |
| `none` | 차단 | 차단 | checkpoint가 필요 없는 노드의 더 강한 비활성화 |
| `checkpoint_restore` | 허용 | 허용 | 명시적으로 켤 수 있지만 비지원. 신뢰·정책 책임은 운영자에게 있음 |

이 설정과 기본값은 지원 계열 기준으로 **1.35.9, 1.36.6, 1.37.0**에 도입됐고 이후 해당 branch의 patch release에도 포함된다.[1] 업그레이드 대상은 가능한 한 현재 지원 branch의 최신 patch로 잡아야 한다. 특히 1.35와 1.36의 그보다 이른 patch는 CRIU를 사용할 수 있을 때 restore가 기본 활성화될 수 있으므로 “1.36이니까 안전하다”처럼 minor version만 비교하면 안 된다.

기존 `enable_criu_support`는 deprecated 설정이다. `true`라고 해서 `checkpoint_only`를 뒤집어 restore를 켜지는 않는다. 반대로 `false`이면 새 설정이 없는 오래된 build에서도 checkpoint와 restore가 모두 비활성화된 것으로 판단할 수 있다. 현재 문서상 `false`는 `container_level_enabled = "none"`으로 변환된다.[3]

또 하나의 함정은 CRIU 실행 파일 유무다. CRI-O가 자신의 `PATH`에서 `criu`를 찾지 못하면 정상 daemon 시작을 막지 않고 checkpoint/restore 기능을 비활성화한다.[1] 이것은 우연히 restore가 실행되지 않는 상태일 수는 있지만, 의도한 정책은 명시 설정과 effective config로 증명해야 한다. 패키지나 `PATH`가 나중에 바뀌면 동작이 달라질 수 있으므로 명시 설정으로 경계를 고정하고 effective config를 확인해야 한다.

## 실행 중인 daemon 기준의 노드 점검안

공식 발표가 제시한 확인 명령은 `crio status config`다. 이 명령은 실행 중인 daemon의 구성을 조회하므로 `/etc/crio/crio.conf` 하나를 grep하는 것보다 우선한다.[1]

다음은 노드에서 수동 실행할 **미실행 점검안**이다.

```bash
set -euo pipefail

sudo crio --version
sudo crio status config \
  | grep -E '^(enable_criu_support|container_level_enabled)[[:space:]]*='
```

권장되는 checkpoint-only 출력은 다음 두 줄이다.

```text
enable_criu_support = true
container_level_enabled = "checkpoint_only"
```

이 조합에서는 checkpoint 생성은 가능하고 컨테이너 단위 restore는 비활성화된다. `container_level_enabled = "none"`도 restore를 막지만 checkpoint 생성까지 중단한다. `enable_criu_support = false`만 보이는 오래된 build 역시 두 기능이 비활성화된 상태다.[1]

반대로 다음 조합이면 restore가 명시적으로 켜져 있다.

```text
enable_criu_support = true
container_level_enabled = "checkpoint_restore"
```

이 경우 “설정상 가능”과 “프로젝트가 지원”을 혼동하면 안 된다. 기능은 작동할 수 있지만 비지원이며, checkpoint 입력의 신뢰성, 저장된 privilege와 목적지 정책의 적합성, 사고 책임을 운영자가 감당해야 한다. 일반 다중 tenant Kubernetes 노드에서는 `checkpoint_only` 또는 `none`으로 바꾸는 쪽을 우선 검토해야 한다.

노드 한 대의 결과로 클러스터 전체를 판정해서도 안 된다. MachineConfig, ignition, cloud-init, image bake, systemd drop-in, 배포판 패키징이 node pool마다 다를 수 있다. 최소 수집 단위는 다음과 같다.

| 증거 | 기록할 값 |
|---|---|
| 노드 식별 | node name, pool/role, OS image, kernel |
| Kubernetes/CRI | kubelet version, `containerRuntimeVersion`, CRI-O 상세 버전 |
| effective config | 두 설정의 실제 출력, 수집 시각 |
| 시작 인자 | systemd unit과 drop-in, CRI-O command line |
| 구성 출처 | main config와 `crio.conf.d` 파일 목록, 구성 관리 revision |
| CRIU/runtime | CRIU 설치 여부·버전, 사용 중인 OCI runtime과 checkpoint 지원 여부 |

Kubernetes에서 우선 대상 노드를 나누는 **미실행 인벤토리 예시**는 다음과 같다.

```bash
set -euo pipefail

kubectl get nodes \
  -o custom-columns='NAME:.metadata.name,KUBELET:.status.nodeInfo.kubeletVersion,CRI:.status.nodeInfo.containerRuntimeVersion,OS:.status.nodeInfo.osImage'
```

그다음 SSH, node debug, 구성 관리 agent처럼 조직이 승인한 경로로 각 CRI-O 노드에서 `crio status config`를 수집한다. 비밀이나 전체 daemon 구성을 중앙 로그에 그대로 남기지 말고 필요한 키, 버전, node identity, 수집 시각만 구조화하는 편이 낫다.

## effective state까지 확인하는 변경 절차

표준 TOML 조각은 다음과 같다.

```toml
[crio.checkpoint_restore]
container_level_enabled = "checkpoint_only"
```

하지만 어느 파일에 둘지는 배포 방식에 따라 다르다. CRI-O 기본 구성 파일은 `/etc/crio/crio.conf`이지만 drop-in과 command-line flag가 우선할 수 있고, Kubernetes 배포판이 파일을 재생성할 수도 있다.[3] 사람이 노드에서 임시 수정하기보다 MachineConfig, Ansible, image pipeline 등 authoritative source를 고쳐 drift가 다시 restore를 켜지 않도록 해야 한다.

변경 전후 절차는 다음 순서가 안전하다.

1. CRI-O patch version과 현재 effective config를 node별로 수집한다.
2. `checkpoint_restore`인 node를 workload 신뢰 수준과 node pool별로 격리해 우선순위를 정한다.
3. 지원 branch의 최신 patch로 올리고 authoritative config를 `checkpoint_only` 또는 `none`으로 고정한다.
4. 배포판 절차에 따라 drain·restart·uncordon을 수행하되, 동시에 너무 많은 node를 비우지 않는다.
5. restart 뒤 `crio status config`를 다시 읽어 의도한 값이 **실제로 적용됐는지** 확인한다.
6. checkpoint 생성이 필요한 환경은 별도 테스트 workload에서 생성 경로만 확인한다.
7. restore 차단은 안전한 fixture로 검증하되 운영 checkpoint나 민감 메모리를 시험 데이터로 쓰지 않는다.
8. node pool 전체의 결과와 예외 승인, 설정 revision을 변경 기록에 묶는다.

`crio.conf` 문서는 일부 옵션만 SIGHUP live reload를 지원하며 그런 항목은 문서에 명시한다고 설명한다.[3] `container_level_enabled` 변경에 대해 무리하게 live reload를 가정하지 말고, 사용하는 release·배포판의 restart 요구사항을 확인해야 한다. 재시작이 필요하다면 PodDisruptionBudget, control-plane quorum, drain 불가 workload를 포함한 일반 node 유지보수 절차를 따른다.

## checkpoint 생성은 계속 지원되지만 artifact는 민감 데이터다

restore를 닫아도 checkpoint 생성의 보안 책임은 사라지지 않는다. Kubernetes의 kubelet checkpoint API는 컨테이너의 상태 복사본을 만들며, 일반적으로 프로세스 메모리 페이지 전체가 archive에 들어간다. 메모리에는 평문 secret, 세션 token, 암호화 key, 고객 데이터가 있을 수 있다. Kubernetes 문서는 기본 checkpoint 위치를 kubelet root 아래의 `checkpoints` 디렉터리로 설명하고, archive 접근과 다른 시스템으로의 이전에 주의하라고 경고한다.[4]

따라서 포렌식 checkpoint를 유지한다면 다음 통제를 별도 운영해야 한다.

- kubelet checkpoint API의 인증·인가 주체를 최소화한다.
- `/var/lib/kubelet/checkpoints`와 실제 배포판 경로의 소유권·mode를 점검한다.
- archive를 일반 이미지 registry나 공용 object storage에 무심코 업로드하지 않는다.
- 전송·보관 암호화, 짧은 retention, 삭제 증거, 접근 감사를 적용한다.
- 분석은 격리된 환경에서 수행하고 archive를 untrusted tar처럼 다룬다.
- 분석 도구와 압축 해제 경로의 path traversal·symlink 처리도 검토한다.

`checkpoint_only`는 restore 공격면을 닫는 설정이지 checkpoint 기밀성에는 별도 접근·보관·삭제 정책이 필요하다. 반대로 `none`은 해당 노드에서 생성까지 막으므로 incident response 절차가 포렌식 checkpoint에 의존한다면 기능 상실을 우선 평가해야 한다.

## KEP-5823은 방향이지 현재 지원 기능과 구별되는 향후 방향이다

Kubernetes는 KEP-5823에서 Pod-level checkpoint/restore를 설계하고 있다. 제안은 CRI에 `CheckpointPod`, `RestorePod` RPC를 추가하고, namespace 범위 checkpoint resource와 restore 권한, 캡처한 Pod spec을 바탕으로 한 검증을 Kubernetes workload 모델 안에 넣는 방향이다. 개별 컨테이너 image를 일반 생성 경로에 끼워 넣는 것보다 승인과 lifecycle 경계를 명시하려는 시도다.[5]

하지만 이를 “곧바로 안전한 restore가 생겼다”로 읽으면 안 된다. KEP 문서의 초기 범위에는 같은 node에서의 restore가 중심이고, cross-node restore, live migration, 같은 Pod UID로의 in-place restore, 공유 메모리·volume, device와 GPU 상태, 분산 multi-Pod checkpoint, 이질적인 kernel·runtime 간 portability 등이 non-goal 또는 후속 작업으로 남아 있다.[5]

더 중요한 운영 결론은 상태 구분이다. KEP-5823은 진행 중인 upstream 작업이며, runtime도 새 RPC를 구현해야 한다. CRI-O의 12월 발표 역시 Pod-level 작업을 **아직 지원 기능 발표가 아닌 진행 중인 방향**으로 명시한다.[1] 따라서 현재 컨테이너 단위 restore를 켜 둔 채 “Pod-level이 대신 보호해 줄 것”이라고 기대해서는 안 된다. 현재 노드는 현재 설정으로 보호하고, Pod-level 기능은 해당 Kubernetes release의 feature state, CRI-O 구현 상태, 권한 모델과 테스트 결과가 갖춰진 뒤 별도 도입 판단을 내려야 한다.

## 운영 판정표

마지막으로 노드 상태를 네 가지로 나누면 대응이 명확해진다.

| 관찰 상태 | 판정 | 다음 조치 |
|---|---|---|
| 현재 patch + `checkpoint_only` | restore 차단, checkpoint 유지 | effective config 증거 보존, drift 감시 |
| 현재 patch + `none` 또는 deprecated flag `false` | 두 기능 차단 | 포렌식 요구사항과 일치하는지 확인 |
| `checkpoint_restore` | restore 활성, 비지원 | 신속히 변경 승인·node 순차 전환 |
| 1.35.8/1.36.5 이하처럼 이전 patch | 기본값과 취약 경로 위험을 별도 확인 | 지원 branch 최신 patch로 올리고 effective config 재검증 |

이 판정에는 두 개의 독립 조건이 있다. **버전이 충분한가**와 **실행 중 설정이 restore를 차단하는가**다. 버전만 올려도 command-line이나 drop-in이 `checkpoint_restore`로 덮어쓸 수 있고, 설정 파일만 바꿔도 daemon이 아직 이전 상태로 실행 중일 수 있다. 둘을 함께 확인해야 한다.

## 결론

CRI-O가 끝낸 것은 checkpoint 생성 전체가 아니라 **기존 컨테이너 단위 restore에 대한 지원 약속**이다. 이유는 checkpoint가 단순 파일시스템 이미지가 아니라 privilege, UID, `NoNewPrivs`, seccomp, 메모리와 프로세스 상태를 담고 있으며, 기존 restore 경로가 이를 목적지 Pod 정책과 안전하게 조정하거나 신뢰된 입력만 받도록 강제할 수 없기 때문이다.

운영 기준은 명확하다. 1.35.9, 1.36.6, 1.37.0과 이후 지원 patch의 기본값은 `checkpoint_only`지만 기본값을 믿지 말고 각 노드에서 `crio status config`로 effective state를 확인한다. `checkpoint_only`는 생성은 유지하고 restore를 막으며, `none`은 둘 다 막는다. `checkpoint_restore`는 명시 활성화할 수 있어도 비지원이다.

이 결정은 CRIU 전반의 취약점 선언도, Podman을 포함한 생태계 전체의 정책도 아니다. KEP-5823의 Pod-level checkpoint/restore는 더 분명한 승인·정책 경계를 향한 진행 중 작업이며 현재 운영 노드는 effective config로 보호해야 한다. 지금 필요한 조치는 과장된 기술 폐기 선언이 아니라 node별 버전과 daemon effective config를 연속 원장으로 남기고, restore가 차단된 상태를 재시작 뒤에도 다시 증명하는 것이다.

## Sources

[1] https://www.cncf.io/blog/2026/12/04/cri-o-ended-support-for-container-level-restore/
[2] https://github.com/cri-o/cri-o/security/advisories/GHSA-pgj4-7h26-2r47
[3] https://github.com/cri-o/cri-o/blob/main/docs/crio.conf.5.md
[4] https://kubernetes.io/docs/reference/node/kubelet-checkpoint-api
[5] https://github.com/kubernetes/enhancements/tree/master/keps/sig-node/5823-pod-level-checkpoint-restore
