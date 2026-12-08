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

서비스가 숨기는 것은 주로 쿼리 실행 기반이다. Express에서는 VPC, 서브넷, IP 주소 범위, 보안 그룹, 기본 RPU 용량을 우선 만들지 않는다. 패치와 스케일링도 서비스가 맡고 Current track 버전으로 실행한다. 데이터 등록과 권한 준비는 관리자의 책임으로 남는다. 관리자는 계정·리전별로 한 번 Express를 활성화하고, 조회할 데이터를 카탈로그에 등록하며, 호출 주체와 데이터 소스에 필요한 IAM·Lake Formation·S3 권한을 부여해야 한다.[2]

데이터 흐름은 다음처럼 읽을 수 있다. 이때 Express 호출 권한과 실제 데이터 권한은 분리되며, 데이터 소스마다 Glue·S3·Lake Formation·생산자 측 권한 조합이 달라진다.[4]

1. Parquet·CSV·JSON·Apache Iceberg 데이터는 Amazon S3에 둔다.
2. S3 데이터와 Amazon S3 Tables를 AWS Glue Data Catalog에 등록한다.
3. Redshift Managed Storage(RMS)는 Redshift federated permissions로 등록한다.
4. 애플리케이션이나 분석 도구가 리전의 `express-default` 엔드포인트에 SQL을 보낸다.
5. Express가 같은 Redshift 쿼리 엔진과 SQL 방언으로 등록된 데이터를 제자리에서 읽는다.
6. 지속 쓰기가 필요하면 Iceberg 테이블 또는 data sharing write 경로를 사용한다.

여기서 “제자리 조회”는 Express 전용 저장소로 원본을 우선 적재하지 않는다는 뜻이다. S3 객체, S3 Tables, 생산자 측 RMS는 원래 위치에 남는다.[2] 그렇다고 스캔과 중간 실행 비용, 결과 전송, Glue·Lake Formation·S3 같은 인접 서비스 비용까지 사라지는 것은 아니다. 데이터 복사 절감과 전체 비용 변화는 각각 측정해야 한다.

## Glue Catalog가 공통 SQL 표면의 입구가 된다

Express가 직접 읽을 수 있는 중심 목록은 AWS Glue Data Catalog다. 일반 S3 데이터는 `awsdatacatalog` 아래의 데이터베이스와 테이블로 나타나고, S3 Tables는 `s3tablescatalog`에 연결된 테이블 버킷·네임스페이스·테이블 계층으로 보인다. RMS 데이터는 federated permissions로 등록된 카탈로그를 통해 접근한다. 연결 문서는 세 데이터 소스의 이름을 다음과 같이 구분한다.[5]

- Glue Data Catalog 테이블: `"awsdatacatalog"."database"."table"`
- Amazon S3 Tables: `"table-bucket@s3tablescatalog"."namespace"."table"`
- RMS federated permissions: `"database@catalog"."schema"."table"`

이 구분은 SQL 작성뿐 아니라 권한·장애 분석에도 중요하다. 같은 `SELECT`라도 Glue의 일반 S3 외부 테이블, S3 Tables의 Iceberg 테이블, 다른 Redshift 웨어하우스의 RMS 테이블은 승인 계층이 다르다. Express 접속 권한과 세 데이터 소스의 읽기 권한은 각각 승인해야 한다.

공식 범위에는 Apache Iceberg, Parquet, CSV, JSON과 Amazon S3 Tables가 명시돼 있다.[1][2] Parquet·CSV·JSON은 주로 Glue에 정의된 스키마로 읽는 개방형 파일 경로다. Iceberg는 스냅샷과 메타데이터를 가진 테이블 포맷이며 Express에서 읽기와 쓰기 경로가 있다. S3 Tables는 S3가 테이블 버킷을 관리하고 Glue 통합을 통해 분석 엔진에 노출하는 별도 관리 표면이다. 이들을 모두 “S3 파일”로 합치면 쓰기, 권한, 유지보수 계약을 놓치게 된다.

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

