---
title: 주휴수당·시급 계산기
subtitle: 시급으로 주휴수당·주급·월급을, 월급으로 시급을 계산하고 최저임금과 비교
summary: 주휴수당 대상 여부와 금액, 209시간 월 환산, 월급→시급 역산과 최저임금 비교
description: 2026년 최저임금 10,320원 기준 주휴수당 계산기. 주 15시간 이상 여부, 주 40시간 비례 주휴시간, 209시간 월 환산, 월급→시급 역산과 최저임금 미달 확인, 연장·야간·휴일 가산, 3.3%·4대보험 공제를 계산한다.
category: calc
order: 70
featured_image: 'https://picsum.photos/seed/tools-hourly-wage/1600/900'
scripts:
  - /js/tools/hourly-wage.js
---

<link rel="stylesheet" href="/css/tools/labor-calc.css">

<div class="tool-app labor-calc" markdown="0">
<form id="hw-form" autocomplete="off">
<fieldset>
<legend>1. 시급 → 주휴수당·주급·월급</legend>
<div class="labor-grid">
<div><label for="hw-year">최저임금 기준연도</label><select id="hw-year"><option value="2026">2026년 (10,320원)</option><option value="2027">2027년 (10,700원)</option></select></div>
<div><label for="hw-hourly">시급 (원)</label><input type="number" id="hw-hourly" min="0" step="10" value="10320" inputmode="numeric"></div>
<div><label for="hw-weekly">주 소정근로시간 (시간)</label><input type="number" id="hw-weekly" min="0" max="40" step="0.5" value="20" inputmode="decimal"></div>
</div>
<label class="labor-check"><input type="checkbox" id="hw-attend" checked> 그 주의 소정근로일을 모두 출근했다 (개근)</label>
<label class="labor-check"><input type="checkbox" id="hw-fiveplus" checked> 상시 근로자 5명 이상 사업장이다 (가산수당 적용)</label>
<div class="labor-grid">
<div><label for="hw-overtime">연장·초과근로 (주, 시간)</label><input type="number" id="hw-overtime" min="0" step="0.5" value="0" inputmode="decimal"></div>
<div><label for="hw-night">야간근로 22~06시 (주, 시간)</label><input type="number" id="hw-night" min="0" step="0.5" value="0" inputmode="decimal"></div>
<div><label for="hw-holiday">휴일근로 (주, 시간)</label><input type="number" id="hw-holiday" min="0" step="0.5" value="0" inputmode="decimal"></div>
</div>
<label>공제 방식</label>
<div class="labor-radios">
<label><input type="radio" name="hw-deduct" value="none" checked> 공제 안 함 (세전)</label>
<label><input type="radio" name="hw-deduct" value="freelance"> 3.3% (사업소득 원천징수)</label>
<label><input type="radio" name="hw-deduct" value="insurance"> 4대보험 근로자 부담분</label>
</div>
</fieldset>
<div class="labor-result" id="hw-result" aria-live="polite"></div>
</form>
<form id="hw-rev-form" autocomplete="off">
<fieldset>
<legend>2. 월급 → 시급 역산, 최저임금 미달 확인</legend>
<div class="labor-grid">
<div><label for="hw-monthly">월급 (원, 세전)</label><input type="number" id="hw-monthly" min="0" step="1000" value="2156880" inputmode="numeric"></div>
<div><label for="hw-rev-weekly">주 소정근로시간 (시간)</label><input type="number" id="hw-rev-weekly" min="0" max="40" step="0.5" value="40" inputmode="decimal"></div>
</div>
</fieldset>
<div class="labor-result" id="hw-rev-result" aria-live="polite"></div>
</form>
<p class="tool-muted">입력값은 브라우저 안에서만 계산하고 어디에도 보내지 않습니다. 결과는 법정 기준에 따른 추정치이며, 실제 지급액은 근로계약·취업규칙과 근무 실적에 따라 달라집니다.</p>
</div>

## 사용법

1. **시급 → 월급**: 시급과 1주 소정근로시간(근로계약서에 정한 주당 근무시간)을 넣으면 주휴수당, 주급, 월 환산액이 바로 나온다. 그 주에 결근이 있었다면 개근 체크를 끄면 된다.
2. 연장·야간·휴일에 일한 시간이 있으면 주 단위로 넣는다. 사업장이 상시 4명 이하라면 5인 이상 체크를 끈다.
3. 3.3% 또는 4대보험을 고르면 월 환산액에서 뺀 예상 수령액이 함께 나온다.
4. **월급 → 시급**: 월급과 주 소정근로시간을 넣으면 시급으로 바꾼 값과 최저임금 미달 여부를 보여 준다.

## 계산 방식

**주휴수당 대상**: 1주 동안 정해진 근로일을 개근하면 유급휴일(주휴일)을 받는다(근로기준법 제55조제1항, 시행령 제30조제1항). 다만 4주 평균 1주 소정근로시간이 15시간 미만이면 주휴일 규정이 적용되지 않는다(근로기준법 제18조제3항). 그래서 주 14시간은 대상이 아니고 주 15시간부터 대상이다.

**주휴시간**: 주 40시간 근로자의 주휴는 8시간이고, 그보다 짧게 일하면 시간에 비례한다. 단시간근로자의 유급휴일 임금은 일급 통상임금, 즉 1일 소정근로시간(4주 소정근로시간 ÷ 통상 근로자의 4주 소정근로일 수) × 시급이다(근로기준법 시행령 별표 2). 통상 근로자가 주 5일·40시간이면 결국 주 소정근로시간 ÷ 5가 된다. 이 계산기는 `주휴시간 = min(주 소정근로시간, 40) ÷ 40 × 8`로 계산한다. 주 20시간이면 4시간, 주 15시간이면 3시간이다.

