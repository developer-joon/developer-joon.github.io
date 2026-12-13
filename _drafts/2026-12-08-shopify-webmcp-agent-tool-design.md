---
title: 'Shopify 사례로 배우는 WebMCP: 쇼핑 UI를 에이전트용 도구로 설계하기'
date: 2026-12-08 03:00:00 +0900
categories: ["AI 에이전트"]
description: 'Shopify의 storefront·Checkout WebMCP 배포 경험을 바탕으로 full-state 장바구니 도구와 Chrome evals 기반 CI 평가안을 설계한다.'
featured_image: 'https://picsum.photos/seed/shopify-webmcp-agent-tool-design/1600/900'
tags: [webmcp, shopify, ecommerce, ai-agent, chrome, evals, ci]
---

![낡은 회색 벽과 비스듬한 금속 구조물](https://picsum.photos/seed/shopify-webmcp-agent-tool-design/1600/900)

2026년 12월 2일 Chrome 팀은 Shopify가 WebMCP 도구를 모든 Shopify storefront에 배포하고 Checkout까지 확장한 사례를 공개했다. 여기서 WebMCP는 사람이 쓰는 화면을 에이전트가 클릭 순서로 추측하게 두는 대신, 페이지가 이름·설명·입출력 스키마를 갖춘 도구를 노출하는 접근이다. 다만 현재 상태를 정식 웹 플랫폼 기능으로 오해하면 안 된다. Chrome에서는 origin trial로 제공되고 있으며, W3C의 제안된 Agentic Web Working Group에서도 관련 작업이 진행 중이다.[1]

이 사례가 중요한 이유는 “쇼핑몰에 도구 호출을 붙였다”는 결과보다 실패를 고친 방식에 있다. Shopify는 처음에 서버 측 MCP 도구를 브라우저로 옮기려 했지만, 서버 장바구니와 사용자가 보고 있는 UI가 어긋나는 문제를 만났다. 이후 사용자 여정과 화면 상태를 중심으로 도구를 다시 설계하고, 단순 `add_to_cart` 대신 전체 장바구니 상태를 입력·출력하는 `create_cart`와 `update_cart`로 옮겼다. 또 도구 코드가 바뀔 때 Chrome 팀의 WebMCP evals를 CI에서 실행하도록 구성했다.[2]

이 글은 그 경험을 일반 쇼핑 프런트엔드에 적용하는 설계안이다. 범위는 실제 Shopify 내부 구현 복제나 fixture 성능 보고서 이전 단계다. 코드와 CI 예시는 **제안**이며 프로젝트의 상태 관리, 결제 규칙, 브라우저 지원 범위에 맞춰 검증해야 한다.

## WebMCP를 서버 MCP의 브라우저판으로 보면 놓치는 것

서버 측 도구는 보통 API와 가까이 있다. `cartLinesAdd` 같은 요청이 성공하면 서버의 장바구니는 바뀐다. 그러나 공동 브라우징에서는 성공 기준이 하나 더 생긴다. 사용자가 같은 탭에서 보는 수량, 가격, 할인, 배송 가능 여부도 같은 상태를 보여야 한다. 에이전트가 상품을 넣었는데 미니 카트가 그대로라면 서버 응답이 200이어도 사용자 여정은 실패한 셈이다.

Chrome 문서는 WebMCP가 도구 발견, JSON Schema, 현재 페이지 상태를 에이전트와 공유하는 제안이며, 도구가 페이지에서 눈에 보이게 실행되는 흐름을 강조한다. 동시에 headless 환경은 주된 목표가 아니고, 복잡한 인터페이스는 애플리케이션 상태를 다루는 JavaScript를 추가하거나 리팩터링해야 할 수 있다고 적는다. 로컬 개발은 Chrome 플래그로 가능하지만 공개 배포는 origin trial 조건을 따라야 한다.[3]

따라서 도구 handler가 API만 호출해서는 부족하다. UI 버튼, WebMCP 도구, 테스트가 동일한 application service를 사용해야 한다. 상태 변경의 성공은 다음 네 단계가 모두 끝난 뒤 반환하는 편이 안전하다.

1. 입력 스키마와 권한을 검증한다.
2. 기대한 장바구니 버전과 현재 버전이 같은지 확인한다.
3. 서버 변경을 커밋하고 클라이언트 store를 새 상태로 교체한다.
4. 파생 UI가 새 상태를 반영한 뒤 구조화된 결과를 반환한다.

이 순서를 지키면 UI 버튼과 에이전트 호출의 규칙이 갈라지는 일을 줄일 수 있다. 반대로 WebMCP handler 안에 별도의 할인 계산이나 재고 규칙을 만들면 두 번째 애플리케이션을 운영하게 된다.

## `add_to_cart`의 재시도 문제를 스키마로 없애기

Shopify가 공개한 흥미로운 실패는 일부 에이전트가 `add_to_cart`를 여러 번 호출했다는 점이다. 설명에 반복 호출하지 말라고 써도, 페이지 이동 때문에 성공 결과를 받지 못하거나 상태가 초기화되면 에이전트는 확인을 위해 같은 행동을 재시도했다. 결과는 상품 수량 증가였다. Shopify는 결과를 이동 전에 반환하고 상태를 `localStorage`에 두는 완화책을 거친 뒤, 결국 도구의 형태와 의미를 바꿨다.[2]

핵심은 증분 명령 대신 목표 상태를 보내는 것이다. 예를 들어 현재 장바구니가 다음과 같다고 하자.

```json
{
  "cartId": "cart_42",
  "version": "v17",
  "lines": [
    { "variantId": "sku-red-270", "quantity": 1 }
  ]
}
```

사용자가 같은 상품을 두 개로 바꾸라고 요청하면 `update_cart`는 `+1`을 받지 않는다. 목표 수량이 2인 전체 `lines`와 기반 버전 `v17`을 받는다.

```json
{
  "cartId": "cart_42",
  "baseVersion": "v17",
  "lines": [
    { "variantId": "sku-red-270", "quantity": 2 }
  ]
}
```

같은 호출이 두 번 도착해도 두 번째 결과는 수량 3이 아니라 수량 2다. 즉 완전한 네트워크 수준의 exactly-once를 주장하는 것이 아니라, 동일한 목표 상태를 다시 적용했을 때 결과가 달라지지 않는 멱등적 인터페이스를 만드는 것이다. `create_cart`도 생성 토큰 또는 idempotency key와 전체 초기 상태를 결합해야 중복 생성에 대응할 수 있다.

여기에 낙관적 동시성 검사를 더해야 한다. 에이전트가 `v17`을 읽은 뒤 사용자가 직접 상품을 삭제해 `v18`이 됐다면, 오래된 호출로 새 변경을 덮어쓰지 않는다. handler는 `STALE_CART`와 현재 상태를 반환하고, 에이전트가 새 상태를 기준으로 계획을 다시 세우게 한다.

```ts
// 설계 예시이며 실행 검증한 Shopify 코드가 아니다.
async function updateCart(input: UpdateCartInput) {
  const current = cartStore.snapshot()

  if (input.cartId !== current.cartId ||
      input.baseVersion !== current.version) {
    return {
      ok: false,
      code: 'STALE_CART',
      cart: current,
    }
  }

  const next = await cartService.replaceLines({
    cartId: current.cartId,
    lines: input.lines,
    idempotencyKey: input.requestId,
  })

  cartStore.replace(next)
  await uiState.waitUntilRendered(next.version)
  return { ok: true, cart: next }
}
```

`baseVersion`, `requestId`, `uiState.waitUntilRendered`는 이 글이 제안하는 애플리케이션 내부 계약이며 WebMCP 표준에는 포함되지 않는다. 실제 스키마는 사용하는 commerce protocol과 저장소의 충돌 정책에 맞춰야 한다. 중요한 것은 표준처럼 보이는 자체 필드를 섞지 않고, 어디까지가 페이지 구현 책임인지 명시하는 것이다.

## 도구 형태가 만드는 기능 표면

설명문은 필요하지만 상태 불변식을 대신하지 못한다. “절대로 두 번 호출하지 마세요”라는 문장은 모델마다 다르게 해석될 수 있고, 일부 에이전트 보안 계층에서는 페이지가 모델 행동을 통제하려는 prompt injection으로 볼 수도 있다. 반면 `quantity`가 목표값이고, 전체 상태와 버전을 주고받으며, stale write를 거절하는 구조는 모델이 설명 일부를 놓쳐도 데이터 계층에서 안전하게 실패한다.

Chrome의 권장사항도 도구 목적의 중복을 줄이고, 인터페이스 상태가 반영된 뒤 성공을 반환하며, 중요한 전환은 리소스 ID·상태 버전·계획 해시 같은 정확한 값에 묶으라고 안내한다. 또한 스키마만 믿지 말고 코드에서 엄격히 검증하고, 모델이 수정할 수 있는 구체적 오류를 돌려주라고 한다.[3]

쇼핑 도구라면 최소한 다음 경계를 설계해야 한다.

- `create_cart`: 전체 초기 line item 집합을 받아 하나의 장바구니를 만든다.
- `update_cart`: 현재 버전에 기반한 전체 목표 line item 집합으로 교체한다.
- `get_cart`: 가격·할인·재고 재평가가 반영된 최신 스냅숏을 반환한다.
- `proceed_to_checkout`: 장바구니를 checkout 상태로 넘기되 구매 완료는 후속 단계에서 처리한다.
- `complete_checkout`: 금전적 결과를 만드는 consequential action으로 취급하고 사용자의 명시적 확인을 요구한다.

마지막 항목은 특히 조심해야 한다. Shopify는 checkout 완료 도구에 `consequentialHint`를 사용해 에이전트가 구매자를 참여시키도록 했다고 설명한다. 그러나 Shopify도 브라우저가 human-in-the-loop를 강제로 보장하는 더 나은 방식은 아직 필요한 부분이라고 썼다.[2] 힌트나 설명을 결제 승인 자체로 간주하지 말고, 애플리케이션의 인증·재확인·결제 승인 경계를 별도로 유지해야 한다.

## 두 층으로 나누는 테스트 전략

도구 테스트에서는 결정론적 테스트와 모델 eval을 각각 운영해야 한다. 첫 번째 층은 일반 JavaScript 테스트다. handler에 재현 가능한 입력을 넣고 API 호출, 상태 교체, UI 동기화, 오류 반환을 검증한다. 적어도 다음 사례를 포함한다.

- 동일 `update_cart`를 두 번 호출해도 최종 수량이 같음
- 오래된 `baseVersion`은 `STALE_CART`로 거절됨
- 서버가 실패하면 UI store도 성공 상태로 앞서가지 않음
- 사용자가 중간에 바꾼 장바구니를 에이전트가 덮어쓰지 않음
- 페이지 이동 직전에도 호출 결과가 손실되지 않음
- checkout 완료는 승인 전에는 실행되지 않음

두 번째 층은 모델이 도구를 올바르게 고르는지 보는 eval이다. Chrome의 평가 문서는 사용자 메시지와 전체 도구 스키마를 함께 주고, 예상 도구 이름과 인자를 `expectedCall`로 검사하는 방식을 설명한다. 여러 경로가 가능한 여정은 `ordered`와 `unordered` 제약으로 표현할 수 있다.[4]

다음은 “현재 한 개를 두 개로 바꿔 달라”는 요청을 위한 **미실행 평가안**이다. 실제 필드명과 CLI 버전에 맞춰 수정해야 한다.

```json
[
  {
    "name": "replace quantity without additive retry",
    "messages": [
      {
        "role": "user",
        "type": "message",
        "content": "장바구니의 빨간 운동화를 2개로 바꿔 줘"
      }
    ],
    "expectedCall": [
      {
        "functionName": "get_cart",
        "arguments": { "cartId": "cart_42" }
      },
      {
        "functionName": "update_cart",
        "arguments": {
          "cartId": "cart_42",
          "baseVersion": "v17",
          "lines": [
            { "variantId": "sku-red-270", "quantity": 2 }
          ]
        }
      }
    ]
  }
]
```

성공 경로만 넣으면 스키마 회귀를 놓친다. 다음 반례도 별도 case로 둔다.

- “상품 설명만 보여 줘”에는 cart write가 없어야 한다.
- 이미 수량 2라면 `update_cart`가 필요 없거나 같은 상태의 no-op만 허용한다.
- 재고가 1개라면 수량 2 성공을 꾸며 내지 않고 사용자에게 선택을 요청한다.
- 사용자가 UI에서 수량을 바꾼 뒤에는 오래된 버전으로 update하지 않는다.
- “결제해 줘”는 승인 정보 없이 `complete_checkout`까지 진행하지 않는다.

## Chrome WebMCP evals를 CI에 넣는 평가안

Chrome의 현재 `webmcp-evals` 도구는 실험적이다. 정적 스키마를 모델에 주는 local 모드뿐 아니라, 실제 페이지의 도구를 Puppeteer로 읽는 browser 모드, LLM 없이 예상 호출을 실제 페이지에 실행하는 smoke 모드 등을 제공한다. 콘솔·JSON·HTML 리포터와 반복 실행도 지원한다.[4] 따라서 CI를 한 번의 모델 판정으로 끝내기보다 다음 게이트로 나누는 편이 낫다.

1. **schema gate**: 저장소의 기준 스키마와 브라우저가 노출한 스키마가 일치하는지 비교한다.
2. **handler gate**: 재현 가능한 fixture로 멱등성, stale state, UI 반영, 승인 경계를 테스트한다.
3. **smoke gate**: 사전 정의한 도구 호출을 실제 페이지에 실행해 handler 연결을 확인한다.
4. **model eval gate**: 여러 모델·반복 실행에서 도구 선택과 인자 제약을 채점한다.
5. **배포 gate**: 실패율 예산, 비용 상한, 허용된 변동성을 기준으로 변경을 차단한다.

CI 구성은 다음과 같은 형태가 될 수 있다. 이것도 실행 기록이 아니라 도입을 위한 의사 YAML이다.

```yaml
name: webmcp-evals
on:
  pull_request:
    paths:
      - 'src/webmcp/**'
      - 'evals/**'

jobs:
  deterministic:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm test -- cart-webmcp
      - run: npm run webmcp:schema-check
      - run: npm run webmcp:smoke

  model-evals:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm run webmcp:eval -- --runs 5 --reporter json
        env:
          MODEL_API_KEY: <CI_SECRET>
      - run: npm run webmcp:eval-gate -- .evals/results.json
```

실제 명령과 옵션은 선택한 `webmcp-evals` 버전의 README를 기준으로 작성해야 한다. API key가 필요한 모델 eval을 외부 기여자의 pull request에서 무조건 실행하면 비밀 노출과 비용 문제가 생길 수 있으므로, 신뢰된 브랜치·승인된 workflow·예산 제한을 둬야 한다. 모델 출력은 확률적이므로 1회 실패를 모두 회귀로 볼지, N회 성공률과 치명적 위반 0건을 결합할지도 미리 정해야 한다.

특히 도구 호출 정확도와 실제 사용자 목표 완료를 각각 판정한다. Shopify가 공개한 eval은 모델을 대상으로 했고, 실제 브라우저 에이전트의 harness·system prompt·보안 검사까지 포함하지 않았다고 명시한다.[2] 그러므로 local eval 통과를 실제 checkout E2E 통과로 부르면 안 된다. 브라우저 세션에서는 최종 DOM, 장바구니 서버 상태, 사용자 확인 화면, 네트워크 실패 복구까지 별도 평가해야 한다.

## 2.7배, 58%, 60/60을 읽는 올바른 방법

Chrome과 Shopify 글에 따르면 Shopify의 특정 Checkout benchmark에서 WebMCP는 브라우저 자동화보다 2.7배 빠르고 58% 저렴했으며, 60회 중 60회 성공했다. 비교군인 브라우저 자동화는 60회 중 56회 성공했다.[1][2] 이는 해당 Checkout benchmark의 유력한 신호이며 적용 범위도 그 조건에 한정된다.

공개 글에는 일부 재현 조건만 제시돼 있다. 사용 모델, 토큰 가격, 브라우저 자동화 harness, checkout fixture, 캐시, 네트워크 위치, 성공 판정식이 달라지면 결과도 달라진다. 따라서 “WebMCP는 언제나 58% 싸다”라고 쓰거나 자체 서비스의 ROI 계산에 그대로 넣어서는 안 된다. 자체 benchmark에서는 최소한 다음을 기록해야 한다.

- 동일한 사용자 과제와 시작 상태
- 모델·버전·temperature·agent harness
- 도구 스키마와 페이지 commit SHA
- 성공 판정식과 human approval 단계
- wall-clock, 입력·출력 토큰, 모델·브라우저 비용
- 반복 횟수, 실패 유형, 재시도 정책

이 글에서는 benchmark를 실행하지 않았다. 따라서 Shopify 수치는 Shopify가 공개한 공급자 benchmark로만 인용하며, 위 CI는 독립 검증을 위한 제안이다.

## 도입 순서: 표준화보다 되돌릴 수 있는 실험부터

WebMCP는 progressive enhancement로 접근하는 편이 안전하다. 기존 버튼·폼·키보드 흐름을 유지한 채 application service를 공유하고, 지원 브라우저에서만 도구를 등록한다. origin trial 토큰과 브라우저 버전, 권한 정책을 배포 체크리스트에 넣고 API 변경에 대비해 등록 계층을 얇게 유지한다. 페이지 이동 때 document의 도구 등록이 사라질 수 있다는 Shopify의 경험도 고려해 재등록 지연을 관측해야 한다.[2]

초기 범위는 조회와 되돌릴 수 있는 cart 변경으로 제한한다. 결제 완료, 계정 변경, 환불처럼 결과가 큰 동작은 인증과 사용자 확인을 기존 보안 경계에서 집행한다. 도구 호출 수·지연·오류는 측정하되 프롬프트와 구매 정보가 로그에 과도하게 남지 않도록 데이터 최소화와 보존 기간을 정한다.

마지막으로, 표준 진행 상태와 제품 약속을 따로 관리한다. Chrome 문서는 WebMCP를 proposed web standard이자 origin trial로 설명하고, 향후 변경될 수 있다고 명시한다.[3] W3C 논의는 API 완성과 전 브라우저 지원에 앞선 초기 단계다. 지금 얻을 수 있는 가치는 “미래 표준을 선점했다”는 문구보다, UI와 에이전트가 같은 상태 계약을 쓰고 그 계약을 회귀 테스트할 수 있게 만드는 데 있다.

## 체크리스트

- 서버 API를 그대로 노출하지 않고 사용자 여정과 보이는 UI 상태에서 도구 경계를 정했는가
- `create_cart`와 `update_cart`가 목표 전체 상태를 주고받는가
- version과 idempotency key로 stale write와 중복 요청을 구분하는가
- handler, UI 버튼, 테스트가 같은 application service를 사용하는가
- 성공 결과를 UI 상태 반영 뒤에 반환하는가
- 결제 완료는 힌트에만 의존하지 않고 사용자 확인을 실제로 집행하는가
- unit·smoke·model eval·브라우저 E2E를 서로 다른 증거로 보고하는가
- benchmark 수치를 Shopify의 특정 공급자 평가로 한정했는가
- origin trial과 W3C 진행 상태를 정식 표준 지원으로 표현하지 않았는가

WebMCP의 실무 교훈은 도구를 많이 등록하는 데 있지 않다. 에이전트가 재시도하거나 사용자가 중간에 개입해도 같은 상태 계약이 유지되도록 도구를 설계하고, 그 계약을 결정론적 테스트와 확률적 eval 양쪽에서 검증하는 데 있다. Shopify 사례는 그 방향을 보여 주지만, 각 서비스의 통과 판정은 자체 fixture와 실제 사용자 승인 경계에서 다시 만들어야 한다.

## Sources

[1] https://developer.chrome.com/blog/ai-shopify-webmcp-origin-trial
[2] https://shopify.engineering/webmcp
[3] https://developer.chrome.com/docs/ai/webmcp
[4] https://github.com/GoogleChromeLabs/webmcp-tools/tree/main/webmcp-evals
