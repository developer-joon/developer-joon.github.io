---
title: 카드 짝 맞추기
subtitle: 뒤집힌 그림 카드를 기억해서 같은 짝을 찾는 가족용 기억력 게임
summary: 과일·동물 그림 카드 짝 맞추기. 쉬움 4×3, 보통 4×4, 어려움 6×5. 횟수와 시간 기록.
description: 뒤집힌 이모지 카드 두 장씩 열어 같은 그림을 찾는 기억력 게임. 쉬움 4×3, 보통 4×4, 어려움 6×5 세 단계, 뒤집은 횟수와 걸린 시간, 난이도별 최고 기록 저장.
category: game
order: 40
featured_image: 'https://picsum.photos/seed/tools-memory-cards/1600/900'
scripts:
  - /js/tools/memory-cards.js
---

<link rel="stylesheet" href="/css/tools/games.css">

<div class="tool-app game" id="mc-app">
<div class="game-options" id="mc-levels" aria-label="난이도"></div>
<div class="game-bar">
<div class="game-stat"><span>시도</span><strong id="mc-moves">0</strong></div>
<div class="game-stat"><span>시간</span><strong id="mc-time">0.0초</strong></div>
<div class="game-stat"><span>찾은 짝</span><strong id="mc-pairs">0 / 6</strong></div>
<div class="game-stat"><span>최고 기록</span><strong id="mc-best">-</strong></div>
</div>
<div class="mc-board" id="mc-board"></div>
<p class="game-msg" id="mc-msg" aria-live="polite"></p>
<div class="tool-row"><button type="button" class="tool-btn" id="mc-new">새 게임</button></div>
<div class="game-paused" id="mc-paused" hidden><p>탭을 벗어나 일시정지했습니다.</p><button type="button" class="tool-btn">계속하기</button></div>
</div>

## 규칙

- 카드를 한 장씩, 두 장 뒤집습니다. 그림이 같으면 짝으로 남고, 다르면 잠시 뒤 다시 덮입니다.
- 두 장을 뒤집을 때마다 **시도** 횟수가 1씩 올라갑니다.
- 모든 짝을 찾으면 끝. 첫 카드를 뒤집는 순간부터 시간이 흐릅니다.
- 난이도는 세 가지입니다.
  - **쉬움 4×3**: 6쌍, 처음 하는 아이에게 알맞습니다.
  - **보통 4×4**: 8쌍.
  - **어려움 6×5**: 15쌍, 어른도 꽤 집중해야 합니다.
- 난이도마다 가장 빠른 시간이 최고 기록으로 남습니다. 시간이 같으면 시도 횟수가 적은 쪽이 기록입니다.

## 이렇게 만들었습니다

카드 그림은 과일, 동물, 탈것 같은 이모지 24개 중에서 판마다 무작위로 골라, 두 장씩 복사한 뒤 Fisher-Yates 방식으로 섞습니다. 그래서 같은 난이도라도 판마다 그림과 위치가 바뀝니다. 이모지 모양은 운영체제마다 조금씩 다르게 보일 수 있습니다.

카드는 모두 `<button>`이라 마우스와 터치뿐 아니라 키보드 Tab과 Enter로도 뒤집을 수 있고, 화면 읽기 프로그램에는 몇 번째 카드인지와 열린 그림이 읽힙니다. 운영체제에서 "동작 줄이기"를 켜 두면 카드가 커지는 애니메이션을 끕니다.

## 아이와 함께 할 때

어려움 단계는 6열이라 휴대폰에서는 카드가 작아집니다. 어린아이와 할 때는 쉬움이나 보통으로 시작하고, 태블릿이나 큰 화면을 쓰는 편이 편합니다. 시간보다 시도 횟수를 줄이는 것을 목표로 삼으면 서두르지 않고 기억하는 연습이 됩니다.

## FAQ

**기록은 어디에 저장되나요?**
난이도별 최고 기록은 이 브라우저의 localStorage에만 저장됩니다. 다른 기기와 공유되지 않습니다.

**중간에 다른 앱을 보고 오면요?**
탭이 숨겨지면 시간이 멈추고, 계속하기를 누르면 이어집니다.
