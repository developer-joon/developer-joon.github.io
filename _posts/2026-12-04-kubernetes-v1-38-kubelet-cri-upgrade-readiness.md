---
title: 'Kubernetes v1.38 사전 점검: kubelet보다 컨테이너 런타임을 먼저 확인해야 하는 이유'
date: 2026-12-04 04:10:00 +0900
categories: ["개발/인프라"]
description: '아직 GA가 아닌 Kubernetes v1.38을 앞두고 CRI RuntimeConfig, 런타임 기동 순서, cgroup v1, LimitedSwap을 중심으로 노드 업그레이드의 실패 경계를 점검한다.'
featured_image: 'https://picsum.photos/seed/kubernetes-v1-38-kubelet-cri-upgrade-readiness/1600/900'
tags: [kubernetes, kubelet, cri, containerd, cri-o, cgroup, limitedswap, upgrade]
---

![고층 건물이 빼곡한 도시 전경](https://picsum.photos/seed/kubernetes-v1-38-kubelet-cri-upgrade-readiness/1600/900)

Kubernetes v1.38 업그레이드의 선행 검사는 kubelet 바이너리가 아니라 **각 노드의 컨테이너 런타임이 CRI `RuntimeConfig` RPC로 cgroup driver를 응답할 수 있는지, 그리고 kubelet 기동 전에 준비되는지**다. v1.38 사전 예고는 런타임에서 cgroup driver를 읽지 못하면 kubelet이 노드를 등록하기도 전에 종료될 수 있다고 경고한다.[1]

다만 2026년 12월 4일 KST 기준 v1.38은 GA가 아니다. 공식 stable 포인터는 `v1.37.3`이고,[2] v1.38.0 목표일은 12월 16일이다.[3] 현재 공개된 v1.38 변경 로그도 `v1.38.0-beta.0`까지를 담고 있다.[4] 따라서 이 글은 “v1.38에서 이미 이렇게 동작한다”는 완료 보고가 아니라, 사전 예고와 설계 문서를 바탕으로 한 **업그레이드 준비안**이다. 최종 동작과 런타임 최소 버전은 GA 릴리스 노트, 태그, 병합된 변경을 다시 대조해야 한다.

특히 사전 예고가 연결한 `kubernetes/kubernetes#136731`은 이 글의 기준 시점에 아직 병합되지 않았다. PR 설명은 `LegacyCgroupDriverFallback`의 기본값을 바꾸는 방향을 보여 주지만, 미병합 PR을 릴리스된 구현처럼 취급해서는 안 된다.[5] 그래서 아래 절차는 확정된 배포 명령이 아니라 **실패 가능성을 먼저 드러내기 위한 제안 검증안**으로 읽어야 한다.

## 1. 상태표: 확정·예정·임시 우회로를 섞지 않는다

v1.38 관련 문장을 한 덩어리로 읽으면 준비 순서가 흐려진다. 운영자가 구분해야 할 상태는 다음과 같다.

| 항목 | 2026-12-04 기준 상태 | 지금 할 일 |
|---|---|---|
| Kubernetes stable | `v1.37.3` | 운영 기준 버전과 공급자 지원 범위를 유지한다 |
| v1.38.0 | 12월 16일 GA 목표, 아직 Pre-GA | GA 태그와 최종 릴리스 노트를 기다린다 |
| CRI `RuntimeConfig` 기반 cgroup driver 선택 | KEP-4033의 기존 설계·GA 방향 | 모든 노드 런타임의 RPC 지원을 조사한다 |
| legacy cgroup driver fallback 기본 비활성화 | v1.38 사전 예고, 구현 PR 미병합 | 확정 변경으로 단정하지 말고 후보 빌드에서 검증한다 |
| `LegacyCgroupDriverFallback` | 임시 호환 경로로 예고 | 장기 해법이 아니라 긴급 복구 옵션으로만 검토한다 |
| Pod-level resources stable 승격 | “expected” | GA 릴리스 노트에서 실제 승격을 확인한다 |
| LimitedSwap 동작 변경 | v1.38 예정 breaking change | 해당 노드와 워크로드를 미리 찾는다 |
| cgroup v1 제거 | 미래 릴리스 계획 | `failCgroupV1: false`를 영구 해법으로 삼지 않는다 |
| EvictionRequest API | alpha 후보 | 운영 drain 절차를 당장 교체하지 않는다 |

여기서 가장 중요한 구분은 **KEP의 설계**, **사전 예고의 예정 사항**, **병합된 코드**, **릴리스 태그의 실제 동작**이다. KEP-4033은 런타임을 cgroup driver의 단일 진실 원천으로 만들고 kubelet과 런타임의 설정 불일치를 없애려는 설계를 설명한다.[6] 그러나 KEP가 목표를 설명한다는 사실만으로 특정 v1.38 빌드가 모든 제거 동작을 포함한다고 증명되지는 않는다.

같은 이유로 v1.38 준비를 kube-proxy IPVS 종료 작업과 묶지 않는다. IPVS의 단계적 비활성화·제거 일정과 nftables 전환은 별도 변화 축이다. 이미 네트워크 데이터 플레인 전환을 끝냈더라도 CRI RPC와 노드 부팅 순서 문제는 남고, 반대로 런타임을 최신화했다고 IPVS 전환이 끝나는 것도 아니다. 이번 점검 범위는 **노드의 kubelet↔CRI 계약과 자원 관리 경계**다.

업그레이드 티켓에는 최소한 네 개의 기준 시점을 기록한다.

1. 조사 시점의 stable 버전
2. 시험한 정확한 v1.38 prerelease 태그 또는 digest
3. 확인한 `kubernetes/kubernetes#136731`의 병합 여부와 merge SHA
4. 최종 승인에 사용한 GA 릴리스 노트의 리비전

이 네 값이 없으면 “v1.38 테스트 완료”라는 문장은 재현할 수 없다. beta.0에서 통과한 결과를 GA에 자동 승계해서도 안 된다.

## 2. kubelet보다 런타임이 먼저인 이유: 설정 문제가 시작 의존성으로 바뀐다

기존 노드에서는 kubelet 설정 파일의 `cgroupDriver` 또는 관련 플래그와 컨테이너 런타임 설정을 사람이 맞췄다. 둘이 `systemd`와 `cgroupfs`로 갈리면 컨테이너 생성 실패나 일관되지 않은 자원 관리가 생길 수 있었다. KEP-4033은 이 이중 설정을 없애기 위해 CRI에 `RuntimeConfig` RPC를 추가하고, 런타임이 권장 cgroup driver를 kubelet에 알려 주도록 설계했다.[6]

이 구조에서는 시작 순서가 의미를 갖는다.

```text
container runtime socket 준비
        ↓
CRI RuntimeConfig 요청 성공
        ↓
kubelet container manager 초기화
        ↓
노드 등록과 상태 보고
        ↓
Pod 수용
```

사전 예고의 v1.38 방향대로 legacy fallback이 기본 비활성화되면, 첫 두 단계가 실패할 때 kubelet은 설정 파일의 값을 대신 쓰지 않는다. 재시도 뒤에도 cgroup driver를 읽지 못하면 kubelet이 종료되고, 새 노드는 등록되지 않거나 기존 노드는 `NotReady`로 남을 수 있다.[1] 즉 “런타임이 조금 늦게 떠도 kubelet이 나중에 연결하겠지”라는 부팅 가정이 더는 안전하지 않다.

여기에는 세 가지 서로 다른 실패가 있다.

- **기능 부재**: 오래된 런타임이 `RuntimeConfig` RPC를 구현하지 않는다.
- **가용성 실패**: 지원하는 런타임이지만 kubelet 시작 시점에 socket이 아직 준비되지 않았다.
- **응답 오류**: socket 연결은 되지만 RPC가 timeout·오류를 반환하거나 유효한 cgroup driver를 주지 않는다.

버전 문자열만 수집하면 첫 번째의 후보만 좁힐 수 있다. 실제 RPC 성공을 확인해야 세 경계를 나눌 수 있다. KEP는 실무상 하한으로 containerd v2.0 또는 CRI-O v1.28을 언급하지만,[6] 배포판 backport와 관리형 서비스의 패키징이 다를 수 있다. 따라서 “containerd 2.x”라는 이름 대신 **노드에서 실행 중인 실제 패키지 빌드와 CRI 응답**을 증거로 남겨야 한다.

또 하나의 함정은 kubelet 설정에 `cgroupDriver: systemd`가 남아 있으면 안전하다고 생각하는 것이다. 사전 예고는 이 필드를 deprecated로 만들고, legacy 경로를 명시적으로 다시 켜지 않으면 kubelet이 해당 필드를 거부하는 방향을 설명한다.[1] 반대로 fallback을 켠 상태에서는 설정값이 런타임과 어긋나는 오래된 위험이 다시 생긴다. 임시 우회가 성공하더라도 “호환성 확보”가 아니라 “교체 시간을 번 것”으로 기록해야 한다.

## 3. 노드 인벤토리는 버전표가 아니라 실행 계약을 수집한다

업그레이드 전에 노드별로 다음 필드를 한 행에 묶는다.

| 필드 | 이유 |
|---|---|
| cluster / node / node pool | 실패 범위와 소유자를 연결한다 |
| OS image와 kernel | cgroup v1/v2와 배포판 차이를 찾는다 |
| cgroup filesystem mode | v1 제거 준비와 LimitedSwap 전제 조건을 가른다 |
| kubelet 실제 버전과 실행 인자 | 선언 파일과 실행 상태의 차이를 찾는다 |
| CRI endpoint | 잘못된 socket을 시험하는 일을 막는다 |
| runtime 이름·전체 버전·패키지 빌드 | backport와 공급자 차이를 보존한다 |
| `RuntimeConfig` RPC 결과 | 기능 지원을 직접 확인한다 |
| runtime/kubelet systemd ordering | 재부팅 시 경합을 찾는다 |
| kubelet `cgroupDriver` 선언 위치 | 제거·거부될 legacy 설정을 찾는다 |
| fallback feature gate | 임시 우회 사용 노드를 분리한다 |
| `failCgroupV1` | 미래 제거에 막힐 노드를 찾는다 |
| `LimitedSwap`과 swap 설정 | 동작 변경 대상 워크로드를 찾는다 |

아래는 **실행하지 않은 제안 예시**다. 명령 이름과 출력 필드는 설치된 `crictl`·런타임 버전에 따라 다를 수 있으므로, 승인된 비운영 노드에서 먼저 확인해야 한다.

```bash
# 제안 예시(미실행): 읽기 전용 노드 증거 수집
set -euo pipefail

node=${1:?usage: collect-node-readiness NODE_NAME}
out=${2:?usage: collect-node-readiness NODE_NAME OUT_DIR}
mkdir -p -- "$out"

kubectl get node "$node" -o json > "$out/node.json"
kubectl get node "$node" \
  -o jsonpath='{.status.nodeInfo.kubeletVersion}{"\n"}{.status.nodeInfo.containerRuntimeVersion}{"\n"}' \
  > "$out/node-versions.txt"

# 아래 명령은 대상 노드의 승인된 관리 세션에서 실행한다.
uname -a > "$out/uname.txt"
stat -fc '%T' /sys/fs/cgroup > "$out/cgroup-fs.txt"
systemctl show containerd.service kubelet.service \
  -p Id -p ActiveState -p SubState -p After -p Requires -p Wants \
  > "$out/systemd-ordering.txt"
systemctl cat kubelet.service > "$out/kubelet-unit.txt"
crictl --runtime-endpoint unix:///run/containerd/containerd.sock info \
  > "$out/crictl-info.json"
```

이 예시는 `systemctl is-active`가 성공했다는 이유만으로 RPC가 준비됐다고 판정하지 않는다. 서비스의 active 상태, socket 존재, CRI 호출 성공은 서로 다른 증거다. 또한 endpoint를 자동 탐지에 맡기지 않고 kubelet이 실제 사용하는 endpoint와 맞춰야 한다. containerd가 아닌 CRI-O를 쓰는 노드에는 해당 socket을 그대로 복사하면 안 된다.

`crictl info`의 JSON 형태만 보고 `RuntimeConfig` RPC 지원을 단정하는 것도 위험하다. 현재 도구가 구체적인 RPC를 호출하는지, 단지 다른 상태 API의 결과를 보여 주는지 확인해야 한다. 가장 신뢰할 수 있는 검증은 **후보 kubelet이 실제 런타임 endpoint에 연결해 시작하는 canary**다. 다만 canary까지 가기 전에 RPC 미지원 노드를 제거하면 변경 창의 실패를 크게 줄일 수 있다.

인벤토리 결과는 세 집합으로 분류한다.

- **A: 사전 조건 충족 후보** — cgroup v2, RPC 지원 증거, 올바른 시작 순서, legacy 필드 없음
- **B: 수정 뒤 재검증** — 런타임은 지원하지만 unit ordering·설정 템플릿·swap 정책을 고쳐야 함
- **C: 업그레이드 차단** — RPC 미지원, cgroup v1 전환 계획 없음, 공급자 지원 버전 미확정

미응답 노드를 A로 넣지 않는 fail-closed 규칙이 필요하다. 인벤토리 수집 실패는 “문제 없음”이 아니라 “판정 불가”다.

## 4. 재부팅 canary로 런타임 기동 순서와 롤백 경로를 함께 시험한다

서비스가 지금 정상이라는 사실은 재부팅 후 시작 순서를 증명하지 않는다. 런타임이 이미 떠 있는 상태에서 kubelet만 재시작하면 가장 위험한 경합을 건너뛴다. 그래서 canary는 최소 세 경로를 분리해야 한다.

1. 런타임이 준비된 상태에서 kubelet만 재시작
2. 런타임과 kubelet을 순서대로 재시작
3. 노드를 실제로 재부팅해 unit dependency와 socket 준비 경합 검증

아래는 **실행하지 않은 systemd 설정 제안 예시**다. unit 이름과 공급자 drop-in을 덮어쓰지 않는지 먼저 검토해야 하며, 그대로 운영에 적용해서는 안 된다.

```ini
# 제안 예시(미실행): kubelet.service.d/20-runtime-ordering.conf
[Unit]
Requires=containerd.service
After=containerd.service
```

`After=`는 순서만 지정하고 런타임 준비 완료까지 보장하지 않는다. `Requires=`도 프로세스가 시작됐다는 사실만 연결할 뿐, CRI가 응답 가능한 시점을 증명하지 않는다. 런타임 unit의 readiness 모델, socket activation, restart policy, kubelet의 재시도·종료 동작을 함께 관찰해야 한다. CRI-O를 쓰면 unit 이름부터 달라진다.

canary 절차는 다음처럼 구성할 수 있다.

- 노드를 `cordon`하고 PodDisruptionBudget과 drain 영향부터 확인한다.
- eviction이 막히면 강제로 밀어내지 말고 해당 워크로드 소유자에게 넘긴다.
- 변경 전 kubelet·런타임 로그, unit dependency, 노드 condition을 저장한다.
- 런타임을 목표 빌드로 올리고 `RuntimeConfig` 응답을 재확인한다.
- 후보 kubelet과 정확한 feature gate를 적용한다.
- kubelet 재시작, 두 서비스 순차 재시작, 전체 재부팅을 각각 시험한다.
- 매 단계에서 Node `Ready`, 런타임 RPC, Pod sandbox 생성, 기존 Pod 재연결을 확인한다.
- 실패하면 같은 노드에서 즉시 설정을 덧대기보다 승인된 rollback 이미지와 설정으로 복귀한다.

**실행하지 않은 제안 관찰 명령**은 다음과 같다.

```bash
# 제안 예시(미실행): canary 관찰용, 변경 명령 아님
set -euo pipefail

journalctl -u containerd.service -u kubelet.service \
  --since '10 minutes ago' --no-pager > runtime-kubelet-journal.txt

kubectl get node "$NODE" -o json > node-after.json
kubectl get pods -A --field-selector "spec.nodeName=$NODE" -o wide \
  > pods-after.txt
kubectl describe node "$NODE" > node-describe-after.txt
```

성공 기준은 “kubelet 프로세스가 떠 있다”가 아니다. 정해진 시간 안에 CRI 조회가 성공하고, 노드가 `Ready`가 되며, sandbox·container 생성이 가능하고, 예상하지 않은 반복 재시작이 없어야 한다. 반대로 다음 중 하나면 승격을 중단한다.

- kubelet이 `RuntimeConfig` 조회 실패로 종료하거나 restart loop에 들어간다.
- 노드 등록 또는 `Ready` 복귀 시간이 사전 기준을 넘는다.
- 일부 node pool에서만 legacy fallback 없이는 시작하지 못한다.
- runtime과 kubelet이 서로 다른 cgroup driver를 보고한다.
- 로그·노드 상태 수집이 끊겨 실패 여부를 판정할 수 없다.

rollback도 두 종류로 나눠야 한다. kubelet만 이전 버전으로 내리는 **바이너리 롤백**과, 런타임·unit·kubelet 설정을 함께 되돌리는 **노드 계약 롤백**이다. 새 런타임을 남긴 채 kubelet만 내릴 때 버전 skew가 지원되는지, 이전 kubelet이 런타임 응답을 무시하고 기존 `cgroupDriver`를 다시 쓰는지 확인해야 한다. “상태가 없는 기능이니 다운그레이드가 쉽다”는 가정 대신 재부팅 왕복으로 증명한다.

## 5. cgroup v1과 LimitedSwap은 같은 노드 자원 변경이지만 별도 게이트다

v1.38 사전 예고는 cgroup v1과 swap을 같은 글에서 다루지만 위험은 다르다. cgroup v1은 **노드가 kubelet을 시작할 수 있는가**의 문제이고, LimitedSwap 변경은 **시작된 Pod에 얼마의 swap을 허용하는가**의 문제다.

cgroup v1 지원은 단계적으로 제거되고 있다. v1.35부터 cgroup v1 노드에서는 기본적으로 kubelet 시작이 실패하며, `failCgroupV1: false`로 임시 허용할 수 있다. 사전 예고는 이 옵션이 v1.38에도 남지만 향후 cgroup v1 지원 자체가 제거될 계획이므로 단기 우회로만 보라고 안내한다.[1] cgroup v2 전환 문서는 OS와 런타임이 모두 cgroup v2를 지원해야 하며, 전환 전에 노드를 drain하고 cordon하는 절차를 권고한다.[7]

따라서 `failCgroupV1: false`가 있는 노드는 “v1.38 준비 완료”가 아니라 별도 부채 목록이다. 관리형 Kubernetes라면 노드 이미지 교체 방식과 공급자 지원 일정을 따라야 하고, 직접 관리한다면 kernel·systemd·런타임·kubelet을 한 묶음으로 검증해야 한다.

LimitedSwap 쪽 변화는 더 미묘하다. Linux cgroup v2 노드에서 LimitedSwap을 쓰고 Pod-level memory request와 limit가 같으면, 사전 예고상 Pod와 그 안의 모든 컨테이너에 허용되는 swap이 0이 된다. 컨테이너 수준 request가 limit보다 작더라도 Pod-level 값이 같은 결과를 바꾸지 않는다.[1] Pod-level resources 자체는 CPU·memory·hugepages의 request와 limit를 Pod 전체에 지정하는 기능이며, v1.38에서 stable 승격이 예상될 뿐 아직 확정된 GA 결과가 아니다.[8]

다음 두 Pod는 겉보기보다 다른 검증이 필요하다.

```yaml
# 제안 예시(미실행): v1.38 후보 빌드에서만 시험할 fixture
apiVersion: v1
kind: Pod
metadata:
  name: pod-level-no-swap-candidate
spec:
  resources:
    requests:
      memory: "1Gi"
    limits:
      memory: "1Gi"
  containers:
    - name: worker
      image: example.invalid/worker@sha256:REPLACE_WITH_APPROVED_DIGEST
      resources:
        requests:
          memory: "256Mi"
        limits:
          memory: "768Mi"
```

Pod-level request와 limit가 같으므로, 예고된 동작에서는 컨테이너의 여유 폭과 무관하게 swap 0이 예상된다. 하지만 이 manifest는 실행하지 않았고 이미지 digest도 placeholder다. 실제 시험에서는 승인된 내부 fixture로 교체하고, feature gate와 후보 태그를 고정해야 한다.

검증 대상은 manifest만이 아니다.

- `pod.spec.resources`를 쓰는 워크로드
- container request/limit만 보고 swap 여유를 계산하던 정책
- JVM, 데이터 처리기, 빌드 worker처럼 swap에 기대는 프로세스
- 노드의 `swapBehavior: LimitedSwap` 설정
- cgroup의 `memory.swap.max` 실효값
- swap-in/out, OOM kill, latency tail, restart 증가

성공 기준은 “Pod가 Running”보다 강해야 한다. 실제 cgroup 값이 예상과 일치하고, 부하 중 OOM·지연·재시작이 승인 기준 안에 있어야 한다. swap이 0이 된 워크로드를 발견했을 때 무조건 Pod-level limit을 늘리는 것도 해법이 아니다. 스케줄링 request, 노드 밀도, OOM 위험이 함께 바뀌므로 애플리케이션 소유자와 용량 계획을 다시 승인해야 한다.

## 6. kubectl·admission·새 기능은 노드 차단 항목과 분리해 확인한다

CRI가 가장 큰 노드 부팅 경계라고 해서 다른 변경을 놓쳐도 된다는 뜻은 아니다. 다만 업그레이드 게이트를 성격별로 나누면 우선순위가 선명해진다.

### kubectl WebSocket 환경변수

사전 예고는 `KUBECTL_REMOTE_COMMAND_WEBSOCKETS`와 `KUBECTL_PORT_FORWARD_WEBSOCKETS`를 v1.38에서 제거할 예정이라고 설명한다. kubectl은 WebSocket을 먼저 시도하고 필요하면 SPDY로 fallback하므로, CI와 운영 스크립트에 두 변수가 남아 있다면 제거 후보로 조사한다.[1] 환경변수 삭제 전에는 프록시·방화벽·API gateway가 WebSocket을 허용하는지 `exec`, `attach`, `cp`, `port-forward` 경로별로 시험해야 한다.

### kuberc allowlist

`kubectl.config.k8s.io/v1beta1`의 credential plugin allowlist에서 `name`은 `command`의 alias였고 v1.36부터 deprecated였다. stable 승격이 예상되는 v1 API에는 `name`이 들어가지 않을 예정이므로 `command`로 바꾸는 준비가 필요하다.[1] 이것도 stable 승격이 확정됐다는 뜻은 아니다. 최종 API와 변환 경로는 GA 문서에서 다시 확인한다.

### admission webhook의 review virtual resources

v1.37부터 기본 활성화된 `ExcludeAdmissionWebhookVirtualResources` 때문에 TokenReview, SubjectAccessReview 계열의 virtual write는 admission webhook으로 전달되지 않는다. 현재 gate를 꺼서 시간을 벌 수 있다고 해도 stable 승격 시 locked-on 될 계획이므로, webhook이 이 요청을 감사·정책 집행 경로로 사용했는지 찾아야 한다.[1] 중요한 점은 webhook을 우회하는 review API 호출이 곧 인증·인가 자체를 우회한다는 뜻은 아니라는 것이다. admission 관측 경로와 Kubernetes의 실제 인증·인가 결정을 혼동하지 않는다.

### DRA partitionable devices와 EvictionRequest

분할 가능한 장치 지원은 GPU 같은 물리 장치를 전체 장치와 작은 partition으로 함께 광고하고, scheduler가 물리 장치 제약에 맞는 조합만 할당하도록 하는 DRA 기능이다. v1.38에서 stable 승격이 예상되지만 확정 약속은 아니다.[9] GPU operator와 DRA driver의 지원 행렬, 기존 claim 호환성, topology와 capacity 보고를 별도 canary에서 검증해야 한다.

EvictionRequest는 애플리케이션이나 controller가 eviction 전에 준비 작업에 참여하도록 하는 alpha 후보 API다. responder가 완료하지 못하면 기존 API-initiated eviction으로 fallback할 수 있고, PodDisruptionBudget을 대체하지 않는다.[10] alpha API와 feature gate가 필요하므로, 현재의 `kubectl drain`, eviction API, PDB 운영 절차를 곧바로 교체해서는 안 된다. 먼저 실험 클러스터에서 timeout·실패 responder·중복 요청·controller 재시작 때의 멱등성을 확인해야 한다.

이 항목들은 한 배포 게이트로 합치지 않는다.

| 게이트 | 실패 영향 | 담당 |
|---|---|---|
| CRI RuntimeConfig·부팅 순서 | 노드 미등록·NotReady | 플랫폼/노드 팀 |
| cgroup v1 전환 | kubelet 시작 실패 | OS/플랫폼 팀 |
| LimitedSwap | OOM·지연·워크로드 재시작 | 플랫폼+애플리케이션 팀 |
| kubectl WebSocket·kuberc | 운영 자동화·개발자 CLI 실패 | 플랫폼 도구 팀 |
| admission review 제외 | 관측·정책 webhook 사각 | 보안/플랫폼 팀 |
| DRA·EvictionRequest | opt-in 기능의 동작 변화 | GPU/워크로드 운영 팀 |

## 7. 최종 배포 게이트: GA를 기다리되 준비는 지금 끝낸다

v1.38 업그레이드를 승인하려면 “공식 블로그를 읽었다”가 아니라 다음 증거가 모두 필요하다.

### GA 전 준비 게이트

- 모든 노드의 runtime 전체 버전, 패키지 빌드, CRI endpoint를 수집했다.
- `RuntimeConfig` 지원 여부를 실제 호출 또는 후보 kubelet canary로 판정했다.
- 미응답·수집 실패 노드를 업그레이드 가능으로 분류하지 않았다.
- kubelet 설정과 부팅 템플릿에서 `cgroupDriver`, 관련 플래그, fallback gate를 검색했다.
- runtime과 kubelet의 systemd dependency, restart policy, socket 준비 시점을 조사했다.
- cgroup v1 노드와 `failCgroupV1: false` 사용 노드를 별도 차단 목록으로 만들었다.
- LimitedSwap과 Pod-level memory 설정을 함께 쓰는 workload를 찾았다.
- CI에서 제거 예정 kubectl 환경변수와 kuberc `name` 필드를 검색했다.
- admission webhook이 review virtual resources에 의존하는지 확인했다.

### GA 확인 게이트

- `stable.txt` 또는 명시적으로 승인한 채널에서 v1.38 GA를 확인했다.
- v1.38.0 태그와 최종 CHANGELOG의 urgent upgrade note를 읽었다.
- 사전 예고의 각 항목이 최종 릴리스에 실제 포함됐는지 대조했다.
- `#136731`의 최종 병합 여부, merge SHA, release-1.38 포함 여부를 확인했다.
- containerd·CRI-O 최소 버전을 최종 릴리스 노트와 공급자 지원표로 확정했다.
- 관리형 Kubernetes라면 제어 플레인·노드 이미지·runtime 조합의 공식 지원을 확인했다.
- 시험 이미지와 바이너리를 mutable tag가 아니라 digest·checksum으로 고정했다.

### canary 승격 게이트

- 한 노드의 kubelet 재시작뿐 아니라 전체 재부팅에서도 runtime이 먼저 준비된다.
- fallback 없이 kubelet이 CRI에서 cgroup driver를 읽고 정상 등록된다.
- 노드 `Ready` 복귀 시간이 변경 전에 정한 상한 안에 든다.
- Pod sandbox·container 생성과 기존 workload 재스케줄이 성공한다.
- cgroup driver 불일치, kubelet restart loop, 예상 밖 `NotReady`가 없다.
- LimitedSwap 대상 fixture의 cgroup 실효값과 OOM·지연 지표가 예상과 맞는다.
- 로그나 지표가 비어 있으면 성공으로 판정하지 않는다.

### 롤백 게이트

- 이전 kubelet·runtime·노드 이미지와 설정을 immutable 식별자로 보존했다.
- kubelet만 내리는 경우와 노드 계약 전체를 되돌리는 경우를 구분했다.
- downgrade 뒤 CRI version skew와 cgroup driver 선택을 재검증했다.
- canary에서 upgrade→reboot→rollback→reboot→upgrade 왕복을 시험했다.
- fallback gate를 켜야만 복구되는 경우 사용 기한과 제거 ticket을 만들었다.
- node pool 전체 확대 전에 최소 한 번의 관찰 창을 통과했다.

권장 배포 순서는 **런타임 호환성 확보 → 부팅 순서 수정 → cgroup v1 제거 → LimitedSwap canary → kubelet canary → node pool 단계 확대**다. Kubernetes 버전과 런타임, OS 이미지, cgroup mode를 한 번에 모두 바꾸면 실패 원인을 분리하기 어렵다. 공급자의 immutable node image 때문에 묶어서 바꿔야 한다면, 적어도 canary node pool과 이전 image로 되돌리는 경로를 별도로 둔다.

이번 변화의 핵심은 단순히 `cgroupDriver` 설정 한 줄이 사라지는 데 있지 않다. cgroup driver의 진실 원천이 kubelet 설정에서 컨테이너 런타임으로 이동하면서, 런타임의 기능과 준비 시점이 kubelet 초기화의 선행 조건이 된다. 따라서 업그레이드 준비의 출발점도 kubelet 패키지 목록이 아니라 **CRI 응답과 재부팅 시 시작 계약**이어야 한다.

아직 v1.38은 GA 전이고, 핵심 fallback 변경 PR도 기준 시점에는 병합되지 않았다. 지금 할 수 있는 올바른 일은 미래 동작을 확정해서 쓰는 것이 아니라, stable v1.37.3 운영 상태를 유지하면서 실패할 노드와 workload를 미리 찾아내는 것이다. GA가 나온 뒤에는 이 준비안을 최종 릴리스 노트와 태그에 다시 대조하고, canary에서 실제 증거가 통과할 때만 확대한다.

## Sources

[1] https://kubernetes.io/blog/2026/11/23/kubernetes-v1-38-sneak-peek/
[2] https://dl.k8s.io/release/stable.txt
[3] https://github.com/kubernetes/sig-release/blob/master/releases/release-1.38/README.md
[4] https://raw.githubusercontent.com/kubernetes/kubernetes/master/CHANGELOG/CHANGELOG-1.38.md
[5] https://github.com/kubernetes/kubernetes/pull/136731
[6] https://github.com/kubernetes/enhancements/blob/master/keps/sig-node/4033-group-driver-detection-over-cri/README.md
[7] https://kubernetes.io/docs/concepts/architecture/cgroups/
[8] https://github.com/kubernetes/enhancements/blob/master/keps/sig-node/2837-pod-level-resource-spec/README.md
[9] https://github.com/kubernetes/enhancements/blob/master/keps/sig-scheduling/4815-dra-partitionable-devices/README.md
[10] https://github.com/kubernetes/enhancements/blob/master/keps/sig-node/4563-eviction-request-api/README.md
