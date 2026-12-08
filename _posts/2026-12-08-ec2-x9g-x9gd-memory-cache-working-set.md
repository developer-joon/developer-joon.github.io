---
title: "X9g의 3TiB보다 먼저 볼 것: 5배 L3 캐시가 working set을 바꾸는가"
date: "2026-12-08 08:20:00 +09:00"
categories: ["개발/인프라"]
description: "EC2 X9g·X9gd의 3TiB 메모리와 5배 L3 캐시를 공급자 최대 성능 문구가 아닌 working set, cache miss, tail latency, 복구 경계로 검증한다."
featured_image: "https://picsum.photos/seed/ec2-x9g-x9gd-memory-cache-working-set/1600/900"
tags: [EC2, X9g, Graviton5, L3캐시, 메모리, 성능검증]
---

![해 질 무렵 건물 사이 전차 선로를 따라 주황빛 햇살이 비친다](https://picsum.photos/seed/ec2-x9g-x9gd-memory-cache-working-set/1600/900)

EC2 X9g와 X9gd를 소개하는 숫자 가운데 가장 눈에 띄는 것은 3TiB 메모리다. 하지만 인메모리 데이터베이스나 벡터 검색 시스템의 병목을 판단할 때 용량만 보면 중요한 질문을 놓친다. 데이터가 RAM에 들어간다는 사실과 CPU가 필요한 데이터를 빠르게 받는다는 사실은 같지 않다. working set이 L3 캐시를 반복해서 벗어나면 메모리 접근 지연과 대역폭 경쟁이 남고, 반대로 hot set이 커진 L3 안에 더 오래 머물면 총 메모리 용량을 그대로 둬도 tail latency가 달라질 수 있다.

AWS는 2026년 12월 1일 X9g와 X9gd를 정식 출시했다. 두 제품군은 Graviton5 기반의 메모리 최적화 인스턴스이며, X8g보다 컴퓨팅 성능이 최대 25% 높고 L3 캐시는 5배 크다고 설명한다. 또한 1 vCPU당 16GiB인 1:16 비율, 최대 192 vCPU와 3TiB DDR5-8800 메모리, X9gd의 최대 11.4TB 로컬 NVMe를 제공한다. 출시 리전은 미국 동부 버지니아 북부와 미국 서부 오리건 두 곳이다.[1]

이 문장에서 우선 표시해야 할 단어는 모두 **최대(up to)** 다. 25%는 X8g 대비 공급자 측 컴퓨팅 성능 주장이고, 5배는 애플리케이션 처리량이 아니라 L3 캐시 크기 비교다. 네트워크 최대 2배와 EBS 대역폭 최대 1.8배 역시 서로 다른 자원 축의 상한이다. 같은 데이터베이스 쿼리에서 이 최대치가 동시에 나오거나, p99가 25% 줄어든다는 뜻은 아니다. “클라우드에서 가장 빠른 메모리”라는 DDR5-8800 표현도 메모리 규격에 대한 AWS의 표현이지 모든 워크로드의 end-to-end 지연시간 보장이 아니다.[1]

## X9g의 핵심은 3TiB가 아니라 계층별 working set이다

메모리 집약적 시스템에는 적어도 세 종류의 집합이 있다.

1. **전체 데이터 집합**: 데이터베이스 파일, 벡터 인덱스, 그래프 또는 시뮬레이션 상태 전체다.
2. **메모리 resident set**: 현재 프로세스가 RAM에 올려 둔 페이지다. 버퍼 풀, heap, mmap 영역, page cache가 여기에 들어간다.
3. **CPU hot set**: 짧은 시간 동안 코어가 반복해서 읽는 인덱스 노드, hash table bucket, lock metadata, execution state다.

3TiB는 주로 두 번째 집합을 키운다. 5배 L3는 세 번째 집합이 캐시에 남을 가능성을 바꾼다. 따라서 “데이터가 2TiB이므로 3TiB X9g가 빠르다”는 결론은 너무 이르다. 실제로 자주 읽는 영역이 20GiB인지, 수백 GiB에 걸쳐 무작위로 분산되는지, 쓰기 때문에 cache line이 계속 무효화되는지를 함께 봐야 한다.

예를 들어 벡터 검색에서 원본 벡터 전체는 메모리에 들어가더라도 graph index의 이웃 목록과 query-time heap이 캐시에 들어오는지가 중요하다. 관계형 데이터베이스에서는 큰 buffer pool과 B-tree 상위 노드, lock table, executor state가 서로 다른 계층을 사용한다. 분석 엔진에서는 압축 column block을 읽은 뒤 decode와 aggregation 중간 상태가 L3를 두고 경쟁한다. “메모리 적중률이 높다”만으로 CPU cache locality까지 좋다고 결론 내리면 안 된다.

X9g 제품 표는 이 구분을 구체화한다. 가장 큰 `x9g.48xlarge`와 `x9g.metal-48xl`은 192 vCPU, 3,072GiB 메모리, 100Gbps 네트워크, 72Gbps EBS 대역폭을 제공한다. 중간 크기인 `x9g.24xlarge`는 96 vCPU와 1,536GiB, 50Gbps 네트워크, 36Gbps EBS다. X9gd는 같은 크기별 CPU·메모리·네트워크·EBS 구성을 가지면서 로컬 NVMe를 더한다.[2] 크기를 두 배로 올릴 때 RAM만 늘어나는 것이 아니라 코어 수와 I/O 상한도 함께 바뀌므로, scale-up 결과를 “메모리 효과” 하나로 해석하지 말아야 한다.

## 5배 L3 캐시를 검증하는 실험 설계

비교의 기준선은 같은 소프트웨어와 데이터로 실행한 X8g다. 아키텍처를 x86에서 Arm으로 바꾸는 효과, 데이터 구조를 재작성한 효과, 인스턴스 세대를 바꾼 효과를 한 번에 섞으면 L3의 기여도를 구분할 수 없다. 우선 Arm64 이미지와 라이브러리, JIT 설정, huge page, allocator, NUMA 관련 설정을 유지하고 X8g와 X9g를 같은 vCPU·메모리 비율에서 비교한다.

그다음 데이터 크기만 바꾸지 말고 hot set의 크기와 접근 분포를 바꾼다.

- 작은 hot set: 상위 인덱스와 metadata가 캐시에 충분히 들어가는 조건
- 경계 hot set: cache capacity를 넘나들어 miss 변화가 가장 잘 보이는 조건
- 큰 random set: L3 확대만으로는 해결하기 어려운 메모리 지연·대역폭 조건
- write-heavy set: cache line invalidation과 동기화 비용이 큰 조건
- mixed workload: foreground query와 compaction, checkpoint, backup이 경쟁하는 조건

각 조건에서 throughput만 기록하면 캐시 효과를 오해하기 쉽다. 최소한 median, p95, p99 latency, CPU 사용률, instructions per cycle, last-level cache miss, memory bandwidth, context switch, major/minor page fault를 함께 본다. 데이터베이스라면 buffer hit ratio와 storage read, lock wait, checkpoint 시간도 기록한다. X9g에서 p99가 개선됐는데 LLC miss가 그대로라면 개선 원인이 코어, 메모리, 네트워크 또는 EBS일 수 있다. 반대로 throughput 증가는 작아도 CPU stall과 p99 변동성이 줄었다면 더 큰 L3가 운영 안정성에 기여했을 가능성이 있다.

여기서 “L3가 5배이므로 hit rate도 5배”라는 식의 선형 추정은 금물이다. 캐시 hit는 데이터 구조, locality, concurrency, prefetch, working-set 경계에 따라 비선형으로 움직인다. 이미 hot set이 X8g 캐시에 들어가면 확대 효과는 작을 수 있다. hot set이 X9g L3보다 훨씬 크고 무작위 접근이면 역시 효과가 제한될 수 있다. 가장 큰 차이는 두 세대의 cache capacity 사이에 실제 hot set이 놓일 때 나올 가능성이 크다.

## 3TiB scale-up과 sharding을 같은 표에서 비교하기

X9g는 1 vCPU당 16GiB 비율을 유지하며 1 vCPU·16GiB부터 192 vCPU·3,072GiB까지 여덟 개 가상 크기와 하나의 bare-metal 크기를 제공한다.[1][2] 이 비율은 용량 계획을 단순하게 만들지만 모든 메모리 집약적 애플리케이션이 같은 CPU:RAM 균형을 원하는 것은 아니다. 2TiB buffer pool에 CPU가 거의 놀고 있다면 3TiB 인스턴스의 192 vCPU 비용을 함께 지불하는 구조가 될 수 있다. 반대로 인메모리 그래프 순회가 CPU를 모두 쓰면 1:16이 적절할 수 있다.

따라서 단일 노드 scale-up과 여러 shard의 scale-out을 아래 항목으로 비교한다.

| 질문 | X9g 단일 대형 노드 | 여러 소형 shard |
|---|---|---|
| working set | 큰 resident set을 한 주소 공간에 유지 | shard별 hot set 축소 가능 |
| query | cross-shard merge 없음 | fan-out과 merge 지연 발생 |
| 장애 반경 | 한 노드 장애 영향이 큼 | 일부 shard로 제한 가능 |
| 복제 | 큰 replica 재구축 시간이 길 수 있음 | 병렬 복구 가능하지만 운영 복잡도 증가 |
| 배포 | 단순한 topology | partition key와 rebalancing 필요 |
| 비용 | 사용하지 않는 코어까지 포함 가능 | 작은 단위로 조정 가능 |

결정 기준은 “3TiB가 필요하다”가 아니라 실제 working set을 한 프로세스에 유지했을 때 얻는 query 단순성·지연 이점이 더 큰 장애 반경과 비용을 상쇄하는지다. 샤딩을 피하려고 scale-up했다가 replica rebuild나 maintenance 시간이 운영 목표를 넘으면 용량 이점이 신뢰성 부채가 된다.

## X9gd NVMe는 durable memory의 연장으로 간주할 수 없다

X9gd의 차이는 최대 11.4TB 로컬 NVMe다. 가장 큰 크기는 3개의 3,800GB NVMe SSD를 제공하고, 24xlarge는 3개의 1,900GB, 12xlarge는 3개의 950GB를 제공한다.[2] 이 장치는 spill, temporary table, search index cache, compaction scratch, 재생성 가능한 replica cache처럼 지연에 민감하지만 다시 만들 수 있는 데이터에 적합하다.

그러나 로컬 instance store를 데이터베이스의 유일한 durable log나 backup으로 간주하면 안 된다. 인스턴스 생명주기와 구분된 내구성을 요구하는 데이터는 EBS, 객체 스토리지 또는 원격 replica에 남겨야 한다. 메모리 최적화 인스턴스 사양 문서도 instance store가 있는 `d` 계열과 EBS-only 계열을 구분해 제시한다.[3]

X9gd를 택할 때는 정상 상태의 IOPS뿐 아니라 cache가 비어 있는 상태에서의 복구를 시험한다. 새 인스턴스를 띄우고 원격 원본에서 11.4TB까지 다시 채우는 동안 foreground latency가 어떻게 변하는지, cache warm-up에 얼마가 걸리는지, EBS·네트워크·CPU가 동시에 포화되는지 측정해야 한다. 이 결과가 허용 RTO를 넘으면 NVMe가 빠르다는 사실과 무관하게 운영 설계는 실패다.

## 이식성 확인 없이 Graviton5 성능만 비교하지 않기

X9g와 X9gd는 Arm64 기반이다. AWS는 Graviton 인스턴스가 주요 Linux 운영체제와 많은 보안·모니터링·관리·CI/CD 도구의 지원을 받는다고 설명한다.[2] 하지만 “대부분 지원”은 특정 애플리케이션 이미지와 플러그인, native extension이 준비됐다는 의미가 아니다.

후보 워크로드마다 다음을 확인한다.

- 컨테이너 이미지가 `linux/arm64`를 제공하는가
- JNI, Python wheel, database extension, compression library가 Arm64로 빌드되는가
- 상용 database 또는 EDA 라이선스가 해당 인스턴스와 코어 계산 방식을 지원하는가
- observability agent, backup agent, security sensor가 같은 기능을 제공하는가
- JIT warm-up과 compiler flag가 기존 환경과 동등한가
- failover 대상과 replica가 같은 architecture를 사용하며 복구 절차가 검증됐는가

Graviton 전체 페이지는 Graviton5에 192코어, 5배 큰 캐시, 최대 33% 낮은 inter-core latency가 있다고 설명한다.[4] 이 역시 제품군 수준의 공급자 측 설명이다. X9g에서 사용 중인 특정 database build의 lock contention이 33% 줄어든다고 바꿔 말할 수 없다. architecture 전환 성공 여부는 애플리케이션 fixture로 판단해야 한다.

## 공급자 최대 성능 문구를 구매 결정으로 바꾸는 법

AWS가 제시한 숫자를 버릴 필요는 없다. 다만 용도를 바꿔야 한다. 25% compute, 5배 L3, 2배 network, 1.8배 EBS는 기대 결과가 아니라 **검증할 병목 후보**다. 공개 자료에는 특정 데이터베이스·벡터 인덱스의 처리량, p99, cache miss, warm-up 또는 replica rebuild 시간이 없다. 이 값이 없는 상태에서는 성능 이득을 예산에 넣지 않고 파일럿 측정값을 의사결정 입력으로 삼는다.

1. X8g 기준선에서 CPU stall, LLC miss, memory bandwidth, network, EBS 중 실제 포화 축을 찾는다.
2. 같은 데이터·software·concurrency로 X9g를 실행한다.
3. hot set 크기를 단계적으로 바꿔 cache capacity 경계를 찾는다.
4. throughput과 p99를 자원 counter와 함께 해석한다.
5. X9gd라면 NVMe cold-start와 node replacement를 포함한다.
6. 단일 대형 노드의 장애 반경, replica rebuild, maintenance 시간을 SLO에 넣는다.
7. 시간당 비용이 아니라 처리한 유효 query, 완료한 simulation, 충족한 latency SLO당 비용으로 비교한다.

출시 자료는 구매 방식으로 Savings Plans, On-Demand, Spot을 명시한다.[1] 그러나 이 글의 공식 출처에는 리전·크기별 시간당 단가가 제시되지 않으므로 금액은 **미확정**이다. 견적 시점의 EC2 가격표에서 동일 구매 방식과 리전의 단가를 조회해 다음 식을 채운다.

`월 총비용 = X9g/X9gd 인스턴스 시간 × 시간당 단가 + EBS 용량·IOPS·처리량 + snapshot/객체 저장 + 데이터 전송 + 관측·백업·라이선스 + 병렬 검증 시간 + 장애·정비 중 예비/중복 노드 시간`

비교 분모는 `SLO를 충족한 query 수` 또는 `마감 안에 끝난 simulation 수`로 고정한다. X8g와 X9g를 같은 시간만 켜도 candidate shadow run, cache warm-up, replica 재동기화, rollback 대기 때문에 중복 시간이 생긴다. X9gd는 로컬 NVMe 자체를 별도 durable storage 절감으로 계산하지 않고, 원본 EBS·객체 저장·원격 replica 비용을 계속 포함한다. Spot은 재생성 가능한 batch나 복제 여유가 있는 작업에는 후보가 될 수 있지만, 3TiB state를 다시 채우는 시간이 길다면 interruption 뒤의 유휴·재처리 시간이 절감액을 넘을 수 있다.

통합 부담도 금액과 함께 측정한다. Arm64 image와 native extension을 준비하고, 운영 agent·backup·license를 확인하며, replica를 추가하고, traffic을 단계적으로 넘기는 데 든 엔지니어 시간을 기록한다. rollback은 X8g replica를 제거하지 않은 채 dual-write 또는 검증된 복제 경로를 유지하고, p99·오류율·replication lag·rebuild RTO 중 하나가 사전 한도를 넘으면 X8g로 traffic을 되돌리는 절차다. 되돌리는 데 걸린 시간과 그동안 유지한 이중 fleet 시간이 편의성의 실제 비용이다.

**도입**은 Arm64 호환성이 이미 검증됐고 단일 노드 working set이 sharding 복잡도를 피하게 하며, 정상·foreground-plus-rebuild 조건 모두에서 SLO당 비용이 기준선보다 낮을 때다. **파일럿**은 캐시 효과와 복구 시간이 아직 불확실할 때 X8g 한 개와 동급 X9g/X9gd 한 개로 진행한다. **대기**는 출시 두 리전이 데이터 배치 요구와 맞지 않거나 공식 단가를 반영한 총비용이 예산을 넘거나 durable state를 로컬 NVMe에만 둘 수밖에 없을 때다. 파일럿 종료 조건은 미리 정한다. 대표 fixture에서 기준선 대비 `p99 상한`, `LLC miss 또는 CPU stall 감소 목표`, `처리량 하한`, `cold rebuild RTO`, `SLO 충족 query당 총비용`을 수치로 등록하고, 모두 충족한 경우에만 확대한다. 실제 실행 전에는 이 항목들의 결과를 “개선”으로 기록하지 않는다.

## working set이 구매안을 결정하는 조건

X9g와 X9gd의 의미는 단순히 “더 큰 Arm 메모리 인스턴스”가 아니다. 3TiB resident set, 5배 커진 L3, DDR5-8800, 최대 100Gbps network와 72Gbps EBS, X9gd의 로컬 NVMe가 하나의 데이터 경로를 이룬다. 어느 한 숫자가 빨라졌다고 전체 시스템이 같은 비율로 빨라지지는 않는다.

도입 순서는 명확하다. 우선 working set을 전체 데이터·resident set·CPU hot set으로 나누고, cache miss와 p99의 관계를 측정한다. 그다음 scale-up이 sharding 복잡도를 줄이는 대신 장애 반경과 복구 시간을 감당할 수 있는지 확인한다. 마지막으로 X9gd NVMe를 재생성 가능한 계층으로 제한하고 cold rebuild를 실행한다. 이 절차를 통과했을 때만 AWS의 최대 성능 수치가 자신의 workload에 유효한 성능 계약으로 바뀐다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/memory-optimized-ec2-x9g-x9gd-instances/
[2] https://aws.amazon.com/ec2/instance-types/x9g
[3] https://docs.aws.amazon.com/ec2/latest/instancetypes/mo.html
[4] https://aws.amazon.com/ec2/graviton/