이 문장이 성공하려면 Express 활성화와 연결 권한뿐 아니라 Glue 메타데이터 읽기, 대상 S3 위치 읽기 권한이 모두 맞아야 한다. CSV라면 구분자·헤더·인용부호·잘못된 행 처리, JSON이라면 중첩 구조와 SerDe, Parquet라면 논리 형식과 스키마 진화, Iceberg라면 스냅샷과 삭제 파일 해석을 별도로 테스트해야 한다. 지원 목록의 포맷 이름은 파일별 스키마·인코딩·메타데이터 검증의 출발점이다.

## 권한은 ‘접속’과 ‘데이터’를 두 층으로 나눈다

Express의 모든 요청은 네이티브 Redshift 사용자 이름·암호가 아니라 IAM으로 인증한다. IAM 역할은 `IAMR:role-name`, IAM 사용자는 `IAM:user-name` 형태의 데이터베이스 사용자로 일대일 매핑된다. SAML이나 OIDC 연합도 최종적으로 IAM 역할을 가정하는 흐름이어야 한다. 세션 태그로 `RedshiftDbUser`를 바꾸는 방식은 지원하지 않는다.[4]

권한은 최소한 네 종류로 분리해 설계해야 한다.

1. 계정·리전에서 Express를 활성화할 권한
2. Data API나 JDBC·ODBC로 `express-default`에 연결할 권한
3. SYS 뷰를 모니터링하거나 Express 설정을 관리할 역할 연결
4. Glue·S3·S3 Tables·Lake Formation·RMS의 실제 데이터를 읽고 쓸 권한

예를 들어 Data API 호출에는 `redshift-data:ExecuteStatement`와 결과 조회 작업, `redshift-serverless:GetCredentials` 등이 필요하다. JDBC·ODBC·psql 연결에는 `GetCredentials`와 `DbConnect`가 필요하다. 그러나 이 권한들만 부여해도 데이터가 자동으로 열리지는 않는다. 일반 S3 외부 테이블은 Glue 조회 권한과 `s3:GetObject`, `s3:ListBucket`이 필요하며, Lake Formation에 등록된 위치는 해당 서비스의 `GetDataAccess`, `DESCRIBE`, `SELECT` 경계를 따른다. S3 Tables는 Glue 조회와 Lake Formation 접근을 요구한다. RMS는 생산자 웨어하우스에서 federated permission을 매핑된 IAM 주체에게 부여해야 한다.[4]

이 구조는 운영상 장점과 함정을 함께 만든다. 애플리케이션의 IAM 역할을 데이터베이스 주체와 연결해 장기 암호를 없앨 수 있지만, 하나의 광범위한 역할에 Express 호출과 모든 데이터 접근을 몰아주면 최소 권한이 무너진다. 에이전트가 자연어를 SQL로 바꾸는 경우에는 특히 실행 역할을 읽기 전용 데이터 범위, 허용된 카탈로그, 쿼리 시간·용량 상한으로 좁혀야 한다. 생성한 SQL을 신뢰하는 것과 IAM이 허용하는 피해 반경은 별개의 방어선이다.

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

이 예시는 제출과 상태 조회까지만 보여 준다. 운영 코드는 `FINISHED`, `FAILED`, `ABORTED`를 명시적으로 처리하고 제한 시간과 취소, 재시도 멱등성, 최종 `get-statement-result`를 구현해야 한다. 실패한 SQL을 맹목적으로 재시도하면 비용과 부하만 늘 수 있다. INSERT나 Iceberg write까지 허용한다면 요청 ID, 대상 스냅샷과 중복 방지 규칙도 따로 둬야 한다.

