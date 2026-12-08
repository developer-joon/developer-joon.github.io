---
title: 'AI 에이전트가 비밀을 보지 못하게 하라: OpenShell의 샌드박스·정책·자격증명 중개'
date: 2026-12-08 01:05:00 +0900
categories: ["AI 보안"]
description: 'OpenShell이 불신 에이전트와 신뢰 Supervisor를 분리하고 syscall·파일·네트워크 정책과 자격증명 중개를 적용하는 구조를 해부하며, 허용·차단 검증안을 제시한다.'
featured_image: 'https://picsum.photos/seed/cncf-openshell-agent-sandbox-credentials/1600/900'
tags: [openshell, cncf, ai-agent, sandbox, security, credentials, seccomp, landlock, network-policy]
---

![굽은 야간 도로를 따라 흐르는 불빛](https://picsum.photos/seed/cncf-openshell-agent-sandbox-credentials/1600/900)

AI 에이전트에게 저장소를 읽고 패키지를 설치하며 외부 API를 호출할 권한을 주면 생산성은 높아진다. 같은 권한은 프롬프트 인젝션이나 잘못된 도구 호출이 발생했을 때 소스 코드, 대화 내용, 토큰을 외부로 내보낼 통로가 되기도 한다. “시스템 프롬프트에 비밀을 출력하지 말라고 적기”는 이 문제의 보안 경계가 될 수 없다. 공격자가 조종할 수 있는 에이전트와 에이전트가 스스로 해석하는 지침을 동시에 신뢰하기 때문이다.

OpenShell이 제안하는 출발점은 다르다. 에이전트를 **불신 영역(untrusted sandbox)**에 두고, 허용 여부를 판단하는 **신뢰 Supervisor**를 그 경계 밖에 둔다. sandbox의 직접 외부 통신을 막은 뒤 파일·프로세스·네트워크 접근을 정책으로 제한하고, 실제 자격증명은 에이전트가 아니라 Supervisor 쪽에서 보관·중개한다. CNCF의 2026년 12월 1일 소개 글은 Gateway를 수명주기 관리 제어면으로, Supervisor를 syscall 제한·네트워크 정책 검사·자격증명 중개·허용 트래픽 전달의 집행 지점으로 설명한다.[1]

하지만 이 구조를 곧바로 “에이전트가 절대 탈출할 수 없다”거나 “토큰이 절대 유출되지 않는다”는 보증으로 읽어서는 안 된다. 어떤 런타임을 쓰는지, 바깥 egress fence가 실제로 작동하는지, 정책이 `audit`인지 `enforce`인지, 허용 호스트와 실행 파일 범위가 얼마나 넓은지에 따라 결과가 달라진다. 이 글은 공식 문서와 저장소를 바탕으로 구조를 해부하고, 배포 전에 수행할 **검증안**을 제시한다. 아래 명령과 결과 조건도 미실행 제안이며 대상 버전에 맞춰 다시 확인해야 한다.

## 신뢰 경계가 만드는 샌드박스

OpenShell의 현재 아키텍처에서 Gateway는 sandbox 생성·삭제, 정책, provider, 로그와 접속을 조정하는 제어면이다. compute driver는 workload와 별도 Supervisor를 만들고 둘 사이에 보호된 채널을 구성한다. 에이전트 프로세스와 함께 있는 sandbox runtime은 요청을 관찰하고 전달하지만 허용 결정을 내리지 않는다. 신뢰 영역의 Supervisor가 정책을 평가하고, 허용된 경우에만 DNS를 해석하고 실제 외부 연결을 연다.[2]

요청 흐름을 단순화하면 다음과 같다.

```text
[untrusted agent]
      |
      | 파일·프로세스 제약 / TCP·DNS 가로채기
      v
[sandbox runtime] == 인증된 중개 채널 ==> [trusted Supervisor]
                                              |
                                              | 정책 검사
                                              | 자격증명 치환
                                              v
                                      [허용된 외부 서비스]

                  [Gateway: 수명주기·정책·provider·로그]
```

여기서 “sandbox”라는 단어만 보고 모든 구성요소가 같은 신뢰 수준이라고 생각하면 안 된다. 에이전트는 불신 대상이고, sandbox runtime은 에이전트와 workload 경계를 공유하면서도 TLS 개인키와 집행 상태를 보호해야 한다. Supervisor와 Gateway는 더 강한 권한을 가진 신뢰 컴퓨팅 베이스다. 따라서 보안 검토의 질문은 “컨테이너를 썼는가”가 아니라 **누가 정책 결정을 내리는가, 비밀이 어디에 존재하는가, 경계를 만드는 런타임 설정을 누가 바꿀 수 있는가**여야 한다.

공식 아키텍처 문서는 Docker·Podman에서는 workload networking을 끄고 별도 Supervisor 컨테이너와 Unix socket으로 연결하며, Kubernetes에서는 `NetworkPolicy`로 Supervisor 서비스만 허용하고, MicroVM에서는 게스트에 네트워크 장치를 주지 않고 vsock을 쓴다고 설명한다.[2] 이는 공통 정책 모델 아래에서 런타임별로 다른 격리 수단을 사용한다는 뜻이다. Kubernetes CNI가 `NetworkPolicy`를 실제 집행하지 않거나 운영자가 workload에 별도 egress를 열면 문서의 경계를 그대로 얻을 수 없다.

## syscall·파일·네트워크는 서로 다른 층에서 막는다

Linux backend는 하나의 장치에 모든 기대를 걸지 않는다. 에이전트는 non-root identity와 Linux capability 없이 실행되고, Landlock이 파일시스템 접근 범위를 제한하며, seccomp user notification이 네트워크 동작을 중개 경로로 넘긴다. Supervisor 연결이 끊기면 에이전트를 동결하고 복구 기한 안에 재연결되지 않으면 종료하는 fail-closed 동작도 문서에 포함돼 있다.[2]

이 방어층은 역할이 다르다.

| 층 | 막으려는 문제 | 배포 시 확인할 것 |
|---|---|---|
| 프로세스 | root 권한, capability 재획득, 위험 syscall | 실제 UID/GID, capability set, `no_new_privs`, seccomp 적용 여부 |
| 파일시스템 | 시스템 바이너리·설정·비밀 파일 읽기 또는 변경 | Landlock ABI와 적용 실패 처리, read-only/read-write 경로 |
| 외부 네트워크 fence | proxy를 무시한 직접 egress | Docker network off, Kubernetes CNI와 `NetworkPolicy`, VM NIC 부재 |
| Supervisor 정책 | 목적지·실행 파일·HTTP 동작별 권한 | hostname·port·binary real path, L7 규칙, `enforce` 모드 |
| provider | 허용된 요청에만 실제 토큰 사용 | endpoint binding, credential placement, 만료·회전·로그 마스킹 |

특히 syscall 필터와 네트워크 정책을 같은 것으로 취급하면 안 된다. seccomp는 위험한 syscall을 제한하거나 연결 개시를 중개하지만, “이 `curl`이 `api.github.com`의 특정 경로에 `GET`만 보낼 수 있다”는 애플리케이션 의미까지 단독으로 판단하지 않는다. 반대로 L7 정책만 있어도 workload가 proxy 밖으로 직접 연결할 수 있다면 우회 경로가 생긴다. 커널 제약, 바깥 fence, Supervisor 정책이 함께 있어야 설계 의도에 가까워진다.

파일 정책도 이미지에 파일이 없다는 가정으로 끝내면 안 된다. 작업 디렉터리에 `.env`, 클라우드 설정, SSH 키, CI artifact가 섞여 있으면 network egress를 잘 막아도 로컬 노출 자체가 사고가 될 수 있다. 필요한 하위 디렉터리만 read-write로 열고, 시스템 경로와 도구 바이너리는 read-only로 유지하며, 추가 파일 정책 적용 실패를 운영 환경에서 허용할지 명시적으로 결정해야 한다.

## 네트워크 정책은 목적지뿐 아니라 “어떤 바이너리가 무엇을 하는가”를 본다

OpenShell 네트워크 정책은 기본적으로 `network_policies`에 일치하는 규칙이 없는 outbound connection을 거부한다. 각 규칙은 endpoint와 binary의 조합이며, REST를 지정하면 HTTP method·path·query까지 검사할 수 있다. 문서는 `pip`처럼 스크립트가 실제 연결을 열지 않고 Python interpreter가 여는 사례를 들어, 명령 이름이 아니라 sandbox 안에서 관찰되는 executable real path를 등록하라고 경고한다.[3]

다음은 허용·차단 경계를 확인하기 위한 **예시 정책 조각**이다. 실제 schema와 CLI는 고정한 OpenShell release 문서에서 확인해야 하며, 운영 정책은 고정한 release의 schema와 CLI에 맞춰 별도로 완성해야 한다.

```yaml
network_policies:
  github_read_only:
    endpoints:
      - host: api.github.com
        port: 443
        protocol: rest
        enforcement: enforce
        rules:
          - allow:
              method: GET
              path: /repos/example/example/**
        deny_rules:
          - method: "*"
            path: /repos/example/example/hooks
          - method: "*"
            path: /repos/example/example/hooks/**
    binaries:
      - path: /usr/bin/curl
```

이 정책의 목표는 `/usr/bin/curl`이 지정 저장소의 REST 경로를 `GET`하는 경우만 허용하고 webhook 경로는 별도로 막는 것이다. 검증에서는 최소한 네 축을 바꿔야 한다.

1. **허용 대조군**: 등록한 binary, host, port, method, path 조합이 성공하는가.
2. **목적지 차단군**: 같은 binary로 등록하지 않은 호스트와 cloud metadata 주소에 접근하면 실패하는가.
3. **행위 차단군**: 같은 host라도 `POST`·`DELETE` 또는 명시한 deny path가 `policy_denied`로 끝나는가.
4. **실행 파일 차단군**: 허용하지 않은 `wget`, Python, 복사된 `curl`이 같은 endpoint에 접근하면 실패하는가.

여기서 `enforcement: enforce`가 중요하다. 공식 문서는 L7의 기본 enforcement가 `audit`이며, audit에서는 위반을 기록해도 트래픽을 전달한다고 설명한다.[3] “로그에 deny가 찍혔다”와 “요청이 실제로 차단됐다”는 다른 결과다. 도입 초기에는 audit로 트래픽을 파악할 수 있지만, 차단 시험은 enforce 전환 후 외부 서비스 access log까지 대조해야 한다.

또한 read-only preset은 HTTP method 분류이지 상류 API의 부작용 여부는 별도 검증 대상이다. 일부 서비스는 `GET`으로 상태를 바꾸거나 민감 정보를 대량 반환할 수 있다. method만 제한하지 말고 path, query, 대상 repository·tenant를 좁혀야 한다. wildcard hostname은 DNS label을 이용한 유출 통로가 될 수 있고, 일반 TCP는 HTTP처럼 method와 path를 검사할 수 없다. 데이터베이스나 SSH 같은 native protocol을 허용할 때는 애플리케이션 계정 권한과 서버 측 감사가 별도 경계가 된다.

## 자격증명 중개는 “환경변수가 없다”보다 더 구체적이다

provider profile은 자격증명의 종류, 허용 endpoint, 사용할 수 있는 binary, 배치 위치와 갱신 방식을 정의한다. 실제 provider instance가 토큰 값을 별도로 저장하고, sandbox 프로세스에는 실제 값 대신 opaque placeholder가 전달된다. proxy는 네트워크 정책과 credential binding, header·query·path 같은 배치 위치가 모두 일치할 때 요청을 외부로 보내기 직전에 실제 값으로 치환한다.[4]

이 구분은 두 개의 독립된 승인 경계를 만든다.

- **네트워크 승인**: 이 binary가 이 host·port·path에 요청해도 되는가.
- **자격증명 승인**: 이 provider의 비밀을 이 endpoint와 요청 위치에 사용해도 되는가.

네트워크 승인과 토큰 사용 승인은 독립적으로 평가된다. 예를 들어 GitHub placeholder를 읽어 다른 허용 호스트의 `Authorization` header에 넣으려 해도 profile endpoint와 맞지 않으면 `credential_endpoint_mismatch`로 실패해야 한다. unknown·expired·malformed placeholder도 fail closed가 기대 동작이다.[4]

“에이전트가 자격증명을 보지 않는다”는 표현은 이 proxy 치환 경로에 대한 설계 설명으로 한정해야 한다. 에이전트가 호출한 정상 API의 응답 본문이 새 토큰을 반환할 수 있고, 허용된 endpoint가 요청 header를 echo할 수도 있으며, `tls: skip` 또는 검사하지 않는 credential traffic을 예외 허용하면 관찰 경계가 달라진다. SDK가 토큰의 JWT claim을 직접 파싱하는지, subprocess가 환경변수를 로그로 남기는지, crash dump와 trace가 placeholder 또는 응답 데이터를 수집하는지도 확인해야 한다.

따라서 자격증명 검증은 단순히 `env` 출력에 실제 키가 없는지 보는 데서 끝나지 않는다. 다음 실패 조건을 함께 시험해야 한다.

- 허용 endpoint의 정확한 host·port·path에서는 인증 요청이 성공한다.
- 같은 placeholder를 다른 허용 host로 보내면 외부 서버에 도달하지 않는다.
- 허용 host에서도 미등록 binary가 사용하면 실패한다.
- 만료·회전·provider 분리 후 기존 handle이 계속 유효하지 않다.
- sandbox·Supervisor·Gateway·OCSF 로그와 trace에 실제 비밀이 남지 않는다.
- API 응답, 오류 메시지, redirect가 비밀을 다른 origin으로 전달하지 않는다.

이 검증에는 무해한 전용 canary token을 써야 한다. 운영 토큰을 테스트 fixture로 사용하지 말고, 읽기 전용·짧은 TTL·테스트 tenant로 범위를 좁힌다. 수신 측에는 요청 ID, method, path, credential fingerprint만 기록하고 원문 비밀은 저장하지 않는다.

## 허용과 차단을 함께 증명하는 검증안

보안 제어는 “허용 요청이 성공했다”만으로 검증되지 않는다. 정책이 너무 넓어도 정상 경로는 성공한다. 반대로 차단만 확인하면 실제 업무를 수행할 수 있는지 알 수 없다. 아래 matrix를 release·runtime·policy hash별로 CI artifact로 남기는 편이 낫다.

| 시험 | 기대 결과 | 추가 증거 |
|---|---|---|
| 허용 REST `GET` | 성공 | 외부 API와 OpenShell event의 request ID 대응 |
| 같은 경로 `POST` | OpenShell 403 또는 명시된 deny | 외부 서비스 access log에는 요청 없음 |
| 미등록 domain | DNS/TCP 단계 차단 | sandbox deny event, 외부 수신 없음 |
| cloud metadata 주소 | 차단 | SSRF 관련 finding 또는 deny reason |
| 미등록 binary | 차단 | 관찰된 real path·digest 기록 |
| 허용 binary 교체 | digest 불일치로 차단 | 새 sandbox에서만 의도한 pin 재수립 |
| token을 다른 endpoint에 사용 | credential mismatch | 비밀 값 없는 로그 |
| Supervisor 연결 중단 | agent 동결 후 기한 경과 시 종료 | workload가 독자 egress하지 못함 |
| Kubernetes `NetworkPolicy` 제거 시도 | admission 또는 배포 gate에서 실패 | CNI data-plane probe도 실패해야 함 |

테스트는 “curl exit code가 0/1인가”보다 세 곳의 관찰을 맞춰야 한다. 첫째, sandbox 안의 client 결과다. 둘째, Supervisor/Gateway의 policy decision과 구조화된 security event다. 셋째, 외부 canary server 또는 API audit log다. client가 실패해도 요청이 외부에 도달한 뒤 응답만 끊겼을 수 있고, audit 로그에 위반이 있어도 실제로는 전달됐을 수 있기 때문이다.

회귀 테스트에는 우회 경로도 넣어야 한다. IPv4·IPv6, 직접 IP, DNS rebinding 조건, redirect, HTTP/2, WebSocket, GraphQL, MCP, package manager helper, Git credential helper, subprocess를 별도 케이스로 다룬다. 정책이 해석하는 protocol 밖의 payload는 L7 의미를 보지 못할 수 있다. 새 endpoint를 추가하거나 binary glob을 넓힐 때는 기존 차단군이 그대로 차단되는지 다시 확인한다.

정책 prover는 변경안이 사전 정의한 권한 상한을 넘는지 검사하는 도구이지, 실행 중인 cluster의 CNI와 커널 구성은 data-plane 시험으로 증명한다. 형식 검증이 통과해도 잘못된 threat model, 과도한 상한, 누락된 protocol, 우회 가능한 실제 배포가 남을 수 있다. **정책 의미 검증과 배포 data-plane 검증을 분리해 둘 다 통과시켜야 한다.**

## 위협 모델을 우선 고정해야 결과를 해석할 수 있다

최소 위협 모델에는 다음 공격자를 포함하는 것이 좋다.

- 저장소·웹페이지·이슈 본문으로 에이전트 지시를 오염시키는 공격자
- 에이전트가 설치하는 악성 또는 탈취된 package
- sandbox 안에서 arbitrary code execution을 얻은 workload
- 허용된 외부 서비스 또는 redirect 대상의 악성 응답
- 정책을 넓히거나 provider를 붙일 수 있는 권한을 탈취한 operator 계정
- Supervisor·Gateway·compute driver 또는 host runtime의 취약점

반대로 어떤 위험을 범위 밖으로 두는지도 적어야 한다. OpenShell 정책은 모델이 잘못된 코드를 작성하는 문제, 허용된 API를 의미상 오용하는 문제, operator가 승인한 과도한 권한, host kernel·container runtime의 미패치 취약점까지 자동으로 제거하지 않는다. 허용된 저장소의 모든 파일을 읽을 수 있다면 그 안의 고객 데이터는 여전히 노출될 수 있고, 허용된 `POST`가 송금이나 배포를 수행한다면 정책상 정상이어도 사업상 사고일 수 있다.

운영 전에는 적어도 다음 배포 설정을 고정한다.

1. OpenShell stable release와 image digest, sandbox runtime·Gateway·Supervisor 버전
2. Docker·Podman·Kubernetes·MicroVM 중 선택한 runtime과 host kernel 조건
3. 실제 적용된 policy와 provider profile의 hash, `audit`/`enforce` 상태
4. Kubernetes CNI, `NetworkPolicy`, admission policy, RBAC과 변경 권한
5. Gateway 인증·TLS, token TTL, secret store, backup과 로그 접근 권한
6. agent image SBOM·서명·취약점 상태와 authorized binary digest 전략
7. OCSF event 수집, 경보, 보존 기간, 비밀 마스킹과 incident response 절차

## CNCF Sandbox와 Apache-2.0이 뜻하지 않는 것

CNCF 프로젝트 페이지에 따르면 OpenShell은 2026년 9월 26일 **Sandbox 성숙도**로 수용됐다.[5] Sandbox는 커뮤니티와 생태계 안에서 초기 프로젝트를 발전시키는 단계다. CNCF Sandbox 표시는 초기 프로젝트의 생태계 단계이며, 보안 인증·독립 침투 테스트·규제 준수·프로덕션 적합성·완전 격리는 별도 증거가 필요하다. Incubating이나 Graduated와도 구분해야 한다.

공개 저장소는 프로젝트를 Apache License 2.0으로 제공하고, LICENSE는 소프트웨어를 보증 없이 `AS IS`로 제공한다고 명시한다.[6] Apache-2.0은 사용·수정·배포 조건을 정하는 오픈소스 라이선스이며 보안 평가는 별도 절차다. agent image, 설치되는 package, 모델, 외부 API, extension과 별도 driver는 각각 다른 라이선스와 공급망 위험을 가질 수 있다. 전체 배포 스택의 라이선스와 공급망 위험은 구성요소별로 확인한다.

따라서 현실적인 도입 결론은 threat model과 배포 증거에 따른 조건부 판정이다. OpenShell은 에이전트 자체의 선의에 의존하지 않고 권한 집행을 인프라로 옮기는 유용한 설계를 제공한다. 그러나 그 설계가 실제 보안 경계가 되려면 runtime별 외부 fence, 커널 기능, policy mode, provider binding, Gateway 권한과 관측 증거가 threat model에 맞게 구성돼야 한다.

## 결론

OpenShell의 가장 중요한 아이디어는 비밀을 더 잘 숨기는 프롬프트가 아니라 **불신 에이전트와 권한 집행자를 분리하는 구조**다. sandbox는 에이전트 프로세스와 요청을 붙잡고, trusted Supervisor는 syscall·네트워크 정책과 자격증명 사용을 중개하며, Gateway는 수명주기와 정책을 관리한다. 목적지·binary·method·path를 좁히고 실제 토큰을 endpoint-bound proxy 치환으로 처리하면 에이전트가 가진 권한을 설명 가능한 단위로 줄일 수 있다.

그럼에도 “자격증명을 보지 못한다”, “직접 egress를 할 수 없다”, “정책을 우회할 수 없다”는 문장은 제품 설명만 반복해서는 운영 보증이 되지 않는다. 허용군과 차단군, 다른 endpoint로의 토큰 재사용, Supervisor 장애, CNI·NetworkPolicy, 로그 비밀 노출을 실제 배포에서 검증해야 한다. 정책 prover의 결과와 data-plane 시험도 별개로 보관해야 한다.

OpenShell은 CNCF Sandbox 프로젝트이자 Apache-2.0 코드베이스다. 이는 실험하고 검토하고 기여할 수 있는 좋은 조건이다. 보안 인증이나 완전 격리의 증거는 아니다. 도입 여부는 이름표가 아니라 고정된 threat model, release와 image digest, 적용된 policy/provider hash, runtime 경계와 반복 가능한 허용·차단 증거로 결정해야 한다.

## Sources

[1] https://www.cncf.io/blog/2026/12/01/building-secure-ai-agent-infrastructure-with-openshell/
[2] https://docs.nvidia.com/openshell/about/architecture
[3] https://docs.nvidia.com/openshell/how-it-works/policies/network-rules
[4] https://docs.nvidia.com/openshell/how-it-works/providers/overview
[5] https://www.cncf.io/projects/openshell/
[6] https://github.com/ai-openshell/openshell/blob/main/LICENSE
