---
title: 'Prometheus 3.13.6 LTS 업데이트가 급한 이유: 보안 수정과 TSDB 데이터 손실 버그'
date: 2026-12-08 01:20:00 +0900
categories: ["개발/인프라"]
description: 'Prometheus 3.13.6의 Go·x/net·OpenTelemetry·gRPC 보안 업데이트와 WAL·out-of-order sample·재시작 청크 누락·remote-write 재로드 수정을 바탕으로 백업, 카나리, 데이터 정확성 검증 절차를 정리한다.'
featured_image: 'https://picsum.photos/seed/prometheus-3-13-6-lts-upgrade/1600/900'
tags: [prometheus, tsdb, wal, remote-write, opentelemetry, grpc, security, lts, upgrade]
---

![먹구름 아래 겹쳐진 어두운 산 능선](https://picsum.photos/seed/prometheus-3-13-6-lts-upgrade/1600/900)

Prometheus 3.13.6의 초점은 기능 추가보다 보안 의존성 및 데이터 정확성 수정에 있다. Go 1.26.11, `golang.org/x/net` 0.62.0, OpenTelemetry 1.47.0, gRPC 1.83.2 등 보안 관련 의존성을 올리고, `/graph` 호환 리다이렉트의 open redirect를 막는다. 동시에 WAL checkpoint와 out-of-order write-behind log(WBL)의 관계에서 샘플이 사라질 수 있는 문제, 저트래픽 서버가 재시작한 뒤 out-of-order sample을 잃을 수 있는 문제, WAL replay 중 mapped chunk가 빠질 수 있는 문제, 실패한 remote-write 설정 재로드 다음 재로드에서 panic이 날 수 있는 문제를 고친다.[1]

이 조합 때문에 3.13 LTS 운영자는 일반적인 “다음 정기 점검 때 올릴 patch”보다 높은 우선순위로 다루는 편이 낫다. 다만 **릴리스 노트만 읽고 우리 서버가 취약했다거나 이미 데이터를 잃었다고 판정할 수는 없다.** 보안 항목은 실제로 어떤 endpoint·parser·telemetry·gRPC 경로를 노출했는지 확인해야 하고, TSDB 항목은 out-of-order ingestion 사용 여부, WAL·WBL·`chunks_head` 상태, restart와 checkpoint 이력, 원격 저장소의 수신 결과를 조사해야 한다.

또한 3.13은 2026년 7월 1일 시작해 2027년 7월 31일까지 지원 예정인 LTS 계열이다. Prometheus의 LTS는 모든 변경을 계속 받는 기업형 보증이 아니라, 선택한 고심각도 수정과 일부 버그·도구 체인 갱신을 1년 동안 제공하려는 커뮤니티의 best-effort 약속이다. 실험 기능과 불안정 기능은 LTS 지원 범위에서도 제외된다.[2] 따라서 “LTS니까 안전하다”가 아니라 **3.13 계열에 남아야 한다면 3.13.6으로 올리고, 사용 중인 실험 기능은 별도 위험으로 관리한다**가 정확한 해석이다.

## 이번 patch를 두 개의 사고 유형으로 나눠 읽는다

3.13.6의 변경은 크게 보안 노출과 데이터 정확성으로 나뉜다. 둘은 우선순위가 높지만 증명 방식이 다르다.

| 축 | 릴리스에 포함된 수정 | 운영자가 확인할 증거 |
|---|---|---|
| HTTP·파서 보안 | Go `net/http`, `x/net` HTML parsing, `/graph` open redirect | 실제 binary/build 정보, 외부 노출 경로, reverse proxy·인증 정책, 접근 로그 |
| 관측성·RPC 의존성 | OpenTelemetry 제한 우회·baggage parsing, gRPC missing authority/Host panic | tracing 사용 여부, propagator 설정, 외부 입력 가능성, gRPC server/client 경로 |
| 압축 처리 | `klauspost/compress` two-block frame panic | 압축 입력을 받는 실제 코드 경로와 신뢰 경계 |
| WAL·WBL | checkpoint가 WBL에 필요한 series record를 버려 OOO sample 손실 | out-of-order window, WBL 존재, checkpoint·compaction·restart 이력 |
| head chunk | truncation 뒤 파일 번호가 재사용되어 저트래픽 서버 restart 후 OOO sample 손실 | `chunks_head` 변화, 트래픽 특성, restart 전후 같은 series의 range query |
| WAL replay | 같은 series의 여러 reference를 합칠 때 mapped chunk 누락·중복 | startup replay 로그, restart 전후 sample count·값·중복 여부 |
| remote write | 실패한 reload가 내부 상태를 어지럽혀 다음 성공 reload에서 panic | reload 실패 이력, process restart, queue·lag·sent timestamp, 수신측 연속성 |

이 표에서 “해당 기능 사용”은 “피해 발생”과 같지 않다. 예를 들어 out-of-order time window를 허용했더라도 문제를 일으키는 checkpoint·series recreation·restart 조건을 만나지 않았을 수 있다. 반대로 프로세스 uptime과 `up == 1`만으로 데이터가 온전했다고 증명할 수도 없다. 샘플 누락은 서버가 정상 응답하는 동안 특정 series와 특정 시간 구간에만 남을 수 있기 때문이다.

## 보안 의존성 업데이트: 버전 확인과 노출 판정을 분리한다

릴리스 노트는 3.13.6이 Go 1.26.11로 빌드됐고 `net/http` 취약점 GO-2026-6859를 수정한다고 명시한다. `x/net`은 두 HTML parsing 취약점, OpenTelemetry는 `AttributeValueLengthLimit` 우회와 W3C baggage parsing의 memory amplification, gRPC는 authority 또는 Host header가 없을 때의 server panic, 압축 라이브러리는 two-block frame panic 수정을 포함한다. UI의 `/graph` compatibility redirect도 query string의 `..` segment가 redirect target으로 해석되던 문제를 고친다.[1]

여기서 첫 번째 작업은 **실행 중인 artifact를 식별하는 일**이다. package manager의 desired version, Helm values, image tag만 보지 말고 각 replica가 실제 보고하는 version, revision, build context와 컨테이너 image digest를 수집한다. mutable tag를 썼다면 registry manifest digest까지 고정한다. sidecar나 배포판이 Prometheus를 재빌드했다면 upstream `v3.13.6`이라는 라벨만으로 같은 Go·dependency 조합이라고 가정하지 않는다.

두 번째 작업은 reachability다.

- `/graph` 또는 이를 거치는 호환 URL이 인터넷·사내 사용자에게 노출되는가?
- reverse proxy가 경로를 정규화하거나 인증 전에 redirect를 통과시키는가?
- Prometheus가 OTLP tracing을 켰고 외부 또는 신뢰도가 낮은 baggage를 전달받는가?
- Prometheus 프로세스가 실제로 gRPC server 경로를 제공하거나 해당 dependency의 영향 코드에 도달하는가?
- 압축 frame 또는 HTML을 공격자가 통제할 수 있는 경로에서 파싱하는가?
- network policy, ingress, authentication, WAF가 exploitability를 얼마나 줄이는가?

답을 확보하지 못하면 “비영향”이 아니라 “판정 불가”다. 특정 경로가 비활성이어도 같은 릴리스의 TSDB 수정은 별도로 평가한다.

공급망 검증도 별도 gate로 둔다. GitHub 릴리스는 immutable release로 표시되고 `sha256sums.txt`를 제공하며, 공식 다운로드 페이지는 OS·architecture별 SHA-256을 게시한다.[1] 배포 파이프라인은 고정된 해시를 다른 아키텍처에 재사용하지 말고 `sha256sums.txt`에서 내려받은 archive의 정확한 파일명을 매칭해 checksum을 검증해야 한다. tag가 가리키는 commit과 조직이 요구하는 서명·attestation 검증도 기록한다. checksum 일치만으로 빌드 provenance 전체를 증명했다고 쓰지 않고, 확인하지 않은 signature를 “검증됨”으로 표시하지 않는다.

## WAL·WBL 수정: out-of-order sample 손실은 한 가지 버그가 아니다

Prometheus local TSDB의 현재 head는 메모리에 있고 crash recovery를 위해 WAL에 기록된다. WAL은 기본 128MB segment로 저장되며, `chunks_head`에는 memory-mapped head chunk가 있다. 공식 저장소 문서는 백업·복원에서 `wal/`, `wbl/`, `chunks_head/`를 별도 취급해야 한다고 명시한다.[3] 3.13.6이 고친 세 가지 문제는 이 구조의 서로 다른 경계를 건드린다.

첫째, **WAL checkpoint와 WBL의 series reference 생존성**이다. out-of-order sample은 write-behind log가 나중에 재생할 수 있지만, checkpoint가 그 sample이 참조하는 series record를 제거하면 재시작 때 reference를 해석하지 못해 sample이 빠질 수 있다. 수정은 WBL이 여전히 필요로 하는 series record를 checkpoint에서 보존하는 방향이다.[1]

둘째, **head chunk 파일 번호의 단조 증가**다. 저트래픽 서버가 재시작한 뒤 active chunk file이 아직 없는 짧은 구간에서 truncation이 모든 파일을 지우고 번호를 초기화하면, 이후 파일 reference가 충돌해 out-of-order sample을 잃을 수 있었다. “저트래픽”은 안전 요소가 아니라 이 버그에서는 조건 일부가 될 수 있다. replica 수가 적고 scrape 빈도가 낮은 edge·branch Prometheus도 조사 대상이다.[1]

셋째, **WAL replay 중 같은 series의 여러 reference 병합**이다. series가 사라졌다가 다시 생기는 등 같은 label set에 여러 reference가 있으면, replay가 우선 복원한 mapped chunk 목록을 나중 reference로 덮을 수 있었다. 결과는 out-of-order sample 누락뿐 아니라 in-order chunk 중복 가능성까지 포함한다.[1]

이 세 문제는 checkpoint·파일 번호·reference 병합 경계별로 조사한다. checksum 오류나 시작 실패 없이 일부 series·구간만 누락될 수 있다. 따라서 `prometheus_tsdb_wal_corruptions_total == 0` 같은 단일 지표로 종료하면 안 된다.

## 업그레이드 전에 백업을 두 층으로 만든다

공식 문서는 local storage가 cluster나 replica 자체를 제공하지 않으며 단일 노드 데이터베이스처럼 관리해야 한다고 경고한다. 또 일반 파일 복사보다 snapshot을 권장한다. snapshot 없이 움직이는 TSDB를 복사하면 마지막 block 이후 데이터, 통상 최근 수 시간 범위를 잃을 위험이 있다. 반대로 `chunks_head/`, `wal/`, `wbl/`을 제외해 복원 일관성을 얻으면 그 디렉터리가 담당한 시간 구간을 포기하게 된다.[3]

따라서 백업은 다음 두 목적을 분리한다.

1. **일관된 논리 snapshot**: `--web.enable-admin-api`가 승인된 환경에서 `/api/v1/admin/tsdb/snapshot`을 호출하고 `skip_head=false`를 명시한다. API는 `<data-dir>/snapshots/<name>`을 만든다.[4] 생성된 디렉터리를 같은 disk에 둔 채 “백업 완료”라고 하지 말고, 별도 failure domain으로 복사한 뒤 파일 목록·크기·hash와 restore rehearsal을 남긴다.
2. **forensic cold copy**: 손실 여부 조사와 긴급 복귀를 위해 프로세스를 정상 종료한 뒤 TSDB volume 전체를 read-only snapshot 또는 일관된 storage snapshot으로 보존한다. 여기에는 `wal/`, `wbl/`, `chunks_head/`, block, 설정, 실행 인자와 image digest가 함께 있어야 한다. 이 복사본을 새 버전 프로세스가 열어 변환·수정하게 하지 않는다.

snapshot API를 쓰기 위해 admin API를 인터넷에 열어서는 안 된다. 기존에 꺼져 있다면 maintenance network에서 제한적으로 별도 instance를 사용하거나, 조직이 검증한 volume snapshot 절차를 택한다. 어떤 방법이든 **복원 시험 없이 파일이 존재한다는 사실만으로 백업 성공을 선언하지 않는다.**

다음은 이 글에서 실행하지 않은 제안 예시다. endpoint, 인증, 경로와 보관 정책은 실제 환경에 맞춰야 한다.

```bash
# 제안 예시(미실행): admin API가 제한된 관리망에서만 허용된 경우
curl --fail --silent --show-error \
  -X POST 'http://127.0.0.1:9090/api/v1/admin/tsdb/snapshot?skip_head=false' \
  > snapshot-response.json

# 응답의 data.name을 검증한 뒤 해당 snapshot을 별도 저장소로 복사한다.
# 경로를 문자열 연결로 바로 신뢰하지 말고 허용된 snapshot 이름인지 확인한다.
```

또한 설정과 규칙, TLS CA, bearer token file의 **내용 또는 안전한 참조**를 함께 보존한다. TSDB만 복원하고 remote-write credential·external label·relabel rule을 다른 시점 값으로 올리면, 데이터는 살아 있어도 전송 계약이 달라질 수 있다. secret 자체를 일반 백업 manifest나 로그에 출력해서도 안 된다.

## remote-write 재로드: 첫 실패보다 그 다음 성공 시도가 위험했다

Prometheus는 SIGHUP 또는 `--web.enable-lifecycle`이 켜진 경우 `POST /-/reload`로 설정을 다시 읽는다. 새 설정이 유효하지 않으면 변경을 적용하지 않는 것이 문서화된 계약이다.[5] 그러나 3.13.6 이전의 remote-write 구현에서는 모든 새 queue를 만들기 전에 일부 내부 상태를 우선 바꿀 수 있었다. duplicate config나 누락된 TLS CA처럼 reload가 실패하면 기존 queue가 동작하면서도 관리 상태에서 이탈하고, external label은 실패한 새 값으로 남을 수 있었다. 그 다음 성공 reload가 같은 queue metric을 다시 등록하며 panic을 일으킬 수 있었다. 수정은 모든 remote-write config가 성공적으로 구성될 때까지 상태 변경을 미루는 방식이다.[6]

이 버그는 reload HTTP 응답과 queue·label·프로세스 상태를 함께 검증한다.

- 직전 reload가 실패했는지 로그와 배포 이벤트에서 찾는다.
- 실패 뒤 프로세스가 계속 살아 있었는지, 이후 reload 또는 restart가 있었는지 확인한다.
- 기존 queue가 계속 전송했는지 sent sample rate, failed/retried sample, shard 수, queue lag를 본다.
- external label이 실패한 config 값으로 바뀐 흔적이 없는지 원격 저장소 series를 확인한다.
- 원격 저장소의 최신 timestamp와 source Prometheus의 WAL progress가 이어지는지 대조한다.
- 성공 reload 뒤 process start time이 바뀌지 않았는지 확인한다. 바뀌었다면 “reload 성공”이 아니라 crash 후 재시작일 수 있다.

업그레이드 전후에 remote-write 설정까지 동시에 바꾸지 않는 편이 좋다. 우선 같은 config로 binary만 3.13.6으로 바꾸고, reload 회귀 시험을 통과한 다음 endpoint·credential·relabel 변경을 별도 rollout으로 수행해야 원인을 분리할 수 있다.

## 실행하지 않은 카나리 업그레이드 제안

아래 절차는 이 글을 쓰면서 실행한 테스트가 아니라 **운영 적용 전 제안**이다. 실제 명령, metric 이름, 허용치는 현재 버전·배포 방식·원격 저장소에 맞춰 검증해야 한다.

### 1. 현재 상태를 고정한다

각 replica마다 binary version, revision, image digest, command-line flags, effective config, rule checksum, TSDB path와 disk 여유를 수집한다. `/api/v1/status/config`로 현재 로드된 설정을 저장하고, 정적 파일과 일치하는지 비교한다. out-of-order time window, native histogram, memory snapshot 등 feature flag와 TSDB 설정을 기록한다. 재현 가능한 롤백에는 config file 밖의 command-line flag까지 포함해야 한다.

### 2. 데이터 정확성용 canary series를 만든다

일반 scrape series와 별도로 test namespace에 고유 label을 가진 series를 만든다. 정상 순서 sample과 허용 window 안의 늦은 sample을 섞되 production metric을 오염시키지 않도록 격리한다. 값과 timestamp를 fixture에 미리 고정하고, source exporter·Prometheus local query·remote storage query에서 기대 집합을 정의한다.

검증 구간에는 다음 사건을 의도적으로 포함한다.

1. sample ingest와 out-of-order ingest
2. 충분한 시간 경과 또는 test build로 checkpoint·head truncation 조건 관찰
3. 정상 종료와 restart
4. restart 직후 저트래픽 구간
5. 다시 ingest한 같은 label set
6. local·remote range query 비교

운영 데이터에서 강제로 checkpoint 파일을 수정하거나 WAL을 손대면 안 된다. 재현 실험은 복제한 비운영 TSDB 또는 격리 fixture에서만 한다.

### 3. restart 전후 query 결과를 집합으로 비교한다

평균값이나 그래프 눈대중 대신 timestamp와 value 쌍을 정규화해 비교한다. `count_over_time`은 빠른 경보에는 유용하지만 같은 timestamp 중복과 값 변경을 모두 설명하지 못한다. 핵심 series는 `/api/v1/query_range` 또는 remote read 결과를 저장해 다음을 확인한다.

- restart 전 존재한 모든 기대 timestamp가 restart 후에도 존재한다.
- 허용한 out-of-order sample이 빠지지 않는다.
- 같은 timestamp·같은 값이 중복되어 count가 늘지 않는다.
- 같은 timestamp에 충돌하는 값이 생기지 않는다.
- local과 remote의 차이가 전송 지연 상한을 넘긴 뒤에도 남지 않는다.

Prometheus HTTP API는 query와 query_range, status endpoint를 제공하지만 데이터 완전성은 API 응답 성공 뒤 기대 fixture와의 비교로 판정한다.[4] 기대 fixture와 비교해야 한다.

### 4. remote-write reload를 negative→positive 순서로 시험한다

비운영 canary에서 우선 `promtool check config`가 통과하는 정상 설정을 기준선으로 둔다. 그다음 존재하지 않는 CA file 또는 의도한 중복 remote-write name처럼 안전하게 실패하는 설정을 준비하되, production endpoint와 credential을 사용하지 않는다. 실패 reload가 기존 queue와 external label을 바꾸지 않는지 확인한 후 정상 설정을 다시 reload한다.

성공 조건은 다음과 같다.

- 잘못된 설정 reload는 실패하고 현재 effective config가 유지된다.
- 기존 queue의 전송이 끊기지 않는다.
- 다음 정상 reload가 panic·restart 없이 성공한다.
- queue 관련 metric 등록 충돌이 없고 external label이 기준선과 같다.
- 원격 수신측의 fixture sample이 허용 지연 안에 모두 도착한다.

이 negative test는 3.13.6 canary에만 적용하고, 구버전 production에서 일부러 취약 sequence를 만들지 않는다.

### 5. 한 replica씩 교체한다

HA pair가 있다면 두 replica를 동시에 재시작하지 않는다. 우선 한 replica를 traffic과 rule evaluation 책임에서 안전하게 분리하고 snapshot·cold copy 상태를 확인한 뒤 3.13.6 artifact로 교체한다. startup의 WAL replay 완료, readiness, target health, rule evaluation, Alertmanager 전송, query 결과와 remote-write backlog가 안정된 뒤 다음 replica로 이동한다.

단일 replica라면 수집 공백을 고려한다. remote-write가 자동 복구한다고 가정하지 말고 WAL retention, shutdown flush deadline, 원격 endpoint 가용성과 허용 공백을 정한다. 임시 병렬 canary는 동일 external label의 중복 전송을 평가한다.

## binary와 데이터 경계를 함께 복구하는 롤백

3.13.6 배포 뒤 문제가 생겼다고 즉시 이전 binary가 새 버전이 연 TSDB를 열게 하면 안 된다. 같은 major의 patch라도 정확한 on-disk·feature flag 호환성과 새 버전이 기록한 상태를 확인해야 한다. 특히 experimental storage feature를 사용했다면 LTS 보장만으로 downgrade 가능성을 추론하지 않는다.

롤백 단위에는 최소한 다음이 포함된다.

- 이전 Prometheus image digest 또는 archive hash
- 이전 command-line flags와 effective config
- rule files, console/template, TLS·credential 참조
- 업그레이드 직전 논리 snapshot과 immutable cold copy
- remote-write endpoint·external label·relabel 계약
- 복원용 별도 data directory와 검증 절차

실패한 canary의 원본 TSDB는 보존하고, 복원은 새 경로에서 수행한다. 복원 instance는 외부 scrape·remote-write·Alertmanager 전송을 우선 차단해 중복 수집과 중복 alert를 막는다. query fixture와 block inventory를 확인한 뒤에만 역할을 승격한다. WAL을 지우면 시작되는 상황에서도, 그 조치는 해당 WAL 시간 범위의 데이터를 포기하는 선택이다. 공식 문서도 corrupted WAL 제거는 데이터 손실을 동반하는 최후 수단으로 설명한다.[3]

## 승격·중단 기준

다음 조건을 모두 만족할 때만 전면 승격한다.

- 모든 실행 artifact가 3.13.6과 승인된 digest·SHA-256으로 식별된다.
- tag/commit과 조직이 요구하는 signature·attestation 확인 결과가 기록됐다.
- snapshot이 외부 failure domain에 복사됐고 restore rehearsal이 성공했다.
- startup WAL replay가 끝나고 corruption·repair·unknown reference 경고가 새로 생기지 않았다.
- fixture의 in-order·out-of-order timestamp/value 집합이 restart 전후 동일하다.
- local과 remote storage의 sample 집합이 허용 지연 뒤 일치한다.
- 실패 reload 뒤 정상 reload가 process restart 없이 성공한다.
- target, rule, alert, query latency와 remote-write lag가 기존 기준선 범위다.

반대로 sample 하나라도 설명 없이 빠지거나 중복되고, replay 로그를 수집하지 못했거나, remote 수신 결과를 조회할 수 없거나, backup restore를 재현하지 못하면 판정은 실패다. 승격 조건에는 sample 집합·replay 로그·remote 수신·restore 재현 증거가 필요하다.

## 결론

Prometheus 3.13.6은 3.13 LTS를 유지하는 운영자에게 우선순위가 높은 patch다. Go·`x/net`·OpenTelemetry·gRPC·압축 라이브러리와 `/graph` redirect의 보안 수정에 더해, WAL checkpoint, WBL, head chunk 번호, WAL replay가 얽힌 out-of-order sample 손실·누락·중복 가능성과 remote-write reload panic을 함께 고친다.[1]

그러나 릴리스 노트는 영향 가능성을 알려 줄 뿐 현재 환경의 실제 노출과 과거 데이터 손실을 판정하지 않는다. 현재 binary와 reachability, feature flag, out-of-order 설정, WAL·WBL·`chunks_head`, restart·reload 이력, 원격 저장소의 sample을 직접 대조해야 한다. 피해 흔적이 없다는 결론도 이 증거가 있어야 성립한다.

가장 안전한 순서는 **artifact 고정과 checksum·서명 검증 → 논리 snapshot과 immutable cold copy → 격리된 out-of-order/restart fixture → 실패 후 성공 remote-write reload → 한 replica씩 카나리 → local·remote sample 집합 비교 → 복원 rehearsal**이다. 이 글은 그 테스트를 실행한 결과가 아니라 제안 검증안이다. 실제 환경에서 각 gate를 통과하기 전에는 “3.13.6 배포 완료”와 “데이터 무결성 확인 완료”를 같은 문장으로 쓰지 않는 편이 정확하다.

## Sources

[1] https://github.com/prometheus/prometheus/releases/tag/v3.13.6
[2] https://prometheus.io/docs/introduction/release-cycle/
[3] https://prometheus.io/docs/prometheus/latest/storage/
[4] https://prometheus.io/docs/prometheus/latest/querying/api/
[5] https://prometheus.io/docs/prometheus/latest/configuration/configuration/
[6] https://github.com/prometheus/prometheus/pull/20106
