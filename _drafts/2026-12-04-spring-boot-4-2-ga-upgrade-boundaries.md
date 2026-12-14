---
title: 'Spring Boot 4.2 GA 업그레이드 가이드: 4.1에서 실제로 깨지는 경계와 롤백 체크리스트'
date: 2026-12-04 04:00:00 +0900
categories: ["개발/백엔드"]
description: 'Spring Boot 4.1에서 4.2.0으로 올릴 때 AMQP 스타터, 프록시 헤더, Buildpacks, WebFlux 업로드, Redis 논리 DB, SSL bundle이 바꾸는 운영 경계와 카나리·롤백 기준을 정리한다.'
featured_image: 'https://picsum.photos/seed/spring-boot-4-2-ga-upgrade-boundaries/1600/900'
tags: [spring-boot, java, migration, amqp, redis, webflux, buildpacks, observability]
---

![햇빛이 스며든 붉은 사암 협곡](https://picsum.photos/seed/spring-boot-4-2-ga-upgrade-boundaries/1600/900)

Spring Boot 4.2.0은 2026년 11월 19일 공개됐고 Maven Central에서 받을 수 있는 최종 릴리스다.[1] GitHub의 `v4.2.0`도 Latest 릴리스로 표시되며 커밋 `3a36e91f4d92d2e5986092baf8fa1e4848098f01`을 가리킨다.[2] Maven Central에는 일반 바이너리 JAR뿐 아니라 sources, javadoc, POM, 서명과 체크섬 파일도 배포돼 있다.[3] 이 글의 대상은 RC나 마일스톤이 아니라 실제 4.1 운영 애플리케이션이 검토할 수 있는 4.2 GA다.

겉으로 보이는 진입 장벽은 높지 않다. 최소 Java 버전은 17로 유지된다. 그러나 4.2.0은 Spring Framework 7.1.0 이상을 요구하고, Maven 3.6.3 이상 또는 Gradle 8.14 이상인 8.x와 9.x를 지원한다. 임베디드 컨테이너 기준도 Tomcat 11.0.x·Jetty 12.1.x와 Servlet 6.1이며, 네이티브 이미지는 GraalVM 25 이상이 필요하다.[4] JDK가 그대로라고 해서 런타임 계약까지 그대로인 것은 아니다.

더 중요한 변화는 컴파일 성공 뒤에 숨어 있다. 4.0에서 폐기된 API와 속성이 4.2에서 제거됐고, AMQP 스타터의 의미가 달라졌으며, forwarded header·redirect·Buildpacks 이미지·WebFlux multipart·Redis master/replica·SSL bundle의 기본 동작이나 실패 조건이 바뀌었다.[5] 설정 변경표도 4.1.3과 4.2.0 사이에 추가·폐기·제거·기본값 변경이 있음을 별도로 기록한다.[6] 따라서 이번 업그레이드는 버전 문자열을 바꾸고 단위 테스트만 통과시키는 작업이 아니다. 실제 프록시, 브로커, Redis keyspace, 업로드 경계, 컨테이너 이미지와 TLS 연결을 관찰하는 운영 전환이다.

## 무엇이 바뀌었나: 의존성보다 운영 의미가 이동했다

4.2.0의 관리 의존성은 Spring Framework 7.1.0, Spring Data 2026.1.0, Spring Security 7.2.0, Spring Batch 6.1.0, Micrometer 1.18.0 등으로 이동한다.[5] Spring Boot 플러그인 버전 하나만 올려도 BOM이 관리하는 여러 프로젝트가 함께 바뀐다는 뜻이다. `dependencyManagement` 바깥에서 Spring Framework, Security, Data, Hibernate, Micrometer 버전을 직접 고정한 프로젝트라면 “Boot는 4.2인데 일부 라이브러리는 이전 train”인 조합이 생길 수 있다.

소스 호환성도 한 방향으로만 보지 말아야 한다. 4.0에서 폐기된 클래스·메서드·속성은 이번 릴리스에서 제거됐다. 4.1에서 deprecation 경고만 남기던 호출이 4.2에서는 컴파일 실패, 클래스 로딩 실패, 설정 무효화로 바뀔 수 있다.[5] 반대로 `RestTemplateBuilder` 기반 `RestTemplate` 지원과 `TestRestTemplate`은 4.2에서 폐기 단계에 들어갔지만 즉시 제거된 것은 아니다. 공식 노트는 각각 `RestClient.Builder`와 `RestTestClient` 방향을 제시한다.[5] 이 차이는 롤백 전략에 중요하다. 제거된 API는 업그레이드 전에 고쳐야 하지만, 새로 폐기된 API는 4.1로 되돌릴 수 있는 전환 기간을 유지하면서 점진적으로 교체할 수 있다.

릴리스 노트는 실행 JAR의 중첩 JAR에서 클래스와 리소스를 직접 조회하도록 바꿔 시작 시간과 시작 중 메모리 할당을 줄였다고 설명한다.[5] 다만 모든 애플리케이션에 적용되는 백분율이나 절대 수치는 제시하지 않는다. 자체 측정 없이 “시작이 몇 % 빨라졌다”거나 “메모리가 일정량 줄었다”고 쓰면 근거 범위를 넘는다. 성능은 동일 JDK, 동일 이미지, 동일 데이터와 동일 관측 구간으로 직접 비교해야 한다.

## 업그레이드 초기에 확인할 영향 대상

모든 4.1 서비스가 같은 순서로 위험한 것은 아니다. 아래 조건 중 하나라도 해당하면 해당 운영 경계를 일반적인 컴파일·테스트보다 높은 우선순위로 inventory에 올리는 편이 낫다.

| 영향 대상 | 4.2에서 달라지는 지점 | 초기 실패 신호 |
|---|---|---|
| RabbitMQ 또는 AMQP 사용자 | `spring-boot-starter-amqp`의 프로토콜 의미 변경 | 예상 client·listener 부재, broker 연결 실패, publish·consume 경로 변화 |
| Ingress·API Gateway·reverse proxy 뒤의 웹 서비스 | forwarded 설정 통합, prefix 기본 처리 변경, Tomcat redirect 기본값 변경 | 외부 URL·OAuth callback·`Location` 헤더 오류, 시작 실패 |
| Buildpacks로 OCI 이미지를 만드는 팀 | 기본 builder와 run image 변경, shell 부재, Cloud Bindings 알려진 비호환 | 이미지 기동 실패, debug·health script 실패, base image 정책 위반 |
| WebFlux multipart 업로드 | part당 disk usage와 part 수 기본 제한 도입 | 큰 파일 또는 다중 part 요청 거부 |
| Redis master/replica와 논리 DB 사용 | 기존에 무시되던 database 값 적용 | DB 0 대신 다른 keyspace 읽기·쓰기, cache miss 증가 |
| gRPC·LDAP·OTLP에 SSL bundle 적용 | 적용 불가능한 cipher·protocol 옵션에서 fail-fast | 애플리케이션 시작 실패 |
| Embedded LDAP SSL 테스트 | SSL bundle 필수, embedded 연결 설정 우선순위 변경 | 테스트 context 시작 실패, 잘못된 endpoint 사용 |
| 외부 WAS 또는 native image | Servlet 6.1+, GraalVM 25+ 기준 | 배포·native build 실패 |

이 표는 “해당 기능을 쓰면 업그레이드가 불가능하다”는 뜻이 아니다. 영향이 컴파일 단계보다 실제 연결과 요청 처리에서 나타날 가능성이 크므로 검증 환경을 먼저 확보하라는 우선순위다.

## AMQP: 같은 starter 이름이 더는 같은 선택을 뜻하지 않는다

4.1까지 RabbitMQ AMQP 0.9 용도로 `spring-boot-starter-amqp`을 사용하던 팀은 의존성 이름을 그대로 두면 안 된다. 4.2에서 이 starter와 test starter는 Qpid ProtonJ2 기반의 범용 AMQP 1.0 지원을 가리킨다. 기존 AMQP 0.9 지원을 유지하려면 `spring-boot-starter-rabbitmq`로 이동해야 한다. RabbitMQ 전용 AMQP 1.0은 별도의 `spring-boot-starter-amqp-rabbitmq`를 사용한다.[5]

따라서 마이그레이션 결정은 다음 세 가지 중 하나를 명시하는 일부터 시작한다.

1. RabbitMQ AMQP 0.9를 유지한다.
2. RabbitMQ의 AMQP 1.0 지원을 사용한다.
3. 특정 브로커에 덜 결합된 범용 AMQP 1.0 client가 필요하다.

의존성 그래프만 보고 끝내면 listener container, converter, retry, acknowledgement와 dead-letter 경로의 차이를 놓칠 수 있다. 실제 broker에서 연결, publish, consume, 재시도, 잘못된 credential, broker 재시작을 시험해야 한다. 메시지 포맷까지 함께 바꾼다면 Boot 롤백과 프로토콜 롤백을 분리해야 한다. 4.2 producer가 쓴 메시지를 4.1 consumer가 읽지 못하면 바이너리만 되돌리는 롤백은 성립하지 않는다.

## 프록시와 redirect: 애플리케이션은 떠도 외부 URL이 틀릴 수 있다

Forwarded header 설정은 `server.request.header.forwarded` 아래로 통합된다. 기존 `server.forward-headers-strategy`는 폐기됐고, 구 속성과 새 속성을 동시에 설정하면 시작이 실패한다. `X-Forwarded-Prefix`는 기본적으로 무시된다. Tomcat은 `rfc-7239`와 `use-prefix`를 지원하지 않고 Jetty는 `use-prefix`를 지원하지 않으므로 지원되지 않는 조합을 고르면 시작 단계에서 실패하며, 공식 노트는 이 경우 `framework` 전략을 사용하도록 안내한다.[5]

여기서 성공 기준을 readiness 200으로 잡으면 부족하다. 실제 ingress를 거쳐 외부 scheme, host, port, path prefix가 어떻게 복원되는지 확인해야 한다. 특히 다음 경로는 별도 assertion이 필요하다.

- HTTPS 외부 요청이 내부 HTTP로 전달될 때 생성되는 absolute URL
- 로그인 뒤 redirect와 OAuth callback URL
- `Location` 헤더가 포함된 3xx 응답
- prefix 아래에 배포한 OpenAPI 문서와 actuator link
- proxy가 여러 hop일 때 신뢰할 header 범위

Tomcat의 `server.tomcat.servlet.use-relative-redirects` 기본값도 `true`로 바뀐다. 예전 absolute `Location` 동작이 필요하면 `false`를 명시해 이전 동작을 복원할 수 있다.[5] 이는 전체 4.2 롤백보다 작은 완화 스위치다. 단, 애플리케이션이 만드는 redirect와 proxy가 다시 쓰는 redirect를 함께 관찰해야 어느 계층의 변화인지 구분할 수 있다.

## Buildpacks: 애플리케이션 버전과 기반 이미지를 한 번에 바꾸지 않는다

Maven·Gradle 플러그인의 기본 Buildpacks builder는 `paketobuildpacks/ubuntu-resolute-builder`로 바뀌고, 결과 이미지는 Ubuntu 26.04 기반으로 이동한다. 기본 `paketobuildpacks/ubuntu-resolute-run-tiny:latest`에는 shell이 없다. 이전 Noble builder 계열을 선택하려면 공식 노트가 제시한 `paketobuildpacks/builder-noble-java-tiny`를 명시할 수 있다.[5] 다만 버전 없는 이름은 과거 이미지 바이트를 복원하는 롤백 증거가 아니다. 재현 가능한 전환과 롤백에는 builder와 run image를 모두 사전에 검증한 immutable digest로 고정해야 한다.

이 변화는 Java 코드 밖의 운영 계약을 건드린다. 컨테이너 안에서 `sh`를 호출하는 health check, 진단 sidecar, entrypoint wrapper, 인증서 설치 스크립트가 있다면 tiny run image에서 실패할 수 있다. 조직의 base image 허용 목록, CVE scanner, SBOM 정책, glibc·CA bundle 의존성도 다시 확인해야 한다. 4.2 채택과 Ubuntu 기반 전환을 동시에 넣으면 장애 원인을 Boot와 OS 중 어디에서 찾을지 모호해진다.

릴리스 시점에는 Spring Cloud Bindings가 4.2와 호환되지 않아 Paketo Spring Boot buildpack으로 만든 이미지가 `org.springframework.boot.env.EnvironmentPostProcessor` 클래스를 찾지 못하고 시작 실패할 수 있다. 공식 임시 조치는 이미지 빌드 시 `BP_SPRING_CLOUD_BINDINGS_DISABLED=true`를 설정하는 것이다.[5] 이 조치는 bindings 기능을 계속 제공하는 해결책이 아니라 해당 통합을 끄는 완화책이다. 애플리케이션이 실제로 binding에서 connection 정보를 받는다면 끈 뒤의 설정 공급 경로까지 확인해야 한다.

Buildpacks는 image-based build cache도 지원한다. build cache layer를 로컬 Docker volume뿐 아니라 container registry image에 publish하고 restore할 수 있다. 다만 `buildWorkspace`와 `launchCache`는 계속 로컬 캐시만 지원한다.[5] 일회성 CI runner 사이에서 cache를 재사용할 때 유용할 수 있지만, registry 저장·전송 비용과 cache repository 권한이 새로 생긴다. OCI 이미지 빌드 자체는 Docker daemon 접근이 필요하며, 사설 builder·run image 또는 publish registry에는 인증 설정이 필요하다.[7]

> 아래 Buildpacks 전환안은 이 글에서 실행한 결과가 아니라 **도입 전 제안**이다. 실제 builder·run image digest와 registry 정책에 맞춰 검증해야 한다.

1. 4.1에서 쓰던 builder와 run image digest를 보존한다.
2. Boot만 4.2.0으로 바꾸고 기존 builder로 이미지를 만든다.
3. 동일 애플리케이션을 Resolute builder로 별도 생성한다.
4. 두 이미지에서 startup, readiness, CA trust, locale·timezone, memory limit 인식, shell 의존 명령을 비교한다.
5. Cloud Bindings 사용 여부와 비활성화 시 설정 대체 경로를 확인한다.
6. cache repository에는 지정 경로의 pull/push만 허용하고 credential이 로그와 이미지 layer에 남지 않는지 점검한다.

## 데이터와 요청 경계: Redis와 WebFlux는 조용한 동작 변경이 더 위험하다

Redis master/replica 구성에서는 이전에 무시되던 `spring.data.redis.database`가 4.2부터 실제 연결에 적용된다. 속성이 `1`인데 과거 동작 때문에 DB 0의 key에 의존했다면 업그레이드 뒤 DB 1을 읽고 쓰게 된다. 공식 권고는 DB 0이 의도라면 속성을 제거하거나 `0`으로 명시하는 것이다.[5]

이 변화는 시작 실패보다 위험할 수 있다. 애플리케이션이 정상 기동하고 Redis 연결도 성공하지만 cache가 비어 보이거나 다른 keyspace에 새 데이터를 쓰기 때문이다. 배포 전에는 설정 파일만 읽지 말고 master와 replica 양쪽에서 실제 선택 DB, 대표 key, TTL과 write 위치를 관찰해야 한다. 카나리와 기존 인스턴스가 잠시 공존한다면 서로 다른 DB를 보면서도 각각 정상처럼 보일 수 있으므로 동일 business key의 read/write를 교차 확인해야 한다.

WebFlux multipart 기본값도 바뀐다. `spring.webflux.multipart.max-disk-usage-per-part`는 무제한인 `-1B`에서 `1MB`로, `spring.webflux.multipart.max-parts`는 무제한인 `-1`에서 `50`으로 변경된다.[6] 큰 파일 하나 또는 작은 part가 많은 요청은 코드 변경 없이 거부될 수 있다. 제한을 무조건 `-1`로 돌리기보다 정상 업무의 최대 크기와 part 수를 측정해 명시하는 편이 안전하다. 무제한 복원은 호환성은 높이지만 disk pressure와 resource exhaustion 방어를 함께 없앨 수 있다.

제안 검증은 정상값, 정확한 경계값, 경계를 하나 넘긴 값을 각각 전송하고 응답 상태와 임시 파일 정리를 확인하는 방식이다. 이 요청 fixture는 이 글에서 실행하지 않았다. 따라서 특정 오류 코드나 처리량 결과를 주장하지 않는다. 서비스의 exception handler와 gateway 제한까지 포함한 실제 배포 경로에서 판정해야 한다.

## TLS·LDAP·OTLP: 무시되던 옵션이 시작 실패로 바뀐다

gRPC client·server, LDAP client·embedded LDAP server, OTLP tracing·logging exporter에 적용할 수 없는 SSL bundle cipher 또는 protocol 옵션이 있으면 4.2는 이를 무시하지 않고 애플리케이션 시작을 실패시킨다.[5] Fail-fast는 잘못된 TLS 정책을 조기에 드러내지만, 하나의 공통 bundle을 여러 component가 공유하고 각 client의 지원 범위가 다르면 업그레이드 직후 전체 서비스가 뜨지 않을 수 있다.

대응은 보안 옵션을 무조건 제거하는 것이 아니다. component별 지원 범위를 확인하고 필요한 경우 별도 SSL bundle로 분리한다. 의도적으로 지원되지 않는 cipher를 넣은 negative test에서 시작 실패를 확인하고, 허용 bundle에서는 실제 handshake와 인증서 chain을 검증한다. “context가 떴다”만으로는 hostname verification, client certificate, trust chain까지 확인되지 않는다.

Embedded LDAP는 SSL을 켤 때 SSL bundle이 필수다. 또한 embedded server 연결을 설명하는 값은 이제 `spring.ldap.embedded` 설정이 우선한다.[5] LDAPS 통합 테스트와 production LDAP 설정을 같은 profile에서 섞었다면 test 전용 bundle과 endpoint가 명확히 분리돼 있는지 확인해야 한다.

관측성 쪽에는 활용 가치가 있는 변화도 있다. OTLP endpoint, headers, compression을 `management.opentelemetry.otlp` 아래 한 번 설정해 traces, logs, metrics exporter가 공유할 수 있고, 신호별 속성이 있으면 그것이 우선한다.[5] 공통 collector와 인증 header를 한 곳에서 관리하면서 예외만 신호별로 둘 수 있다. 반면 OpenTelemetry semantic conventions 적용은 자동 전환이 아니라 `management.observations.conventions=open-telemetry`로 켜는 opt-in이며 안정 상태 convention만 대상이다.[5] 기존 dashboard·alert가 meter 이름과 label에 묶여 있다면 Boot 버전 전환과 convention 전환을 같은 배포에 넣지 않는 편이 원인 분리에 유리하다.

## 설정 migrator를 경고 도구가 아니라 실패 게이트로 쓴다

공식 업그레이드 문서는 한 릴리스보다 더 뒤에 있다면 건너뛴 버전의 릴리스 노트도 검토하라고 안내한다. 또한 `spring-boot-properties-migrator`를 임시 runtime dependency로 추가해 변경된 속성을 진단할 수 있다.[8] 이 글의 직접 비교 기준은 공식 설정 변경표가 다루는 4.1.3→4.2.0이다. 4.0이나 그 이전에서 한 번에 올라온다면 이 글 하나로 중간 경계를 대신할 수 없다.

4.2 migrator는 renamed·unsupported 속성을 발견했을 때 시작 실패 정책도 제공한다. `never`는 시작을 막지 않고, `on-error`는 더는 지원되지 않는 속성에서 실패하며, `on-warning`은 이름 변경과 미지원 속성 모두에서 실패한다.[8] 비프로덕션에서는 `on-warning`을 승격 게이트로 사용하면 “로그에는 경고가 있었지만 서비스는 떴다”는 누락을 줄일 수 있다.

다만 migrator가 모든 설정 출처를 보는 것은 아니다. `@PropertySource`처럼 environment에 늦게 들어오는 값은 검사 대상이 아니며, 마이그레이션을 마친 뒤 migrator dependency를 제거해야 한다.[8] Kubernetes Secret·ConfigMap, 외부 configuration server, profile별 override, command-line argument도 최종 effective configuration 관점에서 별도 inventory가 필요하다.

> 다음 설정은 **비프로덕션 검증용 제안**이며 이 글에서 실행하지 않았다. 프로젝트의 Maven·Gradle 구성과 배포 정책에 맞게 적용해야 한다.

```properties
spring.properties.migrator.fail=on-warning
```

승격 조건은 단순히 프로세스가 뜨는 것이 아니라 migrator warning·error가 0이고, 변경한 속성이 실제 운영 profile에서도 같은 effective value를 만드는 것이다. 검증이 끝나면 migrator를 제거하고 다시 package해 production artifact에 임시 도구가 남지 않게 한다.

## 활용 사례: 새 기능은 업그레이드 이유가 아니라 검증 우선순위다

4.2를 일찍 검토할 실질적인 이유는 있다. 여러 AMQP 1.0 broker를 상대해야 한다면 범용 Qpid ProtonJ2 기반 starter와 RabbitMQ 전용 starter를 구분할 수 있다. OTLP 공통 설정은 세 신호의 collector endpoint와 인증 header 중복을 줄일 수 있다. Registry-backed build cache는 로컬 volume을 공유하지 않는 ephemeral CI runner에서 build layer를 재사용하는 선택지를 제공한다.[5]

하지만 기능의 존재와 조직의 이득은 별개다. AMQP 전환은 broker와 메시지 semantics 검증이 필요하고, 공통 OTLP 설정은 secret 배포와 신호별 override 우선순위를 확인해야 하며, registry cache는 저장·전송 비용과 쓰기 권한을 추가한다. 공식 자료에는 조직별 CI 절감 시간, registry 비용, 상용 지원 가격이 없다. 따라서 “무료 업그레이드”나 비용 절감을 일반화할 수 없다.

라이선스 차원에서 v4.2.0 소스는 Apache License 2.0이다.[9] 공식 지원 정책은 minor version을 최소 12개월 지원하고 별도의 상용 연장 지원도 제공한다고 설명한다.[10] 그러나 확인한 공식 자료에는 정확한 4.2 OSS 지원 종료일이나 상용 지원 가격이 제시되지 않는다. 일정과 비용은 임의로 계산하지 말고 도입 시점의 공식 정책과 조직 계약을 다시 확인해야 한다.

## 도입 판단: 즉시 채택, 조건부 채택, 보류를 나눈다

**즉시 검토 가치가 큰 경우**는 Java 17 이상과 지원 빌드 도구를 이미 사용하고, Spring Framework 7.1 계열 및 새 관리 의존성이 필요하며, AMQP 1.0·공통 OTLP·registry build cache 같은 변화가 구체적인 문제를 해결하는 팀이다. 단, 실제 broker·proxy·Redis·image 환경을 재현할 수 있고 핵심 서드파티 starter와 APM agent의 호환 근거가 있어야 한다.

**조건부 채택**은 4.2 기능은 필요하지만 base image, proxy, upload, Redis 또는 TLS 경계 중 일부를 아직 검증하지 못한 경우다. 이때는 전면 전환 대신 낮은 트래픽 카나리와 명시적 완화 스위치를 사용한다. relative redirect는 `server.tomcat.servlet.use-relative-redirects=false`, Redis DB 0은 속성 제거 또는 `0`, multipart는 검증된 명시 한도로 이전 동작을 복원할 수 있다. Buildpacks는 `paketobuildpacks/builder-noble-java-tiny`로 이전 builder 계열을 선택할 수 있지만, 실제 롤백은 앞서 보존한 builder와 run image의 immutable digest를 둘 다 명시해야 성립한다.[5]

**보류가 합리적인 경우**도 있다. Spring Cloud Bindings에 의존하지만 비활성화 뒤 설정 공급 경로가 없거나, 외부 WAS가 Servlet 6.1을 지원하지 않거나, native image toolchain이 GraalVM 25에 준비되지 않았거나, 핵심 사내 platform library와 서드파티 starter가 Spring Framework 7.1 조합을 검증하지 않았다면 먼저 선행 작업을 끝내야 한다. 브로커 프로토콜, proxy header, multipart 한도, Redis keyspace를 운영과 비슷하게 재현할 수 없는 상태도 마찬가지다.

## 운영 경계와 실패 경로를 롤백 단위로 묶는다

롤백 artifact는 “이전 JAR 하나”가 아니다. 최소한 다음 항목을 한 release unit으로 보존해야 한다.

- 4.1 실행 artifact와 정확한 JDK·빌드 도구 버전
- 4.1의 resolved dependency 또는 lock 결과
- 이전 application configuration과 secret schema
- 이전 builder·run image의 tag가 아닌 digest
- 이전 broker client 선택과 메시지 포맷 계약
- Redis logical DB와 대표 keyspace 증거
- proxy·redirect 기대값과 관측 dashboard

버전만 4.1로 되돌리고 4.2용 forwarded 설정이나 새 base image가 남으면 완전한 롤백이 아니다. 반대로 데이터 schema, Redis keyspace, 메시지 포맷을 4.2 배포와 함께 비호환으로 바꿨다면 애플리케이션 롤백만으로 복구되지 않는다. 데이터와 메시지 변경은 4.1 consumer가 읽을 수 있는 backward-compatible 단계로 먼저 배포해야 한다.

카나리 중단 기준도 배포 전에 수치와 관찰 대상으로 정의한다. 일반적인 error rate만 보면 Redis DB 전환처럼 “정상 응답이지만 다른 데이터”인 실패를 놓친다. startup·readiness 외에 redirect `Location`, upload rejection, Redis keyspace, broker lag와 redelivery, OTLP export 실패, TLS handshake, container restart를 함께 본다. 각 신호의 허용치는 조직 SLO와 기존 4.1 기준선에서 정해야 하며, 이 글은 측정하지 않은 숫자를 제시하지 않는다.

## 제안 검증 체크리스트

아래 절차는 실행 결과가 아니라 **도입 전 검증안**이다. 실제 서비스의 의존성과 배포 환경에 맞게 줄이거나 확장하고, 결과에는 revision·환경·관찰값을 남겨야 한다.

1. **기준선을 고정한다.** 현재 4.1.x patch, JDK, Maven·Gradle, 외부 container, dependency report, image digest, effective configuration을 저장한다.
2. **Boot만 먼저 올린다.** Spring Framework·Security·Data·Hibernate·Micrometer 직접 override를 목록화하고 BOM과 충돌하는 값은 제거하거나 호환 근거를 남긴다.
3. **설정 gate를 건다.** migrator를 임시 추가하고 비프로덕션에서 `spring.properties.migrator.fail=on-warning`으로 시작한다. warning과 error가 0이 되면 dependency를 제거한다.[8]
4. **소스·바이너리 경계를 확인한다.** compile, unit, integration test를 실행하고 4.0 deprecation 제거로 인한 참조 실패와 RestTemplate·TestRestTemplate 신규 deprecation을 구분한다.[5]
5. **AMQP 선택을 명시한다.** AMQP 0.9 유지, RabbitMQ AMQP 1.0, 범용 AMQP 1.0 중 하나를 고르고 실제 broker에서 연결·publish·consume·retry·redelivery를 시험한다.
6. **실제 proxy를 통과한다.** Forwarded·X-Forwarded 값, 외부 scheme·host·port, context prefix, redirect, OAuth callback을 검증하며 구·신 forwarded 속성을 동시에 두지 않는다.
7. **multipart 경계를 친다.** 1MB보다 큰 part, 50개보다 많은 part, 정상값과 정확한 경계값을 보내고 성공·거부·임시 파일 정리를 확인한 뒤 업무 한도를 명시한다.
8. **Redis keyspace를 대조한다.** master/replica 환경에서 property와 URL의 DB 값을 확인하고 배포 전후 동일 business key의 read/write 위치를 관찰한다.
9. **SSL bundle을 분해한다.** LDAP·gRPC·OTLP별 cipher와 enabled protocol 지원을 확인하고, 지원되지 않는 옵션에서는 의도한 시작 실패가 나는지 negative test를 둔다.
10. **OCI 이미지를 실제로 만든다.** builder·run image digest, Ubuntu 26.04 전환, shell 부재, Docker daemon 권한, private registry pull/push와 base image 정책을 확인한다.[7]
11. **Cloud Bindings 경로를 확인한다.** 기능 사용 여부를 inventory하고, 알려진 시작 실패가 발생할 경우 비활성화 이미지에서 connection 설정이 어떻게 공급되는지 검증한다.[5]
12. **관측성 전환을 분리한다.** Boot 업그레이드와 OpenTelemetry convention opt-in을 다른 toggle로 운영하고 metric name, label, trace·log correlation, dashboard와 alert를 비교한다.
13. **카나리를 실제 트래픽에 둔다.** startup, readiness, error, redirect, upload rejection, Redis keyspace, broker 상태, OTLP export와 TLS 연결을 동시에 관찰한다.
14. **롤백을 리허설한다.** 4.1 artifact, 이전 설정, builder·run image를 함께 재배포하고 핵심 사용자 경로와 4.1 consumer의 데이터·메시지 호환성을 다시 확인한다.
15. **승격 조건을 잠근다.** migrator 경고 0, 필수 test 통과, 서드파티 호환 확인, 카나리 SLO 충족, 롤백 리허설 성공과 소유자 승인을 모두 요구한다. 하나라도 확인되지 않으면 전면 배포하지 않는다.

## 결론: 4.2의 위험은 Java 버전보다 숨은 운영 기본값에 있다

Spring Boot 4.2.0은 실제 배포된 GA이며 Java 17 기준을 유지한다. 그렇다고 4.1의 안전한 drop-in replacement는 아니다. AMQP starter는 같은 이름으로 다른 프로토콜 선택을 뜻하고, forwarded header와 redirect는 외부 URL을 바꾸며, Buildpacks는 OS 기반과 shell 가용성을 바꾼다. WebFlux multipart는 새 기본 제한을 갖고 Redis master/replica는 논리 DB 설정을 실제 적용하며, 일부 SSL bundle 오류는 시작 실패로 승격된다.

이 변화들은 대부분 나쁜 변경이 아니다. 모호했던 설정을 명시적으로 만들고, 잘못된 TLS 옵션을 일찍 실패시키며, AMQP 1.0과 OTLP 공통 설정, registry cache 같은 새 선택지를 제공한다. 문제는 각각의 성공 조건이 compile 결과가 아니라 실제 운영 경계에 있다는 점이다.

도입 판단은 기능 수가 아니라 검증 가능성으로 내리는 편이 안전하다. 설정 migrator를 실패 게이트로 사용하고, broker·proxy·upload·Redis·TLS·image를 실제와 가까운 환경에서 확인하며, 4.1 artifact와 설정·base image를 한 단위로 롤백할 수 있어야 한다. 그 준비가 됐다면 4.2는 통제 가능한 업그레이드다. 준비되지 않았다면 GA라는 상태만으로 전면 배포를 서두를 이유는 없다.

## Sources

[1] https://spring.io/blog/2026/11/19/spring-boot-4-2-0-available-now
[2] https://github.com/spring-projects/spring-boot/releases/tag/v4.2.0
[3] https://repo1.maven.org/maven2/org/springframework/boot/spring-boot/4.2.0/
[4] https://docs.spring.io/spring-boot/4.2/system-requirements.html
[5] https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.2-Release-Notes
[6] https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.2-Configuration-Changelog
[7] https://docs.spring.io/spring-boot/4.2/gradle-plugin/packaging-oci-image.html
[8] https://docs.spring.io/spring-boot/4.2/upgrading.html
[9] https://raw.githubusercontent.com/spring-projects/spring-boot/v4.2.0/LICENSE.txt
[10] https://github.com/spring-projects/spring-boot/wiki/Supported-Versions
