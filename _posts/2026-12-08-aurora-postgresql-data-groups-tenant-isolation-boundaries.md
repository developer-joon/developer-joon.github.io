---
title: "Aurora PostgreSQL 데이터 그룹: 테넌트별 KMS·복원·이동의 실제 격리 경계"
date: "2026-12-08 05:35:00 +09:00"
categories: ["개발/데이터베이스"]
description: "Ohio Preview Environment와 PostgreSQL 19 Beta 4에 한정된 data group의 KMS·복원·이동 경계를 테넌트 운영 단위로 평가한다."
featured_image: "https://picsum.photos/seed/aurora-postgresql-data-groups-tenant-isolation-boundaries/1600/900"
tags: [AWS, Aurora PostgreSQL, 멀티테넌시, KMS, 백업 복원, 프리뷰]
---

![푸른 바다의 등대와 풀로 덮인 흰 절벽이 함께 보인다](https://picsum.photos/seed/aurora-postgresql-data-groups-tenant-isolation-boundaries/1600/900)

AWS는 2026년 12월 2일 Aurora PostgreSQL data groups를 프리뷰로 발표했다. 발표문은 공유 Aurora 클러스터 안에서 테넌트별 KMS 키, 독립 복원, 클러스터 간 이동을 제공해 멀티테넌트 운영을 단순화한다고 설명한다.[1] 전용 클러스터의 높은 비용과 완전 공유 클러스터의 낮은 테넌트별 제어 사이에 새로운 선택지를 제시한다는 메시지다.

하지만 “각 테넌트가 완전히 격리된다”거나 “프로덕션에서 바로 쓸 수 있다”는 의미로 해석할 수 없다. 공식 문서에서 data group은 하나 이상의 PostgreSQL 데이터베이스를 담는 컨테이너다. 테넌트를 표현할 수 있지만 애플리케이션이 반드시 테넌트와 data group을 1대1로 매핑할 필요는 없다. 또한 현재 기능은 Amazon RDS Database Preview Environment의 Aurora PostgreSQL 19 Beta 4에서만 제공된다.[2]

이 글은 실제 preview cluster 생성 결과를 제시하지 않는다. 공식 문서를 바탕으로 data group을 장기 테넌트 운영 단위로 평가할 때 확인할 KMS, 복원, endpoint, role mapping, 이동 중단과 Preview Environment의 폐기 경계를 정리한다. PR마다 짧게 만들고 버리는 데이터베이스 branch와 달리, 여기서 중심은 공유 클러스터 안의 테넌트 수명주기다.

## Data group은 데이터베이스 컨테이너다

Data group은 하나 이상의 데이터베이스를 담는다. 새 데이터베이스를 data group 안에 만들거나 기존 데이터베이스를 옮겨 넣을 수 있다. 명시적으로 넣지 않은 데이터베이스는 default data group에 남는다. Aurora PostgreSQL에서는 data group과 같은 이름의 tablespace가 생성되고, 그 tablespace를 지정해 만든 데이터베이스가 해당 그룹에 속한다.[3]

이 정의는 아키텍처 선택의 여지를 남긴다.

- 한 테넌트의 여러 데이터베이스를 하나의 data group에 넣을 수 있다.
- 작은 여러 테넌트를 하나의 data group에 묶을 수도 있지만, 암호화·복원·이동 단위도 함께 묶인다.
- 시스템 데이터베이스와 명시적으로 배치하지 않은 데이터베이스는 default data group에 남는다.
- 한 데이터베이스 안에서 여러 테넌트를 row로 나누는 구조는 data group만으로 격리되지 않는다.

따라서 “tenant = data group”은 가능한 모델이지 서비스가 강제하는 보안 규칙으로 볼 수 없다. 조직은 어떤 데이터베이스를 함께 암호화하고, 복원하고, 이동해야 하는지 기준으로 grouping을 결정해야 한다. 잘못 묶으면 한 테넌트만 복원하려다 다른 테넌트까지 함께 복원하거나, 이동해야 할 busy tenant와 남겨야 할 tenant를 떼어내지 못한다.

## 테넌트별 KMS 키 밖의 role·외부 복사본까지 통제한다

각 data group은 고유 KMS 키로 암호화할 수 있다. 데이터 소유자가 키를 제어하고 키를 취소해 해당 data group 접근을 잠그는 모델도 가능하다.[3] 공유 클러스터에서 테넌트별 key ownership과 revoke 절차가 필요한 조직에는 중요한 제어면이다.

그러나 KMS 키 하나가 전체 멀티테넌트 보안을 대신하지는 않는다. 키는 저장 데이터 암호화와 키 사용 권한의 경계다. 다음 항목은 별도로 설계해야 한다.

- 데이터베이스 role과 schema 권한
- 애플리케이션의 tenant identifier 검증
- connection pool에서 잘못된 endpoint나 credential 재사용 방지
- 운영자와 백업·복원 담당자의 IAM 권한
- 로그·메트릭·쿼리 결과에 섞이는 테넌트 데이터
- 같은 writer와 인스턴스 자원을 공유할 때의 noisy-neighbor 영향

특히 data group의 KMS 키는 생성 뒤 변경할 수 없으므로 처음 설계할 때 소유자, rotation, disable, deletion schedule, incident recovery를 정해야 한다.[3] 키를 끄면 접근을 차단할 수 있지만, 그 조치는 데이터베이스 role 제거나 이미 외부로 복사된 데이터 회수까지 수행하지 않는다.

감사에서는 “테넌트별 키가 있다”는 체크박스보다 다음 연결을 봐야 한다. 어떤 data group ARN이 어떤 KMS key ARN을 사용하는지, key policy와 grant가 누구에게 사용 권한을 주는지, 복원된 data group이 어떤 키를 사용하는지, 키 비활성화가 애플리케이션과 백업 절차에 어떤 상태로 나타나는지를 기록해야 한다.

## 그룹별 모니터링은 noisy neighbor를 제거하지 않는다

Data group별로 connection, transaction, I/O 등의 load를 모니터링할 수 있다. 이 정보는 어떤 그룹이 더 많은 용량을 필요로 하는지, 어느 그룹을 다른 클러스터로 옮길지 판단하는 데 쓰인다.[3]

관측 단위가 생긴 것은 격리 자체와 다르다. 여러 data group은 같은 DB cluster의 writer, reader, 메모리, CPU, 스토리지 경로를 공유한다. 특정 그룹의 I/O나 connection 폭증을 볼 수 있어도 서비스가 그룹별 자원 상한이나 성능 SLA를 자동으로 보장한다고 공식 자료는 말하지 않는다.

따라서 멀티테넌트 운영 지표는 다음 두 층으로 나누는 편이 좋다.

1. **Data group 지표**: connection, transaction, I/O, 오류, tenant별 요청 지연
2. **Cluster 공유 지표**: CPU, 메모리 압력, 스토리지·I/O, writer 부하, connection 총량

그룹 지표가 급증하면서 클러스터 공유 지표가 악화되면 이동 후보가 될 수 있다. 하지만 이동을 항상 해결책으로 단정할 수 없다. 잘못된 쿼리, 잠금, connection leak, 애플리케이션 재시도 폭주를 선행 해결해야 할 수 있다. 기본 100 data group 한도를 100개의 성능 격리 tenant 보장으로 바꾸어 읽어서도 안 된다.

## 복원 단위를 클러스터에서 data group으로 좁힌다

기존 공유 클러스터에서 한 테넌트의 실수만 복구하려고 전체 클러스터를 복원하면 다른 테넌트의 현재 상태와 충돌한다. Data group은 클러스터 백업에서 한 그룹, 여러 그룹, 전체 그룹을 선택해 복원할 수 있게 한다. 복원된 클러스터에는 선택한 그룹과 함께 default data group도 포함된다.[3]

이 기능은 복구 단위를 좁히지만, 곧바로 제자리 복구를 뜻하지 않는다. 운영 runbook에는 최소한 다음 단계를 구분해야 한다.

- 어느 backup 시점과 data group을 선택할지 결정
- 별도 restore cluster에 복원
- default data group이 함께 포함되는 점을 검토
- 복원본의 KMS·role·endpoint·network 접근을 확인
- 손상 전후 데이터를 비교해 필요한 레코드만 되돌릴지 결정
- 애플리케이션 연결을 복원본으로 전환할지, 원본에 논리적으로 반영할지 결정

복원 선택이 세밀해져도 데이터 정합성 판단과 트래픽 전환은 남는다. 여러 data group 사이에 애플리케이션 차원의 원자적 관계가 있다면 한 그룹만 과거로 돌리는 것이 오히려 불일치를 만들 수 있다. 예를 들어 tenant 데이터와 공유 billing 데이터가 다른 그룹에 있다면 복원 시점의 관계를 따로 검증해야 한다.

## 이동은 같은 domain 안에서 메타데이터를 바꾼다

Data group은 같은 AWS 계정과 리전, 같은 data group domain에 있는 두 DB cluster 사이에서 이동할 수 있다. Aurora 분산 스토리지에서 데이터는 제자리에 있고 메타데이터만 바뀌므로 데이터 크기와 무관하게 빠른 전환이 가능하다는 구조다.[3] 프리뷰에는 하나의 data group domain이 있어 지원 cluster가 같은 domain을 공유하지만, 이것을 향후 모든 cluster와 리전에 대한 보장으로 확대하면 안 된다.

이동에는 prepare와 execute 두 단계가 있다. Prepare 단계에서 target이 data group을 받을 수 있는지 확인하고 role 같은 종속 항목을 가져온다. 이 동안 애플리케이션 읽기와 쓰기는 계속되지만 DDL은 거부된다. Execute 단계에서는 source가 쓰기를 멈추고 storage 소유권을 target에 넘기며, 열린 session을 종료해 읽기도 중단된다.[3]

공식 문서는 data group 데이터베이스가 보통 한 자릿수 초 동안 사용할 수 없다고 설명한다. source와 target cluster의 다른 데이터베이스는 계속 서비스된다.[3] 이는 짧은 중단이며 무중단을 보장하지 않는다. 열린 transaction, connection pool, retry, session state를 가진 애플리케이션은 다음을 준비해야 한다.

- 연결 종료를 정상적인 이동 이벤트로 분류
- idempotent transaction 재시도
- session-local 설정과 임시 상태 재생성
- 이동 완료 뒤 writer·reader endpoint 상태 확인
- DDL 배포와 이동 창의 상호 배제

AWS의 “within seconds”는 보편 SLA로 제공되지 않는다. 워크로드의 connection 수, transaction 길이, role·extension 구성에 따라 실제 전환 경험을 평가 환경에서 측정해야 한다.

## Stable endpoint가 애플리케이션 변경을 모두 없애지는 않는다

Data group에는 writer와 reader endpoint가 있고, 그룹이 target cluster로 이동해도 hostname이 따라간다.[3] 애플리케이션이 data group endpoint를 사용하면 cluster endpoint를 직접 바꾸는 작업을 줄일 수 있다.

하지만 endpoint 안정성은 session 연속성을 보장하지 않는다. Execute 단계에서 열린 session이 종료되고 잠시 데이터베이스를 사용할 수 없다. DNS와 connection pool이 같은 hostname을 사용하더라도 새 연결을 만들고 transaction을 재시도해야 한다. cluster endpoint로 직접 연결한 애플리케이션은 이동 뒤 source에서 해당 data group에 접근할 수 없으므로 어느 cluster가 그룹을 보유하는지 별도 레지스트리를 갱신해야 한다.

운영팀은 connection inventory를 두 종류로 나눠야 한다.

- data group endpoint를 사용하는 tenant application
- cluster endpoint를 직접 쓰는 admin, batch, migration, reporting client

두 번째 목록이 빠지면 “애플리케이션 변경 없음”이라는 발표 문구와 달리 이동 뒤 일부 작업만 실패할 수 있다. endpoint를 추상화했는지 여부는 코드 검색, connection secret, proxy 설정으로 확인해야 한다.

## Role mapping은 이동 가능한 권한 컨텍스트를 만든다

Data group의 객체를 소유하거나 권한을 가진 모든 role과 user는 이동 전 data group에 매핑돼야 한다. cluster admin도 포함된다. Target에 같은 이름의 role이 있어야 하는 매핑 방식에서는 role이 없으면 prepare가 실패하고 그룹은 source의 active 상태로 돌아간다.[4]

이 규칙은 데이터와 권한 메타데이터를 따로 이동하는 위험을 줄이지만, 두 cluster의 role 설정이 자동으로 완전히 같아짐을 의미하지 않는다. Shared role은 이동 가능한 모든 target cluster에 같은 이름과 설정으로 준비해야 하고, data group 전용 애플리케이션 role은 그룹과 함께 움직이도록 적절한 mapping 방식을 선택해야 한다.[3]

Role 검증에서는 이름만 비교하지 말고 login, membership, password 또는 인증 방식, default privilege, schema ownership, KMS 접근, IAM 연계 설정을 확인해야 한다. Prepare 성공은 애플리케이션의 모든 권한 경로가 의미상 같다는 증거로 사용할 수 없다.

## PostgreSQL 19 Beta 4와 I/O-Optimized라는 좁은 계약

현재 data group은 Aurora PostgreSQL 19 Beta 4, engine version `19.0`에서만 지원된다. Cluster는 Aurora I/O-Optimized storage를 사용해야 하고 source와 target 모두 available 상태의 writer instance가 필요하다. 이동은 같은 계정·리전·domain에서만 가능하다.[4]

Cluster당 data group 기본 한도는 100개이며 생성 중이거나 이동 target이 되는 그룹도 포함된다. 복원 시 선택 가능한 그룹도 최대 100개다. 이동 뒤 target volume은 256TiB 미만이어야 한다. 이 숫자들은 확장성 경계이지 100개의 바쁜 tenant가 원하는 지연시간을 얻는다는 성능 결과로 입증된 바는 없다.[4]

Logical replication에도 이동 제약이 있다. Publication은 데이터베이스와 함께 움직이지만 replication slot은 움직이지 않고, data group 데이터베이스가 slot을 소유하면 이동이 차단된다. 이동 뒤에는 target에서 후처리가 끝날 때까지 VACUUM과 autovacuum이 여러 시간 실행되지 않을 수 있다. 대형 쓰기 워크로드는 이 후속 구간까지 관찰해야 한다.

## Preview Environment는 60일짜리 폐기 가능한 실험실이다

가장 중요한 경계는 서비스 상태다. Aurora PostgreSQL 19 Beta 4 data groups는 오하이오 `us-east-2`의 Amazon RDS Database Preview Environment에서만 사용할 수 있으며 프로덕션에 사용할 수 없다.[1][2] Preview Environment의 cluster, instance, backup, snapshot은 생성 60일 뒤 삭제된다. Snapshot을 production environment로 복사할 수도 없다.[5]

표준 dump와 load로 데이터를 내보내거나 가져오는 방법은 지원되지만, 이를 production 전환 경로로 오해하면 안 된다. 테스트 데이터는 재생성 가능하거나 별도 안전한 원본에서 가져와야 하며, 60일 만료 전에 필요한 결과와 schema를 외부에 보존해야 한다.

Preview 환경에는 major version upgrade, 새 minor version, Aurora Global Database, RDS Proxy, DMS, Performance Insights, custom endpoint, snapshot copy, zero-ETL, 모든 extension 등 여러 기능이 없다.[5] Data group 자체의 미지원 목록에도 blue/green deployment, Aurora Standard storage, Limitless Database, database cluster groups, cross-account cloning, snapshot 공유·복사·S3 export, data group rename 등이 포함된다.[4]

이 제약은 평가 설계에 직접 영향을 준다. 실제 production architecture가 RDS Proxy, 특정 extension, Global Database, zero-ETL을 전제로 한다면 Preview에서 data group API만 확인하고 production 적합성을 결론 내릴 수 없다.

## 브랜칭과 다른 장기 테넌트 운영 단위다

Aurora PostgreSQL database branching은 PR 또는 migration test를 위해 짧게 존재하는 격리 사본의 생성과 폐기가 중심이다. Data group은 공유 cluster에서 오래 존재하는 database 묶음을 암호화·관측·복원·이동하는 운영 단위다.

두 기능을 비교할 때도 질문이 달라야 한다.

| 구분 | Database branch | Data group |
| --- | --- | --- |
| 중심 수명주기 | 임시 개발·테스트 환경 | 장기 tenant·application 데이터 |
| 주요 목적 | 안전한 실험과 schema 검증 | KMS·복원·관측·배치 이동 |
| 핵심 종료 조건 | TTL·삭제·merge가 아닌 폐기 | tenant 유지, 이동 또는 복원 |
| 주요 위험 | 민감 데이터 복제, branch 난립 | 권한 매핑, noisy neighbor, 이동 중단 |

Data group 글에서 PR별 복제본이나 copy-on-write 비용을 반복하면 이 기능의 실질적 판단 기준을 놓친다. 여기서는 tenant별 key ownership, restore blast radius, role mapping, stable endpoint, 짧은 outage와 Preview 폐기가 핵심이다.

## 프로덕션 재설계 전에 실행할 검증안

이 글에서는 Preview Environment를 실제로 만들지 않았다. 평가를 진행한다면 60일 안에 폐기되는 합성 데이터로 다음 항목을 확인해야 한다.

**KMS 경계**: 서로 다른 키를 쓰는 두 data group을 만들고, key disable과 권한 변경이 해당 그룹에만 어떤 영향을 주는지 관찰한다. 로그나 공유 admin 경로까지 격리됐다고 가정하지 않는다.

**복원 경계**: 한 그룹의 데이터를 의도적으로 변경한 뒤 해당 그룹만 선택해 별도 cluster에 복원한다. Default data group 포함 여부와 application-level 정합성을 확인한다.

**이동 경계**: data group endpoint와 cluster endpoint를 쓰는 client를 나누고 prepare·execute 동안 DDL, 장기 transaction, connection pool 동작을 기록한다. 보통 한 자릿수 초라는 문서 표현과 실제 평가 결과를 구분한다.

**Role 경계**: target에 필요한 shared role이 없는 실패, 설정이 다른 role, 올바른 mapping을 각각 시험한다. Prepare 성공 뒤에도 effective privilege를 별도로 비교한다.

**자원 경계**: tenant 부하를 높여 data group 지표와 cluster 공유 지표를 함께 관찰한다. 100개 한도나 metadata-only move를 noisy-neighbor 해소 보장으로 해석하지 않는다.

**폐기 경계**: 생성일과 60일 삭제 예정일을 기록하고, 필요한 schema·측정 결과·runbook을 Preview 밖에 보존한다. Snapshot을 production으로 복사할 수 없음을 전환 계획에 반영한다.

합격 기준은 “tenant를 몇 초 안에 옮겼다” 하나로 끝나지 않는다. KMS와 role의 소유권이 명확하고, 단일 그룹 복원이 다른 tenant의 현재 상태를 건드리지 않으며, 열린 session 종료를 안전하게 복구하고, 미지원 production 기능을 별도 위험으로 남겨야 한다.

## 공유 비용을 줄이려면 이동 중단과 운영 노동까지 측정한다

공식 성능 수치는 “보통 한 자릿수 초”의 이동 중 사용 불가뿐이며 SLA가 아니다.[3] 100 data group과 256TiB도 density나 noisy-neighbor 성능 결과가 아니다.[4] pilot에서는 group·cluster 지표를 함께 수집해 tenant p95/p99, connection 종료 수, transaction retry·중복 수, prepare/execute 시간, 이동 뒤 autovacuum 지연, 단일 group restore RTO를 잰다. Metadata-only move가 데이터 크기에 비례한 copy를 피하더라도 long transaction과 role·extension 차이가 실제 운영 시간을 바꿀 수 있다.

편의성은 stable endpoint와 group restore에서 생기지만, KMS key 소유·폐기, role mapping, target compatibility, direct cluster endpoint inventory, DDL freeze, restore 뒤 논리적 reconciliation이 새 노동이다. 이동 rollback도 session을 되살리는 버튼이 아니다. Source/target ownership을 확인하고 반대 방향 move 또는 restore를 수행한 뒤 effective privilege와 애플리케이션 정합성을 다시 검증해야 한다. 기능을 철회할 때는 database를 default group 또는 새 cluster로 옮기고 group endpoint·KMS grant·role mapping·monitoring을 제거하는 exit rehearsal이 필요하다.

프리뷰는 표준 Aurora 가격을 따르며 I/O-Optimized storage를 요구한다는 것이 공식 경계다.[1][4] 공개 Sources에는 data-group별 추가 단가나 전용 meter가 없다. 견적은 `월 비용 = source·target cluster compute + I/O-Optimized storage + backup·restore + KMS·로그·모니터링 + 이동 중 중복 headroom + (키·role·복원·이동 운영시간 × 인건비율)`로 만든다. 전용 tenant cluster 대안은 `tenant별 cluster compute·storage·backup·운영시간`으로 같은 기간에 비교한다. 60일 뒤 삭제되는 Preview 자원에서 얻은 비용을 production steady state로 그대로 외삽하지 않고, GA 가격과 지원 storage option은 `unknown`으로 남긴다.[5]

**도입**은 아직 선택할 수 없다. Ohio Preview Environment·PostgreSQL 19 Beta 4·비프로덕션·60일 삭제 계약이 production 승격을 막는다.[2][5] **pilot 지속**은 합성 데이터로 KMS disable의 blast radius, 단일 group restore, role mismatch 실패, endpoint 재연결, 이동 p99가 모두 사전 기준을 통과하고 전용 cluster 대비 월 추정비용이 낮을 때다. **대기**는 row-level isolation이나 tenant별 compute SLA가 필수이거나, RDS Proxy·Global Database·zero-ETL 등 미지원 기능이 핵심이거나, GA 리전·upgrade path·가격이 확정되어야 설계를 승인할 수 있을 때다.

## Data group 수용 조건: KMS·복원·이동·role을 함께 검증한다

Data group은 테넌트 운영 단위를 암호화·관측·복원·이동 단위에 맞출 수 있지만 완전한 격리나 production 준비를 뜻하지 않는다. 현재 할 일은 프로덕션 재설계가 아니라 폐기 가능한 pilot에서 위 종료 기준과 비용식을 채우는 것이다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/amazon-aurora-data-groups/
[2] https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-data-groups.html
[3] https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-data-groups-overview.html
[4] https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-data-groups-reqs-limits.html
[5] https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/working-with-the-apg-database-preview-environment.html
