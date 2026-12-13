---
title: 'P7 Rubin vs VeraRubin: 8 GPU 인스턴스와 NVL72를 가르는 모델 병렬화 경계'
date: 2026-12-08 08:05:00 +09:00
categories: ["개발/인프라"]
description: 'P7-Rubin 8 GPU와 P7-VeraRubin NVL72를 GPU 수가 아니라 모델·KV cache residency, NVLink와 EFA 경계, Capacity Blocks 조달 방식으로 선택한다.'
featured_image: 'https://picsum.photos/seed/ec2-p7-rubin-verarubin-model-parallel-boundary/1600/900'
tags: [aws, ec2, nvidia, rubin, gpu, distributed-training, capacity-blocks]
---

![어두운 밤하늘의 별과 희미한 은하수 아래 울타리가 보인다](https://picsum.photos/seed/ec2-p7-rubin-verarubin-model-parallel-boundary/1600/900)

AWS가 EC2 P7-VeraRubin UltraServer와 P7-Rubin 인스턴스를 정식 출시했다. 이름은 같은 P7이지만 배치 단위가 다르다. P7-Rubin은 Rubin GPU 8개를 한 NVLink domain으로 묶는다. P7-VeraRubin은 NVIDIA Vera Rubin NVL72를 기반으로 GPU 72개를 하나의 NVLink domain에 둔다. 전자는 미국 서부(오리건), 후자는 미국 동부(버지니아 북부)에서 제공되며 구매 경로는 둘 다 EC2 Capacity Blocks for ML이다.[1]

이 차이를 `8개 대 72개`로만 읽으면 비싼 장비 순위가 된다. 실제 선택은 모델 상태가 어디에 상주하고 어느 경계에서 통신하는가에 달려 있다. 단일 8-GPU domain에 모델과 KV cache가 들어가면 P7-Rubin이 단순하다. 8개를 넘어도 72-GPU NVLink domain 안에 들어가면 VeraRubin이 scale-out 통신을 피할 수 있다. 72개를 넘어 여러 UltraServer를 사용하면 EFA collective와 checkpoint 복구가 설계의 중심이 된다.

## 세 개의 경계를 우선 그린다

P7-Rubin 한 인스턴스는 8개 Rubin GPU, 총 2,016GB HBM4, 130TB/s HBM4 대역폭, FP4 기준 270PFLOPS를 제공한다고 AWS가 설명한다. 이 FP4 값은 sparsity를 적용하지 않은 수치다. 인스턴스당 RDMA 대역폭은 6.4Tbps다. AWS는 약 1조 parameter까지의 reasoning·multimodal inference와 reinforcement learning post-training을 대표 workload로 제시한다.[2]

P7-VeraRubin UltraServer는 72개 GPU, 20.7TB HBM4, 1,400TB/s GPU memory bandwidth, sparsity 없는 FP4 2,520PFLOPS를 제공한다. 72개 GPU는 여섯 번째 세대 NVLink를 통해 하나의 domain에 연결된다. UltraCluster용 p7n 구성은 GPU당 1,600Gbps EFAv5 RDMA, UltraServer당 합계 최대 115.2Tbps의 scale-out 대역폭을 제공한다.[2]

이 수치로 세 경계를 정의할 수 있다.

1. **8-GPU 경계**: 모델 weight, optimizer state 또는 serving의 KV cache가 P7-Rubin 한 인스턴스에 들어가는가.
2. **72-GPU 경계**: 8개에는 들어가지 않지만 하나의 NVL72 domain에는 들어가는가.
3. **EFA 경계**: 하나의 UltraServer를 넘어 여러 72-GPU domain 사이에 tensor·expert·pipeline traffic을 보내야 하는가.

경계를 넘을 때마다 software complexity와 장애 단위가 달라진다. GPU 숫자가 늘었다는 이유만으로 throughput이 선형 증가한다고 가정하면 안 된다. parallelism 방식, precision, batch, sequence length, expert routing, collective 크기가 실제 효율을 정한다.

## 모델 residency를 byte로 계산한다

첫 번째 질문은 peak FLOPS가 아니라 `한 replica가 요구하는 총 memory`다. weight만 세어서는 부족하다. training은 optimizer state, gradient, activation, communication buffer가 필요하다. inference는 weight 외에 KV cache가 context length, batch, concurrent sequence에 따라 커진다. MoE는 전체 parameter와 token당 활성 parameter가 다르지만, expert placement와 routing buffer 때문에 전체 weight residency를 무시할 수 없다.

조직 내부 capacity sheet에는 다음 값을 구분해 적는다.

- model weight bytes와 precision
- training 시 optimizer·gradient bytes
- activation peak와 recomputation 정책
- inference 시 sequence당 KV cache bytes
- 목표 batch·concurrency에서의 cache 총량
- runtime·graph·communication reserve
- checkpoint를 만들 때 필요한 host·local storage headroom
- 장애 GPU 또는 node를 제외했을 때 남는 memory 여유

총량이 2,016GB에 가깝다고 P7-Rubin에 억지로 채우지 않는다. fragmentation과 runtime buffer, 긴 context spike를 위한 여유가 필요하다. 반대로 20.7TB가 필요하지 않은 workload를 NVL72에 올리면 idle GPU를 Capacity Block 기간 동안 계속 보유할 수 있다. 가장 작은 failure domain 안에 안정적으로 들어가면서 목표 SLO를 만족하는 구성이 출발점이다.

## 병렬화는 domain마다 목적이 다르다

8-GPU P7-Rubin에서는 tensor parallel과 pipeline parallel을 비교적 작은 domain 안에서 구성할 수 있다. 모델 한 replica가 8개에 들어가고 여러 replica가 필요하다면 data parallel 또는 serving replica를 늘리는 방식이 자연스럽다. RL post-training은 policy, reference, reward, rollout worker의 자원 비율이 변하므로 모든 단계를 같은 GPU topology로 유지하지 않는 편이 낫다.

72-GPU NVL72에서는 더 큰 tensor parallel group, expert parallel, 긴 context의 KV cache 분산을 한 NVLink domain 안에서 처리할 여지가 생긴다. AWS는 standalone UltraServer를 multi-trillion-parameter MoE와 long-context reasoning model serving, large-model fine-tuning에 맞는다고 설명한다.[1] 그러나 72개를 하나의 거대한 group으로 만드는 것이 항상 정답일 수는 없다. collective 크기가 커질수록 straggler와 한 GPU 장애의 영향이 넓어질 수 있다. 72개 안에서 8·16·18·36 GPU sub-group을 비교하고 replica 수와 tail latency를 측정해야 한다.

여러 UltraServer를 잇는 순간에는 EFA가 scale-out fabric이 된다. 115.2Tbps는 p7n UltraServer 전체의 EFAv5 RDMA 합계이지 일반 VPC 애플리케이션이 한 flow로 얻는 대역폭과는 다른 값이다.[1] tensor collective, expert all-to-all, data-parallel gradient가 이 fabric을 경쟁한다. 통신량을 `bytes per step`, collective 시간을 `step time의 비율`, network stall을 `p50·p95`로 남긴다. 단순 link utilization 하나로는 congestion과 synchronization wait를 구분하기 어렵다.

## 공급자 배수는 서로 다른 지표다

AWS 발표는 P7-VeraRubin이 P6e-GB300 UltraServer보다 GPU compute 2.3배, GPU memory bandwidth 2.4배라고 한다.[1] P7 제품 페이지는 같은 비교 기준에서 inference 최대 2.5배, pretraining 최대 1.9배라고 설명한다.[2] 앞의 두 값은 hardware capability 축이고 뒤의 두 값은 workload performance 축이다. 네 숫자를 하나의 `2배 이상 빨라짐`으로 합치면 조건을 잃는다.

또한 NVIDIA는 NVL72에 대해 Blackwell과 비교한 token 비용과 전력당 throughput 수치를 제시하지만, 해당 페이지에는 Kimi-K2-Thinking의 32K/8K input/output sequence length 같은 특정 조건 또는 projected performance라는 단서가 붙는다.[3] NVIDIA 보고치는 AWS P7에서 우리 모델을 실행한 독립 결과로 볼 수 없다. 구매안에는 수치를 옮기기보다 source, comparator, precision, model, context, projection 여부를 함께 기록한다.

내부 benchmark는 다음 네 workload를 나눈다.

| workload | 핵심 결과 | 병렬화 관찰 |
|---|---|---|
| pretraining | tokens/s, time-to-train 추정 | step time, collective 비중, checkpoint pause |
| fine-tuning | samples/s, 수렴 품질 | activation memory, optimizer sharding |
| RL post-training | rollout·update 균형 | policy/reference/reward 간 idle |
| reasoning serving | tokens/s, p95·p99 latency | KV cache, prefill/decode 분리, replica headroom |

이 글에서는 어떤 benchmark도 실행하지 않았다. 따라서 P7-Rubin이 특정 1조 parameter 모델을 만족한다거나 NVL72가 특정 비용을 줄인다고 주장하지 않는다. 위 표는 Capacity Block을 예약하기 전 실험 계획이다.

## Capacity Blocks가 기술 선택을 조달 문제로 바꾼다

두 제품은 GA지만 일반 On-Demand로 언제든 시작하는 형태가 아니라 EC2 Capacity Blocks for ML로 제공된다.[1] Capacity Blocks 가격 페이지는 reservation fee를 예약 시점에 선불로 부과하고, 가격이 공급과 수요 추세에 따라 갱신된다고 설명한다. 페이지에 표시된 현재 VeraRubin UltraServer 요금도 특정 시점의 공급자 가격이며 향후 예약에 영구 유지된 목록으로 보장되지 않는다.[4]

그래서 모델 병렬화 계획과 reservation window를 함께 맞춰야 한다. 환경 설정, dataset staging, container pull, compiler tuning을 block 시작 뒤에 하면 비싼 GPU 시간을 태운다. 반대로 block 전에 software를 준비했더라도 실제 topology에서만 드러나는 collective 문제를 고려해 초기 canary 시간을 확보해야 한다.

Capacity Block 운영 계획에는 다음 gate가 필요하다.

- block 시작 전에 image digest, driver·CUDA·framework 조합을 유지한다.
- dataset과 checkpoint를 Region 가까이에 staging하고 무결성을 확인한다.
- 첫 시간에는 전체 training 대신 통신·storage·checkpoint canary를 실행한다.
- 예상 step time을 벗어나면 계속 실행할지 중단할지 기준을 정한다.
- block 종료 전 마지막 완전 checkpoint를 만들 수 있는 cutoff를 둔다.
- 종료 시점에 걸친 job을 시작하지 않도록 scheduler admission을 닫는다.

예약료를 이미 냈다는 이유로 실패한 run을 계속하는 sunk-cost 오류도 막아야 한다. 반대로 짧은 장애 때 즉시 전체 run을 포기하면 예약 capacity를 활용하지 못한다. framework restart 시간, checkpoint age, 남은 block 시간으로 재시작 판단을 자동화한다.

Capacity Blocks 청구는 두 부분으로 분리한다. 예약 시 선불하는 실제 quote를 `B_reservation`으로 두고, block 안에서 실제 사용한 instance-hours에 적용되는 운영체제 단가를 `P_os`로 둔다. `P_os`는 선택한 OS의 공식 추가 요금이 0일 때만 0으로 놓으며, 유료 OS를 관성적으로 0 처리하지 않는다. 검토 자료만으로 모든 조합의 고정 단가를 확정할 수 없으므로 둘 다 예약 시점·리전·기간·구성·OS의 계정 quote와 공식 가격표에서 가져오고 임의의 GPU-hour 또는 OS 단가를 쓰지 않는다.[4]

한 run의 총비용은 `B_reservation×예약 block 수 + 사용 instance-hours×P_os + block 밖 준비 인스턴스 시간 + S3·FSx·local staging 비용 + dataset·checkpoint 전송 + application·framework·model license + 실패 후 남은 idle block + 운영 인건비`다. 운영체제 비용과 application·framework·model license는 서로 다른 항목으로 유지한다. 유효 비용은 이를 accepted training step, accepted token 또는 SLO를 만족한 request로 나눈다. 이미 선불한 block의 미사용 시간과 checkpoint 실패로 잃은 시간을 분자에서 빼면 안 된다.

가장 가까운 현행 비교군은 AWS가 배수를 제시한 P6e-GB300 UltraServer다. 다만 P7-Rubin 8-GPU와 VeraRubin NVL72를 모두 같은 P6e 결과로 비교하지 말고, 동일 모델이 현재 실제로 배치된 topology를 baseline으로 둔다. 기대치는 2.3배·2.4배 hardware 수치를 그대로 tokens/s로 얻는 것이 아니다. 통신·checkpoint를 포함한 time-to-train 또는 SLO 내 tokens/s와 accepted unit당 총비용이 개선되는지를 본다.

## checkpoint 경로가 topology만큼 중요하다

제품 페이지는 P7-VeraRubin의 각 instance와 P7-Rubin instance에 30.4TB local NVMe를 제공하고, 공유 data에는 FSx for Lustre와 S3를 연결할 수 있다고 안내한다.[2] local NVMe는 빠른 staging과 checkpoint buffer에 쓸 수 있지만, 장기 보존의 유일한 위치로 삼으면 안 된다. multi-node run은 checkpoint를 만들 때 모든 rank의 상태가 같은 step을 나타내는지 확인하고 durable store로 승격해야 한다.

권장 구조는 `local write → node-level validation → shared filesystem aggregation → S3 durable copy`처럼 단계를 구분하는 것이다. 이는 AWS가 제공하는 자동 상태 machine과 달리 운영 설계 예시다. 각 단계에 checkpoint ID, model step, shard count, hash, 완료 시각을 기록한다. restore drill은 P7-Rubin 한 node 재시작과 여러 UltraServer job 재시작을 구분한다. 후자는 EFA topology와 rank mapping이 달라질 수 있으므로 단순 파일 존재 확인만으로 충분하지 않다.

serving에서도 같은 원리가 적용된다. KV cache는 재생성 가능한 상태인지, session affinity 때문에 손실 비용이 큰 상태인지 분류한다. 모델 weight loading과 cache warming 시간이 Capacity Block의 장애 복구 SLO에 포함돼야 한다. 빠른 FP4 연산이 있어도 20TB급 model state를 다시 읽는 시간이 길면 tail latency와 availability는 별개의 문제가 된다.

## 선택표는 GPU 수가 아니라 경계 비용으로 만든다

P7-Rubin은 한 replica가 8-GPU domain에 들어가고 여러 독립 replica나 RL component로 나눌 수 있을 때 우선 평가한다. failure domain이 작고 scheduler 단위가 단순하며, 오리건에 data path를 둘 수 있어야 한다. P7-VeraRubin standalone은 8개를 넘어선 모델·KV cache를 72-GPU NVLink domain 안에 유지해 scale-out collective를 줄일 때 가치가 있다. p7n UltraCluster는 한 NVL72를 넘는 pretraining·serving에서만 EFA 비용을 받아들일 이유가 생긴다.

리전도 architecture constraint다. VeraRubin은 버지니아 북부, Rubin 8-GPU는 오리건이다.[1] dataset residence, checkpoint copy, control plane, 사용자 latency를 다른 리전 수치로 얼버무리지 않는다. 두 유형을 한 pipeline에서 쓰려면 cross-Region transfer와 일관성, recovery 시 data availability를 별도 검토한다.

최종 승인 문서에는 네 값이 있어야 한다. `모델 residency 여유`, `step 또는 request에서 communication이 차지하는 비율`, `checkpoint 후 복구 시간`, `Capacity Block 유효 사용률`이다. pilot exit gate는 모델 품질 동등성, memory headroom, 내부 step-time·p99 latency SLO, restore RTO, accepted unit당 비용 상한을 모두 사전에 수치화하고, 실제 Capacity Block 한 window에서 모두 통과하는 것이다. 수치는 실행 전에 조직이 정하며 이 글은 통과 결과를 주장하지 않는다. 실패하면 더 작은 topology, P6e 기준군 또는 다음 block으로 돌아가고 장기 block을 확대하지 않는다. AWS와 NVIDIA의 최대치들은 후보를 좁히는 자료다. 실제 구매 결론은 동일 모델, precision, context, framework, block window에서 얻은 조직의 측정으로만 내려야 한다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/amazon-ec2-p7-verarubin-rubin-available/
[2] https://aws.amazon.com/ec2/instance-types/p7
[3] https://www.nvidia.com/en-us/data-center/vera-rubin-nvl72/
[4] https://aws.amazon.com/ec2/capacityblocks/pricing
