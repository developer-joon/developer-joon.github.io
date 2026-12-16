---
title: 계산기
subtitle: 공학 계산기, 메모리·계산 기록, 환율 계산을 한 페이지에서
summary: 괄호·삼각함수·로그를 지원하는 공학 계산기와 기록, 원화 환율 계산기
description: 괄호, 삼각함수, 로그, 거듭제곱, 팩토리얼을 지원하는 온라인 공학 계산기. 메모리와 계산 기록은 브라우저에 저장되고, 원화·달러·엔화 등 주요 통화 환율 계산도 함께 쓸 수 있다.
category: calc
order: 10
featured_image: 'https://picsum.photos/seed/tools-calculator/1600/900'
scripts:
  - /js/tools/calculator.js
---

<link rel="stylesheet" href="/css/tools/calculator.css">

<div class="tool-app calc" id="calc" markdown="0">
<div class="calc-tabs" role="tablist" aria-label="계산기 모드">
<button type="button" role="tab" id="calc-tab-calc" data-tab="calc" aria-selected="true" aria-controls="calc-panel-calc">계산기</button>
<button type="button" role="tab" id="calc-tab-history" data-tab="history" aria-selected="false" aria-controls="calc-panel-history" tabindex="-1">메모리·기록</button>
<button type="button" role="tab" id="calc-tab-fx" data-tab="fx" aria-selected="false" aria-controls="calc-panel-fx" tabindex="-1">환율</button>
</div>
<section id="calc-panel-calc" role="tabpanel" aria-labelledby="calc-tab-calc">
<div class="calc-top">
<label class="calc-mode"><input type="checkbox" id="calc-mode"> 공학 모드</label>
<span class="calc-mem" id="calc-mem" aria-label="메모리 값"></span>
</div>
<div class="calc-display" aria-live="polite">
<div class="calc-expr" id="calc-expr">0</div>
<div class="calc-preview" id="calc-preview">&nbsp;</div>
</div>
<div class="calc-pads">
<div class="calc-grid calc-grid--sci">
<button type="button" data-key="angle" class="calc-key--fn" title="각도 단위 전환">DEG</button>
<button type="button" data-key="inv" class="calc-key--fn" aria-pressed="false" title="역삼각함수">INV</button>
<button type="button" data-key="(">(</button>
<button type="button" data-key=")">)</button>
<button type="button" data-key="sin" data-trig="sin">sin</button>
<button type="button" data-key="cos" data-trig="cos">cos</button>
<button type="button" data-key="tan" data-trig="tan">tan</button>
<button type="button" data-key="recip" title="역수">1/x</button>
<button type="button" data-key="ln(">ln</button>
<button type="button" data-key="log(">log</button>
<button type="button" data-key="√(" title="제곱근">√</button>
<button type="button" data-key="^2" title="제곱">x²</button>
<button type="button" data-key="^" title="거듭제곱">xʸ</button>
<button type="button" data-key="!" title="팩토리얼">n!</button>
<button type="button" data-key="π">π</button>
<button type="button" data-key="e">e</button>
</div>
<div class="calc-grid calc-grid--basic">
<button type="button" data-key="mc" class="calc-key--mem" title="메모리 지우기">MC</button>
<button type="button" data-key="mr" class="calc-key--mem" title="메모리 불러오기">MR</button>
<button type="button" data-key="m+" class="calc-key--mem" title="현재 값을 메모리에 더하기">M+</button>
<button type="button" data-key="m-" class="calc-key--mem" title="현재 값을 메모리에서 빼기">M−</button>
<button type="button" data-key="ac" class="calc-key--fn">AC</button>
<button type="button" data-key="back" class="calc-key--fn" aria-label="한 글자 지우기">⌫</button>
<button type="button" data-key="%" class="calc-key--fn">%</button>
<button type="button" data-key="÷" class="calc-key--op">÷</button>
<button type="button" data-key="7">7</button>
<button type="button" data-key="8">8</button>
<button type="button" data-key="9">9</button>
<button type="button" data-key="×" class="calc-key--op">×</button>
<button type="button" data-key="4">4</button>
<button type="button" data-key="5">5</button>
<button type="button" data-key="6">6</button>
<button type="button" data-key="−" class="calc-key--op">−</button>
<button type="button" data-key="1">1</button>
<button type="button" data-key="2">2</button>
<button type="button" data-key="3">3</button>
<button type="button" data-key="+" class="calc-key--op">+</button>
<button type="button" data-key="sign" title="부호 바꾸기">±</button>
<button type="button" data-key="0">0</button>
<button type="button" data-key=".">.</button>
<button type="button" data-key="=" class="calc-key--eq">=</button>
</div>
</div>
<p class="tool-muted">키보드로도 입력할 수 있습니다. 숫자·<code>+ - * / ^ ( ) % !</code>, Enter는 계산, Backspace는 지우기, Esc는 전체 지우기, <code>p</code>는 π입니다.</p>
</section>
<section id="calc-panel-history" role="tabpanel" aria-labelledby="calc-tab-history" hidden>
<h3 class="calc-h">메모리</h3>
<p>저장된 값: <strong id="calc-mem-value">0</strong></p>
<p class="tool-muted">계산기 탭의 M+ / M− / MR / MC 버튼으로 다룹니다. 값은 이 브라우저에만 저장됩니다.</p>
<div class="calc-history-head">
<h3 class="calc-h">계산 기록 (최근 50개)</h3>
<button type="button" class="tool-btn tool-btn--ghost" id="calc-history-clear">기록 지우기</button>
</div>
<p class="tool-muted">항목을 누르면 결과값이 계산기에 입력됩니다.</p>
<ol class="calc-history" id="calc-history"></ol>
</section>
<section id="calc-panel-fx" role="tabpanel" aria-labelledby="calc-tab-fx" hidden>
<label for="fx-amount">금액</label>
<input type="text" id="fx-amount" inputmode="decimal" value="1" autocomplete="off">
<div class="calc-fx-pair">
<div>
<label for="fx-from">보유 통화</label>
<select id="fx-from"></select>
</div>
<button type="button" class="tool-btn tool-btn--ghost" id="fx-swap" aria-label="통화 바꾸기">⇄</button>
<div>
<label for="fx-to">바꿀 통화</label>
<select id="fx-to"></select>
</div>
</div>
<div class="calc-fx-result" id="fx-result" aria-live="polite">—</div>
<div class="calc-fx-sub" id="fx-sub"></div>
<p class="tool-muted">기준 시각: <span id="fx-updated">—</span> · 출처: <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">Rates By Exchange Rate API</a></p>
<p id="fx-status" class="tool-muted"></p>
<h3 class="calc-h">원화 기준 주요 통화</h3>
<table class="tool-table">
<thead><tr><th>통화</th><th>단위</th><th>원화</th></tr></thead>
<tbody id="fx-table"></tbody>
</table>
<p class="tool-muted">참고용 시장 중간값입니다. 은행·환전소가 고시하는 매매기준율이나 현찰·송금 환율과 다릅니다.</p>
</section>
</div>

