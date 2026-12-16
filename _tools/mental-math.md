---
title: 암산 챌린지
subtitle: 60초 동안 사칙연산 문제를 몇 개나 맞힐 수 있을까
summary: 60초 사칙연산 암산. 초등 저학년·초등 고학년·성인 세 단계, 단계별 최고 점수.
description: 60초 동안 덧셈, 뺄셈, 곱셈, 나눗셈 문제를 최대한 많이 푸는 암산 게임. 초등 저학년, 초등 고학년, 성인 세 단계로 어린이부터 어른까지 함께 할 수 있고 최고 점수를 브라우저에 저장합니다.
category: game
order: 60
featured_image: 'https://picsum.photos/seed/tools-mental-math/1600/900'
scripts:
  - /js/tools/mental-math.js
---

<link rel="stylesheet" href="/css/tools/games.css">

<div class="tool-app game" id="mm-app">
<div class="game-options" id="mm-levels" aria-label="단계"></div>
<div class="game-bar">
<div class="game-stat"><span>남은 시간</span><strong id="mm-time">60초</strong></div>
<div class="game-stat"><span>정답</span><strong id="mm-correct">0</strong></div>
<div class="game-stat"><span>오답</span><strong id="mm-wrong">0</strong></div>
<div class="game-stat"><span>최고 점수</span><strong id="mm-best">0</strong></div>
</div>
<p class="mm-problem" id="mm-problem" aria-live="polite">준비되면 시작!</p>
<input type="text" class="mm-input" id="mm-input" inputmode="numeric" pattern="[0-9]*" autocomplete="off" aria-label="답 입력">
<p class="game-msg" id="mm-msg" aria-live="polite"></p>
<div class="tool-row">
<button type="button" class="tool-btn" id="mm-start">시작하기</button>
<button type="button" class="tool-btn tool-btn--ghost" id="mm-skip">건너뛰기</button>
</div>
<div class="game-paused" id="mm-paused" hidden><p>탭을 벗어나 일시정지했습니다.</p><button type="button" class="tool-btn">계속하기</button></div>
</div>

## 규칙

- 단계를 고르고 **시작하기**를 누르면 60초가 흐릅니다.
- 답을 입력하면 **맞는 순간 자동으로** 다음 문제로 넘어갑니다. Enter를 누를 필요가 없습니다.
- 틀린 답에서 Enter를 누르거나 **건너뛰기**를 누르면 오답 1개로 세고, 정답을 보여 준 뒤 다음 문제로 넘어갑니다.
- 점수는 60초 동안 맞힌 문제 수입니다. 단계마다 최고 점수가 따로 저장됩니다.
- 답은 항상 0 이상의 정수입니다. 나눗셈은 모두 나누어떨어지게 나옵니다.

## 단계별 문제 범위

| 단계 | 연산 | 범위 |
| --- | --- | --- |
| 초등 저학년 | 덧셈, 뺄셈 | 덧셈은 1~10끼리, 뺄셈은 20 이하에서 10 이하 빼기 (답이 음수가 되지 않음) |
| 초등 고학년 | 사칙연산 | 두 자리 덧셈·뺄셈, 구구단 범위 곱셈과 나눗셈 |
| 성인 | 사칙연산 | 세 자리 덧셈·뺄셈, 두 자리 × 한 자리 곱셈, 나머지 없는 나눗셈 (나누는 수 3~12) |

문제는 단계 규칙 안에서 매번 무작위로 만듭니다. 그래서 같은 단계를 다시 해도 문제 순서는 매번 다릅니다.

## 함께 하는 법

같은 화면에서 아이는 초등 단계, 어른은 성인 단계를 골라 각자 점수를 겨뤄 보면 난이도 차이 없이 비슷한 긴장감으로 할 수 있습니다. 휴대폰에서는 숫자 키패드가 바로 뜨도록 입력칸을 숫자 모드로 설정해 두었습니다.

## 이렇게 만들었습니다

외부 라이브러리 없이 바닐라 JavaScript로 만들었습니다. 문제 생성은 단계별 범위 안에서 두 수를 뽑고, 뺄셈은 큰 수에서 작은 수를 빼도록, 나눗셈은 몫과 나누는 수를 먼저 정해 곱한 값을 나뉘는 수로 쓰는 방식이라 항상 나누어떨어집니다. 시간은 `performance.now()` 기반 타이머로 재고, 탭이 숨겨지면 멈춥니다.

## FAQ

**기록은 어디에 저장되나요?**
단계별 최고 점수는 이 브라우저의 localStorage에만 저장됩니다. 서버로 보내는 정보는 없습니다.

**음수나 소수 답은 나오나요?**
나오지 않습니다. 입력칸도 숫자만 받습니다.
