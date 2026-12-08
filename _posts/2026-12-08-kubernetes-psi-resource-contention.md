---
title: 'CPU 사용률은 같은데 왜 느릴까: Kubernetes PSI로 경합을 판별하는 재현 절차'
date: 2026-12-08 01:30:00 +0900
categories: ["개발/인프라"]
description: 'Kubernetes v1.36의 stable kubelet PSI 지표를 kind의 2 CPU busy loop 조건과 Prometheus에서 재현·관찰하고, 노드 경합과 CPU throttling을 구분하기 위한 검증 절차를 정리한다.'
featured_image: 'https://picsum.photos/seed/kubernetes-psi-resource-contention/1600/900'
tags: [kubernetes, psi, kubelet, cgroup-v2, kind, prometheus, observability]
---

![분홍빛 저녁 하늘과 잔잔한 호수](https://picsum.photos/seed/kubernetes-psi-resource-contention/1600/900)

CPU 사용률이 높으면 애플리케이션이 느릴까? 반드시 그렇지는 않다. 두 개의 CPU에서 두 작업이 쉬지 않고 계산하면 사용률은 100%지만 각 작업은 기다리지 않고 계속 전진할 수 있다. 같은 두 CPU에 여섯 작업을 올리면 사용률은 여전히 100%다. 이번에는 네 작업이 실행 순서를 기다린다. 전통적인 사용률 그래프에서는 두 상황이 거의 같아 보이지만 요청 지연시간에는 큰 차이가 날 수 있다.

Linux의 PSI(Pressure Stall Information)는 이 빈칸을 채운다. Kubernetes 공식 실험은 2 CPU로 제한한 kind 워커에서 두 경우 모두 `kubectl top`의 사용량이 **2001m**였지만, CPU `some.avg10` 평균은 각각 **0.33%**와 **99.63%**였다고 보고했다.[1] 핵심은 “CPU를 얼마나 썼는가”가 아니라 “실행할 준비가 된 작업이 CPU를 받지 못해 얼마나 기다렸는가”다.

단, 이 글은 공식 결과를 직접 재실행한 실험 보고서가 아니라 **재현·운영 검증안**이다. 아래 명령과 PromQL은 공식 절차를 바탕으로 정리했다. 2001m, 0.33%, 99.63%는 공식 글의 특정 kind 환경에서 얻은 수치이며, 각 클러스터의 기준선과 경보 임계값은 별도 측정한다.

## Kubernetes v1.36에서 PSI가 달라진 점

kubelet의 PSI 수집 기능은 Kubernetes v1.33에서 처음 제공됐고 v1.36부터 stable이 됐다. v1.36에서는 `KubeletPSI` 기능 게이트가 `true`로 잠겨 더 이상 끌 수 없다. kubelet은 CPU·메모리·I/O 압력을 노드, 파드, 컨테이너 수준에서 수집하며, Summary API와 `/metrics/cadvisor` 두 경로로 내보낸다.[2]

stable이라는 말은 “모든 노드에서 반드시 값이 나온다”는 뜻이 아니다. Linux 커널 4.20 이상, `CONFIG_PSI=y`, 활성화된 PSI, 그리고 cgroup v2가 필요하다. v1.36 kubelet은 OS 수준 지원 여부를 확인해 PSI를 지원하지 않는 노드에서 오해를 부르는 0 시계열을 내보내지 않도록 개선됐다. 따라서 대시보드에서 시계열이 사라졌다면 “압력이 0”이라고 해석하지 말고, 우선 노드 지원 여부와 스크레이프 상태를 분리해서 확인해야 한다.[2]

cgroup v2는 단일 통합 계층에서 자원을 관리하고 cgroup별 `cpu.pressure`, `memory.pressure`, `io.pressure`를 제공한다. Kubernetes 문서가 제시하는 확인법은 다음과 같다. 출력이 `cgroup2fs`여야 cgroup v2다.[3]

```bash
set -euo pipefail
stat -fc %T /sys/fs/cgroup/
cat /proc/pressure/cpu
```

PSI 파일에는 `some`과 `full` 행이 있다. `some`은 적어도 하나의 작업이 해당 자원 때문에 멈춘 시간의 비율이고, `full`은 모든 비유휴 작업이 동시에 멈춘 시간의 비율이다. `avg10`, `avg60`, `avg300`은 각각 최근 10초, 60초, 300초의 경향이며 `total`은 누적 정지 시간이다. 커널 문서에 따르면 시스템 전체 수준의 CPU `full`은 정의되지 않아 0으로 보고된다. 반면 cgroup 단위 PSI에서는 CPU `full`이 의미를 가질 수 있다.[4]

이 구분은 kind 실험을 읽을 때 중요하다. kind 노드는 Docker 컨테이너이므로 워커의 노드 수준 PSI가 호스트 전체 `/proc/pressure/cpu`가 아니라 그 컨테이너의 cgroup에서 나온다. 물리 노드, VM, kind 컨테이너를 한 그래프에서 비교하려면 “노드”라는 이름이 가리키는 cgroup 경계를 우선 확인해야 한다.

## 공식 실험이 보여 준 세 가지 상태

공식 글은 호스트의 CPU 네 개 중 두 개를 control plane에, 나머지 두 개를 worker에 고정했다. 워커에서 busy loop 하나는 CPU 하나를 받을 때 계속 계산한다. 측정 전 60초를 기다리고, 10초마다 12번 `some.avg10`을 읽어 평균을 냈다.[1]

| 경우 | 워크로드 | 워커 CPU 사용량 | CPU pressure | 해석 |
|---|---:|---:|---:|---|
| A | 파드 1개, loop 2개 | 2001m | 0.33% | CPU는 바쁘지만 작업이 거의 기다리지 않음 |
| B | 파드 3개, loop 6개 | 2001m | 99.63% | 같은 사용량에서 runnable 작업이 CPU를 기다림 |
| C | 파드 1개, loop 2개, limit 500m | 약 517m | 75.23% | 노드 여유와 별개로 컨테이너 quota에 막힘 |

A와 B의 비교가 PSI의 가치를 가장 선명하게 보여 준다. A에서는 두 loop가 두 CPU를 하나씩 차지한다. B에서는 여섯 loop가 같은 두 CPU를 공유한다. `kubectl top nodes`는 둘 다 2001m를 보여 주지만, B에서는 거의 항상 적어도 하나의 작업이 기다린다. B의 각 파드 사용량이 616m~708m로 낮아진 현상도 경쟁 때문에 받을 수 있는 몫이 줄어든 결과다.[1]

C는 다른 함정을 보여 준다. 워커에는 CPU가 남아 있는데 파드의 500m limit 때문에 CFS quota를 다 쓴 컨테이너가 다음 기간까지 기다린다. 공식 실험에서는 `container_cpu_cfs_throttled_periods_total`이 1905를 기록했다. 이 경우 노드를 증설해도 limit가 그대로라면 원인이 사라지지 않는다. PSI는 “기다렸다”는 사실을 보여 주지만, 기다림이 이웃 파드와의 노드 경합 때문인지 자신의 CPU limit 때문인지는 PSI 하나로 확정할 수 없다.[1]

## kind에서 재현하는 최소 실험안

다음 절차는 Linux 호스트, Docker, kind, `kubectl`, `jq`, 최소 4 CPU를 전제로 한다. 공식 글은 kind v0.33.0과 Kubernetes v1.36.1을 사용했다. 재현성을 위해 이미지 버전을 고정하고, 로컬 실험이 끝나면 클러스터를 삭제한다. 아래 절차는 이 초안 작성 과정에서 실행하지 않았다.

우선 2노드 클러스터를 만든다.

```yaml
# kind-config.yaml
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
nodes:
  - role: control-plane
  - role: worker
```

```bash
set -euo pipefail
kind create cluster \
  --name psi-demo \
  --image kindest/node:v1.36.1 \
  --config kind-config.yaml \
  --wait 180s

docker update --cpuset-cpus="0,1" psi-demo-control-plane
docker update --cpuset-cpus="2,3" psi-demo-worker
docker exec psi-demo-worker nproc
```

마지막 출력은 `2`여야 한다. `kubectl top`을 함께 비교하려면 metrics-server가 필요하다. kind의 자체 서명 kubelet 인증서 때문에 로컬 실험에서만 `--kubelet-insecure-tls`를 추가할 수 있다. 이 설정을 운영 클러스터에 복사해서는 안 된다.

busy loop 배포는 다음처럼 구성할 수 있다.

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: spinners
spec:
  replicas: 1
  selector:
    matchLabels:
      app: spinners
  template:
    metadata:
      labels:
        app: spinners
    spec:
      nodeSelector:
        kubernetes.io/hostname: psi-demo-worker
      containers:
        - name: spin
          image: busybox:1.36
          env:
            - name: WORKERS
              value: "2"
          command:
            - sh
            - -c
            - >-
              for i in $(seq "$WORKERS"); do
                (while :; do :; done) &
              done;
              wait
```

Run A는 replica 1, Run B는 replica 3으로 만든다. 각 rollout 뒤 최소 60초를 기다린 다음 같은 방식으로 12개 샘플을 모아야 공식 결과와 비교할 수 있다. 한 번 읽은 `avg10` 최고값과 12개 평균을 섞지 않는 것도 중요하다.

```bash
set -euo pipefail
kubectl apply -f spinners.yaml
kubectl rollout status deployment/spinners
sleep 60

for i in $(seq 12); do
  kubectl get --raw "/api/v1/nodes/psi-demo-worker/proxy/stats/summary" \
    | jq '.node.cpu.psi.some.avg10'
  sleep 10
done | jq -s 'add / length'

kubectl scale deployment spinners --replicas=3
kubectl rollout status deployment/spinners
sleep 60
```

두 측정 사이에 이전 압력의 이동 평균이 남아 있다. 특히 다른 경우로 전환할 때는 `avg300`의 5분 창까지 고려해야 한다. 공식 Run C는 B 이후 replica를 0으로 줄이고 5분을 기다린 뒤 CPU limit 500m를 설정했다.[1]

Summary API로 노드와 파드를 함께 보면 범위를 좁히기 쉽다.

```bash
set -euo pipefail
kubectl get --raw "/api/v1/nodes/psi-demo-worker/proxy/stats/summary" \
  | jq '{
      node: {cores: (.node.cpu.usageNanoCores / 1e9), psi: .node.cpu.psi},
      pods: [.pods[] | {
        namespace: .podRef.namespace,
        pod: .podRef.name,
        psi: .cpu.psi
      }]
    }'
