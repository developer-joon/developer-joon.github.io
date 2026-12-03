---
title: '새 AWS Amplify는 AWS판 Supabase인가: PostgreSQL·Better Auth·PostgREST 통합의 편의성과 잠금 비용'
date: 2026-12-04 04:40:00 +0900
categories: ["클라우드"]
description: '통합 배포의 속도 대신 코드 롤백과 DB 마이그레이션의 비대칭, RLS 우회 권한, 인증 이식성, pause 실패 경로를 비용으로 평가한다.'
featured_image: 'https://picsum.photos/seed/aws-amplify-gen3-postgres-auth-data-api-lock-in/1600/900'
tags: [aws-amplify, postgresql-17, better-auth, postgrest, rls, migration, pitr, cloud-architecture]
---

![유리 천장이 있는 흰색 원형 실내](https://picsum.photos/seed/aws-amplify-gen3-postgres-auth-data-api-lock-in/1600/900)

2026년 11월 30일 AWS가 다시 소개한 Amplify는 웹 호스팅, PostgreSQL, 인증, 자동 생성 Data API를 한 서비스에서 제공한다. AWS는 지원 프레임워크 앱을 1분 안에 공개 URL로 배포할 수 있다고 설명한다. 프리뷰가 아닌 즉시 사용 가능한 서비스로, 미국 동부 두 곳·미국 서부 오리건·유럽 세 곳·아시아 태평양 뭄바이·시드니·도쿄 등 9개 리전에서 시작했다.[1]

구성 요소만 보면 “AWS판 Supabase”가 떠오른다. 이 글은 기능표를 나열하기보다 새 Amplify가 운영 모델을 어떻게 바꾸는지 따진다. PostgreSQL 17·managed Better Auth·PostgREST 호환 API라는 익숙한 이름이 이식성을 보장하지는 않는다. 잠금 비용은 배포 순서, 권한 우회, 계정 이전, 복구, 네트워크와 암호화 경계에서 드러난다.

> **검증 범위:** 이 글은 2026년 12월 4일 공개 AWS 문서를 바탕으로 한 아키텍처 검토다. 아래 전환·장애·롤백 절차는 **미실행 제안**이며 실제 AWS 계정에서 수행한 결과가 아니다. 수치와 명령 동작은 도입 시점의 리전·플랜·CLI 문서로 다시 확인해야 한다.

## 한 endpoint 뒤의 세 데이터 평면

Amplify backend는 database, auth, Data API 세 부분을 한 endpoint 뒤에 둔다. 환경 안의 각 backend branch는 독립된 PostgreSQL 17 데이터베이스, 인증 사용자, schema, publishable key, URL을 가진다. `preview`, `staging`, `production` 사이에 스키마는 migration으로 재현되지만 행과 사용자는 자동 복사되지 않는다. 로컬 backend 역시 PostgreSQL 17과 auth, Data API를 함께 띄우지만 배포할 때 로컬 행이나 사용자를 복제하지 않는다.[2]

요청 흐름을 역할별로 풀면 구조가 더 선명해진다.

```text
브라우저 / 모바일
  └─ public backend URL + publishable key
       ├─ token 없음 ───────────────> anon
       └─ Better Auth user token ──> authenticated
                                      │
                                      ▼
                              PostgREST-compatible Data API
                                      │ grants + RLS
                                      ▼
                                  PostgreSQL 17

신뢰된 서버 / CI / 운영 도구
  └─ AWS credentials + SigV4 ──────> service_role
                                      │ RLS 우회
                                      ▼
                                  모든 행 접근
```

브라우저는 공개되어도 되는 backend URL과 publishable key로 접속한다. 로그인 전 요청은 `anon`, 사용자 token이 붙은 요청은 `authenticated` PostgreSQL role로 실행되고, grant와 RLS가 허용한 행만 돌려받는다. 신뢰된 서버는 AWS 자격증명으로 요청을 서명해 `service_role`이 될 수 있다. Data API는 PostgreSQL 스키마에서 생성되며 PostgREST query syntax와 호환된다.[2]

“PostgreSQL 17”에도 관리형 경계가 있다. `psql`, Drizzle, Prisma 같은 PostgreSQL client를 사용할 수 있지만 database login은 superuser가 아니다. `create role`과 `alter system`은 허용되지 않고, `auth`, `amplify`, `extensions`, `storage`, `realtime` 등 예약 schema를 바꿀 수 없다. Data API timeout도 role별로 `anon` 3초, `authenticated` 8초, `service_role` 120초다. 다만 배포된 backend가 60초 안에 응답하지 않으면 504를 반환하므로 120초짜리 `service_role` query의 결과를 끝까지 받을 수 있다는 뜻은 아니다. 로컬과 배포 환경의 문자열 collation도 달라 정렬·keyset pagination test에 명시적인 collation이 필요할 수 있다.[3]

팀이 원하는 것이 “PostgreSQL protocol과 SQL 생태계”인지, “superuser와 server parameter까지 통제하는 서버”인지 먼저 구분해야 한다. 후자라면 호환된다는 표현만으로는 부족하다.

## PostgREST 호환은 API 이식성의 출발점일 뿐이다

Data API는 `public` schema의 table과 function을 HTTPS로 노출한다. browser와 mobile은 publishable key를, 로그인한 사용자는 같은 key와 bearer token을 사용한다. server는 publishable key로 사용자와 같은 제한을 적용하거나 SigV4로 모든 행에 접근할 수 있다. 경로는 일반적인 PostgREST 관습과 가깝지만, API URL·key 발급·AWS IAM 서명·오류 의미·retry 정책까지 표준화된 것은 아니다.[4]

따라서 “PostgREST compatible이니 endpoint만 바꾸면 된다”는 계획은 낙관적이다. 이식성을 원한다면 filter·embed·RPC 중 실제 사용한 query contract를 고정하고, Better Auth subject를 domain identity로 바꾸는 adapter를 둔다. SigV4와 `amplifygen3:Connect`는 server interface 뒤에 숨기고, `PGRST*`, `WRITE_CONFLICT`, 429·503·504는 domain error로 번역한다. Amplify SDK object와 provider error를 feature code가 직접 쓰면 SQL이 표준이어도 이동 비용은 높아진다.

## RLS를 켰다는 사실보다 우회 경로를 세어야 한다

공개 URL과 publishable key는 비밀이 아니다. table에 접근하려면 먼저 `anon` 또는 `authenticated`에 operation grant가 있어야 하고, 그다음 RLS policy가 행을 제한한다. 새 `public` table은 기본적으로 RLS가 켜져 있지만 migration에서 명시적으로 `enable row level security`를 선언하는 편이 안전하다. policy가 없을 때 select는 빈 배열, update와 delete는 0행, insert는 409로 보일 수 있어 “데이터가 없다”와 “정책이 없다”를 혼동하기 쉽다.[5]

기본 설정에서는 누구나 가입할 수 있으므로 `authenticated`는 승인된 사내 사용자 집합이 아니다. `owner_id = (select auth.uid())`, `WITH CHECK`, owner index가 필요하며 email을 믿으면 `email_verified`도 확인한다. view는 `security_invoker`로 만들고, `security definer` function은 빈 `search_path`와 완전한 schema 이름을 써야 한다. `using (true)`로 오류를 덮으면 Data API 전체에 우회로를 만든다.[5]

더 큰 경계는 IAM이다. `amplifygen3:Connect`를 가진 같은 AWS account의 principal이 SigV4로 Data API를 호출하면 `service_role`로 매핑되고 RLS를 우회한다. IAM은 control plane을, PostgreSQL grant와 RLS는 end-user data plane을 통제하지만, 이 한 permission이 두 세계를 잇는다. AWS도 이 permission을 browser나 mobile에 절대 넣지 말고 신뢰된 server role에 branch ARN 단위로 제한하라고 경고한다.[6]

실무 권한 검토는 경로별로 나눈다.

| 경로 | 자격증명 | DB role | 반드시 할 음성 테스트 |
|---|---|---|---|
| 비로그인 browser | publishable key | `anon` | private table·다른 tenant row가 보이지 않는가 |
| 로그인 browser | key + user token | `authenticated` | user A가 user B의 ID를 추측해도 읽기·수정할 수 없는가 |
| SSR의 사용자 대리 | user session 전달 | `authenticated` | server rendering이 실수로 privileged client를 쓰지 않는가 |
| batch·admin server | SigV4 | `service_role` | 허용된 operation·branch 외에는 IAM에서 차단되는가 |
| `psql`·CLI | AWS identity 기반 token | admin 성격 연결 | 운영자가 query 결과를 end-user policy test로 오인하지 않는가 |

`aws amplifygen3 db query`는 end-user RLS test가 아니다. owner, 다른 사용자, 비로그인 요청을 Data API로 확인한다. `db lint --fail-on error`는 보조 gate이지 tenant isolation의 실행 증거가 아니다.

## 통합 배포의 핵심 위험은 rollback의 비대칭이다

통합 배포가 편리한 만큼 위험도 같은 지점에 모인다. 배포는 pending migration을 이름순으로 transaction 적용한 **뒤에** website를 build한다. build 실패나 instant rollback도 적용된 migration은 되돌리지 않으며 destructive SQL에는 확인 prompt도 없다.[7]

이 순서를 상태 전이로 보면 다음과 같다.

```text
D0: 구 schema + 구 web
  ├─ migration 적용 성공
  ▼
D1: 신 schema + 구 web          ← build가 아직 안 끝난 실제 구간
  ├─ web build·배포 성공
  ▼
D2: 신 schema + 신 web

website rollback:
D2 ────────────────> 신 schema + 구 web
                     (D0으로 돌아가지 않음)
```

따라서 “배포 한 번, rollback 한 번” UX를 database transaction처럼 이해하면 안 된다. schema 변경은 expand-contract로 설계해야 한다.

- **Expand:** nullable column이나 새 table을 먼저 추가한다. 구 web이 계속 동작해야 한다.
- **Dual-read 또는 backfill:** 신 code가 양쪽 형식을 이해하게 하고, 대량 backfill은 request timeout 밖의 운영 작업으로 분리한다.
- **Switch:** 관측 지표와 데이터 검증 후 새 column을 authoritative source로 바꾼다.
- **Contract:** 구 code가 더는 배포되지 않는 rollback window가 닫힌 뒤 old column·index를 제거한다.

이미 적용된 migration file을 수정하면 checksum mismatch가 나므로 “파일을 고쳐 재배포”하는 방식도 rollback이 아니다. 반대 동작을 하는 새 migration을 작성해야 한다. 하지만 `drop column`으로 사라진 데이터는 역 migration만으로 되살아나지 않는다. destructive migration 전 `db dump`와 PITR window를 확인하고, code rollback과 data recovery는 별도 runbook으로 관리해야 한다.[7]

## PITR는 production을 과거로 덮어쓰지 않는다

Amplify는 각 backend branch의 PostgreSQL에 continuous automated backup을 유지한다. 그러나 point-in-time restore는 Basic에 없고 Pro는 최대 7일, Pro Plus는 최대 14일이다. 새 backend의 기본 retention은 1일이며 retention을 늘려도 이미 만료된 과거 시점이 즉시 되살아나지는 않는다.[8]

복구 방식도 일반적인 “production database를 해당 시점으로 되감기”와 다르다. restore를 요청하면 `production-<epoch>` 이름의 새 backend branch를 만들고, 기존 production은 그대로 둔다. 복구 branch가 `READY`가 된 뒤 필요한 table 또는 row를 dump해 production에 다시 넣고 branch를 삭제해야 한다. application traffic은 자동으로 복구 branch를 보지 않는다.[8]

현재 production을 덮지 않아 안전하지만 recovery time은 데이터 비교·선별·재삽입 능력에 좌우된다. incident 이후의 정상 row를 보존할 merge key, foreign key를 지키는 table 복구 순서, 복구 중 새 write를 중단·queue·delta merge할 기준을 미리 정해야 한다.

`db dump`는 application table을 저장하지만 사용자 계정은 포함하지 않는다. app이나 backend를 삭제하면 database와 automated backup도 함께 삭제된다. 그러므로 “SQL dump가 있으니 전체 backend를 재구성할 수 있다”는 복구 가정에는 auth 계정과 session이 빠져 있다.[8]

## Better Auth라는 이름과 인증 이식성은 별개다

Amplify auth는 open-source Better Auth를 AWS가 운영하고 업데이트하는 managed service다. email/password, social login, passkey, 2단계 인증, passwordless, 기존 Cognito user pool, 자체 OAuth 2.0·OIDC provider를 지원한다. auth 설정은 `amplify.jsonc`에 두지만 database, signing secret, password hashing, token signing은 Amplify가 관리하며 사용자가 바꿀 수 없다.[9]

여기서 “Better Auth 기반”과 “내 Better Auth instance로 사용자·password hash·session을 그대로 옮길 수 있음”을 구분해야 한다. AWS migration 문서는 기존 Amplify Gen 1·Gen 2 backend에서 새 backend로 옮길 때 사용자를 password와 함께 import할 수 없으므로 password reset이 필요하다고 명시한다.[10] 새 backend의 `auth."user"` table은 SQL로 읽을 수 있어도 SQL이나 migration으로 변경하는 대상은 아니며, dump에도 계정이 들어가지 않는다.[8]

인증 잠금 비용을 낮추는 방법은 provider 내부를 복제하려는 것이 아니라 identity boundary를 application에 남기는 것이다.

- `auth.uid()` 값과 별도로 application-owned `profiles` 또는 `identities` table에 stable domain user ID를 둔다.
- order, document 같은 핵심 table은 domain user ID를 참조하고 provider subject는 mapping table에 둔다.
- social/OIDC provider의 account linking 규칙과 email verification 의미를 문서화한다.
- 탈출 계획에는 user metadata export뿐 아니라 password reset, session 강제 종료, MFA·passkey 재등록, OAuth redirect URL 교체, transactional email 공지를 포함한다.
- 기존 Cognito나 회사 OIDC가 이미 source of truth라면 Amplify managed password 계정을 새로 늘리기보다 외부 provider 연결을 우선 검토한다.

이렇게 해야 인증 교체가 모든 business table의 key 교체로 번지지 않는다. export field와 rate limit은 도입 시 다시 확인한다.

## sleep과 pause는 완전히 다른 상태다

serverless PostgreSQL은 5분 동안 traffic이 없으면 sleep하고 다음 요청이 수초 안에 깨운다. sleep 중 compute는 과금되지 않는다. 반면 pause는 비용·저장소 limit 때문에 backend 전체가 요청을 중단한 상태다. Basic에서 7일간 모든 branch가 미사용이거나 월 BCU-hours를 소진한 경우, 또는 어떤 plan이든 한 branch database가 storage limit에 도달한 경우 pause가 발생한다.[11]

중요한 점은 원인을 만든 branch만 멈추지 않는다는 것이다. 개발 branch 하나가 storage limit을 채워도 같은 backend의 production을 포함한 모든 branch가 멈춘다. 요청을 보내도 자동 resume되지 않고, paused backend로 deployment도 할 수 없다. 원인을 제거하거나 plan을 바꾼 뒤 `backend resume`을 실행하고 `READY`를 기다려야 한다.[11]

비용 모델도 “월 정액” 한 줄로 끝나지 않는다. 2026년 12월 4일 문서 기준 Basic은 월 0달러, Pro는 20달러, Pro Plus는 45달러다. database auto-scaling 상한은 각각 1·4·16 BCU이고, backend compute allowance와 storage·PITR·branch limit이 다르다. Pro와 Pro Plus의 overage는 기본 off이며 켜더라도 cap을 정해야 한다. 연결한 S3·Bedrock·Route 53·CloudWatch Logs와 일부 WAF 비용은 plan 밖에서 별도 청구된다.[12]

운영팀은 요금보다 **한도 도달 시 서비스 상태**를 먼저 모델링해야 한다.

| meter | 한도 영향 | 운영 조치 |
|---|---|---|
| BCU-hours | backend pause 가능 | 70·85·95% alert, overage cap·upgrade 결정 |
| branch storage | 한 branch가 전체 backend pause 유발 | preview TTL, seed 제한, branch 삭제 승인 |
| server compute/build | SSR·build 중단 가능 | build와 runtime 예산 분리 |
| CDN·transfer | website serving 중단 가능 | cache·bot 방어 점검 |
| CloudWatch/WAF/외부 AWS | plan 밖 비용 증가 | Cost and Usage Report로 합산 |
| idle wake | cold latency 증가 | cold·warm SLI 분리 |

allowance reset 시각, 수동 resume, plan 변경 시 overage가 꺼진다는 점을 runbook에 넣어야 한다.[12]

## 공개 endpoint, KMS, VPC가 도입을 막는 경우

Amplify backend의 Data API는 internet-reachable public HTTPS endpoint이고 현재 VPC 안으로 가둘 수 없다. Amplify backend용 AWS PrivateLink도 없다. 내부 component 간 traffic은 Region 안의 Amplify managed network에 머물지만 customer가 그 network를 구성하는 모델은 아니다.[13]

암호화는 at rest와 in transit 모두 기본 제공된다. Data API는 443의 TLS 1.2 또는 1.3만 받고 direct PostgreSQL connection도 TLS를 요구한다. 하지만 backend database·metadata·configuration에 customer-managed KMS key를 지정할 수 없다. 따라서 고객 key의 CloudTrail usage event를 감사하거나, 고객 key를 disable해 service의 data 접근을 끊는 통제는 구현할 수 없다. 민감 field를 application에서 암호화할 수는 있지만 그 값은 database가 index·filter·sort하기 어렵다.[13]

다음 요구가 계약·감사 기준이라면 새 Amplify backend는 후보에서 탈락할 수 있다.

- data plane에 public route가 없어야 한다.
- PrivateLink/VPC endpoint를 통해서만 접근해야 한다.
- customer-managed KMS key와 key disable 기반 crypto-shredding이 필요하다.
- customer key usage를 자체 CloudTrail에서 감사해야 한다.
- database superuser 설정이나 확장·role lifecycle을 직접 통제해야 한다.

공개 HTTPS endpoint를 identity, RLS, WAF, IAM으로 통제할 수 있다면 관리 부담을 줄일 수 있다. 단, “AWS 안”과 “우리 VPC 안”은 다른 뜻이다.

## 실패를 기준으로 API를 설계한다

Data API client는 429를 method와 무관하게 retry하지만, 502·503·504와 network error는 기본적으로 GET·HEAD만 retry한다. write가 이미 적용됐을 수 있기 때문이다. backend가 `Retry-After`를 주는 5xx는 요청이 실행되지 않았음을 뜻해 다른 method도 retry할 수 있다. 특히 `GATEWAY_TIMEOUT` 504는 write가 적용됐을 가능성이 있으므로 상태 확인 없이 같은 write를 반복하면 중복 side effect를 만들 수 있다.[14]

side effect operation은 `(tenant_id, operation, business_key)` idempotency key를 둔다. request hash는 비교 attribute로 저장해 같은 key의 다른 payload를 거절한다. timeout 뒤에는 record와 downstream 결과를 read back한 후 replay 여부를 결정한다.

관측성도 success rate 하나로 합치지 않는다.

- **availability SLI:** Data API 요청 중 유효 응답 비율. 429와 policy denial을 분리한다.
- **warm latency SLI:** 최근 traffic이 있던 branch의 p95/p99.
- **cold wake SLI:** 5분 idle 뒤 첫 요청이 정한 threshold 안에 성공한 비율.
- **authorization test coverage:** owner·other-user·anon 음성 test를 실행한 migration 비율.
- **recovery readiness:** PITR window 존재, 최근 dump age, restore drill age를 각각 기록한다.
- **cost headroom:** BCU·storage·compute allowance별 잔여율. 하나의 총액으로 합치지 않는다.

## 전환 체크리스트: 도메인을 옮기기 전에 되돌아갈 길을 만든다

기존 Amplify Hosting에서 새 Amplify로 옮길 때 AWS는 두 app을 나란히 실행하고, custom domain transfer 단계에서만 downtime이 생길 수 있다고 안내한다. 새 app을 검증한 뒤에도 fallback이 필요 없다고 판단할 때까지 기존 app을 폐기하지 않는 흐름이다.[15]

아래 절차는 **미실행 전환안**이다. 실제 전환에서는 account·region·framework별 지원 범위를 다시 확인해야 한다.

### 1. 도입 적합성 gate

- [ ] public Data API, PrivateLink 부재, customer-managed KMS 부재를 보안·법무가 수용했는지 기록한다.
- [ ] 필요한 PostgreSQL extension, timeout, connection, storage, branch quota가 문서 범위 안인지 확인한다.
- [ ] Basic·Pro·Pro Plus 중 PITR와 BCU·storage 요구를 만족하는 plan을 고른다.
- [ ] 월 비용 ledger에 Amplify 밖의 Route 53, CloudWatch, WAF add-on, S3·Bedrock을 넣는다.

### 2. schema와 identity 준비

- [ ] 적용된 모든 schema를 timestamp migration으로 재구성하고 수정 불가능한 migration checksum을 보존한다.
- [ ] table마다 `anon`·`authenticated` grant와 operation별 RLS policy를 같은 migration에서 검토한다.
- [ ] owner·other-user·anon test fixture를 만들고 service role을 test credential로 쓰지 않는다.
- [ ] application-owned domain user ID와 provider subject mapping을 분리한다.
- [ ] password reset, MFA·passkey 재등록, session 종료, OAuth callback 변경 공지를 작성한다.


### 3. 병행 배포와 데이터 검증

- [ ] 새 app을 새 기본 URL에 배포하고 기존 production은 그대로 둔다.
- [ ] header, redirect, cache, SSR, background job을 route별로 비교한다.
- [ ] data backfill의 기준 시각과 source of truth를 고정하고 row count만 아니라 key별 checksum·sample을 비교한다.
- [ ] dual-write를 쓴다면 실패 queue와 reconciliation owner를 지정한다. 검증되지 않은 dual-write를 “무중단” 근거로 쓰지 않는다.
- [ ] `amplifygen3:Connect`가 production branch ARN에 필요한 server role만 허용하는지 IAM Access Analyzer로 검토한다.


### 4. 장애 주입과 복구 rehearsal

- [ ] 5분 idle 뒤 첫 요청 latency를 측정하고 cold SLI threshold를 정한다.
- [ ] 429, `Retry-After`가 있는 503, 적용 여부가 불명확한 504를 주입해 read retry와 write idempotency를 확인한다.

- [ ] non-production account에서 branch storage limit과 pause 영향 범위를 검증한다. production에서 한도 소진 실험을 하지 않는다.
- [ ] PITR restore가 새 branch를 만들고 production traffic을 바꾸지 않는다는 전제 아래, 일부 row를 되돌리는 rehearsal을 수행한다.
- [ ] dump 복원과 별개로 사용자 계정 복구·재인증 절차를 rehearsal한다.

### 5. cutover와 관찰

- [ ] DNS TTL을 사전에 낮추고 domain transfer window와 rollback 의사결정자를 지정한다.
- [ ] write freeze 또는 최종 delta sync의 시작·종료 조건을 기록한다.
- [ ] domain 전환 직후 auth callback, cookie domain, CORS trusted origin, API URL, publishable key를 검증한다.
- [ ] error rate, latency, RLS denial, 429·503·504, cold wake, BCU·storage를 관찰한다.
- [ ] 기존 app과 database copy를 fallback 기간 동안 삭제하지 않는다.

## 롤백 체크리스트: web, schema, data, auth를 따로 되돌린다

롤백은 하나의 버튼이 아니라 네 개의 독립 절차다. 다음 역시 **미실행 제안**이다.

### Web rollback

- [ ] 직전 website deployment로 되돌린다.
- [ ] rollback된 구 code가 현재의 신 schema와 호환되는지 smoke test한다.
- [ ] custom domain을 기존 app으로 되돌릴 때 DNS·certificate·OAuth redirect를 함께 확인한다.

### Schema rollback

- [ ] 적용된 migration file을 수정하지 않고 forward-only compensating migration을 만든다.
- [ ] drop이나 type rewrite 전에 구 code가 참조를 완전히 중단했는지 확인한다.
- [ ] migration 일부가 적용되고 뒤 파일이 실패했다면 `migration list`와 deployment error로 실제 경계를 확인한다.
- [ ] website rollback이 schema rollback을 수행하지 않았음을 incident channel에 명시한다.

### Data rollback

- [ ] `restore-window`로 가능한 시점을 확인하고 restored branch가 `READY`가 될 때까지 기다린다.
- [ ] production 전체를 덮지 말고 필요한 table·row를 비교해 선택적으로 복원한다.
- [ ] incident 이후 정상 write를 보존할 merge rule과 conflict report를 남긴다.
- [ ] 복구 뒤 count, key checksum, business invariant를 검증하고 restored branch를 정리한다.

### Auth rollback

- [ ] 구 auth provider를 fallback 기간 동안 유지하고 account mapping을 보존한다.
- [ ] password hash 이전이 불가능한 경우 reset flow와 support capacity를 가동한다.
- [ ] token issuer·cookie·callback을 되돌린 뒤 기존 session과 새 session의 거부 조건을 확인한다.
- [ ] 사용자 table 복원과 auth 계정 복원이 같은 작업이 아님을 확인한다.

## 결론: 편의성의 반대말은 잠금이 아니라 운영 책임의 재배치다

새 Amplify는 PostgreSQL 17, managed Better Auth, PostgREST-compatible Data API, hosting을 한 deployment 경험으로 묶는다. 작은 팀이 server sizing, auth runtime patching, API scaffold, preview database를 직접 조합하지 않고도 실제 SQL과 RLS를 사용하는 web app을 빠르게 만들 수 있다는 점은 분명한 장점이다.

그 대가도 구체적이다. web rollback은 database migration을 되돌리지 않고, PITR는 새 branch에서 필요한 데이터를 수동으로 되가져오는 절차다. `service_role`은 RLS를 우회하며, Better Auth 기반이라는 사실만으로 password·session 이식성이 생기지 않는다. branch 하나의 storage 문제가 backend 전체 pause로 번질 수 있고, endpoint는 public이며 customer-managed KMS와 PrivateLink를 선택할 수 없다.

그래서 도입 판단은 “Supabase와 비슷한가”가 아니라 다음 질문으로 끝내는 편이 낫다. **우리 팀은 이 통합이 없애 주는 운영 작업보다, Amplify가 정한 배포·복구·권한·network 경계를 더 잘 감당할 수 있는가?** 답이 그렇다면 새 Amplify는 속도를 산다. 답이 아니라면 PostgreSQL 문법이 익숙하다는 이유만으로 잠금 비용이 사라지지는 않는다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/11/reintroducing-aws-amplify-for-web-apps/
[2] https://docs.aws.amazon.com/amplify/latest/userguide/backend-how-it-works.html
[3] https://docs.aws.amazon.com/amplify/latest/userguide/backend-postgres.html
[4] https://docs.aws.amazon.com/amplify/latest/userguide/backend-data-api-http.html
[5] https://docs.aws.amazon.com/amplify/latest/userguide/backend-rls.html
[6] https://docs.aws.amazon.com/amplify/latest/userguide/security_iam_backend.html
[7] https://docs.aws.amazon.com/amplify/latest/userguide/backend-data.html
[8] https://docs.aws.amazon.com/amplify/latest/userguide/backend-backups.html
[9] https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth.html
[10] https://docs.aws.amazon.com/amplify/latest/userguide/amplify-gen3-vs-amplify-hosting.html
[11] https://docs.aws.amazon.com/amplify/latest/userguide/backend-capacity.html
[12] https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html
[13] https://docs.aws.amazon.com/amplify/latest/userguide/data-protection.html
[14] https://docs.aws.amazon.com/amplify/latest/userguide/backend-data-api-errors.html
[15] https://docs.aws.amazon.com/amplify/latest/userguide/migrate-from-amplify-hosting.html
