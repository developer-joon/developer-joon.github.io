---
title: 'Amazon OpenSearch Memory GA: 에이전트 장기 기억보다 먼저 확인할 삭제·권한·백업 경계'
date: 2026-12-04 04:30:00 +0900
categories: ["AI 에이전트"]
description: 'Amazon OpenSearch Memory의 event·memory 이중 모델, 비동기 가시성, 보존과 독립 삭제, IAM actor binding, 데이터 처리 지역, 백업·export 부재를 운영 관점에서 검증한다.'
featured_image: 'https://picsum.photos/seed/amazon-opensearch-memory-ga-deletion-permission-backup-boundaries/1600/900'
tags: [amazon-opensearch-memory, ai-agent, memory, iam, data-residency, disaster-recovery, aws]
---

![기차 창가에 앉은 모자 쓴 사람](https://picsum.photos/seed/amazon-opensearch-memory-ga-deletion-permission-backup-boundaries/1600/900)

Amazon OpenSearch Memory는 2026년 11월 18일 정식 출시(GA)된 OpenSearch Service의 서버리스 기능이다. AWS는 이를 AI 에이전트에 지속성 있는 메모리를 붙이는 관리형 계층으로 소개한다.[1] 여기서 중요한 단어는 ‘장기 기억’보다 ‘관리형 계층’이다. 대화 원문을 넣으면 검색 가능한 event로 보존하고, 모델이 사실과 요약 같은 memory를 비동기로 추출하며, 임베딩·색인·통합·검색·보존까지 서비스가 맡는다.[2]

이 글의 범위는 데이터 생성·가시성·권한·삭제·복구의 API 계약이다. 아래 절차는 공식 문서 기반 **운영 제안**이며 실제 AWS 계정의 API 호출, 장애 주입, 복구 리허설은 수행하지 않았다.

## 벡터 저장소 하나가 아니라 event와 memory의 이중 모델이다

OpenSearch Memory는 일반 OpenSearch 인덱스에 대화문과 임베딩을 직접 넣는 방식과 다르다. 사용자는 vector database, 일반적인 추출 프롬프트, 원문을 장기 지식으로 바꾸는 파이프라인을 직접 운영하지 않아도 된다.[3] 대신 `space` 안에 `event`와 `memory`라는 서로 다른 수명주기의 데이터를 둔다.

- **space**: 애플리케이션의 논리적 경계다. 전략, 보존 기간, 추출 모델, 암호화 키 같은 설정을 가진다.
- **event**: 에이전트나 애플리케이션이 보낸 원본 입력이다. 대화 turn, JSON 레코드, 지원되는 S3 문서가 될 수 있다.
- **memory**: event에서 추출된 사실·요약·도메인 정보이거나 애플리케이션이 직접 기록한 텍스트다. actor, session, strategy, 원본을 가리키는 `sourceEventIds` 같은 맥락을 가진다.

공식 문서도 event를 “space에 전송한 콘텐츠”, memory를 “event에서 추출했거나 직접 작성한 사실·요약·기타 세부 정보”로 구분한다.[4] 따라서 transcript와 모델이 정리한 사실을 한 레코드의 두 표현으로 보면 안 된다. 둘은 조회 API, 검색 가시성, 보존 기한, 삭제 절차가 각각 다르다.

내장 전략도 이 구분 위에서 동작한다. `SEMANTIC`은 session을 넘어 유지할 actor의 사실을, `SUMMARY`는 session 요약을 만든다. `CUSTOM`은 사용자가 지정한 추출 프롬프트로 도메인별 정보를 만든다. 전략이 없는 space는 event를 저장하고 검색할 수 있지만 파생 memory를 만들지 않는다. 또한 consolidation은 새 memory를 기존의 유사 memory와 비교해 추가하거나, 교체하거나, 생략할 수 있다. 교체된 항목에는 새 `memoryId`가 생길 수 있다.[5]

주문·결제·현재 인프라 상태처럼 정답이 하나여야 하는 값은 업무 원장에서 읽는다. `CUSTOM` 결과도 모델이 만든 파생 데이터이며 consolidation은 사실성 보장이나 transaction이 아니다. 바뀔 수 있는 `memoryId` 대신 별도 business key와 원본 event 식별자를 보존해야 한다.

## 쓰기 성공, event 검색, memory 검색은 세 개의 상태다

`CreateEvent`가 성공하면 서비스는 event 저장을 마친 상태다. 이때 `GetEvent`와 `ListEvents`에서는 바로 읽을 수 있지만 `SearchEvents`는 색인이 끝나야 결과를 반환한다. `SearchMemories`는 더 늦다. 전략의 extraction trigger가 실행되고, memory가 생성되고, 다시 색인까지 끝나야 검색된다.[6]

이를 하나의 `READY` 상태로 축약하면 두 종류의 사고가 생긴다. 첫째, 사용자는 방금 입력한 내용을 에이전트가 “잊었다”고 보지만 실제로는 추출 또는 색인이 진행 중일 수 있다. 둘째, `CreateEvent`의 2xx만 보고 장기 기억 생성까지 완료됐다고 기록하면 백그라운드 실패를 놓친다.

운영 상태는 적어도 다음처럼 나누는 편이 안전하다.

| 상태 | 확인 수단 | 의미 | 실패 시 처리 |
|---|---|---|---|
| `EVENT_STORED` | `GetEvent` 또는 `ListEvents` | 원본 저장 완료 | 재시도 전에 idempotency 확인 |
| `EVENT_SEARCHABLE` | `SearchEvents` | event 색인 완료 | 제한 시간 동안 backoff 후 경고 |
| `MEMORY_SEARCHABLE` | `SearchMemories` | 추출·통합·색인 완료 | 전략, 모델, KMS, quota 상태 조사 |
| `DEGRADED_NO_MEMORY` | 애플리케이션 판정 | 원본은 있으나 파생 memory가 기한 안에 없음 | 현재 요청은 원본/업무 원장으로 처리 |

상태명과 제한 시간은 AWS 필드가 아니라 운영 제안이다. 고정된 생성 시간 보장은 확인되지 않았으므로 세 시각을 실제 workload에서 기록해 p50·p95·p99와 경보 기준을 정해야 한다.

검색도 범용 OpenSearch 클러스터와 같다고 가정하면 안 된다. Memory 검색은 한 번에 정확히 한 actor의 데이터에 대해 실행되며, `match`, `match_phrase`, `neural`, `hybrid`, `bool` 등 OpenSearch Query DSL의 일부만 지원한다. 임의의 mapping, plugin, aggregation 또는 모든 query type을 그대로 쓸 수 있는 인터페이스가 아니다.[7] 검색 relevance score도 정답 확률이 아니라 순위 신호로 취급한다. actor와 전략별 분포를 측정하지 않은 전역 confidence threshold로 자동 의사결정을 내리면 안 된다.

## 보존 기간 변경은 기존 데이터에 소급되지 않는다

space에서 `eventExpiryDays`를 생략하면 event는 기본 90일 동안 유지된다. event 보존은 1~365일로 설정할 수 있다. 반면 `memoryExpiryDays`를 생략하면 memory는 기본적으로 만료되지 않는다. memory는 1~3,650일 또는 무기한으로 설정할 수 있다.[8]

여기서 기본값의 비대칭이 중요하다. 원본 대화가 90일 뒤 사라져도 그 대화에서 추출한 “사용자는 X를 선호한다”는 memory는 계속 남을 수 있다. 원본이 없어지면 파생 memory가 왜 생겼는지 재검토하거나 삭제 범위를 계산하기도 더 어려워진다. 개인정보나 계약상 보존 기한이 있는 데이터라면 production space 생성 시 event와 memory의 기한을 모두 명시해야 한다.

더 큰 함정은 설정 변경의 적용 범위다. 보존 기간을 바꾸면 변경 뒤 새로 쓰는 item에 적용되고 기존 item의 lifetime은 바뀌지 않는다. 사용자가 `UpdateMemory`로 memory를 수정해도 expiry clock이 다시 시작하지 않는다. 다만 서비스가 consolidation이나 summary 과정에서 memory를 다시 기록하면 그 시점의 retention 설정이 적용될 수 있다.[8] 따라서 “정책이 365일에서 90일로 바뀌었으니 `UpdateSpace` 한 번이면 끝”이라는 절차는 틀리다.

정책 변경 작업은 다음 두 집합을 분리해야 한다.

- **신규 데이터 정책**: space 설정을 바꾸고 이후 생성되는 event·memory의 expiry를 확인한다.
- **기존 데이터 정리**: 이전 정책으로 생성된 item을 actor·session·strategy·생성 시각 기준으로 inventory하고 삭제 또는 재작성한다.

보존 ledger에는 `space`, 데이터 종류, 생성 시각, expiry, actor, session, strategy, 원본과 파생 memory의 연결, 삭제 상태가 필요하다. 이는 OpenSearch Memory 표준 필드가 아니라 애플리케이션의 운영 메타데이터다. 이름과 이메일 대신 불투명 식별자를 쓰는 편이 낫다.

## DeleteEvent는 파생 memory를 지우지 않는다

삭제 API의 계약은 이 제품을 도입하기 전에 가장 먼저 읽어야 한다. `DeleteEvent`는 원본 event를 삭제하지만 그 event에서 이미 만들어진 memory를 삭제하지 않는다. 하나의 memory가 여러 event의 내용을 결합할 수 있기 때문이다.[9]

반대쪽도 별도 작업이다. `DeleteMemory`는 memory의 content와 embedding을 삭제하며 되돌릴 수 없다. 그러나 삭제 직후 잠시 검색 결과에 보일 수 있다. 공식 API 문서는 검색이 “shortly after” 결과 반환을 멈춘다고 표현한다.[10] HTTP 성공 응답을 곧바로 사용자 삭제 완료 시각으로 기록해서는 안 된다.

전략 제거도 삭제가 아니다. strategy를 제거해도 그 전략이 만든 기존 memory는 만료될 때까지 남는다. 먼저 각 memory에 `DeleteMemory`를 호출하거나 space 자체를 삭제해야 한다.[5] 즉 다음 세 작업은 서로 다른 의미를 가진다.

- 추출 중단: strategy 제거 또는 비활성화에 해당하는 구성 변경
- 원본 삭제: 관련 event에 `DeleteEvent`
- 파생 데이터 삭제: 관련 memory와 embedding에 `DeleteMemory`

사용자 또는 tenant 삭제 요청은 두 inventory를 닫는 workflow로 설계해야 한다. 다음은 실행 결과가 아니라 **제안하는 상태 전이**다.

1. 삭제 요청을 `(tenant_id, actor_id, request_id)`로 등록하고 대상 기간과 범위를 동결한다.
2. 신규 쓰기와 추출을 먼저 차단하고, 진행 중 extraction·consolidation이 끝나 더 이상 대상 actor의 레코드가 생기지 않는 상태를 확인한다.
3. memory는 `ListMemories`로 열거하되 pagination 깊이 제한을 넘지 않는지 확인한다. 상한을 넘는 actor는 사전에 보존한 memory ID ledger나 검증된 분할 전략이 없으면 삭제 완료로 승격하지 않는다.[11] 기간·event 단위 삭제도 provenance ledger를 기준으로 삼는다. 검색 결과의 `sourceEventIds`는 후보 확인에는 쓸 수 있지만 완전한 inventory를 보장하지 않는다.[7]
4. event는 애플리케이션이 보존한 session ledger에서 actor의 전체 `sessionId`를 얻은 뒤 session마다 `ListEvents`를 호출한다. 각 actor/session 쌍은 결과가 비어 있어도 `nextToken`이 사라질 때까지 모든 page를 따라가야 한다. pagination을 끝내지 못했거나 session ledger가 없으면 actor 전체 event inventory의 완전성을 주장할 수 없다.[12]
5. event와 memory를 각각 삭제한다. 성공 응답을 잃은 뒤 같은 ID를 재시도하면 `ResourceNotFoundException`이 올 수 있으므로, 사전 inventory와 요청 ledger가 같은 대상을 가리킬 때는 이미 삭제된 상태로 수렴시킨다.[9][10]
6. `GetEvent`·`GetMemory`의 부재와 `SearchEvents`·`SearchMemories`의 검색 부재를 제한 시간 안에서 polling한다.
7. CloudTrail 식별자와 애플리케이션 receipt를 연결해 완료 증거를 남긴다.
8. 제한 시간을 넘겨 결과가 남거나 inventory 전제 중 하나라도 충족하지 못하면 완료로 표시하지 말고 `DELETION_STALLED`로 격상한다.

출시 블로그는 CloudTrail로 API 호출을 추적할 수 있다고 설명하지만,[2] 이 글의 Sources만으로 각 data event의 기본 활성화 여부와 본문 포함 필드를 확정하지 않는다. 실제 trail 또는 event data store의 selector와 샘플 event를 read-back해야 한다. 애플리케이션 receipt에는 평문 본문 대신 삭제 범위, 불투명 ID, 요청 주체, 정책 버전, 호출 결과, 최초 부재 확인 시각을 남기는 방법을 고려할 수 있다.

`DeleteSpace`를 만능 개인정보 삭제 API로 간주하는 것도 조심해야 한다. 공식 설명에는 space와 memory 삭제와 별개로 event가 retention 종료 시 제거된다는 경계가 있어, 즉시 전체 삭제 요구가 있는 환경에서는 개별 `DeleteEvent`와 `DeleteMemory` 순서, 실제 잔존 시간, AWS 지원 답변을 추가로 확인해야 한다.

## actorId는 tenant authorization을 자동으로 완성하지 않는다

OpenSearch Memory의 권한 단위는 space ARN이다. resource-based policy와 service-linked role은 지원하지 않으며 사용자나 role에 연결한 IAM identity-based policy로 space와 데이터 접근을 통제한다. `osm:actorId`, `osm:sessionId`, `osm:strategyName` condition key로 data operation의 요청 범위를 좁힐 수 있다.[13]

그러나 요청 body의 `actorId`가 곧 인증된 최종 사용자라는 뜻은 아니다. 하나의 백엔드 IAM role이 여러 tenant를 대신해 호출하고, 애플리케이션이 사용자가 보낸 actor 값을 그대로 전달한다면 유효한 SigV4 요청으로 다른 actor의 데이터를 읽거나 지우는 취약점이 생길 수 있다. 서비스는 actor별 검색을 제공하지만, “현재 로그인한 사용자 A는 actor A만 요청할 수 있다”는 binding은 애플리케이션이 증명해야 한다.

권한 검토를 세 층으로 나누면 빠뜨리기 어렵다.

1. **AWS principal**: 어떤 role이 `osm` API를 호출할 수 있는가.
2. **요청 조건**: IAM policy가 허용한 `actorId`, `sessionId`, `strategyName`과 실제 요청 값이 일치하는가.
3. **애플리케이션 binding**: 로그인 주체·tenant·업무 객체가 actor 값으로 변환되는 과정이 서버에서 결정되고 검증되는가.

특히 AWS 문서는 `ForAllValues` 조건에서 요청에 해당 key가 없을 때 조건이 참이 될 수 있는 경우를 경고한다. 값을 반드시 요구하려면 `Null` 조건을 함께 사용해야 한다.[13] 허용 actor 목록만 썼다고 끝내지 말고 actor가 누락된 get, search, update, delete 요청이 거부되는지 negative test를 해야 한다.

서버는 인증 context에서 actor를 계산하고 업무 객체의 tenant 소유권을 확인해야 한다. 조회뿐 아니라 `DeleteEvent`, `DeleteMemory`, `UpdateMemory`, 직접 `CreateMemory`에도 같은 binding을 적용한다. 개발·staging·production과 규제 경계는 별도 space로 나누고, actor 누락·다른 actor·다른 session·허용되지 않은 strategy를 각각 실패 테스트한다. “검색은 actor 하나로 제한된다”와 “호출자가 그 actor를 선택할 권리가 있다”는 다른 명제다.

## 저장 리전과 모델 처리 리전을 따로 심사해야 한다

space와 그 안의 event·memory는 space를 만든 AWS 리전에 남는다. 하지만 memory 추출을 위한 foundation model 호출은 space와 같은 geography 안의 다른 AWS 리전에서 처리될 수 있다. AWS는 모델에 보낸 데이터가 memory 생성에만 쓰이며 space 리전 밖에 저장되지 않는다고 설명한다.[14]

따라서 “서울 리전에 space를 만들었으니 모든 처리가 서울에서만 일어난다”라고 쓰면 안 된다. data-at-rest residency와 model processing location은 별도 통제다. 계약이나 규제가 단일 리전 내 처리까지 요구한다면 같은 geography 내 교차 리전 처리를 허용할 수 있는지 법무·보안 검토가 필요하다. FIPS endpoint도 제공되지 않으므로 FIPS endpoint가 필수인 workload는 별도 적합성 판단이 필요하다.

암호화 역시 생성 시점의 결정이다. 모든 space의 event와 memory는 저장 시 암호화되며 기본값은 AWS owned key다. customer managed KMS key를 쓰려면 space 생성 시 같은 리전의 key를 지정해야 하고, 생성 뒤에는 바꿀 수 없다.[14] key가 disabled, pending deletion, deleted 상태가 되면 요청이 실패하고 extraction과 consolidation도 key가 복구될 때까지 멈출 수 있다.

그래서 KMS key revoke를 레코드 삭제의 대체 수단으로 사용하면 안 된다. key를 다시 활성화하면 데이터 접근이 돌아올 수 있고, actor 한 명만 지우는 요구도 처리하지 못한다. key 정책 변경은 장애·격리 수단이고, event·memory 삭제 API는 데이터 수명주기 수단이다.

리전 지원 정보에도 게시 시점의 불확실성이 있다. 2026년 11월 18일 AWS What's New는 미국 동부 버지니아 북부·오하이오, 미국 서부 오리건, 아시아 태평양 도쿄, 유럽 프랑크푸르트를 적었다.[1] 반면 같은 날 출시 블로그와 현재 endpoint 문서는 오하이오를 제외한 네 리전을 열거한다.[2] 이 글에서는 오하이오 제공을 확정하지 않는다. 배포 전 공식 endpoint 표와 대상 계정의 실제 `CreateSpace` probe로 확인해야 한다.

## 백업과 export가 없으므로 원본 event를 따로 보존한다

OpenSearch Memory는 한 리전 안에서 여러 Availability Zone에 데이터를 중복 저장한다. 그러나 space를 다른 리전으로 복제하지 않으며, space 데이터의 backup 또는 export 기능도 제공하지 않는다.[15] 공개 문서에서 workload가 사용할 수 있는 RTO·RPO나 cross-Region DR SLA도 확인되지 않았다.

리전 장애, space 오삭제, KMS 장기 장애, 잘못된 retention 설정에 대비하려면 원본 event를 별도 durable system of record에 기록해야 한다. OpenSearch Memory를 conversation과 의사결정의 유일한 원장으로 두면 안 된다.

권장 데이터 흐름은 다음과 같다.

1. 애플리케이션이 원본 입력을 durable store에 먼저 기록하고 business event ID를 발급한다.
2. outbox 또는 재처리 가능한 queue가 같은 입력을 OpenSearch Memory에 전달한다.
3. `CreateEvent`의 event ID, client token, space, actor, session, 원본 business event ID를 매핑한다.
4. 검색과 생성 응답은 OpenSearch Memory를 활용하되, 중요한 현재 상태는 업무 원장에서 다시 읽는다.
5. 리전 복구 시 새 리전에 space를 만들고 정책·전략·KMS 설정을 검증한 뒤 원본 event를 재전송한다.

이 구조는 OpenSearch Memory의 memory를 그대로 백업하는 것이 아니다. 새 space에서 모델 추출과 consolidation이 다시 실행되므로 memory ID, 문구, 통합 결과, 검색 순위가 원래와 같다는 보장은 없다. `extractionModelId`를 명시적으로 고정하지 않으면 서비스 기본 모델이 바뀔 가능성도 고려해야 한다. 복구 완료 조건은 byte-for-byte memory 복제가 아니라, 승인된 원본 범위가 재전송됐고 핵심 검색·권한·삭제 fixture가 새 space에서 통과했다는 식으로 정의하는 편이 현실적이다.

복구 리허설에서는 대상 리전·quota·KMS·IAM을 먼저 확인하고, 새 space의 retention·모델·strategy를 read-back한다. canary actor로 가시성과 권한 격리를 검사한 뒤 원본을 재전송하며 성공·중복·실패 수를 대조한다. 이전 score나 memory ID의 일치는 요구하지 않는다. 구 리전 write를 막고 미처리 항목이 0인지 확인한다. 실제 장애를 재현하지 않았다면 “검증된 복구”라고 부르지 말고 game day에서 RTO와 데이터 손실 범위를 측정해야 한다.

## 재시도는 2시간 idempotency와 업무 중복 제거를 함께 본다

`CreateSpace`, `CreateEvent`, `CreateMemory`는 `clientToken`으로 중복 생성을 막을 수 있으며 토큰의 idempotency 기간은 최초 요청 뒤 2시간이다. 토큰 없이 `CreateEvent`를 재시도하면 event가 다시 저장될 수 있고, `sessionId`까지 생략했다면 복사본이 새 session으로 들어갈 수 있다.[16]

따라서 network timeout 뒤 “성공 여부를 모르니 한 번 더 호출”하는 코드는 memory 품질까지 오염시킬 수 있다. 같은 대화가 중복 저장되면 추출 token 비용, memory record 수, consolidation 결과도 달라진다. SDK의 재시도만 믿지 말고 다음 값을 안정적으로 관리해야 한다.

- 업무 event마다 고정한 business deduplication key
- 2시간 안의 API 재시도에 재사용할 `clientToken`
- 대화 전체에 명시한 `sessionId`
- 요청 payload hash와 최초 전송 시각
- timeout 뒤 `GetEvent` 또는 애플리케이션 매핑으로 확인한 최종 결과

`ThrottlingException`과 `InternalServerException`은 backoff 재시도 대상이지만 validation, permission, quota 오류는 원인을 먼저 고쳐야 한다. `CreateSpace` 직후 `GetSpace`, 직접 `CreateMemory` 직후 `GetMemory`에서 잠시 `ResourceNotFoundException`이 날 수 있다는 문서 경계도 있다.[16] 직전 create가 있었는지 보지 않고 모든 not found를 영구 부재나 삭제 완료로 해석하면 안 된다.

계정·리전당 space 기본 quota는 50개, space당 strategy는 최대 10개다. conversation event는 100 messages와 5 MiB text, JSON은 1 MiB·10단계 중첩, 직접 작성한 memory는 16,000 characters로 제한된다.[17] quota 초과, payload 거부, throttling을 각각 다른 dead-letter 사유로 분리한다.

## 가격·비용은 memory record·retrieval·모델 token 세 장부로 계산한다

OpenSearch Memory의 과금 차원은 세 가지다. 저장 중인 memory record, retrieval request, managed extraction에 소비된 foundation model input·output token이다. event ingestion 자체에는 별도 요금이 없고 선결제나 최소 약정도 없다.[18]

세부적으로는 다음 함정이 있다.

- memory record에는 content, index, metadata가 포함된다.
- record storage에는 최소 1개월 과금 기간이 있어 잠깐 저장하고 삭제해도 그 비용을 피한다고 가정할 수 없다.
- search뿐 아니라 get과 list도 retrieval에 포함된다.
- lexical, semantic, hybrid search에는 같은 retrieval 요율이 적용된다.
- 직접 `CreateMemory`로 쓴 memory는 managed extraction token 비용을 만들지 않지만 저장과 조회 비용은 남는다.
- 중복 event는 추출 token과 파생 record 수를 불필요하게 늘릴 수 있다.

월 비용을 `event 수 × 단가` 하나로 계산하면 틀린다. 최소한 다음 ledger를 분리해야 한다.

| meter | 수집할 workload 값 | 운영상 증폭 요인 |
|---|---|---|
| memory record storage | 전략별 retained record 수와 보존 월수 | 무기한 기본값, consolidation 결과, 최소 1개월 |
| retrieval request | search/get/list 호출 수 | polling, 삭제 검증, fallback 재검색 |
| extraction input token | 전략별 투입 token | 긴 대화, 중복 event, 여러 strategy |
| extraction output token | 생성·통합 token | CUSTOM prompt, 요약 길이, 재처리 |

공식 pricing page에서 구조는 확인되지만 조사 시점에는 리전별 record storage·retrieval 단가 표를 확인하지 못했다.[18] 배포 직전 대상 리전의 pricing page나 Price List API에서 meter별 단가를 고정하고, 하나라도 없으면 총액 계산을 중단해야 한다.

비용 경보는 청구 총액만 보지 말고 record 증가율, actor당 retrieval 횟수, event당 extraction input/output token, 중복 event 비율을 함께 본다. 특히 비동기 memory를 기다리며 무제한 polling하면 retrieval 비용과 throttling을 동시에 키울 수 있다. 지수 backoff, 최대 대기 시간, 최종 degraded 상태를 정해야 한다.

## 장애를 ‘저장 실패’ 하나로 묶지 않는다

이 서비스의 장애는 적어도 다섯 failure domain으로 나뉜다.

1. **수집 실패**: validation, payload limit, IAM, quota, throttling, 5xx로 event가 저장되지 않는다.
2. **색인 지연**: `GetEvent`는 되지만 `SearchEvents`가 늦다.
3. **추출·통합 실패**: event는 있으나 모델 호출, strategy, KMS 문제로 memory가 생기지 않는다.
4. **검색 품질 저하**: API는 성공하지만 오래됐거나 잘못 통합된 memory가 상위에 나온다.
5. **리전·복구 실패**: space 접근이 안 되고 자동 cross-Region replica나 backup이 없다.

수집 실패는 durable store의 outbox에서 재처리하고, 색인 지연은 원문 조회나 짧은 재시도로 흡수한다. memory가 늦으면 업무 원장과 session context로 처리하고 장기 기억 의존 기능을 degraded mode로 전환한다. 리전 장애는 새 space와 원본 replay 없이는 복구할 수 없다.

권장 SLI도 분리한다.

- `event_store_success_ratio`: 유효한 CreateEvent 시도 중 저장 성공 비율
- `event_search_visibility_latency`: 저장 완료부터 최초 SearchEvents 노출까지 시간
- `memory_search_visibility_latency`: 저장 완료부터 기대 전략의 memory 최초 노출까지 시간
- `memory_extraction_coverage`: 평가 대상 event 중 제한 시간 안에 기대 memory가 생긴 비율
- `deletion_absence_latency`: 삭제 응답부터 get·search 모두에서 부재가 확인될 때까지 시간
- `duplicate_event_ratio`: business deduplication key당 둘 이상의 event가 생긴 비율
- `replay_completion_ratio`: 복구 대상 원본 중 새 space에서 저장 확인을 마친 비율

각 지표에는 분모, telemetry 누락 처리, 최소 표본, 짧은 창과 긴 창이 필요하다. 추출 coverage가 낮으면 검색 품질 점수를 정상으로 간주하지 않는다.

## 도입 전에 실행할 검증 체크리스트

아래 항목은 실제 계정과 workload에서 수행해야 할 **제안 검증안**이다. 문서 검토만으로 통과 처리하지 않는다.

### 출시·리전·구성

- [ ] 최신 endpoint 문서와 계정 수준 `CreateSpace` probe가 모두 대상 리전을 지원하는지 확인한다. 자료가 충돌하는 리전은 probe 전까지 미지원으로 취급한다.
- [ ] space가 `ACTIVE`가 될 때까지 waiter의 timeout·실패 처리를 확인한다.
- [ ] event·memory retention, extraction model, strategy, KMS key를 생성 후 read-back한다. KMS key는 생성 뒤 교체할 수 없음을 변경 관리에 반영한다.

### 비동기 가시성과 중복

- [ ] `CreateEvent` 응답, `GetEvent`, `SearchEvents`, `SearchMemories`의 최초 성공 시각을 각각 기록한다.
- [ ] 같은 `clientToken` 재시도와 token 없는 재시도를 비교하고, timeout 뒤 고정 `sessionId`가 유지되는지 확인한다.
- [ ] SEMANTIC memory에 모순된 후속 사실을 보내 add·update·skip 중 실제 동작을 기록한다.
- [ ] polling에 최대 횟수와 전체 시간 제한이 있고, 초과 시 degraded 상태로 끝나는지 확인한다.

### 삭제·보존

- [ ] `DeleteEvent` 뒤 관련 memory가 남는 것을 확인하고 별도 `DeleteMemory`로 제거한다.
- [ ] `DeleteMemory` 성공 뒤 `GetMemory`와 `SearchMemories`가 언제 부재가 되는지 bounded polling으로 측정한다.
- [ ] strategy 제거 뒤 기존 memory가 남는지, `memoryExpiryDays` 변경이 기존 item에 소급되지 않는지 확인한다.
- [ ] 삭제 gate 뒤 extraction·consolidation의 quiescence를 확인하고 나서 inventory를 시작한다.
- [ ] Actor 전체 event는 session ledger와 session별 `ListEvents`의 `nextToken`이 없어질 때까지 열거한다. 빈 page에 token이 남아 있어도 계속 진행하며, pagination을 소진하지 못하면 완료 처리하지 않는다.
- [ ] Memory는 pagination 상한과 동시 변경 위험을 닫지 못하면 완전성을 주장하지 않는다.
- [ ] 기간·event 단위 삭제는 사전 provenance ledger가 없으면 완전성을 주장하지 않는다.
- [ ] 삭제 응답 유실 뒤 같은 ID의 `ResourceNotFoundException`을 사전 inventory와 요청 ledger에 근거해 완료 상태로 수렴시킨다.
- [ ] 복합 memory가 여러 사용자의 event를 참조할 때 삭제 정책과 재생성 정책을 별도로 검토한다.

### IAM·암호화·감사

- [ ] 서로 다른 actor의 동일 질의가 상대 actor 결과를 반환하지 않는지 확인한다.
- [ ] actor를 생략한 get/search/update/delete 요청을 IAM `Null` 조건이 거부하는지 확인한다.
- [ ] 로그인 사용자와 actor binding을 우회해 다른 tenant 값을 넣는 negative test를 수행한다.
- [ ] KMS key 권한 철회·복구 때 data operation과 background extraction의 실패·회복을 관찰한다.
- [ ] CloudTrail에는 본문 없이 필요한 ID와 principal이 남는지 확인하고 삭제 receipt와 연결한다.

### 장애·복구·비용

- [ ] throttling과 500 오류를 주입하거나 mock해 backoff, retry cap, 중복 방지를 검증한다.
- [ ] quota·payload 초과가 재시도 불가 사유로 분류되고 dead-letter에 남는지 확인한다.
- [ ] durable store의 원본으로 빈 새 space를 만드는 regional recovery runbook을 리허설한다.
- [ ] 복구 시 원본 수, 성공 수, 중복 수, 실패 수가 대조되고 미처리 항목이 0인지 확인한다.
- [ ] 복구한 memory의 ID·문구·순위가 달라질 수 있음을 acceptance criteria에 반영하고, record·retrieval·input/output token을 별도 집계한다.
- [ ] 대상 리전의 최신 단가를 고정하고 하나라도 누락되면 총비용 예측을 중단한다.

## 도입 판단: 관리형 편의와 운영 책임을 맞바꾼다

OpenSearch Memory는 추출·색인·consolidation·검색·retention을 관리형 API로 묶지만, 원본과 파생 데이터는 독립적으로 남고 삭제된다. 쓰기와 검색 사이에는 비동기 공백이 있으며 memory 기본 보존은 무기한이다. actor 검색 경계와 최종 사용자 authorization도 별개다. 저장 리전과 모델 처리 리전은 다를 수 있고, 교차 리전 복제·backup·export가 없어 애플리케이션이 원본과 복구 절차를 보유해야 한다.

따라서 production에는 durable 원본 저장소, idempotent outbox, actor binding 계층, 이중 삭제 workflow, 비동기 가시성 관측, 리전 replay runbook, meter별 비용 ledger가 함께 필요하다.

GA는 API의 정식 공급 상태이지 조직의 삭제·복구·데이터 주권 요구를 대신 충족한다는 뜻이 아니다. 안전성은 파생 관계를 추적하고 두 레코드를 모두 지우며 별도 원본에서 다시 만들 수 있는지로 판단해야 한다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/11/amazon-opensearch-memory-generally-available

[2] https://aws.amazon.com/blogs/big-data/introducing-amazon-opensearch-memory-persistent-memory-for-ai-agents

[3] https://docs.aws.amazon.com/opensearch-service/latest/developerguide/memory.html

[4] https://docs.aws.amazon.com/opensearch-service/latest/developerguide/memory-how-it-works.html

[5] https://docs.aws.amazon.com/opensearch-service/latest/developerguide/memory-strategies.html

[6] https://docs.aws.amazon.com/opensearch-service/latest/MemoryAPIReference/API_CreateEvent.html

[7] https://docs.aws.amazon.com/opensearch-service/latest/developerguide/memory-search.html

[8] https://docs.aws.amazon.com/opensearch-service/latest/developerguide/memory-spaces.html

[9] https://docs.aws.amazon.com/opensearch-service/latest/MemoryAPIReference/API_DeleteEvent.html
[10] https://docs.aws.amazon.com/opensearch-service/latest/MemoryAPIReference/API_DeleteMemory.html
[11] https://docs.aws.amazon.com/opensearch-service/latest/MemoryAPIReference/API_ListMemories.html
[12] https://docs.aws.amazon.com/opensearch-service/latest/MemoryAPIReference/API_ListEvents.html
[13] https://docs.aws.amazon.com/opensearch-service/latest/developerguide/security-iam-memory.html
[14] https://docs.aws.amazon.com/opensearch-service/latest/developerguide/memory-data-protection.html
[15] https://docs.aws.amazon.com/opensearch-service/latest/developerguide/memory-resilience.html
[16] https://docs.aws.amazon.com/opensearch-service/latest/developerguide/memory-errors.html
[17] https://docs.aws.amazon.com/opensearch-service/latest/developerguide/memory-quotas.html
[18] https://aws.amazon.com/opensearch-service/pricing/