표준 클라이언트는 `express-default.express.<region>.redshift-serverless.amazonaws.com:5439` 형태의 서비스 관리형 리전 엔드포인트에 연결한다. IAM 방식으로 단기 자격증명을 얻고 TLS 호스트 이름 검증을 켜야 하며, 문서 예시는 JDBC의 `jdbc:redshift:iam://`과 `sslmode=verify-full`을 사용한다.[5] “네트워크 설정이 없다”는 발표 문구는 고객이 워크그룹용 VPC·서브넷을 만들지 않는다는 뜻이지, 네트워크 통제는 PrivateLink와 TLS 등 다른 관리 표면에 남는다. VPC에서 비공개로 접근해야 하면 AWS PrivateLink 인터페이스 엔드포인트를 사용하며, 이 인접 리소스의 시간·데이터 처리 비용도 비용표에 포함해야 한다.[3]

## 유휴 비용 0의 정확한 경계

AWS는 Express 엔드포인트가 유휴 상태일 때 비용이 없고 쿼리가 실행되는 동안만 비용을 낸다고 설명한다.[1][3] 하지만 이를 “잠깐 쿼리하면 사용한 몇 초만 과금”이라고 단순화하면 안 된다. Express 컴퓨트는 RPU-hour 단가를 초 단위로 계산하되 **60초 최소 과금**이 적용된다. 기본 용량은 서비스가 관리하는 고정 64 RPU이며, 최대 용량은 64~1,024 RPU 범위에서 8 RPU 단위로 설정할 수 있다. 최대값을 따로 설정하지 않으면 최대 512 RPU까지 확장할 수 있다.[3]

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

Express가 유휴 웨어하우스 컴퓨트를 없앨 수 있어도, 카탈로그·스토리지·네트워크·감사 리소스까지 “유휴 비용 0”으로 만드는 것은 아니다. 비용 경보도 월 총액만 보지 말고 호출 주체, 쿼리 UUID, 카탈로그, 실행 시간, 스캔량과 실패율을 함께 묶어야 원인을 찾을 수 있다.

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

Express는 고정 64 RPU 기본 용량을 서비스가 정하고, 고객 관리 키 대신 AWS 소유 키로 암호화한다. PrivateLink와 CloudWatch·SYS 관측은 제공하지만, 일반 Serverless와 관리 표면은 서로 다르다.[3] 그래서 선택 기준은 “Express가 신형인가”가 아니라 데이터가 어디에 있고 어떤 지속 객체와 네트워크·암호화 통제가 필요한가여야 한다.

## 독립 검증은 2초보다 결과·비용·권한을 함께 잰다

도입 실험은 작은 `SELECT 1`만 재고 끝내면 안 된다. 다음 네 종류의 데이터로 동일한 검증 묶음을 만들면 경계를 더 빨리 발견할 수 있다.

1. 작은 CSV와 JSON: 구문·스키마 오류, 잘못된 행 처리 확인
2. 파티션된 Parquet: 필터 푸시다운, 읽은 파일·바이트, 형 보존 확인
3. Iceberg와 S3 Tables: 스냅샷 일관성, 삭제 반영, 읽기와 쓰기 권한 분리 확인
4. RMS federated permissions: 생산자 grant와 IAM 매핑, 데이터 공유 실패 확인

각 쿼리는 요청 시각, query-ready 시각, 실행 시작·완료, 첫 결과와 전체 결과 수신 시각을 따로 기록한다. 최소 30회 이상 교차 순서로 실행하고 p50·p95를 본다. Express의 신규 또는 유휴 이후 요청과 연속 요청을 분리하고, 리전·데이터 스냅샷·파일 수·동시성·결과 행 수를 고정한다. “2초” 비교는 AWS가 정의한 첫 요청부터 query-ready까지와 같은 구간으로 맞추고, 전체 사용자 지연은 별도 지표로 둔다.

성능을 판정하기 전에 결과 동등성을 확인한다. 행 수와 집계값뿐 아니라 NULL, timestamp, decimal, 중첩 JSON, Iceberg 삭제가 있는 경계 데이터를 비교한다. 정렬을 정규화한 결과 해시를 만들고, 비교 중 데이터가 바뀌지 않도록 Iceberg snapshot ID나 입력 객체 목록을 고정한다. 결과가 다르면 빠른 쪽을 승자로 고르는 대신 스키마·포맷·권한·엔진 의미 차이를 우선 조사한다.

