---
title: 버그 찾기 퀴즈
subtitle: 짧은 코드에서 버그가 숨은 한 줄을 30초 안에 찍는 개발자용 퀴즈
summary: JS·Python·SQL·Shell·Go·Java 코드 조각에서 버그 있는 줄 고르기. 해설, 제한 시간, 연속 정답.
description: 짧은 코드 스니펫에서 버그가 있는 줄을 골라내는 개발자용 퀴즈. JavaScript, Python, SQL, Shell, Go, Java 문제 26개, 문제마다 해설과 30초 제한 시간, 연속 정답 기록.
category: game
order: 20
featured_image: 'https://picsum.photos/seed/tools-bug-hunt/1600/900'
scripts:
  - /js/tools/bug-hunt.js
---

<link rel="stylesheet" href="/css/tools/games.css">

<div class="tool-app game" id="bh-app">
<div class="game-bar">
<div class="game-stat"><span>점수</span><strong id="bh-score">0</strong></div>
<div class="game-stat"><span>연속 정답</span><strong id="bh-streak">0</strong></div>
<div class="game-stat"><span>남은 시간</span><strong id="bh-time">30초</strong></div>
<div class="game-stat"><span>최고 점수</span><strong id="bh-best">0</strong></div>
<div class="game-stat"><span>최고 연속</span><strong id="bh-best-streak">0</strong></div>
</div>
<div class="bh-timebar"><div id="bh-bar"></div></div>
<p class="game-msg" id="bh-msg" aria-live="polite">한 판은 10문제입니다. 코드의 의도를 읽고, 의도대로 동작하지 않게 만드는 줄을 고르세요.</p>
<div class="bh-board" id="bh-board"></div>
<p class="bh-explain" id="bh-explain" hidden></p>
<div class="tool-row">
<button type="button" class="tool-btn" id="bh-start">시작하기</button>
<button type="button" class="tool-btn" id="bh-next" hidden>다음 문제</button>
</div>
<div class="game-paused" id="bh-paused" hidden><p>탭을 벗어나 일시정지했습니다.</p><button type="button" class="tool-btn">계속하기</button></div>
</div>

## 규칙

- 한 판은 문제 은행에서 무작위로 뽑은 **10문제**입니다.
- 문제마다 코드가 원래 하려던 일(의도)이 적혀 있습니다. 그 의도대로 동작하지 않게 만드는 **한 줄**을 누르세요. 키보드 숫자 1~9로도 고를 수 있습니다.
- 문제당 제한 시간은 **30초**. 시간이 지나면 오답 처리됩니다.
- 정답이면 **10점 + 남은 초**를 얻고, 연속 정답 수가 올라갑니다. 틀리면 연속 기록이 0으로 돌아갑니다.
- 답을 고르면 정답 줄이 초록색으로 표시되고 왜 버그인지 해설이 나옵니다.

## 어떤 문제가 나오나요

JavaScript, TypeScript, Python, SQL, Shell, Go, Java, CSS 문제 26개가 들어 있습니다. 모두 이 게임을 위해 직접 만든 짧은 코드이고, 실무에서 실제로 자주 마주치는 종류의 실수를 골랐습니다.

- 반복문 경계(off-by-one), 비동기 호출에서 빠진 `await`
- 얕은 복사, 가변 기본 인자, 순회 중 컬렉션 수정
- `NULL` 비교, `WHERE`와 `HAVING`의 차이, 문자열로 이어 붙인 SQL
- 따옴표 없는 셸 변수, 실패를 확인하지 않는 `cd`
- `defer` 위치, nil 맵, `WaitGroup` 사용 순서
- `==`로 하는 문자열 비교, `box-sizing`

코드는 이해를 돕기 위해 import나 선언 일부를 생략했습니다. 생략된 부분은 정상이라고 가정하고, 화면에 보이는 줄 중에서 의도를 깨는 줄을 찾으면 됩니다.

## 기록 저장

최고 점수와 최고 연속 정답 수는 이 브라우저의 localStorage에만 저장합니다. 문제를 푸는 동안 탭을 벗어나면 제한 시간이 멈추고, 돌아와서 계속하기를 누르면 이어집니다.

## FAQ

**버그가 두 줄 이상인 것 같은데요?**
문제마다 의도를 깨는 결정적인 줄이 하나가 되도록 만들었습니다. 해설에서 왜 그 줄인지 설명합니다.

**같은 문제가 또 나와요.**
한 판 안에서는 겹치지 않지만, 판이 바뀌면 26문제 중에서 다시 뽑기 때문에 겹칠 수 있습니다.
