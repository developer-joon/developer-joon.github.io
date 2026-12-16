---
title: 단위 변환
subtitle: 평↔㎡부터 길이, 무게, 부피, 온도, 데이터 용량, 속도까지
summary: 평↔㎡, 아파트 평형 표, 길이·무게·부피·온도·데이터(KB/KiB)·속도 변환
description: 평과 제곱미터(1평 = 400/121㎡), 아파트 전용·공급 평형 표, 길이·무게·부피·온도·데이터 용량(KB와 KiB)·속도 단위를 한 번에 변환합니다. 입력한 값의 모든 단위 결과를 표로 보여 줍니다.
category: calc
order: 40
featured_image: 'https://picsum.photos/seed/tools-unit-convert/1600/900'
scripts:
  - /js/tools/unit-convert.js
---

<link rel="stylesheet" href="/css/tools/life.css">

<div class="tool-app" id="uc-app">
<fieldset>
<legend>평 ↔ ㎡ 빠른 변환</legend>
<div class="tool-row">
<div><label for="uc-py">평</label><input type="number" id="uc-py" step="any" inputmode="decimal" placeholder="예: 25"></div>
<div><label for="uc-m2">제곱미터 (㎡)</label><input type="number" id="uc-m2" step="any" inputmode="decimal" placeholder="예: 84"></div>
</div>
<p class="tool-muted">1평 = 400/121㎡ ≈ 3.305785㎡, 1㎡ ≈ 0.3025평</p>
</fieldset>
<div class="tool-row">
<div><label for="uc-cat">종류</label><select id="uc-cat"></select></div>
<div><label for="uc-value">값</label><input type="number" id="uc-value" step="any" inputmode="decimal" value="1"></div>
<div><label for="uc-from">단위</label><select id="uc-from"></select></div>
</div>
<div class="life-table-wrap">
<table class="tool-table">
<thead><tr><th>단위</th><th class="life-num">값</th></tr></thead>
<tbody id="uc-body"></tbody>
</table>
</div>
<div class="life-section">
<h3>아파트 평형 빠른 표</h3>
<label class="life-inline" for="uc-rate">전용률 가정 <input type="number" id="uc-rate" min="50" max="100" step="1" value="75"> %</label>
<div class="life-table-wrap">
<table class="tool-table">
<thead><tr><th>전용면적</th><th class="life-num">전용 평</th><th class="life-num">공급면적 (가정)</th><th class="life-num">흔히 부르는 평형</th></tr></thead>
<tbody id="uc-apt-body"></tbody>
</table>
</div>
<p class="tool-muted">공급면적과 평형은 위 전용률로 거꾸로 계산한 추정치입니다. 실제 공급면적은 단지마다 다르니 분양 공고나 건축물대장을 확인하세요.</p>
</div>
</div>

## 사용법

- 집 넓이만 빠르게 바꾸려면 맨 위 **평 ↔ ㎡** 칸 중 아무 쪽에나 숫자를 넣으면 반대쪽이 바로 채워집니다.
- 다른 단위는 **종류**(넓이, 길이, 무게, 부피, 온도, 데이터 용량, 속도)를 고르고 값과 단위를 넣으면, 같은 종류의 모든 단위로 바꾼 결과가 표에 나옵니다. 입력한 단위는 굵게 표시합니다.
- 마지막으로 고른 종류·단위·값은 이 브라우저에 저장되어 다음에 열 때 그대로 보입니다.

## 계산 기준

- **평**: 1평은 사방 6자(尺)인 넓이이고, 1자를 10/33m로 정의하므로 1평 = (60/33)² = 400/121㎡ ≈ 3.305785㎡입니다. 법정 계량 단위는 ㎡이고, 평은 생활에서 참고용으로만 씁니다.
- **데이터 용량**: KB·MB·GB는 1,000배씩(SI 10진 접두어), KiB·MiB·GiB는 1,024배씩(2진 접두어) 커집니다. 저장장치 제조사는 보통 10진 단위로 용량을 표시하고, Windows 탐색기는 1,024 단위로 계산하면서 표시는 "GB"로 하기 때문에 1TB 디스크가 약 931GB로 보입니다.
- **온도**: 섭씨 → 화씨는 ℉ = ℃ × 9/5 + 32, 켈빈은 K = ℃ + 273.15로 계산합니다.
- **무게**: 1돈 = 3.75g, 1냥 = 10돈 = 37.5g입니다. 1근은 품목에 따라 다른데, 여기서는 고기 기준 600g으로 넣었습니다(채소·과일은 보통 375g).
- **부피**: 국내 계량컵 1컵 = 200mL, 큰술 15mL, 작은술 5mL로 계산합니다. 미국식 컵(약 240mL)과는 다릅니다.
- **속도**: 1노트 = 1해리(1,852m)/시, 1mph = 1,609.344m/시입니다.

## 아파트 전용면적과 공급면적

분양 광고에서 말하는 "34평형", "25평형"은 대부분 **공급면적**을 평으로 바꾼 값입니다. 공급면적은 집 안에서 실제로 쓰는 **전용면적**에 계단·복도·엘리베이터 같은 **주거공용면적**을 더한 넓이입니다. 그래서 흔히 "국민평형"이라고 부르는 전용 84㎡는 전용으로는 약 25.4평이지만 공급면적 기준으로는 30평대 중반으로 불립니다. 발코니 확장 면적(서비스 면적)은 전용면적에도 공급면적에도 들어가지 않습니다.

전용률(공급면적 중 전용면적 비율)은 단지 구조에 따라 달라서, 평형 표는 전용률을 직접 바꿔 볼 수 있게 했습니다.

## 자주 묻는 질문

**84㎡는 몇 평인가요?**
84 ÷ 3.305785 ≈ 25.4평입니다. 이것은 전용면적 기준이고, 공급면적 기준 평형은 단지마다 다릅니다.

**1GB는 1,024MB 아닌가요?**
국제 표준(SI)에서는 1GB = 1,000MB이고, 1,024배 단위는 GiB·MiB로 따로 씁니다. 운영체제나 프로그램이 어느 쪽을 쓰는지에 따라 표시 용량이 달라집니다.
