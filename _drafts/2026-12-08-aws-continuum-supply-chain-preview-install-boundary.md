---
title: "AWS Continuum 공급망 프리뷰: 패키지 차단이 보지 못하는 설치 경로까지 그리는 법"
date: 2026-12-08 06:40:00 +09:00
categories: ["보안"]
description: "AWS Continuum의 패키지 차단 public preview와 런타임 컨테이너 이미지 gated preview를 분리하고, 지원 생태계와 우회 설치를 포함한 실제 보호 경계를 설계한다."
featured_image: https://picsum.photos/seed/aws-continuum-supply-chain-preview-install-boundary/1600/900
tags: [AWS Continuum, 소프트웨어 공급망, 패키지 보안, 악성 패키지, KEV, DevSecOps]
---

![옅은 안개가 낀 잔잔한 물 위에 두 사람이 탄 카누가 떠 있다](https://picsum.photos/seed/aws-continuum-supply-chain-preview-install-boundary/1600/900)

AWS Continuum for software supply chain은 패키지를 설치하기 전에 평가해 허용 또는 거부 결정을 돌려주는 기능을 preview로 공개했다.[1] 중요한 점은 하나의 preview가 아니라는 사실이다. 패키지 차단은 세 리전에서 쓸 수 있는 **public preview**이고, Amazon Linux 2027 기반 runtime container image는 접근 신청이 필요한 **gated preview**다. 두 표면을 한꺼번에 “공개 프리뷰”라고 부르면 가용성과 운영 책임이 달라진다.

## 보호 대상은 Continuum이 본 설치다

Continuum의 결정 서비스는 연결된 CLI나 API가 패키지 평가를 요청할 때 작동한다. 서비스 관리형 악성 패키지 기준선, 고객 정책, 정책 예외를 함께 적용하고 결정과 근거를 기록한다.[2] 적용 범위는 연결된 CLI와 API가 제출한 패키지 평가 요청이다. `curl | sh`, vendored source, 직접 내려받은 binary, 별도 package manager, 컨테이너 build 안의 우회 경로가 Continuum을 통하지 않으면 서비스는 그 설치를 보지 못한다.

따라서 “공급망 전체 보호”라는 문구 대신 **관찰 가능한 설치 경로에 대한 사전 결정 서비스**로 정의하는 편이 정확하다. 보호율은 탐지 엔진의 정확도뿐 아니라 조직의 설치 경로가 얼마나 Continuum에 수렴했는지에 달려 있다.

## Public preview: 패키지 차단

문서화된 지원 생태계는 Cargo, RubyGems의 gem, Go, Maven, npm, NuGet, pip다.[3] NuGet 평가는 Linux라는 조건이 붙는다. 이름이 같은 패키지가 생태계마다 identity와 version 규칙이 다르기 때문에, 하나의 allowlist 문자열을 여러 생태계에 재사용하면 안 된다.

평가 요청은 package identity, version, ecosystem, 정책 context를 명확히 가져야 한다. lockfile이 있는 개발 언어는 선언된 dependency와 실제 설치되는 transitive dependency가 다를 수 있다. CI가 root package만 검사하고 package manager가 하위 dependency를 별도로 받는다면, 모든 설치 단위가 평가 경로를 거치는지 확인해야 한다.

지원 목록에 없는 OS package, browser extension, binary release, container base image까지 같은 보호가 적용된다고 추론할 수 없다. MCP server의 설치 전 검사도 발표에는 언급되지만, 공개 사용자 가이드는 package 평가만큼 상세한 지원 행렬을 제공하지 않는다. MCP 표면의 server identity, transport, manifest, transitive package 범위를 계약으로 확인하기 전에는 “모든 MCP server를 검사한다”고 쓰지 않는 편이 안전하다.[1]

## 기본 악성 기준선과 KEV 정책은 다르다

Continuum의 malicious-package baseline은 서비스 관리형 read-only policy다. `MALICIOUS` signal이 있으면 거부하며 기본 `ENFORCE` 모드로 적용된다. 서비스가 read-only 기본 정책으로 제공한다.[3] 이 기본값은 악성으로 식별된 package에 대한 보호다.

반면 알려진 취약점, 특히 CISA Known Exploited Vulnerabilities 같은 범주는 고객 정책을 추가해야 차단된다. “취약한 package를 기본 차단한다”라고 쓰면 악성과 취약성을 섞는다. 악성 package는 의도적으로 해로운 artifact이고, 취약한 package는 정상 소프트웨어에 exploit 가능한 결함이 있는 경우다. 위험 처리, 예외, upgrade 경로가 다르다.

계정 정책에는 version, ecosystem, signal, 환경 tag 같은 조건을 사용할 수 있지만 실제 rule precedence를 문서대로 검증해야 한다. 서비스 관리형 baseline이 계정 규칙보다 어떤 우선순위를 갖는지, 예외가 어떤 범위에서 적용되는지, 평가 실패 시 CLI가 설치를 멈추는지를 별도 test case로 둔다.

## 예외에는 package·version·owner·만료를 묶는다

문서는 policy exception을 지원한다. 운영상 오탐, 대체 package 부재, 긴급 복구 때문에 예외가 필요할 수 있다. 하지만 예외를 “baseline off”처럼 상시 사용하면 관리형 보호의 의미가 사라진다. 예외에는 정확한 package identity, version 범위, ecosystem, 소유자, 사유, 만료, 대체 통제, 승인자를 붙여야 한다.

예외 검토에서 최소한 다음 질문을 남긴다.

- 동일 이름의 다른 ecosystem package까지 허용되지 않는가?
- wildcard version이 향후 악성 release까지 포함하지 않는가?
- developer laptop, CI, production build 중 필요한 범위만 허용하는가?
- 만료 뒤 자동 거부로 돌아가는가?
- package가 수정되거나 digest가 바뀌면 재검토되는가?

이는 제품 실행 결과가 아니라 예외 관리 설계안이다. 실제 정책 schema와 precedence는 preview 문서를 기준으로 확인해야 한다.

## Gated preview: runtime container image

Python, Node.js, Java, Go를 위한 Amazon Linux 2027 기반 runtime container image는 public preview 차단 기능과 다른 배포물이다. 발표는 별도의 preview access 요청을 안내한다.[1] 공개 리전 목록이 동일하다고 가정할 수 없고, image tag와 digest, base package update, language runtime version, support window도 별도 계약이다.

Runtime image를 쓴다고 해서 안전성 검증이 끝나는 것은 아니다. Base image와 application dependency 두 층을 모두 다뤄야 한다. Base image가 관리되는 것과 application layer에서 설치하는 package가 평가되는 것은 다른 통제다. Mutable tag를 production pin으로 쓰지 말고 승인한 digest와 SBOM을 저장하며, 새 digest가 나올 때 기존 workload와의 호환성 및 취약점 변화를 다시 검사해야 한다.

또 gated access는 GA 지원을 뜻하지 않는다. Preview image가 production SLA, 장기 호환성, 일반 support 정책을 가진다고 추론하지 않는다. 현재 공개 자료로 확인할 수 없는 리전·quota·지원 기간은 계약 확인 항목으로 남긴다.

## 세 리전과 배포 경로

패키지 차단 public preview는 버지니아 북부, 오리건, 프랑크푸르트에서 제공된다. 서울에서 build하는 조직은 어느 리전으로 평가 요청과 evidence가 이동하는지, network latency와 data residency가 허용되는지 확인해야 한다. Package name과 version만 전송되는지, manifest·source snippet·developer identity가 포함되는지도 data protection 검토 대상이다.

CI에서 외부 리전 호출이 실패할 때 설치를 계속하게 만들면 가장 필요한 순간에 통제가 사라진다. Fail-closed를 택하면 Continuum 장애가 전체 build를 멈출 수 있다. Fail-open을 택하면 bypass 기간의 artifact를 별도로 quarantine하고 나중에 재평가해야 한다. 환경별 선택을 문서화하고 조용한 fallback을 허용하지 않는 편이 좋다.

다음 네 가지 상태를 로그에서 구분한다.

1. `ALLOW`: 모든 적용 정책이 허용
2. `DENY`: baseline 또는 고객 정책이 거부
3. `EXCEPTION`: 명시적 예외로 허용
4. `NO_DECISION`: timeout, 인증 실패, unsupported ecosystem 등으로 평가 불가

이 이름은 내부 운영 모델 제안이며 공식 API enum으로 오해하면 안 된다. 핵심은 평가 실패를 허용과 같은 상태로 저장하지 않는 것이다.

## 우회 설치를 inventory로 찾기

Continuum을 도입하기 전 최근 build와 developer environment의 설치 명령을 inventory한다. `npm`, `pip`, `mvn`, `cargo`, `gem`, `go`, `dotnet` 외에도 shell download, Git URL dependency, local path, vendored archive, base image package install을 찾는다. 지원 경로는 Continuum wrapper로 수렴시키고, 미지원 경로는 별도 sandbox·artifact repository·signature verification으로 막는다.

CI에서는 PATH 앞에 wrapper를 두는 것만으로 충분하지 않을 수 있다. 절대 경로 binary, container 내부 package manager, build tool이 자체 호출하는 downloader가 우회할 수 있다. Egress allowlist와 internal registry를 함께 사용하면 관찰 경계를 강화할 수 있지만, 이 구성은 Continuum이 자동으로 제공하는 기능이 아니라 조직 확장이다.

결정 evidence에는 repository, commit, workflow run, actor, package identity, requested version, resolved version, digest, policy version, decision ID를 연결한다. 그래야 나중에 “어떤 정책으로 어떤 artifact를 허용했는가”를 재구성할 수 있다.

## 발표 수치를 탐지율로 바꾸지 않기

AWS 자료는 2026년 11월 13일 기준 OpenSSF Malicious Packages 데이터베이스에서 Amazon Inspector가 finder로 기재된 active record가 195,000건 이상이며 전체의 80% 이상이라고 설명한다. 공동 기여가 포함되고 철회된 record는 제외된 집계다.[4] 이것은 고유 공격 캠페인 수, Continuum이 고객 환경에서 차단한 설치 수, 탐지율, false positive rate와는 다른 기여 규모 집계다.

데이터베이스 기여 규모는 threat intelligence 공급 능력의 한 신호지만, 실제 품질을 평가하려면 조직의 package mix에서 true positive, false positive, decision latency, unsupported rate, exception rate를 측정해야 한다. Preview 도입 보고서에서 195,000과 80%를 “우리 설치의 80%를 보호한다”로 바꾸면 안 된다.

Pricing 페이지의 계약은 두 preview 표면마다 다르다. 패키지 차단은 **AWS 계정별 30일 무료 평가판**이 끝나면 package evaluation당 0.0004달러로 과금된다. 반면 AWS runtime container image는 **preview 기간 동안만 무료**다.[5] 따라서 package blocking public preview 전체를 무상이라고 표현하면 안 되며, runtime image의 preview 무료 조건도 영구 가격을 보장하지 않는다. 월 서비스 비용은 `trial 종료 계정의 평가 건수 × 0.0004달러`이고, 여기에 evidence 보관·network 전송·build 대기·예외 검토 인건비를 더해야 총비용이 된다. 동일 패키지를 여러 계정·workflow·재시도에서 평가하면 건수가 중복될 수 있으므로 decision ID 기준으로 실제 meter를 대조한다.

공개 자료에는 평가 요청의 p50·p95 latency, 동시 처리량, SLA가 없다. 서울 build가 세 preview 리전에 호출할 때의 network 왕복과 timeout도 조직이 측정해야 한다. 편의성의 대가는 CLI/API 수렴, wrapper 배포, egress 제한, 예외 owner 운영이며, 절약되는 시간은 수동 package 조사와 차단 증거 작성 시간이다. Pilot에서는 build 단계별 `평가 건수`, `decision latency`, `NO_DECISION`, `cache 여부`, `추가 build 시간`을 함께 기록해 보안 coverage와 개발 속도를 같은 표에서 판단한다.

## 제안하는 단계적 적용

첫 단계는 audit-only다. 지원 생태계의 평가 요청을 보내되 설치 차단과 비교해 decision coverage, latency, 오류율을 기록한다. 두 번째는 non-production enforce다. 명시된 악성 baseline과 조직 KEV 정책을 적용하고 예외 workflow를 검증한다. 세 번째는 production build gate다. `NO_DECISION` 처리, emergency exception, rollback을 실제 change management에 연결한다.

각 단계의 승격 기준은 다음처럼 정할 수 있다.

- 지원 대상 설치의 평가 coverage가 목표치를 충족한다.
- unsupported와 timeout이 허용 한도 아래다.
- 예외가 owner·만료·승인을 모두 가진다.
- 거부된 package가 다른 downloader로 우회되지 않는다.
- decision ID가 최종 image digest와 연결된다.
- Continuum 장애 시 fail-closed 또는 quarantine 절차가 작동한다.

이 항목은 실행한 결과가 아니라 조직이 실제 환경에서 검증해야 할 acceptance plan이다.

## 기존 package firewall과의 역할 분담

Internal artifact repository나 package firewall이 이미 있다면 Continuum을 대체재로 단정하지 않는다. Repository는 승인 artifact의 배포·cache·immutability를 담당할 수 있고, Continuum은 설치 전에 최신 관리형 signal과 account policy로 결정을 제공한다. 둘 사이의 정책 drift와 evidence 연결이 핵심이다.

Developer laptop에서 직접 public registry로 나가는 경로, CI의 internal mirror 경로, production image promotion 경로를 각각 그린다. Continuum decision이 있었더라도 이후 artifact가 바뀌면 그 decision을 재사용하면 안 된다. Digest-bound promotion으로 평가 대상과 배포 대상을 묶어야 한다.

## 결론: 제품 경계가 공급망 경계다

AWS Continuum for software supply chain의 public preview는 지원 package ecosystem의 연결된 설치 요청을 평가하는 서비스다. 악성 package baseline은 기본 ENFORCE지만 KEV 차단은 고객 정책이 필요하고, 예외는 별도 수명주기로 관리해야 한다. Runtime container image는 같은 상태가 아니라 접근 신청이 필요한 gated preview다.

도입의 핵심 질문은 “Continuum이 얼마나 많은 악성 package를 안다고 말하는가”보다 “우리 설치 중 몇 퍼센트가 실제로 이 결정 경로를 지나고, 평가 불가와 우회를 어떻게 다루는가”다. 지원 생태계가 build의 대부분을 차지하고 세 리전 호출을 허용할 수 있는 조직은 audit-only pilot을 진행하되, 지원 대상 coverage 목표, p95 추가 build 시간, `NO_DECISION` 상한, 만료 없는 예외 0건을 사전에 정한다. 그 조건을 모두 충족하고 월 `평가 건수 × 0.0004달러 + 운영비`가 package incident·수동 검토 예산보다 낮을 때만 production gate로 승격한다. 미지원 설치가 핵심 경로이거나 fail-closed가 배포 SLO를 깨고 quarantine도 마련하지 못했다면 기다린다. Public preview 차단과 gated preview image에 각각 상태를 부여하고, 보이는 설치·보이지 않는 설치를 한 inventory에 올릴 때만 공급망 통제가 fail-closed에 가까워진다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/continuum-software-supply-chain-preview/
[2] https://docs.aws.amazon.com/continuum/latest/userguide/software-supply-chain.html
[3] https://docs.aws.amazon.com/continuum/latest/userguide/sc-concepts.html
[4] https://aws.amazon.com/continuum/features/
[5] https://aws.amazon.com/continuum/pricing/
