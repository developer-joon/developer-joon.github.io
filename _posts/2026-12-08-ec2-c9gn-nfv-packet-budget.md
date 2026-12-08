---
title: 'C9gn 프리뷰의 600Gbps보다 중요한 것: NFV 패킷 예산 측정법'
date: 2026-12-08 08:15:00 +09:00
categories: ["개발/인프라"]
description: 'C9gn의 최대 600Gbps를 단일 성능값으로 보지 않고 packet size, pps, flow state, 암호화, latency와 drop을 고정한 NFV 용량 평가안을 제시한다.'
featured_image: 'https://picsum.photos/seed/ec2-c9gn-nfv-packet-budget/1600/900'
tags: [aws, ec2, c9gn, nfv, networking, pps, graviton]
---

![먹구름 아래 눈으로 덮인 뾰족한 산봉우리와 능선](https://picsum.photos/seed/ec2-c9gn-nfv-packet-budget/1600/900)

AWS가 Graviton5 기반 EC2 C9gn을 프리뷰로 공개했다. C9gn은 AWS Nitro v7 Card를 처음 사용한 network-optimized EC2 family다. AWS는 C8gn보다 packet-processing 성능이 최대 50%, compute 성능이 최대 25% 높고 최대 aggregate network bandwidth가 600Gbps라고 설명한다. 공개 리전은 미국 동부(버지니아 북부) 한 곳이다.[1]

600Gbps는 눈에 잘 띄지만 firewall, proxy, router의 실제 병목을 설명하지 못한다. 64-byte packet과 1,500-byte packet은 같은 Gbps에서도 필요한 packets per second가 크게 다르다. connection tracking, TLS·IPsec, NAT, ACL rule, tunnel encapsulation은 packet마다 CPU와 memory access를 추가한다. NFV sizing은 bandwidth 하나가 아니라 `packet budget`이어야 한다.

이 글은 C9gn에서 appliance를 실행한 benchmark 결과로 제시하지 않는다. AWS의 공급자 보고 수치와 EC2 network 문서를 바탕으로 프리뷰 평가 fixture를 설계한다. 600Gbps, 50%, 25%를 독립 실측값처럼 사용하지 않는다.

## 600Gbps가 말하지 않는 것

AWS 제품 페이지는 C9gn의 600Gbps를 aggregate bandwidth로 표현한다.[2] 이는 family 최대치이며 모든 size, 한 ENI, 한 flow의 지속 속도를 보장하지 않는다. EC2 문서는 available bandwidth가 vCPU 수와 destination에 따라 달라지고, 작은 instance는 baseline을 넘는 burst에 network I/O credit을 사용할 수 있다고 설명한다. packet-per-second나 tracked connection allowance를 넘으면 표의 bandwidth에 도달하지 못할 수도 있다.[3]

single-flow에도 별도 경계가 있다. 같은 cluster placement group이 아닌 instance 사이의 single-flow traffic은 5Gbps 제한을 받을 수 있다. TCP·UDP는 고유한 5-tuple을 flow로 보고 GRE나 IPsec 같은 IP 다음 protocol은 source IP, destination IP, next protocol의 3-tuple로 구분한다.[3] 수천 flow를 합쳐 600Gbps를 만든 결과는 한 tunnel 또는 한 customer flow의 처리량을 보장하지 않는다.

따라서 결과표의 첫 열은 instance type이 아니라 traffic shape여야 한다.

- packet size와 L2·L3 overhead 포함 여부
- TCP·UDP·GRE·IPsec 등 protocol
- flow 수와 new-flow rate
- connection tracking table 크기와 churn
- unidirectional·bidirectional, east-west·north-south
- encryption·decryption, NAT, ACL, DPI 등 활성 기능
- ENI·queue 수, RSS, IRQ affinity, CPU pinning
- placement group과 sender·receiver 위치
- 측정 시간과 burst warm-up·steady-state 구간

이 조건이 없으면 `Gbps`와 `pps`는 재현할 수 없는 숫자가 된다.

## packet budget은 pps·CPU·지연·drop의 교집합이다

NFV node의 capacity를 하나의 최대치로 정하지 않는다. 목표 SLO 안에서 처리할 수 있는 `지속 가능한 pps`를 찾는다. SLO에는 throughput과 함께 p99 latency, drop rate, CPU headroom, tracked connection 사용률이 들어간다.

예를 들어 큰 packet으로 line rate에 가까운 Gbps를 얻더라도 작은 packet에서 pps ceiling에 우선 닿을 수 있다. CPU가 100%가 되기 전에 NIC queue 또는 conntrack table이 병목일 수도 있다. 반대로 CPU utilization은 낮지만 특정 core에 IRQ가 몰려 packet drop이 생길 수 있다. 평균 CPU 하나로는 이런 imbalance를 숨긴다.

측정 항목을 네 층으로 나눈다.

| 층 | 핵심 지표 |
|---|---|
| traffic | offered pps·Gbps, packet size, flows, new connections/s |
| appliance | accepted·forwarded·dropped packet, rule hit, conntrack usage |
| host | per-core CPU, softirq, run queue, memory bandwidth, NUMA·queue mapping |
| service | p50·p99 latency, timeout, success rate, failover 시간 |

packet budget은 offered load를 단계적으로 높이면서 모든 SLO를 만족하는 마지막 구간이다. 최대 한 번 찍힌 peak 한 번으로 정의하지 않는다. 30초 burst와 30분 steady state를 구분하고, credit 또는 thermal·cache effect가 결과에 섞이지 않는지 확인한다.

## C8gn 비교는 같은 appliance 조건으로 한다

AWS가 말하는 최대 50% packet-processing 향상과 최대 25% compute 향상은 모두 C8gn 대비 공급자 수치다.[1] 두 값은 서로 다른 축이다. 50%를 application compute 향상으로, 25%를 pps 향상으로 바꿔 쓰면 안 된다. 또한 AWS 공개 자료에는 packet size, flow count, rule set, ENA·EFA, CPU pinning 조건이 모두 드러나지 않는다.

내부 비교에서는 C8gn과 C9gn에 동일한 appliance image digest와 configuration을 배포한다. Graviton generation 차이를 제외하려면 compiler flag, DPDK·kernel·ENA driver, huge page, queue 수를 유지한다. 한쪽만 최신 binary나 더 많은 queue를 쓰면 instance 비교로 성립하지 않는다.

세 workload를 최소 세트로 둔다.

1. **stateless forwarding**: ACL을 최소화하고 packet I/O ceiling을 본다.
2. **stateful firewall/NAT**: connection setup, conntrack churn, rule 수를 변화시킨다.
3. **encrypted tunnel/proxy**: IPsec 또는 TLS를 켜고 crypto와 single-flow 경계를 본다.

각 workload에서 64·256·1,500-byte 같은 여러 packet size를 사용하되 실제 production distribution도 별도 replay한다. synthetic worst case와 production mix를 하나의 평균으로 합치지 않는다. stateful test는 established flow와 new-flow storm을 구분한다. DDoS protection을 평가한다면 정상 traffic과 attack traffic의 drop 정책, control-plane 안정성도 함께 본다.

## 600Gbps를 pps로 바꿀 때 생기는 함정

이론상 Gbps를 packet bits로 나누면 pps를 계산할 수 있다. 하지만 Ethernet framing, preamble, inter-packet gap, VLAN, tunnel header를 어디까지 포함하는지에 따라 값이 달라진다. AWS의 600Gbps service bandwidth를 wire-rate packet 계산과 곧바로 같은 기준으로 놓으면 안 된다.

실무에서는 traffic generator가 보고한 L2·L3 기준과 instance가 받은 byte counter의 기준을 명시한다. encapsulation 전 inner packet과 encapsulation 후 outer packet을 모두 기록한다. IPsec·GRE에서는 한 outer flow가 여러 inner flow를 감쌀 수 있어 single-flow 제한과 appliance state가 다르게 보일 수 있다.[3]

중요한 것은 이론 최대 pps를 과장하는 것이 아니라 headroom이다. 목표 peak의 60~70%에서 p99와 drop을 안정적으로 유지하고 node 하나를 잃어도 남은 fleet이 한계 안에 있는지 본다. 정확한 headroom 비율은 조직의 장애 모델과 scaling latency로 정해야 하며 AWS가 제공하는 기본값으로 제공되지 않는다.

## ENA와 EFA를 같은 경로로 보지 않는다

C9gn은 16xlarge, 24xlarge, 48xlarge, metal-48xl에서 EFA를 지원한다. 제품 페이지는 larger size가 EFA v5를 사용한다고 설명한다.[2] EFA는 tightly coupled workload의 low-latency·high-throughput communication을 위한 경로다. 일반 firewall의 internet-facing ENA traffic과 EFA collective를 같은 benchmark로 섞지 않는다.

NFV appliance가 ENA path에서 동작한다면 실제 VPC routing, Gateway Load Balancer 또는 load balancer, target topology를 재현한다. EFA가 필요한 data orchestration 또는 tightly coupled analytics라면 EFA 지원 size와 library path를 별도 평가한다. 작은 size까지 EFA v5라고 가정해서는 안 된다.

또한 aggregate 600Gbps는 여러 network card와 queue에 분산될 수 있다. application이 한 queue, 한 core, 한 socket-like path만 사용한다면 aggregate capability를 소비하지 못한다. queue-to-core mapping을 기록하고, flow hash가 특정 queue에 몰리는 adversarial distribution도 넣는다. 균등한 lab flow만으로는 production tenant key의 편향을 찾기 어렵다.

## state가 scale-out을 어렵게 만든다

stateless proxy는 node를 추가하면 비교적 쉽게 scale-out할 수 있다. stateful firewall과 NAT는 flow affinity, conntrack replication, asymmetric routing 때문에 instance 수만 늘려도 capacity가 선형으로 증가하지 않는다. sizing 문서에는 node당 pps뿐 아니라 state 이동 비용이 필요하다.

평가 fixture에 다음 장애를 포함한다.

- node 한 대를 traffic에서 제거했을 때 기존 flow가 어떻게 되는가
- 새 node가 rule과 conntrack 관련 state를 준비하는 시간
- load balancer health check와 실제 packet readiness의 차이
- asymmetric path가 생겼을 때 drop·reset 비율
- scale-out 중 control plane이 rule을 배포하는 시간
- scale-in 전에 flow drain이 끝나는 시간

이 절차는 C9gn 고유 기능이 아니라 NFV 운영 설계다. AWS 발표는 appliance state migration이나 무손실 failover를 보장하지 않는다. `최대 50% packet performance`를 fleet 33% 축소 같은 결론으로 즉시 바꾸면 안 된다. 한 node의 pps가 늘어도 high availability 최소 node 수, AZ 분산, state replica 때문에 fleet 수가 그대로일 수 있다.

## latency와 drop을 peak보다 우선 gate로 둔다

throughput test는 흔히 sender가 보낸 양만 보고 성공으로 끝난다. receiver와 appliance의 forwarded packet을 대조해야 한다. packet loss가 0.1%여도 높은 pps에서는 큰 절대량이 된다. retry가 있는 TCP benchmark는 loss를 bandwidth 감소로 숨길 수 있고, UDP는 application이 직접 loss를 세야 한다.

부하 단계마다 다음 gate를 적용한다.

1. offered와 forwarded packet counter 차이가 허용 drop 안인가.
2. p99 latency가 SLO 안인가.
3. per-core softirq와 queue imbalance에 충분한 headroom이 있는가.
4. conntrack·NAT·rule table이 한도에 접근하지 않았는가.
5. network allowance 관련 지표가 지속적으로 증가하지 않는가.
6. node failure 뒤에도 남은 fleet이 같은 gate를 통과하는가.

하나라도 실패하면 그 전 load level이 capacity다. 이후 tuning으로 queue·core mapping을 바꿨다면 새 configuration ID로 전체 단계를 다시 실행한다. 성공한 구간만 골라 발표하지 않는다.

## 프리뷰 리전과 소프트웨어 호환성

C9gn 프리뷰는 버지니아 북부 한 곳이다.[1] production traffic이 다른 리전에 있다면 test 결과에 cross-Region latency를 섞지 않는다. packet replay data를 이동할 때 민감한 payload 대신 header와 size·timing을 비식별화한 fixture를 사용할 수 있다. 실제 appliance license가 instance type과 metal·virtualized mode를 지원하는지도 확인한다.

Graviton5는 Arm architecture다.[4] vendor appliance, eBPF program, DPDK library, crypto engine, observability agent가 arm64 image와 지원 계약을 제공하는지 확인한다. binary가 실행된다는 사실만으로 accelerated path가 활성화됐다고 보지 않는다. startup log, driver binding, queue mode, crypto implementation을 evidence로 남긴다. x86 build와 다른 fallback path를 탔다면 C8gn·C9gn 세대 비교 전에 software parity부터 해결한다.

프리뷰이므로 release channel도 구분한다. canary account와 subnet에서 시작하고 production route의 유일한 next hop으로 두지 않는다. preview instance가 없어져도 기존 C8gn fleet으로 돌아갈 수 있도록 image와 configuration을 이중 유지한다. GA 시점에 size, Region, 가격, 지원 기능이 달라질 수 있으므로 현재 preview 결과에 영구 capacity 약속을 붙이지 않는다.

## 측정 원장과 수락 기준

한 run의 결과에는 다음 identity를 붙인다.

```text
instance_type, ami_digest, appliance_digest, config_hash
packet_sizes, protocols, flows, new_flows_per_second
features_enabled, eni_or_efa, queues, cpu_affinity
placement, duration, offered_pps, forwarded_pps
drop_rate, p50_latency, p99_latency, per_core_headroom
```

이는 제안 schema이며 AWS API 형식과 다르다. 실제 collector를 만들 때 counter의 단위와 snapshot 시각을 정의해야 한다. 독립적인 sender·receiver counter가 없으면 appliance 자체 수치만으로 loss를 확정하지 않는다.

수락 기준은 `C9gn이 600Gbps에 도달`이 아니다. 가장 가까운 현재 family는 AWS 발표의 comparator인 C8gn이다. 동일 appliance image·rule set·HA topology에서 production packet mix를 재생해 필요한 node 수가 줄면서도, 한 node 장애 시 p99와 drop SLO를 지키고 stateful flow disruption이 증가하지 않는지를 본다. 기대 결과는 최대 50%를 그대로 fleet 감소율로 옮기는 것이 아니라 SLO 내 forwarded packet당 자원과 비용이 개선되는 것이다.

검토한 공식 자료에는 C9gn Preview의 확정 시간당 가격이 없다. 계정 견적의 C9gn 단가를 `P_c9gn`, 현재 C8gn의 실효 단가를 `P_c8gn`으로 두고, 월 비용은 `active node-hours×P + HA spare·headroom node-hours×P + load balancer/Gateway Load Balancer 처리 + cross-AZ·data transfer + flow log·관측 저장 + appliance license + 이중 Preview/C8gn fleet + idle·drain·failover 시간 + 운영 인건비`로 계산한다. Capacity Reservation이나 Preview capacity 약정이 필요하면 사용하지 못한 예약 시간도 더한다. 분모는 offered Gbps가 아니라 drop·latency gate를 통과한 forwarded packet 또는 accepted GB다.

pilot exit gate는 production mix의 steady-state와 new-flow storm 모두에서 p99·drop·CPU headroom 기준을 만족하고, node failure·scale-out·rollback drill을 통과하며, accepted traffic당 총비용이 승인 상한 이하인 것이다. 기준값은 실행 전에 정하고 C9gn 결과를 본 뒤 완화하지 않는다. 버지니아 북부 Preview capacity가 반복 확보되지 않거나 Arm appliance support가 미완이면 결과가 빨라도 C8gn fleet를 유지한다. 공급자 50% 수치는 hypothesis이고, 조직 workload의 fleet 결정은 이 원장이 만든 결과다.

## peak보다 중요한 fleet headroom

C9gn의 Nitro v7, Graviton5, 최대 600Gbps는 NFV 후보를 넓힌다. 그러나 firewall과 proxy가 처리하는 것은 Gbps라는 한 덩어리가 아니라 크기와 state가 다른 packet이다. packet size, pps, flow churn, encryption, queue mapping, p99 latency, drop을 유지하지 않은 benchmark는 600Gbps 표를 다시 읽는 데 그친다.

프리뷰에서 확인할 질문은 간단하다. `우리 traffic mix에서 한 node가 SLO 안에 처리하는 packet budget은 얼마인가`, `node를 잃었을 때 그 budget이 유지되는가`, `C8gn보다 줄어든 fleet가 state와 failover 비용까지 포함해도 유효한가`다. 이 세 질문에 기록된 실행 결과로 답하기 전에는 AWS가 보고한 최대 50%와 600Gbps를 구매 결론으로 사용하지 않는 편이 안전하다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/ec2-c9gn-instances-preview/
[2] https://aws.amazon.com/ec2/instance-types/c9g
[3] https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-instance-network-bandwidth.html
[4] https://aws.amazon.com/ec2/graviton/
