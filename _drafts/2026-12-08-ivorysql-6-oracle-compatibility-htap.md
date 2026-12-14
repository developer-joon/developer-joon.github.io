---
title: 'IvorySQL 6.0 검증 설계: Oracle 호환성과 PostgreSQL 19 기반 HTAP'
date: 2026-12-08 01:35:00 +0900
categories: ["개발/데이터베이스"]
description: 'IvorySQL 6.0의 객체 타입, DBMS 패키지, ROWNUM, 온라인 인덱스와 DuckDB·Mooncake·Moonlink 경로를 마이그레이션 및 HTAP 도입 전 검증안으로 정리한다.'
featured_image: 'https://picsum.photos/seed/ivorysql-6-oracle-compatibility-htap/1600/900'
tags: [ivorysql, postgresql-19, oracle-migration, pl-isql, dbms-package, duckdb, mooncake, moonlink, htap]
---

![안개에 잠긴 붉은 바위 능선과 관목](https://picsum.photos/seed/ivorysql-6-oracle-compatibility-htap/1600/900)

IvorySQL 6.0은 PostgreSQL 19.0을 기반으로 객체 타입과 `REF`/`DEREF`, 여러 `DBMS_*` 패키지, `ROWNUM`, `CREATE INDEX ... ONLINE` 같은 Oracle 호환 기능을 넓혔다. 동시에 `ivy_duckdb`, `ivy_mooncake`, `ivy_moonlink`를 묶어 트랜잭션 테이블과 Apache Iceberg 열 저장 미러를 분석하는 경로도 제시했다.[1]

이 소식은 출처의 성격부터 구분해야 한다. PostgreSQL.org에 실렸지만 게시자는 **Highgo Software**이고, 분류는 PostgreSQL 프로젝트의 코어 릴리스와 구별되는 **Related Open Source** 공지다. PostgreSQL 19 코어에 Oracle 문법이나 Mooncake가 들어갔다는 뜻이 아니며, PostgreSQL 커뮤니티가 IvorySQL의 Oracle 완전 대체 가능성을 보증한 것도 아니다.[1] IvorySQL 6.0 공식 릴리스 노트는 48개 Oracle 호환 업데이트와 Apache-2.0 라이선스를 명시하지만, 특정 Oracle 애플리케이션의 이식 가능성은 워크로드별 검증으로 판정한다.[2]

아래 SQL과 절차는 공식 문서를 바탕으로 만든 **미실행 검증 제안**이다. 따라서 “호환됐다”, “무중단이었다”, “분석이 빨라졌다” 같은 결과 주장보다 채택 결정에 필요한 실행 항목과 증거를 정리한다.

## 판정의 출발점: 네 계약을 나눈다

IvorySQL 6.0을 검토할 때는 최소 네 개의 계약을 분리해야 한다.

1. **SQL 구문 계약:** 애플리케이션 SQL이 파싱되고 같은 결과를 내는가.
2. **PL/SQL·패키지 계약:** 패키지 상태, 예외, 트랜잭션, 권한과 부수 효과가 같은가.
3. **운영 계약:** 온라인 인덱스, 백업·복구, 복제, 장애 조치가 허용된 잠금·복구 목표 안에서 동작하는가.
4. **HTAP 계약:** OLTP 원본과 분석 미러 사이의 지연, 정합성, 장애 복구, 비용이 요구사항을 만족하는가.

앞의 두 항목만 통과해도 마이그레이션은 실패할 수 있다. 예를 들어 `ROWNUM` 쿼리가 같은 10행을 반환하더라도 정렬 순서가 다르면 사용자 화면의 페이지 경계가 달라진다. `DBMS_OUTPUT.PUT_LINE`이 실행되더라도 기존 운영 도구가 버퍼를 읽지 않으면 관측성은 퇴행한다. 반대로 Oracle 문법을 모두 제거한 뒤 PostgreSQL 모드만 쓸 계획이라면 Oracle 호환 기능 수보다 업스트림 PostgreSQL과의 운영 차이가 더 중요하다.

따라서 첫 PoC의 산출물은 “호환/비호환” 한 칸이 아니라 다음과 같은 원장이어야 한다.

| 영역 | 원본 Oracle 기준 | IvorySQL 6.0 결과 | 판정 근거 | 우회 비용 | 운영 위험 |
|---|---|---|---|---|---|
| 객체 타입 | 생성자·메서드·REF 사용 | 실행 결과와 오류 | 결과 집합·덤프/복원 로그 | SQL 재작성량 | 식별자·복원 |
| 패키지 | 공개 API·세션 상태 | 호출·예외·권한 | 회귀 테스트 | 래퍼 구현량 | 상태 누수 |
| ROWNUM | Top-N·페이지 처리 | 순서·행 수 | 이중 실행 비교 | 윈도 함수 전환 | 비결정성 |
| 인덱스 | DML 허용 범위 | 잠금·대기·실패 | 부하 로그 | 유지보수 창 | 장기 트랜잭션 |
| HTAP | 허용 신선도 | 복제 지연·정합성 | LSN·집계 대조 | 별도 파이프라인 | stale read |

## 객체 타입: 문법 통과보다 수명 주기를 보라

IvorySQL 6.0은 `CREATE TYPE ... AS OBJECT`, 속성값 생성자, 타입 본문, 멤버·정적 메서드, 객체 테이블, typed `REF`와 `DEREF`를 지원한다. 다만 공식 문서도 이를 **partial Oracle compatibility**라고 명시한다. `NOT FINAL` 같은 플래그를 저장한다고 해서 `UNDER` 상속과 완전한 타입 대체 의미론까지 지원한다는 뜻은 아니다.[3]

다음은 주문 담당자를 객체로 저장하는 최소 **미실행 검증안**이다.

```sql
SET ivorysql.compatible_mode = oracle;

CREATE TYPE owner_obj AS OBJECT (
    owner_id NUMBER(10),
    owner_name VARCHAR2(80),
    MEMBER FUNCTION label RETURN VARCHAR2
);
/

CREATE TYPE BODY owner_obj AS
    MEMBER FUNCTION label RETURN VARCHAR2 IS
    BEGIN
        RETURN TO_CHAR(self.owner_id) || ':' || self.owner_name;
    END label;
END;
/

CREATE TABLE migration_owner_objects OF owner_obj;
CREATE TABLE migration_owner_refs (
    order_id NUMBER(10) PRIMARY KEY,
    owner_ref REF owner_obj
);

INSERT INTO migration_owner_objects(owner_id, owner_name)
VALUES (101, 'Kim');

INSERT INTO migration_owner_refs(order_id, owner_ref)
SELECT 9001, REF(o)
FROM migration_owner_objects o
WHERE o.owner_id = 101;

SELECT r.order_id,
       (DEREF(r.owner_ref)).label() AS owner_label
FROM migration_owner_refs r;
```

여기서 확인할 것은 `101:Kim` 외에도 NULL 처리, 이름 해석, 오버로드 선택, 권한 검사, 예외 코드를 확인한다. Oracle 원본과 같은 NULL 처리, 이름 해석, 오버로드 선택, 권한 검사, 예외 코드가 나오는지 비교해야 한다. 이어서 `pg_dump`와 복원을 수행하고 `REF`가 여전히 올바른 객체를 가리키는지, 스키마 이름 변경과 타입 의존 객체 삭제가 어떻게 거부되는지도 봐야 한다. 공식 문서는 dump/restore가 참조에 사용되는 행 식별자를 보존한다고 설명하지만, 실제 운영 백업 옵션과 확장 버전 조합에서 이를 검증하는 책임은 도입 팀에 있다.[2][3]

마이그레이션 인벤토리는 객체 타입 이름만 세면 부족하다. 타입 본문, 생성자, MAP/ORDER 비교, 컬렉션, 상속, 객체 뷰, Java·OCI 드라이버 매핑까지 의존 그래프를 만들어야 한다. IvorySQL이 지원하지 않거나 의미가 다른 표면은 관계형 테이블과 명시적 외래 키로 바꿀지, 애플리케이션 DTO로 올릴지 결정한다. “구문이 있으니 유지”보다 장기적으로 PostgreSQL 생태계 도구가 이해할 수 있는 모델인지가 더 중요한 경우도 많다.

## DBMS 패키지: 이름이 같아도 API 범위가 같지는 않다

6.0 릴리스에는 `DBMS_LOCK`, `DBMS_OUTPUT`, `DBMS_RANDOM`, `DBMS_SCHEDULER`, `DBMS_SESSION.RESET_PACKAGE`, `DBMS_TRANSACTION`, `DBMS_UTILITY`와 여러 `UTL_*` 패키지가 포함된다.[2] 목록이 길어졌다는 사실과 Oracle의 동명 패키지 전체가 구현됐다는 주장은 다르다. 패키지별 프로시저·인자·반환 코드·권한·트랜잭션 효과를 호출 단위로 대조해야 한다.

예를 들어 다음 **미실행 검증안**은 세션 출력과 애플리케이션 잠금을 따로 확인한다.

```sql
SET ivorysql.compatible_mode = oracle;

CALL DBMS_OUTPUT.ENABLE(NULL);

DECLARE
    v_handle TEXT;
    v_result INTEGER;
BEGIN
    DBMS_LOCK.ALLOCATE_UNIQUE('MIGRATION:CLOSE_DAY', v_handle);
    v_result := DBMS_LOCK.REQUEST(
        v_handle,
        DBMS_LOCK.X_MODE,
        5
    );

    DBMS_OUTPUT.PUT_LINE('lock_result=' || TO_CHAR(v_result));

    IF v_result = DBMS_LOCK.SUCCESS THEN
        -- 실제 마감 로직 대신 fixture 갱신을 넣어 검증한다.
        v_result := DBMS_LOCK.RELEASE(v_handle);
        DBMS_OUTPUT.PUT_LINE('release_result=' || TO_CHAR(v_result));
    END IF;
END;
/

CALL DBMS_OUTPUT.GET_LINES(NULL::text[], 20);
```

이 테스트는 반드시 두 세션으로 확장해야 한다. 세션 A가 잠금을 잡은 동안 세션 B의 timeout과 반환 코드를 기록하고, 세션 A가 `COMMIT`, `ROLLBACK`, 연결 종료를 했을 때 잠금이 언제 해제되는지 확인한다. 결과가 Oracle 원본과 다르면 업무 중복 실행이나 교착 회피 로직이 바뀔 수 있다. `DBMS_OUTPUT`도 psql 화면에 자동으로 찍힐 것이라 가정하지 말고, 호출 클라이언트가 버퍼를 어떻게 읽는지 검증한다.

`DBMS_SCHEDULER`는 더 엄격하게 다뤄야 한다. 릴리스 노트는 자동 실행을 위해 `ivorysql_ora` preload, `ivorysql.scheduler = on`, 대상 데이터베이스 목록 설정이 필요하다고 설명한다.[2] 즉 배치 실행에는 패키지 DDL 이식과 preload·scheduler·대상 데이터베이스 설정이 함께 필요하다. 잡 정의, 프로그램·스케줄 참조, 시간대, 실패 재시도, 중복 실행 방지, 실행 이력 보존, 장애 조치 후 재개를 각각 테스트해야 한다. 첫 전환에서는 기존 외부 스케줄러를 유지한 채 `RUN_JOB` 같은 동기 경로부터 비교하고, 자동 실행은 별도 운영 변경으로 분리하는 편이 안전하다.

또한 `UTL_FILE`처럼 서버 파일시스템에 닿는 패키지는 기능 호환성보다 보안·배포 구조가 우선다. 관리형 환경이나 컨테이너에서는 Oracle 서버의 디렉터리 객체와 동일한 경로가 존재하지 않을 수 있다. 허용 디렉터리, 컨테이너 볼륨, 파일 소유권, 백업과 민감정보 유출 경계를 다시 설계해야 한다.

## ROWNUM: Top-N과 페이지네이션을 분리해 검증한다

`ROWNUM`은 Oracle 모드 쿼리에서 행 번호를 붙이거나 행 수를 제한하는 기능으로 추가됐다.[2] 단순 제한은 다음처럼 보인다.

```sql
-- 미실행 검증안
SELECT order_id, created_at, amount
FROM migration_orders
WHERE ROWNUM <= 10;
```

그러나 이것만으로 “최신 주문 10개”가 되지는 않는다. 정렬과 `ROWNUM` 평가의 위치가 중요하므로 Oracle 원본에서 서브쿼리를 쓰던 패턴을 그대로 시험해야 한다.

```sql
-- 미실행 검증안: 정렬된 결과에서 상위 10개를 선택
SELECT order_id, created_at, amount
FROM (
    SELECT order_id, created_at, amount
    FROM migration_orders
    ORDER BY created_at DESC, order_id DESC
)
WHERE ROWNUM <= 10;
```

검증 fixture에는 같은 `created_at`, NULL, 대량 동률, 삭제된 키, 병행 INSERT를 포함한다. 결과 행 집합뿐 아니라 순서까지 비교하고, 실행 계획과 인덱스 사용도 수집한다. 오래된 `ROWNUM` 기반 페이지네이션이 있다면 첫 페이지와 다음 페이지 사이에 행이 삽입될 때 중복·누락이 생기는지도 확인한다.

장기적으로는 표준적인 `FETCH FIRST`, `ROW_NUMBER() OVER (...)`, 키셋 페이지네이션으로 바꾸는 선택지도 함께 평가해야 한다. 호환 문법은 전환 초기의 변경량을 줄일 수 있지만, 비결정적 정렬이나 깊은 OFFSET의 비용을 고쳐 주지는 않는다. Oracle 원본의 우연한 실행 순서를 계약으로 간주해서도 안 된다.

## ONLINE 인덱스의 실제 잠금 경계

IvorySQL 문서에서 `CREATE INDEX ... ONLINE`은 동시 DML을 허용하는 PostgreSQL의 `CONCURRENTLY` 경로와 유사하며 두 키워드는 함께 쓸 수 없다. 임시 테이블과 파티션 테이블에서는 regular build로 자동 강등될 수 있다.[4] 따라서 문법이 성공했다는 사실만으로 온라인 방식이 실제 적용됐다고 판정하면 안 된다.

```sql
-- 미실행 검증안
CREATE INDEX idx_orders_customer_created
ON migration_orders (customer_id, created_at DESC)
ONLINE;

SELECT c.relname, i.indisready, i.indisvalid
FROM pg_index i
JOIN pg_class c ON c.oid = i.indexrelid
WHERE c.relname = 'idx_orders_customer_created';
```

부하 시험은 최소 세 트랙으로 나눈다.

- 세션 A에서 장기 트랜잭션과 반복 UPDATE를 발생시킨다.
- 세션 B에서 `CREATE INDEX ... ONLINE`을 실행하고 단계별 시간과 오류를 기록한다.
- 세션 C에서 읽기·쓰기 지연, 잠금 대기, dead tuple 증가와 인덱스 유효 상태를 관찰한다.

성공 경로만 보면 부족하다. 빌드 중 프로세스 종료, 디스크 부족, statement timeout을 주입한 뒤 invalid index가 남는지, 재실행과 정리 절차가 무엇인지 확인해야 한다. 파티션 부모에 `ONLINE`을 붙인 사례는 특히 regular build로 강등됐는지 잠금 관측으로 판별한다. 운영 문서에는 “ONLINE 사용”이 아니라 테이블 종류, 실제 동시 빌드 여부, 허용된 짧은 잠금, 실패 후 정리 명령을 기록해야 한다.[4]

`ALTER INDEX ... REBUILD ONLINE`과 `ALTER INDEX ... UNUSABLE`도 별도 시나리오다. unusable 상태에서는 플래너뿐 아니라 쓰기 유지 동작이 달라질 수 있으므로, Oracle의 유지보수 절차를 그대로 가져오기 전에 읽기·쓰기와 복구 순서를 검증한다. 인덱스 DDL을 실행할 권한과 감사 로그도 기존 DBA 역할 모델과 대조해야 한다.

## HTAP 경로: 세 컴포넌트의 책임을 섞지 않는다

IvorySQL 6.0의 분석 경로는 세 컴포넌트가 책임을 나눠 맡는다. 공식 문서를 기준으로 책임은 다음처럼 나뉜다.[5]

- `ivy_duckdb`: PostgreSQL 안에 DuckDB의 열 지향·벡터화 분석 실행 경로를 연결한다.
- `ivy_mooncake`: 트랜잭션 원본을 위한 Apache Iceberg 열 저장 미러와 SQL 관리 표면을 제공한다.
- `ivy_moonlink`: 커밋된 `INSERT`, `UPDATE`, `DELETE`를 논리 복제 기반으로 미러에 적용한다.

6.0 공지는 `ivy_duckdb`가 pg_duckdb 1.2.2와 DuckDB 2.0.1로, `ivy_mooncake`가 pg_mooncake 0.3으로, `ivy_moonlink`가 Moonlink 0.3으로 갱신됐다고 설명한다.[1][2] 이 버전 조합은 검증 기준선이지 성능 효과는 쿼리별 실행 계획과 측정값으로 정한다.

다음은 공식 quick start의 구조를 축약한 **미실행 HTAP 검증안**이다.

```sql
SET ivorysql.compatible_mode = oracle;
CREATE EXTENSION IF NOT EXISTS pg_mooncake CASCADE;

CREATE TABLE htap_order_source (
    order_id NUMBER(10,0) PRIMARY KEY,
    amount NUMBER(12,2),
    channel VARCHAR2(20)
);

INSERT INTO htap_order_source VALUES (1, 10.50, 'online');
INSERT INTO htap_order_source VALUES (2, 20.00, 'store');

CALL mooncake.create_table('htap_order_mirror', 'htap_order_source');

SELECT COUNT(*) AS rows, SUM(amount) AS total
FROM htap_order_mirror;

UPDATE htap_order_source
SET amount = 25.00
WHERE order_id = 2;

SELECT COUNT(*) AS rows, SUM(amount) AS total
FROM htap_order_mirror;
```

첫 집계는 2행과 30.50, 변경 반영 뒤에는 2행과 35.50을 기대하도록 assertion을 둔다. 하지만 즉시 두 번째 값을 읽지 못했다고 곧바로 데이터 손실로 판정해서는 안 된다. 이 경로는 논리 복제로 커밋 변경을 비동기 적용하므로, 서비스가 허용할 신선도 SLO와 대기·재시도 규칙을 우선 정해야 한다.[5]

분석 실행 경로도 계획으로 확인한다.

```sql
-- 미실행 검증안
SET duckdb.force_execution = off;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT channel, SUM(amount)
FROM htap_order_source
GROUP BY channel;

SET duckdb.force_execution = on;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT channel, SUM(amount)
FROM htap_order_source
GROUP BY channel;

RESET duckdb.force_execution;
```

비교표에는 결과 해시, 실행 계획, wall time, CPU, 공유 버퍼, 임시 파일, 메모리 최고점, 동시 OLTP p95/p99 지연을 함께 넣는다. DuckDB 쿼리만 빨라지고 같은 노드의 트랜잭션 지연이 악화되면 HTAP 목표를 달성했다고 보기 어렵다. 숫자형·시간대·NULL·문자 정렬·Oracle 호환 타입이 두 실행 경로에서 같은 결과를 내는지도 확인해야 한다.

## 신선도와 장애 복구를 숫자로 정의한다

“실시간”은 검증 가능한 수치로 바꿔야 한다. 예를 들어 `커밋 후 5초 안에 미러 반영 99.9%`처럼 SLO를 정하고 각 행에 원본 커밋 시각과 검증 키를 남긴다. 평상시뿐 아니라 다음 실패를 주입한다.

1. Moonlink worker 재시작
2. 논리 복제 슬롯 정체와 디스크 압박
3. 대량 UPDATE·DELETE와 스키마 변경
4. 네트워크 또는 객체 저장소 일시 장애
5. IvorySQL 비정상 종료 후 재기동
6. 미러 삭제·재생성과 Iceberg 복구

각 단계에서 원본 행 수·키별 체크섬·금액 합계와 미러 값을 비교하고, 복제 슬롯의 활성 상태와 LSN 진행, 미러의 커밋·flush 위치를 같은 타임라인에 기록한다. 읽기 서비스는 미러가 SLO를 넘겨 뒤처졌을 때 오래된 결과를 표시할지, 원본 PostgreSQL 경로로 폴백할지, 요청을 실패시킬지 명시해야 한다. 장애 정책에는 허용 지연과 stale 표시·폴백·실패 조건을 수치로 명시한다.

또한 Mooncake 미러를 다른 Iceberg 엔진이 읽는다면 카탈로그와 스냅샷 가시성도 검증한다. IvorySQL 안의 쿼리 성공이 외부 엔진의 동일 스냅샷 관측을 보장하지 않는다. 스키마 진화, 삭제 정보, 타임스탬프 정밀도, decimal 범위와 snapshot retention을 소비 엔진별로 비교해야 한다.

## 실제 마이그레이션은 세 번의 리허설로 나눈다

### 1차: 정적 인벤토리와 최소 fixture

Oracle 카탈로그에서 객체 타입, 패키지 API, 스케줄러 잡, `ROWNUM`, 온라인 인덱스 DDL, 비표준 함수와 데이터 사전을 추출한다. 빈도와 업무 중요도로 정렬하고, 각 기능에 정상·경계·실패 fixture를 만든다. 지원 목록에 있다는 이유로 `PASS`를 주지 않는다.

### 2차: 이중 실행과 운영 부하

동일한 비식별 fixture와 쿼리를 Oracle과 IvorySQL에서 실행해 결과·오류·트랜잭션 효과를 비교한다. 온라인 인덱스와 HTAP는 실제와 비슷한 동시성, 데이터 분포, 장기 트랜잭션을 재현한다. 성능 수치는 워밍업, 반복 횟수, 하드웨어, 캐시 상태와 함께 보존한다.

### 3차: 장애·백업·롤백 리허설

객체 타입과 `REF`를 포함한 백업을 새 클러스터에 복원하고, 패키지 상태와 잡 실행을 재검증한다. Moonlink 정체와 미러 재구축, 온라인 인덱스 중단을 주입한다. 마지막으로 컷오버 취소 시 Oracle로 돌아갈 데이터 동기화와 최대 허용 손실을 확인한다. 이 단계를 포함해야 PoC가 마이그레이션 증거로 기능한다.

## 채택 판단: 위험 예산 계산

IvorySQL 6.0은 Oracle 문법을 많이 가진 PostgreSQL 계열 DB와, 같은 플랫폼 안에서 OLTP·분석 경로를 가까이 두고 싶은 팀에 검토 가치가 있다. 특히 객체 타입, 패키지, `ROWNUM`, 온라인 인덱스가 초기 재작성량을 줄이고, DuckDB·Mooncake·Moonlink 조합이 별도 CDC 파이프라인의 일부를 단순화할 가능성은 있다.

그러나 제품 소개의 “Oracle compatible”을 **완전한 상용 Oracle 대체 보증**으로 읽어서는 안 된다. 공식 객체 타입 문서부터 부분 호환이라고 경계를 긋고 있으며, 패키지 표면과 운영 의미는 기능별로 다르다.[3] PostgreSQL.org 게시 위치도 PostgreSQL 코어의 승인이나 지원 약속으로 바뀌지 않는다.[1]

최종 결정표에는 라이선스만이 아니라 지원 주체, 보안 패치 공급, PostgreSQL 19 후속 minor 반영 속도, 확장 버전 결합, 백업 도구, 관측성, 인력 숙련도, 롤백 비용을 넣어야 한다. 그리고 결과는 “IvorySQL이 Oracle을 대체한다”가 아니라 “우리의 A·B·C 워크로드는 이 버전과 이 구성에서 이 검증을 통과했고, D·E는 재작성 또는 기존 Oracle 유지가 필요하다”처럼 범위를 고정해 기록해야 한다.

IvorySQL 6.0의 가장 현실적인 가치는 호환성 주장을 믿는 데 있지 않다. Oracle 의존성을 하나씩 시험 가능한 계약으로 바꾸고, PostgreSQL 기반 운영과 HTAP 구조를 같은 리허설에서 검토할 수 있다는 데 있다. 마이그레이션 성공 여부는 기능 개수보다 그 계약 원장을 얼마나 엄격하게 채우느냐에 달려 있다.

## Sources

[1] https://www.postgresql.org/about/news/ivorysql-60-released-based-on-postgresql-190-with-new-oracle-compatibility-features-and-real-time-query-analytics-3464/
[2] https://docs.ivorysql.org/en/ivorysql-doc/v6.0/v6.0/release_notes
[3] https://docs.ivorysql.org/en/ivorysql-doc/v6.0/oracle_compatibility/compat_create_type_as_object
[4] https://docs.ivorysql.org/en/ivorysql-doc/v6.0/oracle_compatibility/compat_create_index_online
[5] https://docs.ivorysql.org/en/ivorysql-doc/v6.0/realtime_query