## 사용법

- **계산기 탭**: 버튼이나 키보드로 수식을 입력하면 아래 줄에 미리 계산된 값이 보이고, `=`(또는 Enter)를 누르면 결과가 확정되어 계산 기록에 남습니다. `공학 모드`를 켜면 괄호, 삼각함수, 로그, 거듭제곱 같은 키가 나타납니다.
- 결과가 나온 뒤 숫자를 누르면 새 계산을 시작하고, 연산자를 누르면 그 결과에 이어서 계산합니다.
- 닫는 괄호를 빠뜨리면 수식 끝에서 자동으로 닫습니다. `1÷(4` 는 `1÷(4)` 와 같습니다.
- `2π`, `3(4+1)`, `2sin(30)` 처럼 숫자 뒤에 상수·괄호·함수가 바로 오면 곱셈으로 처리합니다.
- **메모리·기록 탭**: M+는 현재 수식의 값을 메모리에 더하고, M−는 빼고, MR은 메모리 값을 수식에 넣고, MC는 메모리를 0으로 지웁니다. 계산 기록은 최근 50개까지 남고, 항목을 누르면 결과를 다시 쓸 수 있습니다.
- **환율 탭**: 금액과 두 통화를 고르면 바로 환산합니다. ⇄ 버튼으로 두 통화를 맞바꿀 수 있습니다.

## 계산 우선순위

높은 것부터 순서대로 계산합니다.

1. 괄호 `( )`
2. 함수(`sin`, `log`, `√` 등)와 후위 연산 `n!`, `%`
3. 거듭제곱 `^` — 오른쪽부터 묶습니다. `2^3^2` = 2^9 = 512
4. 부호 `−` — 거듭제곱보다 낮습니다. `−2^2` = −4, `(−2)^2` = 4
5. 곱셈·나눗셈 `× ÷` — 왼쪽부터 계산합니다. `8÷2÷2` = 2
6. 덧셈·뺄셈 `+ −`

