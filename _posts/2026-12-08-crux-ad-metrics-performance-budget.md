---
title: '광고도 성능 예산이다: CrUX ad metrics로 사이트 clutter 진단하기'
date: 2026-12-08 03:05:00 +0900
categories: ["개발/프론트엔드"]
description: 'CrUX의 실험적 광고 지표와 자체 RUM을 분리해 ad count·density·visibility·refresh rate를 Core Web Vitals 옆에서 수집하고 진단하는 운영 설계를 제안한다.'
featured_image: 'https://picsum.photos/seed/crux-ad-metrics-performance-budget/1600/900'
tags: [crux, web-performance, core-web-vitals, advertising, rum, observability, performance-budget]
---

![물속에서 번지는 파란 잉크 방울](https://picsum.photos/seed/crux-ad-metrics-performance-budget/1600/900)

웹 성능 대시보드에 LCP, INP, CLS만 놓으면 광고가 만든 경험의 절반을 놓칠 수 있다. 같은 LCP 2.3초인 두 페이지라도 하나는 읽는 동안 화면에 광고가 한 개만 남고, 다른 하나는 스크롤할 때마다 여러 광고가 겹치며 새 소재를 내려받을 수 있다. 전자는 로딩 속도는 물론 콘텐츠와 광고의 균형도 관리된 페이지다. 후자는 Core Web Vitals가 통과하더라도 사용자가 느끼는 혼잡도와 자원 소비가 계속 커질 수 있다.

Chrome은 이 간극을 관찰하기 위해 CrUX에 Ad Count, Ad Density, Ad Weight: Network, Ad Weight: CPU를 추가했다.[1] 네 지표는 실제 Chrome 사용자의 집계 데이터지만 모두 **experimental**이며 Core Web Vitals 구성 요소 밖에 있다.[1] Chrome의 권장 임계값이나 `good`·`needs improvement`·`poor` 구간도 아직 없다.[1] 따라서 “광고 점수” 하나를 새로 만들어 검색 순위나 매출을 예측하는 방식보다, 기존 성능 예산 옆에 광고 경험 예산을 두고 회귀를 찾는 방식이 안전하다.

이 글의 목표는 광고량 축소보다 관측 가능한 운영 설계에 있다. `ad count`와 `ad density`는 CrUX에서, 광고의 실제 노출과 새로고침은 자사 RUM·광고 서버 이벤트에서 수집해 하나의 진단 화면에 올리는 설계를 다룬다. 중요한 구분부터 짚자. **CrUX가 직접 제공하는 네 지표의 목록은 visibility와 refresh rate를 포함하지 않는다.**[2][3]
visibility는 count와 density가 사용하는 “현재 viewport 안에 보이는 광고”라는 관측 개념이고, refresh rate는 자체 계측으로 보완해야 하는 운영 지표다.[2][3] 이를 모두 “CrUX 지표”라고 부르면 데이터 출처와 분모가 섞인다.

## 네 공식 필드의 계산 구조

CrUX 광고 지표의 공식 키와 의미는 다음과 같다.[2]

| 대시보드 열 | CrUX API 키 | 단위 | 해석 |
|---|---|---:|---|
| Ad Count | `experimental_ad_count` | 개수, 소수 둘째 자리 | 세션 중 viewport에 보인 광고 요소 수의 시간 평균 |
| Ad Density | `experimental_ad_density` | % | viewport 면적 중 보이는 광고가 차지한 비율의 시간 평균 |
| Ad Weight: CPU | `experimental_ad_cpu` | ms | 광고 frame과 worker가 소비한 누적 CPU 실행 시간 |
| Ad Weight: Network | `experimental_ad_kilobytes` | KB | 광고 관련 리소스가 전송한 누적 압축 바이트 |

Chrome은 페이지의 첫 HTML 응답 바이트를 받은 시점부터 hard navigation, 탭 종료, 브라우저 종료 등으로 페이지가 unload될 때까지 측정한다.[2]
Count와 Density는 foreground 상태에서 viewport를 1초마다 표본화한다.[2]
광고가 한 픽셀이라도 viewport 안에 있으면 Count에 포함되지만, Density에는 실제로 viewport 안에 들어온 면적만 들어간다.[2]
겹친 광고는 Count에서는 각각 세고 Density에서는 합집합 면적을 한 번만 센다.[2]
CPU와 Network는 같은 세션 동안 누적한다.[2]

이 차이는 진단에 직접 영향을 준다. 작은 sticky 광고 세 개는 density보다 count가 앞서 튈 수 있다. 큰 interstitial 하나는 count는 낮지만 density가 높다. 화면 밖 광고가 네트워크를 계속 쓰면 count와 density는 낮은데 network weight가 커질 수 있다. 오래 머문 사용자는 누적 CPU·Network가 커질 기회도 많다. 따라서 네 값을 합산한 단일 점수보다 각각의 모양을 보존해야 한다.

CrUX가 공개하는 값은 각 지표의 p75다.[2][3]
예를 들어 Ad Density p75가 23이면 적격 세션의 75%가 23% 이하였고 나머지 25%는 그보다 높았다는 뜻이다.[2]
이 값은 여러 적격 세션의 p75이며 한 사용자의 세션 값·최악값·전체 평균과는 범위가 다르다. Count와 Density의 세션 내부 평균을 다시 여러 적격 세션의 p75로 집계한 결과다.[2]

범위에도 주의해야 한다. 공개 광고 지표는 `ads.txt`에 최소 한 곳의 authorized seller가 있는 사이트를 대상으로 하며, 광고가 없는 page view는 광고 지표 집계에서 제외된다.[2]
origin 조회는 여러 URL과 템플릿을 합친다.[3]
SPA의 soft navigation은 현재 광고 측정 창을 재설정하지 않아 탭 수명 전체의 누적 점수가 될 수 있다.[2]
값이 없다고 “광고가 0개”라고 채우면 안 된다. CrUX 자격·표본 부족, URL 표기, `ads.txt`, 실제 광고 미탐지 가능성을 구분해 `unavailable`로 보존해야 한다.[2]

## 수집 계층을 CrUX와 자사 RUM으로 나눈다

운영 수집기는 두 계층으로 만드는 편이 좋다.

첫 번째 계층은 **공개 field benchmark**다. CrUX API의 `queryRecord`로 최신 28일 rolling window를 매일 가져오고, History API로 매주 갱신되는 최근 시계열을 보관한다.[3] API는 origin과 URL, `PHONE`·`DESKTOP`·`TABLET` form factor를 나눠 조회할 수 있다.[3] 광고 지표는 p75만 제공되며, 현재 문서 기준으로 BigQuery 공개 데이터셋에는 아직 들어가지 않아 대규모 도메인 sweep을 BigQuery SQL로 작성하면 안 된다.[3]

다음 요청은 네 공식 광고 필드와 Core Web Vitals를 같은 응답에서 받는 최소 형태다. API key는 저장소나 브라우저 코드에 넣지 말고 secret manager를 통해 서버 작업에 주입한다.

```bash
#!/usr/bin/env bash
set -euo pipefail

: "${CRUX_API_KEY:?CRUX_API_KEY is required}"
origin="https://example.com"

curl --fail-with-body --silent --show-error \
  --request POST \
  --header 'Content-Type: application/json' \
  --data "$(printf '%s' "${origin}" | jq -R '{
    origin: ., metrics: [
      "largest_contentful_paint",
      "interaction_to_next_paint",
      "cumulative_layout_shift",
      "experimental_ad_count",
      "experimental_ad_density",
      "experimental_ad_cpu",
      "experimental_ad_kilobytes"
    ]
  }')" \
  "https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=${CRUX_API_KEY}"
```

응답 저장 시에는 값만 떼지 말고 `collectionPeriod.firstDate`, `collectionPeriod.lastDate`, 요청한 identifier와 form factor, 실제 반환된 metric 목록을 함께 적재한다. API가 특정 광고 필드를 반환하지 않은 경우 `0` 대신 `null`과 `missing_reason: unknown`을 넣는다. HTTP 200이더라도 요청한 필드가 모두 있다는 보장은 없기 때문이다. 일별 snapshot이 28일 겹침 창이라는 사실도 중요하다. 어제와 오늘 값을 독립 표본처럼 취급해 유의성 검정을 하면 표본 중복을 무시하게 된다.[3]

두 번째 계층은 **자사 진단 RUM**이다. 여기서 visibility와 refresh rate를 측정한다. 단, 브라우저가 가진 광고 탐지 정보를 일반 JavaScript에 그대로 공개하는 API는 없다.[2] 특히 cross-origin iframe 내부 광고는 자사 스크립트가 임의로 읽을 수 없다.[2] 그래서 광고 슬롯 wrapper와 광고 SDK의 공식 render·refresh 이벤트를 계측 계약으로 삼아야 한다.

권장 이벤트 스키마는 다음처럼 원천 값을 보존한다.

```json
{
  "event": "ad_slot_observation",
  "page_view_id": "opaque-random-id",
  "route_template": "/article/:slug",
  "slot_id": "article_rail_1",
  "device_class": "phone",
  "observed_ms": 42000,
  "visible_ms_50pct": 18000,
  "render_count": 2,
  "refresh_count": 1,
  "refresh_reason": "viewable_timer",
  "first_render_ms": 1260,
  "release": "web-2026.12.08.1"
}
```

`visible_ms_50pct`는 조직이 정한 관측 정의이며 CrUX Density와 다른 값이다. 슬롯 wrapper에 `IntersectionObserver`를 붙여 intersection ratio가 0.5 이상인 foreground 시간만 누적할 수 있다. `render_count`와 `refresh_count`는 DOM 변경 횟수를 추정하지 말고 광고 SDK가 확정한 slot render 이벤트와 refresh 호출 지점에서 증가시킨다. 같은 creative가 다시 그려지는 경우, 빈 응답, consent 거부, 광고 차단도 상태로 따로 남긴다.

대시보드에서 파생할 수 있는 두 값은 다음과 같다.

- `visibility_rate = visible_ms_50pct / observed_ms`: 관측 가능한 foreground 시간 중 슬롯의 절반 이상이 보인 비율
- `refreshes_per_visible_minute = refresh_count / (visible_ms_50pct / 60000)`: 실제 보이는 시간으로 정규화한 refresh 빈도

분모가 0이면 값을 0으로 만들지 않는다. `visibility_rate`는 관측 시간이 없으면 unavailable이고, `refreshes_per_visible_minute`는 visible time이 없으면 계산할 수 없다. 또한 광고 산업의 별도 viewability 표준 준수 여부는 별도 인증 대상이다. 내부 성능·제품 진단용 정의와 외부 정산·인증 지표에는 구별되는 이름을 붙여야 한다.

## Core Web Vitals 옆에 놓되 섞어 계산하지 않는다

추천 화면은 route template과 device를 행으로 두고 다음 열을 나란히 배치한다.

| 경험 축 | 필드 | 출처 | 판정 방식 |
|---|---|---|---|
| 로딩 | LCP p75 | CrUX | 공식 CWV threshold |
| 반응성 | INP p75 | CrUX | 공식 CWV threshold |
| 안정성 | CLS p75 | CrUX | 공식 CWV threshold |
| 가시 clutter | Ad Count p75, Ad Density p75 | CrUX experimental | 자사 baseline 대비 회귀 |
| 자원 부담 | Ad CPU p75, Ad KB p75 | CrUX experimental | 자사 baseline 대비 회귀 |
| 슬롯 노출 | visibility rate | 자사 RUM | 템플릿·슬롯 cohort 비교 |
| 교체 강도 | refreshes per visible minute | 자사 광고 이벤트 | 정책 위반·release 회귀 탐지 |

여기서 “성능 예산”은 열별 성격에 맞는 기준선을 사용한다. CWV에는 공식 threshold가 있지만 CrUX 광고 지표에는 없다. 첫 4~8주 동안은 현재 분포를 baseline으로 저장하고, 동일한 route·device cohort에서 변화량을 본다. 예를 들면 `article/phone`의 Ad Count p75가 직전 안정 기간 중앙값보다 20% 이상 오르고, 동시에 `refreshes_per_visible_minute` 또는 Ad KB p75가 올랐을 때 조사 ticket을 여는 식이다. 20%는 Chrome 기준이 아니라 조직이 정한 경보 민감도다.

release gate도 fail-closed와 관찰용을 나눈다. 광고 정책상 허용되지 않은 refresh reason, visible time 0인 슬롯의 timer refresh, page view당 refresh 상한 초과는 배포 차단 조건으로 만들 수 있다. 반면 CrUX는 28일 rolling window라 오늘 배포의 즉시 차단 신호로 부적합하다. CrUX 변화는 회귀 ticket과 rollback 검토를 여는 지연 신호로 쓰고, 배포 직후에는 lab fixture와 RUM 이벤트를 사용한다.

## 네 가지 패턴으로 원인을 좁힌다

**패턴 1: Count↑, Density≈, CPU·KB≈.** 작은 슬롯 또는 sticky 슬롯 수가 늘었을 가능성이 있다. 슬롯 inventory와 viewport별 동시 노출 수를 확인한다. DOM에 슬롯이 많다는 사실만으로는 부족하고, 실제 viewport에 동시에 들어온 wrapper를 봐야 한다.

**패턴 2: Density↑, Count≈.** 광고 개수보다 한 슬롯의 면적이나 overlay 동작이 바뀌었을 가능성이 크다. 모바일 viewport, consent banner와 sticky footer의 중첩, responsive size mapping을 확인한다. CLS가 함께 올랐다면 공간 예약 실패를, CLS가 그대로라면 의도적으로 큰 광고가 배치됐는지를 확인한다.

**패턴 3: CPU·KB↑, Count·Density≈.** 같은 수와 면적의 광고가 더 무거워졌거나 refresh가 늘었을 수 있다. 이때 “CrUX가 refresh rate를 측정했다”고 결론 내리면 안 된다. 자체 `refresh_count`와 `refresh_reason`, creative size, long task, resource timing을 대조해 가설을 검증한다. 세션 체류 시간이 길어져 누적 weight가 증가한 경우도 함께 확인한다.

**패턴 4: CrUX는 그대로인데 RUM refresh↑.** 28일 rolling window의 희석, 적격 Chrome cohort와 자사 전체 트래픽의 차이, URL에서 origin으로 합쳐진 집계가 원인일 수 있다. release별 RUM으로 회귀를 찾고, 이후 History API가 같은 방향을 보이는지 확인한다. 두 데이터가 다르다고 하나를 틀렸다고 처리하지 말고 cohort와 기간을 기록한다.

반대로 Ad Count나 Density가 내려갔는데 LCP·INP가 나빠질 수도 있다. 광고 슬롯 수를 줄이는 과정에서 lazy loading 조건을 잘못 바꾸거나, 하나의 대형 광고가 main thread를 오래 점유했을 수 있다. “광고 경험 개선”과 “웹 성능 개선”은 관련될 수 있지만 같은 사건은 아니다. 대시보드는 나란히 보여 주고, 원인 판정은 같은 release, route, device, session length를 사용한 추가 분석으로 수행한다.

## Jounce 결과는 임계값이 아니라 조사 가설이다

Jounce Media는 광고를 판매하는 상위 4만 도메인을 대상으로 네 CrUX 광고 지표와 자사의 conversion score를 비교했고, 네 지표 모두 conversion score와 상관관계가 있다고 발표했다.[4] 공개된 요약에서는 Ad Count가 가장 강한 예측 변수였고, ad count 80번째 백분위 이상에서 sales score가 약 15% 낮으며 90번째 백분위 이상의 극단 구간은 약 50% 낮은 점수를 보였다고 제시한다.[4]

이 숫자는 자사 예산선이 아니라 조사 우선순위를 세우는 참고값이다. 첫째, 이는 관찰된 **상관관계**다.[4] 광고 축소와 매출 상승의 인과관계는 무작위 실험으로 확인해야 한다. 콘텐츠 유형, 방문 의도, publisher 구성, 체류 시간, 광고 수익화 전략 같은 교란 변수가 있을 수 있다. 둘째, 비교 대상은 일반 웹 전체가 아니라 광고를 판매하는 상위 4만 도메인이다.[4] 셋째, conversion score의 완전한 정의와 전체 분석은 Jounce의 구독형 2026년 11월 보고서에 있고 공개 페이지는 핵심 발췌만 제공한다.[4]

따라서 쓸 수 있는 결론은 제한적이다. “극단적인 clutter cohort를 우선 조사할 근거가 생겼다”는 운영 가설은 가능하다. “Ad Count를 N 이하로 내리면 매출이 X% 증가한다”, “Chrome이 광고가 적은 사이트를 더 높은 매출 사이트로 인증했다”, “Jounce의 백분위를 모든 한국 사이트의 표준으로 쓸 수 있다”는 결론은 근거 범위를 넘는다. Jounce가 사용한 conversion score를 자사 구매·구독 conversion과 같은 지표로 간주해서도 안 된다.

자사에서 인과를 알고 싶다면 별도 실험이 필요하다. route와 광고 수요 cohort를 통제하고 ad layout 또는 refresh 정책을 무작위 배정한 뒤, publisher revenue, 세션 이탈, 광고주의 conversion 또는 attention proxy, LCP·INP·CLS를 함께 본다. 실험 중 총 광고 기회와 수요 가격이 달라지므로 “광고 수 감소”만 독립 변수처럼 취급하지 않는다. 결과는 단기 세션 수익과 장기 재방문으로 나눠 본다.

## 운영 체크리스트

1. CrUX snapshot과 History 수집기에서 공식 네 키를 명시하고 `experimental` namespace를 제거하지 않는다.
2. origin·URL, device, collection period, 누락 상태를 값과 함께 저장한다.
3. visibility와 refresh는 자사 슬롯 wrapper와 광고 SDK 이벤트로 수집하고 `crux_*` 이름을 붙이지 않는다.
4. CWV 공식 threshold와 자사 광고 회귀 budget을 같은 규칙으로 표시하지 않는다.
5. Count·Density·CPU·Network를 하나의 점수로 합치기 전에 원본 네 열을 보존한다.
6. SPA, infinite scroll, background pause, 세션 길이가 누적 지표에 주는 영향을 분석 메모에 남긴다.
7. release 전에는 lab·정책 검증, release 후에는 RUM, 장기 추세에는 CrUX를 사용한다.
8. 광고 감소와 매출 증가를 인과로 쓰려면 별도의 통제 실험과 사전 정의된 outcome이 있어야 한다.

CrUX ad metrics의 가장 큰 가치는 새 순위를 만드는 데 있지 않다. 지금까지 “광고가 너무 많아 보인다”로 끝났던 대화를 count, density, CPU, network라는 관찰값으로 나누는 데 있다. 여기에 자사 visibility와 refresh 이벤트를 더하면 어느 release, route, device, 슬롯에서 clutter와 자원 소비가 변했는지 조사할 수 있다. 다만 experimental field data, 자사 RUM, 광고 성과 데이터는 서로 다른 분모와 목적을 가진다. 세 층을 나란히 보되 합쳐서 인과처럼 말하지 않는 것, 그것이 광고를 성능 예산으로 다루는 출발점이다.

## Sources

[1] https://developer.chrome.com/blog/crux-ad-metrics
[2] https://developer.chrome.com/docs/ads/methodology
[3] https://developer.chrome.com/docs/ads/tooling
[4] https://developer.chrome.com/blog/jounce-media-crux-ad-metrics
