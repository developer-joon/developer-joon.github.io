---
title: 'Amazon Q Developer의 MCP·코드리뷰 취약점 5종: 실제 로드된 런타임을 검증하라'
date: 2026-12-08 01:55:00 +0900
categories: ["개발/보안"]
description: 'Amazon Q Developer IDE 플러그인과 Language Servers for AWS 런타임 버전을 분리해 조사하고, 5개 CVE의 서로 다른 영향 범위와 오프라인·고정·fallback 환경의 패치 및 재시작 후 검증 절차를 정리한다.'
featured_image: 'https://picsum.photos/seed/amazon-q-developer-runtime-cves/1600/900'
tags: [amazon-q-developer, aws, mcp, language-server, vscode, jetbrains, cve, supply-chain, security]
---

![물가에서 자전거 옆에 선 사람의 실루엣](https://picsum.photos/seed/amazon-q-developer-runtime-cves/1600/900)

Amazon Q Developer IDE 플러그인을 최신으로 올렸다는 보고만으로 이번 취약점 대응을 끝내면 안 된다. AWS가 2026년 12월 1일 공개한 보안 공지의 직접 대상은 플러그인 껍데기가 아니라 그 안에서 AI 코딩 기능을 수행하는 **Language Servers for AWS 런타임**이다. 이 런타임은 npm에서는 `@aws/lsp-codewhisperer`라는 별도 패키지로 배포된다. Visual Studio Code, JetBrains, Eclipse, Visual Studio 플러그인이 이 런타임을 사용하지만, 플러그인 버전과 실제 로드된 런타임 버전은 서로 다른 번호 체계를 쓴다.[1]

더구나 정상적인 온라인 환경에서는 IDE 시작 시 최신 호환 런타임을 내려받는 반면, 네트워크가 막혔거나 특정 버전을 pin했거나 다운로드 실패 뒤 bundled fallback을 사용하는 환경은 자동 갱신되지 않을 수 있다. 그러므로 대응 완료에는 마켓플레이스 업데이트 이후의 실행 증거가 필요하다. **IDE를 완전히 재시작한 뒤 실제 프로세스가 Language Servers for AWS 1.81.0 이상, npm 대응 버전으로는 `@aws/lsp-codewhisperer` 0.0.130 이상을 로드했다는 증거를 남기는 것**이다. 1.81.0은 다섯 취약점 각각의 최초 수정 버전을 모두 포함하는 공통 기준선이다.[1][2]

이 글은 공격 재현법을 다루지 않는다. 자산을 찾고, 노출 조건을 분류하고, 패치된 런타임을 신뢰 가능한 경로로 배포하고, 재시작 후 실제 로딩 상태를 검증하는 방어 절차에 집중한다.

## 먼저 다섯 CVE를 한 묶음으로 오해하지 않는다

다섯 항목은 모두 같은 런타임에서 발견됐지만 조건과 영향 버전이 다르다. “Amazon Q를 설치한 모든 개발자가 같은 방식으로 공격받는다”거나 “모두 원격 무상호작용 RCE다”라고 요약하면 잘못이다.

| CVE | 핵심 경계 | 영향 범위 | 최초 수정 버전 |
|---|---|---|---|
| CVE-2026-137931 | 이전에 승인한 workspace MCP 서버의 consent fingerprint가 병합된 환경변수와 header 전부를 포함하지 않음 | Language Servers 1.65.0 이상 1.78.0 미만, npm 0.0.113 이상 0.0.127 미만. registry mode가 켜져 있고 승인된 npm·PyPI MCP 서버 구성이 관련됨 | 1.78.0 / 0.0.127 |
| CVE-2026-137932 | 같은 이름의 MCP 서버에 대해 fingerprint와 workspace를 모두 요구하지 않고 둘 중 하나만 맞아도 이전 승인을 재사용 | Language Servers 1.65.0 이상 1.71.0 미만, npm 0.0.113 이상 0.0.120 미만 | 1.71.0 / 0.0.120 |
| CVE-2026-137933 | 코드리뷰 도구가 agent가 준 파일 경로를 shell command에 넘길 때 특수문자를 무력화하지 않음 | Language Servers 1.81.0 미만, npm 0.0.65 이상 0.0.130 미만. Amazon Q IDE 플러그인 중 **VS Code와 JetBrains만 해당** | 1.81.0 / 0.0.130 |
| CVE-2026-137934 | shell command 도구의 workspace 경계 검사에서 symbolic link를 해석하지 않음 | Language Servers 1.81.0 미만, npm 0.0.33 이상 0.0.130 미만. 입증된 우회는 read-only로 분류된 명령에 관한 것 | 1.81.0 / 0.0.130 |
| CVE-2026-137935 | 아직 존재하지 않는 외부 target을 가리키는 workspace 내부 symbolic link를 내부 경로로 취급 | Language Servers 1.69.0 이상 1.74.0 미만, npm 0.0.117 이상 0.0.123 미만. target 파일은 없어야 하고 parent는 존재하며 쓰기 가능해야 함 | 1.74.0 / 0.0.123 |

이 표의 “최초 수정”은 최소 판정용이다. 예를 들어 1.78.0은 CVE-2026-137931을 고치지만 1.81.0에서 고친 코드리뷰·shell command 문제는 그 범위 밖이다. 다섯 항목을 한 번에 닫으려면 1.81.0/0.0.130 이상을 공통 하한으로 삼아야 한다. 반대로 모든 과거 버전을 “이번 다섯 CVE에 전부 영향”이라고 표시해서도 안 된다. 1.71.0은 CVE-2026-137932 범위에서는 수정됐고, 1.74.0은 CVE-2026-137935 범위에서는 수정됐다.[1]

AWS는 1.65.0보다 이른 버전에는 앞선 CVE-2026-12957이, 1.69.0보다 이른 버전에는 CVE-2026-12958이 별도로 관련될 수 있다고 적었다. 즉 이번 표의 구간보다 낮다는 이유만으로 “이번 CVE 범위 밖이니 안전”이라고 판정하면 안 된다. 오래된 런타임은 이전 공지까지 이어서 평가해야 한다.[1]

## 영향의 강도를 정확히 읽는다

### MCP 동의 문제 두 건

CVE-2026-137931과 CVE-2026-137932는 “MCP 기능을 켜기만 하면 즉시 실행”되는 문제가 아니다. 전자는 registry mode와 이전에 승인한 workspace 범위 npm·PyPI 서버, 그리고 해당 서버 구성의 환경변수를 바꿀 수 있는 행위자가 필요하다. 직접 program과 arguments를 지정한 구성이나 container image를 지정한 구성은 이 특정 항목의 비영향 조건이다. 후자는 동일한 서버 이름 아래에서 같은 workspace의 구성을 바꾸거나, 상대 명령을 포함한 승인 구성을 다른 workspace로 복사해 이전 승인을 재사용하는 경계다. 두 경우 모두 개발자가 과거에 무엇을 승인했는지와 저장소의 MCP 설정을 누가 바꿀 수 있는지가 자산 판정의 핵심이다.[1]

패치 뒤에는 “승인 창이 다시 뜬다”는 감각적 확인만 하지 않는다. 중앙 MCP registry 사용 여부, workspace 설정 파일의 변경 이력, 승인된 서버 이름·package registry·workspace 범위, 상대 경로 command 사용 여부를 우선 목록화한다. 의심스러운 저장소에서는 MCP server를 실행해 보지 말고 설정 변경을 격리해 검토한다. 패치가 없는 동안 동의 기록 삭제나 MCP 비활성화를 임시 위험 축소로 고려할 수는 있지만, AWS 공지는 공식 workaround가 없다고 명시한다. 이를 패치의 대체 수단으로 기록하면 안 된다.[1]

### 코드리뷰 명령 처리 문제

CVE-2026-137933은 VS Code와 JetBrains 플러그인이 등록하는 코드리뷰 도구에만 해당하며 Eclipse와 Visual Studio는 그 도구를 등록하지 않아 비영향이라고 AWS가 구분했다. 또한 발생 경로에는 사용자의 명시적 코드리뷰 요청이 필수 조건으로 들어가지 않는다. 사용자가 조작된 content가 있는 workspace를 열었고 agent가 해당 경로를 처리하는 흐름이 중요하다.[1]

이 때문에 “우리 팀은 Q의 코드리뷰 버튼을 쓰지 않는다”만으로 비영향 처리하면 부족하다. VS Code·JetBrains 설치 여부, agentic chat 사용, 신뢰하지 않는 저장소를 여는 개발 흐름을 함께 본다. 동시에 Eclipse·Visual Studio 사용자에게 이 코드리뷰 CVE를 그대로 적용해 공포를 키우지 않는다. 그 IDE도 다른 네 항목의 조건은 따로 판정해야 한다.

### symbolic link 경계 문제 두 건

CVE-2026-137934에서 입증된 범위는 shell command 도구가 read-only로 분류한 명령이 symbolic link를 따라 workspace 밖 파일을 읽고, 기대했던 승인 prompt를 건너뛸 수 있다는 것이다. 수정·파괴·network 가능으로 분류된 명령은 계속 승인이 필요했다. 읽은 내용은 chat에 반환되지만, **그 사실만으로 공격자에게 외부 전송됐다고 단정할 수는 없다.** chat 내용의 보관·전송 정책과 사용 계층은 별도로 조사해야 한다. “임의 파일 읽기 가능성”과 “외부 유출이 입증됨”을 사고 보고서에서 구분해야 한다.[1]

CVE-2026-137935는 write 경계지만 기존 target을 조용히 덮는 일반 취약점으로 넓혀 쓰면 안 된다. workspace 안의 dangling symbolic link가 아직 없는 외부 파일을 가리키고, 그 parent가 존재하며 개발자 권한으로 쓸 수 있을 때 agentic chat file tool이 승인 없이 새 파일을 만들 수 있었던 조건이다. 기존 target이 없어야 한다는 제한을 보존한다.[1]

## 자산 조사는 플러그인과 런타임을 두 열로 나눈다

인벤토리의 한 행은 최소한 다음 필드를 가져야 한다.

| 필드 | 기록할 값 |
|---|---|
| 사용자·단말 | 관리 ID, OS, IDE 종류와 IDE 버전 |
| 플러그인 | Amazon Q Developer 플러그인 ID와 설치 버전, 설치 source |
| 실제 런타임 | Language Servers for AWS 버전, npm 대응 버전, 실행 파일 또는 bundle의 검증된 경로 |
| 선택 경로 | 온라인 다운로드 cache, 조직 pin, plugin bundled fallback, 수동 sideload 중 무엇인지 |
| 네트워크 | language server 배포 endpoint 접근 가능 여부, proxy·TLS inspection 결과 |
| 기능 | MCP registry mode, workspace MCP, agentic chat, 코드리뷰 도구 등록 여부 |
| 증거 | IDE 재시작 시각, log 파일, package metadata hash, 검증자 |

VS Code에서는 `code --list-extensions --show-versions`가 플러그인 자산을 찾는 출발점이 될 수 있다. 그러나 출력값은 설치된 extension 버전이며 현재 Language Server 버전은 별도 증거에서 확인한다. JetBrains도 Settings/Plugins에서 보이는 Amazon Q 버전을 런타임 버전 칸에 복사하면 안 된다.

실제 런타임은 **재시작 직후의 Amazon Q 로그와 시작된 process가 참조한 artifact**로 확인한다. VS Code는 Output panel의 Amazon Q 관련 channel을, JetBrains는 IDE log를 검토할 수 있다. AWS 문서는 방화벽·proxy 문제 조사에서도 VS Code Output panel과 JetBrains log를 공식 확인 지점으로 안내한다.[3] 로그에는 대화 내용, 파일 경로, 명령 출력, 계정·resource 정보가 포함될 수 있으므로 중앙 수집 전에 민감정보 취급 정책을 적용한다.

버전 문자열만 검색해 다른 cache의 오래된 파일을 잘못 집지 않도록 다음 순서를 지킨다.

1. IDE를 완전히 종료해 기존 language server process가 사라졌는지 확인한다.
2. IDE를 시작하고 Amazon Q가 초기화된 직후 로그의 선택 경로, 다운로드·검증 결과, fallback 전환 여부, 실행 경로와 version 정보를 보존한다.
3. 로그가 가리킨 **그 경로**의 package metadata를 읽어 `@aws/lsp-codewhisperer`와 `version`을 확인한다. 홈 디렉터리 전체에서 우연히 찾은 `package.json`은 실행 증거에서 제외한다.
4. 실행 중 process의 command line 또는 열린 파일이 같은 경로를 가리키는지 endpoint 관리 도구로 대조한다. 민감한 command argument는 보고서에서 마스킹한다.
5. `1.81.0`과 `0.0.130`의 mapping이 맞는지 AWS 공지와 대조하고, 더 최신 버전이면 그 버전의 release·package provenance도 기록한다.[1][2]

로그가 실제 runtime version이나 실행 경로를 충분히 보여 주지 않는 배포판이라면 “최신으로 추정”하지 않는다. 조직이 승인한 endpoint process inventory, plugin bundle 내부 manifest, 설치 관리 도구의 file inventory를 결합하고도 증명되지 않으면 상태를 `unknown`으로 두고 Amazon Q agentic 기능을 fail-closed로 제한한다.

## 온라인·오프라인·고정·fallback 설치를 각각 패치한다

### 일반 온라인 환경

플러그인을 최신 상태로 만든 뒤 IDE를 완전히 종료하고 다시 시작한다. AWS가 문서화한 language processing endpoint인 `https://aws-toolkit-language-servers.amazonaws.com/*`와 `https://aws-language-servers.us-east-1.amazonaws.com/*`가 proxy·firewall에서 허용되는지도 확인한다.[3] 단, 보안팀이 URL allowlist를 바꾸기 전에 데이터 perimeter와 TLS inspection 정책을 검토해야 한다. 단순히 모든 AWS domain을 광범위하게 여는 방식은 피한다.

재시작 후 다운로드 성공이 아니라 **새 런타임으로 process가 시작됐음**을 검증한다. 다운로드 cache에 0.0.130이 생겨도 기존 process가 0.0.129를 계속 실행 중인 상태는 미완료로 판정한다. 여러 IDE 창, Remote/Dev Container, VDI session이 각자 다른 extension host를 실행할 수 있으므로 사용 중인 실행 위치별로 증거를 남긴다.

### 망분리·오프라인 환경

인터넷이 없는 단말에서 마켓플레이스 갱신을 반복하는 것으로는 해결되지 않는다. 연결된 신뢰 구역에서 최신 Amazon Q 플러그인과 필요한 Language Servers artifact를 확보하고, 조직이 승인한 내부 저장소로 옮겨야 한다. 이때 package 이름·정확한 버전·배포 source·SHA-256·승인 시각을 manifest에 확정한다. 임의 mirror나 개인이 내려받은 archive를 바로 배포하지 않는다.

오프라인 설치의 승인 기준에는 다음을 넣는다.

- plugin package가 해당 IDE·OS·architecture와 호환되는가
- 포함 또는 별도 공급되는 `@aws/lsp-codewhisperer`가 0.0.130 이상인가
- Language Servers release가 1.81.0 이상에 대응하는가
- 조직 내부 저장소에서 원본 hash와 동일한가
- 설치 뒤 외부 다운로드 실패 때문에 더 오래된 bundled runtime으로 되돌아가지 않는가
- 새 세션 로그와 실행 process가 승인 artifact를 실제로 사용했는가

AWS release는 IDE 플러그인이 보통 시작 시 최신 호환 런타임을 로드하지만 네트워크 없는 설치는 자동 갱신되지 않을 수 있다고 경고한다.[2] 따라서 오프라인 배포는 “파일 전달”과 “실제 선택”을 별도 gate로 둔다. vendor가 지원하는 sideload 또는 조직 배포 기능을 사용하고, plugin 내부 파일을 임의로 덮어쓰는 방식은 update 무결성과 rollback을 깨뜨릴 수 있으므로 피한다.

### 버전 고정 환경

재현성을 위해 runtime을 pin한 조직은 pin 자체를 해제할 필요는 없다. 다만 pin 값을 취약 버전에서 **1.81.0/0.0.130 이상으로 갱신**하고, 정확한 artifact hash까지 갱신해야 한다. `latest`로 바꾸는 것은 긴급 대응에는 편하지만 이후 같은 build를 재현하지 못할 수 있다. 보안 기준선과 재현성 요구를 모두 만족하려면 검증한 구체 버전과 digest를 승인한다.

pin 설정이 사용자 설정, workspace 설정, 중앙 policy, 환경변수, startup argument 중 어디에서 오는지도 기록한다. 한 위치만 바꾸고 더 높은 우선순위의 policy가 옛 버전을 강제하면 재시작 뒤에도 취약 runtime이 선택될 수 있다. 변경 전후 effective configuration을 비교한다.

### bundled fallback 환경

VS Code 쪽에는 다운로드한 LSP가 실행되지 않을 때 extension에 포함된 JavaScript LSP로 다시 시작하는 fallback 설계가 도입됐다.[4] 이 경로는 방화벽이나 보안 제품이 다운로드 artifact를 막아도 기능을 살리는 장점이 있지만, 보안 대응에서는 “최신 파일을 내려받았다”는 사실이 실제 선택을 보장하지 않는 이유가 된다.

fallback 사용 단말은 plugin package 자체에 포함된 runtime의 package metadata를 확인한다. 다운로드 cache만 0.0.130으로 교체하고 bundled fallback이 더 낮은 버전이면 실패 시 다시 취약 버전을 로드할 수 있다. 반대로 bundle이 수정 버전이어도 실행 로그가 다운로드 cache의 옛 runtime을 골랐다면 역시 실패다. 정상 경로와 fallback 경로를 각각 한 번씩 검증하되, production workspace에서 고의로 artifact를 손상시키지 말고 격리된 test profile과 승인된 장애 주입 절차를 사용한다. 지원되는 fallback 교체 방법이 없다면 patched plugin package로 올리는 것이 원칙이다.

## 재시작 후 1.81.0/0.0.130 로딩을 완료 조건으로 만든다

변경 승인 티켓에는 다음과 같은 판정표를 붙일 수 있다.

| 검증 항목 | 통과 조건 |
|---|---|
| plugin inventory | 대상 IDE마다 현재 plugin 버전과 설치 source가 기록됨 |
| process 교체 | 업데이트 전 language server PID가 종료되고 재시작 뒤 새 process가 생성됨 |
| runtime version | 새 process가 Language Servers 1.81.0 이상에 대응하는 artifact를 사용 |
| npm package | 실행 artifact의 package metadata가 `@aws/lsp-codewhisperer` 0.0.130 이상 |
| 선택 경로 | online cache·pin·offline sideload·fallback 중 실제 선택 경로가 로그로 확인됨 |
| 네트워크 | 필요한 배포 endpoint 성공 또는 승인된 오프라인 경로 사용; 실패와 fallback이 숨겨지지 않음 |
| 기능 smoke | 신뢰된 빈 test workspace에서 Amazon Q 초기화가 성공하고 예기치 않은 MCP 실행·승인 재사용이 없음 |
| 증거 보존 | 로그·manifest·hash를 민감정보 제거 후 티켓에 연결 |

여기서 feature smoke test는 신뢰된 test workspace의 기능 회귀만 검증한다. 악의적 경로명이나 symbolic link payload, command injection 문자열을 production 개발자 PC에서 실행하지 않는다. 신뢰된 test workspace에서 language server가 시작되고 기본 chat 기능이 동작하며, 승인하지 않은 MCP server가 시작되지 않는지만 확인한다. 취약 동작의 negative test가 필요하면 vendor test나 격리된 보안 lab의 승인된 fixture를 사용한다.

검증 자동화는 버전 비교에서 문자열 비교를 피해야 한다. `1.9.0`과 `1.81.0`을 사전식으로 비교하면 잘못된 결론이 나올 수 있다. semantic version parser로 `>=1.81.0`, `>=0.0.130`을 각각 평가하고 prerelease는 조직 정책에 따라 stable 기준에서 제외한다. 두 값 가운데 하나만 확인되면 통과시키지 않는다. 플러그인 버전이 높다는 사실을 runtime field의 대체 증거로 허용해서도 안 된다.

## 패치 전후 조사에서 확인할 흔적

AWS 공지는 다섯 문제를 수정했고 최신 버전으로 올리라고 안내하지만, 이번 공지 자체는 실제 공격이 관찰됐다고 주장하지 않는다.[1] 2026년 12월 7일 공개된 CISA KEV JSON catalog에서도 이 다섯 CVE는 확인되지 않았다.[5] 이는 “악용이 없었다”는 증명이 아니라, 해당 시점에 **AWS의 공식 악용 확인과 CISA KEV 등재를 확인하지 못했다**는 경계다. 이후 catalog와 vendor 공지가 바뀔 수 있으므로 조사 보고서에는 확인 시각과 catalog version을 함께 남긴다.

개발자 단말의 자산 가치 때문에 패치 우선순위는 그대로 높다. 개발자 단말은 source code, cloud credential, signing key, package registry token에 접근할 수 있고 신뢰하지 않는 저장소를 여는 일이 잦다. 다음을 방어적으로 조사한다.

- 영향 기간에 열린 외부·fork·채용 과제 저장소와 그 commit hash
- `.amazonq` 등 MCP 관련 workspace 설정의 생성·변경 이력
- 이전 승인 이후 MCP server의 package, environment, header, 상대 command가 바뀐 기록
- agentic chat 또는 코드리뷰 도구가 실행된 시각과 비정상 child process
- workspace 내부 symbolic link와 외부 target, 새로 생성된 외부 파일
- chat transcript에 workspace 밖 파일 내용이 나타난 흔적
- 그 내용이 별도 network 도구나 후속 대화로 전송됐다는 추가 증거

마지막 두 항목은 독립적으로 판정한다. workspace 밖 파일이 chat에 읽혔다는 증거는 confidentiality incident 조사 사유지만 곧바로 공격자 수신을 증명하지 않는다. 실제 외부 유출 판정에는 network telemetry, 도구 호출 기록, service-side 보관 정책과 계정 활동 같은 추가 근거가 필요하다. 반대로 유출 증거가 아직 없다는 이유로 credential rotation 필요성을 자동 배제해서도 안 된다. 노출된 내용의 민감도와 후속 접근 가능성을 기준으로 사고대응팀이 결정한다.

## 운영팀용 우선순위

1. **즉시**: VS Code·JetBrains·Eclipse·Visual Studio의 Amazon Q 설치를 찾고 plugin과 runtime을 별도 열로 기록한다.
2. **즉시**: 실제 runtime이 1.81.0/0.0.130 미만이거나 unknown이면 신뢰하지 않는 workspace의 agentic 기능과 MCP 사용을 제한한다. 이것을 공식 workaround라고 부르지 않는다.
3. **패치**: 온라인은 endpoint·proxy를 점검해 최신 호환 runtime을 받게 하고, 오프라인은 검증된 artifact를 내부 배포하며, pin과 fallback도 함께 갱신한다.
4. **재시작**: IDE 창만 reload했다고 가정하지 말고 모든 extension host와 language server process가 교체됐는지 확인한다.
5. **검증**: 새 process의 실행 artifact에서 1.81.0/0.0.130 이상을 확인하고 hash·로그·선택 경로를 남긴다.
6. **조사**: 영향 기간의 MCP 승인, workspace 설정, child process, symbolic link, 외부 파일 읽기·생성을 점검한다.
7. **지속 관리**: 런타임 버전을 endpoint inventory에 정기 수집하고, plugin 업데이트 성공과 runtime 선택 성공을 별도 지표로 만든다.

이번 공지의 가장 중요한 교훈은 AI IDE 보조 도구도 하나의 package가 아니라는 점이다. marketplace plugin, 시작 시 내려받는 runtime, 조직이 pin한 build, 오프라인 bundle, 실패 시 선택되는 fallback이 서로 다른 release cadence를 가질 수 있다. 취약점 대응은 가장 눈에 잘 보이는 버전이 아니라 **실제로 실행된 구성요소**에서 끝나야 한다.

## Sources

[1] https://aws.amazon.com/security/security-bulletins/2026-206-aws/
[2] https://github.com/Amazon-Q-Developer/language-servers/releases/tag/v1.81.0
[3] https://docs.aws.amazon.com/amazonq/latest/qdeveloper-ug/firewall.html
[4] https://github.com/aws/aws-toolkit-vscode/pull/7421
[5] https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json
