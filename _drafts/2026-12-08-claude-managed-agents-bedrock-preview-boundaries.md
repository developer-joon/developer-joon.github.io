---
title: "Claude Managed Agents on Bedrock: 완전 관리형이어도 고객이 책임지는 것"
date: 2026-12-08 06:15:00 +09:00
categories: ["AI 에이전트"]
description: "Claude Managed Agents의 관리형 control plane과 고객 계정의 tool runner를 분리해 IAM, OS·네트워크 권한, session data 보존, preview 제한을 운영 책임표로 정리한다."
featured_image: "https://picsum.photos/seed/claude-managed-agents-bedrock-preview-boundaries/1600/900"
tags: ["Claude Managed Agents", "Amazon Bedrock", "AgentCore Runtime", "IAM", "Tool Runner", "Preview"]
---

![노을빛 아래 바다에서 파도가 길게 솟아오른다](https://picsum.photos/seed/claude-managed-agents-bedrock-preview-boundaries/1600/900)

Claude Managed Agents for Amazon Bedrock는 Anthropic이 Claude용으로 만든 agent harness를 Bedrock의 관리형 서비스로 제공하는 public preview다. AWS가 agent loop와 Claude model call을 운영하고 stateful session의 대화를 이어 준다. bash·file built-in tool call은 고객 계정의 AgentCore Runtime 또는 고객이 직접 띄운 tool runner로 전달되고, MCP call은 고객의 AgentCore Gateway를 통과한다.[1] 따라서 “완전 관리형”은 control plane과 loop를 직접 구현하지 않는다는 뜻이다. tool 실행 권한은 여전히 고객 책임이다.

공식 문서는 요청이 `/anthropic/v1/` 아래의 Managed Agents API 형태를 따르고, Anthropic API key 대신 AWS IAM credential과 SigV4를 사용한다고 설명한다. 애플리케이션은 서명된 요청을 Bedrock에 보내고, Bedrock은 agent loop를 실행한 뒤 built-in tool call을 고객 tool runner로 보낸다.[2] 이 데이터 흐름의 설계 질문은 “관리형 판단이 고객 환경에서 어떤 권한으로 실행되는가”다. 모델 데모의 영리함은 권한 경계를 답하지 못한다.

검토 범위는 IAM·데이터·비용·결손 기능의 운영 계약이다. 공식 자료에는 자체 harness 대비 task 완료시간, tool-call p95, 운영 인력 절감의 비교 결과가 없다. 따라서 성능·생산성 효과는 미공개다. pilot에서는 동일한 승인 fixture로 `session 생성→완료`, tool 왕복 p95, 실패 후 복구시간, harness 유지보수 시간을 기존 방식과 비교해야 한다.

## 관리형 control plane과 고객 data plane

책임을 두 면으로 나누면 구조가 선명해진다.

**Bedrock이 관리하는 면**에는 Claude model invocation, agent loop, session orchestration, Managed Agents API, Bedrock에 저장되는 session transcript·event·memory가 있다. 고객은 harness 서버를 패치하거나 확장할 필요가 없다.

**고객이 관리하는 면**에는 tool runner image 또는 self-hosted process, runner의 IAM role, OS user, network route, mount, environment variable, AgentCore Gateway target, 연결된 business system의 권한이 있다. 모델이 만든 명령이 실제 파일과 API에 미치는 영향은 이 면에서 결정된다.

| 행위 | 제어 주체 | 고객이 확인할 것 |
|---|---|---|
| agent plan·loop | Amazon Bedrock 관리형 control plane | model ID, session, retention mode, API 권한 |
| bash·file 실행 | AgentCore Runtime 또는 self-hosted runner | image, OS user, IAM role, mount, network |
| MCP 도구 호출 | 고객 AgentCore Gateway | target, credential, authorization, audit log |
| session 데이터 저장 | Amazon Bedrock | 삭제 주기, project 접근, retention mode |
| tool 결과 저장 | 고객 runner·S3·외부 시스템 | 저장 위치, 암호화, tenant 격리, 삭제 |

이 표의 어느 한 칸도 “fully managed”라는 제품 문구로 사라지지 않는다.

## fresh container에서 command 권한을 어디까지 줄일까

AgentCore Runtime을 tool runner로 선택하면 session마다 격리된 실행 환경을 만들 수 있다. 그러나 fresh container라는 사실만으로 bash 명령마다 정책 언어의 허용 목록 검사가 적용되지는 않는다. 명령은 container의 OS user, filesystem, network, IAM credential이 허용하는 범위에서 실행된다.

예를 들어 runner role에 `s3:*`가 있고 여러 tenant bucket에 도달할 수 있다면, 관리형 loop가 생성한 shell 또는 SDK 호출도 그 권한을 쓸 수 있다. container가 새로 생성돼도 광범위한 IAM 권한은 그대로다. `/workspace`만 필요하지만 host 또는 공용 S3 prefix를 mount했다면 file tool도 필요 이상으로 넓은 데이터를 읽을 수 있다.

최소 권한 설계는 다음 순서가 적절하다.

1. project·업무 유형별로 runner를 구분한다.
2. root가 아닌 전용 OS user로 실행하고 read-only root filesystem을 검토한다.
3. 작업 디렉터리와 임시 디렉터리만 쓰기 가능하게 한다.
4. Runtime role은 tool별 action과 resource로 좁힌다.
5. session별 S3 prefix와 KMS context를 사용한다.
6. 외부 egress를 허용 host·port로 제한한다.
7. Gateway에서 credential을 주입하고 agent 환경에는 두지 않는다.
8. 위험한 tool은 별도의 승인·policy 계층 뒤에 둔다.

self-hosted runner를 쓰면 책임이 더 커진다. host 패치, process 격리, credential rotation, 로그, autoscaling, 재시작, 디스크 정리까지 고객이 운영한다. 개발자 노트북에서 runner를 띄워 production workflow를 연결하는 방식은 파일과 로그인 세션을 agent에 노출할 수 있으므로 피해야 한다.

## IAM과 SigV4가 해결하는 범위

Anthropic API key 없이 IAM과 SigV4로 Managed Agents endpoint를 호출하는 것은 AWS의 계정·role·CloudTrail 통제에 통합된다는 장점이 있다.[2] 하지만 endpoint 호출 권한과 tool 실행 권한은 다르다. 사용자가 agent session을 만들 수 있다는 이유만으로 runner role의 모든 도구를 사용할 수 있어서는 안 된다.

호출자는 project·agent·session API 권한을 가져야 하고, Bedrock이 runner에 접근할 때 사용할 role은 별도 trust policy를 가져야 한다. Gateway target마다 downstream credential과 scope를 구분한다. 사람의 IAM identity, 서비스의 invocation role, runner execution role, tool provider credential을 한 role 또는 secret로 합치지 않는다.

preview 문서는 project 안에 별도 user isolation이 없다고 설명한다. project의 IAM permission이 agent, session, memory store를 누가 보고 쓸 수 있는지 결정한다. Runtime에 mount된 S3 Files 같은 storage는 해당 Runtime과 role을 공유하는 모든 session·사용자에게 보일 수 있어 session별 folder가 필요하다.[3] 이는 application-level tenant isolation을 고객이 설계해야 한다는 의미다.

권한 테스트에는 허용 사례만 넣지 않는다. 다른 session folder 읽기, 다른 project session 조회, 승인되지 않은 Gateway tool 호출, runner metadata와 environment secret 읽기, 외부 host 접속을 각각 시도해 거부를 확인한다. 거부가 IAM, filesystem, network, Gateway 중 어디서 발생했는지도 기록한다.

## 데이터가 AWS에 남는다는 말의 정확한 의미

제품 페이지는 agentic input/output data가 AWS 안에 유지된다고 설명한다.[4] 이는 Anthropic API key로 Anthropic endpoint를 직접 호출하는 구조와 다른 중요한 경계다. 하지만 “AWS 안”은 “저장되지 않음” 또는 “우리 계정에만 있음”과 같은 말이 아니다.

공식 문서는 session transcript, event, memory store가 사용자가 삭제할 때까지 Amazon Bedrock에 보존된다고 설명한다.[2] tool runner가 만든 파일과 tool 결과는 고객의 Runtime storage, S3 또는 downstream system에도 남을 수 있다. model retention mode도 별도 적용된다. 따라서 데이터 지도에는 다음 복사본을 모두 표시해야 한다.

- Managed Agents session transcript와 event
- Bedrock model processing·retention 경로
- AgentCore Runtime local/managed storage
- S3 Files와 별도 artifact bucket
- AgentCore Gateway·CloudWatch log
- downstream SaaS 또는 database의 tool 결과
- CI/CD, support, 보안 수집 시스템으로 export된 로그

session 삭제 API를 호출했다고 downstream artifact까지 삭제됐다고 가정하면 안 된다. 삭제 runbook은 각 저장소의 식별자와 보존 정책을 연결해야 한다. transcript를 장기 기억으로 사용할지, 업무 완료 후 즉시 지울지, 법적 보존이 필요한지 상태별로 정한다.

## preview에서 사용할 수 없는 기능이 설계를 바꾼다

Claude Managed Agents는 14개 리전의 preview다. 버지니아 북부·오하이오·오리건, 캐나다 중부, 상파울루, 프랑크푸르트·아일랜드·런던·스톡홀름, 뭄바이·서울·싱가포르·시드니·도쿄가 문서에 나열돼 있다.[3] endpoint 리전과 AgentCore Runtime runner 리전도 맞춰야 한다.

preview 제한은 단순한 체크박스만으로 다룰 수 없다.

- model은 endpoint 리전에서 제공되는 Claude inference profile ID로 지정해야 하며 bare model name은 거부된다.
- `web_fetch`와 `web_search` built-in tool은 사용할 수 없다. 검색이 필요하면 AgentCore Gateway의 Web Search Tool 같은 대체 경로가 필요하다.
- MCP server URL을 직접 넣는 대신 AgentCore Gateway target으로 연결해야 한다.
- environments API가 없고 built-in tool은 고객 Runtime 또는 고객 runner에서 실행한다.
- files API, vaults, session budgets, Anthropic skills API 등 일부 기능이 없거나 다른 방식으로 구성돼야 한다.
- create 작업은 idempotent하지 않으므로 timeout 뒤 무조건 재시도하기 전에 agent나 session 목록을 확인해야 한다.[3]

이 차이는 기존 Anthropic Managed Agents client를 그대로 바꾸는 마이그레이션을 어렵게 한다. 호환성 표를 만들고 사용 중인 endpoint, model name, tool type, files, vault, budget, idempotency 동작을 하나씩 대조해야 한다. API path 모양이 비슷하다는 사실은 기능 동등성을 보장하지 않는다.

전환 편의성은 agent loop를 직접 운영하지 않는 대신 AWS endpoint·IAM·inference profile로 인증과 모델 선택을 통합하는 데 있다. 비용은 반대로 여러 meter로 갈라진다. 월 추정식은 `Claude 입력·출력 token + AgentCore Runtime CPU·memory + Gateway operation + S3/ECR + CloudWatch 수집·보존·조회 + downstream API`이며, preview의 Managed Agents 자체 fee만 0이다.[1] 공개 자료에는 GA service fee가 없으므로 그 항목은 0으로 추정하지 말고 `미정`으로 둔다.

## built-in tool과 MCP tool의 위험이 다르다

bash·file tool은 runner 내부의 OS 경계를 사용한다. 공격면은 shell command, path traversal, symlink, package install, credential file, network client다. image를 불변으로 만들고 session workspace를 폐기하며, 패키지 설치와 privilege escalation을 차단해야 한다.

MCP tool은 Gateway를 통해 business API를 호출한다. 공격면은 tool schema, argument validation, downstream authorization, confused deputy, credential scope다. agent가 `refund`, `delete`, `publish` 같은 고위험 tool을 선택할 수 있다면 deterministic policy와 사람 승인을 추가해야 한다. 모델의 plan을 승인 신호로 사용하지 않는다.

두 종류의 tool을 같은 “tool permission”으로 합치면 조사도 어려워진다. 감사 로그는 `session_id`, `tool_type`, `tool_name`, `runner_or_gateway`, `principal`, `resource`, `decision`, `request_id`, `result_status`를 공통 필드로 남기되 OS command와 API action을 별도 schema로 저장한다.

## 비용 0이라는 표현도 범위를 좁혀야 한다

preview 기간에는 Claude Managed Agents 서비스 자체의 추가 요금이 없지만, Claude model usage, AgentCore Runtime, S3, ECR, CloudWatch 등 사용한 리소스는 별도 과금된다.[1] 자체 fee가 없다는 말을 총비용 0으로 바꾸면 안 된다. GA에서 가격이 바뀔 수도 있다.

비용 원장은 model token, Runtime CPU·memory, storage, image registry, Gateway operation, log ingestion·retention, downstream API를 따로 계산한다. session이 길게 유지되거나 tool retry가 반복될 때 어느 meter가 증가하는지 alarm을 둔다. 서비스 fee가 추가되는 GA 시점에는 원장 schema를 바꾸지 않고 새 meter만 넣을 수 있어야 한다.

## 운영 수명주기

생성 단계에서는 project, agent, runner image, role, gateway target을 immutable release manifest로 묶는다. create가 idempotent하지 않으므로 client-generated operation ID와 read-after-timeout 절차를 둔다.

실행 단계에서는 session마다 tenant와 workspace를 매핑하고, model·runner·Gateway에 같은 correlation ID를 전달한다. 위험 tool은 policy와 승인 뒤에 둔다. max duration, token, tool-call 횟수는 서비스의 native budget이 없더라도 application에서 강제한다.

종료 단계에서는 runner workspace를 폐기하고, session transcript와 artifact의 보존 상태를 업무 규칙에 따라 처리한다. 실패한 삭제는 재시도 queue와 조사 대상에 남긴다. “session closed”와 “data deleted”를 하나의 상태로 만들지 않는다.

rollback은 API client만 이전 endpoint로 돌리는 일이 아니다. 새 session 생성을 중단하고 진행 중 session을 종료한 뒤, runner·Gateway credential을 회수하고 transcript/memory와 tool artifact의 보존 결정을 실행해야 한다. 기존 harness로 복귀할 수 있도록 tool schema와 업무 상태를 AWS 전용 session ID에서 분리하고, 이중 운영 기간에는 side effect idempotency key를 공유한다.

## preview를 졸업시킬 증거

- preview와 Third-Party Content 조건을 법무·보안이 검토했는가.
- control plane과 tool execution 책임을 아키텍처 그림에서 구분했는가.
- runner가 root가 아니며 image·role·network·mount가 최소 권한인가.
- project 내부 user isolation 부재를 tenant 설계가 보완하는가.
- session별 S3 folder와 KMS·IAM 경계가 있는가.
- built-in tool과 MCP tool의 거부 테스트가 각각 있는가.
- transcript·event·memory와 tool artifact의 보존·삭제가 연결돼 있는가.
- 14개 preview 리전과 inference profile ID를 배포 시점에 확인하는가.
- 빠진 API와 non-idempotent create에 대체 workflow가 있는가.
- model·Runtime·storage·Gateway·log 비용을 별도로 추적하는가.
- 동일 fixture에서 완료시간·tool p95·복구시간·운영시간과 월 비용이 기존 harness 대비 승인 예산 안에 드는가.

Claude Managed Agents가 줄여 주는 일은 harness와 agent loop의 구축·운영이다. 고객에게 남는 일은 agent가 현실 세계에 손을 뻗는 순간의 권한과 데이터 수명주기다. 관리형 control plane과 고객 tool runner를 구분해 보면 “완전 관리형”의 실제 경계가 보인다. production 판단은 IAM, OS, network, storage, audit evidence로 그 경계를 얼마나 좁힐 수 있는지에 달려 있다. 모델 데모는 이 판단을 대신하지 못한다.

현재 상태에서는 비가역 side effect가 없는 업무만 **pilot**한다. 필수 기능이 결손이거나 project 격리를 보완할 수 없으면 wait한다. 30일 동안 권한 거부 테스트 100% 통과, 미삭제 artifact 0건, p95·복구시간·월 비용 예산 충족을 확인한 뒤에만 adopt 범위를 넓힌다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/claude-managed-agents-amazon-bedrock-preview/
[2] https://docs.aws.amazon.com/bedrock/latest/userguide/claude-managed-agents-bedrock.html
[3] https://docs.aws.amazon.com/bedrock/latest/userguide/claude-managed-agents-bedrock-limitations.html
[4] https://aws.amazon.com/bedrock/claude-managed-agents/