`%` 는 앞의 값을 100으로 나눕니다. `200×10%` = 20 이고, `50+10%` 는 50.1 입니다. 일부 휴대폰 계산기처럼 "50의 10%를 더하기"(55)로 해석하지 않으니, 그런 계산은 `50×(1+10%)` 처럼 입력하세요.

## 공학 함수 설명

| 키 | 의미 | 예 |
| --- | --- | --- |
| DEG / RAD | 삼각함수 각도 단위. DEG는 도(°), RAD는 라디안 | DEG에서 `sin(30)` = 0.5 |
| INV | sin·cos·tan을 역함수(sin⁻¹ 등)로 바꿈. 결과는 현재 각도 단위 | DEG에서 `asin(1)` = 90 |
| ln / log | 자연로그(밑 e) / 상용로그(밑 10) | `log(1000)` = 3 |
| √ | 제곱근 | `√(16)` = 4 |
| x² / xʸ | 제곱 / 거듭제곱 | `2^10` = 1024 |
| n! | 팩토리얼. 0 이상 170 이하의 정수만 | `5!` = 120 |
| 1/x | 지금까지 입력한 수식 전체의 역수 | `4` → `1÷(4)` = 0.25 |
| π, e | 원주율, 자연상수 | `2π` = 6.28318530718 |

결과는 유효숫자 12자리에서 반올림해 보여 줍니다. 컴퓨터의 부동소수점 계산에서는 `0.1+0.2` 가 0.30000000000000004 로 나오는데, 이런 오차가 화면에 드러나지 않도록 하기 위해서입니다. 아주 크거나 작은 값은 `1.15292150461e+18` 같은 지수 표기로 보여 줍니다. 0으로 나누기, 음수의 제곱근·로그, tan(90°)처럼 값이 정의되지 않는 계산은 오류 메시지를 띄웁니다.

## 환율 데이터 출처와 갱신 주기

- 환율은 [ExchangeRate-API](https://www.exchangerate-api.com)의 무료 공개 엔드포인트(`open.er-api.com`)에서 미국 달러 기준 환율을 받아 두 통화의 비율로 계산합니다. 원본 데이터는 하루에 한 번 갱신되며, 화면의 **기준 시각**이 그 데이터의 갱신 시각입니다.
- 받아 온 환율은 이 브라우저에 저장해 두고 6시간이 지나면 다시 받아옵니다. 인터넷에 연결되지 않으면 저장된 이전 환율로 계산하고 안내 문구를 띄웁니다.
- 국내에서는 엔화를 100엔 단위로 말하는 경우가 많아서, 엔화(JPY)·베트남 동(VND)·인도네시아 루피아(IDR)는 100단위 환율을 함께 보여 줍니다.
- **참고용입니다.** 이 값은 시장 중간값에 가까운 참고 환율이고, 은행이 고시하는 매매기준율, 살 때·팔 때 현찰 환율, 송금 환율과 다릅니다. 실제 환전·송금 금액은 이용하는 은행이나 환전소에서 확인하세요.

## 자주 묻는 질문

**계산 내용이 서버로 전송되나요?**
아니요. 계산은 모두 브라우저 안에서 처리됩니다. 메모리와 계산 기록은 이 브라우저의 로컬 저장소(localStorage)에만 남고, 외부로 나가는 요청은 환율 탭에서 환율 데이터를 받아올 때뿐입니다.

**기록이 사라졌어요.**
브라우저의 사이트 데이터를 지우거나 시크릿(사생활 보호) 창을 닫으면 기록과 메모리도 함께 지워집니다. 다른 브라우저나 기기와는 공유되지 않습니다.

**은행 앱의 환율과 숫자가 다른데요?**
은행은 기준 환율에 환전 수수료(스프레드)를 더하거나 빼서 고시하고, 고시 시각도 다릅니다. 이 페이지의 환율은 하루 한 번 갱신되는 참고 값이라 차이가 나는 것이 정상입니다.

**삼각함수 값이 이상하게 나와요.**
각도 단위를 확인하세요. DEG에서 `sin(90)` 은 1이지만 RAD에서는 90라디안의 사인값(약 0.894)입니다. 공학 모드의 DEG/RAD 버튼으로 전환할 수 있고, 선택한 단위는 저장됩니다.
