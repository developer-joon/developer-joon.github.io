---
title: 숫자 순서 찾기
subtitle: 흩어진 숫자를 1부터 차례로 누르는 두뇌 훈련 게임. 큰 글씨, 높은 대비
summary: 섞인 숫자를 1부터 순서대로 누르기. 3×3, 4×4, 5×5. 어르신 두뇌 훈련과 전 연령용.
description: 격자에 섞인 숫자를 1부터 순서대로 빠르게 누르는 두뇌 훈련 게임. 3×3, 4×4, 5×5 세 가지 크기, 큰 글씨와 높은 대비의 버튼, 크기별 최고 기록을 브라우저에 저장합니다.
category: game
order: 50
featured_image: 'https://picsum.photos/seed/tools-number-order/1600/900'
scripts:
  - /js/tools/number-order.js
---

<link rel="stylesheet" href="/css/tools/games.css">

<div class="tool-app game" id="no-app">
<div class="game-options" id="no-sizes" aria-label="크기"></div>
<div class="game-bar">
<div class="game-stat"><span>다음 숫자</span><strong id="no-next">1</strong></div>
<div class="game-stat"><span>시간</span><strong id="no-time">0.0초</strong></div>
<div class="game-stat"><span>잘못 누름</span><strong id="no-miss">0</strong></div>
<div class="game-stat"><span>최고 기록</span><strong id="no-best">-</strong></div>
</div>
<div class="no-board" id="no-board"></div>
<p class="game-msg" id="no-msg" aria-live="polite"></p>
<div class="tool-row"><button type="button" class="tool-btn" id="no-new">새로 섞기</button></div>
<div class="game-paused" id="no-paused" hidden><p>탭을 벗어나 일시정지했습니다.</p><button type="button" class="tool-btn">계속하기</button></div>
</div>

## 규칙

- 격자 안에 1부터 마지막 숫자까지가 뒤섞여 있습니다.
- **1, 2, 3 …** 순서대로 숫자를 누르세요. 맞게 누른 칸은 검게 바뀝니다.
- 1을 누르는 순간 시간이 시작되고, 마지막 숫자를 누르면 끝납니다.
- 순서가 틀린 숫자를 누르면 칸이 살짝 흔들리고 "잘못 누름"이 1 올라갑니다. 시간 벌점은 없습니다.
- 크기는 3×3(1~9), 4×4(1~16), 5×5(1~25) 세 가지이고, 크기마다 가장 빠른 시간이 저장됩니다.

## 누구를 위한 게임인가요

규칙이 "작은 숫자부터 누르기" 하나뿐이라 숫자를 아는 사람이면 누구나 할 수 있습니다. 특히 어르신이 휴대폰이나 태블릿으로 편하게 하실 수 있도록 화면을 이렇게 만들었습니다.

- 숫자는 굵고 크게, 흰 바탕에 검은 글씨와 두꺼운 테두리로 대비를 높였습니다.
- 버튼은 화면 폭에 맞춰 최대한 크게 커지고, 높이는 최소 56px을 유지해 손가락으로 누르기 쉽게 했습니다.
- 틀려도 감점이나 게임 오버가 없습니다. 다음에 찾을 숫자를 화면 위와 안내 문구로 계속 알려 줍니다.

처음에는 3×3으로 천천히 익히고, 익숙해지면 4×4, 5×5로 넘어가면 됩니다. 시선을 격자 전체로 옮겨 가며 숫자를 찾는 과정이라 집중력과 시각 탐색을 함께 쓰게 됩니다. 다만 이 게임은 오락용이고, 의학적인 인지 훈련이나 검사 도구가 아닙니다.

## 동작 방식

판을 시작할 때마다 1~N 숫자 배열을 Fisher-Yates 방식으로 섞어 배치합니다. 시간은 `performance.now()` 기반 스톱워치로 재고, 탭이 숨겨지면 멈췄다가 계속하기를 누르면 이어집니다. 칸은 모두 버튼이라 키보드 Tab과 Enter로도 누를 수 있습니다.

## FAQ

**기록은 어디에 남나요?**
크기별 최고 기록은 이 브라우저의 localStorage에만 저장됩니다. 서버로 보내는 정보는 없습니다.

**글씨가 더 컸으면 좋겠어요.**
브라우저 확대(휴대폰에서는 두 손가락으로 벌리기, 컴퓨터에서는 Ctrl/Cmd와 +)를 쓰면 버튼과 숫자가 함께 커집니다.
