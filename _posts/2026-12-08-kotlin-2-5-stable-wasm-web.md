---
title: 'Kotlin 2.5 평가안: Stable Kotlin/Wasm, webpack 없는 브라우저 앱, ES2020'
date: 2026-12-08 02:50:00 +0900
categories: ["개발/프론트엔드"]
description: 'Kotlin 2.5.0에서 Stable이 된 Kotlin/Wasm과 Kotlin/JS ES2020을 같은 코드로 비교하기 위한 평가안과 webpack-free 배포·브라우저 테스트·Node.js 도구 체인의 안정성 검증 설계를 정리한다.'
featured_image: 'https://picsum.photos/seed/kotlin-2-5-stable-wasm-web/1600/900'
tags: [kotlin, kotlin-2-5, kotlin-wasm, kotlin-js, webassembly, es2020, multiplatform]
---

![구름 낀 들판에 놓인 낡은 브라운관 TV](https://picsum.photos/seed/kotlin-2-5-stable-wasm-web/1600/900)

Kotlin 2.5.0 웹 변화의 정확한 출발점은 **Kotlin/Wasm 컴파일러 타깃이 Stable 단계에 들어갔다**는 것이다. 모든 Kotlin 웹 앱의 즉시 전환 여부는 별도 평가가 필요하다. 안정화된 API에는 Kotlin의 호환성 규칙이 적용되고, 베타 시기보다 생성 바이너리가 작아졌으며 다른 Kotlin 타깃과의 의미론 일관성도 개선됐다. 동시에 브라우저 앱을 webpack 없이 배포하는 모드, `wasmJs`용 새 브라우저 테스트 DSL, Kotlin/JS의 `es2020` 타깃, 새 Node.js 도구 체인 프로비저닝이 2.5.0에 들어왔다.[1]

그러나 한 릴리스 안에서도 기능별 안정성 등급은 다르다. Kotlin/Wasm 자체는 Stable이지만 JavaScript 상호운용 설계, WebAssembly Component Model 지원, 일반 Wasm 상호운용용 `@WasmImport`·`@WasmExport`는 안정화 범위 밖이다. webpack-free 설정은 실험적 Wasm DSL을 사용하고, 브라우저 테스트 DSL과 새 Node.js 도구 체인도 실험 단계다. 언어 쪽의 full value classes와 companion extensions 역시 Experimental이며, Kotlin/Native의 Swift export는 Beta다.[1] 이 글의 목적은 이 경계를 지운 채 “2.5 전체가 안정화됐다”고 선언하는 대신, 지금 운영 후보로 평가할 수 있는 축과 별도 격리가 필요한 축을 하나의 실험 구조로 나누는 데 있다.

## Stable이 바꾼 것과 바꾸지 않은 것

Stable 승격은 공개된 안정 영역에 호환성 정책을 적용하며, 실제 버그와 브라우저·라이브러리별 성능은 운영 평가에서 확인한다. 핵심은 공개된 안정 영역이 호환성 정책 아래 들어왔다는 점이다. 따라서 팀은 Kotlin/Wasm을 단기 데모 전용 기술로 취급하던 단계에서 벗어나, 지원 브라우저와 종속성 조건을 명시한 운영 후보로 평가할 수 있다. 반면 실제 서비스의 준비도는 UI 프레임워크, npm 종속성, 브라우저 기능, 배포 방식, 관측성까지 합쳐 판단해야 한다.

웹 타깃 선택도 용도에 따라 갈린다. 공식 웹 개요는 JavaScript/TypeScript 코드베이스와 비즈니스 로직만 공유하거나 웹 네이티브 UI를 쓰는 경우 Kotlin/JS를, UI와 애플리케이션 로직을 함께 공유하는 경우 Kotlin/Wasm을 우선 검토하도록 안내한다. `wasmJs`는 브라우저와 Node.js에서 실행되고, `wasmWasi`는 WASI 런타임을 겨냥한다. 두 타깃은 이름만 다른 동일 제품이 아니며, 현재 `wasmJs` 쪽의 테스트와 도구 지원 범위가 더 넓다.[2]

이 차이를 인정하면 비교 실험의 질문도 선명해진다.

1. 공통 도메인 코드의 결과와 예외 의미가 JS와 Wasm에서 같은가?
2. 브라우저 시작 시간, 전송 바이트, 메모리, 반복 계산 시간은 실제 서비스 fixture에서 어떻게 다른가?
3. 기존 npm·TypeScript 생태계와 만나는 비용은 어느 쪽이 낮은가?
4. webpack-free 배포가 단순해지는 만큼 import map과 캐시 정책을 우리가 책임질 준비가 됐는가?

이 네 질문에 답하지 않은 채 작은 계산 루프 하나만 재면 타깃 선택에 필요한 정보가 빠진다.

## 같은 코드를 두 타깃으로 만드는 최소 구조

비교에서는 알고리즘을 `commonMain`에 한 번만 두고 순수 계산과 상태 전이를 공유한다. DOM 렌더링·시간 측정·결과 수집은 타깃별 어댑터가 맡는다. 다음과 같은 소스셋 구성이 출발점이다.

```text
src/
├── commonMain/kotlin/benchmark/Cart.kt
├── commonTest/kotlin/benchmark/CartTest.kt
├── jsMain/kotlin/benchmark/BrowserAdapter.kt
├── wasmJsMain/kotlin/benchmark/BrowserAdapter.kt
├── jsTest/kotlin/benchmark/BrowserContractTest.kt
└── wasmJsTest/kotlin/benchmark/BrowserContractTest.kt
```

공통 코드는 외부 시간이나 DOM을 직접 읽지 않게 한다.

```kotlin
data class Line(val price: Long, val quantity: Int)

data class CartSummary(
    val itemCount: Int,
    val subtotal: Long,
    val discount: Long,
) {
    val total: Long get() = subtotal - discount
}

fun summarize(lines: List<Line>, discountRate: Int): CartSummary {
    require(discountRate in 0..100)
    val count = lines.sumOf(Line::quantity)
    val subtotal = lines.sumOf { it.price * it.quantity }
    val discount = subtotal * discountRate / 100
    return CartSummary(count, subtotal, discount)
}
```

이 함수는 일부러 `Long`, 컬렉션 순회, 입력 검증을 함께 사용한다. 너무 단순한 `Int` 덧셈만으로는 실제 앱의 숫자 표현과 할당 비용을 반영하기 어렵다. 다만 이 코드를 제시했다고 해서 성능 결과가 생긴 것은 아니다. 실제 입력 분포와 반복 횟수, 브라우저, 빌드 산출물을 통제해 실행하기 전까지는 **벤치마크 제안**일 뿐이다.

Gradle에서는 두 실행 타깃을 나란히 선언한다. Kotlin/JS에만 ES2020 출력을 설정하고, Wasm 브라우저 배포에는 webpack-free 모드를 선택한다.

```kotlin
import org.jetbrains.kotlin.gradle.ExperimentalJsTestDsl
import org.jetbrains.kotlin.gradle.ExperimentalWasmDsl
import org.jetbrains.kotlin.gradle.dsl.KotlinBrowserBundler

plugins {
    kotlin("multiplatform") version "2.5.0"
}

kotlin {
    js {
        browser()
        binaries.executable()
        compilerOptions {
            target.set("es2020")
        }
    }

    @OptIn(ExperimentalWasmDsl::class)
    wasmJs {
        browser(bundler = KotlinBrowserBundler.NONE)
        binaries.executable()
    }
}
```

`es2020`은 Kotlin/JS 컴파일러가 ECMAScript 2020까지의 지원 기능을 출력에 사용할 수 있게 한다. 예를 들어 Kotlin `Long`은 JavaScript `BigInt`를 활용할 수 있다. 이는 JS 산출물이 무조건 작아지거나 빨라진다는 뜻이 아니다. 구형 실행 환경을 지원해야 한다면 ES2020 호환 범위를 확인해야 하며, 비교할 때도 ES5 기본값과 ES2020 결과를 섞어서는 안 된다.[1]

## webpack-free가 바꾸는 배포 경로

Kotlin/Wasm의 기존 `browser {}` 흐름은 배포 번들과 개발 서버에 webpack을 사용한다. 2.5.0의 대안 모드는 ES modules와 import maps를 기반으로 한다. 배포 작업은 컴파일 결과와 npm 종속성을 전용 디렉터리에 복사하고 import map을 만든다. 그 결과를 그대로 배포하거나 다른 번들러의 입력으로 사용할 수 있다. 기존 프로젝트는 영향을 받지 않으며 webpack 방식이 여전히 기본값이다.[1]

따라서 `KotlinBrowserBundler.NONE`의 의미는 “웹 도구가 전부 사라진다”가 아니라 “Kotlin Gradle 플러그인이 webpack으로 하나의 번들을 만드는 단계를 선택하지 않는다”에 가깝다. 운영 검증에는 다음 항목이 추가돼야 한다.

- 정적 호스팅이 `.mjs`, `.wasm`, import map을 올바른 MIME type으로 제공하는가?
- HTML과 import map은 짧게, 해시가 붙은 불변 산출물은 길게 캐시하도록 정책을 나눴는가?
- base path가 `/`가 아닌 프리뷰 환경에서도 모듈 경로가 해석되는가?
- CSP가 inline import map 또는 모듈 로딩을 막지 않는가?
- npm 종속성이 늘어났을 때 요청 수와 워터폴이 허용 범위 안에 있는가?
- 서비스 워커가 이전 import map과 새 Wasm 파일을 혼합 캐시하지 않는가?

webpack-free 산출물은 Vite나 다른 번들러의 입력으로도 사용할 수 있다. 핵심은 Kotlin 플러그인의 webpack 기본 파이프라인에 묶이지 않고 배포 후처리를 선택할 수 있다는 점이다. 반대로 npm 의존성이 많고 기존 webpack 플러그인에 의존하는 앱이라면 기본 모드를 유지하는 편이 더 단순할 수 있다.

## 브라우저 계약부터 같게 만든다

성능을 재기 전에 결과의 동등성을 검증한다. 공통 테스트에는 경계값, 잘못된 할인율, 큰 `Long` 값, 빈 장바구니를 넣는다. 브라우저 테스트에는 DOM에 그려진 결과와 JavaScript에서 관찰되는 값을 추가한다. 2.5.0은 Kotlin/JS에 먼저 도입된 실험적 브라우저 테스트 DSL을 `wasmJs`에도 확장했다. Playwright가 Chromium·Firefox·WebKit 실행을 담당하지만 이 DSL은 아직 active development 상태이며, 같은 타깃에서 기존 Karma 설정과 함께 쓸 수 없다.[1]

```kotlin
import kotlin.time.Duration.Companion.seconds

kotlin {
    wasmJs {
        browser {
            @OptIn(ExperimentalJsTestDsl::class)
            test {
                timeout = 30.seconds
                headless = providers.environmentVariable("CI")
                    .map(String::toBoolean)
                    .orElse(false)
                chromium()
                firefox()
                webkit()
            }
        }
    }
}
```

위 설정은 공식 DSL의 `wasmJs` 예시를 비교 프로젝트에 맞게 옮긴 것이다. Kotlin/JS에도 같은 브라우저·timeout 정책을 별도 `js { browser { test { ... } } }` 블록으로 적용해 두 타깃의 조건을 맞춘다. 이 글에서는 Gradle 빌드와 브라우저 테스트를 실행하지 않았으므로 “세 브라우저에서 통과했다”고 주장하지 않는다.

권장 계약 테스트는 다음과 같다.

| 계약 | JS와 Wasm에서 확인할 값 |
|---|---|
| 계산 결과 | `itemCount`, `subtotal`, `discount`, `total` 완전 일치 |
| 실패 의미 | 잘못된 할인율이 성공값으로 조용히 바뀌지 않음 |
| 직렬화 | 결과 필드 이름과 숫자 표현을 명시적으로 비교 |
| DOM | 동일 fixture가 같은 텍스트와 접근 가능한 이름을 생성 |
| 새로고침 | deep link·base path에서 모듈과 Wasm 로드 성공 |
| 캐시 갱신 | 새 배포 뒤 HTML/import map/산출물 버전 혼합 없음 |

## JavaScript interop는 별도 위험 목록으로 둔다

Kotlin/Wasm이 Stable이어도 JavaScript interop 설계는 계속 진화한다. 공식 문서는 외부 인터페이스의 런타임 타입 정보가 없고, `dynamic` 대신 `JsAny`를 사용하며, Wasm 쪽은 ES modules만 지원하는 등 Kotlin/JS와의 차이를 명시한다. `@JsExport`에서 생성하는 TypeScript 선언도 Experimental이고, callable JavaScript object를 위한 `@nativeInvoke`는 안정 설계가 나오기 전의 임시 해법이다.[3]

따라서 공통 계산 코드는 안정 영역에 남기고 상호운용을 좁은 어댑터 뒤로 숨기는 편이 좋다.

```kotlin
// 타깃별 구현이 담당할 좁은 경계
interface ResultSink {
    fun publish(summary: CartSummary)
}

fun runScenario(lines: List<Line>, rate: Int, sink: ResultSink) {
    sink.publish(summarize(lines, rate))
}
```

Kotlin 객체 전체를 JavaScript에 그대로 노출하기보다 문자열·숫자·명시적 DTO처럼 지원되는 표면만 건너게 한다. interop API를 변경해야 할 때도 도메인 코드까지 흔들리지 않는다. npm 라이브러리 호출, TypeScript 선언 생성, JavaScript 예외 변환은 별도의 호환성 테스트와 업그레이드 체크리스트를 가져야 한다.

Component Model도 마찬가지다. Kotlin/Wasm Stable이라는 문구를 “언어 중립 컴포넌트 ABI까지 안정화됐다”로 확대하면 안 된다. Component Model 또는 일반 `@WasmImport`·`@WasmExport`가 핵심인 프로젝트는 해당 표면의 현재 상태를 별도 기술 선택으로 기록하고, 컴파일러 업그레이드마다 재검증해야 한다.[1]

## Node.js 도구 체인의 재현성 범위

Kotlin 2.5.0의 새 Node.js toolchain은 Gradle JVM toolchain과 비슷한 모델을 지향한다. 공식 Node.js 사이트에서 HTTPS로 배포판을 받고, `~/.kotlin/toolchains/nodejs`에 머신 단위로 캐시하며, 실제 Node 실행 파일이 필요한 작업에서 온디맨드로 설치한다. 빌드 전체가 공유하는 서비스라 병렬 서브프로젝트가 같은 배포판을 재사용할 수 있다.[1]

```properties
# gradle.properties
kotlin.js.nodeJsToolchainMode=download
kotlin.defaultNodeJsVersion=24.22.1
```

하지만 이 도구 체인은 Experimental이고 기존 프로젝트는 이전 메커니즘을 유지한다. 그래서 적용 순서는 “옵션을 켠 뒤 성공했으니 끝”이 아니라 다음처럼 잡아야 한다.

1. CI 이미지와 개발 환경에서 선택된 `node --version`을 로그로 남긴다.
2. 빈 캐시 설치와 warm cache 설치를 각각 확인한다.
3. 사내 미러·프록시·오프라인 빌드 정책을 검증한다.
4. 캐시 디렉터리의 권한과 수명, CI 공유 캐시 키에 OS·아키텍처·Node 버전을 포함한다.
5. 장애 시 이전 `NodeJsEnvSpec` 방식으로 돌아가는 절차를 문서화한다.

호스트에 설치된 Node를 쓰는 preinstalled 모드도 가능하지만, 이때는 `PATH`가 실행 환경마다 달라지지 않도록 실행 파일 위치를 명시하는 편이 안전하다. 새 설정 플러그인은 빌드 수준에서 한 번 구성해야 하며 서브프로젝트마다 충돌하는 값을 선언하는 모델이 아니다.[1]

## 실행하지 않은 Wasm/JS 비교 벤치마크 설계

다음은 결과가 아니라 **실행 제안**이다. 같은 커밋, 같은 최적화 모드, 같은 정적 서버, 같은 브라우저 버전에서 JS와 Wasm을 번갈아 측정한다. 개발 서버의 HMR 비용과 production distribution의 비용을 섞지 않는다.

### 1. 빌드 산출물

- 압축 전 파일 합계
- Brotli 또는 gzip 전송 크기
- 초기 경로에 필요한 요청 수
- `.wasm`, `.mjs`, import map, 기타 정적 자산의 개별 크기
- source map을 배포 크기에서 포함할지 여부

Stable Kotlin/Wasm은 suspend lambda 클래스 공유로 평균 3~4% 바이너리 감소를 설명하지만, 이는 공급자 측 평균이며 특정 앱의 결과가 아니다. 앱 자체의 베타 대비 차이도 이전 Kotlin 버전과 2.5.0을 같은 조건으로 직접 빌드해 확인해야 한다.[1]

### 2. 초기 로딩

브라우저 캐시를 비운 cold run과 캐시가 찬 warm run을 독립 집계한다. 최소 30회 이상 반복하되 횟수는 사전 등록하고, 중앙값과 p75·p95를 함께 본다.

- navigation start → 첫 모듈 평가
- Wasm 다운로드 → compile/instantiate 완료
- 앱 초기화 → 첫 의미 있는 UI 표시
- 첫 입력 처리 가능 시점
- 전송 바이트와 캐시 적중 여부

네트워크 조건은 로컬 무제한과 지연·대역폭 제한 프로파일로 나눈다. Wasm이 계산에서 빨라도 초기 다운로드·컴파일 비용이 크면 짧은 세션에서는 이점이 사라질 수 있다.

### 3. 런타임과 메모리

앞의 `summarize()`를 실제 서비스 분포에 가까운 100개·1,000개·10,000개 행으로 실행한다. JIT·Wasm 최적화가 안정되도록 워밍업 구간을 버린 뒤 측정 구간을 연다. 전체 반복 시간을 한 숫자로만 비교하지 말고 다음을 기록한다.

- 처리량과 p50·p95 지연
- 최대 메모리와 steady-state 메모리
- 긴 작업(long task) 수
- GC 또는 메모리 압박이 나타나는 구간
- DOM 업데이트를 포함한 경우와 순수 계산만 한 경우

측정 harness 자체가 결과를 오염시키지 않도록 타이머 호출과 JSON 직렬화는 측정 구간 밖으로 뺀다. JS와 Wasm이 동일 입력을 받았는지 해시로 확인하고, 결과 불일치가 한 번이라도 있으면 성능 비교를 실패 처리한다.

### 4. 브라우저와 회귀 기준

Chromium 하나로 결론을 내리지 않는다. 지원 정책에 포함된 Firefox와 WebKit도 별도 코호트로 측정한다. 평균값을 보기 전에 운영 예산을 정한다. 예를 들면 “cold p75 첫 UI 1.5초 이하”, “초기 압축 전송량 500KB 이하”, “JS 대비 오류율 차이 0” 같은 문턱을 실험 전에 합의한다. 팀이 실제 수치를 정하지 않은 상태에서 이 예시를 합격 기준으로 복사해서는 안 된다.

## 안정성 레지스터를 릴리스 체크리스트에 넣기

Kotlin 2.5.0 릴리스 발표는 Kotlin/Wasm을 Stable, Swift export를 Beta, Wasm·JS용 Build Tools API를 Alpha로 구분한다.[1] 일반 안정성 문서는 각 단계의 의미를 설명하지만 개별 기술의 최신 상태 반영에는 시차가 있을 수 있으므로, 버전별 상태 판정은 해당 릴리스 자료를 우선해야 한다.[4] 이 원칙을 프로젝트 레지스터로 옮기면 다음과 같다.

| 표면 | 2.5.0에서의 취급 | 운영 원칙 |
|---|---|---|
| Kotlin/Wasm 컴파일러 타깃 | Stable | 운영 후보, 호환성·브라우저 회귀 테스트 유지 |
| JS interop·Component Model·일반 Wasm interop | 안정화 범위 밖 | 좁은 어댑터, 업그레이드별 재검증 |
| webpack-free browser mode | 실험 DSL 사용 | 기본 webpack 경로와 rollback 유지 |
| 새 브라우저 테스트 DSL | Experimental/active development | Karma와 혼용 금지, CI에서 별도 검증 |
| Node.js toolchain | Experimental | 버전·캐시·미러 증거 기록 |
| full value classes·companion extensions | Experimental | 핵심 공개 모델에 성급히 채택하지 않음 |
| Swift export | Beta | Wasm 안정성과 별개로 관리 |

이 표는 “실험 기능은 절대 쓰지 말라”는 뜻이 아니다. 기능 플래그, 소유자, 철회 조건, 업그레이드 테스트를 붙이라는 뜻이다. 예컨대 webpack-free가 배포 구조를 크게 단순화한다면 제한된 서비스에서 시범 적용할 수 있다. 다만 실패했을 때 기본 webpack 경로로 되돌릴 수 있어야 한다.

## 도입 순서

실무에서는 한 번에 모든 새 기능을 켜기보다 다음 순서가 안전하다.

1. Kotlin 플러그인만 2.5.0으로 올리고 기존 JS 빌드와 테스트의 기준선을 저장한다.
2. 공통 도메인 코드를 `commonMain`으로 옮기고 JS 결과가 바뀌지 않았는지 확인한다.
3. `wasmJs` 타깃을 추가해 공통 계약 테스트를 통과시킨다.
4. Kotlin/JS에 ES2020을 적용하고 지원 런타임·`Long` 경계를 재검증한다.
5. Wasm의 기본 webpack 배포를 기준선으로 만든 뒤 webpack-free 모드를 별도 배포 경로에서 평가한다.
6. 브라우저별 기능·접근성·오류 수집을 확인한 뒤 미리 정한 성능 예산으로 JS와 Wasm을 비교한다.
7. 마지막으로 Node.js toolchain을 제한된 CI job에 적용하고 캐시·미러·rollback을 검증한다.

결론은 “Wasm 승리”나 “JS 유지” 둘 중 하나일 필요가 없다. 현대 브라우저에는 Wasm을 제공하고 다른 환경에는 JS를 제공하는 호환 모드도 가능하며, 웹 네이티브 UI와 JavaScript 생태계 결합이 중요한 화면은 Kotlin/JS에 남길 수 있다.[2] 중요한 것은 동일한 공통 코드와 동일한 사용자 시나리오를 기준으로 선택하고, Stable이라는 라벨이 덮지 않는 실험 표면을 배포 계약에 명시하는 것이다.

Kotlin 2.5.0은 Kotlin/Wasm을 운영 평가의 출발선으로 옮겼다. webpack-free 모드, ES2020, Node.js toolchain은 그 평가를 더 유연하게 만들지만 각각의 호환성·도구·안정성 비용을 지운 것은 아니다. 공통 로직의 동등성 검증을 먼저 통과시키고, 실제 산출물과 브라우저에서 측정한 뒤, interop를 좁게 유지하는 팀이라면 “Stable”을 마케팅 문구가 아니라 변경 관리 가능한 엔지니어링 계약으로 사용할 수 있다.

## Sources

[1] https://kotlinlang.org/docs/whatsnew25.html
[2] https://kotlinlang.org/docs/web-overview.html
[3] https://kotlinlang.org/docs/wasm-js-interop.html
[4] https://kotlinlang.org/docs/components-stability.html
