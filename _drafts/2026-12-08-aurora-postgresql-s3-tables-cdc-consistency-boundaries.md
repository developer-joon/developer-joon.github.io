---
title: 'Aurora PostgreSQL에서 S3 Tables로: 분 단위 CDC의 일관성·PII 필터 경계'
date: 2026-12-08 05:40:00 +09:00
categories: ["개발/데이터베이스"]
description: 'Aurora PostgreSQL의 S3 Tables 통합을 CDC 일관성, 교차 테이블 시차, PII 원천 필터, 재동기화와 비용 경계 중심으로 검증한다.'
featured_image: 'https://picsum.photos/seed/aurora-postgresql-s3-tables-cdc-consistency-boundaries/1600/900'
tags: [aurora-postgresql, s3-tables, cdc, apache-iceberg, pii, data-governance]
---

![햇빛이 비치는 키 큰 갈대숲이 화면을 가득 채운다](https://picsum.photos/seed/aurora-postgresql-s3-tables-cdc-consistency-boundaries/1600/900)

Aurora PostgreSQL과 Amazon S3 Tables의 통합은 운영 데이터베이스의 변경을 Apache Iceberg 테이블로 계속 복제하는 관리형 기능이다. AWS는 초기 동기화 뒤 insert, update, delete와 지원되는 스키마 변경을 분 단위로 반영한다고 설명한다. 데이터베이스·스키마·테이블뿐 아니라 열 단위로 복제 범위를 고를 수 있어 PII 열을 Aurora에서 나가기 전에 제외할 수 있다.[1] 그러나 이를 “파이프라인이 사라진 실시간 단일 데이터베이스”로 이해하면 일관성과 개인정보 경계를 동시에 놓친다.

이 기능은 Preview다. 지원 원본은 Aurora PostgreSQL 16.4+, 17.4+, 18.3+의 provisioned 또는 Aurora Serverless 클러스터이며, 두 서비스가 모두 제공되는 상용 리전에서 사용할 수 있다.[1] 운영 도입 판단은 출시 문구보다 네 가지 계약을 우선 확인해야 한다. **어떤 source transaction이 어떤 Iceberg snapshot에 보이는가, 여러 테이블을 join할 때 시점이 얼마나 어긋나는가, 민감 열이 실제로 원본에서 차단되는가, resync 동안 어떤 상태를 사용자에게 노출하는가**다.

## “zero-ETL”이어도 데이터 이동은 있다

통합을 만들면 Aurora가 선택된 데이터의 초기 full sync를 수행하고 이후 enhanced logical replication 경로로 CDC를 이어 간다. 목표는 S3 Tables의 table bucket이며, 결과는 Apache Iceberg V2 테이블이다. 즉 사용자가 별도 Kafka·DMS·Spark 파이프라인을 구축하지 않는다는 뜻이지 복사본이 생기지 않는다는 뜻은 아니다. 원본 Aurora와 분석용 Iceberg라는 두 저장 시스템, 두 권한 체계, 두 비용 원장이 생긴다.[2]

초기 full sync의 “full” 범위는 data rule에 포함된 모든 테이블이며 클러스터 전체와 일치하지 않을 수 있다. data rule을 변경하면 다시 full sync가 일어날 수 있고, in-place로 적용할 수 없는 스키마 변경은 영향을 받은 테이블의 자동 resync를 유발한다. 통합 전체 상태가 `active`여도 개별 테이블은 `FAILED`일 수 있다.[2] 따라서 하나의 초록색 status를 데이터 신선도 증거로 쓰면 안 된다.

운영자는 최소한 다음 상태를 따로 수집해야 한다.

| 관측 대상 | 질문 | 실패 시 의미 |
|---|---|---|
| integration status | 복제 리소스가 동작 중인가 | control-plane 장애 가능성 |
| table state | 각 테이블이 `SYNCED`인가 | 일부 분석 결과만 오래됐을 수 있음 |
| replication lag | source commit 뒤 target 가시성까지 얼마인가 | “분 단위” 목표 이탈 |
| resync state | 어떤 테이블이 다시 적재 중인가 | 교차 테이블 시차 확대 |
| source overhead | logical replication I/O·storage가 얼마나 늘었나 | OLTP 비용·성능 영향 |

## Aurora CDC가 보장하는 원자성은 target table까지다

문서가 보장하는 핵심은 **각 target table의 transaction consistency**다. source transaction이 한 테이블에 만든 변경은 그 전체가 target에 durable하게 기록된 뒤 보인다. 한 테이블 안에서 transaction 일부만 노출되는 상태를 피한다. 하지만 Iceberg 테이블별 commit은 독립적이어서 여러 target table 사이에는 eventual consistency만 제공된다.[2]

예를 들어 결제 transaction 하나가 `orders`와 `payments`를 함께 갱신한다고 하자. Aurora에서는 두 변경이 하나의 commit으로 완료돼도 S3 Tables에서는 `orders`의 새 snapshot과 `payments`의 새 snapshot이 같은 순간에 선택된다는 보장이 없다. 분석 query가 두 테이블을 join하면 “주문은 완료됐지만 결제 행은 아직 이전 상태”인 짧은 창을 볼 수 있다. 한 테이블이 resync 중이면 이 창은 더 커질 수 있다.

따라서 “transactionally consistent”를 lakehouse 전체 snapshot 보장으로 문서화하면 안 된다. 분석 계약을 다음처럼 계층화해야 한다.

1. 단일 테이블 집계는 그 테이블의 완전한 source transaction 반영을 기대한다.
2. 여러 테이블 join은 서로 다른 source point를 읽을 수 있다고 가정한다.
3. 회계 마감·정산·규제 보고처럼 cross-table invariant가 필요한 작업은 별도 watermark나 검증 gate 뒤에서 실행한다.
4. resync 중인 테이블이 있으면 해당 데이터 제품의 freshness badge를 낮추거나 publish를 멈춘다.

가장 안전한 방법은 source commit 시각 또는 애플리케이션 event sequence를 분석 모델에 포함하고, join 대상별 최대 반영 지점을 계산하는 것이다. 모든 테이블이 특정 business watermark를 넘은 뒤에만 결과를 확정한다. 기능 자체가 전역 watermark를 제공한다고 가정하지 말고, 실제 사용할 key와 timestamp로 skew를 측정해야 한다.

## Aurora CDC의 “within minutes”를 어떤 lag 분포로 승인할까

AWS는 committed change가 일반적으로 수 분 안에 target에 나타난다고 설명한다.[2] 이 표현에는 최대 지연, percentile, write volume, row 크기, DDL 빈도, resync 조건이 없다. 독립적으로 실행한 결과로 제시된 것도 없다. 따라서 “5분 이내 보장” 같은 내부 SLO로 그대로 옮기지 않는다.

검증 fixture는 단순한 한 행 insert보다 넓어야 한다.

- 짧은 transaction과 수천 행 batch transaction을 섞는다.
- 같은 transaction에서 두 테이블을 함께 변경한다.
- add·rename·drop column 중 지원되는 변경과 resync를 일으키는 변경을 구분한다.
- update와 delete가 Iceberg query 결과에 나타나는 시간을 잰다.
- resync 동안 old snapshot, new snapshot, table state가 어떻게 보이는지 기록한다.
- source의 WAL·I/O·storage와 primary latency를 기능 전후로 비교한다.

측정치는 `source_commit_at`, `target_visible_at`, `table_state`, `resync_id`, `query_snapshot_id`를 한 원장에 남긴다. 평균만 보면 긴 꼬리 지연과 특정 테이블 실패를 숨긴다. p50·p95·p99와 최대값을 테이블별로 보고, cross-table skew도 별도 분포로 만든다. 이 결과가 없으면 “near real time”은 제품 설명일 뿐 우리 workload의 운영 보장으로 해석할 수 없다.

## PII 필터는 source-side 최소화 통제다

이 통합의 중요한 차별점은 column-level filter다. AWS 문서는 database, schema, table, column을 선택하고 PII 같은 민감 열을 제외해 Aurora 밖으로 나가지 않게 할 수 있다고 명시한다.[1][2] lake에서 나중에 masking하는 것보다 강한 데이터 최소화 출발점이다. 복제 대상에 원문이 한 번도 생기지 않으면 table bucket, Glue catalog, 분석 엔진, 임시 query 결과로 권한 표면이 확장되는 것을 줄일 수 있다.

하지만 “열 제외”만으로 PII 통제가 끝나지는 않는다. 이름을 제외해도 자유 텍스트, JSON, 주소 조각, 고유한 식별 조합에 민감 정보가 남을 수 있다. 새 열을 추가했을 때 schema-level include rule이 이를 자동 포함할 수도 있다. rename 뒤 규칙이 의도대로 유지되는지도 확인해야 한다. data rule 변경이 full sync를 유발한다면 잘못 포함한 열을 제거한 뒤 기존 Iceberg snapshot과 backup에 남은 데이터의 처리도 별도 문제다.

PII gate는 다음 순서로 설계한다.

1. **명시적 allowlist:** schema 전체 include 뒤 denylist를 두기보다 필요한 열만 포함한다.
2. **DDL review:** 새 열과 rename이 복제 규칙을 바꾸는지 migration CI에서 검사한다.
3. **target schema assertion:** Glue와 Iceberg schema에 금지 열 이름이 없는지 확인한다.
4. **content canary:** 가짜 주민번호·이메일·고객 secret 같은 표식을 source 금지 열에 넣고 target 전체에서 검색한다.
5. **snapshot 대응:** 잘못 복제된 경우 현재 table만 수정하지 말고 보존 중인 snapshot과 downstream copy까지 incident 범위에 넣는다.

열 필터는 row-level 정책을 대체하지 않는다. 한 고객의 행만 제외하거나 tenant별로 다른 열을 보여 주려면 source view, 별도 table, 애플리케이션 구분 등 다른 설계가 필요할 수 있다. 또한 target access는 Aurora 권한과 별도로 IAM의 namespace·table 수준에서 관리되며, analytics integration을 켜면 Glue Data Catalog와 Lake Formation 경로가 추가된다.[2] source에서 읽을 수 없던 사용자가 target에서 읽게 되지 않도록 두 권한 그래프를 대조해야 한다.

## 스키마 변화와 resync가 만드는 위험

지원되는 add·drop·rename column은 target에 반영된다. 그러나 in-place 적용이 불가능한 변화는 partial 또는 full resync로 이어질 수 있다.[2] resync는 단순한 백그라운드 최적화로 볼 수 없다. 교차 테이블 skew, source read 부하, target freshness, 개인정보 재복사 범위를 동시에 바꾸는 운영 사건이다.

DDL 배포 gate에 다음 질문을 넣는다.

- 이 변경은 CDC로 적용되는가, table resync를 일으키는가?
- resync 대상 행과 예상 source read 양은 얼마인가?
- 해당 table을 join하는 데이터 제품은 어느 기간 동안 publish를 멈추는가?
- exclude rule이 rename 전후 동일한 민감 정보를 막는가?
- 실패 뒤 재시도할 때 중복 노출이나 오래된 snapshot 선택을 어떻게 찾는가?

테이블을 추가하는 순간부터 자동 복제가 된다는 편리함도 governance 관점에서는 주의점이다. schema-level rule이 새 table을 포함하면 data owner의 승인 없이 분석 경계가 넓어질 수 있다. production에서는 승인된 namespace와 table 목록을 코드로 관리하고 wildcard를 배제하며, 예상 schema hash가 달라지면 integration 변경 전에 review를 요구하는 편이 안전하다.

## 분석 엔진 개방성과 권한 구분

복제된 Iceberg 테이블은 Athena, Redshift, EMR, Aurora, Spark 및 Iceberg 호환 엔진에서 읽을 수 있다.[2] AWS의 re:Invent 데이터 발표도 이 통합을 운영 데이터가 여러 분석 엔진으로 들어가는 경로로 설명한다.[3] 열린 format은 query engine 선택권을 주지만, catalog·credential·snapshot lifecycle까지 자동으로 이식 가능하게 만드는 것은 아니다.

각 consumer에 대해 다음을 기록한다.

| 항목 | 확인할 것 |
|---|---|
| catalog | S3 Tables 직접 메타데이터인지 Glue 등록 경로인지 |
| identity | 어떤 IAM principal이 namespace와 table을 읽는지 |
| snapshot | query가 선택한 Iceberg snapshot ID와 시각 |
| retention | 오래된 snapshot과 삭제 데이터가 언제 정리되는지 |
| export | 다른 bucket·warehouse·로컬 파일로 복제되는지 |
| masking | source 제외 뒤에도 파생 열이 재식별 위험을 만드는지 |

특히 source delete가 target current state에 반영됐다는 것과 모든 historical snapshot에서 즉시 사라졌다는 것은 다르다. 개인정보 삭제 요청을 지원하려면 Iceberg snapshot 보존과 compaction 정책, downstream materialization을 포함한 삭제 증거가 필요하다.

## 관리형 CDC로 바꿀 때 없어지는 일과 새로 생기는 일

Preview 동안 ongoing change replication 자체에는 integration charge가 없다. 그러나 초기 full sync의 Aurora export, enhanced logical replication이 사용하는 Aurora I/O와 storage, S3 Tables의 storage와 compaction은 표준 요금으로 청구된다.[2] Preview 종료 뒤 replication meter가 신설되거나 조건이 바뀔지는 공개되지 않았다. **미정 가격도 도입 변수**로 두고, 무료라는 가정으로 장기 예산을 승인하지 않는다.

편의성의 실체는 connector 배포·patch·worker scaling을 AWS가 맡는 데 있다. 대신 source version 조건, enhanced logical replication, table bucket, data rule, target IAM을 준비하고 table별 state·resync·cross-table watermark를 운영해야 한다. 기존 Kafka·DMS·Spark 경로를 즉시 제거하면 Preview 장애나 지원되지 않는 DDL에서 되돌아갈 producer가 사라진다. 따라서 migration은 `기존 pipeline 유지 → 같은 change를 양쪽에 전달 → snapshot·row count·business invariant 대조 → consumer별 전환` 순서로 진행한다. rollback은 consumer catalog를 기존 table로 돌리는 것만으로 끝나지 않는다. 전환 시점 이후 누락분을 어느 원장에서 재생할지, 새 Iceberg snapshot을 보존할지 폐기할지, 잘못 복제한 PII를 어떻게 삭제할지까지 rehearsal해야 한다.

월 추정식은 공개되지 않은 단가를 0으로 채우지 않고 다음 meter로 분해한다.

```text
monthly_estimate =
  initial_and_resync_export_GB × Aurora_export_rate
+ logical_replication_IO_units × Aurora_IO_rate
+ logical_replication_storage_GB_month × Aurora_storage_rate
+ Iceberg_storage_GB_month × S3_Tables_storage_rate
+ compaction_units × S3_Tables_compaction_rate
+ Σ(consumer_scanned_or_compute_units × engine_rate)
+ cross_Region_transfer_GB × transfer_rate
+ operator_hours × internal_hourly_cost
+ preview_GA_replication_charge_unknown
```

첫 항은 최초 적재뿐 아니라 rule 변경과 resync 횟수를 곱한다. consumer query에는 Athena scan, Redshift·EMR compute처럼 실제 선택한 엔진의 meter를 넣고, 같은 데이터를 여러 엔진이 읽으면 각각 합산한다. 리전 간 전송이 없는 구조라면 그 항을 0으로 만들 수 있지만, 실제 source·table bucket·consumer 배치를 확인한 뒤에만 그렇게 기록한다. Preview의 향후 replication 가격은 `unknown`으로 남겨 민감도 분석한다.

“파이프라인 운영 인력이 줄었다”는 가설과 “총비용이 줄었다”는 결론도 구분한다. connector patch 시간이 줄어도 resync 조사, PII schema review, watermark 운영, 긴 snapshot 보존이 그 절감을 상쇄할 수 있다. 기존 경로와 관리형 경로를 같은 한 달 change volume·query pattern·operator ticket 수로 비교해야 한다.

## 운영 승인 체크리스트

### 일관성

- [ ] 단일 table transaction이 부분 노출되지 않는지 검증했다.
- [ ] 두 table을 함께 바꾸는 transaction으로 cross-table skew를 측정했다.
- [ ] resync 중 join 결과와 table state를 기록했다.
- [ ] 회계·정산 결과에 business watermark gate를 적용했다.
- [ ] “분 단위”를 SLA가 아닌 공급자 설명으로 표시했다.

### 개인정보

- [ ] column allowlist를 코드 review 대상으로 만들었다.
- [ ] 자유 텍스트·JSON에 남는 PII를 별도로 검사했다.
- [ ] DDL 추가·rename 때 target schema assertion이 실행된다.
- [ ] 금지 값 canary가 Iceberg snapshot과 catalog에서 발견되지 않는다.
- [ ] 오복제 시 historical snapshot과 downstream copy 삭제 절차가 있다.

### 운영과 비용

- [ ] integration status와 table state를 따로 alert한다.
- [ ] lag, WAL·I/O, storage, resync duration을 수집한다.
- [ ] Aurora 권한과 target IAM/Lake Formation 권한을 대조했다.
- [ ] initial export·source overhead·storage·compaction·query 비용을 구분했다.
- [ ] Preview 변경 또는 종료 시 rollback할 독립 pipeline 경로가 있다.

## Aurora–Iceberg 경로의 채택 판정

Aurora PostgreSQL–S3 Tables 통합의 가치는 connector를 직접 운영하지 않고 committed change를 열린 Iceberg 형식으로 보낼 수 있다는 데 있다. 초기 복사와 CDC는 여전히 존재하고, 일관성은 target table 단위이며, 여러 테이블 join은 서로 다른 source point를 볼 수 있다. resync는 그 시차와 source 부하를 함께 늘릴 수 있다.

따라서 현재 Preview는 **전면 채택보다 제한 pilot**이 맞다. 정산·규제 보고처럼 cross-table snapshot이 필수인 workload는 기다리거나 기존 watermark pipeline을 유지한다. 반면 몇 분 수준 freshness를 허용하고 table별 분석이 중심이며 source column allowlist를 운영할 수 있는 workload는 한 schema에서 pilot할 수 있다.

pilot의 exit criterion은 선언형으로 끝내지 않는다. 조직이 정한 관찰 기간 동안 (1) table별 p99 lag와 최대 cross-table skew가 데이터 제품 SLO 안에 있고, (2) 금지 PII canary 검출이 0이며, (3) resync 중 source p95 latency·I/O 증가가 OLTP 예산 안에 있고, (4) table failure를 consumer publish 전에 탐지하며, (5) 위 식의 월 추정액과 operator hours가 기존 pipeline보다 승인 가능한 수준이어야 한다. 하나라도 넘으면 consumer를 기존 catalog로 되돌리고 dual-run을 유지한다. Preview 종료 가격과 GA migration path가 공개되지 않은 상태에서 독립 pipeline을 철거하지 않는 것이 이 제품의 rollback 조건이다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/aurora-postgresql-s3-tables-preview/
[2] https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/s3tables-integration.html
[3] https://aws.amazon.com/blogs/aws/aws-helps-agents-do-more-with-your-data/
