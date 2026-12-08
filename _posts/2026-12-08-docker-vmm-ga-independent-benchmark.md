---
title: 'Docker VMM GA 검증 설계: WSL 2·Hyper-V·Apple Virtualization보다 빠른지 재는 법'
date: 2026-12-08 01:15:00 +0900
categories: ["개발/인프라"]
description: 'Docker Desktop 4.101의 Docker VMM GA 범위와 전환 조건을 확인하고, WSL 2·Hyper-V·Apple Virtualization을 같은 조건에서 비교하기 위한 독립 벤치마크를 설계한다.'
featured_image: 'https://picsum.photos/seed/docker-vmm-ga-independent-benchmark/1600/900'
tags: [docker, docker-desktop, docker-vmm, virtualization, wsl2, hyper-v, apple-virtualization, benchmark]
---

![초지 뒤로 이어진 짙은 침엽수 숲](https://picsum.photos/seed/docker-vmm-ga-independent-benchmark/1600/900)

Docker VMM이 Docker Desktop 4.101에서 정식 제공(GA)됐다. 발표 범위는 macOS, Windows **x86**, Linux다. Docker는 일반적인 실제 작업이 대략 두 배 빨라지고, 컨테이너 작업이 끝난 뒤 사용하지 않는 메모리를 호스트에 반환한다고 설명한다. 신규 설치의 기본 백엔드도 Docker VMM으로 점진 전환할 계획이다. 그러나 기존 Docker Desktop 설치는 자동으로 바뀌지 않는다. 사용자가 직접 전환하지 않는 한 현재 백엔드가 유지되고, Apple Virtualization framework·WSL 2·Hyper-V·Linux의 QEMU도 계속 지원된다.[1]

“GA”와 “우리 노트북에서도 더 빠르다”는 서로 다른 명제다. 4.101 릴리스 노트가 보장하는 것은 Docker VMM의 제품 상태가 GA가 됐다는 사실이다.[2] 반면 두 배, Windows 첫 대형 코드베이스 검색의 WSL 2 대비 19.5배·Hyper-V 대비 7.0배 같은 숫자는 Docker가 정한 장비·자원·파일 배치·fixture에서 얻은 공급자 측 결과다. 이 글에서는 Docker VMM, WSL 2, Hyper-V, Apple Virtualization 사이의 자체 성능 시험을 **실행하지 않았다**. 따라서 뒤에서 제시하는 시간과 처리량은 결과가 아니라, 재현 가능한 독립 벤치마크를 만들기 위한 측정 항목과 판정 규칙이다.

## 무엇이 GA가 됐고, 무엇이 자동으로 바뀌지 않는가

Docker VMM은 Linux 컨테이너를 실행하는 Docker Desktop VM을 관리하는 가상 머신 모니터다. 컨테이너 런타임 자체를 새 것으로 바꾸는 발표라기보다, Linux VM 아래쪽의 가상화 계층을 Docker가 컨테이너 워크로드에 맞춰 직접 관리한다는 변화다. Docker는 파일 공유, VM 디스크, 엔진·컨테이너 시작, 유휴 메모리 반환을 최적화 대상으로 든다.[1]

플랫폼 범위는 주의해서 읽어야 한다.

- **macOS:** Docker VMM 요구사항은 Apple silicon이다. Intel Mac 전체가 이번 경로의 지원 대상이라는 뜻이 아니다.
- **Windows:** 지원 아키텍처는 x86_64다. Windows Hypervisor Platform과 Virtual Machine Platform이 켜져 있어야 하며, 펌웨어의 하드웨어 가상화도 필요하다. 공식 문서는 Arm이 지원되지 않는다고 명시한다. 그러므로 “Windows에서도 GA”를 “Windows ARM도 지원”으로 확장하면 안 된다.
- **Linux:** Docker Desktop 4.98 이상과 KVM 접근이 필요하다. Linux의 기존 대안 VMM은 KVM을 사용하는 QEMU다.
- **공통:** Docker Linux VM에 최소 4GB 메모리를 할당해야 한다.[3]

전환 정책에도 두 층이 있다. Docker의 발표는 **신규 설치의 기본값을 점진적으로** Docker VMM으로 옮긴다고 말한다. 신규 설치의 기본값 전환 시점은 점진 배포 일정에 따라 달라진다. 기존 설치는 사용자가 명시적으로 전환한다. 기존 사용자는 현재 백엔드에 남고, 원할 때 **Settings > General > Virtual Machine Manager**에서 Docker VMM을 선택한 뒤 재시작할 수 있다.[1][3]

이 차이는 조직 배포에서 중요하다. 신규 입사자 노트북과 이미 운영 중인 노트북이 같은 Docker Desktop 버전을 쓰더라도 백엔드가 다를 수 있다. 따라서 장애 티켓이나 성능 자료에는 `docker version`만 남겨서는 부족하다. Docker Desktop 버전, 운영체제와 CPU 아키텍처, 선택한 VMM, VM CPU·메모리·swap, 파일 공유 방식, containerd image store 사용 여부를 함께 기록해야 한다.

## Docker가 말한 2배와 코드 검색 배수의 정확한 경계

Docker의 결과는 MacBook Pro M5 Max와 Intel Core i9-13900H를 탑재한 Dell XPS 15에서 측정됐다. VM에는 18 CPU와 16GiB 메모리를 할당했고, 같은 장비에서 백엔드를 바꿔 반복 실행한 값의 중앙값을 비교했다. macOS에서는 Apple Virtualization framework, Windows에서는 WSL 2와 Hyper-V가 비교 대상이었다.[1]

공식 발표가 공개한 예를 보면, 호스트 프로젝트 폴더의 혼합 랜덤 읽기·쓰기는 Docker VMM이 Mac에서 1.7배, Windows에서 WSL 2 대비 2.1배, Hyper-V 대비 1.2배라고 한다. 큰 파일의 랜덤 읽기는 Mac에서 1.4배, Windows에서 WSL 2 대비 3.2배, Hyper-V 대비 4.6배라고 제시한다. 첫 대형 코드베이스 검색은 Docker 측 측정에서 WSL 2 대비 19.5배, Hyper-V 대비 7.0배였다.[1]

이 수치를 제품의 보편적 속도 배수로 읽으면 안 되는 이유가 세 가지 있다.

첫째, 장비 조건이 고정돼 있다. M5 Max와 i9-13900H, 18 CPU, 16GiB의 결과는 CPU 코어 수가 적거나 메모리 압박이 큰 개발자 장비를 대신하지 않는다. 둘째, 저장 위치가 결과를 크게 바꾼다. Docker의 Windows bind-mount 비교는 모든 백엔드가 공통 지원하는 Windows `C:` 드라이브의 프로젝트를 VM에 공유했다. Docker도 WSL 2에서는 코드를 WSL 파일시스템 안에 두는 구성이 더 빠르다고 별도로 적는다.[1] 즉 Windows 드라이브의 같은 경로를 사용한 공정한 백엔드 비교와, 각 백엔드에 가장 유리한 실무 구성을 비교하는 시험은 질문부터 다르다. 셋째, 코드 검색·랜덤 I/O·Compose 시작은 서로 다른 병목을 측정한다. Hyper-V 대비 코드 검색 7.0배를 이미지 빌드, PostgreSQL 트랜잭션, 네트워크 요청 모두의 7배로 옮길 수 없다.

따라서 검증 보고서에는 적어도 두 표가 필요하다. **동일 배치 비교**는 모든 백엔드가 지원하는 호스트 경로와 같은 VM 자원으로 가상화 계층의 차이를 본다. **권장 배치 비교**는 WSL 2라면 WSL 파일시스템, Docker VMM과 Hyper-V라면 공유 Windows 드라이브처럼 각 백엔드의 권장 개발 배치를 사용해 개발자가 실제 선택할 때의 시간을 본다. 두 표를 섞으면 “공정성”과 “최적 사용자 경험”을 동시에 잃는다.

## 백엔드는 성능 옵션이면서 상태 경계다

Windows에서 Docker VMM은 WSL 배포판과 분리된 전용 VM을 사용한다. WSL 2 백엔드는 다른 WSL 배포판과 하나의 WSL 2 VM 자원 한계를 공유하지만, Docker VMM과 Hyper-V는 Docker용 VM의 CPU·메모리·swap을 Docker Desktop 설정에서 따로 관리한다. WSL 배포판도 함께 켜면 두 VM이 동시에 메모리를 소비할 수 있다.[3]

기능 차이도 벤치마크 전에 걸러야 한다. 공식 비교표에서 NVIDIA GPU의 `--gpus` 패스스루는 WSL 2만 지원하며 Docker VMM과 Hyper-V는 지원하지 않는다. Docker VMM에서 WSL 배포판의 `docker`와 `docker compose` CLI를 쓸 수는 있지만 완전한 WSL 통합은 아니고, bind mount는 Windows 드라이브의 파일로 제한된다. `\\wsl.localhost\` 아래 WSL 배포판 내부 파일을 Docker VMM에 bind mount할 수 없다.[3] GPU가 필수이거나 WSL 내부 소스 트리가 팀의 표준이면, 몇 초 빠른 항목보다 기능 적합성에서 우선 탈락할 수 있다.

또한 백엔드마다 이미지·컨테이너·볼륨을 별도 디스크 이미지에 저장한다. 백엔드를 바꾼 뒤 기존 리소스가 보이지 않아도 자동 삭제된 것은 아니며, 이전 백엔드로 돌아가면 다시 보인다.[3] 하지만 이 격리는 시험 결과를 오염시키기 쉽다. 콜드 스타트 비교에는 양쪽 이미지와 빌드 캐시를 같은 조건으로 초기화해야 한다. 반대로 모든 준비 단계를 한 번 수행한 뒤 두 번째 실행만 재면 웜 캐시 비교로 분류된다. 시험 프로토콜이 cache 상태를 이름 붙이지 않으면 숫자는 해석할 수 없다.

## 독립 벤치마크 설계: 측정 질문을 정의한다

아래 설계는 팀이 실제로 겪는 편집-빌드-테스트 반복, 테스트 DB, 메모리 회수에서 백엔드 선택의 효과를 항목별로 판정한다. Docker의 공식 성능 검사 문서는 고정된 공개 저장소·이미지, 동일 장비, 자원 설정 기록, 콜드 캐시 복원, 반복 측정 방법을 제공한다. 또한 환경 설정 하나가 두 배 넘는 차이를 만들 수 있고, 약 20% 미만 차이는 잡음으로 취급하며, 표준편차가 평균의 약 15%를 넘으면 외부 간섭을 의심하라고 안내한다.[4]

### 1. 코호트를 플랫폼별로 분리한다

한 표에서 macOS와 Windows 절대 시간을 순위로 세우지 않는다.

- Apple silicon Mac: Docker VMM 대 Apple Virtualization framework
- Windows x86_64: Docker VMM 대 WSL 2 대 Hyper-V
- Linux Docker Desktop: Docker VMM 대 QEMU/KVM

각 플랫폼은 동일한 물리 장비에서 백엔드만 바꾸는 paired comparison으로 측정한다. 서로 다른 노트북 두 대의 결과를 한 백엔드 차이로 해석하지 않는다. Windows ARM은 Docker VMM 시험 코호트에 넣지 않는다. 지원된다고 추정할 근거가 없고 공식 요구사항이 Arm 미지원을 명시하기 때문이다.[3]

### 2. 환경 원장을 우선 남긴다

각 실행 전에 아래 필드를 JSON 또는 CSV 한 행으로 기록한다.

| 영역 | 기록할 값 |
|---|---|
| 호스트 | 제조사·모델, CPU, RAM, 저장장치, OS 빌드, 전원 모드 |
| Docker | Docker Desktop·Engine·Compose·Buildx 버전 |
| VM | VMM 이름, CPU, 메모리, swap, 디스크 제한 |
| 파일 | 소스 경로, 파일 공유 구현, containerd image store, 에뮬레이션 여부 |
| 실행 | fixture commit/image digest, 실행 순서, run 번호, 콜드/웜 구분 |
| 방해 요인 | IDE indexing, 백업, 백신 검사, 충전 상태, 열 상태 |

공식 가이드도 `docker version`, `docker info`, `uname -a`와 VM 자원, VMM, 파일 공유 구현, containerd image store, Rosetta 같은 에뮬레이션 여부를 기록하라고 요구한다.[4] macOS의 Docker VMM은 현재 Rosetta를 지원하지 않아 amd64 에뮬레이션이 느릴 수 있으므로, arm64 네이티브 이미지와 amd64 이미지를 섞지 않는다.[3]

### 3. 실행 순서와 캐시를 통제한다

각 항목은 백엔드당 최소 7회 실행하고 중앙값, 사분위 범위, 평균, 표준편차를 함께 낸다. 순서는 `A-B-C`, 다음 반복은 `C-A-B`처럼 회전하거나 무작위화해 열 스로틀링과 백그라운드 안정화가 한 백엔드에 몰리지 않게 한다. 노트북은 전원에 연결하고 IDE 인덱싱, 백업, 대규모 백신 검사를 멈춘다.

콜드 검사는 매 반복 전에 fixture를 새로 만들고 VM 내부 페이지 캐시를 비운다. 공식 문서는 가능한 경우 privileged Alpine 컨테이너에서 `sync && echo 3 > /proc/sys/vm/drop_caches`를 실행하라고 제안한다. 첫 실행이 가장 느릴 수 있으므로 같은 파일을 그대로 재사용한 값을 콜드 결과에 넣지 않는다.[4] 이미지 빌드에서는 소스 checkout, base image 유무, BuildKit cache, image store를 명시적으로 초기화한다. 캐시 삭제가 개발자의 기존 캐시를 파괴할 수 있으므로 전용 시험 계정이나 폐기 가능한 장비에서만 수행한다.

## 측정할 네 가지 워크로드

### A. 호스트 bind mount의 편집-테스트 I/O

실제 저장소의 고정 commit을 checkout하고 컨테이너 안에서 `git status`, 전체 텍스트 검색, 많은 작은 파일 생성·stat·삭제, 혼합 랜덤 읽기·쓰기를 잰다. Windows의 동일 배치 표에서는 세 백엔드 모두 `C:` 드라이브의 같은 경로를 공유한다. 권장 배치 표에서는 WSL 2의 WSL 파일시스템 결과를 별도로 낸다.

핵심 지표는 벽시계 시간과 초당 작업 수다. 단, 검색 결과 파일 수와 해시는 모든 백엔드에서 같아야 한다. 빠르게 끝났어도 검색 결과가 누락되면 성능 성공 판정에는 검색 결과의 완전성까지 포함된다. 공식 검사도 shared folder의 랜덤 I/O를 두 worker가 각각 2GB 파일의 임의 위치에 5초 동안 읽고 쓰는 처리량으로 측정하며, 특정 `stress-ng` 버전을 고정한다.[4] 자체 fixture를 쓰더라도 도구 버전과 파라미터를 고정해야 한다.

### B. 이미지 빌드

두 종류를 나눈다. 첫째는 큰 source tree를 build context로 보내 `COPY`하는 I/O 중심 빌드다. 둘째는 Rust·Java처럼 컴파일 CPU 시간이 큰 빌드다. 전자는 파일 공유와 image store의 영향을 크게 받고, 후자는 CPU 할당과 코어 성능을 더 강하게 반영한다. 둘을 합쳐 “빌드 시간” 하나로 쓰지 않는다.

각 실행은 네트워크 다운로드를 측정 구간 밖으로 빼고 base image digest와 source commit을 고정한다. 콜드 빌드는 BuildKit cache를 비운 뒤 수행하고, 웜 빌드는 동일 입력의 재실행으로 별도 기록한다. 산출 이미지 ID만 보는 대신 컨테이너를 실행해 fixture의 예상 출력 또는 테스트 성공을 검증한다.

### C. 테스트 DB와 다중 서비스 시작

PostgreSQL을 포함한 고정 Compose stack을 준비해 데이터가 남아 있는 정지 상태에서 시작한다. `docker compose up -d`가 반환되는 시점만 재면 부족하다. HTTP 요청이나 SQL 쿼리로 미리 넣은 sentinel row가 돌아올 때까지를 측정 종료로 삼는다. Docker 공식 검사의 Supabase fixture도 11개 서비스와 PostgreSQL을 시작한 뒤 gateway를 통해 알려진 행이 반환될 때까지 잰다.[4]

그다음 DB I/O는 고정된 데이터셋과 쿼리 세트로 분리한다. named volume의 순차 쓰기, 랜덤 읽기, `fsync`가 포함된 작은 트랜잭션, checkpoint 이후 읽기를 각각 재고, 매 실행 뒤 행 수와 checksum을 확인한다. macOS 공식 문서에는 Docker VMM과 virtiofs에서 MongoDB·Cassandra 같은 일부 데이터베이스가 실패할 수 있다는 알려진 문제가 있으므로, “느림”과 “호환 실패”를 별도 결과로 분류해야 한다.[3]

### D. 작업 종료 후 메모리 반환

이 항목은 peak RSS만 재면 안 된다. 호스트의 사용 가능 메모리를 기준선에서 60초 측정하고, 메모리 압박 컨테이너를 올려 안정 상태를 확인한 뒤 종료한다. 이후 10초 간격으로 5분 동안 호스트 사용 가능 메모리, Docker 관련 프로세스, VM 메모리를 수집한다. 지표는 peak, 종료 30초·60초·300초 후 잔류량, 기준선의 일정 범위로 돌아오는 데 걸린 시간이다.

Docker는 WSL 2가 이미 메모리를 회수하고, Hyper-V 백엔드는 VM에 할당한 전체 메모리를 계속 보유하며, Docker VMM은 독립 VM 경계를 유지하면서 유휴 메모리를 Windows에 반환한다고 설명한다.[1] 이 설명을 검증하려면 각 백엔드의 관측 도구가 나타내는 값의 의미를 맞춰야 한다. Windows 작업 관리자, WSL 통계, macOS memory pressure를 같은 “RSS” 열에 넣지 말고, 플랫폼별 원시 값과 파생된 회수 시간만 비교한다.

## 판정 규칙: 빠름보다 우선 유효성을 본다

각 run은 다음 조건을 모두 만족할 때만 성능 표에 포함한다.

1. 명령의 exit code가 0이다.
2. 예상 파일 수·검색 결과·이미지 실행 결과·DB sentinel이 일치한다.
3. fixture commit과 image digest가 고정값과 일치한다.
4. 실행 중 업데이트, 절전, 백업, 백신 full scan 같은 간섭 이벤트가 없다.
5. 표준편차가 평균의 15%를 넘으면 원인을 조사하고 전체 세트를 다시 수행한다.
6. 20% 미만 차이는 공식 가이드의 보수적 기준에 따라 우열로 단정하지 않는다.[4]

최종 표는 `median`, `IQR`, `n`, 성공률, 호환성 실패 수를 함께 보여 준다. “2.1배”는 비교 대상의 중앙값을 나눈 값인지, ops/sec 비율인지 명시한다. 낮을수록 좋은 시간과 높을수록 좋은 처리량의 방향도 표 머리글에 적는다. 결과를 공개한다면 원시 run ledger와 분석 스크립트, 제외한 run과 제외 이유까지 함께 제공해야 한다.

## 전환 전에 확인할 운영 체크리스트

성능 시험에서 Docker VMM이 앞서도 즉시 전사 전환할 필요는 없다.

- Windows ARM 장비를 Docker VMM 지원 대상으로 세지 않는다.
- NVIDIA GPU 컨테이너가 필요하면 WSL 2 요구사항을 우선한다.[3]
- WSL 내부에 있는 프로젝트를 bind mount해야 하면 저장 위치 변경 비용을 계산한다.
- 백엔드 전환 전 중요한 volume을 애플리케이션 수준에서 백업한다.
- 전환 뒤 이미지·컨테이너·볼륨이 별도 디스크에 있다는 점을 운영자에게 알린다.
- macOS에서 amd64 이미지 의존성과 Rosetta 미지원 영향을 점검한다.
- 신규 설치와 기존 설치의 백엔드가 달라질 수 있으므로 MDM·온보딩 문서에서 VMM을 명시한다.
- 소수 장비 canary에서 개발 도구, VPN, 프록시, 보안 에이전트, 파일 감시, 로컬 Kubernetes를 검증한다.
- 문제가 생기면 같은 설정 화면에서 이전 VMM으로 되돌리고, 이전 디스크의 리소스가 다시 보이는지 확인한다.[3]

핵심은 Docker VMM GA의 공급자 측 결과와 조직 환경의 독립 측정을 구별하는 것이다. 정확한 결론은 더 좁다. Docker Desktop 4.101에서 macOS·Windows x86·Linux용 Docker VMM이 GA가 됐고, 신규 설치 기본값은 점진 전환되지만 기존 설치는 자동 전환되지 않는다. Docker가 공개한 두 배와 첫 대형 코드베이스 검색의 WSL 2 대비 19.5배·Hyper-V 대비 7.0배는 M5 Max·i9-13900H, 18 CPU·16GiB 조건에 묶인 공급자 결과다.[1] 우리 조직의 결론은 같은 장비에서 기능 적합성을 우선 확인하고, 동일 배치와 권장 배치를 나눠 bind mount·빌드·DB·메모리 회수를 실제로 실행한 뒤에만 쓸 수 있다. 이 글에는 그 독립 실행 결과가 아직 없다.

## Sources

[1] https://www.docker.com/blog/announcing-docker-vmm-ga/
[2] https://docs.docker.com/desktop/release-notes
[3] https://docs.docker.com/desktop/features/vmm
[4] https://docs.docker.com/desktop/features/vmm/performance-checks/