비용은 청구서 추정과 실제 Cost and Usage Report를 대조한다. 60초 최소 과금, 최대 RPU 설정, 동시에 실행된 쿼리, 실패와 재시도, PrivateLink와 로그 비용을 함께 기록한다. 짧은 요청이 드문 워크로드와 작은 쿼리가 연속으로 들어오는 워크로드는 최소 과금의 효과가 다를 수 있으므로 호출 패턴도 재현해야 한다.

권한 테스트에는 성공 사례만 넣지 않는다. Glue 권한만 있고 S3 권한이 없는 역할, S3 Tables의 Lake Formation 권한이 없는 역할, Express 연결은 가능하지만 RMS 생산자 grant가 없는 역할을 만들어 모두 실패하는지 확인한다. 에이전트 역할로는 허용 카탈로그 밖 조회, 쓰기, 장시간 쿼리, 큰 결과 반환을 시도해 정책과 상한이 실제로 막는지도 본다. 거부 결과와 CloudTrail·SYS·CloudWatch 증거가 이어져야 운영 가능한 통제다.

## 도입 순서: 분석 진입점을 줄이되 운영 계약은 줄이지 않는다

첫 단계는 한 리전에서 읽기 전용 역할과 작은 Glue 데이터베이스로 Express를 활성화하는 것이다. 일반 S3의 Parquet 한 테이블과 S3 Tables 또는 Iceberg 한 테이블을 등록하고 Query Editor v2로 이름·스키마·권한을 확인한다. 다음으로 Data API 하네스를 붙여 쿼리 ID, 상태, 결과, 지연, RPU 비용을 실행 원장에 남긴다.

두 번째 단계에서는 기존 BI나 애플리케이션을 IAM 기반 JDBC·ODBC로 연결하고 TLS 검증, 단기 자격증명 갱신, PrivateLink 필요 여부를 점검한다. 장기 암호를 설정 파일에 넣거나 일반 Serverless의 기존 사용자·암호 연결 문자열을 그대로 복사해서는 안 된다. CloudTrail data event와 SYS 모니터링도 함께 켜서 호출 주체와 쿼리를 역추적할 수 있어야 한다.

세 번째 단계에서 대표 쿼리를 기존 Athena, 일반 Redshift Serverless 또는 현재 분석 경로와 비교한다. 같은 입력 스냅샷과 결과 계약을 사용하고 서비스 실행 시간, 전체 지연, 실패율, RPU·인접 비용을 나눠 본다. 독립 측정 결과가 나오기 전에는 Express가 더 빠르거나 더 싸다고 결론내리지 않는다. AWS의 “약 2초”는 제품의 준비 시간 설명이며, 우리 워크로드의 성능 결과는 독립 측정으로 정한다.

Redshift Serverless Express의 핵심 변화는 웨어하우스라는 분석 엔진을 없앤 것이 아니라, **사용자가 우선 만들어야 했던 컴퓨트·네트워크 실행 단위를 서비스 관리형 리전 엔드포인트 뒤로 이동한 것**이다. Glue Data Catalog, S3 Tables, Iceberg·Parquet·CSV·JSON, RMS를 같은 Redshift SQL 표면에서 읽는 진입점은 단순해졌다. 반면 데이터 등록, IAM·Lake Formation·생산자 권한, 60초 최소 과금, 포맷 의미, 관측과 감사는 여전히 사용자의 운영 계약이다.

발표는 Preview로 표시되지 않았고 모든 Redshift Serverless 상용 리전 제공을 명시하지만, 별도 GA 문구는 없다. 유휴 엔드포인트 컴퓨트 비용은 없지만 쿼리에는 RPU와 60초 최소 과금이 적용되고 인접 서비스 비용도 남는다. 이 세 경계를 보존해야 “2초 만에 SQL”을 마케팅 문구가 아니라 검증 가능한 운영 선택지로 평가할 수 있다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/redshift-serverless-express-configuration/
[2] https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-express-configuration.html
[3] https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-express-differences.html
[4] https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-express-permissions.html
[5] https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-express-connecting.html
