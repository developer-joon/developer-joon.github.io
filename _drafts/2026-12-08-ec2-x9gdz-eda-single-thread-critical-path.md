---
title: 'X9gdz 프리뷰, EDA 단일 스레드 병목에 먼저 넣어야 하는 이유'
date: 2026-12-08 07:55:00 +09:00
categories: ["개발/인프라"]
description: '고주파 Graviton5 X9gdz를 EDA 전체 처리량이 아니라 병렬화하기 어려운 순차 임계경로에 적용하고 공급자 최대 성능 수치를 검증하는 기준을 제시한다.'
featured_image: 'https://picsum.photos/seed/ec2-x9gdz-eda-single-thread-critical-path/1600/900'
tags: [amazon-ec2, x9gdz, graviton5, eda, arm64, performance]
---

![검은 지면과 밝은 회색 자갈 표면이 대각선으로 맞닿아 있다](https://picsum.photos/seed/ec2-x9gdz-eda-single-thread-critical-path/1600/900)

Amazon EC2 X9gdz는 고주파 변형 Graviton5를 사용하는 메모리 최적화 인스턴스다. AWS는 RTL simulation, formal verification, place and route(P&R), static timing sign-off 같은 EDA workload를 주요 대상으로 들고 “AWS에서 가장 빠른 EDA 인스턴스”라고 소개했다. 하드웨어는 vCPU 대 메모리 1:16, 최대 96 vCPU, 1.5 TiB 메모리, 11.4 TB local NVMe SSD를 제공한다. 다만 현재 상태는 US West(Oregon) 한 리전의 신청형 Preview다.[1]

이 인스턴스를 평가할 때 전체 EDA farm의 평균 처리량부터 보면 고주파 코어의 가치를 놓칠 수 있다. 대규모 regression은 job을 늘려 병렬화할 수 있지만 tape-out 일정을 결정하는 마지막 sign-off job, 긴 single-thread phase, serial dependency chain은 코어 수만 늘려도 짧아지지 않는다. X9gdz의 첫 배치 대상은 “가장 CPU를 많이 쓰는 작업”이 아니라 wall-clock critical path에서 병렬화가 어려운 작업이어야 한다.

## 최대 32%는 출발 가설이지 구매 결론으로 직결되지 않는다

AWS는 X9gdz가 comparable instance보다 sequential EDA job을 최대 32% 가속한다고 말한다. 또 Synopsys, Cadence, Siemens와 Graviton 최적화를 진행했고 공동 작업한 최근 tool release가 Graviton에서 최대 27% 빠르게 실행됐다고 밝혔다.[1]

두 수치는 모두 공급자 주장이다. 32% 문구에는 비교 대상의 정확한 instance SKU, EDA tool과 version, 설계 fixture, license 설정, thread 수, memory와 storage 조건이 공개돼 있지 않다. “최대”는 측정 집합의 상단 값이지 모든 job의 평균이나 최저 개선을 뜻하지 않는다. 27% 역시 X9gdz 대 X8g의 세대 비교라고 발표문에 적혀 있지 않다. vendor와 AWS가 최적화한 최근 tool release의 Graviton 결과이므로 32%와 더하거나 같은 benchmark의 다른 단계로 취급하면 안 된다.

따라서 도입 문서에는 다음처럼 경계를 적는 것이 정확하다.

- 공급자 발표: sequential EDA job 최대 32% 가속
- 공급자 발표: 공동 최적화된 최근 tool release의 Graviton 실행 최대 27% 향상
- 미공개: comparator SKU, fixture, tool·compiler version, 분산 방식, license 조건
- 내부 검증 필요: 우리 설계의 phase별 wall-clock, 결과 동등성, 실패율과 비용

“32% 빠르다”를 가정해 tape-out 일정을 바꾸기보다 32%를 상한 후보로 두고 같은 fixture에서 측정한다. 개선이 0%이거나 특정 phase에서만 나타나는 결과도 허용해야 benchmark가 구매 결론에 끌려가지 않는다.

## EDA wall-clock은 직렬 구간이 결정한다

한 design flow가 전처리, elaboration, simulation, formal proof, synthesis, P&R, timing sign-off로 이어진다고 하자. 각 단계 안에는 병렬화 가능한 구간과 직렬 구간이 섞여 있다. 전체 job 수를 늘리면 farm throughput은 좋아질 수 있지만 선행 단계 결과를 기다리는 critical chain은 그대로다.

Amdahl의 법칙 관점에서 전체 시간 중 직렬 비중이 클수록 single-thread performance 개선의 효과가 커진다. 반대로 job 대부분이 완전히 병렬이고 license token이 충분하다면 고주파 소수 코어보다 일반 X9g/X9gd의 더 큰 aggregate capacity가 유리할 수 있다. 그러므로 CPU utilization 평균이 아니라 다음 시간을 분해한다.

| 측정 항목 | 묻는 질문 |
| --- | --- |
| phase wall-clock | 일정상 가장 긴 단일 단계는 무엇인가 |
| active thread 분포 | 긴 구간이 실제로 몇 thread를 쓰는가 |
| CPU time / wall time | compute가 아니라 I/O·license를 기다리는가 |
| memory high-water mark | 1.5 TiB 안에 안정적으로 들어오는가 |
| local NVMe I/O | scratch가 병목이며 재생성 가능한가 |
| license wait | 빠른 CPU가 token 대기로 놀지 않는가 |
| failure·retry | 속도 향상이 재시도 증가로 상쇄되는가 |

critical path 후보는 runtime이 긴 job과 같지 않을 수 있다. 오래 걸려도 다른 작업과 겹쳐 실행되는 job은 전체 완료 시점을 밀지 않는다. 반면 20분짜리 serial sign-off가 매 iteration 끝에 있고 그 결과가 다음 단계를 막으면 일정 민감도가 크다. DAG에서 각 job의 earliest start와 downstream dependency를 함께 계산해 후보를 고른다.

## 네 가지 EDA 단계는 같은 방식으로 반응하지 않는다

### RTL simulation

simulation은 testbench별로 넓게 분산할 수 있지만 개별 test의 event loop나 elaboration은 single-thread 성능에 민감할 수 있다. X9gdz 평가에서는 전체 regression throughput과 가장 긴 단일 test runtime을 구분한다. 전체 suite가 빨라져도 long-tail test가 그대로면 sign-off 시점은 줄지 않을 수 있다.

또한 Arm64에서 simulator binary, DPI-C library, PLI/VPI extension, waveform tool과 사내 native plugin이 모두 지원되는지 확인해야 한다. main executable만 Arm64인 것으로는 충분하지 않다. x86 전용 shared object 하나가 남으면 그 test를 이식하거나 별도 pool로 보내야 한다.

### Formal verification

formal workload는 proof engine의 탐색, memory footprint, 병렬 worker와 solver 조합에 따라 양상이 크게 다르다. 단일 proof의 긴 serial 구간과 여러 property를 병렬로 푸는 throughput을 구분한다. 빠른 core가 어려운 property의 tail latency를 줄이는지, memory pressure 때문에 오히려 spill이 생기는지 본다.

결과 동등성도 필요하다. `proven`, `falsified`, `inconclusive`, timeout을 같은 의미로 비교하고 seed나 solver 설정 차이를 기록한다. 더 빠른 완료가 timeout 정책 변경이나 proof depth 축소에서 나온 것이면 hardware 개선으로 볼 수 없다.

### Place and route

P&R은 CPU, memory bandwidth, local scratch I/O와 distributed mode가 섞인다. X9gdz의 1.5 TiB와 11.4 TB NVMe는 큰 design의 working set과 임시 파일에 유용할 수 있지만 local NVMe는 영구 저장소로 사용할 수 없다. instance stop·termination과 장애 시 재생성 가능한 scratch만 두고 checkpoint와 최종 artifact는 내구성 있는 저장소로 보낸다.

P&R 결과는 runtime만 비교하지 않는다. timing, power, area, congestion과 violation count가 같은 acceptance boundary 안에 있어야 한다. tool version과 seed가 달라 결과 품질이 바뀌면 wall-clock 비교가 깨진다.

### Static timing sign-off

static timing은 release gate에 가까워 critical path 가치가 크다. corner와 mode를 병렬화할 수 있어도 한 corner의 분석, graph update 또는 보고서 생성에는 serial section이 남을 수 있다. 가장 늦게 끝나는 corner의 wall-clock과 license wait를 구분해 측정한다.

빠른 instance가 sign-off 시간을 줄여도 report의 path 수, constraint warning, unconstrained endpoint와 numerical tolerance가 기준과 같아야 한다. 속도를 위해 분석 옵션을 약화시키면 일정 단축이 아니라 검증 범위 축소다.

## Arm64 지원은 “실행 가능”보다 넓은 계약이다

X9gdz는 Graviton5, 즉 Arm64 환경이다. AWS는 주요 EDA vendor와 최적화를 진행했다고 발표했지만 조직의 실제 tool chain 전체가 지원 범위가 보장되지는 않는다. vendor matrix에서 정확한 product, version, feature와 licensing component를 확인해야 한다.

검토 대상은 다음과 같다.

- EDA 본체와 patch level
- license client·daemon 호환성
- Tcl/Python/Perl runtime과 native package
- 사내 C/C++ plugin, DPI, shared library
- compiler와 linker option
- container image의 architecture
- monitoring, security, backup agent
- golden script가 호출하는 보조 binary

멀티아키텍처 container tag가 있더라도 실제 digest가 Arm64 image인지 유지한다. 에뮬레이션으로 실행되는 도구는 benchmark에서 제외하거나 별도 표시한다. 기능 성공만 확인하지 말고 vendor support contract가 Preview instance와 해당 리전을 포함하는지 확인한다. 지원되지 않는 조합에서 얻은 좋은 성능은 production adoption 근거가 되기 어렵다.

## license token은 성능 수치의 숨은 분모다

EDA software 비용은 instance 비용보다 license token이 더 큰 제약일 수 있다. 고주파 core로 job이 빨리 끝나면 token 점유 시간이 줄어 같은 token pool의 처리량이 높아질 수 있다. 반대로 distributed option이 추가 token을 쓰거나 Arm64용 license path가 다르면 기대와 달라진다.

benchmark에는 다음을 함께 기록한다.

- job당 획득 token 종류와 수
- token 대기 시간
- 실제 token 점유 시간
- timeout·재시도 때 token 반환 지연
- 동시 job 수와 queue policy
- wall-clock당 license 비용 또는 내부 환산 비용

instance 단가만으로 price-performance를 계산하면 license wait가 긴 환경에서 잘못된 결론을 낼 수 있다. “job runtime 20% 감소”가 “tape-out iteration 20% 감소”로 이어지려면 token queue와 downstream dependency도 함께 줄어야 한다.

## 비교 fixture는 동일한 입력과 결과 판정을 가져야 한다

X9gdz Preview 평가에는 유지된 설계 snapshot과 tool chain을 사용한다. 비교군은 현재 production instance와 가능한 한 CPU·memory·storage 조건이 비슷한 후보로 정하되, exact comparator를 기록한다. AWS 발표의 `comparable instances`를 임의 SKU로 해석하지 않는다.

fixture manifest에는 다음 필드를 둘 수 있다.

```yaml
workload: static-timing-signoff
design_snapshot: <immutable-id>
tool: <product>
tool_version: <exact-version>
architecture: arm64
threads: <count>
memory_limit_gib: <value>
scratch_layout: <description>
license_features: [<feature>]
expected_artifacts: [<report>]
acceptance: <timing-and-result-boundary>
```

이 manifest는 제안 형식이며 여기 적힌 fixture를 이 글에서 실행 결과로 제시하지 않는다. 실제 평가에서는 secret, 고객 설계명과 license server 주소를 넣지 않고 내부 보안 저장소와 연결한다.

각 후보에서 warm-up과 반복 실행을 구분한다. local cache가 찬 실행만 비교하거나 첫 실행만 비교하면 편향된다. 입력 배치, EBS와 NVMe 배치, network path, availability zone, tool license와 thread 수를 유지한다. 평균뿐 아니라 median, p95, long-tail과 실패를 보고, 작은 표본에서 최대 개선 한 건만 고르지 않는다.

## 결과 동등성이 우선, wall-clock이 다음이다

EDA 결과는 단순 checksum 동일성을 요구하기 어려울 수 있다. architecture, thread scheduling, tool build에 따라 비결정적 metadata나 순서가 달라질 수 있다. 그렇다고 “완료됐다”만으로 동등성을 인정해서도 안 된다. workload별 의미 있는 acceptance를 정한다.

- simulation: pass/fail 집합, assertion, coverage와 waveform 차이
- formal: property 상태, counterexample, proof depth와 timeout
- P&R: timing·power·area·congestion과 violation
- sign-off: setup/hold 결과, path count, warning과 constraint coverage

동등성 gate를 통과한 실행만 성능 집계에 포함한다. 실패한 run을 제외하고 성공 run만 평균 내면 빠르지만 불안정한 platform을 과대평가할 수 있으므로 failure rate와 retry cost도 함께 보고한다.

## X9g/X9gd의 수치를 X9gdz에 자동 전이하지 않는다

X9g 제품 페이지는 일반 X9g/X9gd가 X8g 대비 최대 25% compute performance, 5배 L3 cache, DDR5 8800 MT/s memory, 최대 2배 network와 1.8배 EBS bandwidth를 제공한다고 설명한다. X9gd는 최대 11.4 TB NVMe를 갖는다. 같은 페이지는 X9gdz를 최고 주파수 Preview 변형으로 별도 설명한다.[2]

여기서 일반 X9g/X9gd 세대 수치를 X9gdz benchmark 결과처럼 사용하면 안 된다. 계열이 같은 Graviton5를 써도 SKU, frequency, vCPU ceiling과 workload 조건이 다르다. X9gdz의 공개된 핵심은 고주파, 1:16 비율, 최대 96 vCPU·1.5 TiB·11.4 TB와 EDA 대상 Preview다. 나머지 세대 비교는 해당 페이지의 X9g/X9gd 범위로 유지한다.

Graviton 전체 페이지의 “최대 20% 낮은 비용”, “최대 60% 낮은 에너지” 같은 문구도 broad family claim이다.[3] X9gdz Preview의 EDA job 비용이나 에너지 측정으로 바꾸지 않는다. 특히 Preview 가격이 공개 도입 조건과 다를 수 있으므로 정확한 price-performance는 승인된 계정의 실제 조건으로 계산해야 한다.

## Preview의 운영 제약을 benchmark에 포함한다

X9gdz는 US West(Oregon) 한 곳에서 Preview로 제공된다. 현재 EDA 데이터가 다른 리전 또는 온프레미스에 있다면 입력 전송 시간, data residency, export control, 결과 회수와 transfer 비용이 전체 일정에 들어간다. compute phase만 빨라져도 staging이 더 오래 걸리면 end-to-end tape-out flow는 개선되지 않는다.

Preview capacity와 instance availability도 운영 변수다. benchmark가 성공해도 필요한 tape-out 기간에 capacity를 확보할 수 있는지, interruption 없이 예약 가능한지, quota와 지원 경로가 무엇인지 확인한다. GA를 전제로 장기 표준 이미지를 만들거나 단일 리전에 production gate를 의존하지 않는다.

또한 X9gdz는 6세대 Nitro System과 Nitro Isolation Engine을 사용한다고 AWS가 발표했다.[1] 이 보안 설명은 유용하지만 EDA artifact 보호 전체를 대신하지 않는다. AMI hardening, EBS·S3 암호화, local NVMe 삭제, license credential, network egress, admin access와 로그 정책은 여전히 고객 설계 영역이다. Nitro 설명을 반복해 성능 도입 근거로 삼지 않는다.

## Preview 견적은 코어 시간이 아니라 tape-out 경로 전체로 계산한다

최종 비교표에는 단순 job/hour보다 일정과 license를 결합한 지표가 필요하다.

| 지표 | 의미 |
| --- | --- |
| critical-path wall-clock | tape-out 완료 시점을 직접 미는 시간 |
| queue + license wait | compute 외부 지연 |
| valid run rate | 결과 gate를 통과한 실행 비율 |
| critical minutes per token | 제한된 license의 일정 효율 |
| end-to-end elapsed | staging·compute·artifact 회수 전체 |
| cost per accepted run | 실패·재시도를 포함한 비용 |

검토한 공식 자료에는 X9gdz Preview의 고정 시간당 단가가 없다. 따라서 공개 X9g나 X8g 가격을 대신 넣지 않고 승인 계정에 제시된 `P_x9gdz`와 현재 production comparator의 실효 시간당 비용 `P_base`를 변수로 둔다. 월 비용은 `X9gdz 실행시간×P_x9gdz + 기준 pool 유지시간×P_base + EBS·S3 저장 + Oregon 안팎 전송 + license token-hour + 실패·재시도 시간 + 운영 인건비`로 계산한다. local NVMe 용량은 인스턴스 가격에 포함될 수 있어도 내구 저장소를 없애지 못하므로 checkpoint·artifact의 EBS/S3 비용을 0으로 두면 안 된다. Preview capacity 확보 방식이나 별도 약정이 제시되면 그 예약·최소 사용 비용도 독립 항목으로 넣는다.

가장 가까운 현재 비교군은 조직이 실제로 쓰는 EDA production SKU다. AWS의 32% 문구가 comparator를 공개하지 않았으므로 X8g나 일반 X9g를 임의의 기준군으로 바꾸지 않는다. x86 vendor 인증 환경을 쓰고 있다면 architecture 전환 비용까지 포함한 그 SKU가 기준이고, 이미 Graviton EDA queue가 있다면 동일 메모리·scratch 조건의 현행 Graviton이 기준이다. 기대 결과는 `AWS 최대치 재현`이 아니라 accepted run당 critical-path minute와 총비용이 함께 감소하는 것이다.

X9gdz 채택 조건은 “최대 32%에 가까운가”가 아니라 현재 병목에 유의미한 감소가 있고, 결과 동등성과 Arm64 support가 유지되며, license·리전·Preview 위험을 포함해도 이익이 남는가다. RTL simulation에서는 long-tail test, formal에서는 어려운 proof, P&R에서는 serial optimization과 scratch, timing에서는 가장 늦은 corner를 우선 본다.

평가 결과가 좋더라도 한 번에 farm 전체를 옮기지 않는다. Arm64로 검증된 tool·plugin 조합과 critical path job만 별도 queue로 라우팅하고, x86 또는 기존 Graviton pool을 fallback으로 유지한다. version upgrade마다 결과 동등성과 성능 회귀를 다시 측정한다. AWS와 vendor의 최신 최적화가 도움을 줄 수 있지만 정확한 효과는 tool release마다 달라질 수 있다.

pilot exit gate는 사전에 숫자를 채워 승인한다. 예를 들어 대표 design snapshot별 `결과 동등성 100%`, `valid run rate가 기준군보다 나쁘지 않음`, `critical-path p95가 내부 목표 이상 감소`, `accepted run당 총비용이 예산 상한 이하`, `Oregon capacity와 vendor 지원 확인`을 모두 만족할 때만 해당 queue를 확대한다. 감소율과 예산 상한은 이 글이 만들어 낸 결과가 아니라 조직이 tape-out 일정과 견적에서 정할 값이다. 하나라도 실패하면 Preview는 종료하고 기존 queue로 되돌린다.

X9gdz의 설계 의도는 분명하다. 많은 코어를 무조건 더하는 대신 높은 per-core 성능과 큰 메모리, local NVMe로 순차 EDA 구간을 겨냥한다. 그래서 이 Preview의 올바른 첫 질문을 “farm 전체가 몇 퍼센트 빨라지는가”로 잡아서는 안 된다. “우리 tape-out DAG에서 가장 늦게 끝나는 직렬 구간은 무엇이며, 같은 결과·license·storage 조건에서 그 wall-clock을 얼마나 줄이는가”다. 공급자의 최대 32%와 27%는 그 질문을 시작하게 하는 자료이지 답 자체로 삼을 수 없다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/high-frequency-graviton5-ec2-x9gdz/
[2] https://aws.amazon.com/ec2/instance-types/x9g
[3] https://aws.amazon.com/ec2/graviton/
