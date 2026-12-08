---
title: 'Athena가 DuckDB를 품었다: 로컬 SQL에서 수십 TB 서버리스 쿼리까지'
date: 2026-12-08 00:55:00 +0900
categories: ["개발/데이터베이스"]
description: 'Athena powered by DuckDB 프리뷰의 로컬 확장, 분산 실행, Arrow·ADBC 결과 경로와 Iceberg v3 지원을 살피고 공정한 전환 검증안을 제안한다.'
featured_image: 'https://picsum.photos/seed/athena-duckdb-serverless-preview/1600/900'
tags: [amazon-athena, duckdb, serverless-sql, apache-arrow, adbc, apache-iceberg, aws-glue, data-engineering]
---

![노란 돌벽의 초록 문과 흰 창문](https://picsum.photos/seed/athena-duckdb-serverless-preview/1600/900)

로컬 노트북에서 DuckDB로 SQL을 다듬다가 데이터가 커지면 별도의 분산 엔진 문법과 배포 파이프라인으로 옮기는 일이 흔하다. AWS가 2026년 12월 1일 공개한 **Amazon Athena powered by DuckDB**는 이 경계를 줄이려는 프리뷰다. DuckDB SQL을 Athena의 완전관리형 서버리스 컴퓨트에서 실행하고, 큰 쿼리는 여러 워커로 분산하며, 로컬 DuckDB에서는 Athena 확장을 통해 같은 카탈로그를 붙일 수 있다. Apache Arrow 스트리밍과 ADBC 드라이버, Apache Iceberg v3 읽기·쓰기 경로도 함께 추가됐다.[1]

하지만 발표 제목의 “powered by DuckDB”를 “로컬 DuckDB 바이너리를 그대로 클라우드에 올린다”거나 “기존 Athena가 즉시 교체됐다”로 읽으면 곤란하다. 이 기능은 **프리뷰**이며, DuckDB 엔진으로 설정한 Athena 워크그룹에서 동작한다. Athena가 쿼리 복잡도와 데이터 크기에 따라 서버리스 워커를 프로비저닝하고, 필요할 때 한 쿼리의 작업을 여러 워커에 나눈다. 데이터와 메타데이터는 Amazon S3와 AWS Glue Data Catalog에 남는다.[2]

또 하나의 경계는 성능 수치다. AWS는 대규모 데이터셋에서 Athena engine version 3보다 쿼리가 **최대 2배 빠르고 비용은 최대 50% 낮다**고 발표했다.[1] 이는 AWS가 제시한 공급자 결과이며, 적용 범위는 AWS가 측정한 조건에 한정되며, 쿼리·테이블·리전별 재현 검증이 필요하다. 이 글에서는 실제 AWS 계정으로 벤치마크를 실행하지 않았다. 따라서 아래 SQL과 비교 절차는 재현 가능한 **검증 제안**이고, 속도·비용 개선을 실측 결과처럼 표현하지 않는다.

## 엔진과 함께 바뀐 개발 경로

기존 Athena engine version 3은 Trino 계열 SQL 엔진이다. 새 프리뷰는 DuckDB SQL 방언을 쓰는 별도 엔진 경로다. 사용자는 새 DuckDB 워크그룹을 만들거나 기존 워크그룹의 분석 엔진을 바꿀 수 있고, 콘솔·AWS CLI·SDK·SageMaker Unified Studio·JDBC·ODBC·ADBC·로컬 DuckDB 확장에서 쿼리를 보낼 수 있다.[1][2]

핵심 흐름은 다음 네 단계로 정리할 수 있다.

1. 노트북이나 개발 장비의 DuckDB에서 작은 Parquet 샘플과 로컬 파일로 SQL을 작성한다.
2. Athena 확장으로 DuckDB 엔진 워크그룹을 `ATTACH`한다.
3. AWS Glue Data Catalog의 원격 테이블을 참조하는 부분은 Athena에서 실행하고 결과를 로컬 세션으로 스트리밍한다.
4. 데이터가 커져도 SQL을 다른 애플리케이션으로 옮기기보다 Athena의 서버리스·분산 실행 경로로 보낸다.

여기서 “같은 SQL”은 실무 목표이며, 호환 범위는 엔진별 검증으로 확정한다. Athena 문서는 DuckDB SQL 방언을 계약으로 삼지만, 관리형 Athena가 허용하는 확장·파일 접근·함수 범위는 로컬 DuckDB보다 좁을 수 있다.[2] 반대로 Athena 워크그룹에 연결된 Glue 카탈로그, IAM 권한, 결과 저장 방식은 로컬 프로세스에 없는 클라우드 상태다. 따라서 로컬 테스트 통과와 원격 실행 통과를 별도 단계로 두어야 한다.

이 구조의 장점은 실행 위치를 SQL 작성 도구와 분리한다는 데 있다. 분석가는 익숙한 DuckDB CLI나 노트북을 유지할 수 있고, 플랫폼 팀은 원격 실행을 Athena 워크그룹·IAM·CloudWatch의 운영 단위로 관리할 수 있다. 다만 로컬과 원격이 한 세션에 보인다고 해서 비용과 실패 영역은 실행 위치별로 독립적으로 남는다. 로컬 조인은 노트북의 CPU·메모리를 쓰고, Athena 테이블을 읽는 쿼리는 AWS 비용·권한·네트워크·서비스 제한을 따른다.

## Athena 확장으로 로컬과 원격을 연결하는 방식

공식 확장은 DuckDB의 `ATTACH` 구문으로 Athena 워크그룹을 카탈로그처럼 연결한다. AWS 문서의 빠른 시작은 AWS 전용 확장 저장소를 등록하고 `athena` 확장을 설치한 뒤, 자격증명 체인을 사용하는 secret과 DuckDB 워크그룹을 지정한다.[3]

다음은 도쿄 리전을 전제로 문서 예시를 안전하게 축약한 **미실행 구성안**이다. 실제 적용 전 DuckDB 호환 버전, 확장 배포 경로, IAM 정책과 워크그룹 이름을 조직 환경에서 확인해야 한다.

```sql
CREATE EXTENSION REPOSITORY aws.amazon.com;
INSTALL athena FROM aws.amazon.com;
LOAD athena FROM aws.amazon.com;

CREATE SECRET athena_creds (
    TYPE aws,
    PROVIDER credential_chain,
    REGION 'ap-northeast-1',
    REFRESH 'auto'
);

ATTACH 'arn:aws:athena' AS ath (
    TYPE athena,
    Region 'ap-northeast-1',
    WorkGroup 'duckdb-preview',
    Secret 'athena_creds'
);

SELECT event_date, count(*) AS events
FROM ath.analytics.events
WHERE event_date >= DATE '2026-12-01'
GROUP BY ALL
ORDER BY event_date;
```

이 예시에서 장기 액세스 키를 SQL에 넣지 않고 `credential_chain`을 쓴 점이 중요하다. 최소 권한을 완성하려면 실행 주체에 워크그룹과 Glue Catalog, 대상 S3 데이터, 쿼리 결과 경로 권한을 따로 설계해야 한다. 확장은 DuckDB 엔진이 아닌 워크그룹을 `ATTACH`할 때 거부하며, Athena가 수용하는 연산 범위도 별도 확인 대상이다.[3]

원격 푸시다운의 경계도 관찰해야 한다. 원격 테이블만 읽는 필터·집계는 Athena 쪽에서 처리해 결과 크기를 줄이는 편이 유리하다. 반면 원격의 큰 원본을 로컬 CSV와 곧바로 조인하면, 계획에 따라 많은 중간 결과가 노트북으로 이동할 수 있다. “쿼리가 실행됐다”만 보지 말고 Athena 실행 이력, 스캔·컴퓨트 사용량, 반환 바이트, 로컬 메모리 최고점과 전체 시간을 함께 수집해야 한다.

로컬 개발에서 원격 확장으로 넘어갈 때는 SQL을 세 층으로 나누면 문제를 찾기 쉽다.

- **순수 변환 층:** 작은 fixture에서 로컬 DuckDB로 검증할 수 있는 필터, 형 변환, 집계
- **원격 스캔 층:** Glue Catalog와 S3의 실제 파티션·파일을 읽는 부분
- **경계 층:** 원격 결과를 Arrow로 받아 로컬 파일이나 데이터프레임과 합치는 부분

이렇게 나누면 결과 불일치가 SQL 의미 차이인지, 카탈로그·권한 문제인지, 결과 전송·클라이언트 문제인지 구분할 수 있다. 프로덕션 전환에서는 대표 쿼리마다 로컬 fixture 기대값과 원격 전체 데이터 불변 조건을 모두 두는 편이 안전하다.

## Arrow와 ADBC는 결과를 받는 경로를 바꾼다

전통적인 Athena `GetQueryResults`는 결과를 최대 1,000행씩 페이지로 반환하고 모든 값을 문자열로 표현한다. `INTEGER`, `DECIMAL`, `DATE`도 클라이언트에서 다시 파싱해야 한다. 새 `GetQueryResultStream`은 결과 전체를 하나의 Apache Arrow IPC 스트림으로 반환하며, 스키마와 하나 이상의 레코드 배치, 스트림 종료 마커를 포함한다. 각 열은 네이티브 형을 유지한다.[4]

이 차이는 데이터 과학 도구나 에이전트가 큰 결과를 받을 때 중요하다. 행마다 JSON 문자열을 역직렬화하고 숫자·날짜를 다시 해석하는 대신 열 지향 배치를 소비할 수 있기 때문이다. Athena ADBC 드라이버도 `GetQueryResultStream` 또는 `GetQueryResults`를 사용해 ADBC 호환 도구에 결과를 전달한다.[4] 다만 “Arrow이므로 언제나 zero-copy”라고 확대해서는 안 된다. Athena 서비스, 네트워크, 드라이버, PyArrow·pandas 같은 소비 계층 사이에서 실제 복사와 변환이 어디서 일어나는지는 클라이언트 구현과 호출 방식에 따라 달라진다.

스트림 사용에는 운영 조건도 있다. 공식 문서상 `GetQueryResultStream`은 Athena 관리형 쿼리 결과를 사용하는 워크그룹에서 쓸 수 있다. 고객 관리 S3 버킷에 결과를 저장하면 `GetQueryResults`를 사용해야 한다. 두 API의 IAM 권한도 `athena:GetQueryResultStream`과 `athena:GetQueryResults`로 분리되어 있다.[4]

또한 스트림 연결이 레코드 배치 사이에서 오류 없이 끊길 수 있다. 소비자는 end-of-stream 마커 또는 `Content-Length`와 수신 바이트를 대조해야 한다. 중단됐다면 `Range`로 이어받을 수 있지만, 단순히 “예외가 없었다”는 이유로 완전한 결과라고 판단하면 안 된다.[4] 에이전트가 자동으로 결과를 요약하는 시스템이라면 특히 다음 항목을 실행 기록에 남겨야 한다.

- 쿼리 실행 ID와 최종 `SUCCEEDED` 상태
- 예상 `Content-Length`, 실제 수신 바이트와 종료 마커 확인
- Arrow 스키마와 Athena 형 메타데이터
- 레코드 배치 수, 총 행 수, NULL 수
- 재시도·Range 재개 횟수와 중복 제거 기준

`BOOLEAN`, `UUID`, `JSON`, 128비트 정수 같은 일부 형은 Arrow canonical extension type으로 온다. 리더가 해당 확장 형을 이해하지 못하면 불리언이 0/1로 보이거나 UUID·큰 정수가 원시 바이트로 보일 수 있다.[4] 그래서 문자열 API 대비 처리량만 비교하지 말고 형 보존과 하위 도구 호환성을 테스트해야 한다.

## Iceberg v3 지원에서 확인할 것

Athena powered by DuckDB는 Glue Data Catalog를 통해 Apache Iceberg v3 테이블과 Amazon S3 Tables를 쿼리할 수 있다. AWS 릴리스 노트는 v3 범위에 deletion vectors, `VARIANT` 데이터 형, row lineage, 기본 열 값, 나노초 타임스탬프를 포함한다.[5] 이는 서로 다른 분석 도구가 같은 Iceberg 데이터를 보는 환경에서 의미가 크다. 엔진 전환을 위해 테이블을 별도 포맷으로 복제하지 않고, 카탈로그와 S3의 기존 데이터를 유지하는 방향이기 때문이다.

그러나 “Iceberg v3 지원”은 사양의 모든 읽기·쓰기·관리 절차를 지원한다는 뜻이 아니다. 프리뷰 제한 문서에는 Iceberg branch·tag 읽기, incremental·changelog read, Iceberg view, 일부 메타데이터 열과 통계 파일, geography 열, 여러 인자를 받는 partition transform 등이 지원되지 않는다고 적혀 있다. 쓰기 쪽에서도 copy-on-write, branch·tag 쓰기, `INSERT OVERWRITE`, 일부 암호화·파일 형식, 중첩 `VARIANT` 값이 제한된다. snapshot expiry, orphan-file 제거, manifest·data-file 재작성 같은 유지보수 프로시저도 지원 목록 밖이다.[6]

따라서 마이그레이션 판정은 단순한 `SELECT count(*)`로 끝내면 안 된다. 최소한 다음을 표본 테이블마다 확인해야 한다.

1. 테이블 format version과 실제 data/delete file 형식을 수집한다.
2. equality delete·position delete·deletion vector가 반영된 현재 스냅샷의 행 수를 기존 엔진과 대조한다.
3. `VARIANT`, default value, row lineage, 나노초 timestamp가 포함된 경계값을 비교한다.
4. snapshot ID와 기준 시각을 고정해 동시 쓰기 때문에 결과가 달라지는 일을 막는다.
5. 운영 중인 compaction·snapshot expiry·orphan cleanup은 지원되는 다른 엔진이나 관리 경로에 남긴다.
6. 읽기 성공과 쓰기·유지보수 지원을 별도 체크리스트로 승인한다.

특히 두 엔진이 같은 Glue Catalog를 본다는 점은 단계적 전환에 도움이 되지만, 동시에 한쪽의 쓰기가 다른 쪽의 읽기 결과를 바꿀 수 있다는 뜻이기도 하다. 비교 실행마다 snapshot ID 또는 데이터 동결 구간을 기록하지 않으면 엔진 차이와 데이터 변경을 구분할 수 없다.

## 프리뷰에서 드러나는 운영 경계

2026년 12월 8일 확인 기준 프리뷰 리전은 미국 동부 버지니아 북부, 미국 동부 오하이오, 미국 서부 오리건, 유럽 아일랜드, 아시아 태평양 도쿄의 다섯 곳이다.[1] 서울 리전은 목록에 없다. 한국 팀이 도쿄를 사용하면 데이터 레지던시, S3 리전 일치, 네트워크 지연, 리전 간 전송 비용과 장애 격리를 별도로 검토해야 한다. 기능이 도쿄에 있다는 사실만으로 서울의 기존 버킷과 동일한 운영 조건이 되는 것은 아니다.

프리뷰 제한은 전환 순서에도 영향을 준다. DuckDB 워크그룹은 외부 데이터 소스에 대한 federated query, 외부 함수 기반 UDF와 ML inference, Delta Lake·Hudi·ORC 테이블, materialized view, query result reuse와 prepared statement 등을 지원하지 않는다. Cross-Region S3 읽기도 지원되지 않는다.[6] Lake Formation에 S3 위치가 등록된 테이블은 권한이 전체 테이블 수준이어도 프리뷰 DuckDB 엔진에서 문장이 실패한다.[6]

비용 통제도 기존 설정을 그대로 복사하면 위험하다. DuckDB 엔진의 meter는 스캔 바이트가 아니라 쿼리가 소비한 **DPU-hour**이고, 밀리초 단위로 계산하되 쿼리당 100ms가 최소 청구 시간이다.[7] `BytesScannedCutoffPerQuery`는 받아들여지지만 DuckDB 워크그룹에서 강제되지 않는다. AWS는 작업 상한을 두려면 DPU limit과 CloudWatch alarm을 사용하라고 안내한다.[6][8] 즉 “스캔 바이트 상한이 설정돼 있으니 폭주 쿼리가 자동 차단된다”는 전제가 깨질 수 있다. 프리뷰 워크그룹을 기존 프로덕션 워크그룹과 분리하고, IAM·예산·동시성·알람을 새 엔진 기준으로 다시 검토해야 한다.

여기서 워크그룹의 `min-dpu-count`는 Athena가 쿼리에 선택할 수 있는 컴퓨트 범위의 하한이지 “최소 청구 DPU 수”가 아니다. 최소 **요금 시간**은 별도로 100ms이며, `min-dpu-count`를 4로 정했다고 모든 쿼리가 무조건 4 DPU 전체를 청구받는다고 해석하면 안 된다. 실제 과금 사용량은 쿼리 완료 뒤 `GetQueryExecution`의 `Statistics.DpuConsumedInMillis`로 확인한다. 같은 응답의 `DpuCount`는 실행 중 동시 사용 DPU의 최고값이지 누적 사용량이므로 비용식에 대신 넣지 않는다.[8]

CLI와 SDK 버전도 체크해야 한다. 2026년 12월 1일 이전 버전은 `StartQueryExecution`의 단일 쿼리 엔진 override와 `GetQueryResultStream` 읽기를 지원하지 않는다. 기존 워크그룹을 유지한 채 쿼리별로 엔진을 바꾸거나 Arrow 스트림을 받으려면 클라이언트 업그레이드가 선행돼야 한다.[1]

## 최대 2배·50% 절감을 검증하는 비교 설계

공정하게 비교하려면 엔진 이름 외의 변수를 일정하게 유지해야 한다. 아래는 팀이 직접 수행할 검증안이다.

| 항목 | 고정하거나 기록할 값 |
|---|---|
| 데이터 | 같은 S3 객체, 같은 Glue 테이블, 같은 Iceberg snapshot ID |
| 쿼리 | 의미가 같은 SQL, 동일 필터·출력 열·정렬, 결과 해시 |
| 실행 | 리전, 워크그룹, 동시성, 재시도, warm-up 횟수, 실행 시간대 |
| 결과 경로 | `GetQueryResults` 또는 Arrow stream, 반환 행·바이트, 클라이언트 변환 시간 |
| 비용 | Athena가 보고한 실제 사용량과 청구 단위, S3·전송·클라이언트 비용 |
| 성능 | 서비스 실행 시간, 첫 배치 시간, 전체 수신 시간, p50·p95 |

쿼리군은 작은 메타데이터 조회, 선택도가 높은 필터, 대형 스캔 집계, 큰 조인, window 함수, Iceberg delete가 있는 읽기처럼 계획 특성이 다른 항목으로 구성한다. 한두 번의 최선값 대신 각 쿼리를 여러 번 교차 순서로 실행하고 중앙값과 꼬리 지연을 본다. 실패와 재시도도 비용에 포함한다. 결과는 행 수뿐 아니라 정렬을 정규화한 내용 해시, NULL·경계값과 주요 집계로 동등성을 확인한다.

비용 비교에서는 “최대 50%”를 곧바로 청구서 절감으로 쓰지 않는다. 스캔·컴퓨트 과금, 결과 저장과 전송, 도쿄 리전 데이터 배치 비용, 클라이언트 처리 시간, 재작성·운영 비용을 분리해 기록해야 한다. SQL 방언 차이로 쿼리를 크게 다시 썼다면 엔진 비교와 쿼리 최적화 효과도 분리한다.

성공 기준은 우선 정한다. 예를 들어 결과 불일치 0건, p95 지연이 기준선 이하, 쿼리당 총비용이 기준선 이하, 미지원 기능 0건, Arrow 스트림 완전성 검사 통과 같은 게이트를 둘 수 있다. 실제 임계값은 조직의 SLO와 예산에 맞춰야 한다. 공급자 발표 수치를 그대로 합격선으로 쓰면 재현 검증이 아니라 발표 재확인이 된다.

## DuckDB 워크그룹을 어디까지 승격할 것인가

첫 단계는 기존 Athena engine version 3 워크그룹을 유지한 채 별도의 프리뷰 DuckDB 워크그룹을 만드는 것이다. 대표 읽기 전용 쿼리를 복제하고, SQL 차이·권한·카탈로그·결과 형을 기록한다. 다음으로 로컬 DuckDB 확장을 붙여 작은 fixture와 원격 전체 데이터의 결과를 대조한다. Arrow·ADBC 경로는 문자열 페이지 API와 별도의 소비자 호환성 테스트를 수행한다.

Iceberg v3는 읽기, 쓰기, 유지보수를 각각 승인해야 한다. 프리뷰에서 지원하지 않는 compaction이나 snapshot 관리는 기존 엔진·Spark·관리 서비스에 남기고 소유권을 명시한다. 도쿄 리전을 택한다면 S3와 카탈로그의 리전 배치, 암호화, 전송 비용과 장애 시 복귀 경로를 우선 정한다.

마지막으로 쿼리별로 전환한다. 기능 플래그나 워크그룹 라우팅으로 트래픽 일부만 보내고, 실행 ID·결과 해시·지연·비용·실패율을 비교한다. 이상이 생기면 같은 Glue Catalog를 보는 engine version 3 경로로 되돌릴 수 있도록 SQL과 권한 변경을 가역적으로 유지한다. 프리뷰를 GA처럼 전사 기본값으로 승격하거나, 공급자 최대치를 예산 계획의 확정 절감률로 넣어서는 안 된다.

결정은 workload별로 갈린다. 로컬 DuckDB에서 작성한 읽기 중심 SQL을 수십 TB S3·Glue 데이터로 확장하고, 다섯 preview 리전과 미지원 기능을 수용할 수 있다면 **pilot** 대상이다.[1][6] query result reuse, prepared statement, federated query, UDF·ML inference, Cross-Region S3, Lake Formation 등록 위치가 필수라면 **대기**하거나 engine version 3을 유지한다.[6] 지금 **채택**할 수 있는 범위는 별도 preview 워크그룹과 읽기 canary까지이며 전사 기본 엔진 교체는 아니다.

비용은 서버리스 편의성과 workload 성능을 분리한다. AWS의 최대 2배·최대 50%는 공급자 결과다.[1] DuckDB 컴퓨트 비용은 `DpuConsumedInMillis ÷ 3,600,000 × 대상 리전의 현재 DPU-hour 단가`로 계산한다.[7][8] AWS 가격 페이지의 **$0.35/DPU-hour는 미국 동부(오하이오)를 확인한 예시 단가**이지 모든 리전의 고정 단가가 아니다. 도쿄 등 실제 실행 리전은 견적 시점의 공식 현재 가격을 다시 넣어야 한다.[7] 쿼리 총비용 원장에는 이 컴퓨트 비용에 S3 GET·LIST·PUT·저장, Glue Catalog, 고객 관리 키를 쓰는 KMS, CloudWatch 메트릭·알람, 결과 저장·전송, 리전 간 전송, 실패·취소·재시도를 인접 항목으로 더한다.[7][8] 서버를 준비하지 않는 편의가 특정 조인·스캔에서 더 빠르거나 더 싸다는 증거는 아니다.

승격 게이트는 대표 쿼리군을 최소 30회 교차 실행해 결과 해시 불일치 0건, Arrow 종료·수신 바이트 검증 100%, 실패율 1% 미만, p95 전체 지연이 engine version 3 기준 이하, 쿼리당 전체 비용 중앙값이 기준선보다 15% 이상 낮음, 미지원 기능 호출 0건으로 잡을 수 있다. 마지막 두 임계값은 조직 SLO에 맞게 바꾸되 사전에 고정한다. 두 주 연속 통과한 쿼리만 라우팅하고, 하나라도 실패하면 해당 쿼리는 engine version 3으로 되돌린다. GA 상태, 서울 지원, 가격 계약이 확인되기 전에는 production 기본 워크그룹으로 승격하지 않는다.

Athena powered by DuckDB의 의미는 DuckDB가 단일 노트북을 넘어섰다는 한 문장보다 구체적이다. 로컬 SQL 작성 경험, Athena의 서버리스 분산 실행, Arrow·ADBC의 열 지향 결과 전달, Iceberg v3의 공유 테이블을 하나의 개발 경로로 잇겠다는 제안이다. 동시에 현재 상태는 다섯 리전의 프리뷰이고, 기능·권한·비용 통제·테이블 유지보수에 분명한 공백이 있다. 기대할 부분은 크지만, 결론은 공급자 최대치가 아니라 고정된 데이터와 쿼리에서 얻은 팀의 측정값으로 내려야 한다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/amazon-athena-now-powered-by-duckdb/
[2] https://docs.aws.amazon.com/athena/latest/ug/use-duckdb.html
[3] https://docs.aws.amazon.com/athena/latest/ug/connect-with-duckdb-extension.html
[4] https://docs.aws.amazon.com/athena/latest/ug/duckdb-query-results-read.html
[5] https://docs.aws.amazon.com/athena/latest/ug/release-notes.html
[6] https://docs.aws.amazon.com/athena/latest/ug/duckdb-considerations-limitations.html
[7] https://aws.amazon.com/athena/pricing/
[8] https://docs.aws.amazon.com/athena/latest/ug/duckdb-usage-and-costs.html
