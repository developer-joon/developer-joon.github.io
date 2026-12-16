---
title: Unix 타임스탬프 변환
subtitle: 초·밀리초 자동 인식, KST와 UTC 동시 표시
summary: Unix 타임스탬프와 날짜를 서로 변환하고 현재 epoch를 실시간으로 표시
description: Unix 타임스탬프를 한국 시간(KST)과 UTC 날짜로 바꾸고, 날짜를 다시 타임스탬프로 변환합니다. 초·밀리초·마이크로초 단위를 자릿수로 자동 인식하고 현재 epoch 값을 실시간으로 보여 줍니다.
category: dev
order: 60
featured_image: 'https://picsum.photos/seed/tools-timestamp/1600/900'
scripts:
  - /js/tools/timestamp.js
---

<link rel="stylesheet" href="/css/tools/dev-common.css">

<div class="tool-app">
<label>현재 Unix 시간</label>
<p class="tool-mono"><span id="ts-now-sec"></span> 초 · <span id="ts-now-ms"></span> ms</p>
<div class="tool-row" id="ts-now-copy"></div>
<label for="ts-input">타임스탬프 → 날짜</label>
<div class="tool-row">
<input type="text" id="ts-input" inputmode="numeric" placeholder="1765843200 또는 1765843200000" autocomplete="off">
<button type="button" class="tool-btn tool-btn--ghost" id="ts-use-now">현재 시간 넣기</button>
</div>
<div class="tool-table-wrap"><table class="tool-table"><tbody id="ts-result"></tbody></table></div>
<label for="ts-datetime">날짜 → 타임스탬프</label>
<div class="tool-row">
<input type="datetime-local" id="ts-datetime" step="1">
<select id="ts-zone" aria-label="시간대">
<option value="kst">KST (UTC+9)</option>
<option value="utc">UTC</option>
<option value="local">브라우저 현지 시간</option>
</select>
</div>
<div class="tool-table-wrap"><table class="tool-table"><tbody id="ts-dt-result"></tbody></table></div>
</div>

## 사용법

- **현재 Unix 시간**은 1초마다 갱신됩니다. 버튼으로 초 단위 또는 밀리초 단위 값을 복사할 수 있습니다.
- **타임스탬프 → 날짜**에 숫자를 넣으면 단위를 자동으로 판단해서 KST, UTC, 브라우저 현지 시간과 지금으로부터 얼마나 전·후인지 보여 줍니다.
- **날짜 → 타임스탬프**는 날짜와 시간을 고르고, 그 시각을 어느 시간대 기준으로 해석할지(KST, UTC, 브라우저 현지 시간) 선택합니다.

## 단위 자동 인식 방식

Unix 타임스탬프는 1970-01-01 00:00:00 UTC부터 지난 시간입니다. 시스템마다 초, 밀리초, 마이크로초 단위를 섞어 쓰기 때문에 숫자의 크기로 단위를 추정합니다.

| 절댓값 범위 | 인식 단위 | 예시 |
| --- | --- | --- |
| 10¹¹ 미만 | 초 | `1765843200` (10자리) |
| 10¹⁴ 미만 | 밀리초 | `1765843200000` (13자리) |
| 10¹⁷ 미만 | 마이크로초 | 16자리 |
| 그 이상 | 나노초 | 19자리 |

10¹¹초는 서기 5138년이라, 현실적인 날짜 범위에서는 이 기준으로 헷갈리지 않습니다. 다만 1973년 3월 이전을 밀리초로 적은 값처럼 아주 작은 밀리초 값은 초로 인식됩니다.

## 주의사항

- 한국 표준시(KST)는 서머타임이 없는 고정 UTC+9라서 9시간을 더하고 빼는 방식으로 계산합니다.
- **브라우저 현지 시간**은 이 컴퓨터의 시간대 설정을 따르고, 서머타임이 있는 지역이면 그 규칙이 적용됩니다.
- 표시되는 현재 시간은 이 컴퓨터의 시계 값입니다. 정확한 서버 시간과는 차이가 있을 수 있습니다.
- 모든 계산은 브라우저 안에서 이뤄지고, 입력값은 저장하거나 전송하지 않습니다.

## 자주 묻는 질문

**JavaScript의 `Date.now()`와 Python의 `time.time()` 값이 다릅니다.**
`Date.now()`는 밀리초 정수, `time.time()`은 초 단위 실수입니다. 이 도구에 둘 다 넣으면 같은 시각으로 바뀝니다.

**2038년 문제는 여기에도 해당되나요?**
2038년 문제는 초 단위 값을 부호 있는 32비트 정수에 저장하는 시스템의 한계입니다. JavaScript 숫자는 64비트 실수라 이 도구에는 해당되지 않습니다.
