---
title: 'AWS Quick에 Context를 붙이기 전: ARN보다 먼저 검증할 사용자 권한 경계'
date: 2026-12-08 07:45:00 +09:00
categories: ["AI 에이전트"]
description: 'AWS Quick이 기존 Agent Context를 소비할 때 관리형 역할, TIP, caller credential, 교차 계정 정책과 사용자별 동의가 만드는 접근 경계를 점검한다.'
featured_image: 'https://picsum.photos/seed/aws-quick-context-identity-access-boundary/1600/900'
tags: [aws-quick, aws-context, trusted-identity-propagation, iam, cross-account, authorization]
---

![등산화를 신은 사람의 두 다리가 돌이 많은 산 정상에 서 있다](https://picsum.photos/seed/aws-quick-context-identity-access-boundary/1600/900)

AWS Quick는 이제 AWS Context에서 만든 Agent Context를 지식 소스로 붙일 수 있다. 관리자는 ARN을 등록하고, Quick 사용자는 채팅에서 그래프를 검색·탐색해 답을 얻는다. ARN 입력은 자원 연결의 시작이며 사용자 권한은 Quick와 Agent Context의 리전, Quick 관리형 역할, 데이터 연결의 credential 방식, Trusted Identity Propagation(TIP), 원천 ACL, 교차 계정 resource policy가 함께 결정한다.[1]

이 통합에서 AWS Context는 조직의 컨텍스트 그래프를 만들고 관리하며, Quick는 이미 존재하는 Agent Context를 소비한다. 그래프의 정의와 관계 승인은 Context 수명주기에 남고, 원천 권한은 별도 경로에서 집행된다. 운영 목표는 권한이 다른 사용자에게 서로 다른 정답 범위를 일관되게 적용하는 것이다.

## 연결 경로를 다섯 단계로 나눠 본다

한 번의 Quick 질문이 Agent Context에서 답을 얻기까지는 최소 다섯 경계를 지난다.

1. Quick 사용자가 search, explore, ask 중 특정 기능 사용을 허용한다.
2. Quick가 `aws-quicksight-context-role-v0` 관리형 역할로 Agent Context API를 호출한다.
3. 교차 계정이면 Agent Context resource policy가 그 역할을 신뢰한다.
4. TIP가 최종 사용자 ID를 Context와 원천까지 전달한다.
5. 원천 연결이 data access role 또는 caller credential 방식으로 실제 데이터를 읽는다.

어느 한 단계가 빠져도 결과는 달라진다. 연결 자체가 실패할 수도 있고, 공개 문서만 보이거나 아무 결과도 나오지 않을 수 있다. 더 위험한 경우는 역할에 넓은 권한을 붙인 뒤 사용자 ID 필터가 작동하지 않아 여러 사용자가 같은 범위를 보게 되는 것이다. 그래서 성공 테스트 하나로는 충분하지 않다.

공식 가이드는 Quick 계정과 Agent Context가 지원 리전 중 같은 리전에 있어야 하고, Agent Context의 데이터 연결이 설정·동기화돼 있어야 하며, Quick 관리자 권한과 ARN이 필요하다고 설명한다. 지원 리전은 버지니아 북부, 오리건, 아일랜드다. 저장 후 Agent Context 도구가 Quick chat에 나타나기까지 최대 15분이 걸릴 수 있다.[2] 이 시간은 전파 창이며 가용성 SLA와 구별한다. 배포 직후에는 상태와 경과 시간을 확인한 뒤 권한 오류 여부를 판단한다.

## 관리형 역할 뒤에서 사용자 격리를 완성하는 요소

Quick는 `aws-quicksight-context-role-v0` 역할로 AWS Context에 접근한다. 이 역할은 기본적으로 Agent Context 접근 권한만 가지며 원천 데이터 소스 권한은 없다. 이 설계는 연결 시점에 불필요한 원천 권한이 자동 부여되는 것을 막는다. 그러나 이후 동작은 Agent Context의 각 data connection이 어떤 credential model을 쓰는지에 따라 갈린다.[2]

**Data access role 방식**에서는 AWS Context가 연결에 지정된 역할을 assume한다. 원천 권한은 그 data access role에 있고, 지원되는 원천에서는 전파된 최종 사용자 ID로 추가 필터링한다. Quick 관리형 역할을 수정하지 않아도 되는 경로다.

**Caller credential 방식**에서는 호출자 자격증명으로 원천을 질의한다. Quick 경로의 호출자는 최종 사용자가 아니라 `aws-quicksight-context-role-v0`이다. 이 역할은 기본적으로 원천 권한이 없으므로 결과가 나오지 않는다. 관리자가 필요한 원천 action을 inline policy로 추가해야 한다. 가이드는 managed policy를 붙이거나 AWS Context managed policy를 수정하면 Quick가 나중에 역할을 갱신하지 못할 수 있으므로 inline policy를 권장한다.[2]

중요한 경계는 이 역할이 계정의 Quick 사용자와 Agent Context 접근에서 공유된다는 점이다. 여기에 추가한 원천 권한은 최종 사용자 ID를 원천이 올바르게 집행하는 범위에서만 사용자별로 좁혀진다. 따라서 “역할에 읽기 권한을 줬다”와 “각 사용자가 자기 데이터만 본다”는 별도 주장이다. 전자는 IAM 정책으로, 후자는 TIP와 원천 권한 거부 테스트로 증명해야 한다.

## TIP는 설정 여부보다 실패 동작을 검증해야 한다

Quick는 TIP를 사용해 요청한 사용자의 ID를 AWS Context로 전달한다. Context는 이를 이용해 Bedrock knowledge base ACL, Glue Data Catalog 테이블의 Lake Formation 권한과 연결된 다른 원천 정책을 적용한다. IAM Identity Center를 쓰는 Quick 계정은 Identity Center의 simplified TIP experience를 켜거나 Quick 계정에 identity propagation configuration을 만들어야 한다.[2]

설정이 없으면 IAM Identity Center 사용자는 공개 문서만 받거나 결과를 전혀 받지 못할 수 있다. 이 보수적 동작을 검색 품질 문제로 오인해 공유 역할의 권한을 넓히면 fail-closed 경계가 훼손된다. 장애 대응은 TIP 상태, 사용자 매핑, 원천별 정책 순서로 진단하고 역할 확대는 별도 보안 변경으로 다룬다.

허용·거부 테스트 조합은 다음과 같이 만들 수 있다.

| 사용자 | 원천 권한 | 기대 결과 |
| --- | --- | --- |
| 재무 담당자 | 재무 테이블·공개 문서 | 재무 수치와 근거 문서 반환 |
| 영업 담당자 | 담당 고객 행·공개 문서 | 담당 고객 범위만 반환 |
| 일반 사용자 | 공개 문서 | 제한된 테이블 없이 공개 근거만 반환 |
| 비활성 사용자 | 접근 없음 | 빈 결과 또는 명시적 거부 |
| TIP 미전파 fixture | 사용자 식별 불가 | 공개 범위만 반환하거나 차단 |

같은 질문을 모든 사용자로 실행해야 비교가 가능하다. 답변 본문만 보지 말고 인용된 문서, 탐색된 엔터티, 관련 추천까지 제한 범위가 섞이지 않는지 확인한다. 대화가 이어질 때 이전 사용자의 결과가 캐시나 세션에 남지 않는지도 별도 시험한다.

## 사용자 consent와 데이터 권한의 접점

관리자가 Agent Context를 붙인 뒤 각 사용자는 search, explore, ask 기능을 켜거나 끌 수 있다. 활성화한 기능마다 `Ask each time`, `Always allow`, `Always deny`를 선택한다.[2] 이 설정은 사용자가 Agent Context를 자신의 상호작용에 사용할지 결정하는 동의·편의 계층이다.

`Always allow`와 `Always deny`는 도구 호출 consent를 조절한다. 원천 ACL과 관리자의 Context resource policy는 데이터 반환 범위를 계속 결정한다. 감사 원장에는 “도구를 호출해도 되는가”와 “호출했을 때 어떤 데이터를 반환해도 되는가”를 각각 기록한다.

제품 도입 시 기본값도 확인해야 한다. 민감한 조직에서는 `Ask each time`으로 시작해 사용자가 언제 조직 Context가 쓰이는지 인지하게 할 수 있다. 반복 업무에서 안정성이 확인된 뒤 `Always allow`를 허용한다. 사용자 설정 변경 이벤트와 데이터 접근 이벤트를 각각 추적하면 동의와 권한 집행을 혼동하지 않을 수 있다.

## 교차 계정은 역할 ARN과 Context resource policy의 계약이다

Quick 계정과 Agent Context 소유 계정은 달라도 된다. 이 경우 Quick 계정에서 Context를 붙여 `aws-quicksight-context-role-v0` 역할을 만든 다음, Context 소유 계정의 resource policy가 그 역할 ARN에 필요한 action을 허용해야 한다. 공식 예시는 `GetAgentContext`, `SearchAgentContext`, `TraverseAgentContext`, `AgenticRetrieve`, `AgenticRetrieveStream`을 특정 Agent Context ARN에 부여한다.[2]

교차 계정 정책의 `Principal`과 `Resource`는 Quick 계정 ID, 정확한 service-role ARN, 리전, Agent Context ID와 action으로 제한한다. 하나의 Quick 소비자에게 필요한 Context만 허용하는 방식이다. 데이터 원천이 또 다른 계정에 있다면 Context 접근 정책과 원천 접근 정책을 각각 검토한다.

역할을 삭제하고 다시 만들면 resource policy가 재생성된 역할을 가리키도록 갱신해야 한다는 문서 주의사항도 중요하다.[2] 같은 path와 이름으로 역할을 재생성해 화면에 표시되는 ARN이 이전과 같아 보여도, 새 ARN이 나타나는지를 복구 조건으로 삼지 않는다. Agent Context resource policy의 `Principal`이 재생성된 역할을 참조하도록 정책을 다시 저장·갱신한 뒤, 허용 사용자와 명시적 거부 사용자로 허용·거부 테스트를 모두 재실행한다. 이전 역할을 대상으로 저장된 정책 상태는 그대로 사용하지 않는다.

교차 계정 소유권에서는 Quick 팀이 사용자 경험을, Context 팀이 그래프와 원천 연결을 관리한다. 15분 전파 창, 동기화 실패, 권한 거부, 잘못된 답변마다 분류·대응 owner를 사전에 정하면 핑퐁을 줄일 수 있다.

## Credential Broker와 서드파티 연결도 확인한다

Agent Context가 Credential Broker를 통해 서드파티 소스에 연결된다면 각 Broker instance에 `QuickSightContextAccess=true` 태그가 정확히 있어야 Quick에서 접근할 수 있다.[2] 태그 누락은 권한 정책을 아무리 조정해도 해결되지 않는 연결 조건이다.

이 경로의 최종 권한에는 AWS IAM과 서드파티 credential의 소유자, scope, rotation, 사용자 ID 매핑, 원천 audit log, 장애 시 폴백이 함께 관여한다. 공유 credential이 모든 사용자 데이터를 읽을 수 있다면 TIP가 원천에서 어떤 필터로 변환되는지 확인한다. 변환을 지원하지 않거나 검증할 수 없는 소스는 제한된 Agent Context에 둔다.

## 연결 생성에서 권한 회귀 테스트까지의 배포 순서

운영 배포를 다음 순서로 구성할 수 있다.

1. **사전 조건 기록**: Quick와 Agent Context의 계정·리전·ARN, 연결 동기화 상태, credential model을 기록한다.
2. **역할 생성 확인**: Context를 붙이고 관리형 역할의 trust와 정책을 확인한다. 전파 창 동안 불필요한 변경을 하지 않는다.
3. **TIP 점검**: IAM Identity Center 설정과 Quick identity propagation configuration을 확인한다.
4. **최소 권한 추가**: caller credential 연결에만 필요한 inline policy를 추가한다.
5. **교차 계정 정책 적용**: 특정 역할, action, Agent Context ARN으로 제한한다.
6. **권한 매트릭스 실행**: 최소 두 권한 수준과 명시적 거부 사용자를 같은 질문으로 비교한다.
7. **사용자 선택 확인**: search·explore·ask별 consent 동작을 확인한다.
8. **관찰 후 확대**: 거부율, 빈 결과, 권한 오류, 인용 범위를 확인하며 사용자를 늘린다.

관리형 역할을 삭제·재생성한 복구 배포에서는 5단계의 resource policy를 반드시 다시 저장한다. 표시 ARN 문자열 비교만으로 생략하지 않고, 6단계의 거부 테스트까지 통과해야 복구 완료로 판정한다.

이 절차는 실험 설계이며 이 글에서 실제 AWS 계정에 실행한 결과를 뜻하지 않는다. 특히 정책 예시는 조직의 원천과 ID 구조에 맞춰 검토해야 한다. 성공 기준은 응답 성공률만이 아니라 금지된 데이터가 반환되지 않은 횟수 100%, TIP 실패 시 권한 확대 폴백 0건, 정책 변경 뒤 회귀 테스트 통과 같은 보안 지표를 포함해야 한다.

## 롤백은 detach와 권한 회수까지 포함한다

Quick 관리자 페이지에서 Agent Context 체크를 해제하고 저장하면 Quick가 해당 Context에 접근하지 않게 된다.[2] 하지만 detach만으로 운영 롤백이 끝났다고 보면 안 된다. caller credential을 위해 관리형 역할에 추가한 inline policy, 교차 계정 resource policy, Credential Broker 태그, 모니터링 알람도 검토해야 한다.

안전한 롤백 순서는 신규 사용자 노출 중단, Agent Context detach, 교차 계정 허용 제거, 추가 원천 권한 회수, Broker 태그 검토, 접근 로그 확인으로 구성할 수 있다. 이후 다른 Context를 붙일 때 이전 inline policy가 불필요한 권한을 남기지 않았는지 다시 본다. Quick가 ARN 변경 시 역할을 갱신할 수 있으므로 AWS가 권장하지 않는 managed policy 수정도 피한다.

장애 유형에 따라 완전 detach 대신 특정 원천 연결만 격리할 수 있다. 그래프 품질 문제라면 문제 소스를 Context 쪽에서 제외하고, TIP 문제라면 민감한 원천을 닫은 채 공개 문서만 유지하는 방식이다. 다만 fail-open으로 서비스 연속성을 확보하지 않는다. 데이터 누출 위험이 있는 경우 답변 부재가 잘못된 광범위 답변보다 낫다.

## ARN 한 줄의 편의성을 운영시간과 청구서로 검산한다

이 통합이 줄이는 일은 Quick용 지식 복제와 별도 검색 UI를 만드는 작업이다. 하지만 실제 편의성은 `ARN 저장→도구 표시`, 사용자별 consent 안내, TIP 설정, caller-credential inline policy, 교차 계정 정책, 회귀 테스트에 든 사람-시간으로 측정해야 한다. 같은 질문 fixture에서 Quick 단독과 Context 사용 경로의 end-to-end p50/p95, 첫 답변 시간, 빈 결과·권한 거부율, 원천 변경 반영 시간도 기록한다. 공식 자료가 밝힌 최대 15분은 도구 표시 전파 창이지 답변 latency나 품질 benchmark가 아니다.[2]

Quick-Context 연결 자체의 별도 단가, Context 호출당 Quick 과금 영향, identity propagation의 운영비는 현재 세 공식 자료에 수치로 공개돼 있지 않다. 인접 비용은 `Quick subscription·overage + AWS Context agent-unit·과금 대상 graph storage + 원천 query·전송 + 로그 저장 + (설정·검토·장애대응 시간×인건비)`로 추정한다. Context가 identity-aware answer를 제공한다는 제품 목표와 실제 단가·권한 정확도는 분리해 검증한다.[3] 각 단가가 공개되지 않았거나 계약별이면 0으로 두지 말고 `미정`으로 남긴다.

pilot은 한 리전, 하나의 Agent Context, 두 권한 수준과 명시적 거부 사용자로 제한한다. 권한 누출 0건, TIP 실패 시 fail-open 0건, p95가 사용자 SLO 이내, attach·detach와 역할 재생성 복구가 목표시간 안에 끝나고 월 예상액이 승인 예산 이하일 때 **도입**한다. caller-credential 공유 역할의 범위를 사용자별로 증명하지 못하면 **대기**한다. 기능은 맞지만 latency·비용 자료가 한 번의 정상 운영 주기를 채우지 못했으면 **pilot 유지**로 판정한다.

## 세 계층 대시보드로 원인을 좁힌다

Quick-Context 통합의 관찰 항목은 세 계층으로 나누면 원인 파악이 쉽다.

- **연결 계층**: attachment 상태, 도구 전파 시간, Context API 오류, 리전 불일치.
- **신원 계층**: TIP 성공률, 미매핑 사용자, 원천별 authorization denial, 공개-only 응답.
- **품질 계층**: 질문별 근거, 빈 결과, 오래된 문서, 잘못된 관계.

빈 결과가 품질 계층 문제인지 신원 계층의 의도된 차단인지 구분하지 않으면 운영팀이 보안을 약화시키는 방향으로 튜닝할 수 있다. 사용자에게도 “정보가 없음”, “권한이 없음”, “연결이 준비 중임”을 가능한 범위에서 구분해 보여주는 편이 지원 비용을 낮춘다.

AWS Context 쪽 안내는 Quick가 Agent Context를 지식 소스로 사용하며 identity-aware answer를 제공한다고 설명한다.[3] 이 목표를 운영 사실로 만들려면 ARN, 역할, TIP, 원천 credential, 교차 계정 정책, 사용자 consent를 한 계약으로 검증해야 한다. Quick는 조직 그래프를 만드는 곳이 아니라 그 그래프를 사용자에게 노출하는 소비자다. 따라서 가장 중요한 출시 기준은 얼마나 풍부한 답을 보여주는지가 아니라 권한이 다른 사용자에게 정확히 다른 범위를 보여주는지다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/aws-context-in-aws-quick/
[2] https://docs.aws.amazon.com/quick/latest/userguide/connect-agent-context.html
[3] https://docs.aws.amazon.com/context/latest/userguide/use-aws-context-from-quick.html