**월 환산 209시간**: 월급 기준시간은 (주 소정근로시간 + 주휴시간) × 1년 평균 주 수(365 ÷ 7) ÷ 12로 구한다(근로기준법 시행령 제6조제2항제4호, 최저임금법 시행령 제5조제1항제3호). 주 40시간이면 (40 + 8) × 365 ÷ 7 ÷ 12 = 208.57…이고, 최저임금 고시의 월 환산액도 이 값을 반올림한 209시간 기준이다. 이 계산기도 같은 방식으로 반올림한다.

**월급 → 시급 역산**: 월급을 위 월 기준시간으로 나눈다. 주 15시간 미만이면 유급 주휴시간이 없으므로 소정근로시간만으로 기준시간을 잡는다.

**가산수당**: 연장근로, 야간근로(오후 10시~오전 6시), 8시간 이내 휴일근로는 통상임금의 50% 이상, 8시간을 넘는 휴일근로는 100% 이상을 더 줘야 한다(근로기준법 제56조). 단시간근로자가 계약한 소정근로시간을 넘겨 일한 초과근로도 주 40시간 안이라도 50% 이상 가산 대상이다(기간제법 제6조제3항, 1주 12시간 한도). 그래서 연장·초과근로 칸에는 소정근로시간을 넘긴 시간을 넣으면 된다. 연장·휴일 시간은 소정근로 밖의 시간이라 기본 시급 100%와 가산분을 함께 계산하고, 야간 시간은 이미 소정근로·연장·휴일 시간에 들어 있는 시간으로 보고 가산분 50%만 더한다. 상시 4명 이하 사업장에는 근로기준법 제56조가 적용되지 않고(제11조제2항, 시행령 별표 1), 기간제법도 상시 5인 이상 사업장에 적용된다(기간제법 제3조). 주휴(제55조제1항)는 4명 이하 사업장에도 적용된다.

**3.3%**: 사업소득으로 처리하는 경우 소득세 3%(소득세법 제129조제1항제3호)와 그 10%인 지방소득세 0.3%(지방세법 제103조의13)를 뗀다. 실제로 사용자의 지휘를 받아 일하는 근로자라면 3.3% 계약이어도 주휴수당·최저임금 같은 근로기준법상 권리는 그대로다.

**4대보험(근로자 부담분, 2026년 요율)**: 국민연금 4.75%(국민연금법 부칙 제4조, 2026년 1만분의 475), 건강보험 3.595%(국민건강보험법 시행령 제44조 7.19%의 절반), 장기요양보험 건강보험료의 13.14%(노인장기요양보험법 시행령 제4조 0.9448% ÷ 7.19%), 고용보험 0.9%(고용보험료징수법 시행령 제12조 실업급여 1.8%의 절반). 근로소득세는 간이세액표로 따로 정해지므로 넣지 않았다.

## 기준값과 출처

| 항목 | 값 | 기준연도 | 출처 |
|---|---|---|---|
| 최저임금 시급 | 10,320원 (월 209시간 2,156,880원) | 2026년 | [최저임금위원회 연도별 최저임금 결정현황](https://www.minimumwage.go.kr/minWage/policy/decisionMain.do), 2025.8.5 고시 |
| 최저임금 시급 | 10,700원 (월 209시간 2,236,300원) | 2027년 | 같은 페이지, 2026.8.5 고시 |
| 주휴·가산·적용 범위 | 제18조·제55조·제56조, 시행령 제30조·별표 1 | 2026년 12월 현행 | [국가법령정보센터 근로기준법](https://www.law.go.kr/법령/근로기준법), [근로기준법 시행령](https://www.law.go.kr/법령/근로기준법시행령) |
| 시급 환산 | 최저임금법 시행령 제5조 | 2026년 12월 현행 | [국가법령정보센터 최저임금법 시행령](https://www.law.go.kr/법령/최저임금법시행령) |
| 단시간근로자 초과근로 가산 | 기간제법 제6조 | 2026년 12월 현행 | [국가법령정보센터 기간제 및 단시간근로자 보호 등에 관한 법률](https://www.law.go.kr/법령/기간제및단시간근로자보호등에관한법률) |
| 4대보험 요율 | 4.75% / 3.595% / 13.14% / 0.9% | 2026년 | 국가법령정보센터 각 법령 |

2027년 4대보험 요율(국민연금은 법 부칙상 2027년 5%)은 이 계산기에 넣지 않았다. 기준연도를 2027년으로 바꿔도 최저임금 비교만 바뀐다.

## 자주 묻는 질문

**주 14시간 30분이면 주휴수당이 없나요?**
4주 평균 1주 소정근로시간이 15시간 미만이면 주휴일 규정이 적용되지 않는다. 판단은 실제 일한 시간이 아니라 계약으로 정한 소정근로시간 기준이다.

**하루 결근했는데 주휴수당은요?**
주휴는 그 주의 소정근로일을 개근한 경우에 생긴다(근로기준법 시행령 제30조제1항). 결근이 있는 주는 주휴수당이 없다. 개근으로 볼지 애매한 사정은 고용노동부 고객상담센터(1350)에 확인하는 것이 좋다.

**월급이 최저임금보다 낮게 나오면 바로 위반인가요?**
이 계산기는 입력한 월급 전체를 비교한다. 최저임금에 넣는 임금은 매월 1회 이상 정기적으로 주는 임금이고 연장·야간·휴일 수당 등은 빠진다(최저임금법 제6조제4항). 수습 감액 등 예외도 있으므로 미달로 나오면 급여명세서 항목을 나눠서 다시 확인해야 한다.
