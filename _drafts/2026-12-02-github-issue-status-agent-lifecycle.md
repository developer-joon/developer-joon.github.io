---
title: 'GitHub Issue Status로 에이전트 작업 수명주기 표준화하기'
date: 2026-12-02 04:00:00 +0900
categories: ["개발/도구"]
description: 'GitHub Issue Status 7개와 open·closed 결합 모델을 바탕으로 사람과 에이전트가 공유하는 수명주기, 자동 전이, API 호환 계층과 점진 배포 전략을 설계한다.'
featured_image: 'https://picsum.photos/seed/github-issue-status-agent-lifecycle/1600/900'
tags: [github, issue-status, ai-agent, lifecycle, automation, graphql, rest-api]
---

![모래언덕 풀숲에 놓인 오래된 브라운관 텔레비전](https://picsum.photos/seed/github-issue-status-agent-lifecycle/1600/900)

GitHub Issue의 `open`과 `closed`는 일이 살아 있는지 끝났는지는 알려주지만, 다음에 누가 무엇을 해야 하는지는 말해 주지 못했다. 사람은 label이나 Project의 사용자 정의 열로 빈칸을 채웠고, 에이전트는 저장소마다 다른 규칙을 해석해야 했다. GitHub가 2026년 11월 public preview로 공개한 Issue statuses와 repository boards는 이 간극을 저장소 수준의 공통 언어로 줄인다.[1]

Issue status는 issue 자체에 수명주기 상태를 부여하고 담당자·pull request 이벤트와 연결한다. 팀은 특정 개발 방법론을 GitHub에 이식하기보다 사람, 코딩 에이전트, 자동화가 함께 읽는 **작업 수명주기 계약**을 만들 수 있다. 다만 이 기능은 점진 배포되는 preview다. 기존 issue의 `null`, 권한 부족, API별 지원 범위를 정상 경로로 다루지 않으면 새 표준이 오히려 자동화를 깨뜨린다.

## 1. 일곱 상태를 open·closed와 결합해 읽는다

Issue status는 `Backlog`, `Todo`, `In progress`, `In review`, `Done`, `Not planned`, `Duplicate` 일곱 개다. 이것은 팀이 이름을 자유롭게 바꾸는 사용자 정의 열이 아니다. 각 상태는 GitHub가 정한 category와 issue state에 연결된다.[2]

| Issue status | 의미 | Issue state |
|---|---|---|
| `Backlog` | 아직 계획하지 않은 후보 | open |
| `Todo` | 수행하기로 정한 일 | open |
| `In progress` | 구현·조사가 진행 중인 일 | open |
| `In review` | 결과물을 검토 중인 일 | open |
| `Done` | 완료된 일 | closed as completed |
| `Not planned` | 하지 않기로 닫은 일 | closed as not planned |
| `Duplicate` | 다른 issue에 합쳐진 일 | closed as duplicate |

이 결합은 중요한 제약이다. 닫힘 계열 status를 고르면 열린 issue가 닫히고, 열림 계열 status를 고르면 닫힌 issue가 다시 열린다. `Duplicate`를 선택할 때는 중복 대상 issue도 지정해야 한다. Status를 한 번 가진 issue에서는 값을 제거할 수 없다. 반면 저장소가 기능을 쓰기 전에 만들어진 기존 issue에는 status가 없을 수 있다.[2]

그러므로 데이터 모델에서 `state`와 `status`를 서로 무관한 두 필드처럼 덮어쓰면 안 된다. `Done + open` 같은 조합을 내부 표준으로 허용하는 순간 GitHub의 결합 규칙과 충돌한다. 읽기 모델은 `status`를 더 세밀한 수명주기로, `state`와 close reason을 그 결과로 취급하되, preview 미지원이나 기존 데이터 때문에 status가 비어 있는 경우를 별도 호환 상태로 남겨야 한다.

## 2. 정상 경로와 종료 사유를 분리한다

기본 정상 경로는 다음처럼 단순하게 둘 수 있다.

```text
Backlog → Todo → In progress → In review → Done
```

여기서 `Done`은 유일한 종료가 아니다. `Not planned`와 `Duplicate`도 닫힌 상태지만 운영 의미는 전혀 다르다. 세 상태를 모두 “완료”로 합산하면 처리량은 높아 보여도 실제 전달한 가치, 취소한 요구, 중복 유입을 구분할 수 없다. 대시보드는 최소한 `completed`, `not_planned`, `duplicate`를 따로 집계해야 한다.

전이의 책임도 상태마다 다르다. `Backlog → Todo`는 우선순위 결정, `Todo → In progress`는 작업 시작, `In progress → In review`는 검토 가능한 산출물 제출을 뜻한다. 마지막 `Done`은 단순히 코드가 생성됐다는 신호가 아니라 팀의 merge, 테스트, 배포 또는 문서 검증 정책을 통과했다는 명시적 결정으로 두는 편이 안전하다. 이것은 GitHub가 강제하는 개발 방식이 아니라 조직이 상태 위에 얹는 완료 정책이다.

에이전트도 같은 계약을 따른다. 에이전트 전용 `agent-running`, `agent-finished` 같은 label을 새로 늘리는 대신 공통 status를 사용하고, 실행 ID·모델·승인 기록은 comment나 별도 감사 저장소에 둔다. 그러면 사람에게 재할당돼도 issue의 수명주기는 유지되고, 특정 에이전트 제품을 바꿔도 board와 지표를 다시 설계할 필요가 줄어든다.

## 3. 자동 전이는 진행 신호이지 완료 판정이 아니다

GitHub의 기본 자동 전이는 대체로 앞으로만 움직인다. 사람이 배정되면 무상태 또는 `Backlog` issue가 `Todo`로, agent가 배정되거나 draft PR이 연결되면 `In progress`로, review-ready PR이 연결되면 `In review`로 이동한다. 이미 더 뒤 단계에 있는 issue를 앞 단계로 되돌리지는 않는다.[2]

예외는 검토 조건이 사라질 때다. 마지막 review-ready PR이 다시 draft가 되거나, merge 없이 닫히거나, issue와 연결이 끊기면 `In review → In progress`로 돌아갈 수 있다. 또한 같은 저장소의 PR 또는 public 저장소의 PR만 연결 전이에 영향을 준다. 전이를 일으킨 사람이나 앱에 status 변경 권한이 없다면 자동 전이도 일어나지 않는다.[2]

가장 중요한 경계는 자동 전이가 issue를 닫거나 다시 열지 않는다는 점이다. PR이 연결됐다고 `Done`까지 자동으로 간다고 가정하면 안 된다. 에이전트 오케스트레이터는 PR 생성 성공을 작업 완료로 기록하지 말고 `In review` 진입 신호로 기록해야 한다. 그 뒤 merge 여부, 필수 check, 리뷰 승인, 배포 검증처럼 팀이 정한 종료 gate를 통과했을 때만 `Done`을 선택한다.

자동 전이는 이벤트를 놓칠 수 있다는 전제로 관찰한다. 주기적 reconciliation 작업은 현재 assignee·연결 PR·issue status를 다시 읽고 기대 상태와 비교하되, 무조건 최신 상태로 덮어쓰지 않는다. 사람이 의도적으로 더 뒤 상태를 선택했거나 종료 사유를 정했다면 그것이 우선이다. 자동화의 역할은 사람의 결정을 지우는 것이 아니라 모순을 발견해 검토 대상으로 올리는 것이다.

## 4. Repository board와 Projects의 경계를 지킨다

Repository board는 별도 계획 제품이 아니라 저장소의 saved view를 board layout으로 표현한 것이다. Status로 group하고 카드를 다른 열로 drag하면 issue status가 바뀐다. Columns, swimlanes, visible fields, sorting도 구성할 수 있다.[1] 한 저장소의 진행 상황을 빠르게 보고 수정하는 운영 화면으로 적합하다.

GitHub Projects는 여러 저장소를 가로지르는 계획, 사용자 정의 field, 복잡한 roadmap 같은 고급 계획에 계속 필요하다. Repository board가 Projects를 대체한다고 보면 안 된다. 둘을 연결하려면 Project의 Status option 이름이 issue status와 일치하고 status sync가 켜져 있어야 한다. Sync는 기존 Project와 새 Project 모두 기본적으로 꺼져 있다. 이름이 다르면 Project item 이동이 issue status를 바꾸지 않으며, 대상 issue가 필요한 `Duplicate`는 option 이동만으로 완성할 수 없다.[2]

실무에서는 repository board를 실행 현황의 가까운 화면으로, Projects를 portfolio 계획 화면으로 둘 수 있다. 동기화를 켜기 전에는 이름 충돌, 기존 custom option, 닫힘 전이 권한을 표본 저장소에서 확인한다. 모든 Project column을 일곱 상태에 억지로 맞추기보다, issue 수명주기와 독립적인 우선순위·분기·제품 영역은 custom field로 남기는 편이 낫다.

## 5. REST·GraphQL·MCP의 지원 범위를 분리한다

REST Issues API는 issue 생성과 수정에서 `status` 매개변수를 제공한다. 생성 시 초기값은 open 계열인 `Backlog`, `Todo`, `In progress`, `In review`로 제한된다. 값을 생략하면 `Backlog`에서 시작하며, status 설정 권한이 없거나 해당 저장소에 기능이 제공되지 않으면 전달한 값이 무시될 수 있다.[3] 따라서 HTTP 성공만 보고 요청한 status가 적용됐다고 판단하지 말고 응답 또는 후속 조회 값을 확인해야 한다.

GraphQL에는 `Issue.status`, `CreateIssueInput.statusId`, `UpdateIssueInput.statusId`, `setIssueStatus`가 있다. 닫힘 계열 status 설정은 issue를 닫고 열림 계열 설정은 다시 연다. Status를 지우는 동작은 지원되지 않으며, preview가 아직 제공되지 않는 저장소나 status가 없는 issue에서는 `Issue.status`가 `null`일 수 있다.[4] `PlanningStatus` ID는 issue 저장소 소유자의 `planningStatuses`에서 조회하고, 소유자와 preview capability별로 캐시한다. 표시 이름은 바뀔 수 있으므로 영구 식별자로 사용하지 않는다.

MCP는 더 보수적으로 표현해야 한다. Changelog에는 GraphQL, REST API, MCP server 지원과 status 읽기·설정이 함께 소개되지만, 상세 Issue status 문서에서 명시적으로 확인되는 MCP 범위는 status 읽기와 status 검색이다.[1][2] 그러므로 현재 MCP가 status 쓰기까지 지원한다고 단정하지 않는다. 에이전트 통합은 MCP에서 읽기·검색을 사용하고, 쓰기가 필요하면 확인된 REST 또는 GraphQL 경로를 별도 권한으로 호출하는 구조부터 시작할 수 있다. MCP 쓰기 기능은 실제 사용 중인 서버 버전과 도구 schema에서 확인된 뒤에만 활성화한다.

Webhook도 단일 진실 원천으로 쓰지 않는다. `issues.status_changed` delivery는 best effort라 정확히 한 번 처리되거나 발생 순서대로 도착한다고 보장되지 않는다. 같은 `X-GitHub-Delivery`가 중복 수신될 수 있고, 지연·재시도·재전송된 payload의 `issue.status`는 이미 stale일 수 있다. 특히 status 변경이 issue를 닫거나 다시 열면 `status_changed`와 `closed` 또는 `reopened`가 둘 다 오며 두 delivery의 도착 순서는 정해져 있지 않다.[5] 소비자는 delivery ID로 중복을 억제하고 이벤트를 멱등 처리하되, 도착 순서로 최신 상태를 판정하지 않는다. 최종 수렴은 REST로 issue를 다시 읽는 reconciliation 작업이 담당해야 한다.[5]

## 6. null·권한·점진 배포를 정상 경로로 만든다

Public preview는 변경될 수 있고 계정과 저장소에 점진적으로 배포된다.[2][4] 마이그레이션 코드는 “지원되지 않음”을 장애가 아니라 capability 차이로 다뤄야 한다. 시작 시 대표 issue 하나만 보고 조직 전체 지원 여부를 추정하지 말고 저장소별로 읽기, 쓰기, 닫힘 전이를 탐지한다. 관측 결과는 최소한 `field_absent`, `status_null`, `status_present`, `write_ignored`, `forbidden`으로 나눈다. `field_absent`는 REST 응답이나 webhook payload에 `status` 필드 자체가 없는 경우, `status_null`은 필드는 있지만 값이 `null`인 경우다. 후자는 기존 issue가 아직 status를 갖지 않았거나 GraphQL에서 저장소에 기능이 제공되지 않는 경우를 함께 포함하므로 capability 관측과 issue 관측을 같이 봐야 한다. `status_present`는 status 객체가 반환된 경우다. 쓰기 요청이 성공 응답을 받았어도 read-back 값이 바뀌지 않았다면 `write_ignored`, 권한 오류로 거절됐다면 `forbidden`으로 기록한다.[3][4][5]

권장 호환 계층은 세 단계다.

1. **Observe:** `status`, `state`, close reason을 읽고 `field_absent`·`status_null`·`status_present` 비율과 저장소별 지원 여부를 기록한다.
2. **Shadow:** 기존 label·Project 규칙이 예상한 status와 GitHub 실제 status를 비교하되 쓰지는 않는다.
3. **Enforce:** 권한과 지원이 확인된 저장소부터 status를 기록하고, 응답을 다시 읽어 `applied`와 `write_ignored`를 구분한다.

권한도 역할별로 최소화한다. 사람은 일반적으로 triage 이상, GitHub App은 Issues write, workflow의 `GITHUB_TOKEN`은 `issues: write`가 필요하다. Archived 또는 locked repository에서는 status를 바꿀 수 없다.[2] 여기에 닫힘 계열 status를 선택해 issue를 닫거나 열림 계열 status로 다시 여는 전이는 각각 close 또는 reopen 권한이 추가로 필요하다. 닫힌 issue의 종료 사유를 `Done`에서 `Not planned`처럼 바꾸려면 close와 reopen 권한이 모두 필요하다.[5] 쓰기 실패와 무시를 같은 오류로 뭉개지 말고 `field_absent`, `status_null`, `status_present`, `write_ignored`, `forbidden`, `conflict`, `applied`처럼 결과를 나눠야 재시도가 권한 문제를 증폭시키지 않는다.

Fallback은 기존 체계를 즉시 삭제하지 않는 것이다. Shadow 기간에는 `field_absent` 또는 `status_null`이면 기존 label이나 Project field에서 파생한 읽기 전용 상태를 보여 주되, 그것을 GitHub의 공식 status인 것처럼 저장하지 않는다. 둘은 표시상 fallback을 공유할 수 있어도 telemetry에서는 합치지 않는다. Rollback은 새 write를 끄고 기존 필드를 계속 읽는 방식으로 준비한다. 일단 설정된 status를 제거할 수 없으므로 “원복”은 null 복원이 아니라 자동화 중지와 올바른 상태로의 명시적 전이다.

## 7. 개발 방식이 아니라 수명주기 계약을 표준화한다

Issue statuses를 도입한다고 모든 팀이 같은 sprint, 같은 리뷰 절차, 같은 배포 주기를 써야 하는 것은 아니다. 표준화할 대상은 방법론이 아니라 상태의 의미와 전이 책임이다. 각 팀은 `Todo`를 sprint commitment로 볼지 단순한 next-up queue로 볼지 정할 수 있지만, 에이전트가 배정됐다는 이유만으로 `Done`을 선언할 수 없고 `Not planned`를 성공 처리량에 섞지 않는다는 계약은 공유할 수 있다.

운영 전에 다음 항목을 합의하면 된다.

- 일곱 status별 진입 조건과 책임자는 누구인가?
- `Done`, `Not planned`, `Duplicate`를 어떤 지표로 분리하는가?
- 자동 전이와 사람의 명시적 선택이 충돌할 때 무엇이 우선인가?
- PR merge 뒤 `Done`을 결정하는 검증 gate는 무엇인가?
- Repository board와 Projects 중 어느 화면이 어떤 계획 범위를 소유하는가?
- `null`, preview 미지원, 권한 부족을 어떤 fallback으로 표시하는가?
- REST·GraphQL 쓰기 뒤 어떤 read-back으로 실제 적용을 확인하는가?
- MCP는 현재 확인된 읽기·검색 범위 밖 기능을 어떻게 capability 검사하는가?

이 계약이 있으면 사람과 에이전트는 같은 issue를 보고도 서로 다른 “완료”를 말하지 않는다. Repository board는 그 계약을 가시화하고, API는 자동화가 참여할 통로를 제공한다. 그러나 신뢰는 새 기능을 켜는 순간 생기지 않는다. Open·closed와 일곱 status의 결합을 보존하고, 자동 전이의 한계를 인정하고, null과 권한 실패를 포함한 점진 배포를 거칠 때 Issue Status는 특정 개발 방식의 장식이 아니라 오래 유지할 수 있는 에이전트 수명주기 표준이 된다.

## Sources

[1] https://github.blog/changelog/2026-11-23-issue-statuses-and-repository-boards-are-in-public-preview
[2] https://docs.github.com/en/issues/tracking-your-work-with-issues/learning-about-issues/about-issue-statuses
[3] https://docs.github.com/en/rest/issues/issues
[4] https://docs.github.com/en/graphql/reference/issues
[5] https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/issue-status-webhooks-and-workflows
