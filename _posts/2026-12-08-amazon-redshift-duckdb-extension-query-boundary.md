---
title: "DuckDB에서 Redshift를 부를 때 생기는 경계: SQL 푸시다운·권한·재실행을 검증하라"
date: 2026-12-08 07:35:00 +09:00
categories: ["개발/데이터베이스"]
description: "Amazon Redshift extension for DuckDB를 로컬 query bridge로 보고, Redshift SQL 경계·IAM 권한·결과 전송·트랜잭션·실패 후 재실행 위험을 정리한다."
featured_image: "https://picsum.photos/seed/amazon-redshift-duckdb-extension-query-boundary/1600/900"
tags: ["Amazon Redshift", "DuckDB", "SQL", "IAM", "Transaction", "Apache 2.0"]
---

![흰 컵의 검은 액체 위로 나무 막대에서 꿀이 떨어진다](https://picsum.photos/seed/amazon-redshift-duckdb-extension-query-boundary/1600/900)

Amazon Redshift extension for DuckDB는 로컬 DuckDB 세션에서 Redshift SQL을 실행하고 결과를 DuckDB relation으로 돌려준다. Redshift provisioned cluster, Serverless workgroup, Serverless Express를 대상으로 삼을 수 있고, 반환된 결과는 로컬 CSV·Parquet·DuckDB table과 조인할 수 있다. Redshift가 읽을 수 있는 데이터에서 원격 연산을 수행한 뒤 결과만 가져오는 구조다.[1]

이 기능은 DuckDB 안에 Redshift 실행 경계를 추가한다. `redshift_query`에 넘긴 문자열은 **Redshift SQL**이며 DuckDB는 번역하지 않는다. Redshift에서 실행할 filter·aggregation과 로컬에서 수행할 join을 사용자가 직접 나눈다. 이 extension은 Athena의 관리형 DuckDB engine이나 Redshift Serverless Express의 시작 경험과 구별되는, 로컬 client와 원격 warehouse 사이의 SQL·identity·result·transaction bridge다.

## 로컬 workflow를 유지하되 엔진 동등성을 가정하지 않는다

공식 발표의 핵심은 데이터 분석가와 개발자가 익숙한 DuckDB workflow를 유지하면서, 로컬 장비보다 큰 query를 Redshift compute로 보낼 수 있다는 점이다. Redshift Managed Storage, Amazon S3 Tables, supported catalog를 통해 노출된 S3 data를 Redshift가 제자리에서 읽고, 결과를 DuckDB가 local data와 결합한다.[1]

`ATTACH`로 만든 handle은 원격 SQL을 보내는 연결점이다. `SELECT * FROM rs.schema.table` 같은 DuckDB catalog 참조는 거부된다. database·schema·table 목록도 `SHOW DATABASES`, `SHOW SCHEMAS`, `SHOW TABLES`를 Redshift SQL로 `redshift_query`에 보내 확인해야 한다. 각 호출은 하나의 Redshift statement와 하나의 result set만 다룬다.[2]

따라서 query plan에는 두 구역이 선명해야 한다.

- 원격 구역: Redshift SQL semantics, Redshift optimizer, warehouse 권한과 compute
- 로컬 구역: 반환 relation, DuckDB operator, local file, local memory·disk

두 엔진에 같은 이름의 function이나 type이 있어도 semantics가 같다고 가정하면 안 된다. 날짜, interval, floating-point, timezone, `SUPER`, unsupported geospatial type의 mapping을 확인해야 한다. SQL review에서도 문자열 안쪽은 Redshift dialect, 바깥쪽은 DuckDB dialect로 따로 lint해야 한다.

## `redshift_query`는 명시적 query boundary다

extension이 추가하는 핵심 table function은 다음 형태다.

```sql
redshift_query(handle VARCHAR, sql VARCHAR [, params := LIST(VARCHAR)])
```

SQL 문자열은 작성한 그대로 Redshift에서 실행된다. 값은 `$1`, `$2` 형식으로 binding할 수 있고 extension은 값을 SQL text에 붙이지 않는다. 모든 parameter는 문자열이므로 Redshift가 type을 추론하지 못하면 SQL 안에서 `::date`처럼 cast해야 한다. `NULL` parameter element와 `?` marker는 지원하지 않는다.[2]

다음은 문서의 동작을 설명하기 위한 예시 형태이며 이 글에서 실제 endpoint에 실행하지 않았다.

```sql
SELECT *
FROM redshift_query(
  'rs',
  'SELECT customer_id, sum(net_paid) AS total
     FROM sales
    WHERE sale_date >= $1::date
    GROUP BY customer_id',
  params := ['2026-12-01']
);
```

여기서 aggregation은 Redshift가 수행한다. 바깥 DuckDB query에서 `WHERE`나 `LIMIT`를 추가하면 Redshift가 이미 row를 보낸 뒤 로컬에서 적용될 수 있다. network로 넘어오는 결과를 줄이려면 filter, projection, aggregation을 안쪽 Redshift SQL에 넣어야 한다.

identifier나 SQL fragment는 parameter binding 대상에서 제외된다. table 이름, sort expression, dynamic predicate를 외부 입력으로 받는다면 allowlist에서 고르고 안전한 식별자 quoting 규칙을 적용해야 한다. one-statement 제한에도 DDL·DML 실행과 SQL injection 위험이 남는다.

## 데이터가 “움직이지 않는다”는 표현은 부정확하다

extension은 source table 전체 export 대신 query result를 Redshift에서 DuckDB process로 stream한다. result가 수백만 row라면 원본보다 작더라도 network, client memory, local disk, 민감정보 노출이 커질 수 있다.

문서에 따르면 row는 batch로 streaming되고 최대 네 batch를 미리 가져오며 fetch buffer는 대략 16 MiB다. extension은 읽은 결과를 자동 보관하지 않는다. 재사용하려면 `CREATE TABLE ... AS`로 local DuckDB table에 저장하거나 `COPY ... TO`로 Parquet를 써야 한다.[2]

결과 전송 budget을 다음처럼 설계할 수 있다.

1. 원격 SQL에 필요한 column만 projection한다.
2. filter와 aggregation을 Redshift 안에서 수행한다.
3. 예상 row count와 byte를 query review에 기록한다.
4. 민감 column이 local endpoint에 내려와도 되는지 분류한다.
5. local file로 materialize할 경우 경로·암호화·retention을 정한다.
6. 같은 result를 여러 번 쓰면 한 번 저장하되 freshness와 삭제 정책을 둔다.

큰 table을 병렬로 가져올 때는 겹치지 않는 key range를 각 DuckDB connection에서 읽을 수 있다. 그러나 cluster/workgroup concurrency보다 많은 read를 보내면 대기만 늘 수 있고, global `ORDER BY`나 전체 `LIMIT`은 독립 range로 나눌 수 없다. 이 방법도 실제 workload에서 측정 전 성능 개선으로 단정해서는 안 된다.

## handle 권한은 Redshift grant가 결정한다

보안 경계에서 가장 중요한 사실은 handle 자체를 read-only로 만들 수 없다는 점이다. SQL은 handle의 Redshift database user가 가진 모든 권한으로 실행된다. read-only workload는 Redshift grant에서 `SELECT`만 허용해야 한다. extension은 자체 권한을 더하지 않지만, DuckDB process가 접근할 수 있는 credential·profile·secret으로 여러 target을 attach할 수 있다.[3]

권한은 두 층으로 나뉜다.

- AWS IAM: cluster/workgroup 접속과 임시 database credential 획득
- Redshift database grants: schema·table·view·DDL·DML 권한

IAM role의 접속 권한과 database 내부 권한은 모두 필요하다. database user에게 `SELECT`가 있어도 IAM authentication과 network path가 없으면 연결할 수 없다. workload별 dedicated IAM identity와 대응하는 database user를 만들고 필요한 schema·view에만 grant해야 한다.

untrusted SQL을 실행해야 한다면 별도 DuckDB process로 격리하고, 그 process에는 허용된 credential과 handle만 노출해야 한다. 같은 process 안의 다른 SQL은 process가 접근 가능한 secret, default credential chain, profile, 기존 handle과 log를 사용할 수 있기 때문이다. `enable_external_access=false`는 새 attach를 막지만 이미 열린 handle을 닫지 않는다.[3]

## credential을 SQL에 넣지 않는다

extension은 IAM authentication만 지원하며 database password나 database user name 방식은 지원하지 않는다. default credential chain, named profile, DuckDB AWS secret 같은 경로를 사용할 수 있다. TLS는 항상 사용하고 server certificate verification을 끄는 option은 없다.[3]

`COPY`, `UNLOAD`, `CREATE USER ... PASSWORD` 같은 statement에 access key나 password를 text로 넣으면 Redshift와 log에 남을 수 있다. 가능한 경우 `IAM_ROLE`을 사용하고 Express에서는 문서가 안내한 `IAM_ROLE 'SESSION'` 경로를 검토한다. temporary DuckDB secret은 memory에 남지만 `PERSISTENT` secret은 disk에 쓰이므로 저장 directory 권한도 통제해야 한다.

error message에는 endpoint host, Region, account, syntax error 근처 문자열이 포함될 수 있다. query 실패 내용을 ticket이나 chat에 붙이기 전 secret과 tenant 식별자를 검사해야 한다. extension과 bundled driver가 쓰이는 directory도 다른 user가 수정할 수 없게 해야 한다. shared writable extension directory나 driver path는 process가 load하는 binary를 바꿀 수 있는 supply-chain 경계다.

## 결과 권한은 source 권한과 별개로 다시 생긴다

Redshift의 `SELECT` grant는 원본 읽기를 허용한다. local endpoint의 영구 저장에는 별도 승인이 필요하다. warehouse의 row/column policy, Lake Formation grant, KMS, audit가 원본 접근을 통제하더라도, 반환 row를 local Parquet에 쓰는 순간 local filesystem 권한과 retention이 새로운 control plane이 된다.

특히 S3 Tables나 auto-mounted catalog를 조회할 때는 Redshift와 Lake Formation 권한이 함께 필요하다. extension은 그 권한을 우회하지 않는다. 그러나 query가 성공해 결과가 local로 내려오면 이후 사용은 DuckDB process와 file policy가 맡는다. 민감 dataset에는 export 허용 여부, 최대 row, masking view, local materialization 금지, 결과 TTL을 별도 정책으로 둬야 한다.

감사 로그도 양쪽을 연결해야 한다. Redshift query ID와 database user, DuckDB process identity, local output path, row count, query digest를 correlation record로 남기면 “누가 어떤 원본을 읽었는가”와 “어디에 결과를 만들었는가”를 이어 볼 수 있다. SQL 원문 전체에는 literal이 포함될 수 있으므로 digest와 redacted template를 함께 쓰는 편이 안전하다.

## autocommit과 두 개의 transaction 세계

기본적으로 Redshift session은 autocommit이고 각 statement가 독립 commit된다. 여러 statement를 묶으려면 같은 handle과 같은 DuckDB connection에서 `BEGIN`, 작업 statement, `COMMIT`을 각각 `redshift_query`로 보내야 한다. session state와 temporary table도 그 handle·connection pair에 남는다.[2]

반면 DuckDB transaction은 Redshift 작업을 rollback할 수 없다. 그래서 extension은 기본적으로 명시적 DuckDB transaction 안의 `redshift_query`를 거부한다. 설정으로 허용할 수 있어도 DuckDB `ROLLBACK`이 Redshift의 commit을 되돌리지 않는다는 경계는 변하지 않는다.

이를 모르고 다음과 같은 기대를 하면 안 된다.

- local table insert와 Redshift DML이 하나의 atomic transaction이다.
- DuckDB에서 오류가 나면 앞선 Redshift write도 자동 rollback된다.
- connection이 끊겼으니 Redshift statement는 실행되지 않았다.
- script를 다시 돌리면 안전하게 처음부터 재시작된다.

분산 transaction coordinator가 없으므로 local·remote 양쪽을 바꾸는 workflow는 saga나 idempotent job으로 설계해야 한다. operation ID를 target table에 기록하고, 같은 ID의 효과가 있는지 확인한 뒤 재실행하는 방식이 필요하다.

## 실패한 write는 재실행 전에 효과를 확인한다

문서는 write가 실행된 뒤 connection loss나 DuckDB type conversion 오류가 발생하면 호출이 실패해도 Redshift 효과는 이미 commit됐을 수 있다고 경고한다.[2] extension은 connection loss 뒤 statement를 자동 replay하지 않는다. 이는 안전한 기본값이지만 사용자가 무조건 재실행하면 duplicate insert나 반복 DDL이 생길 수 있다.

write runbook에는 세 상태가 필요하다.

- `not_started`: Redshift query ID와 target effect가 없음
- `committed`: operation ID 또는 target row로 효과 확인
- `unknown`: client는 실패했지만 server effect를 아직 확인하지 못함

`unknown`을 곧바로 `failed`로 바꾸지 않는다. 별도 connection으로 Redshift system view와 target table을 조회하고 operation ID, affected key, audit row를 확인한다. 확인 query도 최소 권한의 read path로 수행한다. effect가 없다면 재실행하고, 이미 있으면 성공으로 reconcile하며, 부분 효과가 가능하면 보상 transaction을 실행한다.

각 호출은 one statement이므로 여러 단계 write를 하나의 Redshift transaction으로 묶을 때 script가 중간 오류에서 즉시 멈추도록 해야 한다. DuckDB shell을 사용한다면 문서가 안내한 `-bail` 같은 fail-fast 동작을 검토한다. connection이 끊겨 session이 새로 만들어진 뒤 다음 statement가 autocommit되면 앞 transaction과 무관한 반쪽 실행이 될 수 있다.

## 취소는 DuckDB에서 끝나지 않는다

DuckDB에서 Ctrl-C를 눌러도 Redshift statement는 완료될 때까지 계속 실행될 수 있다. DuckDB 쪽 cancellation과 기본 statement timeout이 없기 때문이다.[2] 장기 query를 운영하려면 실행 전에 Redshift backend PID를 확보하고, 별도 connection에서 `pg_cancel_backend`를 호출할 수 있는 절차가 필요하다. Redshift의 `statement_timeout`을 session에 설정하는 방법도 검토한다.

여기서 cancellation 권한도 별도다. 아무 analyst가 다른 session을 취소할 수 있게 하면 가용성 문제가 생긴다. query owner, on-call, service role별로 취소 권한과 audit를 정해야 한다. Ctrl-C 뒤 local client가 멈춘 것처럼 보여도 원격 compute와 비용이 계속될 수 있으므로 Redshift query 상태를 read-back해야 한다.

중단 이후에는 result 일부가 local operator에 전달됐는지, local file이 생성됐는지, write statement가 commit됐는지 따로 확인해야 한다. query cancel 성공은 local artifact 정리나 remote DML rollback을 자동 보장하지 않는다.

## 설치·플랫폼·지원 경계

AWS의 GitHub repository는 이 extension이 DuckDB Foundation이나 DuckDB Labs가 유지하는 구성요소가 아니라 AWS의 별도 project라고 명시한다. Apache License 2.0이며 official Redshift ODBC driver를 포함한다. 현재 published build는 DuckDB v2.0.1의 `linux_amd64`, `linux_arm64`, `osx_arm64`, `osx_amd64`, `windows_amd64`를 대상으로 한다.[4]

지원 플랫폼은 DuckDB-WASM, musl Linux, Windows ARM64을 제외한다. Region도 `aws` partition의 문서화된 목록으로 한정되며 China, GovCloud, isolated, European Sovereign Cloud partition은 제외된다.[3] 발표문의 “all commercial Regions where Redshift is available”는 이 partition 경계 안에서 해석한다.

extension version과 DuckDB version을 lockfile이나 environment manifest에 pin하고, release를 올릴 때 type mapping, credential source, driver file, SQL semantics를 회귀 테스트해야 한다. 설치 문서는 extension repository 등록, release 갱신, bundled driver와 target attach 절차를 별도 운영 계약으로 다룬다.[5] extension repository registration과 signing key가 저장되는 위치, install directory 권한도 artifact provenance에 포함한다.

## Athena powered by DuckDB와 Express 글을 반복하지 않는다

이 기능의 실행 주체는 local DuckDB process다. Athena powered by DuckDB는 관리형 query service에서 DuckDB engine을 고르는 별도 기능이다. Redshift Serverless Express는 extension이 attach할 수 있는 target 중 하나이며, “약 2초 query-ready” 같은 Express startup 관측은 extension end-to-end latency와 구별해야 한다.

R36에서 측정해야 할 값은 다른 종류다. 대표 fixture를 `로컬 DuckDB 단독`, `extension으로 원격 집계 후 결과 수신`, `기존 export 후 로컬 처리` 세 경로로 같은 결과 hash까지 맞춰 비교한다.

- Redshift 원격 실행 시간과 result streaming 시간
- transfer row·byte와 local materialization 시간
- local join의 memory·spill
- credential 획득과 attach 지연
- cancellation과 timeout의 실제 종료 시간
- write failure 뒤 unknown 상태 비율과 reconcile 시간

성능은 end-to-end p50/p95, Redshift 실행 시간, 전송 byte, local peak memory·spill로 판정한다. 편의성은 설치·grant·attach, query 이식, 실패 복구 시간을 비교한다. 롤백은 기존 export/query 재선택, local artifact 삭제, 임시 grant 회수까지 연습한다.

공식 자료는 extension 별도 단가나 총비용을 제시하지 않는다. 월 증분비용은 `Redshift compute + result 전송·network + local compute·storage + 운영시간×인건비 - 폐기한 export pipeline 비용`으로 계산하고 실제 계정·리전 요율을 넣는다. 이 글에서는 측정하지 않았다. 대표 query p95, 전송 budget, 월 증분비용과 복구 시간이 승인 한도 안이면 **도입**한다. 읽기 pilot에서 미달하거나 write의 `unknown` 효과를 정해진 시간 안에 판정하지 못하면 **대기**한다.

## 도입 gate

production 분석 workflow에 넣기 전 다음 조건을 확인하는 편이 안전하다.

- DuckDB와 extension version, platform, partition이 지원 범위에 있다.
- Redshift SQL과 DuckDB SQL의 경계를 review할 수 있다.
- filter·aggregation이 원격 SQL에 있어 transfer budget을 만족한다.
- handle의 database user가 workload별 최소 grant만 가진다.
- value는 `$n` parameter로 binding하고 identifier는 allowlist로 제한한다.
- local result 저장의 암호화·권한·retention 정책이 있다.
- DuckDB transaction이 Redshift를 rollback하지 못함을 runbook에 적는다.
- write마다 operation ID와 effect 확인 절차가 있다.
- client 실패 후 자동 재실행하지 않고 `unknown` 상태를 reconcile한다.
- 장기 query의 Redshift timeout·별도-session cancel 절차가 있다.
- extension·driver directory와 credential store를 다른 user가 수정할 수 없다.
- query ID와 local output을 하나의 audit record로 연결한다.

Amazon Redshift extension for DuckDB의 장점은 로컬 분석 workflow를 버리지 않고 큰 원격 dataset에 Redshift compute를 적용하는 데 있다. 그 장점은 engine 통합이 아니라 명시적 경계에서 나온다. 어느 SQL이 Redshift에서 실행되고, 어떤 결과가 network를 건너며, 누가 write할 수 있고, 실패한 statement를 언제 재실행해도 되는지 분명히 해야 한다. 이 경계를 운영 계약으로 만들 때 extension은 편리한 connector를 넘어 예측 가능한 분석 도구가 된다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/amazon-redshift-duckdb-extension/
[2] https://docs.aws.amazon.com/redshift/latest/mgmt/duckdb-redshift-querying.html
[3] https://docs.aws.amazon.com/redshift/latest/mgmt/duckdb-redshift-security.html
[4] https://github.com/aws/duckdb-redshift
[5] https://docs.aws.amazon.com/redshift/latest/mgmt/duckdb-redshift-extension.html
