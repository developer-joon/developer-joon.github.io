---
title: "Strands Box를 AgentCore Runtime에 배포할 때 정책이 끊기는 지점"
date: 2026-12-08 06:05:00 +09:00
categories: ["AI 에이전트"]
description: "Strands Box 프리뷰의 로컬 정책을 AgentCore Runtime V2로 옮길 때 microVM, Gateway egress, CloudWatch 결정 로그, attached storage 사이의 실제 집행 경계를 정리한다."
featured_image: "https://picsum.photos/seed/agentcore-runtime-strands-box-policy-deployment/1600/900"
tags: ["Amazon Bedrock AgentCore", "Strands Box", "Dogwood", "Sandbox", "Policy", "Preview"]
---

![구름 낀 노을 아래 검은 바위와 거친 파도가 맞닿은 해안](https://picsum.photos/seed/agentcore-runtime-strands-box-policy-deployment/1600/900)

AgentCore Runtime의 Strands Box 지원은 “샌드박스를 관리형 런타임에 올릴 수 있다”는 기능 추가다. AgentCore CLI로 Box 프로젝트를 만들고, 로컬에서 정책을 시험한 뒤, 같은 정책을 Runtime에 배포할 수 있다. 세션별 microVM 안에서 파일 경로·명령·HTTP 요청·MCP 도구 호출을 검사하고, 허용된 외부 요청은 AgentCore Gateway를 거치며, 허용·거부 결정은 CloudWatch Logs에 남는다.[1] 그러나 이 설명을 곧바로 “에이전트의 모든 행위가 하나의 정책으로 통제된다”로 읽으면 안 된다. 격리 계층, 정책 집행점, 자격증명, 저장소 권한은 서로 다른 계약이다.

출시 상태도 배포 계약에 명시한다. 공식 빠른 시작 문서는 Strands Box를 **preview**로 명시하며 기능과 명령이 GA 전까지 바뀔 수 있다고 경고한다.[2] 여기서 제시하는 범위는 프리뷰를 제한된 환경에서 평가하기 위한 배포·검증 설계다. 프로덕션 도입 완료를 주장하지 않는다. 실제 명령을 실행하거나 성능을 측정한 결과로 제시된 것도 없다.

## 두 겹의 경계를 하나로 부르지 말아야 한다

첫 번째 계층은 AgentCore Runtime session의 microVM이다. 세션끼리 실행 환경을 나누고, 프로세스와 메모리의 기본 격리 단위를 제공한다. 두 번째 계층은 그 안에서 동작하는 Strands Box와 Dogwood 정책이다. Box는 구체적인 행위를 정책 입력으로 바꿔 허용 또는 거부한다. microVM이 “어디에서 실행되는가”를 정한다면, Box는 “그 실행 환경 안에서 어떤 행위를 허용하는가”를 정한다.

이 구분은 장애 분석에도 중요하다. 다른 세션의 프로세스가 보이지 않는다는 사실로 현재 세션의 과도한 파일 읽기까지 차단됐다고 판단할 수 없다. 반대로 Box가 특정 파일 경로를 거부한다는 사실도 커널·가상화 경계의 결함을 보완한다는 뜻은 아니다. 운영 문서에는 최소한 다음 네 항목을 별도 통제로 기록해야 한다.

| 통제면 | 담당 계층 | 확인할 증거 |
|---|---|---|
| 세션 간 실행 격리 | Runtime microVM | platform version, session ID, 격리된 프로세스·파일 관찰 |
| 세션 내부 행위 정책 | Strands Box/Dogwood | 정책 버전, allow/deny decision, rule ID |
| 외부 연결과 비밀 주입 | Box Gateway·AgentCore Identity | target, host/path, credential binding, egress log |
| 데이터 저장소 접근 | EFS·S3·mount·IAM | mount 옵션, 파일 권한, bucket policy, KMS 권한 |

“샌드박스 활성화” 같은 단일 불리언은 이 네 상태를 표현하지 못한다. 배포 승인표에는 각각의 증거를 넣어야 한다.

## 로컬 정책과 배포 정책의 동일성을 우선 증명한다

빠른 시작의 장점은 CLI가 Box profile과 Dogwood policy를 프로젝트에 만들고, 로컬 개발과 Runtime 배포에 같은 정책 자산을 쓰게 한다는 점이다. 하지만 파일 이름이 같다고 실제 집행 계약까지 같아지는 것은 아니다. 로컬 컨테이너 엔진, 배포된 ARM64 이미지, Gateway target, 환경 변수, mount, Runtime role이 달라질 수 있다.

평가 파이프라인은 정책 파일의 해시만 비교하지 말고 다음 묶음을 하나의 배포 단위로 명시해야 한다.

1. Box profile과 모든 Dogwood policy 파일의 digest
2. 컨테이너 이미지 digest와 Runtime platform version
3. 허용 host에서 생성된 Gateway target 목록
4. Runtime execution role과 Identity credential provider의 식별자
5. 포함된 mount path와 외부 저장소 정책
6. CloudWatch log group, 보존 기간, 민감정보 마스킹 설정

로컬 검증에서는 허용 사례보다 거부 사례가 더 중요하다. 허용되지 않은 host, method, path, shell 명령, 파일 경로, MCP tool을 각각 호출해 모두 거부되는지 본다. 한 종류의 거부만 성공했다고 다른 집행점도 같은 정책을 읽는다고 추정하면 안 된다. 배포 후에는 동일한 거부 테스트를 Runtime에서 다시 수행하고, 같은 rule ID가 CloudWatch 결정 로그에 기록되는지 대조한다.

## Runtime V2와 리전은 배포 전 조건이다

Box 프로젝트는 AgentCore Runtime platform version V2를 요구한다. 빠른 시작은 배포 템플릿이 Python container Runtime을 V2로 만들며, 로컬 테스트에는 Docker·Podman·Finch 중 하나가 필요하지만 배포 이미지는 CodeBuild에서 만들 수 있다고 설명한다.[2] 이 요구사항은 단순한 권장 옵션에 그치지 않는다. 기존 V1 Runtime에 정책 파일만 추가하는 방식으로는 같은 배포 계약이 되지 않는다.

AgentCore의 현재 리전 문서는 V2의 아키텍처와 리전 지원을 별도로 나열한다.[3] Box는 ARM64 V2 경로를 전제로 하므로 “AgentCore가 제공되는 리전”과 “내 이미지 아키텍처로 Box를 배포할 수 있는 리전”을 구분해야 한다. 매니페스트 기준 지원 대상은 미국 동부 2개와 오리건, 프랑크푸르트·아일랜드·런던·밀라노·파리·스페인·스톡홀름, 말레이시아·뭄바이·싱가포르·시드니·태국·도쿄·서울, 캐나다 중부, 상파울루다. 이 목록을 코드에 영구 명시하기보다 배포 시점 문서와 계정에서 다시 조회해야 한다.

ARM64 호환성도 별도 게이트다. 네이티브 라이브러리, 사내 보안 에이전트, 브라우저 바이너리, 멀티스테이지 빌드의 base image가 ARM64를 지원하지 않으면 정책 평가 전에 컨테이너 자체가 실패한다. CI에서는 `linux/arm64` 이미지를 빌드하고 이미지 manifest의 아키텍처를 읽은 뒤, 최소 시작 테스트를 통과시켜야 한다. 여기서 성공한 것은 기동 가능성이지 정책 의미의 동등성을 증명하지 않는다.

## Gateway egress 뒤 목적지 신뢰를 어떻게 검증할까

기본 `contained` 모드에서 외부 요청은 Box profile이 허용한 host로 제한되고, Runtime별 Box Gateway를 통해 나간다. `private-vpc` 모드는 여기에 인터넷 경로가 없는 VPC를 더한다. 빠른 시작 문서는 Bedrock과 허용 host가 Gateway target이 되며, Memory 호출도 정책 검사를 받는다고 설명한다.[2]

Gateway는 비밀을 agent 환경에 직접 주지 않고 허용된 요청에 붙일 수 있다. 이는 credential 유출면을 줄이지만, 허용 규칙의 범위가 넓으면 효과가 약해진다. `api.example.com` 전체를 허용하는 대신 가능한 경우 host, HTTP method, path, tool을 좁혀야 한다. 리다이렉트, DNS 변화, 프록시 우회, IP 직접 호출, URL 인코딩 같은 변형도 거부 테스트에 포함한다.

`private-vpc`도 만능 차단 장치가 아니다. VPC endpoint, NAT, Transit Gateway, peering, 사내 DNS가 연결돼 있다면 실질적인 도달 범위는 라우팅과 보안 그룹이 결정한다. “인터넷 route 없음”과 “허용된 목적지만 도달 가능”은 다른 주장이다. VPC flow log와 Gateway decision log를 correlation ID로 연결해야 정책이 허용한 요청이 실제로 어느 네트워크 경로를 탔는지 확인할 수 있다.

문서가 예시로 제시하는 월 약 88달러는 특정 private VPC 구성에 대한 CLI **추정치**다. 세 개 AZ를 쓰면 더 높아질 수 있고 VPC는 stack 삭제 뒤에도 남을 수 있다.[2] 이 숫자를 Box의 일반 월 가격으로 인용하면 안 된다. Runtime, CodeBuild, Memory, Gateway, CloudWatch Logs, Bedrock model call도 각각 과금될 수 있다.

발표와 빠른 시작에는 Box 적용 전후의 처리량, p95 지연, cold start, 운영시간 절감 수치가 없다. 그래서 성능 효과는 **미공개**로 둔다. 파일·명령·HTTP·MCP별로 같은 fixture를 Box 미적용/적용에 각각 실행해 `전체 시간 - model/tool 자체 시간`의 차이와 p95를 기록하고, 배포 작업은 policy 변경부터 Runtime 거부 테스트 완료까지의 lead time으로 잰다. 월 추정식은 `Runtime CPU·memory + Gateway 요청 + Memory + model token + CloudWatch 수집·저장·조회 + VPC endpoint/NAT·데이터 처리 + CodeBuild`다. 88달러는 이 식의 한 private-vpc 예시일 뿐 대입 기본값이 아니다.

## attached storage에서 정책이 끊긴다

가장 중요한 공백은 attached storage다. 빠른 시작은 CLI가 attached storage를 Box profile에 자동 추가하지 않으며, storage가 나중에 mount될 수 있다면 Box 시작 전에 mount path selector를 넣어야 한다고 설명한다. path가 profile에 없으면 프로젝트는 배포되더라도 agent는 storage를 사용할 수 없다.[2]

더 근본적인 경계는 허용 이후다. Strands Box가 mount path 접근을 허용하면, 그 저장소 안의 세밀한 권한은 EFS access point, POSIX uid/gid와 mode, S3 IAM·bucket policy, KMS key policy 같은 저장소 통제가 맡는다. 하나의 넓은 mount를 허용한 뒤 Box가 그 내부의 모든 tenant 파일을 안전하게 구분해 줄 것이라고 기대해서는 안 된다.

따라서 tenant 격리는 경로 문자열 규칙만으로 설계하지 않는다. tenant별 access point나 bucket prefix, 서로 다른 role/session policy, 별도 KMS key 같은 저장소 원시 통제를 결합한다. symlink와 bind mount, 상대 경로, 경로 정규화, mount 시점 변화도 테스트한다. 이 글의 범위는 기존 macOS 로컬 경로 중첩 취약점과 다르다. 해당 CVE의 영향 판별이나 버전 패치 절차를 반복하지 않고, 관리형 Runtime 배포에서 정책 책임이 저장소 계층으로 넘어가는 지점만 다룬다.

## 로그가 있어도 감사 증거가 되려면 조건이 필요하다

Box는 allow와 deny 결정을 CloudWatch Logs에 남긴다.[1] 오픈소스 소개는 Dogwood Local Engine이 파일·shell·Python·HTTP·MCP의 여러 집행점에서 이전 행위의 기록까지 고려할 수 있다고 설명한다.[4] 이 특성은 “파일을 읽은 뒤 외부로 전송”처럼 시간 순서가 있는 정책에 유용하다.

그러나 로그가 존재한다는 사실만으로 감사 체계가 완성되지는 않는다. 빠른 시작은 Box Gateway application log가 요청·응답 본문을 담을 수 있고 90일 보존될 수 있다고 경고한다.[2] 민감한 prompt, tool 인자, API 응답이 로그에 남는지 확인하고, 필요하면 application logging을 끄거나 중앙 수집 단계에서 마스킹해야 한다. 끄는 경우에는 조사 가능성이 줄어드는 만큼 별도의 최소 decision record가 필요하다.

권장 decision record에는 `session_id`, `trace_id`, `policy_digest`, `rule_id`, `enforcement_point`, `resource`, `decision`, `reason`, `runtime_image_digest`, `gateway_target`을 넣는다. 원문 payload는 별도 승인을 받은 경우에만 저장하며 기본 항목에서 제외한다. 로그 보존 기간과 KMS key, 읽기 권한, export destination도 배포 코드로 관리한다.

편의성의 이득은 policy와 배포 template를 함께 옮기고 decision log를 한 경로에서 읽는 데 있다. 반면 V1·x86_64 Runtime은 V2·ARM64 이미지로 다시 빌드해야 하고, mount·Gateway·role은 자동 이관되지 않는다. rollback은 preview 정책만 이전 digest로 되돌리는 경우와 Runtime V2 전체를 되돌리는 경우를 나눈다. 후자는 V1에 Box를 남길 수 없으므로, 트래픽을 기존 비-Box Runtime으로 명시적으로 전환한 뒤 새 V2 resource와 잔존 VPC를 제거하는 배포 전략이 필요하다.

## 프리뷰 승인 기준

제한된 프리뷰 도입은 다음 조건을 모두 만족할 때만 진행하는 편이 안전하다.

- 대상 리전에서 ARM64 Runtime V2와 컨테이너가 실제로 기동한다.
- 로컬과 배포 환경의 profile·policy digest가 일치한다.
- 파일, 명령, HTTP, MCP 각각에 허용·거부 회귀 테스트가 있다.
- Gateway target과 실제 VPC route를 별도 목록으로 검토한다.
- agent가 실물 credential을 읽지 못하며 허용 요청에만 비밀이 주입된다.
- attached storage는 tenant별 저장소 권한으로 다시 제한된다.
- allow/deny 로그를 policy version과 image digest에 연결할 수 있다.
- 로그 본문과 보존 기간이 개인정보·기밀 정책에 맞는다.
- CLI 명령과 API가 바뀔 수 있는 preview임을 배포 정책이 반영한다.
- private-vpc 잔존 자원과 전체 서비스 비용을 정리 절차로 확인한다.
- 같은 fixture에서 p95 추가 지연과 policy 변경 lead time이 팀이 정한 예산 이내이고, 30일 비용 추정치와 실제 청구 차이가 허용 오차 이내다.

Strands Box의 가치는 “완전한 샌드박스”라는 한 단어에 있지 않다. 로컬에서 검토한 행위 정책을 관리형 session, Gateway egress, 결정 로그로 옮길 수 있다는 데 있다. 동시에 그 계약은 Runtime 버전, 네트워크, 자격증명, attached storage 경계에서 구분된다. 프리뷰 평가는 각 계층의 거부 대상과 다른 통제로 책임이 넘어가는 지점을 증거로 설명할 수 있을 때 합격시킨다. 기능 활성화만으로는 부족하다.

따라서 지금 선택은 전면 도입이 아니라 **제한된 pilot**이다. ARM64 이식이나 attached-storage 분리가 막히면 wait하고, 위 거부 테스트 전부 통과·p95/lead-time 예산 충족·한 청구 주기 reconciliation 완료를 exit criterion으로 삼아 adopt 여부를 다시 결정한다.

이 증거 묶음은 배포 때 한 번 만들고 끝내지 않는다. image, policy, role, Gateway target, mount 중 하나가 바뀔 때마다 동일한 거부 테스트를 다시 실행하고 이전 승인 상태를 무효화해야 한다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/agentcore-runtime-strands-box/
[2] https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-get-started-box.html
[3] https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agentcore-regions.html
[4] https://aws.amazon.com/blogs/opensource/introducing-strands-box-ai-agent-sandboxes-powered-by-dogwood
