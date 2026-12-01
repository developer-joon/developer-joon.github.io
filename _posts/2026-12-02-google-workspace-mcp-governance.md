---
title: 'Google Workspace MCP GA: REST를 버리는 대신 통제 경계를 다시 그리는 법'
date: 2026-12-02 04:00:00 +0900
categories: ["AI 에이전트"]
description: 'Google Workspace MCP와 gwscli의 GA 범위를 REST API와 비교하고, OAuth·관리자 정책·감사·사용자 승인·2027년 quota와 과금 경계를 운영 관점에서 정리한다.'
featured_image: 'https://picsum.photos/seed/google-workspace-mcp-governance/1600/900'
tags: [google-workspace, mcp, gwscli, rest-api, oauth, governance, quota]
---

![푸른 하늘 아래 언덕에 모인 흰색 해안 마을](https://picsum.photos/seed/google-workspace-mcp-governance/1600/900)

Google은 2026년 11월 24일 Google Workspace MCP 서버와 공식 명령줄 도구 `gwscli`를 정식 제공(GA)으로 전환했다. Google이 관리하는 진입점에는 사용자 권한, 관리자 정책, DLP, 사용자 확인과 감사 기록이 함께 적용된다.[1]

그렇다고 Workspace REST API가 끝났거나 모든 기존 통합을 MCP로 다시 써야 한다는 뜻은 아니다. 정해진 입력과 출력, 장기 호환 계약이 중요한 서버 통합에는 REST가 여전히 적합하다. 바뀌는 것은 **AI 에이전트가 Workspace 데이터를 얻는 경로**와 그 경로에 적용되는 정책·quota·과금 경계다. 따라서 마이그레이션 질문도 “MCP가 REST보다 최신인가”보다 “호출 주체가 누구이며 어느 통제면에서 실행돼야 하는가”로 바뀌어야 한다.

## 1. GA 범위와 예정·프리뷰를 한 목록에 섞지 않는다

공식 발표가 열거한 대상은 **Gmail, Google Calendar, Google Drive, Google Docs, Google Sheets, Google Slides, Google Chat, Google Tasks**의 여덟 제품이다. 각 제품에는 별도의 Google 관리형 원격 MCP 서버가 있고, 에이전트는 서버가 노출하는 도구를 탐색해 읽기와 변경 작업을 수행한다. 공식 발표에서 **Google Keep은 coming soon**, 즉 예정 상태다. Keep을 이미 GA인 서버로 계산하면 안 된다.

구성 문서의 GA 지원 목록에는 이 여덟 제품 외에 **People API MCP endpoint**도 있다. 다른 서버와 달리 `people.googleapis.com/mcp/v1`에서 직접 제공된다. 따라서 setup inventory의 GA endpoint 범위와 quota tiering 범위를 같은 필드로 합치면 안 된다. 또한 **Google Classroom MCP와 Universal Search MCP는 Developer Preview**다. GA 지원 목록과 같은 안정성·지원 약속으로 운영 목록에 올릴 수 없다. Preview 사용은 별도 프로그램 가입, 변경 허용 범위, 철회 절차를 포함한 실험 트랙으로 분리해야 한다. 구성 문서는 일부 도구가 순차 배포 중이어서 일시적으로 보이지 않을 수 있다고도 알린다.[2] 따라서 “GA”는 모든 계정에서 모든 도구가 같은 순간에 보인다는 뜻이 아니다.

제품 inventory에는 최소한 `GA`, `coming soon`, `Developer Preview`를 별도 상태로 저장하고, MCP endpoint와 실제 허용 tool 목록을 함께 snapshot하는 편이 안전하다. GA 제품이라도 읽기와 쓰기 coverage가 같지 않고, Chat 쓰기처럼 추가 앱 구성이 필요한 작업도 있기 때문이다.

## 2. MCP·gwscli·REST는 경쟁 제품이 아니라 서로 다른 실행면이다

**MCP 서버**는 cloud·web 에이전트가 tool discovery와 구조화된 호출을 이용하도록 만든 원격 실행면이다. Google이 tool schema와 Workspace 연결을 관리하므로 에이전트 개발자는 개별 REST endpoint를 매번 조합하지 않아도 된다. 반면 tool 하나가 내부에서 여러 API 요청을 만들 수 있고, 반환 모양과 도구 catalog는 Google의 MCP 계약을 따른다.

**`gwscli`**는 local·desktop 에이전트와 terminal workflow를 위한 공식 client다. Calendar, Chat, Docs, Drive, Gmail, People, Sheets, Slides, Tasks 명령을 제공하며 JSON 출력을 내보낸다. 중요한 구현 경계는 `gwscli`가 별도의 데이터 API가 아니라 Workspace MCP 서버를 호출하는 client라는 점이다. 명령과 schema를 runtime에 동적으로 발견하므로 고정된 command signature나 출력 schema에 기대는 장기 shell script에는 맞지 않을 수 있다.[3]

**REST API**는 명시적인 endpoint, request, response, 오류 계약을 직접 다루는 실행면이다. deterministic batch, webhook과 연결된 backend, 엄격한 schema adapter, 기존 non-agentic 통합에는 REST의 낮은 추상화가 장점이다. 반대로 자연어 계획이 여러 제품을 오가고 사용자 확인이 필요한 agentic workflow라면 MCP나 `gwscli`가 governance를 일관되게 적용하기 쉽다.

선택 기준은 기능 개수보다 주체와 계약이다. 사람과 대화하며 계획을 바꾸는 외부 에이전트는 MCP, 개발자 workstation의 agent automation은 `gwscli`, 고정된 서비스 간 통합은 REST를 우선 검토한다. 하나의 시스템이 세 경로를 함께 쓸 수도 있지만, 동일 작업을 여러 경로로 우회하지 못하도록 책임과 credential을 분리해야 한다.

## 3. OAuth client를 ‘앱 하나’가 아니라 에이전트 identity로 관리한다

Workspace MCP 서버는 OAuth 2.0으로 인증·권한 부여한다. 조직용 에이전트는 AI-powered agent로 표시된 전용 OAuth client ID를 사용하고, 필요한 제품 API와 MCP service, 최소 scope만 활성화해야 한다. 기존 범용 web app의 client ID와 consent를 재사용하면 Admin console에서 전통 앱과 에이전트를 구분하기 어렵고, revoke의 영향 범위도 커진다.

개인용 quick setup은 한 계정에 묶인 personal mode client를 만들 수 있지만, 다중 사용자 운영의 대체물이 아니다. 운영 프로젝트에서는 internal 또는 external audience, OAuth consent screen, redirect URI, scope, app verification 상태를 명시적으로 관리해야 한다. 외부 에이전트가 사용자 위임으로 접근한다면 subject, OAuth client ID, Cloud project, MCP product, tool과 결과를 하나의 trace로 연결할 수 있어야 한다.

`gwscli`도 OAuth 경계를 없애지 않는다. 대화형 Google Account 로그인뿐 아니라 기존 OAuth token이나 domain-wide delegation access token을 받을 수 있으므로, headless 실행에서 광범위한 token을 환경 변수로 오래 보관하지 않는 것이 중요하다. local client라는 이유로 조직 정책 밖의 우회 통로로 취급해서는 안 된다.

## 4. 사용자 확인은 관리자 정책을 대체하지 않는다

MCP의 민감 작업은 form elicitation을 통해 이메일 전송, 공유 일정 변경, 파일 수정·삭제, 공유 데이터 접근 전에 사용자 확인을 받을 수 있다. 이를 지원하는 host는 `/mcp/v1`을 사용하고, 지원하지 않는 host는 제한된 도구와 결과를 노출하는 `/mcp/v1self`를 fallback으로 사용할 수 있다. 하지만 확인 창이 떴다는 사실만으로 작업이 허용되는 것은 아니다.

관리자는 OAuth app access, 외부 에이전트의 user review 정책, agent attribution, DLP, audit logging을 적용할 수 있다. 서버 측 사용자 승인은 관리자 차단이나 agent platform 자체 정책을 덮어쓰지 않는다. 운영 순서는 **조직 정책 → platform 정책 → 구체적 사용자 확인 → 실행**으로 보고, 어느 단계에서든 차단되면 fail closed로 끝내야 한다.[2]

또한 확인 화면은 자연어 요약만 보여 주지 말고 수신자, 파일, 공유 대상, 변경 범위처럼 실제 효과를 식별할 정보를 포함해야 한다. 승인 뒤 tool parameter가 달라지면 새 확인을 요구하고, 대량 변경은 dry run이나 sample review를 별도 단계로 둔다. MCP가 제공하는 확인 흐름과 조직의 고위험 작업 승인 절차는 겹치는 부분이 있어도 같은 통제는 아니다.

## 5. 감사는 OAuth 로그인 로그에서 끝나지 않는다

구성 오류를 조사할 때는 Admin console의 OAuth log event로 client와 sign-in 문제를 확인할 수 있다. 운영 감사에는 여기에 tool call과 downstream effect가 더 필요하다. 최소 기록은 사용자 subject, AI-agent OAuth client, Cloud project, MCP server, tool, 승인 여부, 관리자 policy 결과, target resource, 성공·거부 상태, request correlation ID다. access token 원문과 이메일·문서 본문은 일반 감사 로그에 남기지 않는다.

같은 업무를 REST와 MCP로 모두 실행할 수 있다면 경로도 필수 필드다. 그래야 “MCP 정책에서 거부된 작업이 legacy REST credential로 성공했는가”를 탐지할 수 있다. `gwscli`는 local process와 사용자 로그인, 실제 MCP 호출을 함께 연결해야 한다. workstation shell log만으로는 Workspace에서 어떤 행위가 발생했는지 입증할 수 없다.

간접 prompt injection도 통제 대상이다. 이메일이나 문서에 포함된 지시문을 agent 명령으로 신뢰하지 말고, 외부 전송·공유 변경·삭제는 데이터와 instruction의 출처를 분리해 검토한다. MCP를 쓴다는 사실 자체가 prompt injection을 제거하지 않으므로 host의 permission과 screening 정책을 계속 유지해야 한다.

## 6. 2027년 2월 1일은 REST 종료일이 아니다

**2027년 2월 1일** Workspace AI Tools Addendum과 MCP requirement가 시행된다. 의무 대상은 Workspace API에서 데이터를 얻는 **external AI agent 또는 유사 access tool**이다. 이들은 Google Workspace MCP 서버나 `gwscli`를 사용해야 하며, direct REST를 호출하면 선택한 tier와 무관하게 Standard Tier quota로 제한된다. 반면 internal agentic use case는 MCP 의무 대상이 아니어서 REST API, MCP 서버, `gwscli` 가운데 선택할 수 있다.[4]

이 정책을 “REST API 폐지”로 해석하면 안 된다. REST endpoint는 non-agentic 통합뿐 아니라 조직 내부 agentic use case의 선택지로도 남아 있고, Standard Tier의 REST project도 계속 동작한다. 핵심은 높은 quota가 필요한 **external agentic access**를 direct REST로 우회할 수 없다는 것이다. 기존 프로젝트는 job을 호출 주체별로 분류해 외부 에이전트가 만드는 호출인지, 조직 내부 agentic use인지, deterministic backend workflow인지 기록해야 한다.

경계가 모호한 wrapper도 이름만 보고 판단해서는 안 된다. 외부 도구가 자연어 목표를 받아 tool을 선택하고 Workspace 데이터를 모델 context로 가져온다면 내부 구현이 REST여도 external agentic access로 분류해야 한다. 조직 내부 agentic use는 같은 동작을 하더라도 MCP가 의무는 아니며, 정해진 schedule과 schema로 invoice attachment를 보관하는 기존 service도 단지 AI와 같은 조직에서 운영한다는 이유만으로 자동 전환할 필요는 없다.

## 7. 2027년 4월 1일 quota와 과금은 REST와 MCP가 다르다

quota tiering 문서가 열거한 GA 여덟 MCP 서버의 **Standard Tier는 제품별·프로젝트별 하루 최대 5,000 requests**이며 per-minute rate limit도 별도로 적용된다. 설정 문서에 GA endpoint로 포함된 People API는 이 여덟 서버 열거에는 들어 있지 않으므로 동일 quota가 자동 적용된다고 단정하지 않는다. MCP tool 하나가 여러 API call을 수행하면 여러 request로 계산될 수 있다. 한 번의 tool call을 한 번의 quota 소비로 가정한 capacity plan은 실제 사용량을 과소평가할 수 있다.[4]

**2027년 4월 1일**부터 모든 Cloud project에 standard usage limit가 집행되고 Scaled Tier 과금이 시작된다. Google은 그 날짜 전에는 Scaled Tier 사용을 과금하지 않는다고 명시한다. Standard Tier는 billing account 없이 무료이며 한도를 넘으면 window가 reset될 때까지 throttle된다. Scaled Tier 경로로 MCP quota를 높이려면 billing account를 연결해 **프로젝트 전체**를 Scaled Tier로 전환하고, 별도로 quota increase를 요청해야 한다. Scaled 등록만으로 한도가 자동 상승하지 않는다.

과금 경계도 같지 않다. **2027년 4월 1일부터** Scaled Tier REST는 API와 billing bucket별 daily no-charge allowance를 넘은 뒤 과금된다. 같은 날짜부터 Gmail·Calendar·Drive MCP는 Scaled Tier에서 무료 일일 허용량이 사라져 첫 successful request부터 과금된다. Docs·Sheets·Slides·Chat·Tasks MCP가 Standard quota 대상이라는 사실과, Scaled MCP 과금 대상이 세 제품이라는 사실을 구분해야 한다.

internal-use exception은 같은 Workspace 조직 내부의 eligible project가 **REST API와 MCP 서버 양쪽의 더 높은 project quota**를 요청할 수 있게 한다. 이는 billing account를 연결해 프로젝트 전체를 Scaled Tier로 전환하는 경로와 별개의 선택지이며, exception을 켜거나 Scaled Tier에 등록한 뒤에도 quota increase 요청은 따로 제출해야 한다. Scaled Tier를 선택할 때만 API별이 아니라 project 전체에 적용된다. 따라서 agent별 project 분리, 제품별 호출량, successful request, tool당 실제 request 배수를 비용 ledger에 남겨야 한다.

## 8. 마이그레이션은 endpoint 교체보다 운영 경계 검증이 먼저다

첫째, 모든 Workspace credential과 job을 **external agentic**, **internal agentic**, **non-agentic**으로 먼저 분류한 뒤 MCP, local `gwscli`, REST 실행면을 기록한다. 둘째, quota tiering 대상 여덟 서버와 People API GA endpoint를 구분해 production allowlist에 넣고 Keep과 Preview 두 서버는 별도 실험 목록으로 둔다. 셋째, 에이전트별 OAuth client와 최소 scope를 만들고 기존 범용 client의 재사용을 줄인다.

넷째, 같은 Gmail 초안 작성이나 Drive 공유 변경을 각 후보 경로에서 실행해 승인 화면, 관리자 차단, OAuth log, tool audit, revoke 결과를 비교한다. 이 검증은 토큰 효율을 추정하는 benchmark가 아니라 통제 경계가 실제로 닫히는지 확인하는 acceptance test다. 다섯째, Dashboard와 cost estimator에서 프로젝트별 1일·7일·30일 사용량을 확인하고 MCP tool당 request 배수를 반영한다.

마지막으로 두 시행일을 별도 gate로 둔다. **2027년 2월 1일 전**에는 external agentic direct REST 경로를 MCP 또는 `gwscli`로 옮기고 약관·보존 정책을 검토한다. internal agentic 경로는 의무 이전 대상이 아니므로 REST, MCP, `gwscli` 중 통제 요구에 맞는 실행면을 선택한다. **2027년 4월 1일 전**에는 Standard 한도 안에 남을 프로젝트, eligible internal-use exception으로 REST 또는 MCP quota 증액을 신청할 프로젝트, Scaled Tier로 전환할 프로젝트를 결정한다. REST를 일괄 폐기하는 계획보다 호출 주체, 승인, 감사, quota, 과금 책임을 각 실행면에 명확히 배치하는 계획이 이 변화의 취지에 가깝다.

## Sources

[1] https://workspace.google.com/blog/product-announcements/built-for-trust-and-control-new-ai-agent-protections-and-developer-tools-in-google-workspace
[2] https://developers.google.com/workspace/guides/configure-mcp-servers
[3] https://developers.google.com/workspace/guides/workspace-cli
[4] https://developers.google.com/workspace/guides/quota-usage-tiers
