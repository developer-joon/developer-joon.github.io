---
title: 'ExtendDB 1.0 검증: DynamoDB API 호환과 운영 동등성은 다르다'
date: 2026-12-02 04:00:00 +0900
categories: ["개발/데이터베이스"]
description: 'ExtendDB 1.0의 DynamoDB 호환 범위를 현재 1.1 상태와 분리하고, 백엔드 등급·IAM·Global Tables·오토 스케일링·Import/Export 차이를 검증 계약으로 정리한다.'
featured_image: 'https://picsum.photos/seed/extenddb-dynamodb-compatibility-contract-banner/1600/900'
tags: [extenddb, dynamodb, compatibility, postgresql, sqlite, mongodb, cassandra]
---

![거친 바다 너머 배와 자유의 여신상이 보이는 풍경](https://picsum.photos/seed/extenddb-dynamodb-compatibility-contract-banner/1600/900)

AWS는 2026년 11월 18일 ExtendDB 1.0을 공개했다. 발표문은 이를 사용자가 고른 데이터베이스 위에서 실행하는 오픈 소스 DynamoDB 호환 어댑터이자 첫 production-use 릴리스로 설명한다. PostgreSQL·SQLite·MongoDB·Cassandra 네 백엔드와 Apache License 2.0도 함께 명시했다.[1] 중요한 단어는 “호환”이다. 같은 SDK 요청을 받는다는 뜻이지, Amazon DynamoDB의 관리형 운영 모델과 장애 특성까지 복제한다는 뜻은 아니다.

ExtendDB 도입 전에 팀이 합의할 **호환성 계약**과 검증안을 정리한다. 아래 fixture와 판정 기준은 pilot에서 확인할 제안이다.

## 1. clean-room 어댑터가 약속하는 경계

ExtendDB는 Amazon DynamoDB도, AWS 서비스도 아니다. 프로젝트는 DynamoDB 소스 코드를 포함하지 않은 clean-room 구현이며 DynamoDB wire protocol을 말하는 API 어댑터라고 자신을 정의한다. 애플리케이션은 AWS SDK나 AWS CLI의 endpoint를 ExtendDB로 바꾸고 SigV4로 요청한다. 그러나 저장, 복제, 백업, 장애 조치는 사용자가 제공한 데이터베이스와 운영 체계가 맡는다.[2]

따라서 호환성 계약을 세 층으로 나누는 편이 안전하다.

1. **wire 계약**: 요청과 응답의 JSON 형태, HTTP 상태, 오류 type, pagination token이 클라이언트 기대와 맞는가.
2. **행동 계약**: 조건식, transaction, stream, TTL, index query가 같은 상태 전이를 만드는가.
3. **운영 계약**: 지연, 처리량, 복구, 확장, 백업과 credential 수명 주기를 누가 책임지는가.

첫 층이 통과해도 둘째 층에서 오류 순서나 contention 동작이 다를 수 있다. 둘째 층이 통과해도 셋째 층의 가용성과 복구 목표는 자동으로 따라오지 않는다. “endpoint만 변경하면 된다”는 표현은 wire 수준의 출발점이지 production 승인 결론이 아니다.

계약 문서에는 지원 API 목록뿐 아니라 의도적으로 제외한 관리형 기능, 선택한 backend와 version, 허용할 차이, 실패 시 되돌릴 endpoint를 함께 고정해야 한다. 특히 DynamoDB를 기준 시스템으로 삼는다면 ExtendDB가 더 관대한 요청도 성공으로 보지 말고 차이로 기록한다. 나중에 DynamoDB로 전환할 때 그 요청이 거부될 수 있기 때문이다.

## 2. 1.0 발표와 현재 1.1을 섞지 않는다

1.0은 호환성 정책이 시작된 기준선이다. 1.0.0 릴리스 노트와 해당 릴리스 commit의 versioning 문서에 따르면, 1.x에서는 구현한 DynamoDB operation과 request·response member, 설정 key, CLI surface, management API, health 응답, catalog와 on-disk format에 대한 유지 규칙이 적용된다. 다만 experimental backend, preview setting, Rust crate API, metrics 세부 field는 같은 보호 범위가 아니다.[3][4]

현재 확인 대상은 2026년 11월 27일 공개된 1.1.0이다. 1.1은 1.0과 같은 catalog migration 1~12를 사용하고 새 설정 key를 추가하지 않았으며, 1.0이 읽을 수 있는 backup format을 쓴다. 동시에 `AT_TIMESTAMP` stream iterator, 확장된 vector search 조건, experimental WebAssembly build를 추가했고, Query·transaction token·오류 메시지·인증 처리 등 DynamoDB 응답에 맞추는 수정도 포함했다.[5]

이 구분은 test expectation에 직접 영향을 준다. 예를 들어 1.0에서 허용되던 일부 요청을 1.1이 DynamoDB처럼 거부할 수 있다. 이를 단순 regression으로 분류하면 호환성 개선을 되돌릴 위험이 있다. 반대로 1.1의 WebAssembly build를 서버 backend와 같은 지원 대상으로 적으면 versioning 범위를 과장한다.

배포 manifest에는 `1.x`나 `latest`가 아니라 정확한 image digest와 version을 남긴다. test report도 `reference=DynamoDB`, `candidate=ExtendDB 1.1.0`, backend와 database version, region, SDK version을 기록한다. 1.0 발표 사실과 1.1 현재 동작을 한 문장에 합치지 않는 것이 첫 번째 검증 규칙이다.

## 3. backend 등급은 이름이 아니라 지원 계약이다

네 backend는 같은 지위가 아니다. v1.0 tag의 프로젝트 문서가 정의한 등급을 배포 판단에 그대로 반영해야 한다.[2]

| backend | 등급 | 적합한 출발점 | 계약에 넣을 핵심 제한 |
|---|---|---|---|
| PostgreSQL 14+ | Stable | production 후보, 기본 reference | vector search에는 `pgvector`가 필요하고 TTL 처리량과 단일 catalog 운영을 측정해야 한다. |
| SQLite | Stable, single node | local 개발과 CI | file당 server 하나, write transaction 하나, production image 부재를 전제로 한다. |
| MongoDB 7+ replica set | Beta | 알려진 제한을 수용한 production 후보 | vector search 미지원, 일부 복합 GSI Query 제한, key 숫자 34자리 정밀도 제한을 test한다. |
| Cassandra 4.1+ | Experimental | 평가와 기여 개발 | production 대상으로 승인하지 않는다. 일부 관리 작업의 비원자성, 알려진 race, 검증된 rollback 부재를 포함한다. |

backend는 실행 중 설정 하나로 교체하는 storage endpoint가 아니다. mutually exclusive Cargo feature로 build할 때 하나를 선택하며 binary 하나에는 backend 하나만 들어간다. 그래서 PostgreSQL에서 통과한 결과를 MongoDB나 Cassandra의 증거로 재사용하면 안 된다.[6]

등급은 성능 순위가 아니라 versioning·CI 약속의 범위다. production 검토서에는 실제 선택한 backend 하나의 등급과 topology를 적고, backend 교체는 새 migration 프로젝트로 취급한다.

## 4. 관리형 DynamoDB와 다른 네 영역

가장 큰 오해는 data-plane API와 AWS control plane을 한 계약으로 묶는 데서 생긴다. 다음 차이는 설계 단계에서 분리해야 한다.[6]

**AWS IAM.** ExtendDB는 SigV4 검증과 IAM과 비슷한 user·group·role·policy 평가를 제공하지만 credential은 로컬 management CLI와 REST API에서 만든다. AWS IAM credential이나 policy를 공유하지 않는다. SAML·Web Identity federation, role chaining, resource policy처럼 구현되지 않은 surface도 있다. 따라서 기존 AWS role ARN을 그대로 넣는 계획은 성립하지 않는다. 별도 provisioning, rotation, revocation, audit 절차가 필요하다.

**Global Tables.** `CreateGlobalTable`과 cross-Region replication은 구현되지 않는다. backend 자체 replication을 붙여도 DynamoDB Global Tables API, conflict semantics, region failover 계약이 생기는 것은 아니다. 다중 site가 필요하면 database-native 복제의 consistency와 RPO/RTO를 별도 설계하고, 애플리케이션이 기대하는 conflict 처리와 reconnect를 시험해야 한다.

**auto scaling.** 차이 문서가 미구현으로 직접 명시하는 범위는 `DescribeTableReplicaAutoScaling`과 `UpdateTableReplicaAutoScaling`이다. 반면 provisioned capacity는 ExtendDB의 table·partition별 token bucket과 runtime throttling 설정으로 설명된다.[6] 이 문서만으로 일반적인 AWS Application Auto Scaling 연동 여부까지 단정하지 않는다. `ProvisionedThroughput` 같은 member를 받는 것과 CPU·connection·storage를 자동 증설하는 것은 다른 문제이므로, Kubernetes HPA나 database autoscaler를 쓴다면 lag, connection saturation, storage resize, scale-in 안전성을 별도 운영 계약으로 정의하고 AWS target-tracking policy와의 연동은 따로 검증한다.

**Import/Export.** API 이름은 같아도 transport와 실행 모델이 다르다. DynamoDB는 S3 source·destination과 비동기 job, point-in-time export를 사용한다. ExtendDB는 로컬 filesystem path를 사용하고 import는 synchronous, export는 현재 snapshot의 synchronous 작업이다. IAM으로 S3 bucket을 허용하는 기존 runbook은 그대로 적용되지 않는다. path allowlist, free space, symlink와 traversal 방어, file ownership, partial failure 후 재시작을 별도로 검증해야 한다.

이 네 영역은 “미지원 목록”으로 끝내기보다 ownership 표로 바꾼다. 예를 들어 credential rotation은 platform team, database failover는 DBA, autoscaling은 SRE, import file custody는 data operations처럼 담당자와 증거를 지정한다.

## 5. 호환성 test matrix를 operation이 아니라 관찰값으로 만든다

단순 CRUD smoke test는 SDK 연결만 증명한다. 같은 request를 두 endpoint에 보내고 아래 관찰값을 비교하는 differential matrix가 필요하다. production data를 복사하지 말고 synthetic fixture와 격리 account를 사용한다.

| 축 | 제안 fixture | 비교할 관찰값 | 승인 기준 예시 |
|---|---|---|---|
| 기본 item | 같은 key의 Put/Get/Update/Delete | status, body, ReturnValues, consumed-capacity shape | 허용 목록 밖 diff 0 |
| expression | condition, projection, malformed number와 reserved word | 성공·거부 순서, error type와 message field | client 분기 결과 동일 |
| Query/Scan | LSI·GSI, pagination, empty page, `begins_with` | 순서, `LastEvaluatedKey`, page 경계 | 전체 key set과 cursor 진행 동일 |
| transaction | 동일 key contention, token replay, 조건 실패 | atomicity, cancellation reason, retry 결과 | 중복 write 0, 허용 차이 명시 |
| stream·TTL | enable/disable, iterator, expiry | shard model, record 순서, 삭제 지연 | 업무 허용 window 이내 |
| IAM-like auth | allow·explicit deny·expired session·revoked key | authorization result, cache 잔존 시간 | privilege 확대 0 |
| backup·restore | client timeout, process restart, target collision | 상태 전이, 재개, item checksum | RPO/RTO와 idempotency 충족 |
| Import/Export | malformed row, disk full, path escape | partial 결과, log, cleanup, 재실행 | root escape 0, 손상 0 |

matrix row에는 `operation`, canonical request fixture hash, expected DynamoDB observation, expected ExtendDB observation, 허용 사유, owner를 둔다. error text 전체를 무조건 byte equality로 묶으면 patch에 취약하다. 반대로 type만 비교하면 SDK가 읽는 `Message` key, retryable status, pagination token 차이를 놓친다. 실제 client가 소비하는 field와 retry 정책을 기준으로 계약 폭을 정한다.

DynamoDB 실측은 region과 날짜를 고정한다. ExtendDB는 version, backend, database version, config hash를 고정한다. 같은 matrix라도 backend별 결과를 별도 column으로 보관한다. 특히 MongoDB의 numeric precision과 복합 GSI, Cassandra의 management race처럼 backend 한정 차이를 공통 결과에 숨기지 않는다.

## 6. 실행하지 않은 제안 fixture와 승격 gate

가장 작은 fixture는 두 endpoint adapter를 가진 test harness다. 동일한 logical case를 DynamoDB용 account와 disposable ExtendDB catalog에 각각 실행하고, timestamp·request ID처럼 비교 불가능한 field를 명시적 normalizer로 제거한 뒤 JSON diff를 남긴다. normalizer는 error type, status, key value, state transition을 삭제할 수 없게 allowlist 방식으로 만든다.

제안 실행 순서는 다음과 같다.

1. ExtendDB 1.1.0 image를 digest로 pin하고 선택 backend를 새 catalog에 초기화한다.
2. AWS SDK의 retry를 먼저 끈 run으로 raw status와 body를 기록한다.
3. retry를 켠 실제 client run으로 최종 사용자 행동과 호출 횟수를 기록한다.
4. contention, connection loss, process termination, disk pressure를 한 번에 하나씩 주입한다.
5. 각 run 뒤 item checksum, index 조회 결과, stream cursor, credential revocation을 확인한다.
6. 허용된 차이만 manifest에 추가하고 reviewer와 만료 version을 지정한다.

이 fixture는 여기서 실행하지 않았다. 따라서 “SDK 무수정 전환을 검증했다”, “Global Tables를 대체했다”, “production에 안전하다”는 결론도 내리지 않는다. 실제 gate는 Critical diff 0, privilege 확대 0, data loss 0, 미분류 retry loop 0을 요구해야 한다. latency와 throughput은 호환성 pass와 분리해 선택 backend의 목표 부하에서 측정한다.

1.0에서 1.1로 올릴 때도 같은 matrix를 다시 돌린다. minor release가 DynamoDB에 더 가깝게 동작하도록 request를 새로 거부할 수 있기 때문이다.[5] allowlist에는 영구 예외 대신 `introduced_in`, `recheck_after`, `remove_when`을 넣어 차이가 고착되는 것을 막는다.

## 7. 도입 결론은 “대체 가능”이 아니라 범위로 쓴다

ExtendDB의 가치가 가장 명확한 곳은 DynamoDB access pattern을 유지해야 하는 local·CI, edge, air-gapped, self-hosted 환경이다. 예를 들면 “ExtendDB 1.1.0/PostgreSQL 16 조합에서 지정한 CRUD·Query·transaction fixture와 목표 장애 주기를 통과했으며, AWS IAM federation·Global Tables·table replica auto-scaling operation·S3 기반 Import/Export는 계약 밖이고 AWS Application Auto Scaling 연동은 별도 검증 대상이다”처럼 쓴다.

운영팀은 endpoint switch를 rollback으로 준비하되 data가 양쪽에서 갈라진 뒤의 역동기화를 별도 설계해야 한다. backup, replication, failover, scaling은 선택한 database의 runbook으로 소유한다. SQLite는 개발과 CI 경계를 지키고, MongoDB는 Beta 제한을 승인 문서에 남기며, Cassandra는 Experimental 평가를 production 승인으로 바꾸지 않는다.

결국 호환성은 product label이 아니라 version·backend·operation·failure mode가 묶인 testable contract다. clean-room wire adapter라는 경계를 인정하고 차이를 matrix로 관리할 때, ExtendDB는 “DynamoDB의 복제품”이 아니라 DynamoDB식 client와 access pattern을 다른 운영 환경으로 가져가는 선택지가 된다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/11/aws-extenddb-1-0/
[2] https://github.com/ExtendDB/extenddb/blob/c2e9a32b0b29a42c9bf33a29b3ea87ca82d63a9f/README.md
[3] https://github.com/ExtendDB/extenddb/releases/tag/v1.0.0
[4] https://github.com/ExtendDB/extenddb/blob/c2e9a32b0b29a42c9bf33a29b3ea87ca82d63a9f/docs/versioning.md
[5] https://github.com/ExtendDB/extenddb/releases/tag/v1.1.0
[6] https://github.com/ExtendDB/extenddb/blob/222d80a64a390490e0b62bdca1f88e5679e7888c/docs/differences-from-dynamodb.md
