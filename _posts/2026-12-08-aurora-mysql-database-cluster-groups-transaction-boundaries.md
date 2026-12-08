---
title: "Aurora MySQL 클러스터 그룹 프리뷰: 단일 엔드포인트보다 먼저 검증할 트랜잭션 경계"
date: "2026-12-08 05:30:00 +09:00"
categories: ["개발/데이터베이스"]
description: "Aurora MySQL 클러스터 그룹을 브랜칭이나 분산 SQL이 아닌 애플리케이션 가시적 샤딩·이동 제어면으로 평가한다."
featured_image: "https://picsum.photos/seed/aurora-mysql-database-cluster-groups-transaction-boundaries/1600/900"
tags: [AWS, Aurora MySQL, 샤딩, 트랜잭션, 데이터 이동, 프리뷰]
---

![안개 낀 새벽 다리 위에 가로등과 석상이 줄지어 서 있다](https://picsum.photos/seed/aurora-mysql-database-cluster-groups-transaction-boundaries/1600/900)

AWS가 2026년 12월 2일 프리뷰로 발표한 Aurora MySQL database cluster groups는 여러 독립 DB 클러스터의 업그레이드·유지보수·모니터링·백업을 그룹 단위로 조정하고, 파티셔닝된 애플리케이션에는 선택적인 단일 라우팅 엔드포인트와 관리형 데이터 이동을 제공한다.[1] 제목만 보면 여러 Aurora 클러스터를 하나의 투명한 데이터베이스처럼 쓰게 해 주는 기능으로 보이지만, 실제 도입 경계는 정반대다.

클러스터 그룹은 독립 클러스터 위에 놓이는 **운영 및 라우팅 제어면**이다. 애플리케이션은 어떤 키로 데이터를 배치할지 결정해야 하고, 하나의 문장과 트랜잭션을 하나의 멤버 클러스터 안에 가둬야 하며, 데이터 이동 cutover에서 발생하는 오류를 재시도해야 한다. AWS 문서도 프리뷰가 변경될 수 있음을 명시하고 Aurora MySQL 8.4.900 클러스터를 그룹에 넣는 구조로 설명한다.[2]

이 글은 실제 워크로드 성능 보고서를 제시하지 않는다. 공식 문서의 계약을 바탕으로, 단일 엔드포인트가 가리는 샤딩·트랜잭션·cutover 경계를 운영 검토 항목으로 바꾼다. Aurora PostgreSQL 데이터베이스 브랜칭처럼 PR별 임시 복제본을 만드는 기능과도 목적이 다르다. 여기서는 장기 실행되는 파티션 워크로드를 여러 MySQL 클러스터에 배치하고 이동하는 제어면만 다룬다.

## Cluster Group이 남기는 분산 트랜잭션 책임

클러스터 그룹은 관련된 멤버 클러스터의 rolling minor version upgrade, maintenance, monitoring, backup을 조정하고 일관된 시점으로 그룹 복원을 수행할 수 있다. 수요에 따라 멤버 클러스터를 추가하거나 데이터를 이동하고, 사용량이 줄면 클러스터를 통합할 수 있다.[1][2]

그러나 멤버는 여전히 독립 Aurora 클러스터다. 각 클러스터의 용량과 인스턴스를 따로 정하고, 직접 연결과 reader endpoint도 멤버별로 존재한다. 그룹 routing을 켜면 하나의 endpoint가 요청을 데이터가 있는 writer로 보낼 뿐, 모든 멤버의 CPU·메모리·스토리지를 하나의 실행 엔진으로 합치지는 않는다.

따라서 다음 표현은 피해야 한다.

- “여러 Aurora를 하나의 MySQL처럼 투명하게 사용한다”
- “라우터가 자동으로 데이터를 균등 배치하고 재샤딩한다”
- “분산 쿼리와 분산 트랜잭션을 지원한다”
- “reader endpoint 하나로 모든 샤드의 읽기를 분산한다”

실제 책임 분담은 더 명확하다. 서비스는 그룹 관리, 라우팅 메타데이터, 단일 writer routing endpoint, 데이터 이동 절차를 제공한다. 애플리케이션은 파티션 키와 collocation을 설계하고, 여러 멤버의 결과를 결합하고, 멤버별 reader endpoint를 선택하며, cutover 오류의 재시도와 중복 방지를 구현한다.

## 라우팅 키가 트랜잭션 경계를 결정한다

라우팅 계층은 schema, hash, modulo, prefix, column function 기반 전략을 지원한다.[1] 이 기능을 단순한 connection routing 편의로 보면 중요한 제약을 놓친다. 공식 제한 문서는 routing endpoint를 통과하는 **각 SQL 문장과 각 트랜잭션이 하나의 멤버 클러스터에서 끝나야 한다**고 명시한다. cross-cluster query, cross-cluster transaction, distributed transaction은 지원되지 않는다.[3]

따라서 collocation 설계의 목적은 데이터를 고르게 나누는 데 그치지 않는다. 함께 읽고 쓰고 원자적으로 커밋해야 하는 데이터를 같은 멤버에 배치하는 것이다. 주문과 주문 항목, 결제 상태를 하나의 트랜잭션으로 갱신해야 한다면 라우팅 키가 이 레코드들을 같은 collocation에 유지해야 한다. 서로 다른 멤버에 놓인 결과를 합치는 일은 애플리케이션 책임이다.

글로벌 제약도 없다. 여러 멤버를 가로지르는 unique constraint, secondary index, index, foreign key는 지원되지 않는다. 각 인덱스와 제약은 멤버 로컬이다.[3] 전역으로 유일한 사용자 이름이나 주문 번호가 필요하면 다음 대안 중 하나를 애플리케이션 차원에서 설계해야 한다.

- 라우팅 키에 유일성 도메인을 포함해 충돌 가능성을 한 멤버로 제한한다.
- 별도 ID 발급 서비스를 사용한다.
- 중앙 메타데이터 저장소에서 유일성을 조정한다.
- 비동기 중복 탐지와 보상 절차를 둔다.

어느 선택도 클러스터 그룹이 자동으로 제공하지 않는다. 단일 endpoint가 있다는 사실은 데이터 모델의 분산 제약을 없애지 않는다.

## 직접 연결과 라우팅 연결은 서로 다른 계약이다

라우팅을 켠 그룹에는 routing endpoint가 하나 있다. 이 endpoint는 각 routed statement를 데이터를 보유한 멤버의 writer로 보낸다. 읽기 전용 트래픽을 Aurora Replica로 보내려면 각 멤버 클러스터의 reader endpoint에 직접 연결해야 한다.[3]

이 때문에 애플리케이션에는 최소 세 연결 유형이 생긴다.

1. 라우팅 키가 있는 일반 읽기·쓰기용 routing endpoint
2. 특정 멤버의 reader로 보내는 분석·조회용 직접 연결
3. 관리 작업이나 pinned session이 필요한 멤버 writer 직접 연결

직접 연결을 사용하면 라우팅 메타데이터가 제공하는 위치 추상화 밖으로 나간다. 데이터가 다른 멤버로 이동한 뒤에도 오래된 source endpoint를 계속 사용하면 해당 객체를 찾지 못한다. 반대로 모든 읽기를 routing endpoint에 보내면 reader scale-out을 쓰지 못한다. 따라서 connection pool은 endpoint 종류와 라우팅 키 계약을 함께 알아야 한다.

라우팅 계층 자체의 capacity는 사용자가 지정할 수 없고 AWS가 관리한다. 애플리케이션 pool은 별도로 구성해야 한다. Availability Zone 장애 때 라우팅 계층이 즉시 새 연결을 해당 zone에서 제외하지 못해 일부 연결이 timeout될 수 있으므로, 연결 timeout과 재시도 정책도 필요하다.[3]

## 데이터 이동은 온라인 복제 뒤 짧은 쓰기 중단이 있는 cutover다

관리형 데이터 이동은 collocation 전체를 한 멤버에서 다른 멤버로 옮긴다. 작업은 precheck, seeding, CDC replication, cutover 순서로 진행된다. seeding과 CDC 동안 source는 트래픽을 계속 처리하지만, cutover에서는 source 객체의 읽기와 쓰기를 막고 남은 변경을 복제한 뒤 소유권을 target으로 넘긴다.[4]

따라서 “무중단 이동”이라고 부르면 안 된다. cutover 중 이동 대상 객체의 읽기와 쓰기는 오류 `63927`로 실패할 수 있다. 열린 트랜잭션은 `1180`, `1927`, `1317` 등의 오류로 끝날 수 있고 연결이 `2013` 또는 `2006`으로 끊길 수 있다. routing mapping이 갱신되는 짧은 구간에는 `1412` 또는 트랜잭션 롤백을 동반하는 `63928`도 발생할 수 있다.[4]

오류마다 재시도 단위가 다르다.

- 트랜잭션이 롤백됐다고 확인된 경우에는 전체 트랜잭션을 다시 실행한다.
- statement만 중단되고 연결이 살아 있다면 현재 트랜잭션을 명시적으로 롤백한 뒤 다시 실행한다.
- 연결이 끊겼다면 재연결하고 전체 트랜잭션을 재시도한다.
- `COMMIT` 또는 autocommit write에서 연결이 끊겼다면 적용 여부가 불명확할 수 있으므로 상태를 조회한 뒤 재시도한다.

마지막 항이 특히 중요하다. 무조건 재시도하면 결제 청구, 메시지 발행, 외부 API 호출처럼 데이터베이스 밖의 부작용이 중복될 수 있다. 요청 ID, idempotency key, outbox와 같은 중복 방지 계약을 애플리케이션이 가져야 한다.

cutover는 복제 지연이 1초 이하가 되면 기본적으로 자동 시작되지만, 수동 cutover 옵션으로 CDC 단계에 머물게 한 뒤 운영자가 전환할 수 있다.[4] 업무 피크를 피하거나 배포와 함께 재시도 정책을 활성화하려면 수동 모드가 유용할 수 있다. 다만 수동 모드도 최종 cutover의 실패를 없애지는 않는다.

## collocation 이동 단위와 크기 제한

이동 작업은 collocation 전체를 옮긴다. 하나의 작업은 한 collocation만 처리하며, 그룹에서는 동시에 하나의 이동 작업만 실행할 수 있다. cleanup이 끝날 때까지 다음 이동도 시작할 수 없다. 작업당 상한은 table 10,000개와 index를 포함한 1TiB다.[3]

이 값은 처리량을 보장하지 않는다. 1TiB가 언제 끝나는지, cutover가 몇 초인지에 대한 보편 SLA는 문서에 없다. 실제 계획에서는 다음 시간을 각각 측정해야 한다.

- precheck와 target 객체 생성 시간
- initial seeding 시간
- CDC가 따라잡는 시간과 최대 lag
- cutover 차단 시간
- mapping 전파와 client 재연결 시간
- source cleanup 완료 시간

foreign key가 있거나 foreign key가 참조하는 table은 이동할 수 없으며, table mapping에 trigger가 있는 경우에도 제약이 있다. 이동 중에는 대상 객체의 DDL과 collocation mapping 변경이 거부된다.[3] 단순히 데이터 크기만 보고 이동 가능성을 판단할 수 없는 이유다.

## 되돌리기에 역방향 재이동을 사용한다

cutover는 취소할 수 없다. 잘못 이동했다면 반대 방향으로 새 데이터 이동 작업을 시작해야 한다.[3] 이 차이는 변경 계획에 중요하다. source가 아직 데이터를 가지고 있을 것이라고 가정하거나 메타데이터만 되돌리는 runbook을 만들면 안 된다. 성공한 cutover 뒤 source 객체는 정리되며, 역방향 이동도 precheck·seeding·CDC·cutover 계약을 다시 따른다.

따라서 이동 승인 전에 다음 조건을 확인해야 한다.

- target의 용량과 인스턴스 headroom
- collocation의 table·index 크기와 개수
- foreign key, trigger, binary log 설정
- routing과 direct connection을 모두 사용하는 client 목록
- cutover 오류별 재시도와 idempotency
- 역방향 이동에 필요한 여유 용량과 변경 창

“자동 rebalance”라는 표현도 부정확하다. 어떤 collocation을 언제 어느 target으로 옮길지 결정하고 작업을 시작하는 운영 판단은 남아 있다.

## Preview 클러스터에서 GA로의 재생성 경로를 시험한다

모든 멤버는 같은 AWS 계정과 리전에 있어야 하며 Aurora MySQL 8.4.900을 사용해야 한다. 이 버전은 프리뷰 전용이고 일반 제공 Aurora MySQL 버전으로 업그레이드할 경로가 없다. 문서는 테스트와 평가에만 사용하라고 명시한다.[3]

따라서 프리뷰 평가 데이터와 애플리케이션을 그대로 GA로 전환할 계획을 세우면 안 된다. 출시 뒤 마이그레이션 경로가 별도로 발표되지 않는 한, 평가 환경은 폐기 가능해야 한다. router user 인증도 password 방식이며 IAM database authentication을 라우팅 사용자에 적용할 수 없다는 제약을 고려해야 한다.

발표된 프리뷰 리전은 버지니아 북부, 오하이오, 오리건, 뭄바이, 도쿄, 말레이시아, 태국, 아일랜드, 스페인이다.[1] 서울은 없다. 그룹 기능 자체에는 프리뷰 기간 추가 요금이 없지만 멤버 Aurora 클러스터는 표준 요금으로 과금된다. “무료 샤딩”으로 해석하면 안 된다.

## 브랜칭과 다른 제어면이라는 점을 끝까지 유지하라

Aurora PostgreSQL 데이터베이스 브랜칭은 개발자나 코딩 에이전트가 프로덕션을 건드리지 않고 테스트할 임시 격리 복제본을 만드는 수명주기 문제다. 반면 Aurora MySQL 클러스터 그룹은 장기 실행되는 파티션을 여러 클러스터에서 운영하고 이동하는 문제다.

클러스터 그룹 글에서 PR 환경, copy-on-write, TTL, scale-to-zero, migration rehearsal을 중심에 놓으면 검색 의도와 운영 경계가 모두 흐려진다. 여기서 물어야 할 것은 다음이다.

- 라우팅 키가 트랜잭션 locality를 보장하는가?
- 전역 유일성과 cross-shard join을 애플리케이션이 어떻게 처리하는가?
- direct connection이 이동 뒤 오래된 위치를 가리키지 않는가?
- cutover 오류를 전체 트랜잭션 단위로 안전하게 재시도하는가?
- 프리뷰 전용 엔진과 password 인증을 평가 환경에 가둘 수 있는가?

이 질문들은 branch 생성 속도나 임시 데이터베이스 비용과 별개다.

## 도입 전 검증안

이 글에서는 클러스터 그룹이나 이동 작업을 실제 실행하지 않았다. 프리뷰 평가에서는 작은 데이터셋으로 다음 시나리오를 설계하고, 관측 결과를 일반 성능 보장으로 확대하지 않아야 한다.

**트랜잭션 locality**: 같은 주문의 모든 row가 한 collocation에 들어가는 경우와 의도적으로 두 collocation에 나뉜 경우를 비교한다. cross-cluster query와 transaction이 실패하는지, 애플리케이션이 이를 조기에 탐지하는지 확인한다.

**연결 유형**: routing endpoint와 멤버 reader·writer 직접 연결을 각각 사용한다. 이동 뒤 routing 연결은 새 위치로 가고, 오래된 direct connection은 실패하는 경계를 기록한다.

**cutover 오류**: 긴 트랜잭션, autocommit write, read를 cutover와 겹치게 하여 반환 오류와 연결 상태를 수집한다. 각 오류에 대해 전체 트랜잭션 재시도, 상태 확인 후 재시도, 단순 statement 재시도를 구분한다.

**중복 방지**: 외부 부작용이 있는 요청에 idempotency key를 사용하고, 결과 불명 상태의 `COMMIT` 뒤 재시도가 중복 효과를 만들지 않는지 확인한다.

**역방향 이동**: 성공한 cutover를 취소할 수 없다는 전제 아래 새 이동 작업으로 원래 멤버에 되돌리는 데 필요한 시간과 용량을 측정한다.

합격 기준은 단일 endpoint로 쿼리가 성공했다는 데 있지 않다. 트랜잭션이 한 멤버에 머물고, 미지원 분산 연산이 명시적으로 실패하며, cutover 오류를 안전하게 복구하고, direct connection과 routing connection의 위치 계약이 일치해야 한다.

## 라우터 편의보다 transaction 실패와 멤버 비용을 계산한다

AWS가 공개한 1TiB·10,000 table·동시 1 move는 한도이지 seeding throughput이나 cutover duration benchmark가 아니다.[3] 보편 p95 latency, routed endpoint overhead, CDC completion SLA도 공식 자료에 없다. 평가에서는 direct writer와 routed endpoint의 p50/p95, connection timeout, CDC lag, cutover read/write 차단, 불명확한 commit 수, 역방향 move RTO를 같은 workload로 측정한다. 단일 endpoint가 connection inventory를 줄여도 retry 폭증이나 cross-shard fan-out이 늘면 성능 이득으로 판정하지 않는다.

통합 노동은 router endpoint 교체보다 크다. schema/hash/modulo 규칙, collocation catalog, global uniqueness 대안, routing/direct pool 분리, password rotation, 오류 코드별 idempotent retry, move 승인·capacity headroom, reverse move runbook이 필요하다. 롤백도 endpoint를 이전 값으로 바꾸는 작업이 아니다. cutover는 취소할 수 없으므로 새 역방향 이동을 완료하고 client mapping과 direct connection을 다시 검증해야 한다.[3] Preview 8.4.900에서 GA engine으로 upgrade할 수 없으므로 기능 철회에는 평가 cluster 재생성과 데이터 이관 노동까지 포함한다.

프리뷰의 cluster-group 기능에는 추가 요금이 없지만 각 Aurora member cluster는 표준 요금으로 계속 청구된다.[1] 총비용은 다음 식으로 견적한다.

`월 비용 = Σ(member instance 또는 Serverless compute) + Σ(storage·I/O·backup) + routing 관련 관측·로그 + 이동 중 중복 capacity + data transfer + (partition 운영·retry·역이동 노동 × 인건비율)`

Target headroom을 위해 source와 target을 동시에 유지하는 시간, seeding·CDC I/O, failed move 재실행을 포함한다. GA 기능료와 preview 종료 후 meter는 공개되지 않았으므로 `unknown`으로 남기며, “추가 요금 없음”을 member cluster 무료로 바꾸지 않는다.

**도입 검토**는 한 transaction을 한 collocation에 가두는 비율이 100%이고, 대표 cutover에서 미분류 오류·중복 외부 부작용 0건, reverse move RTO가 변경 창 안이며, member별 비용이 자체 sharding 대안보다 낮을 때만 시작한다. 현재는 Preview 전용 engine이므로 production 채택이 아니라 재현 가능한 pilot 판정에 가깝다. **pilot 유지**는 locality는 맞지만 routed latency·move RTO·GA migration path가 미확정일 때다. **대기**는 cross-shard transaction·global constraint가 필수이거나, IAM DB authentication이 router user에 필요하거나, 서울 리전·GA upgrade path·확정 가격이 의사결정 전제일 때다.

## Cluster Group 도입 조건: collocation·cutover·역이동 증거

Aurora MySQL database cluster groups는 여러 독립 클러스터의 운영을 묶고, 파티션 키에 따른 routing과 관리형 이동을 제공한다. 이는 자체 샤딩 제어면을 모두 구축하는 부담을 줄일 수 있다. 그러나 데이터 배치, 트랜잭션 locality, 전역 제약, cross-cluster 결과 결합, cutover 재시도는 여전히 애플리케이션 설계다.

도입 판단은 “하나의 트랜잭션을 하나의 멤버에 가둘 수 있는가”에서 시작해야 한다. 이동 중 짧은 실패를 무중단으로 포장하지 않고, 프리뷰 전용 8.4.900의 비업그레이드 경계를 받아들이며, 역방향 이동까지 검증할 수 있을 때 비로소 이 기능을 샤딩 운영 제어면으로 평가할 수 있다. 그것이 데이터베이스 브랜칭이나 자동 분산 SQL과 혼동하지 않는 정확한 위치다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/announcing-database-cluster-groups-amazon-aurora-mysql-preview/
[2] https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/databaseclustergroups.html
[3] https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/databaseclustergroups-limitations.html
[4] https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/databaseclustergroups-data-movement.html
