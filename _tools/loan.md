---
title: 대출 이자 계산기
subtitle: 원리금균등·원금균등·만기일시 상환과 거치기간, 월별 상환표
summary: 원리금균등·원금균등·만기일시, 거치기간, 월별 상환 스케줄과 총이자
description: 대출금, 연 이자율, 기간을 넣으면 원리금균등·원금균등·만기일시 상환 방식별 월 상환액과 총이자를 계산합니다. 거치기간을 설정할 수 있고 회차별 원금·이자·잔액 상환표를 펼쳐 볼 수 있습니다.
category: calc
order: 60
featured_image: 'https://picsum.photos/seed/tools-loan/1600/900'
scripts:
  - /js/tools/loan.js
---

<link rel="stylesheet" href="/css/tools/life.css">

<div class="tool-app" id="loan-app">
<div class="tool-row">
<div><label for="loan-amount">대출금 (만원)</label><input type="number" id="loan-amount" min="0" step="100" value="10000" inputmode="numeric"></div>
<div><label for="loan-rate">연 이자율 (%)</label><input type="number" id="loan-rate" min="0" step="0.01" value="4.5" inputmode="decimal"></div>
</div>
<div class="tool-row">
<div><label for="loan-term">대출 기간</label><input type="number" id="loan-term" min="1" step="1" value="30" inputmode="numeric"></div>
<div><label for="loan-unit">단위</label><select id="loan-unit"><option value="y">년</option><option value="m">개월</option></select></div>
</div>
<div class="tool-row">
<div><label for="loan-method">상환 방식</label><select id="loan-method"><option value="annuity">원리금균등</option><option value="equal">원금균등</option><option value="bullet">만기일시</option></select></div>
<div><label for="loan-grace">거치기간 (개월)</label><input type="number" id="loan-grace" min="0" step="1" value="0" inputmode="numeric"></div>
</div>
<p class="tool-error" id="loan-error" aria-live="polite"></p>
<div class="life-grid">
<div class="life-stat"><span id="loan-monthly-label">월 상환액</span><strong id="loan-monthly">-</strong></div>
<div class="life-stat"><span>거치기간 월 이자</span><strong id="loan-grace-pay">-</strong></div>
<div class="life-stat"><span>총 이자</span><strong id="loan-interest">-</strong></div>
<div class="life-stat"><span>총 상환액</span><strong id="loan-total">-</strong></div>
</div>
<details class="life-section">
<summary>월별 상환 스케줄 보기</summary>
<div class="life-table-wrap">
<table class="tool-table">
<thead><tr><th class="life-num">회차</th><th class="life-num">상환액</th><th class="life-num">원금</th><th class="life-num">이자</th><th class="life-num">잔액</th></tr></thead>
<tbody id="loan-body"></tbody>
</table>
</div>
</details>
</div>

## 사용법

대출금(만원), 연 이자율, 기간, 상환 방식을 고르면 결과가 바로 바뀝니다. **월별 상환 스케줄 보기**를 펼치면 회차마다 낸 원금·이자와 남은 잔액이 나옵니다. 입력값은 이 브라우저에만 저장됩니다.

## 상환 방식별 계산

- **원리금균등**: 매달 같은 금액(원금+이자)을 냅니다. 월 상환액은 `대출금 × r × (1+r)^n ÷ ((1+r)^n − 1)`로 구합니다. r은 연 이자율 ÷ 12, n은 상환 개월 수입니다. 초반에는 이자 비중이 크고 뒤로 갈수록 원금 비중이 커집니다. 주택담보대출에서 가장 흔한 방식입니다.
- **원금균등**: 매달 같은 원금(대출금 ÷ n)에 남은 잔액의 이자를 더해 냅니다. 첫 달 부담이 가장 크고 점점 줄어들며, 같은 조건이면 원리금균등보다 총이자가 적습니다.
- **만기일시**: 매달 이자만 내다가 마지막 달에 원금 전체를 갚습니다. 월 부담은 가장 작지만 원금이 줄지 않아 총이자가 가장 많습니다. 신용대출·전세자금대출에서 자주 씁니다.
- **거치기간**: 처음 몇 개월은 이자만 내고, 남은 기간 동안 원리금균등 또는 원금균등으로 갚습니다. 예를 들어 3년 대출에 거치 1년이면 첫 12개월은 이자만, 나머지 24개월 동안 원금을 나눠 갚습니다. 만기일시에는 거치기간이 의미가 없어 입력이 꺼집니다.

매달 이자는 `남은 잔액 × 연 이자율 ÷ 12`로 계산하고 원 단위로 반올림합니다. 반올림 때문에 생기는 몇 원 차이는 마지막 회차에서 정리합니다.

## 주의사항

- 은행은 이자를 실제 일수(연 365일 기준 일할)로 계산하는 경우가 많아서, 달마다 이자가 조금씩 다르고 이 계산 결과와 몇백~몇천 원 차이가 날 수 있습니다.
- 변동금리 대출은 금리가 바뀌면 상환액도 바뀝니다. 여기서는 전체 기간 동안 같은 금리가 유지된다고 가정합니다.
- 중도상환수수료, 인지세, 보증료 같은 부대 비용은 넣지 않았습니다.

## 자주 묻는 질문

**원리금균등과 원금균등 중 뭐가 유리한가요?**
같은 금리·기간이면 원금균등의 총이자가 더 적습니다. 대신 초반 월 상환액이 커서, 매달 낼 수 있는 금액을 기준으로 고르는 경우가 많습니다. 두 방식을 번갈아 선택해 총이자 차이를 비교해 보세요.

**1억을 연 5%, 30년 원리금균등으로 빌리면 매달 얼마인가요?**
매달 약 536,822원이고, 30년 동안 낸 이자는 약 9,326만원입니다. 위 계산기에서 같은 값을 넣어 확인할 수 있습니다.
