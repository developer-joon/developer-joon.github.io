---
title: 모니터 불량화소·화면 테스트
subtitle: 단색 전체화면으로 불량화소를 찾고, 계조·밴딩과 주사율까지 확인
summary: 단색 전체화면 불량화소 검사, 그라데이션 밴딩, 픽셀 깜빡이기, 화면 정보
description: 모니터·노트북·폰 화면의 불량화소(데드픽셀, 핫픽셀)를 찾는 단색 전체화면 테스트. 그라데이션 밴딩 검사, 고착 화소용 깜빡이기, 해상도·devicePixelRatio·색 영역·주사율 추정까지 브라우저에서 확인합니다.
category: device
order: 30
featured_image: 'https://picsum.photos/seed/tools-screen-test/1600/900'
scripts:
  - /js/tools/screen-test.js
---

<link rel="stylesheet" href="/css/tools/screen-test.css">

<div class="tool-app st-app">
<h3>단색·패턴 전체화면</h3>
<p class="tool-muted">버튼을 누르면 전체화면으로 바뀝니다. 클릭·Space·→ 키로 다음 색, ← 키로 이전 색으로 바뀝니다. Esc 키나 화면을 움직이거나 누르면 잠깐 나오는 오른쪽 위 × 버튼으로 끝냅니다.</p>
<div class="st-swatches" id="st-swatches"></div>
<h3>고착 화소 깜빡이기</h3>
<div class="st-warning" role="note">
<p><strong>광과민성 경고</strong>: 이 기능은 작은 영역의 색을 빠르게 바꿉니다. 빛 깜빡임에 민감하거나 광과민성 발작을 겪은 적이 있다면 사용하지 마세요. 실행 중에는 깜빡이는 영역을 직접 바라보지 않는 것이 좋습니다.</p>
<p id="st-reduced-note" hidden>이 기기는 "동작 줄이기(prefers-reduced-motion)"가 켜져 있어 기본적으로 깜빡이기를 막아 두었습니다. 그래도 쓰려면 아래 두 번째 확인란도 선택하세요.</p>
<label class="st-inline"><input type="checkbox" id="st-flash-consent"> 경고를 읽었고, 깜빡이는 화면을 보는 데 문제가 없습니다</label>
<label class="st-inline" id="st-reduced-wrap" hidden><input type="checkbox" id="st-reduced-override"> 동작 줄이기 설정을 알고 있으며 그래도 실행합니다</label>
</div>
<div class="tool-row">
<label class="st-inline" for="st-flash-hz">속도
<select id="st-flash-hz">
<option value="1">1Hz (초당 1회)</option>
<option value="3" selected>3Hz</option>
<option value="5">5Hz</option>
<option value="10">10Hz (최대)</option>
</select>
</label>
<label class="st-inline" for="st-flash-size">크기
<select id="st-flash-size">
<option value="50">50px</option>
<option value="100" selected>100px</option>
<option value="200">200px</option>
</select>
</label>
<button type="button" class="tool-btn" id="st-flash-start" disabled>깜빡이기 시작</button>
</div>
<p class="tool-muted">전체화면 검은 배경 위에 깜빡이는 사각형이 나옵니다. 드래그하거나 방향키로 불량화소 위에 옮기고, Esc 키나 × 버튼으로 끝냅니다.</p>
<h3>화면 정보</h3>
<table class="tool-table st-info">
<tbody id="st-info"></tbody>
</table>
<div class="tool-row"><button type="button" class="tool-btn tool-btn--ghost" id="st-measure">주사율 다시 측정</button><span class="tool-muted" id="st-measure-status"></span></div>
</div>
<div id="st-stage" class="st-stage" hidden tabindex="-1">
<div id="st-flasher" class="st-flasher" hidden></div>
<p id="st-hint" class="st-hint"></p>
<button type="button" id="st-close" class="st-close" aria-label="전체화면 테스트 닫기">×</button>
</div>

## 사용법

