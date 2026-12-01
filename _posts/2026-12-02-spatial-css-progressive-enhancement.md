---
title: 'Spatial CSS 첫 실습: 3D 웹을 점진적으로 확장하는 방법'
date: 2026-12-02 04:00:00 +0900
categories: ["개발/프론트엔드"]
description: 'visionOS 27.3의 제한적 Spatial CSS 프리뷰를 기존 2D 문서 위에 더하고, model 폴백과 접근성, 세 갈래 호환성 테스트로 안전하게 검증하는 방법을 정리한다.'
featured_image: 'https://picsum.photos/seed/spatial-css-portal-scene-banner/1600/900'
tags: [spatial-css, visionos, safari-27, model-element, progressive-enhancement, accessibility, frontend]
---

![높은 빌딩 사이로 이어진 도심 거리](https://picsum.photos/seed/spatial-css-portal-scene-banner/1600/900)

3D 제품을 보여 주기 위해 페이지 전체를 새로 만들 필요는 없다. 먼저 제목, 설명, 선택 버튼, 가격, 구매 흐름을 평범한 HTML로 완성하고, 지원하는 환경에만 공간 배치를 얹으면 된다. 이 순서가 Spatial CSS를 지금 검토할 때 가장 중요한 설계 원칙이다.

2026년 12월 2일 기준 Spatial CSS는 넓은 배포를 전제로 할 기능이 아니다. WebKit이 공개한 것은 **Safari on visionOS 27.3의 limited feature preview**이며, Vision Pro 또는 visionOS Simulator에서 `Settings > Apps > Safari > Advanced > Feature flags > CSS Portals`를 직접 켜야 한다. 현재 프리뷰의 중심도 임의의 모든 HTML을 3D로 옮기는 데 있지 않고 `<model>` 요소를 한 장면에 구성하는 데 있다.[1]

## `<model>` 지원과 Spatial CSS preview 범위

`<model>`과 Spatial CSS를 같은 기능으로 취급하면 배포 기준이 흐려진다. Safari 27의 `<model>`은 iOS, iPadOS, macOS로 범위가 확대됐다. 한 개의 3D 자산을 문서 안에 미디어처럼 표시하는 기능은 일반 Safari 27 테스트 대상으로 둘 수 있다.[2] 반면 여러 모델을 공유 공간에 배치하는 Spatial CSS 프리뷰는 visionOS 27.3, 그리고 flag가 켜진 환경으로 한정된다.[1]

따라서 기능 감지는 한 번의 “3D 지원 여부”로 끝내지 않는다. 첫 단계는 `<model>`이 자산을 표시하거나 적절한 폴백을 보여 주는지 확인하는 것이다. 두 번째 단계는 `spatial: portal` 같은 실제 사용 선언을 브라우저가 받아들이는지 확인하는 것이다. 세 번째 단계는 volumetric 전환처럼 JavaScript에서 호출할 메서드가 존재하는지 별도로 검사한다. 버전 문자열만 보고 세 단계를 모두 통과했다고 가정하지 않는다.

기능이 없을 때 숨길 대상도 3D 장면뿐이어야 한다. 상품명과 설명, 옵션 상태, 제출 버튼까지 portal 안에서만 의미를 갖게 만들면 비지원 브라우저는 핵심 과업을 잃는다. 지원 범위가 서로 다른 두 층을 분리하면 `<model>`만 되는 Safari와 Spatial CSS까지 되는 visionOS에서 각자 가능한 경험을 제공할 수 있다.

## 2D 문서를 기준선으로 만든다

아래 구조에서 문서 제목과 설명, 색상 선택, 가격과 구매 버튼은 일반 DOM에 남는다. `<model>`은 여러 자원을 순서대로 제안하고, 어느 자원도 표시할 수 없으면 마지막 non-`source` replaced child인 `<img>`를 사용한다. 제안 문서는 자막과 음성 설명이 필요한 시간 기반 대안에 `<video>`와 `<track>`을 넣는 확장 예제도 제시한다.[3]

> **예제 범위:** 아래 HTML·CSS·JavaScript는 WebKit 프리뷰 글과 CSS Editor’s Draft를 조합한 문법 검토용 예시다. Vision Pro·Simulator에서는 이번 검토를 실행하지 않았다. 자산 파일과 `/cart` 경로도 예시이며, 배포 판단은 뒤의 세 갈래 테스트 매트릭스 결과에 맡긴다.

```html
<section class="product" aria-labelledby="chair-title">
  <div class="copy">
    <h1 id="chair-title">모듈형 의자</h1>
    <p>등받이와 좌판 조합을 선택해 완성 형태를 확인합니다.</p>
    <form action="/cart" method="post">
      <fieldset>
        <legend>색상</legend>
        <label><input type="radio" name="color" value="blue" checked> 파랑</label>
        <label><input type="radio" name="color" value="sand"> 모래색</label>
      </fieldset>
      <p class="price"><data value="189000">189,000원</data></p>
      <input type="hidden" name="sku" value="modular-chair">
      <button type="submit">장바구니에 담기</button>
    </form>
  </div>

  <figure class="model-stage">
    <model id="chair-model" stagemode="orbit">
      <source src="chair.usdz" type="model/vnd.usdz+zip">
      <source src="chair.glb" type="model/gltf-binary">
      <img src="chair-front.jpg" alt="파란 좌판과 낮은 등받이가 결합된 의자 정면">
    </model>
    <model id="side-table" stagemode="orbit">
      <source src="side-table.usdz" type="model/vnd.usdz+zip">
      <source src="side-table.glb" type="model/gltf-binary">
      <img src="side-table-front.jpg" alt="원형 상판이 달린 낮은 보조 탁자 정면">
    </model>
    <figcaption>선택한 색상의 의자와 보조 탁자 구성</figcaption>
  </figure>

  <button id="open-space" type="button" hidden>공간에서 보기</button>
</section>
```

폴백 이미지는 장식용 포스터가 아니다. 모델에서 판단해야 할 핵심 모양과 현재 선택 상태를 같은 의미로 전달해야 한다. 회전이나 조립 순서가 핵심이면 정지 이미지 한 장보다 캡션과 음성 설명이 준비된 비디오가 더 적합할 수 있다. 어떤 형식을 택하든 가격 확인, 옵션 변경, 장바구니 추가 같은 동등 과업은 2D DOM에서 끝낼 수 있어야 한다.

## portal 위에 transform·anchor·환경을 더한다

`spatial: portal`은 요소의 border box에 맞닿은 portal을 만들고, 그 뒤쪽 공간에 자식의 3D 배치를 구성한다. 공간 배치를 받지 않은 상자는 기존 2D 합성과 흐름을 유지한다. CSS Spatial Layout 문서는 아직 Editor’s Draft이므로 아래 코드는 안정 표준의 최종 문법이 아니라 현재 프리뷰를 탐색하기 위한 층으로 다뤄야 한다.[4] 이 예제의 `chair.usdz`에는 보조 탁자를 맞출 `side-table-position`이라는 named anchor가 들어 있다고 가정한다. 자산에 그 anchor가 없다면 anchor 선언을 빼고 두 모델을 각각 transform으로 배치해야 한다.

```css
.model-stage {
  min-block-size: 22rem;
  display: grid;
  place-items: center;
}

@environment-map {
  name: "showroom";
  format: equirectangular;
  src: url("showroom.hdr");
}

@supports (spatial: portal) and
          (portal-action: orbit) and
          (environment-map: "showroom") and
          (anchor-name: --chair) and
          (position-anchor: --chair#side-table-position) and
          (position-context: anchor) {
  .model-stage {
    spatial: portal;
    portal-action: orbit;
    environment-map: "showroom";
  }

  #chair-model {
    anchor-name: --chair;
    transform: translateX(-12cm) rotateY(-12deg);
  }

  #side-table {
    position-anchor: --chair#side-table-position;
    position-context: anchor;
    transform: scale(0.85);
  }
}

@media (prefers-reduced-motion: reduce) {
  .model-stage {
    portal-action: none;
  }

  .model-stage model {
    animation: none;
    transition: none;
  }
}
```

portal은 여러 `<model>`을 같은 3D world에 모으는 경계다. 그 안의 `transform`은 모델을 독립적으로 이동, 회전, 확대하고, anchor 계열 선언은 한 모델 자산에 저장된 지정 지점에 다른 모델을 정렬하는 데 쓰인다. `@environment-map`은 공유 조명을 이름으로 정의하고, `environment-map: "showroom"`은 그 조명을 portal에 적용한다. `portal-action: orbit`은 사용자가 장면을 제자리에서 돌려 보게 한다.[1] 비공간 `<model>`의 `stagemode="orbit"`은 단일 모델 조작을 위한 별도 힌트다. 이 효과가 꺼져도 앞서 만든 문서 흐름과 폴백은 그대로 남아야 한다.

실제 컴포넌트에서는 `@supports` 결과만 저장하지 말고 사용한 속성별 결과를 진단 로그에 남긴다. portal은 되지만 anchor나 environment map의 일부가 빠진 구현도 있을 수 있기 때문이다. 필수 조합이 불완전하면 장면을 억지로 구성하기보다 단일 `<model>` 또는 이미지 폴백으로 내려가는 편이 예측 가능하다.

## volumetric 전환은 명시적 사용자 동작에 묶는다

`requestVolumetricScene()`은 portal 콘텐츠를 브라우저 창 밖의 Connected Volumetric Scene으로 제시한다. 페이지와 장면 사이의 live link가 유지되어 객체의 추가, 제거, 이동을 갱신할 수 있다.[1] 그러나 페이지 로드 직후 자동 호출하는 흐름으로 만들면 안 된다. 공식 예제처럼 사용자가 버튼을 눌렀을 때 요청하고, 메서드가 없거나 요청이 거부되면 현재 페이지를 계속 사용할 수 있게 한다.

```js
const stage = document.querySelector('.model-stage');
const openButton = document.querySelector('#open-space');
const supportsPortalScene =
  'CSS' in window &&
  typeof CSS.supports === 'function' &&
  CSS.supports('spatial', 'portal') &&
  CSS.supports('portal-action', 'orbit') &&
  CSS.supports('environment-map', '"showroom"') &&
  CSS.supports('anchor-name', '--chair') &&
  CSS.supports('position-anchor', '--chair#side-table-position') &&
  CSS.supports('position-context', 'anchor');
const canOpenVolume =
  supportsPortalScene &&
  typeof stage?.requestVolumetricScene === 'function';

openButton.hidden = !canOpenVolume;

openButton.addEventListener('click', async () => {
  try {
    await stage.requestVolumetricScene();
  } catch (error) {
    console.info('공간 장면을 열지 않고 페이지 보기를 유지합니다.', error);
  }
});
```

버튼의 이름은 결과를 예고해야 하고, 전환 뒤에도 닫기 또는 원래 문서로 돌아오는 경로가 보여야 한다. `CSS.supports()`와 실제 메서드 검사를 결합한 이유는 CSS 선언만 파싱하는 구현이나 메서드만 노출한 부분 구현에서 버튼을 보이지 않게 하기 위해서다. 그래도 파싱 성공이 올바른 렌더링을 보증하지는 않으므로 실제 기기 검증은 별도다. 장면 안에서 색상을 바꾸면 2D 라디오 버튼의 선택 상태도 함께 갱신하고, 반대 방향도 동일하게 동기화한다. 공간 장면을 별도 상태 저장소처럼 다루면 두 UI가 쉽게 어긋난다. DOM의 제품 상태를 기준으로 두 표현을 렌더링하는 편이 낫다.

이 전환은 WebXR의 대체물이 아니다. 이 글의 범위는 문서 안의 `<model>` 구성과 visionOS의 Connected Volumetric Scene까지다. VR·AR 기기와 센서에 접근하는 WebXR 세션, 헤드셋 자세·입력 처리, 프레임 단위 렌더링이 필요한 몰입형 애플리케이션은 별도의 API와 설계 범위로 남겨 둔다.[5]

## 접근성은 깊이를 추가한 뒤 다시 검토한다

DOM 순서가 곧 읽기 순서다. 시각적으로 모델을 앞뒤에 배치했다고 해서 제목, 설명, 옵션, 실행 버튼의 문서 순서를 바꾸지 않는다. CSS 초안은 portal 안의 요소도 접근성 트리와 상호작용 가능성을 유지하는 방향을 설명하지만, 초안의 방향만으로 실제 보조 기술 조합이 검증됐다고 볼 수는 없다.[4]

키보드 초점은 특히 놓치기 쉽다. orbit이나 transform 이후에도 현재 초점 표시가 모델 또는 조작 버튼과 겹히지 않는지, 확대 200%에서 잘리지 않는지, Tab 이동이 DOM 순서와 일치하는지 확인한다. 3D 객체 자체를 직접 선택해야 한다면 동일한 선택을 수행하는 이름 있는 2D 컨트롤을 함께 제공한다. “왼쪽 부품을 잡으세요”처럼 시각적 위치만으로 지시하지 않는다.

`prefers-reduced-motion: reduce`에서는 저자가 만든 자동 회전·애니메이션과 장시간 transition을 중지하거나 최소화한다. 위 예제의 `portal-action: none`은 reduced-motion 요청 때 orbit 조작까지 빼기로 한 보수적인 제품 정책이지, 미디어 쿼리가 기존 3D transform이나 모든 움직임을 자동으로 평면화한다는 뜻은 아니다. 정적인 깊이 배치도 불편을 주지 않는지 별도로 시험하고, 필요하면 transform을 줄인 대체 구성을 같은 미디어 쿼리 안에 둔다. 움직임을 줄였다고 정보까지 사라져서는 안 된다. 선택 결과와 오류, 조립 상태는 텍스트로도 갱신하고, 상태 변화가 중요하면 적절한 live region을 검토한다. 비디오 폴백을 쓴다면 자막과 음성 설명을 별도로 준비하며, 공간 효과가 그 역할을 대신한다고 가정하지 않는다.

마지막으로 읽기 순서를 CSS 위치에 맞추려고 양수 `tabindex`를 쓰지 않는다. 모바일과 데스크톱, 비공간 사용자 에이전트에서도 같은 소스 순서가 자연스럽게 읽히도록 HTML부터 고친다. Spatial CSS를 제거한 상태의 문서가 명료하면 접근성 검토의 기준선도 선명해진다.

## 세 갈래 테스트 매트릭스로 배포를 막는다

한 기기에서 장면이 보였다는 확인만으로는 부족하다. 지원 층이 다른 세 경로를 독립된 배포 조건으로 둔다.

| 경로 | 준비 조건 | 반드시 확인할 결과 | 실패 시 처리 |
|---|---|---|---|
| Safari 27 일반 플랫폼의 `<model>` | iOS, iPadOS 또는 macOS의 Safari 27 | 지원 자산 로드, 단일 모델 조작, 자산 오류 때 `img` 또는 접근 가능한 `video` 폴백, 2D 과업 완료 | 폴백과 핵심 DOM을 유지하고 spatial UI는 숨김 |
| visionOS 27.3, flag on | Vision Pro 또는 Simulator에서 CSS Portals 활성화 | portal 공유 장면, true-3D transform, anchor 정렬, environment map, orbit, 사용자 클릭 뒤 volumetric 전환 | 실패한 하위 기능을 기록하고 단일 모델 또는 2D로 강등 |
| flag off 또는 비지원 브라우저 | 같은 visionOS에서 flag off, 그리고 대표 비지원 브라우저 | 문서 순서, 이미지·비디오 폴백, 옵션·구매 흐름, 숨겨진 공간 전환 버튼, 콘솔 예외 없음 | 이 경로가 실패하면 배포 중단 |

각 경로에서 마우스나 시선 입력만 보지 말고 키보드 또는 스위치 이동, 화면 읽기, 확대, 고대비, reduced motion도 반복한다. 선택한 옵션이 2D와 3D 표현에서 같은지, 뒤로 가기 뒤에도 일치하는지, 자산 네트워크 실패가 핵심 UI를 막지 않는지도 기록한다. 성공 기준은 “멋지게 보임”이 아니라 **모든 경로에서 같은 과업을 끝내고, 지원 환경에서만 공간 표현이 추가되는가**다.

## 결론: 공간 레이어는 제거 가능해야 한다

현재 Spatial CSS를 도입하는 가장 안전한 방식은 삭제 테스트다. portal 규칙, 환경 맵, volumetric 버튼을 모두 제거해도 콘텐츠의 의미와 조작 흐름이 남는지 먼저 본다. 남는다면 `<model>`을 미디어 층으로 추가하고, 그다음 visionOS 27.3의 flag 기반 프리뷰에서 portal, transform, anchor, environment map, orbit을 하나씩 켠다.

지원 범위를 제품 문구에도 그대로 반영한다. Safari 27의 `<model>` 범위와 visionOS 27.3 Spatial CSS 프리뷰 범위를 구분하고, 초안 문법을 장기 호환 계약처럼 약속하지 않는다. 이렇게 기준선을 2D 문서에 두면 프리뷰가 바뀌거나 일부 기능이 빠져도 사이트는 망가지지 않는다. 공간 기능은 기존 웹을 대신하는 전제가 아니라, 검증된 환경에서만 더해졌다가 안전하게 빠질 수 있는 표현 레이어가 된다.

## Sources

[1] https://webkit.org/blog/18621/introducing-spatial-css-a-developer-preview
[2] https://webkit.org/blog/18325/webkit-features-for-safari-27-0
[3] https://github.com/immersive-web/model-element/blob/main/explainer.md
[4] https://drafts.csswg.org/css-spatial-1
[5] https://www.w3.org/TR/webxr/
