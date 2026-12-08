---
title: 'Eclipse용 Google Antigravity 도입 가이드: Compare 편집기와 백그라운드 서브에이전트의 결합'
date: 2026-12-08 00:15:00 +0900
categories: ["AI 에이전트"]
description: 'Eclipse의 Compare 편집기, 구현 계획, 백그라운드 서브에이전트, 터미널 컨텍스트를 레거시 Java 운영에 적용하기 위한 도입 전 검증 절차와 샌드박스·미저장 버퍼·신뢰 제어의 경계를 정리한다.'
featured_image: 'https://picsum.photos/seed/google-antigravity-eclipse-subagents/1600/900'
tags: [google-antigravity, eclipse, gemini, java, osgi, subagent, sandbox, code-review]
---

![빠르게 달리는 기수와 말의 흑백 장면](https://picsum.photos/seed/google-antigravity-eclipse-subagents/1600/900)

Google은 2026년 12월 3일 Eclipse용 Antigravity 확장 프로그램을 발표했다. 핵심은 채팅창 하나를 더 붙이는 데 있지 않다. Eclipse 안에서 구현 계획을 보고, 백그라운드 서브에이전트에 탐색과 수정을 나누고, 제안된 변경을 네이티브 Compare 편집기로 검토하는 흐름을 한곳에 묶었다는 점이다. Google은 미저장 dirty buffer와 동시 편집을 덮어쓰지 않으며, 검토 대기 상태가 IDE 재시작 뒤에도 유지된다고 설명한다.[1]

설치 가능한 제품이라는 사실도 확인할 수 있다. 공식 Eclipse 안내는 Eclipse 2026-06 이상과 macOS·Linux·Windows를 전제로 Marketplace에서 `Google Antigravity`를 찾아 설치하고 재시작하라고 안내한다. 개인 Google 계정 또는 Gemini Enterprise가 활성화된 기업 계정으로 로그인해야 하며, 처음 열 때 프로젝트 폴더를 신뢰하는 절차가 있다.[2] Eclipse Marketplace의 실제 항목은 개발 상태를 `Production/Stable`, 라이선스를 `Commercial`, 조직을 Google LLC로 표시한다.[3]

여기서 출발점이 되는 경계가 있다. **Marketplace에 등록돼 공개 설치가 가능하다는 사실은 확장 프로그램이 오픈소스라는 뜻이 아니다.** 확인한 공식 자료는 Antigravity 확장이나 기반 Gemini 모델의 소스 코드·가중치 공개를 발표하지 않는다. 따라서 이 글은 “오픈소스 Eclipse AI 플러그인” 소개와 구분해, 상용 에이전트 확장을 기존 Eclipse 작업 흐름에 넣을 때 무엇을 검증해야 하는지 다룬다.

또 하나의 경계도 분명히 한다. 아래 절차는 이 글을 위해 실제 기업 저장소에서 실행한 결과가 아니라 **도입 전 실습·검증안**이다. 특정 Eclipse 플러그인, 사내 Maven 저장소, PDE/OSGi 빌드, 오래된 JDK 조합에서 정상 작동했다고 주장하지 않는다. 기능 설명은 공식 문서에 근거하고, 운영 판단과 체크리스트는 그 기능을 레거시 Java 환경에 적용하기 위한 제안이다.

## 왜 Eclipse에서는 Compare가 에이전트의 핵심 인터페이스인가

Eclipse 사용자는 이미 Compare 편집기를 버전 관리, 로컬 히스토리, 충돌 해결에 사용한다. 공식 Eclipse 문서는 Compare 편집기에서 차이를 순회하고, 강조된 변경을 한쪽 리소스에서 다른 쪽으로 복사하며, 편집 결과를 저장할 수 있다고 설명한다. 공통 조상이 있으면 3-way 비교도 가능하다.[4] Antigravity가 제안 변경을 이 표면에 올린다는 것은 낯선 AI 전용 diff 창 대신 기존 검토 습관을 재사용할 수 있다는 의미다.

하지만 “Compare에 보인다”와 “안전하게 반영됐다”는 같은 말이 아니다. Compare 편집기는 변경을 읽고 선택적으로 옮기는 인터페이스다. 제안 코드가 비즈니스 규칙을 지키는지, OSGi export 범위를 깨지 않는지, XML descriptor와 Java 코드가 함께 바뀌어야 하는지는 사람이 판정해야 한다. 한 줄 accept/reject가 쉬워질수록 검토 단위가 지나치게 잘게 쪼개질 위험도 있다. 메서드 한 줄은 맞아 보여도 같은 변경 묶음의 `MANIFEST.MF`, `feature.xml`, SQL, 테스트 fixture가 빠졌다면 전체 패치는 불완전하다.

따라서 레거시 프로젝트에서는 diff를 세 층으로 나눠 보는 편이 낫다.

1. **텍스트 층**: 어떤 줄이 추가·삭제됐는가.
2. **빌드 층**: Maven/Gradle/PDE target platform과 생성물이 여전히 재현되는가.
3. **운영 층**: 배포 순서, DB·메시지·설정 호환성, 롤백 가능성이 유지되는가.

Antigravity와 Compare의 결합은 첫 번째 층을 빠르게 만든다. 두 번째와 세 번째 층까지 자동으로 증명하지는 않는다. 에이전트가 “테스트를 통과했다”고 보고해도 어떤 테스트 명령, 어떤 JDK, 어떤 profile, 어떤 target platform에서 실행했는지 기록이 없으면 운영 증거로 사용할 수 없다.

## 구현 계획에서 검토를 시작한다

Marketplace 설명은 다중 파일 변경 전에 구현 계획을 생성해 코드 작성 전 접근법을 검토할 수 있다고 안내한다. 또한 계획과 보고서를 artifact viewer에서 체크리스트와 파일 링크로 볼 수 있다고 설명한다.[3] 이 기능은 오래된 Java 저장소에서 특히 유용하다. 한 요구사항이 `*.java` 하나가 아니라 OSGi manifest, Eclipse extension point, Maven profile, SQL migration, 운영 스크립트까지 가로지를 수 있기 때문이다.

첫 요청은 “고쳐라”보다 “변경 지도를 만들어라”에 가까워야 한다. 예를 들어 Java 8 기반 플러그인의 HTTP client 교체라면 계획에 최소한 다음 질문을 포함시키는 방식을 제안한다.

- 실제 production entry point와 테스트용 entry point는 어디인가.
- OSGi import/export package와 bundle activation 순서가 바뀌는가.
- Tycho 또는 PDE target platform에서 새 의존성을 해석할 수 있는가.
- Java source/target level과 런타임 JRE가 새 라이브러리를 지원하는가.
- 설정 키, credential 위치, proxy·TLS 동작이 바뀌는가.
- 이전 bundle과 새 bundle이 한동안 공존할 수 있는가.
- 실패 시 어떤 artifact와 설정을 함께 되돌려야 하는가.

계획 승인은 코드 변경 허가가 아니라 탐색 방향에 대한 합의로 취급해야 한다. 계획에 없는 파일이 diff에 나타나면 추가 이유를 요구하고, 계획에 있던 검증이 최종 보고서에서 빠지면 작업 완료로 보지 않는다. 특히 “관련 코드를 정리했다” 같은 표현은 범위가 넓다. 변경 예상 파일, 금지 파일, 실행 가능한 명령, 외부 시스템 접근 여부를 명시해야 검토 가능한 계약이 된다.

## 서브에이전트 격리 방식을 고르는 기준

Antigravity의 Marketplace 설명은 부모 에이전트가 자식 에이전트를 만들고, 각 자식이 독립된 컨텍스트에서 일한 뒤 구조화된 요약을 돌려주는 방식을 설명한다. 작업공간 모드는 부모의 현재 폴더에서 직접 작업하는 `inherit`, 별도 Git worktree를 만드는 `branch`, 동기화된 공유 디렉터리에서 협업하는 `share`로 구분된다.[3]

이 세 모드는 속도보다 작업 충돌 방식을 규정하는 선택지다.

| 모드 | 레거시 Java에서의 적합한 용도 | 주요 위험 |
|---|---|---|
| `inherit` | 읽기 중심 탐색, 한 작업자의 좁은 수정 | 부모와 자식이 같은 파일을 건드려 dirty buffer·디스크 상태가 갈릴 수 있음 |
| `branch` | 독립 리팩터링, 대안 구현, 테스트 추가 | worktree에 없는 로컬 설정·생성물·IDE metadata 때문에 환경 차이가 날 수 있음 |
| `share` | 여러 전문 에이전트가 같은 산출물을 조립 | 누가 어느 파일을 소유하는지 불명확하면 동시 수정과 결과 덮어쓰기 발생 |

레거시 Java 저장소의 첫 도입에서는 `branch`를 기본 후보로 두고, 읽기 전용 조사만 `inherit`로 허용하는 정책이 비교적 설명하기 쉽다. 다만 `.project`, `.classpath`, `.settings`, PDE target definition, 사내 repository credential이 worktree마다 동일하게 해석되는지 확인해야 한다. “별도 worktree”는 Git 파일 충돌을 줄일 뿐, 외부 Maven 캐시·로컬 DB·동일 포트·공용 테스트 서버까지 격리하지 않는다.

업무 분할도 파일 수보다 실패 경계에 맞춰야 한다. 한 서브에이전트는 호출 그래프와 deprecated API를 조사하고, 다른 서브에이전트는 테스트 공백을 찾고, 또 다른 서브에이전트는 OSGi manifest와 배포 descriptor를 읽게 할 수 있다. 반면 세 에이전트가 같은 service class를 각각 “개선”하도록 하면 병렬성이 아니라 병합 비용만 늘어난다. 최종 쓰기 소유자는 하나로 두고, 나머지는 근거와 제안만 반환하게 하는 편이 안전하다.

## 샌드박스가 막는 것과 막지 못하는 것

Antigravity 권한 문서는 민감한 동작을 `Deny`, `Ask`, `Allow` 목록으로 평가하며 충돌 시 `Deny > Ask > Allow` 순서를 적용한다고 설명한다. 기본 preset에서는 터미널 명령을 샌드박스 안에서 실행하고, 작업공간과 임시 디렉터리 접근을 허용하며, 외부 실행이나 웹·MCP 접근에는 별도 승인을 요구한다. 문서는 프로젝트 폴더 안의 파일 접근을 기본 허용하면서 비작업공간 파일, 웹, MCP에는 더 좁은 승인 경계를 적용한다고 설명한다.[5]

이 구조는 유용하지만 “에이전트가 안전하다”는 포괄 보증으로 읽으면 안 된다. 작업공간 자체가 쓰기 가능하므로 에이전트는 그 안의 소스를 망가뜨릴 수 있다. 허용된 빌드 명령이 annotation processor, Maven plugin, Gradle task 또는 테스트 코드를 통해 추가 프로세스를 실행할 수도 있다. 사내 artifact repository를 네트워크 허용 목록에 넣으면 그 도메인으로 나가는 모든 요청의 의미가 자동으로 안전해지는 것도 아니다.

레거시 Java 환경에서는 다음 경계를 별도로 점검해야 한다.

- Maven `settings.xml`, Gradle credential, 사내 인증서가 작업공간 밖에 있는가.
- 빌드가 로컬 Docker daemon, Unix socket, Windows service, 원격 DB에 연결하는가.
- 테스트가 실제 운영과 닮은 공용 integration 환경을 수정하는가.
- code generation이 작업공간 밖 디렉터리 또는 공유 cache에 쓰는가.
- `mvn deploy`, `gradle publish`, `git push`, DB migration처럼 외부 상태를 바꾸는 명령이 명시적으로 `Ask` 또는 `Deny`인가.
- MCP 서버가 읽기 도구와 쓰기 도구를 같은 승인 범위에 노출하는가.

샌드박스 밖 실행을 한 번 승인하는 순간 그 명령은 호스트 권한과 네트워크를 사용할 수 있다. 그래서 허용 정책은 도구 이름만 보지 말고 인자와 대상까지 좁혀야 한다. `mvn` 전체를 허용하는 것과 특정 모듈의 `test` goal만 허용하는 것은 다르다. `git` 전체를 허용하면 read-only 상태 확인과 remote write가 같은 문을 쓸 수 있다. 원격 변경, 배포, publish, schema migration은 자동 실행 목록 밖에 두는 것이 좋다.

## 미저장 버퍼 보호와 복구 전략의 경계

Google 발표는 unsaved dirty buffer와 concurrent edit을 덮어쓰지 않는다고 설명한다.[1] Eclipse에서 오랫동안 파일을 열어 둔 채 수정하는 팀에는 중요한 기능이다. 에이전트가 디스크의 이전 내용에 패치를 적용하면서 사용자의 아직 저장하지 않은 코드를 지우는 상황을 줄일 수 있기 때문이다.

그러나 미저장 버퍼 보호와 변경 보존은 다르다. Eclipse의 Local History는 파일을 편집하고 저장할 때 상태를 보관하며, 현재 파일과 이전 revision을 비교하거나 이전 내용을 가져올 수 있다.[6] 저장하지 않은 내용은 같은 방식의 저장 시점 history가 아니다. 확장 기능이 dirty buffer를 보호한다고 해도 IDE crash, 플러그인 충돌, workspace metadata 손상, 사용자의 잘못된 merge까지 모두 복구해 준다는 보장은 없다.

실습에서는 일부러 충돌 조건을 만들어야 한다. 예를 들어 한 Java 파일을 저장하지 않은 상태로 두고, 같은 메서드를 수정하는 제안을 생성한 다음 다음 항목을 관찰한다.

1. 에이전트가 변경을 중단하는가, 새 diff로 나누는가, 또는 재기준화하는가.
2. Compare의 어느 쪽이 dirty buffer이고 어느 쪽이 agent proposal인지 식별 가능한가.
3. 한 변경 조각만 수락했을 때 나머지 미저장 편집이 유지되는가.
4. Eclipse를 재시작한 뒤 pending review와 dirty 상태가 각각 어떻게 복원되는가.
5. Local History와 Git diff에서 최종 파일의 출처를 추적할 수 있는가.

이 실험은 이 글에서 실행하지 않았다. 따라서 구체적인 UI 메시지나 모든 충돌 패턴의 결과를 주장하지 않는다. 실제 채택 전에는 팀이 사용하는 Eclipse 버전, EGit/PDE 플러그인, 파일 인코딩, line ending, formatter 조합으로 직접 확인해야 한다.

## `@terminal` 컨텍스트는 실패를 전달하지만 환경을 증명하지 않는다

Google 발표에 따르면 채팅에서 `@terminal`을 사용해 최근 command buffer, exit code, build failure를 컨텍스트로 불러올 수 있다.[1] 컴파일 오류를 복사해 붙이는 수고를 줄이고, 에이전트가 실패한 명령과 메시지를 같은 흐름에서 보게 하는 장점이 있다.

하지만 터미널 출력만으로 빌드 재현성이 생기지는 않는다. `mvn test`의 exit code가 0이어도 어떤 JDK가 선택됐는지, 활성 Maven profile이 무엇인지, 테스트가 cache 때문에 생략됐는지, 사내 repository에서 어떤 snapshot을 받았는지는 별도 증거가 필요하다. Eclipse launch configuration이 터미널의 환경변수와 다르면 IDE에서 성공하고 CI에서 실패하거나 그 반대가 될 수 있다.

레거시 Java 검증 보고서에는 최소한 다음 값을 함께 남기는 방식을 제안한다.

- Git commit 또는 worktree 기준점과 최종 diff
- Eclipse·JDK·Maven/Gradle/Tycho 버전
- 활성 profile, target platform, 주요 환경변수 이름
- 실행한 정확한 명령과 종료 코드
- 실행된 테스트 수, skip 수, 실패 수
- 외부 서비스와 fixture의 식별자
- 생성 artifact의 이름과 checksum

`@terminal`은 이 정보를 수집하는 입구가 될 수 있지만, 누락된 값을 자동으로 만들어 주지는 않는다. 에이전트의 자연어 요약보다 원 명령과 원 출력을 우선 증거로 취급해야 한다.

## 레거시 Java·OSGi에서 특히 조심할 운영 경계

### 1. 컴파일 성공과 런타임 resolution을 따로 확인한다

일반 Java 컴파일이 통과해도 OSGi에서는 `Import-Package`, `Require-Bundle`, package version range, fragment host가 맞지 않으면 runtime resolution이 실패할 수 있다. 에이전트에게 “의존성을 최신화하라”고만 요청하면 Maven dependency와 `MANIFEST.MF`가 어긋날 수 있다. PDE 또는 실제 OSGi container에서 bundle resolve와 activation을 별도 검증해야 한다.

### 2. 전체 저장소 검색 결과를 사실로 확정하지 않는다

오래된 시스템은 reflection, XML wiring, Eclipse extension point, class name 문자열, SQL stored procedure를 통해 호출된다. 정적 참조가 없다고 dead code로 삭제하면 안 된다. 삭제 제안에는 검색 범위, 동적 로딩 가능성, 운영 로그, 플러그인 registry 확인을 붙여야 한다.

### 3. 생성 파일과 원본 파일을 구분한다

JAXB, EMF, Xtext, protobuf, OpenAPI generator가 만든 파일을 에이전트가 직접 고치면 다음 생성에서 변경이 사라진다. Compare에서 보기 좋은 패치라도 소유권이 generator에 있다면 원 schema·template·generator version을 고쳐야 한다. 생성 디렉터리는 기본 수정 금지 목록으로 두는 편이 낫다.

### 4. 테스트 통과를 배포 승인으로 승격하지 않는다

오래된 테스트는 현재 운영 계약을 모두 반영하지 못할 수 있다. 문자 인코딩, timezone, 오래된 TLS, DB collation, queue redelivery, 배치 재시작처럼 production에서만 드러나는 경계를 별도 fixture로 둬야 한다. 테스트를 새로 작성한 에이전트와 같은 컨텍스트의 에이전트가 결과를 스스로 평가하는 것만으로 독립 검토를 대신하지 않는다.

### 5. 변경과 롤백을 한 단위로 설계한다

에이전트가 Java 코드와 설정 키를 동시에 바꾸면 이전 binary만 되돌려도 복구되지 않을 수 있다. DB schema, 메시지 포맷, OSGi bundle set, config file, feature repository를 함께 versioning하고, 구버전 consumer가 새 데이터를 읽을 수 있는 순서로 배포해야 한다.

## 제안 실습: 작은 수정으로 통제면을 확인한다

첫 실습은 대규모 현대화가 아니라 부작용이 작은 작업이 적합하다. 예를 들어 순수 함수의 null 처리와 회귀 테스트 추가처럼 production 외부 상태를 건드리지 않는 변경을 고른다. 다음 절차는 **실행 결과가 아닌 제안 검증안**이다.

1. Eclipse 2026-06 이상 별도 workspace와 테스트용 복제 저장소를 준비한다.[2]
2. 설치 화면에서 publisher가 `Antigravity Eclipse Publisher`인지 확인하고 Marketplace 항목의 상용 라이선스 표시를 검토한다.[3]
3. 개인·기업 계정 중 조직 정책에 맞는 인증 경로를 선택하고 프로젝트 폴더 trust 범위를 최소화한다.[2]
4. 권한 preset은 `Request Review` 또는 기본 preset에서 시작하고, remote write·publish·배포·DB 변경 명령은 `Deny` 또는 `Ask`로 둔다.[5]
5. 에이전트에게 관련 파일, 동적 호출 가능성, 예상 diff, 실행할 테스트를 포함한 구현 계획만 요청한다.
6. 조사 서브에이전트는 읽기 전용으로, 수정 서브에이전트는 별도 `branch` worktree에 둔다.[3]
7. 같은 파일에 의도적인 dirty buffer를 만든 뒤 에이전트 제안과 충돌시켜 미저장 내용 보존과 pending review 복원을 확인한다.[1]
8. Compare에서 파일별 diff뿐 아니라 manifest·descriptor·테스트 누락 여부를 변경 묶음 단위로 검토한다.[4]
9. 허용한 정확한 빌드·테스트 명령만 실행하고 `@terminal`로 실패 로그를 연결하되, JDK와 profile 등 환경 증거는 별도 기록한다.[1]
10. 테스트 통과 후에도 자동 commit·push·deploy는 허용하지 않고, 사람이 최종 diff와 artifact를 검토한다.
11. 변경을 버리고 기준점으로 돌아가는 복구 리허설을 수행한다. Local History만 믿지 말고 Git 기준점과 별도 backup을 함께 사용한다.
12. 이 작은 실습에서 dirty buffer, 권한 prompt, sandbox 밖 요청, subagent 결과 병합을 모두 설명할 수 있을 때만 더 큰 리팩터링으로 넓힌다.

성공 기준은 “에이전트가 코드를 만들었다”가 아니다. 허가하지 않은 파일과 외부 상태가 바뀌지 않았고, 모든 제안이 Compare에서 추적되며, 실행 명령과 결과가 남고, 사용자의 미저장 작업과 롤백 기준점이 보존돼야 한다. 하나라도 설명할 수 없다면 자동화 범위를 줄이는 편이 낫다.

## 도입 판단: Eclipse를 유지해야 할 이유가 있을 때 가치가 커진다

Antigravity for Eclipse의 분명한 장점은 IDE 교체를 전제로 하지 않는다는 데 있다. 오랜 기간 다듬은 workspace, PDE, debugger, launch configuration, keybinding을 유지하면서 계획·에이전트·diff 검토를 한 흐름에 넣을 수 있다. 대형 Java·OSGi·C/C++ 저장소를 Eclipse에서 운영하는 팀이라면 새 편집기로 마이그레이션하는 비용 없이 에이전트 방식을 평가할 수 있다.[1]

반대로 즉시 도입을 보류해야 할 조건도 있다. Eclipse 2026-06 이상으로 올릴 수 없거나, 기업 인증과 데이터 정책을 승인받지 못했거나, 빌드가 광범위한 host 접근과 공용 production-like 시스템을 요구하는데 권한을 좁힐 수 없다면 환경을 정리한 뒤 도입해야 한다. generated source와 원본, 안전한 test와 외부 상태 변경 test, 개인 credential과 service credential을 구분하지 못한 저장소도 마찬가지다.

Marketplace의 `Production/Stable` 표시는 설치 항목의 개발 상태다.[3] 조직의 특정 플러그인 조합과 레거시 빌드가 production-ready라는 인증이 아니다. 더구나 상용 라이선스 제품이므로 무료 tier의 존재, 기업 계정 지원, Marketplace 공개 설치 가능성을 오픈소스 권리와 혼동해서는 안 된다. 도입 검토에는 기능뿐 아니라 계정, quota·과금, 데이터 처리 조건, 지원 경로를 포함해야 한다.

## 결론: 변경이 보이는 구조에서 자율성이 시작된다

Eclipse용 Google Antigravity의 흥미로운 지점은 에이전트가 더 많은 코드를 쓴다는 데 있지 않다. 구현 계획, 독립된 서브에이전트, terminal context, Eclipse Compare를 이어 붙여 “무엇을 하려 했고, 무엇이 바뀌었으며, 무엇을 실행했는가”를 같은 IDE 안에서 검토할 수 있다는 데 있다.

그 구조가 효과를 내려면 통제면 설계가 선행돼야 한다. 서브에이전트의 workspace 모드를 작업 충돌 모델로 선택하고, sandbox와 권한 규칙을 외부 상태 경계에 맞추며, dirty buffer 보호를 backup이나 rollback과 혼동하지 않아야 한다. Compare에서 한 줄을 수락하는 일과 레거시 Java 운영 계약을 승인하는 일도 분리해야 한다.

첫 도입은 작은 회귀 수정으로 시작하는 편이 좋다. 계획을 받은 뒤 읽기와 쓰기 에이전트를 나누고, 의도적인 충돌과 실패를 만들어 Compare·미저장 버퍼·권한 prompt·sandbox 밖 실행을 관찰한다. 그 결과가 기록되고 복구까지 재현될 때 비로소 더 긴 백그라운드 작업을 맡길 근거가 생긴다. Marketplace 출시는 시험할 수 있는 출발점이다. 오픈소스 선언도, 모든 Eclipse·Java 환경에서의 무결성 보증도 아니다.

## Sources

[1] https://developers.googleblog.com/bringing-google-antigravity-to-your-eclipse-ide/
[2] https://antigravity.google/docs/ide/extensions/eclipse/
[3] https://marketplace.eclipse.org/content/google-antigravity
[4] https://help.eclipse.org/latest/rtopic/org.eclipse.platform.doc.user/reference/ref-25.htm
[5] https://antigravity.google/docs/permissions
[6] https://help.eclipse.org/latest/topic/org.eclipse.platform.doc.user/reference/ref-6a.htm