1. 화면을 닦아 먼지를 먼저 없앱니다. 먼지와 불량화소는 구분하기 어렵습니다.
2. **검정**에서는 밝게 빛나는 점(핫픽셀·고착 화소)을, **흰색**에서는 검은 점(데드픽셀)을 찾습니다. **빨강·초록·파랑**에서는 특정 색만 꺼지거나 켜진 서브픽셀이 보입니다. **회색**에서는 얼룩과 빛샘, 밝기 불균일을 보기 좋습니다.
3. **그라데이션**과 **32단계 계조**에서 줄무늬가 뚜렷하게 보이면 밴딩입니다. 저가 패널이나 6비트+FRC 패널, 색 보정·절전 기능 때문에 생기기도 합니다.
4. 같은 자리에 늘 같은 색으로 남는 점이 있다면 **고착 화소 깜빡이기**를 그 위에 올려 몇 분에서 수십 분 정도 돌려 볼 수 있습니다.

## 고착 화소 깜빡이기에 대해

깜빡이기는 빨강·초록·파랑·흰색·검정을 번갈아 보여 주는 방식으로, 고착된 서브픽셀이 다시 반응하게 만드는 데 흔히 쓰이는 방법입니다. 효과가 있을 수도 있고 없을 수도 있으며, 완전히 꺼진 데드픽셀은 대부분 되살아나지 않습니다. 너무 빠른 깜빡임은 사람에게 해로울 수 있어 속도는 최대 10Hz로 제한했고, 경고 확인란을 선택해야만 시작됩니다. 기기에서 동작 줄이기를 켜 두었다면 한 번 더 확인을 받습니다.

## 화면 정보 읽는 법

- **화면 해상도(CSS px)**: 브라우저가 쓰는 논리 픽셀 기준 크기입니다. `devicePixelRatio`를 곱하면 대략적인 물리 해상도가 나오지만, OS 배율 설정에 따라 실제 패널 해상도와 다를 수 있습니다.
- **색 영역**: CSS 미디어 쿼리 `color-gamut`으로 sRGB, Display P3, Rec.2020 중 어디까지 표현할 수 있다고 브라우저가 보고하는지 보여 줍니다.
- **주사율 추정**: `requestAnimationFrame` 간격의 중앙값으로 계산한 추정치입니다. 절전 모드, 저전력 모드, 백그라운드 탭에서는 실제보다 낮게 나올 수 있고, 가변 주사율(VRR) 화면은 상황에 따라 값이 달라집니다. 정확한 값은 OS 디스플레이 설정에서 확인하세요.

## 브라우저 지원

최신 Chrome, Edge, Firefox, Safari에서 동작합니다. iPhone Safari는 일반 요소의 전체화면을 지원하지 않아 페이지 전체를 덮는 방식으로 대신 보여 줍니다. 이때는 주소창이 일부 남을 수 있으니 가로 모드로 돌리면 더 넓게 볼 수 있습니다.

## 개인정보

화면 정보는 브라우저가 알려 주는 값을 이 페이지에 표시만 하며, 어디로도 보내지 않습니다.

## 자주 묻는 질문

**불량화소가 몇 개부터 교환 대상인가요?**
제조사와 판매처마다 기준(무결점 정책, ISO 9241-307 등급 등)이 다릅니다. 구매처의 교환·환불 정책을 확인하세요. 이 페이지는 위치와 개수를 확인하는 데까지만 도와줍니다.

**주사율이 144Hz 모니터인데 60으로 나옵니다.**
OS 디스플레이 설정에서 주사율이 60Hz로 잡혀 있거나, 케이블·포트가 높은 주사율을 지원하지 않거나, 브라우저가 절전 때문에 프레임을 제한하고 있을 수 있습니다.

**그라데이션에 줄무늬가 조금 보이는데 불량인가요?**
8비트 화면에서도 아주 넓은 그라데이션에는 계단이 미세하게 보일 수 있습니다. 같은 화면을 다른 모니터와 비교해 보면 판단하기 쉽습니다.
