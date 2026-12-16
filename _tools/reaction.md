---
title: 반응속도 테스트
subtitle: 화면이 초록색으로 바뀌는 순간 누르기. 5번 재서 평균을 냅니다
summary: 색이 바뀌는 순간 클릭·탭·스페이스. 5라운드 평균 반응속도(ms)와 최고 기록.
description: 화면 색이 바뀌는 순간 누르는 반응속도 테스트. 5라운드 평균을 밀리초로 보여 주고, 너무 일찍 누르면 반칙 처리합니다. 마우스, 터치, 키보드 모두 지원하고 기록은 브라우저에만 저장됩니다.
category: game
order: 30
featured_image: 'https://picsum.photos/seed/tools-reaction/1600/900'
scripts:
  - /js/tools/reaction.js
---

<link rel="stylesheet" href="/css/tools/games.css">

<div class="tool-app game" id="rx-app">
<div class="game-bar">
<div class="game-stat"><span>라운드</span><strong id="rx-round">1 / 5</strong></div>
<div class="game-stat"><span>방금 기록</span><strong id="rx-last">-</strong></div>
<div class="game-stat"><span>반칙</span><strong id="rx-faults">0</strong></div>
<div class="game-stat"><span>최고 평균</span><strong id="rx-best">-</strong></div>
</div>
<div class="rx-pad rx-pad--idle" id="rx-pad" role="button" tabindex="0" aria-live="assertive"><strong id="rx-title">눌러서 시작</strong><span id="rx-sub">클릭, 탭, 또는 스페이스바</span></div>
<div class="game-records" id="rx-records"></div>
</div>

## 규칙

1. 회색 판을 누르면 시작합니다. 판이 **빨간색(기다리세요)** 으로 바뀝니다.
2. 1.5~4.5초 사이 무작위 시점에 **초록색(지금!)** 으로 바뀌면 최대한 빨리 누르세요.
3. 바뀌기 전에 누르면 **반칙**입니다. 그 라운드는 기록되지 않고 다시 합니다.
4. 정상 기록 5개가 모이면 평균을 보여 줍니다. 가장 낮은 평균이 최고 기록으로 저장됩니다.

마우스 클릭, 화면 터치, 스페이스바·Enter 모두 됩니다. 판에 키보드 포커스가 있어야 키 입력을 받으니, 키보드로 할 때는 Tab으로 판을 먼저 선택하세요.

## 측정 방식

초록색으로 바꾸는 시점에 `performance.now()`로 시각을 기록하고, 누른 순간의 시각과의 차이를 밀리초로 계산합니다. 클릭 이벤트 대신 `pointerdown`을 써서, 손을 떼는 시간까지 기록에 섞이지 않게 했습니다.

다만 이 값은 순수한 신경 반응 시간이 아닙니다. 모니터 주사율(60Hz라면 화면 갱신 간격만 약 16.7ms), 입력 장치 지연, 브라우저 처리 시간이 모두 들어갑니다. 같은 사람이라도 기기와 브라우저가 바뀌면 숫자가 달라지니, **같은 환경에서 내 기록끼리 비교**하는 용도로 보세요.

## 누구를 위한 게임인가요

나이와 상관없이 할 수 있게 규칙을 한 가지로 줄였습니다. 아이와 어른이 번갈아 가며 기록을 겨뤄 보거나, 잠깐 집중을 환기하는 데 쓰기 좋습니다. 색만으로 구분하지 않도록 판에 "기다리세요", "지금!" 글자를 함께 표시합니다.

## FAQ

**탭을 바꾸면 어떻게 되나요?**
대기 중이거나 초록색일 때 탭을 벗어나면 그 라운드를 취소합니다. 돌아와서 판을 누르면 다시 시작합니다.

**기록은 어디에 남나요?**
최고 평균과 최근 5회 평균은 이 브라우저의 localStorage에만 저장되고, 서버로 보내지 않습니다.
