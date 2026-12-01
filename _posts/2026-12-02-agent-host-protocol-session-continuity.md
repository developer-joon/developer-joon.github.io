---
title: 'Agent Host Protocol 해부: MCP와 다른 세션 연속성 계층'
date: 2026-12-02 04:00:00 +0900
categories: ["AI 에이전트"]
description: '여러 클라이언트가 장기 실행 에이전트 세션을 공유하고 재연결하는 Agent Host Protocol의 상태 동기화 계약, MCP와의 계층 차이, persistence 경계를 공식 샘플로 설명한다.'
featured_image: 'https://picsum.photos/seed/agent-host-protocol-session-continuity/1600/900'
tags: [agent-host-protocol, ahp, mcp, ai-agent, session-continuity, multi-client, reconciliation]
---

![유리창 너머 겹쳐 보이는 도시 첨탑과 실내](https://picsum.photos/seed/agent-host-protocol-session-continuity/1600/900)

에이전트가 몇 분짜리 채팅을 넘어 몇 시간 동안 코드를 수정하고 테스트를 기다리기 시작하면, 실행 중인 세션은 독립된 호스트에 남고 여러 화면이 같은 상태를 공유해야 한다. 그래야 노트북을 닫은 뒤 휴대전화에서 확인하거나, 웹 앱에서 시작한 작업을 IDE에서 검토하고, 한 클라이언트의 연결이 끊긴 동안 다른 클라이언트가 승인을 처리할 수 있다.

Agent Host Protocol(AHP)은 이 경계를 위해 만들어진 공개 프로토콜이다. GitHub는 VS Code, Copilot 앱, 모바일, 클라우드 사이의 일회성 통합을 공통 언어로 바꾸기 위해 AHP를 설계했다고 설명한다. 서버는 세션의 권위 있는 상태를 보유하고, 여러 클라이언트는 같은 에이전트·이력·상태를 구독한다.[1] 다만 “창을 닫아도 이어진다”는 문장을 곧바로 프로세스 장애 복구나 디스크 내구성 보장으로 읽으면 안 된다. 이 글은 AHP가 실제로 표준화하는 범위와 호스트 구현자가 별도로 책임져야 할 범위를 나눈다.

범위도 먼저 고정한다. 이 글은 2026년 12월 2일 기준 공식 문서의 여러 버전에 공통된 상태 동기화 모델과 contrib 저장소의 AHP 1.0 샘플을 설명한다. draft 문서의 추가 기능과 정확한 필드·메서드는 실제 연결에서 협상된 프로토콜 버전에 따라 달라질 수 있다.

## AHP가 푸는 문제는 N:M 세션 연결이다

기존 IDE 확장 안에 에이전트 harness를 넣으면 구현은 단순하지만 에이전트의 생명도 IDE 창에 묶인다. 창을 닫거나 앱을 업데이트하면 확장 프로세스가 끝나고, 원격 개발 환경마다 별도 통합이 필요하다. 클라이언트가 늘어날수록 각 앱이 각 에이전트 백엔드에 직접 붙는 N:M 통합 문제가 생긴다. AHP는 에이전트 호스트를 독립 서버로 두고 클라이언트와 호스트 사이의 언어를 하나로 만든다.[1]

핵심 추상화는 URI로 식별하는 `channel`이다. 루트 카탈로그, 세션, 채팅, 터미널, changeset이 각각 채널이 될 수 있다. 모든 명령과 알림의 매개변수에는 최상위 `channel`이 있어 서버나 프록시가 메시지 종류와 채널만 보고 라우팅할 수 있다. 각 채널은 불변 상태 트리를 가지며, 상태 변경은 typed action과 reducer를 통해 일어난다. 서버와 클라이언트가 같은 reducer를 적용하면 동일한 action 순서에서 같은 화면 상태로 수렴할 수 있다.[2]

이 설계에서 프로토콜의 대상은 에이전트의 사고 방식이 아니다. 어떤 모델이 계획을 세우는지, 도구를 몇 번 재시도하는지, 메모리를 어떻게 압축하는지는 harness의 문제다. AHP는 클라이언트가 세션 목록, 대화 진행, 도구 호출, 승인, 터미널, 변경사항을 표시하고 조작하는 데 필요한 상태와 명령을 다룬다. 따라서 AHP 지원은 에이전트 행동의 이식성을 자동 보장하지 않는다. 같은 세션 UI를 연결해도 호스트별 모델, 도구, 정책, 저장 방식은 다를 수 있다.

## MCP와 AHP는 대체재가 아니라 서로 다른 계층이다

MCP는 AI 애플리케이션이 외부 데이터 source, 도구, prompt 기반 workflow에 연결되는 공개 표준이다.[3] 반면 AHP는 에이전트 세션을 실행하는 호스트와 그 세션을 보여 주는 클라이언트 사이의 계약이다. 질문으로 구분하면 선명하다. “GitHub 검색 도구를 어떻게 발견하고 호출하는가”는 MCP 쪽이고, “그 도구 호출이 어느 세션의 어느 turn에서 시작됐으며 휴대전화 승인 뒤 IDE에 어떤 상태로 보이는가”는 AHP 쪽이다.

| 관점 | MCP | AHP |
| --- | --- | --- |
| 연결 경계 | AI 애플리케이션·agent와 외부 server | agent host와 IDE·웹·모바일·CLI client |
| 중심 객체 | tools, resources/data sources, prompts·workflows와 그 발견·호출[3] | sessions, chats, actions, snapshots, subscriptions |
| 주된 목적 | 외부 능력과 context 연결 | 장기 세션의 표시·조작·다중 client 동기화 |
| 구현 책임 | server transport, 도구 발견과 호출 | authoritative state, action 순서, reconnect와 reconciliation |

AHP 문서는 MCP를 다시 규정하지 않는다고 명시한다. 호스트가 MCP server의 이름, 아이콘, 활성 범위, 실행 상태, 인증 필요 상태처럼 클라이언트가 표시하고 조작할 정보만 `McpServerCustomization`으로 정규화한다. 실제 MCP 연결 관리, `command`·`args`·`env`, transport, 도구 발견, 요청 fan-out은 호스트가 감싼 agent harness의 책임이다.[4] 필요하면 AHP의 `mcp://` side-channel이 MCP App을 렌더링하는 클라이언트와 upstream server 사이의 일부 메시지를 중계하지만, 이것도 MCP 자체를 AHP로 대체한다는 뜻은 아니다.

운영 아키텍처에서는 두 계층을 함께 그려야 한다. 바깥쪽에는 여러 AHP client가 agent host의 세션 상태를 구독하고, 안쪽에는 harness가 여러 MCP server에 연결한다. MCP 인증이 필요하면 호스트는 그 사실을 AHP 상태로 올려 클라이언트가 인증 화면을 열게 할 수 있다. 그러나 credential 저장, 실제 OAuth 교환, MCP server trust와 tool authorization을 AHP 상태 동기화가 대신 해결해 주지는 않는다.

## Snapshot과 ordered action이 같은 화면을 만든다

클라이언트가 채널을 구독하면 먼저 현재 상태의 snapshot을 받고, 이후 상태를 점진적으로 바꾸는 action envelope를 받는다. 호스트는 채널별 authoritative state를 가진다. action에는 서버 순서가 붙고, 구독한 클라이언트들은 그 순서대로 같은 reducer를 적용한다. 긴 tool output이나 이미지는 상태 트리에 모두 넣지 않고 reference로 두고 필요할 때 가져올 수 있어, 초기 구독 비용을 통제할 수 있다.[2]

예를 들어 Client A가 새 메시지를 보내고 Client B가 같은 세션에서 도구 실행을 승인한다고 하자. 두 동작을 각 화면의 임의 로컬 상태에 바로 확정하면 도착 순서에 따라 화면이 갈라질 수 있다. AHP에서는 서버가 두 action의 권위 있는 순서를 정해 다시 방송한다. 채팅 delta, tool call 시작, confirmation 대기, 완료도 모두 세션 상태에 반영되는 action 흐름으로 표현할 수 있다. 새로 접속한 Client C는 오래된 UI event를 처음부터 재생할 필요 없이 snapshot에서 시작한 뒤 새 action만 적용한다.

이 모델은 event sourcing과 닮았지만 같은 보장을 자동으로 갖는 것은 아니다. 프로토콜 action log가 영구 감사 원장이라는 뜻도 아니고, reducer state가 비즈니스 데이터의 source of truth라는 뜻도 아니다. 운영자는 세션 상태, 모델 transcript, 작업공간 파일, 승인 기록, 감사 로그의 저장소와 보존 기간을 별도로 정의해야 한다. AHP가 정하는 것은 클라이언트가 관찰하는 상태 전이의 계약이지 조직의 전체 데이터 보존 정책이 아니다.

## Write-ahead와 reconciliation은 낙관적 UI를 안전하게 되돌린다

네트워크 왕복이 끝날 때까지 입력창을 멈추면 원격 세션 UI는 둔해진다. AHP client는 자신이 만든 action을 `pendingActions`에 넣고 optimistic state에 먼저 적용할 수 있다. 이후 서버가 같은 action을 echo하면 confirmed state로 확정한다. 그 사이 다른 client나 서버가 만든 action이 도착하면 confirmed state에 먼저 적용한 뒤 남은 pending action을 다시 얹는다. 서버가 action을 거부하면 해당 optimistic effect를 제거하고 이유를 사용자에게 보여 줄 수 있다.[5]

여기서 “write-ahead”는 클라이언트가 서버보다 최종 권위가 있다는 뜻이 아니다. 화면에서 먼저 보일 뿐, commit 순서와 허용 여부는 호스트가 결정한다. 그래서 클라이언트는 pending, confirmed, rejected를 구분해야 한다. 승인 버튼을 눌렀다는 로컬 표시와 호스트가 실제 승인을 수락했다는 상태를 같은 색과 문구로 표현하면 사용자는 아직 확정되지 않은 행위를 완료로 오해한다.

충돌 처리도 만능 자동 병합으로 과장하면 안 된다. 채팅 append나 서로 다른 객체의 상태 변경은 rebase하기 쉽지만, 같은 설정값을 동시에 바꾸거나 삭제된 객체를 수정하는 action은 명시적인 reducer 규칙과 rejection 정책이 필요하다. 구현 검토에서는 action의 idempotency, origin, 서버 sequence, 중복 echo, out-of-order 수신, 거부 후 rollback을 테스트해야 한다. reducer가 순수 함수인지와 동일 입력에서 결정적인지도 클라이언트 간 수렴의 전제다.

## Reconnect는 host survival이나 persistence와 다르다

재연결은 전송 연결이 끊겼다가 같은 논리적 호스트에 다시 붙는 문제다. 클라이언트가 `lastSeenServerSeq`와 구독 목록을 담아 `reconnect`를 요청하면, 호스트는 보유한 replay 범위 안의 누락 action을 순서대로 돌려줄 수 있다. gap이 replay buffer보다 오래됐다면 최신 snapshot으로 다시 맞출 수 있다.[6] GitHub의 설명도 불안정한 네트워크에서 queued action을 보내고 서버의 reconciliation과 acknowledgement를 기다리는 흐름을 AHP의 장점으로 든다.[1]

단, 일반 subscription의 protocol notification은 재생되지 않는다. 클라이언트는 재연결 뒤 `listSessions`처럼 현재 목록을 다시 조회해야 한다. telemetry batch 같은 다른 누락 notification도 버려질 수 있고, stateless channel에서 놓친 메시지는 복구되지 않을 수 있다.[6]

그러나 다음 세 보장은 분리해야 한다.

1. **Reconnect**: WebSocket이나 transport가 끊겨도 client가 동일 host에 다시 연결해 상태를 맞춘다.
2. **Host survival**: IDE 창이 닫혀도 별도 host process 또는 cloud service가 계속 실행된다.
3. **Persistence와 recovery**: host process나 machine이 종료된 뒤에도 durable store에서 session, journal, workspace를 복구한다.

AHP는 첫 번째의 통신 계약을 제공하고, 독립 host 배치는 두 번째를 가능하게 한다. 세 번째는 구현 선택이다. in-memory host가 AHP를 정확히 구현해도 process가 죽으면 세션은 사라질 수 있다. 반대로 디스크에 snapshot만 저장하고 replay journal의 commit 순서를 잘못 처리하면 재시작 뒤 client가 중복 action을 보거나 확정된 동작을 잃을 수 있다. “AHP라서 영속적”이 아니라, durable state와 복구 절차를 갖춘 AHP host라야 process 장애를 넘는다.

검증 시나리오도 경계별로 나눈다. 네트워크만 차단한 뒤 missed action이 순서대로 수렴하는지, client를 종료했다가 다시 열어 snapshot이 같은지, host process를 강제 종료한 뒤 session이 복구되는지, machine 재부팅 뒤 workspace와 승인 기록이 일치하는지를 각각 시험한다. 앞의 두 테스트 통과로 뒤의 두 보장을 주장해서는 안 된다.

## 공식 샘플은 최소 host에서 persistence 순으로 읽는다

여기서부터는 공식 문서 전체의 최신 draft 기능이 아니라, 검토한 contrib revision의 AHP 1.0 host lifecycle 구현 범위다. `ahp-server-core`도 자신의 범위를 transport-independent AHP 1.0 host lifecycle logic으로 명시한다.[7]

공식 contrib 저장소는 학습 경로를 의도적으로 두 단계로 나눈다. `minimal-chat-host`는 고정된 in-memory session과 chat 하나로 initialization, subscription, `chat/turnStarted`, streamed text를 보여 준다. replay, tool, persistence, 정적 UI는 없다. 약 800줄 규모의 Rust 예제로 프로토콜 골격만 추적하기 좋다.[8]

그 다음에는 `ahp-server-core`와 `ahp-server-ws`에서 subscription, reconnect/replay, ordered action, 상태 전이를 publish하기 전에 commit하는 규칙을 본다. 영속성이 필요할 때 `ahp-server-redb`를 추가한다. `advanced-workspace-host`는 redb, workspace tool, 승인, 모델 API, 선택적 웹 UI를 조합한다. 브라우저 client인 `ahp-chat`은 접속, 구독, 재연결, streamed text와 tool approval을 보여 준다.[8]

공식 샘플은 이번 검토에서 실행하지 않았다. 다음 명령은 로컬 재현의 출발점이다.

```bash
# 제안 1: 최소 host와 deterministic fixture로 protocol 흐름 확인
cargo run -p deterministic-openai -- --bind 127.0.0.1:8899
# 별도 터미널에서 저장소 README의 minimal-chat-host 실행 절차를 따른다.

# 제안 2: persistence가 포함된 전체 demo 확인
cargo run -p advanced-workspace-host -- --demo
```

최소 예제에서는 `initialize → subscribe → snapshot → ordered action`만 추적한다. 고급 예제에서는 브라우저 두 개를 연결하고 한쪽을 끊은 동안 다른 쪽에서 메시지나 승인을 만든 뒤 재연결한다. 마지막으로 host process를 종료하고 다시 시작해 세션이 복원되는지 확인한다. 이 마지막 결과가 reconnect가 아니라 redb persistence의 효과라는 점을 기록해야 한다. API key가 필요한 production endpoint보다 deterministic fixture를 먼저 쓰면 protocol 문제와 모델 응답 변동을 분리할 수 있다.

## 도입 판단은 기능 목록보다 실패 경계로 한다

AHP가 필요한 팀은 “에이전트가 도구를 쓴다”보다 “하나의 장기 세션을 여러 화면과 운영 주체가 공유한다”는 요구가 있는 팀이다. 단일 CLI process에서 끝나는 짧은 작업이라면 자체 event stream이 더 단순할 수 있다. 반대로 IDE, 웹, 모바일, 자동화가 같은 실행을 관찰하고 승인해야 한다면 공통 session state와 ordered action 계약의 가치가 커진다.

도입 전에는 먼저 host의 권위 범위를 정한다. session과 channel identifier가 재시작 뒤에도 안정적인지, action을 publish하기 전에 어디에 commit하는지, replay buffer가 얼마나 긴지, 오래된 gap에서 snapshot fallback이 가능한지, pending action을 재연결 때 재전송할지 폐기할지 문서화한다. 다중 client 테스트에는 동시 메시지, 중복 승인, 느린 subscriber, 순서가 바뀐 packet, 거부된 action, snapshot 중간 disconnect를 포함한다.

보안과 운영도 프로토콜 이름에 위임하지 않는다. client 인증과 권한, session별 접근 제어, MCP credential 처리, tool approval, workspace 격리, audit retention은 별도 정책이다. AHP가 MCP server의 상태를 화면에 노출할 수 있어도 server 자체의 신뢰성과 권한을 보증하지 않는다.[4] 또한 공개 프로토콜이라는 사실과 모든 구현이 지금 완전히 상호운용된다는 주장은 다르다. capability negotiation, custom method, `_meta` 확장은 유용하지만 구현별 의존성을 늘릴 수 있으므로 표준 필드와 확장 필드를 구분해 관측해야 한다.[1]

결국 세션 연속성은 하나의 기능이 아니라 네 개의 연결된 계약이다. host가 계속 살아 있는가, 상태가 durable하게 저장되는가, 재연결 client가 snapshot과 ordered action으로 수렴하는가, 여러 client의 낙관적 변경이 authoritative stream과 reconciliation되는가를 따로 증명해야 한다. AHP는 이 가운데 client와 host 사이의 공통 언어를 제공한다. 나머지는 배포 구조, 저장소, 복구 runbook, 권한 모델로 완성해야 한다.

## Sources

[1] https://github.blog/engineering/engineering-principles/building-the-agent-host-protocol-for-sessions-that-continue-across-devices/
[2] https://microsoft.github.io/agent-host-protocol/guide/what-is-ahp
[3] https://modelcontextprotocol.io/docs/2026-07-28/getting-started/intro
[4] https://microsoft.github.io/agent-host-protocol/guide/mcp
[5] https://microsoft.github.io/agent-host-protocol/guide/reconciliation.html
[6] https://microsoft.github.io/agent-host-protocol/specification/lifecycle.html
[7] https://raw.githubusercontent.com/microsoft/agent-host-protocol-contrib/cfdd74a4b9aa5710d2bee3ebbdac587f7a13f3e5/crates/ahp-server-core/README.md
[8] https://raw.githubusercontent.com/microsoft/agent-host-protocol-contrib/cfdd74a4b9aa5710d2bee3ebbdac587f7a13f3e5/README.md
