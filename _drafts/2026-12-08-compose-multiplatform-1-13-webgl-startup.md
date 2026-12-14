---
title: 'Compose Multiplatform 1.13: WebGL을 끼우고 데스크톱 시작 시간을 줄이는 법'
date: 2026-12-08 02:40:00 +0900
categories: ["개발/프론트엔드"]
description: 'Compose Multiplatform 1.13의 실험적 shared WebGL texture와 three.js 연동, iOS content-based sizing, 데스크톱 AppCDS·AotPrebuild를 검증 가능한 도입 실험으로 정리한다.'
featured_image: 'https://picsum.photos/seed/compose-multiplatform-1-13-webgl-startup/1600/900'
tags: [compose-multiplatform, kotlin, webgl, threejs, ios, appcds, aot, desktop]
---

![책상 위 노트북과 흰색 헤드폰](https://picsum.photos/seed/compose-multiplatform-1-13-webgl-startup/1600/900)

Compose Multiplatform 1.13.0은 웹, iOS, 데스크톱의 서로 다른 경계를 한 릴리스에서 건드린다. 웹에서는 Compose와 같은 WebGL context를 쓰는 texture에 그린 뒤 `Painter`로 UI에 넣을 수 있다. iOS에서는 SwiftUI·UIKit에 삽입한 Compose view가 가용 공간을 바탕으로 선호 크기를 보고할 수 있다. 데스크톱에서는 AppCDS와 AOT cache를 패키징 과정에 연결해 시작 시간을 줄이는 선택지가 생겼다.[1]

안정성 범위 확인에서 출발한다. **Compose Multiplatform 1.13.0 릴리스는 stable이지만 WebGL interop API는 experimental**이다. 릴리스 태그도 WebGL texture 렌더링 API를 experimental로 적고 있다. 같은 태그에는 Kotlin/JS·Wasm의 최소 Kotlin 버전, 데스크톱 배포에서 JRE font를 기본 제거하는 변경, Android 최소 SDK·compile SDK 변경 같은 migration 항목도 있다.[2] 따라서 stable 버전 승격과 새 API별 stable 계약은 서로 다른 상태다.

이 글은 세 기능을 **도입 전 검증안**으로 다룬다. 아래 코드와 측정 표는 재현 fixture의 설계이며, 브라우저·iOS 기기·JDK 25 패키지 실행은 후속 단계로 남아 있다. 특히 공식 자료의 “최대 4.8배”는 JetBrains가 작은 demo application에서 얻은 공급자 벤치마크다. 독자의 제품이 같은 개선폭을 얻는다는 뜻으로 사용하지 않는다.

## WebGL interop의 핵심은 canvas 삽입이 아니라 shared texture다

전통적인 웹 interop은 Compose canvas 옆에 별도 `<canvas>`를 놓고 위치와 크기를 동기화하는 방식을 사용한다. 1.13의 접근은 다르다. `rememberWebGLRenderTarget()`으로 texture-backed target을 만들고, target이 제공하는 WebGL context에서 그린 다음, `target.painter`를 일반 `Image`에 전달한다. Kotlin/Wasm과 Kotlin/JS web target 모두를 지원한다.[3]

이 구조의 장점은 WebGL 결과를 Compose의 레이아웃 안에 넣을 수 있다는 데 있다. `Modifier.size`, clipping, overlay와 함께 쓸 수 있고 Compose control과 3D 장면을 같은 UI 계층에서 배치할 수 있다. 반대로 lifecycle과 graphics state도 공유 경계가 된다. 외부 renderer가 framebuffer, viewport, blend state를 바꾼 뒤 복원하지 않으면 Compose의 다음 draw를 오염시킬 수 있다.

가장 작은 검증 fixture는 three.js 없이 단색 texture를 매 frame 갱신하는 단계에서 시작한다. 공식 문서의 흐름을 줄이면 다음과 같다.

```kotlin
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun WebGlProbe() {
    val target = rememberWebGLRenderTarget(IntSize(256, 256))
    if (target == null) {
        Text("WebGL rendering is unavailable")
        return
    }

    LaunchedEffect(target) {
        while (true) {
            withFrameNanos {
                target.render {
                    with(target.webGLContext) {
                        disable(WebGLRenderingContext.SCISSOR_TEST)
                        clearColor(0.08f, 0.32f, 0.72f, 1.0f)
                        clear(WebGLRenderingContext.COLOR_BUFFER_BIT)
                    }
                }
            }
        }
    }

    Image(
        painter = target.painter,
        contentDescription = "WebGL 검증용 파란 texture",
        modifier = Modifier.size(256.dp)
    )
}
```

이 예제에서 `target == null` 경로는 필수 실패 처리다. 지원되지 않는 환경을 정상적인 UI 상태로 모델링한다. 성공 경로만 시험하면 WebGL을 끈 브라우저, 지원하지 않는 device, context 생성 실패에서 앱 전체가 빈 화면이 되는 문제를 놓친다. 1.13 release note에는 WebGL2를 지원하지 않는 브라우저나 device에서 난해한 crash 대신 의미 있는 메시지를 보여 주도록 한 수정도 포함돼 있지만, 애플리케이션 수준 fallback UI는 여전히 설계해야 한다.[2]

검증은 다음 네 가지 트랙으로 구성한다.

1. texture가 최초 frame에 표시되는가.
2. Compose recomposition과 무관하게 animation frame이 갱신되는가.
3. composable을 제거했다 다시 넣었을 때 이전 GPU resource가 남지 않는가.
4. WebGL 사용 불가 상태에서 fallback text와 나머지 Compose UI가 정상 동작하는가.

frame rate만 보지 말고 browser performance trace에서 long task, GPU memory 증가, resize 때 texture 재생성 횟수도 기록한다. 화면을 100회 mount/unmount한 뒤 resource가 계속 늘어난다면 평균 FPS가 높아도 lifecycle 검증은 실패다.

## three.js는 Compose가 소유한 context와 framebuffer에 맞춘다

three.js를 붙일 때 renderer가 자기 canvas와 context를 새로 만들게 두면 shared texture의 장점을 잃는다. 공식 통합 순서는 Kotlin/Wasm 또는 Kotlin/JS용 binding을 정의하고, `target.htmlCanvas`와 `target.webGLContext`로 renderer를 초기화한 뒤, `target.render {}` 안에서 target framebuffer에 그리는 것이다.[3]

핵심 draw 경계는 다음 형태다. 이 조각은 `renderer`, `scene`, `camera`, `threeTarget` binding을 프로젝트에서 이미 정의했다는 전제이며, 프로젝트 binding에 연결해 사용하는 통합 골격이다.

```kotlin
target.render {
    renderer.resetState()
    renderer.setRenderTargetFramebuffer(threeTarget, target.framebuffer)
    renderer.setRenderTarget(threeTarget)
    try {
        renderer.render(scene, camera)
    } finally {
        renderer.setRenderTarget(null)
    }
}
```

`resetState()`는 필요한 방어 코드다. three.js가 cache한 graphics state와 Compose가 직전에 사용한 state가 다를 수 있기 때문이다. `finally`에서 기본 render target으로 돌아가는 것도 예외가 났을 때 shared context를 망가뜨리지 않기 위한 경계다. target 크기가 바뀌면 three.js 쪽 render target도 같은 pixel dimensions로 갱신해야 한다. CSS 크기, Compose의 `DpSize`, 실제 texture pixel 크기를 하나의 값으로 취급하면 고밀도 화면에서 blur나 과도한 allocation이 생길 수 있다.

정리도 composable lifecycle에 묶는다.

```kotlin
DisposableEffect(renderer, target) {
    onDispose {
        renderer.dispose()
        target.markGLStateStale()
    }
}
```

공식 문서는 cleanup이 shared WebGL context를 변경한다면 `markGLStateStale()`을 호출하도록 안내한다.[3] 검증 fixture에서는 scene을 열고 닫을 때 geometry, material, texture도 누가 dispose하는지 소유권 표를 만든다. `renderer.dispose()` 하나가 애플리케이션이 생성한 모든 resource의 수명을 대신한다고 가정하지 않는다.

three.js interop의 합격 기준은 “cube가 보인다”보다 넓어야 한다.

- Compose button을 scene 위에 overlay하고 pointer hit testing이 의도대로 나뉜다.
- resize와 device-pixel-ratio 변경 후 aspect ratio와 texture 해상도가 맞는다.
- tab을 background로 보냈다 돌아온 뒤 animation clock이 큰 delta로 폭주하지 않는다.
- WebGL context loss와 복구 시 fallback 또는 재초기화 경로가 동작한다.
- scene mount/unmount 반복 뒤 GPU resource와 JavaScript object 수가 안정된다.
- Kotlin/Wasm과 Kotlin/JS 중 실제 배포 target 각각에서 같은 계약을 확인한다.

이 API는 experimental이므로 public wrapper 하나로 격리하는 편이 낫다. 공통 UI가 `WebGLRenderTarget`을 직접 넓게 참조하게 두지 말고 `SceneSurface`, `SceneUnavailable`, `SceneDiagnostics` 같은 프로젝트 내부 인터페이스 뒤에 둔다. 다음 Compose minor에서 annotation, package, lifecycle 계약이 바뀌더라도 수정 범위를 좁힐 수 있다.

## iOS content-based sizing은 양방향 측정 계약이다

1.13의 iOS 변화는 “자동 높이”라는 한 문장보다 측정 제안과 결과 보고의 왕복으로 이해해야 한다. Compose view는 SwiftUI 또는 UIKit이 제안한 가용 크기를 받아 content를 측정하고 preferred size를 돌려준다. 예를 들어 width는 일정하게 유지하고 text가 wrap된 높이는 Compose content가 정하게 할 수 있다.[1]

SwiftUI에서 iOS 16 이상이라면 `UIViewRepresentable` 또는 `UIViewControllerRepresentable`의 `sizeThatFits`에서 `ProposedViewSize`를 Compose view의 `sizeThatFits()`로 전달한다. SwiftUI가 지정하지 않은 dimension에는 `UIView.noIntrinsicMetric`을 사용한다. 공식 예제는 fixed width를 주고 Compose가 보고한 height로 content를 맞춘다.[4]

```swift
@available(iOS 16.0, *)
func sizeThatFits(
    _ proposal: ProposedViewSize,
    uiView: UIView,
    context: Context
) -> CGSize? {
    uiView.sizeThatFits(
        CGSize(
            width: proposal.width ?? UIView.noIntrinsicMetric,
            height: proposal.height ?? UIView.noIntrinsicMetric
        )
    )
}
```

여기서 Compose content에 `fillMaxSize()`를 남긴 채 “content 높이”를 기대하면 계약이 충돌한다. wrapping하려는 dimension에는 content가 스스로 필요한 크기를 만들 수 있는 modifier를 사용해야 한다. long Korean text, Dynamic Type, locale 변경, loading 완료 후 content 증가를 fixture에 넣어야 하는 이유다.

SwiftUI의 iOS 16 미만 경로는 다르다. 공식 가이드는 `PreferredSizeReportingStrategy.IntrinsicContentSize`를 선택하고 sizing proposal을 수동으로 공급하도록 설명한다.[4] 최소 지원 버전이 16 미만이라면 한 코드 경로가 모든 OS에서 같다고 가정하지 말고 availability별 wrapper를 유지한다.

UIKit에서는 별도 sizing configuration 없이 Compose view의 `sizeThatFits()`로 preferred size를 받을 수 있다. 다만 content 또는 가용 공간이 바뀌면 다시 측정하도록 layout pass를 예약해야 한다. Compose가 content 변경을 처리한 뒤 `setNeedsLayout()`을 호출하는 흐름이 공식 가이드에 제시돼 있다.[5] 즉 새 기능이 layout invalidation의 필요성까지 없애는 것은 아니다.

이 영역의 회귀 표는 다음처럼 잡을 수 있다.

| 조건 | 고정하는 값 | 확인할 결과 |
|---|---|---|
| 짧은 text | width 240pt | 불필요한 extra height가 없는지 |
| 여러 줄 한국어 | width 240pt | 잘림 없이 height가 증가하는지 |
| Dynamic Type 확대 | content·width 동일 | accessibility 설정에 따라 재측정되는지 |
| 비동기 content 추가 | width 동일 | layout invalidation 뒤 container가 커지는지 |
| width 회전 | content 동일 | 새 proposal로 line wrap과 height가 바뀌는지 |
| iOS 15 / iOS 16+ | fixture 동일 | 각 reporting strategy가 같은 사용자 결과를 내는지 |

snapshot만으로는 충분하지 않다. 측정된 `CGSize`, 실제 view frame, constraint warning, text truncation 여부를 함께 남긴다. 같은 screenshot처럼 보여도 constraint conflict가 console에 쌓이거나, 다음 state change에서 height가 갱신되지 않을 수 있다.

## AppCDS와 AOT mode의 선택표

데스크톱 최적화는 네 mode와 최소 JDK의 조합으로 선택한다.[6]

| mode | 최소 JDK | 첫 실행 | 준비 방식 |
|---|---:|---|---|
| `None` | 제한 없음 | 기준선 | archive 없음 |
| `AppCdsAuto` | 19 | 첫 종료가 더 느릴 수 있음 | 첫 실행 중 archive 생성, training run 없음 |
| `AppCdsPrebuild` | 21 | 첫 실행부터 개선 목표 | packaging 중 training run, archive 포함 |
| `AotPrebuild` | 25 | 첫 실행부터 개선 목표 | packaging 중 training run, AOT cache 포함 |

모든 최적화 mode는 추가 데이터를 package에 넣으므로 distribution size를 늘린다. 시작 시간만 줄고 installer, disk footprint, packaging time이 커질 수 있다. `AppCdsAuto`는 첫 실행 뒤 archive가 생기므로 “첫 실행”과 “두 번째 실행”을 같은 cohort로 평균 내면 의미가 사라진다. `AppCdsPrebuild`와 `AotPrebuild`는 packaging 때 애플리케이션을 실제로 띄우는 training run이 필요하다.[6]

`AotPrebuild` 설정은 다음과 같다.

```kotlin
import org.jetbrains.compose.desktop.application.dsl.AotMode

compose.desktop {
    application {
        aot {
            mode = AotMode.AotPrebuild
            logging = true
        }
    }
}
```

training run에서는 Gradle plugin이 `compose.aot.training-run=true` system property를 설정한다. 이 값을 보고 initial window가 실제로 나타난 뒤 자동 종료하도록 만들 수 있다. `delay(10.seconds)`는 예제용 대기값이며 readiness는 별도 신호로 증명한다. 공식 문서도 자동 build에서는 window 표시와 추가 action 완료 신호를 기다린 뒤 종료하라고 권한다.[6]

CI가 headless라면 prebuild mode가 조용히 archive만 만드는 것으로 기대해서는 안 된다. packaging environment가 graphical environment를 제공해야 한다. training 중 로그인, network, update dialog, telemetry consent처럼 비결정적 화면이 나타나면 archive coverage와 build 안정성이 함께 흔들린다. benchmark 전용 profile에서는 외부 network를 끄고 같은 initial route와 feature action을 재생하는 것이 좋다.

## cold start의 시작점과 종료점

JetBrains의 작은 demo application 벤치마크는 process launch부터 window 표시까지를 측정했다. 공식 결과에서 `AotPrebuild`는 macOS M1 Ultra cold start가 2017ms에서 424ms로, 즉 최대 4.8배 빨라졌고 Windows Dell Precision 5690에서는 1356ms에서 650ms로 측정됐다. warm start도 별도로 제시됐다.[1] 이 숫자는 **JetBrains 공급자 벤치마크이며 작은 demo app과 해당 두 장비의 결과**다. 프레임워크 전체, 모든 JVM 앱, 독자 앱의 보장치가 아니다.

자체 측정에서도 endpoint를 같게 맞춘다. `main()` 진입 시간만 재면 JVM process 생성 전 구간을 놓치고, process 종료 시간은 startup과 무관하다. fixture에 최초 window가 실제로 표시된 뒤 한 번만 `BENCHMARK_WINDOW_READY` marker를 출력하게 하고, 외부 harness가 process launch 직전부터 marker 수신까지를 잰다. 아래는 제안 구조이며 이 글에서는 실행하지 않았다.

```python
# measure_start.py — 제안 harness, 실행 결과 아님
import subprocess
import sys
import time

start = time.perf_counter_ns()
process = subprocess.Popen(
    sys.argv[1:],
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
    bufsize=1,
)

try:
    for line in process.stdout:
        if line.rstrip() == "BENCHMARK_WINDOW_READY":
            elapsed_ms = (time.perf_counter_ns() - start) / 1_000_000
            print(f"{elapsed_ms:.3f}")
            break
    else:
        raise RuntimeError("window-ready marker not observed")
finally:
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
```

marker는 composition 함수가 호출된 순간이 아니라 native window가 표시되고 첫 content가 그려졌음을 확인한 지점에 둬야 한다. 정확한 hook은 앱 구조와 OS별 windowing event에 맞춰 정하고, marker를 한 번만 출력하는 회귀 테스트를 둔다. timeout, 비정상 종료, marker 미관측은 실패 sample로 기록한다.

측정 matrix는 적어도 다음 축을 통제한다.

- 같은 source revision과 dependency lock
- `None`, `AppCdsAuto`, `AppCdsPrebuild`, `AotPrebuild`별 별도 package
- mode가 요구하는 동일 vendor·major·patch JDK/JBR
- 동일 OS build, CPU architecture, power mode, display 구성
- 동일 initial screen, locale, font, data fixture, network policy
- package size와 packaging time
- cold cohort와 warm cohort의 독립 집계

cold cohort는 OS 재시작 뒤 첫 launch, warm cohort는 같은 설치물의 두 번째 launch처럼 미리 정의한다. 각 mode에서 반복 측정해 median, p90, 범위, 실패 수를 함께 기록하고 서로 다른 장비의 단일 숫자를 mode 차이로 해석하지 않는다.

`AppCdsAuto`는 첫 실행·첫 종료·두 번째 실행을 연속 시나리오로 기록한다. prebuild mode는 training log와 생성 archive/cache를 package receipt에 남긴다. 처음 여는 무거운 화면도 최적화하려면 그 동작을 training에 포함한 variant를 따로 만들고 package size와 training time 변화도 측정한다.[6]

## 세 플랫폼을 한 번에 올리는 순서

1. 1.13.0으로 올린 뒤 release tag의 migration 항목을 처리한다. WebGL과 AOT를 끈 상태에서 기존 회귀 suite를 통과시킨다.[2]
2. iOS content sizing을 작은 wrapping text view 하나에만 적용하고, iOS 16 전후 경로와 Dynamic Type을 확인한다.
3. WebGL은 단색 texture fixture로 shared context lifecycle을 검증한 뒤 three.js renderer와 resource disposal을 붙인다.
4. WebGL wrapper에는 experimental opt-in을 가두고 fallback UI, context loss, resize negative test를 둔다.
5. 데스크톱은 `None` package를 기준선으로 만든 뒤 AppCDS/AOT variant를 같은 runner에서 측정한다.
6. 시작 시간뿐 아니라 package size, packaging time, training reliability, first-use latency를 함께 승인 기준에 넣는다.
7. 자체 결과가 나오기 전에는 “최대 4.8배 빨라졌다”를 제품 성능 문구로 쓰지 않는다. 공식 작은 demo의 공급자 결과와 내부 측정을 표와 문장 모두에서 분리한다.

Compose Multiplatform 1.13의 세 변화는 공통된 방향을 갖는다. 플랫폼 고유 기능을 Compose 안으로 숨기는 대신, 경계를 명시적으로 공유한다. WebGL은 context와 framebuffer를 공유하고, iOS는 sizing proposal과 preferred size를 교환하며, desktop packaging은 실제 training run으로 startup archive를 만든다. 그래서 도입의 핵심도 API 한 줄보다 경계 검증이다. graphics state를 누가 복원하는지, layout을 누가 다시 요청하는지, benchmark가 어느 시점부터 어느 시점까지를 재는지는 사전에 정해야 한다. 그 계약이 있어야 experimental WebGL은 격리할 수 있고, iOS 자동 크기는 예측 가능해지며, AppCDS·AOT 개선은 공급자 숫자가 아닌 우리 애플리케이션의 증거가 된다.

## Sources

[1] https://blog.jetbrains.com/kotlin/2026/12/compose-multiplatform-1-13-0
[2] https://github.com/JetBrains/compose-multiplatform/releases/tag/v1.13.0
[3] https://kotlinlang.org/docs/multiplatform/compose-webgl-interop.html
[4] https://kotlinlang.org/docs/multiplatform/compose-swiftui-integration.html
[5] https://kotlinlang.org/docs/multiplatform/compose-uikit-integration.html
[6] https://kotlinlang.org/docs/multiplatform/compose-native-distribution.html
