---
title: 색상 변환·명도 대비 검사
subtitle: HEX·RGB·HSL·OKLCH 변환과 WCAG 명도 대비 검사
summary: HEX, RGB, HSL, OKLCH를 서로 바꾸고 글자색과 배경색의 WCAG 대비를 검사
description: HEX, RGB, HSL, OKLCH 색상 값을 서로 변환하고, 글자색과 배경색의 WCAG 2.x 명도 대비를 계산해 AA·AAA 통과 여부를 보여 줍니다. 기준에 못 미치면 가장 가까운 통과 색을 제안합니다.
category: dev
order: 140
featured_image: 'https://picsum.photos/seed/tools-color/1600/900'
scripts:
  - /js/tools/color.js
---

<link rel="stylesheet" href="/css/tools/devplus-common.css">
<link rel="stylesheet" href="/css/tools/color.css">

<div class="tool-app">
<div class="devplus-split">
<div>
<label for="color-fg">텍스트 색</label>
<div class="color-input">
<input type="color" id="color-fg-picker" aria-label="텍스트 색 선택기">
<input type="text" id="color-fg" spellcheck="false" autocomplete="off" placeholder="#777777, rgb(), hsl(), oklch()">
</div>
<table class="tool-table color-formats"><tbody id="color-fg-formats"></tbody></table>
<p id="color-fg-note" class="tool-muted"></p>
</div>
<div>
<label for="color-bg">배경 색</label>
<div class="color-input">
<input type="color" id="color-bg-picker" aria-label="배경 색 선택기">
<input type="text" id="color-bg" spellcheck="false" autocomplete="off" placeholder="#ffffff">
</div>
<table class="tool-table color-formats"><tbody id="color-bg-formats"></tbody></table>
<p id="color-bg-note" class="tool-muted"></p>
</div>
</div>
<div class="tool-row">
<button type="button" class="tool-btn tool-btn--ghost" id="color-swap">텍스트·배경 바꾸기</button>
</div>
<p id="color-status" class="tool-muted" aria-live="polite"></p>
<p class="color-ratio">명도 대비 <span id="color-ratio" aria-live="polite"></span></p>
<div class="devplus-scroll">
<table class="tool-table" id="color-levels">
<thead><tr><th>WCAG 기준</th><th>필요한 대비</th><th>결과</th></tr></thead>
<tbody></tbody>
</table>
</div>
<div id="color-preview" class="color-preview">
<p class="color-normal">일반 텍스트 16px — 다람쥐 헌 쳇바퀴에 타고파. The quick brown fox.</p>
<p class="color-large">큰 텍스트 24px — 다람쥐 헌 쳇바퀴에 타고파.</p>
<p class="color-large-bold">굵은 큰 텍스트 18.66px — 다람쥐 헌 쳇바퀴에 타고파.</p>
</div>
<p><strong>통과 색 제안</strong></p>
<ul id="color-suggest" class="color-suggest"></ul>
</div>

## 사용법

1. 텍스트 색과 배경 색을 입력하거나 왼쪽 색 견본을 눌러 고릅니다. `#777`, `#3498db`, `rgb(52 152 219)`, `rgb(52, 152, 219)`, `hsl(204 70% 53%)`, `oklch(65% 0.13 243)` 형식을 받습니다.
2. 각 색의 HEX, RGB, HSL, OKLCH 값이 표로 나오고, 옆의 **복사** 버튼으로 CSS에 바로 붙여 넣을 수 있습니다.
3. 아래에 두 색의 명도 대비와 WCAG AA·AAA 통과 여부, 실제 크기의 미리보기가 나옵니다.
4. 기준에 못 미치면, 텍스트 색의 색상(hue)과 채도는 그대로 두고 명도만 바꿔서 통과하는 가장 가까운 색을 제안합니다. **적용**을 누르면 텍스트 색이 그 값으로 바뀝니다.

## 명도 대비 계산 방식