```

실험이 끝나면 `kind delete cluster --name psi-demo`로 정리한다. 실제 운영 환경에서는 부하 생성 파드를 임의로 실행하지 말고, 별도 테스트 클러스터와 승인된 부하 시험 창을 사용해야 한다.

## Prometheus에서는 누적 counter를 비율로 바꾼다

Summary API는 사람이 즉시 읽기 좋은 이동 평균을 제공한다. Prometheus 연계에서는 kubelet의 `/metrics/cadvisor`에 있는 누적 초 단위 counter를 사용한다. CPU의 대표 시계열은 `container_pressure_cpu_waiting_seconds_total`이며, Kubernetes 문서에는 CPU·메모리·I/O별 `waiting`과 `stalled` 총 여섯 개 counter가 정의돼 있다.[2]

누적값 자체를 경보에 쓰면 컨테이너가 오래 실행될수록 값이 커진다. `rate()`로 구간당 증가율을 계산해야 한다. Prometheus 문서도 `rate()`를 counter에 사용하고, 집계보다 우선 적용해야 재시작에 따른 counter reset을 올바르게 처리할 수 있다고 설명한다.[5]

다음 PromQL은 컨테이너별 최근 5분의 CPU waiting 비율을 백분율로 보는 **출발점**이다.

```promql
100 * rate(container_pressure_cpu_waiting_seconds_total{
  container!="",
  image!=""
}[5m])
```

파드 단위로 표시하려면 우선 각 counter에 `rate()`를 적용한 뒤 필요한 라벨로 집계한다.

```promql
100 * sum by (cluster, namespace, pod) (
  rate(container_pressure_cpu_waiting_seconds_total{
    container!="",
    image!=""
  }[5m])
)
```

두 번째 식의 합은 여러 컨테이너 cgroup의 waiting 시간을 더하므로 100%를 넘을 수 있다. 이를 하나의 파드 PSI 백분율과 동일시하면 안 된다. 파드 자체의 PSI를 원한다면 실제 수집 경로가 파드 cgroup 시계열을 제공하는지 라벨과 원시 `/metrics/cadvisor` 출력을 확인하고, 제공하지 않으면 Summary API의 파드 값을 별도 수집하는 편이 정확하다. 대시보드에는 쿼리 의미를 “컨테이너 waiting rate 합계”처럼 명시해야 한다.

운영 대시보드는 적어도 네 줄을 같은 시간축에 놓는 편이 좋다.

1. `container_cpu_usage_seconds_total`의 rate: 실제 CPU 소비량
2. `container_pressure_cpu_waiting_seconds_total`의 rate: CPU를 기다린 시간
3. `container_cpu_cfs_throttled_periods_total` 또는 throttled seconds의 rate: CPU quota 제한 신호
4. 애플리케이션 p95/p99 지연시간, 큐 깊이, 처리량과 trace: 사용자 영향과 병목 위치

이 조합에서 **노드 사용률과 여러 파드 PSI가 함께 상승**하면 노드 경합, 배치 위치, request 과소 설정, noisy neighbor를 우선 의심할 수 있다. 반대로 **노드에 여유가 있는데 특정 파드 PSI와 CFS throttling이 함께 상승**하면 그 파드의 CPU limit를 우선 본다. **PSI는 낮은데 애플리케이션 지연시간만 상승**하면 외부 API, 데이터베이스 lock, 런타임 pause, 애플리케이션 내부 큐를 trace와 도메인 지표로 추적해야 한다.

## “PSI 80%면 증설” 같은 규칙이 위험한 이유

PSI에는 보편 임계값이 없다. 99%의 CPU `some`도 처리량 중심 배치 작업에서는 허용할 수 있고, 5%의 짧은 압력도 엄격한 tail latency SLO를 가진 API에서는 장애 전조일 수 있다. 공식 실험의 0.33%와 99.63%는 의도적으로 대비를 크게 만든 busy loop 결과일 뿐, 정상과 장애의 경계는 서비스별 SLO와 기준선으로 정한다.[1]

경보는 절대값 하나보다 서비스 기준선을 바탕으로 설계해야 한다. 예를 들어 다음 조건을 함께 검토할 수 있다.

- 같은 요일·시간대 기준선보다 PSI가 유의하게 높아졌는가
- 그 상승이 p99 지연시간 또는 큐 깊이 상승과 같은 시간에 발생했는가
- 노드 전체와 특정 파드 중 어느 범위에서 시작됐는가
- CFS throttling이 같이 증가했는가
- 배포, replica 변화, 스케줄링 이동, CPU limit 변경과 시점이 겹치는가
- trace에서 실제 CPU 대기와 외부 의존성 대기를 구분할 수 있는가

자동 증설도 같은 경계를 지켜야 한다. CPU limit 때문에 throttling되는 파드를 노드 증설로 해결하려 하면 비용만 늘 수 있다. 반대로 limit가 없고 노드에서 여러 워크로드의 waiting이 함께 늘었다면 replica를 늘리는 것만으로 같은 노드의 경합을 악화시킬 수 있다. PSI는 조치 명령이 아니라 진단 방향을 좁히는 관측 신호다.

## 운영 적용 체크리스트

- 모든 대상 노드가 cgroup v2이고 PSI를 실제로 지원하는지 확인한다.
- 시계열 부재와 값 0을 서로 다른 상태로 처리한다.
- Summary API의 `avg10/60/300`과 Prometheus 누적 counter의 `rate()`를 같은 값으로 오해하지 않는다.
- 노드, 파드, 컨테이너 중 어떤 cgroup 범위를 보고 있는지 대시보드에 적는다.
- CPU waiting과 CFS throttling을 함께 보되, 둘을 동일한 원인으로 단정하지 않는다.
- pressure와 application latency·queue·throughput·trace를 시간축으로 연결한다.
- 공식 실험 수치를 복사해 경보 임계값으로 사용하지 않고 서비스별 기준선을 만든다.
- kind 재현은 격리된 실험 환경에서 수행하고 버전, CPU pinning, 대기 시간, 샘플 수를 기록한다.

CPU 사용률은 “얼마나 바쁜가”를 알려 준다. PSI는 그 바쁨 속에서 “누가 얼마나 기다렸는가”를 드러낸다. Kubernetes v1.36의 stable kubelet PSI는 이 신호를 특별한 노드 에이전트 없이 Summary API와 Prometheus 경로로 가져올 수 있게 했다. 그러나 마지막 판단은 여전히 여러 증거의 결합이다. PSI로 경합 후보를 찾고, throttling counter로 quota 제한을 분리하고, 애플리케이션 지표와 trace로 실제 사용자 영향을 확인할 때 비로소 “CPU는 같은데 왜 느린가”에 답할 수 있다.

## Sources

[1] https://kubernetes.io/blog/2026/12/01/using-psi-to-diagnose-kubernetes-resource-contention/
[2] https://kubernetes.io/docs/reference/instrumentation/understand-psi-metrics/
[3] https://kubernetes.io/docs/concepts/architecture/cgroups/
[4] https://docs.kernel.org/accounting/psi.html
[5] https://prometheus.io/docs/prometheus/latest/querying/functions/
