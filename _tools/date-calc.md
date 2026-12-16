---
title: 날짜 계산기
subtitle: D-day, 날짜 더하기·빼기, 만 나이, 기념일, 근무일수
summary: D-day·기념일(100일·1주년), 두 날짜 사이 일수, 만 나이, 주말·공휴일 뺀 근무일수
description: D-day 계산(당일 포함 여부 선택), 날짜 더하기·빼기, 두 날짜 사이 일수·주·개월, 만 나이, 100일·1주년 기념일 목록, 주말과 2026~2027년 공휴일을 뺀 근무일수를 한 페이지에서 계산합니다.
category: calc
order: 30
featured_image: 'https://picsum.photos/seed/tools-date-calc/1600/900'
scripts:
  - /js/tools/date-calc.js
---

<link rel="stylesheet" href="/css/tools/life.css">

<div class="tool-app" id="dc-app">
<div class="life-tabs" role="tablist" aria-label="날짜 계산 종류">
<button type="button" role="tab" data-panel="dc-p-dday">D-day</button>
<button type="button" role="tab" data-panel="dc-p-add">더하기·빼기</button>
<button type="button" role="tab" data-panel="dc-p-between">두 날짜 사이</button>
<button type="button" role="tab" data-panel="dc-p-age">만 나이</button>
<button type="button" role="tab" data-panel="dc-p-anniv">기념일 목록</button>
<button type="button" role="tab" data-panel="dc-p-work">근무일수</button>
</div>
<section class="life-panel" id="dc-p-dday" role="tabpanel" aria-label="D-day">
<div class="tool-row">
<div><label for="dc-dd-target">대상 날짜</label><input type="date" id="dc-dd-target" data-saved></div>
<div><label for="dc-dd-base">기준 날짜 (기본: 오늘)</label><input type="date" id="dc-dd-base" data-today></div>
</div>
<label class="life-inline"><input type="checkbox" id="dc-dd-inclusive" checked> 지난 날짜는 당일을 1일로 세기 (기념일 방식)</label>
<p class="life-big" id="dc-dd-big" aria-live="polite">-</p>
<p class="tool-muted" id="dc-dd-out"></p>
</section>
<section class="life-panel" id="dc-p-add" role="tabpanel" aria-label="날짜 더하기 빼기" hidden>
<label for="dc-add-base">기준 날짜</label>
<input type="date" id="dc-add-base" data-today>
<div class="tool-row">
<select id="dc-add-sign" aria-label="더하기 또는 빼기"><option value="+">더하기 (+)</option><option value="-">빼기 (-)</option></select>
<input type="number" id="dc-add-n" value="100" min="0" aria-label="숫자">
<select id="dc-add-unit" aria-label="단위"><option value="d">일</option><option value="w">주</option><option value="m">개월</option><option value="y">년</option></select>
</div>
<p class="life-big" id="dc-add-big" aria-live="polite">-</p>
<p class="tool-muted" id="dc-add-out"></p>
</section>
<section class="life-panel" id="dc-p-between" role="tabpanel" aria-label="두 날짜 사이" hidden>
<div class="tool-row">
<div><label for="dc-bt-a">시작 날짜</label><input type="date" id="dc-bt-a" data-saved data-today></div>
<div><label for="dc-bt-b">끝 날짜</label><input type="date" id="dc-bt-b" data-saved data-today></div>
</div>
<label class="life-inline"><input type="checkbox" id="dc-bt-inc"> 끝 날짜도 포함해서 세기 (시작일과 끝일 모두 포함)</label>
<p class="life-big" id="dc-bt-big" aria-live="polite">-</p>
<p class="tool-muted" id="dc-bt-out"></p>
</section>
<section class="life-panel" id="dc-p-age" role="tabpanel" aria-label="만 나이" hidden>
<div class="tool-row">
<div><label for="dc-age-birth">생년월일</label><input type="date" id="dc-age-birth" data-saved></div>
<div><label for="dc-age-ref">기준 날짜 (기본: 오늘)</label><input type="date" id="dc-age-ref" data-today></div>
</div>
<p class="life-big" id="dc-age-big" aria-live="polite">-</p>
<p class="tool-muted" id="dc-age-out"></p>
</section>
<section class="life-panel" id="dc-p-anniv" role="tabpanel" aria-label="기념일 목록" hidden>
<label for="dc-an-start">시작한 날 (1일째)</label>
<input type="date" id="dc-an-start" data-saved>
<div class="life-table-wrap">
<table class="tool-table">
<thead><tr><th>기념일</th><th>날짜</th><th class="life-num">오늘 기준</th></tr></thead>
<tbody id="dc-an-body"></tbody>
</table>
</div>
</section>
<section class="life-panel" id="dc-p-work" role="tabpanel" aria-label="근무일수" hidden>
<div class="tool-row">
<div><label for="dc-wk-a">시작 날짜</label><input type="date" id="dc-wk-a" data-saved data-today></div>
<div><label for="dc-wk-b">끝 날짜</label><input type="date" id="dc-wk-b" data-saved data-today></div>
</div>
<label class="life-inline"><input type="checkbox" id="dc-wk-hol" checked> 공휴일·대체공휴일도 빼기 (2026~2027년)</label>
<p class="life-big" id="dc-wk-big" aria-live="polite">-</p>
<p class="tool-muted" id="dc-wk-out"></p>
</section>
</div>

