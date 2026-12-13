---
title: 'EC2 M6·M5 Pro Mac 프리뷰: 빌드 속도보다 24시간 CI 호스트 점유율을 보라'
date: 2026-12-08 08:00:00 +09:00
categories: ["개발/인프라"]
description: 'EC2 M6·M5 Pro Mac을 짧은 빌드 벤치마크가 아니라 Dedicated Host의 최소 24시간 할당, 큐 분리, 캐시와 동시성으로 평가하는 방법을 정리한다.'
featured_image: 'https://picsum.photos/seed/ec2-m6-m5-pro-mac-ci-host-utilization/1600/900'
tags: [aws, ec2, mac, ci, xcode, dedicated-host, apple-silicon]
---

![키 큰 나무가 양쪽에 줄지어 선 곧은 숲길](https://picsum.photos/seed/ec2-m6-m5-pro-mac-ci-host-utilization/1600/900)

AWS가 EC2 M6 Mac과 M5 Pro Mac 인스턴스를 프리뷰로 공개했다. M6 Mac은 Apple M6의 12코어 CPU·12코어 GPU·32GB 통합 메모리를, M5 Pro Mac은 18코어 CPU·20코어 GPU·64GB 통합 메모리를 쓴다. 공개 리전은 미국 동부(오하이오) 한 곳이다. AWS는 애플리케이션 빌드 성능이 M6 Mac은 M4 Mac보다 최대 34%, M5 Pro Mac은 M4 Pro Mac보다 최대 22% 높다고 설명한다.[1]

두 숫자만 보면 더 빠른 칩을 고르는 문제처럼 보인다. 그러나 EC2 Mac의 비용 단위는 실행한 CI job이 아니라 Dedicated Host다. Mac 인스턴스는 bare metal로만 제공되고 호스트 하나에 인스턴스 하나만 실행한다. 호스트를 해제하려면 최소 24시간이 지나야 한다.[2] 7분짜리 빌드가 5분이 됐다는 결과만으로는 하루 동안 비어 있는 호스트 비용을 설명할 수 없다. 이 글은 실제 벤치마크를 실행한 결과로 제시하지 않는다. 프리뷰를 평가할 때 수집해야 할 지표와 배치 정책을 제안한다.

## 사양표보다 우선 과금 단위를 모델링한다

M6와 M5 Pro는 모두 2TB 로컬 스토리지, 최대 10Gbps 네트워크, 8Gbps EBS 대역폭을 제공하고 macOS 27.0 이상을 지원한다. AWS 제품 페이지는 M6를 일반적인 build·test workload에, M5 Pro를 대형 Xcode 프로젝트, 병렬 simulator test, GPU 집약 작업, 메모리를 많이 쓰는 AI agent 환경에 맞춘다.[2] 이 구분은 유용하지만, 그대로 구매 규칙으로 쓰기에는 빠진 것이 있다.

첫째, 성능 향상률의 비교 기준이 다르다. 34%는 M6 대 M4이고 22%는 M5 Pro 대 M4 Pro다. 34가 22보다 크다고 해서 M6가 M5 Pro보다 더 빠르다고 단정할 수 없다. 둘째, AWS가 공개한 값에는 Xcode 버전, 프로젝트 크기, clean·incremental build 여부, dependency cache 상태가 제시되지 않았다. 이는 AWS가 보고한 최대치이며 우리 저장소의 측정값으로 제시된 수치가 아니다. 셋째, M6의 32GB와 M5 Pro의 64GB 차이는 CPU 빌드 시간보다 simulator 수, agent 병렬성, 메모리 압박으로 인한 재시도에 더 크게 나타날 수 있다.

따라서 비교 단위를 `한 job의 소요 시간`에서 `24시간 호스트가 완료한 유효 job 수`로 바꿔야 한다. 다음 항목을 같은 시간축에 놓는다.

- 호스트 할당부터 첫 job 시작까지 걸린 준비 시간
- clean build와 warm-cache build의 p50·p95 시간
- 24시간 동안 성공한 build·test job 수
- queue가 비어 호스트가 놀았던 시간과 그 비율
- simulator boot 실패, 테스트 flake, 메모리 부족 재시도 시간
- Xcode·macOS AMI 교체와 host scrubbing 때문에 job을 받지 못한 시간
- host 해제 가능 시각 뒤에도 남은 예약·큐 때문에 유지한 시간

이 원장은 시간당 가격을 몰라도 만들 수 있다. 비용이 공개되거나 견적에 반영되면 `호스트 비용 / 성공한 유효 job 수`를 계산한다. 실패한 job을 분모에 넣어 단가를 낮춰 보이면 안 된다. 실패를 찾은 테스트도 가치가 있지만, 인프라 효율 지표에서는 실패 원인을 별도 분류해야 한다.

## M6와 M5 Pro는 속도 등급이 아니라 큐 등급이다

두 유형을 한 autoscaling pool에 섞고 우선 빈 호스트로 job을 보내면 결과 해석이 어려워진다. workload class를 우선 정의하는 편이 낫다.

**M6 큐**에는 작은·중간 Xcode 프로젝트, 단일 simulator 중심 테스트, 패키지 빌드, 코드 서명 전 정적 검사를 배치한다. 이 큐의 목표는 높은 job 회전율과 warm cache 재사용이다. M6의 AWS 보고 최대 34% 향상이 실제로 의미가 있으려면 동일한 M4 기준 runner와 같은 commit, Xcode, dependency lockfile, cache 상태를 맞춰야 한다.

**M5 Pro 큐**에는 64GB 통합 메모리를 활용할 수 있는 대형 workspace, 여러 simulator를 동시에 띄우는 테스트, GPU rendering 작업, 로컬 모델이나 coding agent를 함께 구동하는 job을 배치한다. 단일 build가 조금 빠른지가 아니라, M6에서 메모리 압박 때문에 직렬화했던 단계나 재시도했던 작업을 안정적으로 병렬 처리하는지가 판단 기준이다.

큐 경계에는 예외가 필요하다. 프로젝트 파일 수만으로 memory footprint를 예측하지 말고 과거 실행에서 얻은 최대 resident memory, simulator 수, GPU 사용 여부, timeout 이력을 metadata로 붙인다. 새 job은 처음에는 M6 canary로 보내고, memory pressure나 runtime threshold를 넘으면 M5 Pro class로 승격할 수 있다. 반대로 M5 Pro에서 자원 사용이 낮은 job은 M6로 내리는 후보가 된다. 이 분류는 AWS API의 필드가 아니라 조직이 운영할 내부 정책이다.

## 24시간을 채우는 스케줄링이 핵심이다

Mac Dedicated Host는 초 단위로 과금되더라도 최소 할당 기간이 24시간이다.[2] 그래서 Linux runner처럼 큐가 줄었다고 몇 분 뒤 바로 반납하는 전략이 맞지 않는다. 이미 지불해야 하는 24시간 안에서 useful work를 앞당기는 방식이 필요하다.

예를 들어 업무 시간의 pull request CI만 채우고 야간에 호스트를 비워 두기보다, 우선순위가 낮은 nightly regression, 여러 Xcode 버전 호환성 검사, dependency cache warming, AMI 후보 검사를 빈 구간에 배치할 수 있다. 다만 job을 만들어 내기 위해 불필요한 테스트를 반복해서는 안 된다. `필수 CI`, `지연 가능한 검증`, `유지보수` 세 종류를 구분하고, 각 종류가 사용한 시간을 기록해야 점유율이 품질과 연결된다.

호스트의 24시간 경계도 동일 시각에 몰지 않는다. 모든 호스트를 오전 9시에 할당하면 다음 날 오전 9시에 동시에 해제 판단이 발생하고, 큐가 잠깐 늘었을 때 전체를 하루 더 보유할 수 있다. 할당 시각을 분산하면 release 가능한 host를 순차적으로 고를 수 있다. 해제 후보는 단순 CPU idle이 아니라 다음 조건으로 결정한다.

1. 최소 할당 시간이 지났는가.
2. 해당 host에만 남아 있는 signing material이나 build artifact가 정리됐는가.
3. 실행 중이거나 곧 시작할 release job이 없는가.
4. 남은 host가 예상 p95 queue를 처리할 수 있는가.
5. AMI rotation 또는 장애 재현을 위해 보존할 필요가 없는가.

EC2 설명서는 stop 또는 terminate 뒤 Dedicated Host에 scrubbing workflow가 수행된다고 안내한다.[3] 따라서 종료 직후 동일 host를 즉시 재사용할 수 있다고 가정하지 말고, scrubbing과 새 instance 준비 시간을 관측해야 한다. 이 시간은 build benchmark에는 나타나지 않지만 fleet throughput에는 직접 영향을 준다.

## 캐시는 성능 자산이면서 재현성 위험이다

2TB 로컬 스토리지는 dependency, DerivedData, simulator runtime을 가까이 두는 데 유용하다. 하지만 warm cache만으로 두 유형을 비교하면 새 host, 새 AMI, 장애 복구 직후의 성능을 숨긴다. 평가에는 세 경로가 필요하다.

- **cold 경로**: 새 호스트와 새 AMI에서 cache 없이 시작한다.
- **controlled-warm 경로**: 동일한 lockfile·Xcode 조합으로 만든 검증된 cache만 복원한다.
- **steady-state 경로**: 실제 큐가 만든 cache hit·miss와 eviction을 그대로 관찰한다.

세 결과를 섞어 평균 하나로 만들지 않는다. cold 경로는 scale-out과 복구 시간을, controlled-warm은 재현 가능한 최적 상태를, steady-state는 실제 운영 효율을 보여준다. cache가 오래돼 빌드가 성공했지만 clean build에서 실패하는 경우도 별도 실패로 기록한다.

AMI rotation도 같은 이유로 하루 단위 운영 항목이다. Xcode 업데이트 직후 모든 host를 교체하면 24시간 최소 할당이 겹치거나 capacity가 두 배로 필요한 시간이 생길 수 있다. 새 AMI를 소수 host에 우선 배포해 cold build, signing, simulator, artifact upload를 확인하고 점진적으로 교체한다. 프리뷰 리전이 오하이오 한 곳뿐이므로 다른 리전의 Linux CI나 artifact store와 통신할 때의 전송 시간과 egress 경로도 함께 본다.[1]

## 비교 실험은 같은 하루를 재생해야 한다

공정한 canary는 M4·M4 Pro 기준군과 M6·M5 Pro 후보군에 동일 commit 목록을 보낸다. 각 job에는 다음 snapshot을 남긴다.

| 축 | 기록할 값 |
|---|---|
| 소프트웨어 | macOS, Xcode, SDK, compiler, simulator runtime |
| 코드 | commit SHA, dependency lock hash, clean/incremental |
| 자원 | instance type, memory peak, CPU time, GPU 사용 |
| 큐 | enqueue·start·finish 시각, retry 횟수 |
| cache | hit 여부, restored bytes, cache 생성 세대 |
| 결과 | 성공·실패·flake·infra error, artifact hash |
| 호스트 | allocation 시각, release 가능 시각, idle·scrub 시간 |

한두 개 대표 project만 빠르게 돌린 결과로 fleet을 바꾸지 않는다. 작은 앱, 큰 workspace, simulator-heavy suite, release archive와 signing처럼 서로 다른 class를 같은 24시간 창에 재생한다. 비교 기간 동안 commit 도착 패턴이 다르면 한쪽 host의 idle이 커질 수 있으므로 recorded queue를 재생하거나 같은 job을 양쪽에 shadow dispatch한다. 실제 release artifact는 한쪽만 승격하고, 비교용 결과는 배포하지 않는다.

이 글에서는 이 실험을 실행하지 않았다. 따라서 M6가 특정 조직의 비용을 줄이거나 M5 Pro가 몇 개 simulator를 안정적으로 처리한다고 결론 내리지 않는다. 수락 기준은 사전에 정한다. 예를 들면 `성공 job당 host-minute 감소`, `p95 queue wait 상한`, `infra retry rate 비증가`, `cold-start 회복 시간 상한`이다. 34%나 22%를 수락 기준으로 복사하지 않는다.

추가로 평균값만 비교하지 않는다. 하루 전체 throughput이 같아도 특정 시간대의 queue wait가 길어지면 pull request feedback이 늦어질 수 있다. 반대로 release archive 하나가 오래 걸려도 일반 pull request queue와 격리돼 있다면 개발자 체감은 나아질 수 있다. job class별 p50·p95와 deadline miss를 따로 보고, host 단위 utilization과 사용자 대기 시간을 한 지표로 합치지 않는다. 월요일 오전의 burst, release 직전의 archive 집중, 야간 regression처럼 arrival pattern이 다른 구간을 각각 남긴다.

장애 시나리오도 정상 실행과 같은 비중으로 본다. runner process만 재시작하는 경우, macOS를 reboot하는 경우, instance를 stop·start하는 경우, host를 교체하는 경우는 cache와 준비 시간이 다르다. 각 경로에서 마지막 성공 artifact가 재사용 가능한지, signing 권한이 예상대로 폐기되는지, 새 runner가 queue에 들어오기까지 얼마나 걸리는지를 측정한다. 정상 build의 몇 퍼센트 향상이 장애 뒤 한 시간의 queue backlog로 사라진다면 fleet 결정에 그 비용을 반영해야 한다.

## 하루 가격표가 없을 때도 손익분기점을 계산할 수 있다

검토한 공식 자료에는 M6·M5 Pro Mac Preview의 확정 시간당 가격이 없다. M4·M4 Pro의 공개 가격을 새 칩 가격으로 대입하지 말고, 실제 견적의 Dedicated Host 시간당 단가를 각각 `H_m6`, `H_m5pro`, 현재 기준군을 `H_m4`, `H_m4pro`로 둔다. Mac host 비용은 할당 건마다 `max(24시간, 실제 할당시간)×H`로 모델링하되, 24시간 이후의 정확한 초 단위 청구와 세금·계약 할인은 실제 bill을 대조한다. 여기에 EBS, artifact·cache 저장소, Ohio와 다른 리전 사이 data transfer, AMI 중복 운영, software·signing license, idle·scrub·장애 재현 시간과 운영 인건비를 더한다.

비교 지표는 `월 총비용 / 배포 가능한 accepted job 수`다. 새 host를 하루 더 유지할지의 손익분기점은 `남은 queue가 절약하는 runner-minute·개발자 대기비용`과 `추가 24시간 또는 실제 추가 billable window 비용`을 비교한다. Savings Plans가 Mac Dedicated Host에 자동으로 적용된다고 가정하지 않으며, Preview capacity를 위해 별도 약정이나 예약이 필요하면 그 비용도 분리한다. 로컬 2TB cache는 편의성이 있지만 host 교체 때 복원해야 하므로 원격 cache 저장·전송과 cold-start 비용은 계속 남는다.

## 기존 M4 계열을 대체하는 기준과 pilot 종료선

가장 가까운 현재 비교군은 AWS 발표가 명시한 M4 Mac과 M4 Pro Mac이다. M6의 34%는 M4 대비, M5 Pro의 22%는 M4 Pro 대비이므로 교차 순위를 만들지 않는다. 동일 queue trace를 각 쌍에 재생하고 accepted job/day, p95 queue wait, peak memory, infra retry, host utilization, accepted job당 총비용을 비교한다. 예상 효과는 공급자 최대 배수의 재현이 아니라 M6가 일반 queue의 회전율을 높이거나 M5 Pro가 memory·simulator 병목을 제거해 **유효 작업 수**를 늘리는 것이다.

pilot을 시작하기 전에 queue class별 목표를 적는다. 모든 artifact·signing 결과가 기준군과 동등하고, infra retry rate가 악화되지 않으며, p95 queue wait가 내부 SLO 안이고, accepted job당 총비용이 승인 상한 이하이고, cold host가 목표 시간 안에 ready가 될 때만 해당 class를 확대한다. 이 상한과 목표 시간은 측정 전 조직이 정할 값이지 이 글의 실행 결과가 아니다. 어느 gate든 실패하거나 Ohio Preview capacity를 반복 확보하지 못하면 M4·M4 Pro pool을 유지한다.

## Dedicated Host를 낭비하지 않는 rollout

첫 단계는 오하이오에 비프로덕션 runner account와 전용 subnet을 만들고, signing key와 배포 권한 없이 compile·test만 수행하는 것이다. 프리뷰 instance를 production release의 유일한 경로로 만들지 않는다. 둘째, M6와 M5 Pro에 보낼 job class를 명시하고 기존 M4·M4 Pro 기준군을 유지한다. 셋째, 최소 24시간 단위로 queue trace를 모아 host occupancy와 성공 throughput을 비교한다. 넷째, AMI rotation·host stop·재할당을 포함한 cold 경로를 시험한다. 마지막으로 공급자 수치가 아니라 이 원장의 결과로 fleet 비율을 조정한다.

결론은 칩 순위로 끝나지 않는다. M6는 회전율 높은 일반 build queue에, M5 Pro는 메모리와 병렬 simulator가 병목인 queue에 적합할 가능성이 있다. 하지만 이 가설이 비용 결정이 되려면 24시간 Dedicated Host 안에서 몇 개의 유효 job을 끝냈는지, cold start와 유지보수로 얼마를 잃었는지까지 보여야 한다. EC2 Mac에서는 가장 빠른 5분보다 비어 있는 나머지 23시간 55분이 더 비싼 지표일 수 있다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/ec2-m6-m5-pro-mac-preview/
[2] https://aws.amazon.com/ec2/instance-types/mac/
[3] https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-mac-instances.html