WCAG 2.x 정의를 그대로 씁니다. 각 sRGB 채널을 0~1로 바꾼 뒤 감마를 풀어 선형 값으로 만들고(0.04045 이하는 12.92로 나누고, 그 위는 `((c + 0.055) / 1.055)^2.4`), 상대 휘도 `L = 0.2126 R + 0.7152 G + 0.0722 B`를 구합니다. 대비는 `(밝은 쪽 L + 0.05) / (어두운 쪽 L + 0.05)`이고 1:1부터 21:1까지 나옵니다.

| 기준 | 일반 텍스트 | 큰 텍스트 |
|---|---|---|
| AA (1.4.3) | 4.5:1 | 3:1 |
| AAA (1.4.6) | 7:1 | 4.5:1 |

큰 텍스트는 18pt(약 24px) 이상, 또는 굵게 14pt(약 18.66px) 이상인 글자입니다. 버튼 테두리나 아이콘 같은 UI 요소와 그래픽은 WCAG 2.1의 1.4.11 기준으로 3:1이 필요합니다.

통과 여부는 반올림하지 않은 값으로 판단합니다. 예를 들어 `#777777` 글자를 흰 배경에 쓰면 대비가 약 4.478이라 화면에는 4.48:1로 보이지만 AA(4.5:1)에는 미달입니다. 제안 기능은 이 경우 `#767676`(약 4.54:1)을 알려 줍니다. 반올림 때문에 미달인 값이 4.50처럼 보일 상황에서는 소수 셋째 자리까지 버림해서 보여 줍니다.

## 색 공간 변환

HSL은 CSS 정의대로 sRGB에서 바로 계산합니다. OKLCH는 Björn Ottosson이 2020년에 발표한 OKLab을 극좌표로 바꾼 것으로, 같은 L(명도) 값이면 사람 눈에 비슷한 밝기로 보이도록 설계되어 있습니다. sRGB → 선형 sRGB → LMS → OKLab → OKLCH 순서로 변환합니다.

OKLCH는 sRGB가 표현할 수 없는 색도 적을 수 있습니다. 그런 값을 넣으면 CSS Color 4의 색역 매핑 방식처럼 명도와 색상은 유지하고 채도를 줄여서 sRGB 안의 가장 가까운 색으로 바꾸고, 바꿨다는 안내를 표시합니다.

변환과 계산은 모두 이 페이지 안에서 하고, 마지막으로 입력한 두 색만 이 브라우저의 로컬 저장소에 저장합니다.

## 주의사항

- 투명도(알파)가 있는 색은 받지 않습니다. 반투명 글자의 대비는 실제로 겹쳐진 결과 색으로 계산해야 하기 때문입니다.
- 대비는 8비트로 반올림된 HEX 값 기준으로 계산합니다. 화면에 실제로 그려지는 색과 같게 하기 위해서입니다.
- WCAG 2.x 대비 공식은 아주 어둡거나 아주 밝은 조합에서 체감과 다를 수 있다는 지적이 있습니다. 차기 기준 후보로 논의되는 APCA는 이 도구에서 계산하지 않습니다.
- 명도 대비만으로 읽기 쉬움이 보장되지는 않습니다. 글꼴 굵기, 크기, 색각 이상 사용자를 위한 색 외의 구분 수단도 함께 고려하세요.

## 자주 묻는 질문

**#777 회색을 흰 배경에 써도 되나요?**
WCAG AA 일반 텍스트 기준(4.5:1)에는 조금 못 미칩니다. `#767676`부터 통과합니다. 24px 이상 큰 글자라면 3:1 기준이라 `#777777`도 통과합니다.

**OKLCH의 L과 HSL의 L은 같은 건가요?**
아니요. HSL의 L은 RGB 최댓값과 최솟값의 평균이라, 같은 50%라도 노란색과 파란색의 밝기가 크게 다릅니다. OKLCH의 L은 지각적 밝기에 맞춰져 있어서 색상을 바꿔도 밝기가 비슷하게 유지됩니다.

**제안 색은 왜 HSL 명도로 찾나요?**
색상과 채도를 그대로 두고 명도만 움직이면 원래 색의 느낌을 비교적 잘 지키면서, 상대 휘도가 한 방향으로만 변하기 때문에 통과하는 가장 가까운 값을 정확하게 찾을 수 있습니다.