## 사용법

위 탭에서 계산할 종류를 고르고 날짜를 선택하면 결과가 바로 바뀝니다. 마지막으로 연 탭과 입력한 날짜(생년월일 등)는 이 브라우저에만 저장되어 다음에 열 때 그대로 보입니다.

- **D-day**: 시험일, 전역일, 출산 예정일처럼 다가오는 날짜는 `D-남은 일수`로, 지난 날짜는 `D+지난 일수`로 보여 줍니다. "당일을 1일로 세기"를 켜면 지난 날짜에 대해 "오늘이 몇 일째"를 함께 보여 줍니다. 사귄 날, 아기가 태어난 날처럼 시작일을 1일로 세는 기념일 방식입니다.
- **더하기·빼기**: 기준 날짜에서 일·주·개월·년을 더하거나 뺍니다. 1월 31일에 1개월을 더하는 것처럼 결과 달에 그 날짜가 없으면 그 달의 마지막 날로 맞춥니다.
- **두 날짜 사이**: 일수, 주+일, 개월+일을 함께 보여 줍니다. 기본은 시작일을 빼고 세는 방식(1일→2일은 1일)이고, "끝 날짜도 포함"을 켜면 양쪽을 모두 셉니다(1일→2일은 2일).
- **기념일 목록**: 시작한 날을 1일째로 보고 100일, 200일, 1,000일과 1주년~10주년 날짜를 표로 정리합니다. 아직 오지 않은 가장 가까운 기념일은 굵게 표시합니다.
- **근무일수**: 시작일과 끝일을 포함한 기간에서 토·일요일을 빼고, 선택하면 평일에 걸린 공휴일도 뺍니다.

## 계산 방식

날짜는 연·월·일 숫자로만 다루고, 일수 차이는 `Date.UTC`로 만든 날짜 번호끼리 빼서 구합니다. 브라우저의 시간대나 서머타임 때문에 하루가 밀리는 문제가 생기지 않도록 시각 정보는 쓰지 않습니다. 오늘 날짜만 기기의 현재 날짜를 사용합니다.

D-day에서 "100일 기념일"은 시작일을 1일째로 세기 때문에 시작일 + 99일입니다. 예를 들어 2026년 1월 1일에 시작했다면 100일은 2026년 4월 10일입니다.

## 만 나이 통일법

2023년 6월 28일부터 개정 「민법」과 「행정기본법」이 시행되면서, 법령·계약·공문서에서 나이는 특별한 규정이 없으면 **만 나이**로 셉니다. 만 나이는 태어난 날 0세에서 시작해 생일이 지날 때마다 한 살씩 올라갑니다. 다만 병역(「병역법」), 청소년 보호(「청소년 보호법」) 등 일부 법률은 지금도 현재 연도에서 출생 연도를 빼는 **연 나이**를 씁니다. 이 도구는 만 나이를 크게 보여 주고 연 나이와 세는 나이를 참고로 함께 적습니다.

2월 29일생은 평년(2월 29일이 없는 해)에는 **3월 1일**에 나이가 오르는 것으로 계산합니다. 「민법」 제160조 제3항은 기간 마지막 달에 해당 날짜가 없으면 그 달의 말일에 기간이 끝난다고 정하고 있어, 2월 28일이 끝나야 한 살을 채운 것으로 보기 때문입니다.

## 공휴일 데이터

근무일수 계산에 쓰는 공휴일은 **2026년과 2027년**만 들어 있습니다. 2026년은 우주항공청 월력요항에 2026년부터 공휴일이 된 **노동절(5월 1일)**과 **제헌절(7월 17일)**을 더했고(인사혁신처 발표, 2026년 5월 1일 시행), 6월 3일 전국동시지방선거일을 포함했습니다. 2027년은 우주항공청이 2026년 6월 29일 발표한 2027년도 월력요항을 기준으로 했습니다. 대체공휴일은 날짜가 확정된 것만 넣었습니다.

- 2026년 대체공휴일: 3월 2일(3·1절), 5월 25일(부처님오신날), 8월 17일(광복절), 10월 5일(개천절)
- 2027년 대체공휴일: 2월 9일(설날), 5월 3일(노동절), 7월 19일(제헌절), 8월 16일(광복절), 10월 4일(개천절), 10월 11일(한글날), 12월 27일(기독탄신일)

이후에 정부가 임시공휴일을 새로 지정하면 이 표에는 반영되지 않습니다. 회사 휴무일이나 개인 연차도 따로 빼서 생각해야 합니다.

## 자주 묻는 질문

**D-day는 오늘을 포함하나요?**
다가오는 날짜는 오늘을 빼고 셉니다. 내일이 시험이면 D-1입니다. 지난 날짜는 "당일을 1일로 세기"를 켜면 시작일을 1일째로 셉니다.

**두 날짜 사이 일수와 근무일수가 하루 차이 나요.**
"두 날짜 사이"는 기본으로 시작일을 빼고 세고, 근무일수는 시작일과 끝일을 모두 포함합니다. "끝 날짜도 포함"을 켜면 같은 기준이 됩니다.

**2028년 근무일수도 계산되나요?**
주말은 어느 해든 뺍니다. 공휴일은 2026~2027년만 들어 있어서 다른 해에는 주말만 뺐다는 안내가 함께 나옵니다.
