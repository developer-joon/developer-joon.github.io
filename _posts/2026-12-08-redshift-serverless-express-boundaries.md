---
title: '약 2초 만에 쿼리 준비: Redshift Serverless Express가 웨어하우스 준비를 줄인 방식'
date: 2026-12-08 01:00:00 +0900
categories: ["클라우드"]
description: 'Redshift Serverless Express의 관리형 리전 엔드포인트, Glue Catalog·S3 Tables·Iceberg 조회 경로, IAM 권한과 유휴·쿼리 과금 경계를 검증한다.'
featured_image: 'https://picsum.photos/seed/redshift-serverless-express-boundaries/1600/900'
tags: [amazon-redshift, redshift-serverless, aws-glue, amazon-s3-tables, apache-iceberg, data-api, serverless-sql, cloud-cost]
---

![손에 든 폭죽에서 튀어 오르는 불꽃](https://picsum.photos/seed/redshift-serverless-express-boundaries/1600/900)

데이터 레이크에 Parquet 파일이 있고 AWS Glue Data Catalog에도 테이블이 등록돼 있는데, SQL 한 번을 실행하려고 Redshift 워크그룹과 네임스페이스, 용량, 네트워크를 우선 정해야 한다면 짧은 분석 작업에는 준비 비용이 더 크게 느껴질 수 있다. AWS가 2026년 12월 1일 발표한 **Amazon Redshift Serverless with express configuration**은 이 준비 단계를 서비스가 관리하는 리전 엔드포인트로 옮긴다. 사용자는 컴퓨트나 네트워크를 미리 구성하지 않고 Glue Data Catalog에 등록된 데이터에 SQL을 보낼 수 있으며, AWS는 첫 요청 뒤 쿼리 준비까지 걸리는 시간을 “약 2초”라고 표현했다.[1]

상태 표현부터 조심해야 한다. 발표 페이지에는 **Preview 표기가 없고**, Redshift Serverless가 제공되는 모든 AWS 상용 리전에서 사용할 수 있다고 적혀 있다. 그렇다고 원문에 없는 “GA 발표”라는 문구를 만들어 붙여서는 안 된다. 이 글에서는 **현재 제공 중이며 발표에 Preview 표기가 없는 기능**이라고만 부른다. 별도의 GA 선언을 확인한 것처럼 표현하지 않는다.[1]

또한 “약 2초”는 AWS가 측정한 공급자 수치다. AWS 문서는 이를 2026년 11월 프로덕션의 32개 리전, 신규 Express 구성 2,727개에서 첫 요청부터 query-ready까지 잰 중앙값으로 설명하고, 리전별 중앙값 범위를 1.35~2.13초로 제시한다.[2] 이 수치의 측정 구간은 첫 요청부터 query-ready까지이며, 쿼리 완료·첫 행 반환·대형 테이블 스캔 시간과 구별된다. 본문 예시도 실제 AWS 계정에서 실행한 벤치마크가 아니라 공식 인터페이스를 바탕으로 만든 **검증안**이다. 독립 측정 전에는 “기존 구성보다 빨라졌다”거나 “항상 2초 안에 결과가 나온다”고 단정하지 않는다.

## Express의 독립된 실행 표면

Express를 이해하는 가장 중요한 기준은 기존 Redshift Serverless 환경에 켜는 스위치가 아니라는 점이다. 일반 Redshift Serverless는 사용자가 워크그룹과 네임스페이스를 만들고 네트워크와 기본 용량을 관리한다. Express는 `express-default`라는 단일 서비스 관리형 리전 엔드포인트에 직접 쿼리를 제출하는 별도 경험이며, 기존 프로비저닝 클러스터나 Serverless 워크그룹과 독립된 구조다.[2][3]

Express에서는 VPC, 서브넷, 보안 그룹, 기본 RPU 용량을 먼저 만들지 않고 패치와 스케일링도 서비스가 맡는다. 다만 관리자는 계정·리전별 활성화, 카탈로그 등록과 IAM·Lake Formation·S3 권한을 준비해야 한다.[2]

데이터 흐름은 다음처럼 읽을 수 있다. 이때 Express 호출 권한과 실제 데이터 권한은 분리되며, 데이터 소스마다 Glue·S3·Lake Formation·생산자 측 권한 조합이 달라진다.[4]

1. Parquet·CSV·JSON·Apache Iceberg 데이터는 Amazon S3에 둔다.
2. S3 데이터와 Amazon S3 Tables를 AWS Glue Data Catalog에 등록한다.
3. Redshift Managed Storage(RMS)는 Redshift federated permissions로 등록한다.
4. 애플리케이션이나 분석 도구가 리전의 `express-default` 엔드포인트에 SQL을 보낸다.
5. Express가 같은 Redshift 쿼리 엔진과 SQL 방언으로 등록된 데이터를 제자리에서 읽는다.
6. 지속 쓰기가 필요하면 Iceberg 테이블 또는 data sharing write 경로를 사용한다.

“제자리 조회”는 S3 객체, S3 Tables, 생산자 RMS가 원래 위치에 남는다는 뜻이다.[2] 스캔·결과 전송과 Glue·Lake Formation·S3 비용까지 사라지지는 않는다.

## Glue Catalog가 공통 SQL 표면의 입구가 된다

Express가 직접 읽을 수 있는 중심 목록은 AWS Glue Data Catalog다. 일반 S3 데이터는 `awsdatacatalog` 아래의 데이터베이스와 테이블로 나타나고, S3 Tables는 `s3tablescatalog`에 연결된 테이블 버킷·네임스페이스·테이블 계층으로 보인다. RMS 데이터는 federated permissions로 등록된 카탈로그를 통해 접근한다. 연결 문서는 세 데이터 소스의 이름을 다음과 같이 구분한다.[5]

- Glue Data Catalog 테이블: `"awsdatacatalog"."database"."table"`
- Amazon S3 Tables: `"table-bucket@s3tablescatalog"."namespace"."table"`
- RMS federated permissions: `"database@catalog"."schema"."table"`

같은 `SELECT`라도 Glue 외부 테이블, S3 Tables의 Iceberg, 다른 웨어하우스의 RMS는 승인 계층이 다르다. Express 접속과 각 데이터 소스 읽기 권한을 따로 승인해야 한다. 공식 범위에는 Apache Iceberg, Parquet, CSV, JSON과 Amazon S3 Tables가 포함되지만, 이들을 모두 “S3 파일”로 합치면 쓰기·권한·유지보수 계약을 놓친다.[1][2]

다음 SQL은 Glue Catalog에 `analytics.events_parquet` 테이블이 이미 등록됐다는 가정의 **미실행 예시**다.

```sql
SELECT
    event_date,
    count(*) AS event_count,
    count(DISTINCT user_id) AS active_users
FROM "awsdatacatalog"."analytics"."events_parquet"
WHERE event_date >= DATE '2026-12-01'
GROUP BY event_date
ORDER BY event_date;
```

이 문장이 성공하려면 Express 활성화·연결 권한, Glue 메타데이터와 대상 S3 읽기 권한이 모두 맞아야 한다. 포맷별 스키마·인코딩·Iceberg 삭제 해석도 별도 검증한다.

## 권한은 ‘접속’과 ‘데이터’를 두 층으로 나눈다

Express의 모든 요청은 네이티브 Redshift 사용자 이름·암호가 아니라 IAM으로 인증한다. IAM 역할은 `IAMR:role-name`, IAM 사용자는 `IAM:user-name` 형태의 데이터베이스 사용자로 일대일 매핑된다. SAML이나 OIDC 연합도 최종적으로 IAM 역할을 가정하는 흐름이어야 한다. 세션 태그로 `RedshiftDbUser`를 바꾸는 방식은 지원하지 않는다.[4]

권한은 최소한 네 종류로 분리해 설계해야 한다.

1. 계정·리전에서 Express를 활성화할 권한
2. Data API나 JDBC·ODBC로 `express-default`에 연결할 권한
3. SYS 뷰를 모니터링하거나 Express 설정을 관리할 역할 연결
4. Glue·S3·S3 Tables·Lake Formation·RMS의 실제 데이터를 읽고 쓸 권한

Data API·드라이버의 실행·접속 권한만으로 데이터가 열리지는 않는다. 일반 S3 외부 테이블은 Glue 조회와 S3 읽기, Lake Formation 등록 위치는 `GetDataAccess`, `DESCRIBE`, `SELECT`, RMS는 생산자 측 federated permission이 필요하다.[4]

IAM 역할을 데이터베이스 주체와 연결하면 장기 암호를 없앨 수 있지만, Express 호출과 모든 데이터 접근을 한 역할에 몰아주면 최소 권한이 무너진다. 자연어 SQL 에이전트의 역할은 읽기 전용 데이터·허용 카탈로그·쿼리 상한으로 좁힌다.

접속 감사도 기본값을 확인해야 한다. Express의 `DbConnect`는 CloudTrail data event이며, data event는 기본 Event history에 자동으로 나타나지 않는다. 연결 시도를 남기려면 해당 리소스 유형을 선택한 trail이나 CloudTrail Lake event data store가 필요하고 추가 비용이 발생할 수 있다.[4] “IAM으로 연결하니 접속 기록도 기본으로 완전하다”는 가정은 검증 없이 두면 안 된다.

## Data API와 표준 드라이버로 같은 엔드포인트에 접근한다

Express는 Query Editor v2뿐 아니라 Redshift Data API, SageMaker Unified Studio, AWS Quick, JDBC, ODBC, Python 드라이버와 DuckDB용 Redshift 확장에서 접근할 수 있다.[1][5] 자동화에는 연결을 유지하지 않아도 되는 Data API가 편하고, 기존 BI·SQL 클라이언트에는 PostgreSQL wire protocol 기반 드라이버가 자연스럽다.

다음은 Data API로 Iceberg 테이블 조회를 제출하는 **미실행 예시**다. 실제 계정에서는 리전, 데이터베이스·테이블 이름, IAM 정책을 우선 맞춰야 한다.

```bash
set -euo pipefail

REGION="ap-northeast-2"
SQL='SELECT * FROM awsdatacatalog.analytics.my_iceberg_table LIMIT 10'

STATEMENT_ID="$({
  aws redshift-data execute-statement \
    --region "$REGION" \
    --workgroup-name express-default \
    --database dev \
    --sql "$SQL" \
    --query Id \
    --output text
})"

aws redshift-data describe-statement \
  --region "$REGION" \
  --id "$STATEMENT_ID"
```

운영 코드는 `FINISHED`, `FAILED`, `ABORTED`, 제한 시간·취소·재시도 멱등성과 최종 결과 조회를 처리해야 한다. 쓰기를 허용한다면 요청 ID, 대상 스냅샷과 중복 방지 규칙도 둔다.

표준 클라이언트는 서비스 관리형 리전 엔드포인트에 IAM 단기 자격증명과 TLS 호스트 검증으로 연결한다.[5] 비공개 접근에는 PrivateLink를 쓰며 시간·데이터 처리 비용을 비용표에 넣는다.[3]

## 유휴 비용 0의 정확한 경계

AWS는 Express 엔드포인트가 유휴 상태일 때 비용이 없고 쿼리가 실행되는 동안만 비용을 낸다고 설명한다.[1][3] 하지만 이를 “잠깐 쿼리하면 사용한 몇 초만 과금”이라고 단순화하면 안 된다. Express 컴퓨트는 RPU-hour 단가를 초 단위로 계산하되 **60초 최소 과금**이 적용된다. 기본 용량은 서비스가 관리하는 고정 64 RPU이며, 최대 용량은 64~1,024 RPU 범위에서 8 RPU 단위로 설정할 수 있다. 최대값을 따로 설정하지 않으면 최대 512 RPU까지 확장할 수 있다.[6]

따라서 짧은 쿼리 하나의 비용을 생각할 때는 세 가지 시간을 구분해야 한다.

- 요청부터 query-ready까지의 준비 시간
- 실제 쿼리가 실행되는 시간
- 청구에 적용되는 최소 60초 구간

“약 2초”는 첫 번째 시간의 AWS 중앙값이며, 세 번째 과금에는 60초 최소값이 그대로 적용된다. 3초짜리 쿼리를 한 번 보냈다고 3초분 RPU만 청구된다고 가정해서는 안 된다. 반대로 쿼리가 없는 유휴 엔드포인트 자체에는 Express 컴퓨트 요금이 없다는 것이 공식 경계다.[2][3]

전체 비용 원장에는 Express 컴퓨트 외에도 다음 항목을 분리해 기록해야 한다.

| 비용 항목 | 확인할 값 |
|---|---|
| Express 컴퓨트 | 실행별 RPU 사용, 60초 최소, 최대 용량 설정 |
| 데이터 저장 | 일반 S3, S3 Tables, 생산자 RMS 저장 비용 |
| 메타데이터·권한 | Glue 요청·저장, Lake Formation 관련 사용량 |
| 네트워크 | 리전 간 전송, PrivateLink 시간·처리 비용, 결과 전송 |
| 감사·관측 | CloudWatch 로그·메트릭, CloudTrail data event |
| 실패·재시도 | 오류 쿼리, 에이전트 반복 호출, 취소 전 실행 시간 |

“유휴 비용 0”은 카탈로그·스토리지·네트워크·감사 리소스에는 적용되지 않는다. 비용 경보는 호출 주체, 쿼리 UUID, 카탈로그, 실행 시간, 스캔량과 실패율을 함께 본다.

## 일반 Redshift Serverless를 선택해야 하는 경우

Express는 기존 Serverless의 상위 호환판보다 빠른 SQL 진입점으로 정의된다. 공식 비교 문서는 Express의 지속 쓰기를 Iceberg write와 data sharing write로 한정한다. 임시 테이블로의 `COPY`와 S3로의 `UNLOAD`는 지원하지만, 영구 테이블로 `COPY`하거나 스트리밍 수집을 운영하려면 일반 Redshift Serverless 또는 프로비저닝 클러스터를 사용하라고 안내한다.[3]

다음 요구가 있으면 일반 Serverless나 프로비저닝 구성을 우선 검토해야 한다.

- Redshift 내부에 지속 스키마·테이블·뷰를 만들고 스냅샷·복구 지점을 관리한다.
- Kinesis·MSK 등에서 스트리밍 수집을 수행한다.
- 운영 데이터베이스로 federated query를 실행한다.
- stored procedure나 UDF를 생성한다.
- Enhanced VPC Routing이 필요하다.
- 고객 관리 KMS 키로 Redshift 컴퓨트 계층의 암호화를 통제한다.
- 기본 RPU 용량과 워크그룹·네임스페이스를 팀별로 분리해 관리한다.

Express는 고정 64 RPU 기본 용량과 AWS 소유 키를 사용한다. PrivateLink와 CloudWatch·SYS 관측은 제공하지만 일반 Serverless와 관리 표면은 다르다.[3]

## 독립 검증은 2초보다 결과·비용·권한을 함께 잰다

도입 실험은 작은 `SELECT 1`만 재고 끝내면 안 된다. 다음 네 종류의 데이터로 동일한 검증 묶음을 만들면 경계를 더 빨리 발견할 수 있다.

1. 작은 CSV와 JSON: 구문·스키마 오류, 잘못된 행 처리 확인
2. 파티션된 Parquet: 필터 푸시다운, 읽은 파일·바이트, 형 보존 확인
3. Iceberg와 S3 Tables: 스냅샷 일관성, 삭제 반영, 읽기와 쓰기 권한 분리 확인
4. RMS federated permissions: 생산자 grant와 IAM 매핑, 데이터 공유 실패 확인

요청, query-ready, 실행 시작·완료, 첫 결과와 전체 수신 시각을 따로 기록한다. 30회 이상 교차 실행해 p50·p95를 보고, 신규·유휴 뒤 요청과 연속 요청을 분리한다. “2초”는 첫 요청부터 query-ready까지 같은 구간끼리 비교한다.

성능 전에 NULL, timestamp, decimal, 중첩 JSON, Iceberg 삭제를 포함한 결과 해시를 비교하고 snapshot ID나 입력 객체 목록을 고정한다. 결과가 다르면 엔진 의미 차이부터 조사한다.

비용은 청구서 추정과 실제 Cost and Usage Report(CUR)를 대조한다. `SYS_SERVERLESS_USAGE`는 1분 구간별 사용량을 보존하며, 청구 추정은 대상 기간의 `charged_seconds`를 **먼저 합산**한 뒤 `SUM(charged_seconds) ÷ 3,600 × 대상 리전의 현재 RPU-hour 단가`로 계산한다. `charged_seconds`에는 서비스가 적용한 최소 과금이 이미 반영되므로 쿼리마다 다시 60초를 올림하지 않는다.[7] 동시 쿼리는 같은 Express 용량을 공유할 수 있어 쿼리별 실행 시간×RPU를 더하면 같은 RPU-second를 중복 집계할 수 있다. 따라서 비용의 권위 있는 원장은 집계한 `charged_seconds` 또는 CUR로 두고, 쿼리 ID는 호출 주체·SQL·실패·재시도를 해당 시간 구간에 귀속하는 용도로만 사용한다. `compute_seconds`와 `charged_seconds`는 기록 시점과 최소 과금 반영 여부가 달라 개별 1분 행에서 어긋날 수 있으므로 충분한 기간을 집계한다.[7] 60초 최소 과금, 최대 RPU 설정, 실패와 재시도, PrivateLink와 로그 비용도 함께 기록한다. 짧은 요청이 드문 워크로드와 작은 쿼리가 연속으로 들어오는 워크로드는 최소 과금의 효과가 다를 수 있으므로 호출 패턴도 재현해야 한다.

권한 테스트에는 성공 사례만 넣지 않는다. Glue 권한만 있고 S3 권한이 없는 역할, S3 Tables의 Lake Formation 권한이 없는 역할, Express 연결은 가능하지만 RMS 생산자 grant가 없는 역할을 만들어 모두 실패하는지 확인한다. 에이전트 역할로는 허용 카탈로그 밖 조회, 쓰기, 장시간 쿼리, 큰 결과 반환을 시도해 정책과 상한이 실제로 막는지도 본다. 거부 결과와 CloudTrail·SYS·CloudWatch 증거가 이어져야 운영 가능한 통제다.

## Express를 기본 진입점으로 삼을 조건

첫 단계는 한 리전에서 읽기 전용 역할과 작은 Glue 데이터베이스로 Express를 활성화하는 것이다. 일반 S3의 Parquet 한 테이블과 S3 Tables 또는 Iceberg 한 테이블을 등록하고 Query Editor v2로 이름·스키마·권한을 확인한다. 다음으로 Data API 하네스를 붙여 쿼리 ID, 상태, 결과, 지연, RPU 비용을 실행 원장에 남긴다.

두 번째 단계에서는 기존 BI나 애플리케이션을 IAM 기반 JDBC·ODBC로 연결하고 TLS 검증, 단기 자격증명 갱신, PrivateLink 필요 여부를 점검한다. 장기 암호를 설정 파일에 넣거나 일반 Serverless의 기존 사용자·암호 연결 문자열을 그대로 복사해서는 안 된다. CloudTrail data event와 SYS 모니터링도 함께 켜서 호출 주체와 쿼리를 역추적할 수 있어야 한다.

세 번째 단계에서 대표 쿼리를 기존 Athena, 일반 Redshift Serverless 또는 현재 분석 경로와 비교한다. 같은 입력 스냅샷과 결과 계약을 사용하고 서비스 실행 시간, 전체 지연, 실패율, RPU·인접 비용을 나눠 본다. 독립 측정 결과가 나오기 전에는 Express가 더 빠르거나 더 싸다고 결론내리지 않는다. AWS의 “약 2초”는 제품의 준비 시간 설명이며, 우리 워크로드의 성능 결과는 독립 측정으로 정한다.

간헐적인 읽기 SQL, Glue에 이미 등록된 S3·S3 Tables·Iceberg, IAM 기반 접속이 중심이고 워크그룹·VPC·기본 용량을 관리하는 시간이 더 큰 팀은 **Express를 pilot**할 이유가 있다.[1][2] 영구 Redshift 테이블, streaming ingestion, stored procedure·UDF, Enhanced VPC Routing, 고객 관리 KMS 키, 팀별 namespace 격리가 필요하면 **일반 Serverless 또는 provisioned를 채택**하고 Express는 기다린다.[3] Preview 표기가 없고 모든 Redshift Serverless 상용 리전에서 제공된다는 사실은 편의성의 출시 범위이지 모든 workload에서 성능·비용 우위를 뜻하지 않는다.[1]

비용식은 `월 총비용 = (기간 내 SUM(charged_seconds) ÷ 3,600) × 대상 리전의 현재 RPU-hour 단가 + S3/S3 Tables/RMS + Glue/Lake Formation + PrivateLink·전송 + CloudWatch·CloudTrail data event + 실패·재시도 + 운영 시간`으로 둔다.[6][7] 또는 컴퓨트 항을 CUR의 실제 청구액으로 대체한다. 정확한 리전 단가는 견적 시점의 공식 가격표에서 넣고 이 글에 없는 숫자를 보간하지 않는다. 쿼리별 `max(실행 시간, 60초)` 합산은 서비스가 반영한 floor를 다시 적용하고 동시 실행 용량을 중복 계산할 수 있으므로 사용하지 않는다. 유휴 컴퓨트 0은 첫 항만 0이 될 수 있다는 뜻이며 저장·catalog·network·audit 비용은 계속 남는다. 64 RPU 기본 용량과 60초 최소 과금 때문에 드문 3초 쿼리가 자동으로 저렴하다고 결론 내릴 수 없다.[6]

기본 진입점 승격은 최소 30일·대표 쿼리 30회 교차 실행 뒤 결정한다. 결과 해시 불일치 0건, 권한 거부 테스트 우회 0건, 신규·유휴 뒤 query-ready p95 5초 이하, end-to-end p95가 현재 경로 이하, 실패율 1% 미만, CUR로 대조한 쿼리당 전체 비용 중앙값이 현재 경로보다 10% 이상 낮음을 요구한다. 더 중요한 것은 60초 floor가 있는 간헐 workload와 연속 query workload를 별도 cohort로 평가하는 것이다. 한 cohort만 합격하면 그 workload만 Express로 라우팅하고 나머지는 기존 Serverless·Athena에 남긴다.

Express는 분석 엔진을 없앤 것이 아니라 사용자가 만들던 컴퓨트·네트워크 실행 단위를 관리형 리전 엔드포인트 뒤로 옮겼다. Glue·S3 Tables·Iceberg·RMS 진입점은 단순해졌지만 IAM·Lake Formation, 60초 최소 과금, 포맷 검증과 감사는 남는다. Preview 표기는 없고 상용 리전에 제공되지만 별도 GA 문구도 없다. 따라서 “약 2초”보다 workload별 결과·전체 지연·총비용 게이트로 선택해야 한다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/redshift-serverless-express-configuration/
[2] https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-express-configuration.html
[3] https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-express-differences.html
[4] https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-express-permissions.html
[5] https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-express-connecting.html
[6] https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-express-capacity-billing.html
[7] https://docs.aws.amazon.com/redshift/latest/dg/SYS_SERVERLESS_USAGE.html
