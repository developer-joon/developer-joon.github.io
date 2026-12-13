---
title: 'I9g·I9ge의 45TB와 120TB, 로컬 NVMe를 잃어도 복구 가능한가'
date: 2026-12-08 08:10:00 +09:00
categories: ["개발/인프라"]
description: 'I9g와 I9ge를 최대 IOPS가 아니라 instance store 손실 의미, replica와 checkpoint, 45TB·120TB 재구축 시간과 네트워크 예산으로 비교한다.'
featured_image: 'https://picsum.photos/seed/ec2-i9g-i9ge-local-nvme-rebuild-decision/1600/900'
tags: [aws, ec2, i9g, nvme, instance-store, disaster-recovery, storage]
---

![청록색 바다에 흰 바위 기둥이 솟은 절벽 해안](https://picsum.photos/seed/ec2-i9g-i9ge-local-nvme-rebuild-decision/1600/900)

AWS가 storage-optimized EC2 I9g와 I9ge를 정식 출시했다. 두 family는 Graviton5와 3세대 AWS Nitro SSD를 사용한다. I9g는 최대 45TB 로컬 NVMe와 I8g 대비 최대 100% 높은 real-time storage 성능을, I9ge는 최대 120TB와 I8ge 대비 최대 20% 높은 real-time storage 성능을 내세운다. 둘 다 최대 300Gbps 네트워크를 제공하며 미국 동부(버지니아 북부)와 미국 서부(오리건)에서 On-Demand, Savings Plans, Reserved Instances, Spot 방식으로 제공된다.[1]

45TB와 120TB는 큰 숫자지만 가장 중요한 단어는 `로컬`이다. EC2 instance store 데이터는 reboot에는 남아도 stop, hibernate, terminate 때는 유지되지 않는다. AWS는 instance store를 장기 보존할 가치 있는 데이터의 유일한 저장소로 의존하지 말고 EBS, S3, EFS 같은 영속 저장소로 복사하라고 명시한다.[2] 따라서 I9g·I9ge의 도입 질문은 “몇 IOPS인가”보다 “노드를 잃고 이 용량을 언제까지 다시 만들 수 있는가”여야 한다.

## 45TB와 120TB는 서로 다른 실패 비용이다

I9g는 transaction database, cache, real-time analytics처럼 latency-sensitive workload를 겨냥한다. I9ge는 data warehouse, distributed filesystem, 대규모 ingestion처럼 capacity와 throughput이 큰 workload를 대상으로 한다.[3] 같은 Graviton5 family라는 이유로 하나의 크기 순서로 보면 안 된다.

I9g의 45TB는 작은 shard를 많이 배치하고 replica로 빠르게 교체하는 hot tier에 적합할 수 있다. I9ge의 120TB는 node당 data density를 높여 cluster node 수를 줄일 수 있지만, 한 node가 사라질 때 재구축해야 하는 data도 커진다. 동일한 300Gbps 최대 network를 가정해도 source replica, object storage, checksum, compaction, foreground traffic이 대역폭을 나눠 쓴다. capacity가 2.67배라고 rebuild 시간이 정확히 2.67배가 되는 것도 아니다.

AWS 제품 페이지는 I9g·I9ge가 이전 세대 storage-optimized instance보다 최대 25% compute 성능이 높다고 설명한다.[3] 이 역시 공급자 보고 최대치다. rebuild는 CPU checksum, decompression, index build, compaction에 compute를 쓰므로 관련은 있지만, 25%를 그대로 복구 시간 단축률로 바꾸면 안 된다.

## instance store의 수명 주기를 설계에 넣는다

문서상 instance store는 instance lifetime에 묶여 있고 나중에 다른 instance로 떼어 붙일 수 없다. reboot에서는 유지되지만 stop·hibernate·terminate 시 모든 block이 cryptographic erase된다.[2] retirement나 recovery처럼 underlying host가 바뀌는 경로도 데이터 유지에 의존해서는 안 된다. EBS root volume이 복구됐다고 local NVMe data까지 돌아온 것은 아니다.

운영 상태를 적어도 다음처럼 나눈다.

- `healthy`: local shard와 durable copy 또는 peer replica가 정책을 만족한다.
- `degraded`: local shard 하나를 잃었지만 serving quorum은 유지된다.
- `rebuilding`: 새 instance로 data를 복사하고 index·compaction을 복원한다.
- `verifying`: row count, segment hash, log position, query 결과를 대조한다.
- `eligible`: 검증을 통과해 foreground traffic을 받을 수 있다.

이 이름들은 AWS API가 제공하는 상태가 아니라 조직 내부 운영 모델의 예다. `instance running`을 곧바로 `data ready`로 취급하지 않는 것이 목적이다. Auto Scaling이 새 I9g를 띄웠더라도 data plane에 넣기 전에 rebuild와 validation이 끝나야 한다.

## IOPS 사양은 durability 지표로 사용할 수 없다

EC2 instance type guide는 i9g.48xlarge에 8×5,625GB NVMe, i9ge.48xlarge에 8×15,000GB NVMe를 제시한다. 4KiB I/O와 queue-depth saturation 조건에서 i9g.48xlarge의 random read/write는 12.8M/8.8M IOPS, i9ge.48xlarge는 12.8M/6.4M IOPS로 표시된다.[4] 이는 AWS 사양 조건의 장치 처리량이지 애플리케이션 transaction, p99 latency, fsync durability 결과로 제시하지 않는다.

작은 block random I/O로 12.8M을 확인했다고 해서 database가 같은 transaction rate를 내는 것도 아니다. WAL, replication acknowledgement, lock, index, compaction이 경로에 들어간다. 반대로 실제 workload가 큰 sequential object를 읽는다면 random IOPS 최대치가 선택 기준이 아닐 수 있다. benchmark에는 다음을 유지한다.

| 조건 | 기록할 항목 |
|---|---|
| I/O shape | block size, read/write ratio, random/sequential |
| concurrency | queue depth, thread·process 수, shard 수 |
| durability | fsync, replication acknowledgement, checkpoint 정책 |
| data state | empty, preconditioned, compaction 중, rebuild 중 |
| result | throughput, p50·p99 latency, error·stall |
| recovery | copy bytes, verify bytes, foreground 영향, 완료 시간 |

AWS의 IOPS 표와 같은 조건을 재현하는 장치 검사는 hardware sanity check로 유용하다. 하지만 도입 결정은 production-like fixture에서 foreground traffic과 rebuild를 동시에 걸었을 때 SLO를 유지하는지로 내려야 한다. 이 글에서는 해당 실험을 실행하지 않았다.

## rebuild budget을 byte와 시간으로 표현한다

복구 목표가 60분이라면 “빠르게 복구”라는 문장 대신 필요한 effective throughput을 계산해야 한다. 단순 하한은 `복구할 bytes / 목표 seconds`다. 그러나 실제 budget에는 source read, network transfer, destination write, checksum, index build, compaction, validation이 포함된다. 압축률과 sparse data도 실제 전송량을 바꾼다.

45TB 또는 120TB 전체를 항상 채우는 것은 아니므로 `allocated capacity`와 `live bytes`를 구분한다. live bytes가 30TB이고 90분 RTO라면 30TB를 90분 안에 copy·검증해야 한다. 여기에 foreground query와 replication log catch-up이 함께 흐른다. network 최대치 300Gbps를 전부 rebuild에 쓸 수 있다고 가정하지 않는다. 최대치는 큰 instance size의 상한이며 모든 size의 baseline으로 볼 수 없다.[1]

rebuild budget은 다음 세 단계로 잡는다.

1. **bulk seed**: S3 snapshot, EBS, peer replica에서 immutable segment를 가져온다.
2. **delta catch-up**: seed 이후 생성된 WAL·change log를 적용한다.
3. **validation and admission**: hash, logical count, query canary를 통과한 뒤 traffic을 연다.

bulk seed만 끝난 시각을 RTO로 보고하면 안 된다. 서비스에 안전하게 투입할 수 있는 admission 시각이 복구 완료다. delta가 계속 쌓여 catch-up이 끝나지 않는다면 foreground write를 제한하거나 더 빠른 seed source를 선택할 정책도 필요하다.

## replication과 checkpoint의 역할을 구분한다

peer replication은 최신 변경을 빠르게 이어 가는 데 유리하지만 correlated failure를 피하지 못할 수 있다. 같은 Availability Zone, 같은 software bug, 같은 operator command가 여러 replica를 동시에 손상시킬 수 있다. object storage checkpoint는 복구 시점이 오래될 수 있지만 failure domain을 넓힌다. 둘을 대체 관계로 보지 않는다.

transaction database라면 AZ가 다른 quorum replica와 주기적 immutable backup을 함께 둔다. cache라면 source of truth에서 다시 채울 수 있는지와 cache stampede를 어떻게 막을지가 중요하다. distributed filesystem은 erasure coding stripe가 node loss에서 얼마나 data를 읽어야 하는지 계산해야 한다. warehouse는 immutable data와 재생성 가능한 index·materialized state를 구분한다.

checkpoint 원장에는 최소한 다음이 필요하다.

- checkpoint ID와 생성 시각
- source log position 또는 snapshot epoch
- shard·segment 수와 총 live bytes
- object별 또는 manifest hash
- encryption key와 접근 경로
- restore에 필요한 software schema version
- 마지막 restore drill의 완료 시간과 결과

backup 생성 성공만 모니터링하고 restore를 실행하지 않으면 rebuild budget을 모른다. 작은 sample restore는 pipeline 문법을 확인하지만 45TB·120TB에서 나타나는 network contention과 compaction 시간을 증명하지 못한다. full-scale drill이 어렵다면 size별 curve를 만들고 extrapolation이라는 사실을 명시한다.

## I9g와 I9ge의 배치 기준

I9g는 latency가 민감하고 shard가 비교적 작으며 peer replica 또는 durable snapshot에서 RTO 안에 재구축할 수 있을 때 우선 평가한다. 45TB 상한을 한 database로 모두 채우기보다 failure domain을 고려해 여러 shard의 placement를 분산할 수 있다. AWS가 보고한 최대 100% real-time storage 향상은 I8g comparator의 공급자 수치이며 우리 p99 latency 개선을 뜻하지 않는다.[3]

I9ge는 node당 capacity가 중요한 ingestion·warehouse·distributed filesystem에서 후보가 된다. 최대 120TB는 node 수와 metadata overhead를 줄일 수 있지만, node loss의 blast radius와 rebuild bytes가 커진다. AWS의 최대 20% 향상은 I8ge 대비 수치다. I9g의 100%와 비교해 제품 우열을 정하면 workload와 comparator를 혼동한다.[3]

두 family 모두 Arm 기반 Graviton5이므로 application binary, native library, observability agent, storage engine extension의 arm64 지원을 확인한다. compile 성공만으로 끝내지 말고 checksum, compression, crypto, SIMD path가 같은 결과를 내는지 canary data로 비교한다. 이 호환성 검사는 storage 성능과 별개 gate다.

## foreground와 rebuild를 동시에 시험한다

평시 benchmark만으로는 recovery architecture를 검증할 수 없다. production-like load에서 node 하나를 traffic에서 제거하고 새 node가 durable source로부터 복구되도록 한다. 이때 관찰할 값은 다음과 같다.

- degraded 상태에서 surviving replica의 p99 latency와 error rate
- seed source별 effective read throughput
- destination NVMe write와 CPU utilization
- network allowance 또는 source throttling 징후
- delta log 증가율과 catch-up lag
- compaction·index build 시간
- validation 실패와 retry bytes
- admission까지의 총 시간

고의로 instance를 stop하면 local data가 사라진다는 문서상 의미를 확인하는 destructive test가 된다.[2] 그러나 production data로 즉흥 실행하면 안 된다. 독립된 fixture와 복구 가능한 snapshot, 승인된 failure injection 범위에서 수행한다. 이 글은 그 test 결과를 보고하지 않으며, stop 뒤 데이터가 지워진다는 AWS 문서 계약에 근거해 절차만 제안한다.

또한 300Gbps network를 확인하려고 한 flow만 보내는 것은 workload를 대표하지 않을 수 있다. source store와 destination, peer 간 flow 수, encryption, protocol overhead를 실제 복구 경로와 맞춘다. foreground client traffic과 rebuild traffic의 QoS 또는 bandwidth cap도 시험한다. rebuild가 너무 공격적이면 전체 cluster가 SLO를 잃고, 너무 보수적이면 취약한 degraded 시간이 길어진다.

## 비용 모델에도 복구 시간을 넣는다

price-performance 비교에서 정상 상태의 query per dollar만 계산하면 local NVMe의 운영 비용이 빠진다. 다음 항목을 포함한다.

- 정상 상태에 필요한 replica 수
- durable checkpoint storage와 request 비용
- cross-AZ 또는 source data transfer
- rebuild 동안 추가로 띄운 instance 시간
- degraded 성능을 보상할 spare capacity
- restore drill과 operator 대응 시간
- 큰 node loss가 다른 node에 주는 compaction·network 부담

검토한 공식 자료에는 I9g·I9ge의 리전·size별 고정 단가가 포함돼 있지 않다. Pricing Calculator나 계정 견적에서 family·size·리전별 값을 가져오되 구매 방식을 한 변수로 뭉치지 않는다. On-Demand는 `P_on_demand`, Savings Plans 또는 Reserved Instances는 선결제·기간·사용 약정을 모두 반영한 `P_commit_effective`, Spot은 시간에 따라 바뀌는 `P_spot(t)`로 둔다. 현행 I8g·I8ge도 같은 구매 방식과 약정 조건의 `P_base,mode`로 맞추며 임의 숫자를 채우지 않는다.

공통 월 총비용은 `정상 node-hours×P_mode + spare·rebuild node-hours×P_mode + replica instance 비용 + EBS/S3 checkpoint 저장·request + cross-AZ·cross-Region 전송 + backup·restore drill + storage engine license + 장애 대응 인건비`로 두고, On-Demand에는 `P_mode=P_on_demand`, Savings Plans·Reserved에는 `P_mode=P_commit_effective`를 대입한다. 약정 방식에는 `약정 총비용 - 사용 workload에 배부된 약정 비용`인 미사용 약정 비용도 더한다. 실효 단가가 낮아도 약정 capacity를 쓰지 못한 시간은 0원이 아니다.

Spot은 정상 node-hours에 `P_spot(t)`를 적분한 금액만 더해서 비교하지 않는다. 관측한 interruption 빈도로 `예상 interruption 횟수`를 만들고, 각 interruption마다 마지막 durable checkpoint 이후 잃은 local-NVMe 작업, 대체 instance 확보 latency, 새 node의 seed·delta catch-up·검증에 든 추가 node-hours, 재전송 bytes와 transfer 비용, degraded 구간의 SLO 위반 위험을 별도 합산한다. 즉 Spot 기대비용에는 `∫node_count(t)×P_spot(t)dt + E[interruptions]×(lost-work 재실행 + replacement wait + extra rebuild node-hours + extra transfer + SLO risk)`가 들어간다. 이 값들은 운영 관측과 failure drill에서 얻으며 공식 근거 없이 interruption rate나 금액을 가정하지 않는다. 해당 분포와 RTO/SLO를 입증하기 전에는 local NVMe를 production source로 쓰는 선택 topology에서 Spot을 제외하고 On-Demand 또는 약정 방식만 평가한다. 유효 비용은 정상 query 수가 아니라 SLO를 지킨 accepted transaction·ingested TB 등 workload 단위로 나눈다.

I9ge가 node 수를 줄여 평시 비용을 낮추더라도 120TB failure domain 때문에 더 큰 spare와 긴 rebuild가 필요할 수 있다. I9g가 작은 failure domain을 제공하더라도 node 수와 replication overhead가 늘 수 있다. 가장 가까운 비교는 각각 AWS 발표의 I8g와 I8ge이며, 동일 live bytes·replica 수·durability 설정으로 비교한다. 기대 결과는 AWS의 최대 100%·20%를 그대로 얻는 것이 아니라 foreground SLO를 유지하면서 admission까지의 rebuild 시간과 accepted workload당 총비용이 목표 안에 드는 것이다. 정답은 data density가 아니라 목표 RPO·RTO와 workload의 write rate가 결정한다.

## rebuild SLO를 통과시키는 최종 판정

도입 전에는 네 가지를 증명해야 한다. 첫째, local NVMe에 있는 모든 data가 `재생성 가능`, `peer에서 복제 가능`, `durable checkpoint에서 복원 가능` 중 하나로 분류돼야 한다. 둘째, stop·terminate·host loss를 가정한 rebuild가 RTO 안에 admission까지 도달해야 한다. 셋째, rebuild 중 foreground SLO와 source cluster 안정성이 유지돼야 한다. 넷째, checkpoint가 실제로 restore되고 schema·hash 검증을 통과해야 한다.

pilot exit gate는 대표 live-data 규모에서 destructive recovery drill을 실행해 `RPO`, `admission RTO`, degraded 구간 p99·error SLO, hash·logical 검증, accepted workload당 총비용 상한을 모두 통과하는 것이다. 각 수치는 실험 전에 서비스 owner가 정한다. sample restore를 full-scale 성공으로 간주하지 않고, extrapolation을 썼다면 실제 대용량 검증 전에는 제한된 canary만 허용한다. gate 실패 시 I8g·I8ge 또는 기존 durable tier를 유지하고 local NVMe 비중을 확대하지 않는다.

I9g의 45TB와 I9ge의 120TB는 저장 공간이 아니라 복구 책임의 상한이다. AWS의 최대 IOPS와 성능 향상률은 후보를 선별하는 자료다. 장기 운영 결론은 local NVMe를 잃은 뒤에도 data를 되찾고 서비스를 안전하게 재개한, 조건이 기록된 복구 실험으로 내려야 한다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/amazon-ec2-i9g-and-i9ge-instances/
[2] https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instance-store-lifetime.html
[3] https://aws.amazon.com/ec2/instance-types/i9g/
[4] https://docs.aws.amazon.com/ec2/latest/instancetypes/so.html
