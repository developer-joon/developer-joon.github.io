---
title: 'OpenJDK 2026년 11월 CSPU: Oracle·Temurin 전체 빌드와 multi-arch child digest 판정'
date: 2026-12-04 05:10:00 +0900
categories: ["개발/보안"]
description: '2026년 11월 OpenJDK CSPU의 JDK 17·21·25·27 수정 버전을 Oracle·Temurin 전체 빌드로 구분하고, multi-arch 컨테이너의 플랫폼별 child digest와 Temurin cacerts 변경을 검증한다.'
featured_image: 'https://picsum.photos/seed/openjdk-november-2026-cspu-container-runtime-provenance/1600/900'
tags: [openjdk, oracle-jdk, eclipse-temurin, cspu, container-security, provenance]
---

![안개 낀 흰 절벽과 자갈 해변](https://picsum.photos/seed/openjdk-november-2026-cspu-container-runtime-provenance/1600/900)

2026년 11월 17일 OpenJDK는 8·11·17·21·25·27 계열에 적용되는 보안 권고를 공개했다. 이 글이 다루는 범위는 그중 컨테이너에서 자주 쓰는 JDK 17·21·25·27이다. 권고문은 영향 기준을 각각 `17.0.21.0.3`, `21.0.13.0.3`, `25.0.5.0.3`, `27.0.1.0.3` 및 이전으로 제시한다.[1] 실제 수정 바이너리의 전체 식별자는 공급자 릴리스에서 따로 확인해야 한다.

이번 CSPU를 적용할 때 가장 쉽게 놓치는 차이는 두 가지다. Oracle JDK와 Eclipse Temurin의 전체 빌드 번호가 다르고, multi-arch 컨테이너 태그는 플랫폼마다 서로 다른 child manifest를 가리킨다. 릴리스 표의 한 숫자나 manifest list digest 하나로는 실제 배포 대상을 특정할 수 없다.

[앞선 Java4Shell 글]({% post_url 2026-11-22-java4shell-hidden-jvm-inventory %})은 저장소 밖 JVM을 찾고 실행 프로세스까지 교체를 확인하는 절차를 다뤘다. 여기서는 그 인벤토리를 전제로 삼고, **2026년 11월 CSPU의 공급자별 fixed build와 multi-arch child digest, OpenJFX·Temurin truststore 경계**에만 집중한다.

## 이번 릴리스는 CPU가 아니라 CSPU다

Oracle은 11월 릴리스를 Critical Security Patch Update, 즉 CSPU로 정의했다. CSPU는 고우선순위 보안 수정을 더 작고 집중된 형태로 제공하며 기존의 분기별 누적 Critical Patch Update(CPU)를 보완한다. 11월 CSPU 자체를 10월 CPU의 다른 이름으로 취급하면 릴리스 기준일과 승인 기준이 어긋난다.[2]

운영 관점에서 차이는 두 가지다.

첫째, 10월 CPU를 적용했다는 기록은 11월 CSPU 적용 증거가 아니다. 10월 버전 뒤에 붙은 추가 점까지 확인해야 한다. 예를 들어 `17.0.21`이나 Oracle의 `17.0.21.0.3`은 11월 기준선이 아니다. 이번 OpenJDK 수정 릴리스는 `17.0.21.1`이다.

둘째, CSPU가 CPU를 영구 대체하는 것도 아니다. Oracle의 보안 수정 정책은 월별 CSPU가 고우선순위 수정을 적시에 제공하고, 분기별 CPU는 이전 CSPU 수정까지 포함하는 누적 릴리스라고 설명한다.[3] 따라서 11월 CSPU를 건너뛰고 다음 1월 CPU를 기다리는 선택은 “같은 패치를 나중에 받는다”는 일정 결정이지, 11월 현재 기준을 충족한 상태가 아니다. 예외 승인은 노출 기간과 보완 통제의 owner·만료일을 별도로 가져야 한다.

## 하나의 숫자를 세 공급자에 복사하지 않는다

OpenJDK는 소스 프로젝트와 업데이트 스트림이다. “OpenJDK 17.0.21.1”만으로는 실제 배포 바이너리의 공급자와 빌드가 정해지지 않는다. Adoptium은 CSPU 수정 릴리스를 `17.0.21.1`, `21.0.13.1`, `25.0.5.1`, `27.0.1.1`로 발표했다. Oracle JDK와 Temurin은 같은 수정 릴리스 번호를 사용하지만 전체 버전 문자열의 `+build`가 다르다. Oracle의 네 계열은 모두 `+4`이고, Temurin은 17·21·25가 `+2`, 27이 `+4`다.[4]

| JDK 계열 | OpenJDK 권고문의 영향 기준 | CSPU 수정 릴리스 | Oracle JDK 수정 전체 버전 | Eclipse Temurin 수정 빌드 |
|---|---|---|---|---|
| 17 | `17.0.21.0.3` 및 이전 | `17.0.21.1` | `17.0.21.1+4`[5] | `17.0.21.1+2`[4] |
| 21 | `21.0.13.0.3` 및 이전 | `21.0.13.1` | `21.0.13.1+4`[6] | `21.0.13.1+2`[4] |
| 25 | `25.0.5.0.3` 및 이전 | `25.0.5.1` | `25.0.5.1+4`[7] | `25.0.5.1+2`[4] |
| 27 | `27.0.1.0.3` 및 이전 | `27.0.1.1` | `27.0.1.1+4`[8] | `27.0.1.1+4`[4] |

“영향 기준” 열은 OpenJDK 권고문의 전체 릴리스 기준이다.[1] 이것을 모든 제3자 배포판의 패키지 버전 비교식으로 그대로 사용하면 안 된다. Linux 배포판은 epoch·release가 붙은 RPM/DEB 버전을 쓰고, 상용 제품은 자체 build ID에 JVM을 포함할 수 있다. 공급자 advisory가 별도 버전을 제시하면 그 공급자의 기준이 우선한다.

반대로 `java -version`에 `17.0.21.1`이 찍힌다는 이유로 Oracle `+4`와 Temurin `+2`를 같은 바이너리로 보아도 안 된다. 승인 레코드에는 최소한 다음 네 값을 분리한다.

- `java.version`: 릴리스 번호, 예: `17.0.21.1`
- `java.runtime.version`: 공급자가 만든 전체 runtime 문자열, 예: `17.0.21.1+2`
- `java.vendor`: Oracle Corporation, Eclipse Adoptium 등 공급자
- 실행 파일과 `$JAVA_HOME/release`의 SHA-256

수정 여부를 판정할 때는 `java.version`만 비교하지 말고 `vendor + runtime version + architecture + artifact hash`를 하나의 키로 쓴다. 공급자 이름이 없거나 전체 빌드를 읽을 수 없는 결과는 취약으로 단정할 필요는 없지만 승인 가능한 green도 아니다.

## CVE 개수는 승인 기준이 아니다

OpenJDK risk matrix에서 JDK 17에 표시된 OpenJDK CVE 행은 8개, JDK 21은 9개, JDK 25와 27은 각각 10개다. 이 숫자는 해당 표의 점 표시를 센 값일 뿐, Oracle 제품 matrix나 제3자 배포판 advisory의 총계와 합쳐 쓸 수 없다.[1]

특히 표 전체의 최고 점수나 특정 CVE의 조건을 다른 행에 전파하면 안 된다. 승인자는 “우리 계열에 점이 몇 개 있는가”보다 다음을 확인해야 한다.

1. 공급자와 계열에 맞는 수정 전체 빌드인가.
2. 공급자가 그 빌드를 어느 OS·architecture 조합에 실제로 게시했는가.
3. 이미지가 그 바이너리를 포함해 다시 만들어졌는가.
4. 실행 workload가 그 이미지와 바이너리를 실제로 사용하고 있는가.

개별 취약점의 API·프로토콜·CPU 기능·사용자 상호작용 조건이 필요하면 Oracle risk matrix의 해당 행과 Note 또는 개별 advisory로 판정한다.[2] aggregate 표의 행 수는 패치 우선순위를 돕지만 runtime provenance를 대신하지 않는다.

## OpenJFX는 JDK 행에 섞지 않는다

같은 OpenJDK 권고문에는 OpenJDK risk matrix와 별도로 OpenJFX risk matrix가 있다. OpenJFX 쪽에는 `javafx/web`의 CVE-2026-86144가 있고, 21·25·27 열에 표시된다.[1] 이것을 “JDK 21 이상이면 기본적으로 JavaFX도 포함된다”는 뜻으로 읽으면 안 된다.

현대 JDK 배포물에서 OpenJFX는 JDK와 별도 프로젝트·모듈·패키지로 공급되는 경우가 많다. 애플리케이션이 Maven/Gradle 의존성으로 OpenJFX를 가져왔는지, 베이스 이미지나 제품 번들에 native JavaFX 라이브러리가 들어 있는지 별도 증거가 필요하다. 판정 레코드도 `jdk_runtime`과 `openjfx`를 두 항목으로 나눈다.

- `jdk_runtime`: 위 표의 공급자별 전체 빌드와 hash로 승인
- `openjfx`: 사용 여부, 모듈/패키지 버전, 플랫폼 classifier, CVE-2026-86144 적용 여부로 승인

Oracle CSPU도 Oracle Java SE와 Oracle JavaFX의 영향 버전을 별도 제품 항목으로 싣는다.[2] JDK가 수정됐다는 사실만으로 JavaFX artifact가 수정됐다고 추론하지 말고, JavaFX를 쓰지 않는 서비스라면 “미사용” 근거를 dependency lockfile과 최종 이미지에서 남긴다.

## multi-arch 태그는 child digest까지 내려가야 한다

컨테이너 배포에서 `eclipse-temurin:17-jre` 같은 mutable tag는 탐색용 이름이지 승인 증거가 아니다. Temurin은 특정 JDK 계열의 바이너리 게시가 끝난 뒤 컨테이너 이미지를 제공한다고 설명한다.[9] 바이너리 릴리스와 모든 플랫폼 이미지의 갱신을 원자적 사건으로 가정할 수 없다는 뜻이다.

이번 글에서 추가하는 컨테이너 승인 정보는 다음 세 단계다.

```text
platform child manifest digest
        ↑
manifest list/index digest
        ↑
registry repository:tag (관찰용 별칭)
```

multi-architecture 태그를 resolve하면 먼저 OCI image index 또는 Docker manifest list digest를 얻는다. 그러나 amd64 노드와 arm64 노드가 pull하는 실제 manifest는 index 아래의 서로 다른 child digest다. index digest만 고정하고 플랫폼을 기록하지 않으면 어느 플랫폼용 CSPU 이미지가 승인됐는지 알 수 없다.

### 태그에서 manifest list와 child digest를 고정한다

아래 예시는 `crane`과 `jq`가 있는 검증 환경에서 단 하나의 `linux/amd64` child를 선택한다. 실제 승인에서는 도구 버전과 실행 시각, registry 응답 원문도 함께 보관한다.

```bash
#!/usr/bin/env bash
set -euo pipefail

: "${REPOSITORY:?for example, eclipse-temurin}"
: "${TAG:?for example, 17-jre}"
: "${OS:=linux}"
: "${ARCH:=amd64}"
: "${VARIANT:=}"

index_digest=$(crane digest "${REPOSITORY}:${TAG}")
index_json=$(crane manifest "${REPOSITORY}@${index_digest}")

child_digest=$(
  jq -er \
    --arg os "$OS" \
    --arg arch "$ARCH" \
    --arg variant "$VARIANT" '
      if (.manifests | type) != "array" then
        error("reference did not resolve to a manifest list/index")
      else
        [.manifests[]
          | select(.platform.os == $os and .platform.architecture == $arch)
          | select(($variant == "" and (.platform.variant // "") == "")
                   or (.platform.variant // "") == $variant)]
        | if length == 1 then .[0].digest
          else error("platform match must be exactly one") end
      end
    ' <<<"$index_json"
)

crane manifest "${REPOSITORY}@${child_digest}" >/dev/null
printf 'index=%s\nplatform=%s/%s%s\nchild=%s\n' \
  "$index_digest" "$OS" "$ARCH" \
  "${VARIANT:+/$VARIANT}" "$child_digest"
```

이 단계의 승인 입력은 `tag → index digest → platform tuple → child digest`다. 태그가 나중에 움직여도 당시 승인한 index와 child를 재현할 수 있어야 한다. `linux/amd64`에서 얻은 child digest를 `linux/arm64` 배포 승인에 복사하지 않는다.

Pod spec·runtime `imageID`·실행 JVM hash를 연결하는 일반 절차는 앞선 Java4Shell 글의 fixture를 그대로 사용한다. 여기서 추가할 값은 플랫폼 tuple과 child digest다. 같은 index 아래에서도 `linux/amd64`와 `linux/arm64`의 child가 다르므로, 한 플랫폼의 승인 receipt를 다른 플랫폼에 복사하면 안 된다. 빌드 파이프라인에는 `vendor + fixed full build + OS/arch/variant + child digest`를 함께 남긴다.

## Temurin은 cacerts 회귀 시험을 별도 gate로 둔다

Temurin의 11월 CSPU는 OpenJDK 보안 수정만 담은 바이너리 교체로 끝나지 않는다. Adoptium은 Mozilla root data에서 `cacerts`를 만들 때 server distrust-after 판정을 잃어버리던 build script 문제를 고쳤다고 밝혔다. 이번 릴리스부터 cutoff가 지난 root는 truststore에서 제외된다.[4]

이 변경은 패치 성공 뒤에 outbound TLS 실패로 나타날 수 있다. 특히 오래된 외부 endpoint, 사내 TLS inspection, legacy PKI가 제거된 root에 의존하면 애플리케이션 코드가 바뀌지 않아도 인증서 경로 검증이 실패할 수 있다. Adoptium은 Java keystore가 날짜 기반 부분 distrust를 표현할 수 없어 cutoff가 지난 root 전체를 제거하며, 이는 Mozilla 정책보다 의도적으로 엄격하다고 설명한다.[4]

따라서 Temurin rollout gate에는 다음을 추가한다.

- canary에서 실제 outbound endpoint와 내부 PKI endpoint의 TLS handshake를 실행한다.
- 실패한 체인은 leaf만 보지 말고 intermediate와 root까지 보존한다.
- 기존 custom truststore를 쓰는 JVM과 기본 `cacerts`를 쓰는 JVM을 구분한다.
- 제거된 root를 임의로 다시 넣는 것은 자동 rollback이 아니라 별도 위험 승인으로 처리한다.
- `cacerts` 또는 custom truststore hash를 JVM artifact receipt에 함께 기록한다.

이 회귀 시험은 Oracle JDK 전체에 자동 적용되는 일반 사실이 아니라 Temurin이 공개한 해당 빌드 변경에 대한 gate다. 공급자가 다르면 그 공급자의 release note로 truststore 변경 여부를 다시 확인한다.

## 승인 체크리스트

아래 항목이 모두 채워져야 “CSPU 적용 완료”로 승격한다. 일부만 충족하면 `patched-artifact-built`, `deployed`, `runtime-verified`처럼 중간 상태로 남긴다.

- [ ] 릴리스 유형을 2026년 11월 **CSPU**로 기록했고 10월 CPU 적용 기록으로 대체하지 않았다.
- [ ] 각 JVM의 공급자를 식별하고 OpenJDK 릴리스 번호가 아니라 Oracle 또는 Temurin의 전체 빌드까지 대조했다.
- [ ] JDK 17은 Oracle `17.0.21.1+4` 또는 Temurin `17.0.21.1+2`처럼 공급자별 기대값을 사용했다.
- [ ] JDK 21은 Oracle `21.0.13.1+4` 또는 Temurin `21.0.13.1+2`처럼 공급자별 기대값을 사용했다.
- [ ] JDK 25는 Oracle `25.0.5.1+4` 또는 Temurin `25.0.5.1+2`처럼 공급자별 기대값을 사용했다.
- [ ] JDK 27은 Oracle·Temurin 모두 `27.0.1.1+4`이더라도 vendor와 artifact hash를 별도로 확인했다.
- [ ] OpenJFX 사용 여부를 JDK와 분리해 확인했고, 사용한다면 CVE-2026-86144와 실제 JavaFX artifact 버전을 별도 판정했다.
- [ ] mutable tag가 가리킨 manifest list/index digest를 수집 시각과 함께 고정했다.
- [ ] 배포되는 모든 OS·architecture·variant에 대해 정확히 하나의 child digest를 선택했다.
- [ ] 기존 Java4Shell inventory receipt와 연결해 rollout 뒤 이전 child digest를 실행하는 승인 대상 workload가 0임을 확인했다.
- [ ] Temurin 사용 시 기본 `cacerts` 변경을 고려해 outbound TLS와 내부 PKI 체인을 시험했다.
- [ ] 개별 CVE의 적용 조건은 aggregate 행 수가 아니라 해당 Oracle 행·Note 또는 개별 advisory로 판정했다.

`17.0.21.1`만 확인해서는 이번 CSPU를 승인할 수 없다. Oracle과 Temurin의 `+build`를 구분하고, 배포 플랫폼마다 index 아래의 정확한 child digest를 고정해야 한다. 여기에 OpenJFX 사용 여부와 Temurin `cacerts` 회귀 시험을 별도 판정으로 붙이면 11월 CSPU의 고유한 검증 범위가 닫힌다. 실행 프로세스까지 이어지는 공통 inventory는 앞선 Java4Shell 절차가 담당한다.

## Sources

[1] https://openjdk.org/groups/vulnerability/advisories/2026-11-17
[2] https://www.oracle.com/security-alerts/cspunov2026.html
[3] https://www.oracle.com/corporate/security-practices/assurance/vulnerability/security-fixing/
[4] https://adoptium.net/news/2026/11/eclipse-temurin-8u514-110331-170211-210131-25051-27011-available
[5] https://www.oracle.com/java/technologies/javase/17-0-21-1-relnotes.html
[6] https://www.oracle.com/java/technologies/javase/21-0-13-1-relnotes.html
[7] https://www.oracle.com/java/technologies/javase/25-0-5-1-relnotes.html
[8] https://www.oracle.com/java/technologies/javase/27-0-1-1-relnotes.html
[9] https://adoptium.net/news/2026/11/temurin-november-2026-cspu-java4shell
