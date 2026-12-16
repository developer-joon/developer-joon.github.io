---
title: 사다리 타기·돌림판·랜덤 뽑기
subtitle: 내기, 순서 정하기, 경품 추첨, 팀 나누기를 한 페이지에서
summary: 사다리 타기, 가중치 돌림판, 번호·이름 랜덤 뽑기와 팀 나누기
description: 2~12명 사다리 타기, 항목별 가중치를 줄 수 있는 돌림판, 번호나 이름 중 N개 랜덤 뽑기(중복 허용 선택), 랜덤 팀 나누기를 브라우저에서 바로 합니다. 난수는 crypto.getRandomValues로 만듭니다.
category: game
order: 70
featured_image: 'https://picsum.photos/seed/tools-random-picker/1600/900'
scripts:
  - /js/tools/random-picker.js
---

<link rel="stylesheet" href="/css/tools/life.css">

<div class="tool-app" id="rp-app">
<div class="life-tabs" role="tablist" aria-label="랜덤 도구 종류">
<button type="button" role="tab" data-panel="rp-p-ladder">사다리 타기</button>
<button type="button" role="tab" data-panel="rp-p-wheel">돌림판</button>
<button type="button" role="tab" data-panel="rp-p-draw">랜덤 뽑기·팀 나누기</button>
</div>
<section class="life-panel" id="rp-p-ladder" role="tabpanel" aria-label="사다리 타기">
<div class="tool-row"><label class="life-inline" for="rp-l-count">인원 <select id="rp-l-count"></select></label><label class="life-inline"><input type="checkbox" id="rp-l-hide" checked> 결과 가리기</label></div>
<p><strong>참가자</strong></p>
<div class="rp-list" id="rp-l-names"></div>
<p><strong>결과</strong></p>
<div class="rp-list" id="rp-l-results"></div>
<div class="tool-row"><button type="button" class="tool-btn" id="rp-l-build">사다리 만들기</button><button type="button" class="tool-btn tool-btn--ghost" id="rp-l-all" disabled>전체 결과 보기</button></div>
<canvas class="rp-canvas" id="rp-l-canvas" width="640" height="320" role="img" aria-label="사다리 그림. 결과는 아래 목록에도 표시됩니다."></canvas>
<p class="tool-muted">참가자 이름을 누르면 그 사람의 길을 따라갑니다.</p>
<div class="tool-row" id="rp-l-picks"></div>
<ul id="rp-l-out" aria-live="polite"></ul>
</section>
<section class="life-panel" id="rp-p-wheel" role="tabpanel" aria-label="돌림판" hidden>
<p class="tool-muted">항목 이름과 가중치를 정하세요. 가중치가 2인 항목은 1인 항목보다 두 배 넓고, 걸릴 확률도 두 배입니다.</p>
<div class="rp-items" id="rp-w-items"></div>
<div class="tool-row"><button type="button" class="tool-btn tool-btn--ghost" id="rp-w-add">항목 추가</button><button type="button" class="tool-btn" id="rp-w-spin">돌리기</button></div>
<canvas class="rp-canvas" id="rp-w-canvas" width="640" height="360" role="img" aria-label="돌림판 그림. 결과는 아래에 글자로 표시됩니다."></canvas>
<p class="rp-result" id="rp-w-result" aria-live="polite"></p>
</section>
<section class="life-panel" id="rp-p-draw" role="tabpanel" aria-label="랜덤 뽑기와 팀 나누기" hidden>
<div class="tool-row">
<div><label for="rp-d-mode">뽑을 대상</label><select id="rp-d-mode"><option value="numbers">번호 (1 ~ N)</option><option value="names">이름 목록</option></select></div>
<div id="rp-d-max-wrap"><label for="rp-d-max">N (마지막 번호)</label><input type="number" id="rp-d-max" min="1" max="100000" value="45"></div>
</div>
<div id="rp-d-names-wrap">
<label for="rp-d-names">이름 목록 (줄바꿈 또는 쉼표로 구분)</label>
<textarea id="rp-d-names" placeholder="김민수&#10;이서연&#10;박지훈&#10;최유진"></textarea>
</div>
<div class="tool-row">
<label class="life-inline" for="rp-d-k">뽑을 개수 <input type="number" id="rp-d-k" min="1" max="1000" value="6"></label>
<label class="life-inline"><input type="checkbox" id="rp-d-dup"> 중복 허용</label>
<button type="button" class="tool-btn" id="rp-d-go">뽑기</button>
</div>
<div class="rp-chips" id="rp-d-out" aria-live="polite"></div>
<fieldset>
<legend>팀 나누기 (이름 목록 사용)</legend>
<div class="tool-row">
<label class="life-inline" for="rp-d-teams">팀 수 <input type="number" id="rp-d-teams" min="2" max="50" value="2"></label>
<button type="button" class="tool-btn" id="rp-d-team-go">팀 나누기</button>
</div>
<div class="rp-teams" id="rp-d-team-out" aria-live="polite"></div>
</fieldset>
<p class="tool-error" id="rp-d-error" aria-live="polite"></p>
</section>
</div>

## 사용법

**사다리 타기**: 인원(2~12명)을 고르고 참가자와 결과를 적은 뒤 **사다리 만들기**를 누릅니다. 참가자 이름 버튼을 누르면 그 사람의 길이 색깔 선으로 그려지고, **전체 결과 보기**를 누르면 모두의 길을 차례로 보여 줍니다. 결과는 사다리를 만들 때마다 무작위로 섞여 아래 칸에 놓이고, "결과 가리기"를 켜 두면 길이 도착하기 전까지 `?`로 가려집니다.

**돌림판**: 항목을 추가하거나 지우고, 항목마다 가중치를 정한 뒤 **돌리기**를 누릅니다. 바늘은 맨 위에 있고, 멈춘 칸이 결과로 아래에 글자로도 표시됩니다.

**랜덤 뽑기**: 1부터 N까지의 번호나 이름 목록에서 원하는 개수만큼 뽑습니다. "중복 허용"을 끄면 같은 대상이 두 번 나오지 않습니다(예: N = 45, 6개). **팀 나누기**는 이름 목록을 섞은 뒤 한 명씩 돌아가며 팀에 넣어서, 팀 인원 차이가 최대 1명이 되게 나눕니다.

마지막으로 입력한 참가자·결과·돌림판 항목·이름 목록은 이 브라우저에 저장되어 다음에 열면 그대로 남아 있습니다.

## 랜덤은 어떻게 만드나요

모든 난수는 브라우저의 `crypto.getRandomValues`(암호학적으로 안전한 난수 생성기)로 만듭니다. `Math.random`은 쓰지 않습니다.

- 0~N-1 정수를 고를 때 단순히 나머지 연산을 하면 앞쪽 숫자가 조금 더 잘 나오는 편향이 생겨서, 범위를 벗어난 값은 버리고 다시 뽑는 방식(rejection sampling)을 씁니다.
- 섞기는 Fisher–Yates 셔플, 중복 없는 뽑기는 필요한 개수만큼만 섞는 부분 셔플입니다.
- 돌림판은 먼저 가중치 비율대로 결과를 뽑고, 그 칸 안의 임의 위치에 바늘이 멈추도록 회전 각도를 계산한 다음 애니메이션을 재생합니다. 애니메이션은 이미 정해진 결과를 보여 주는 연출입니다.
- 사다리는 줄마다 가로선을 무작위로 놓되, 한 줄에서 가로선이 이어 붙지 않게 하고 모든 세로줄 사이에 가로선이 하나 이상 생길 때까지 다시 만듭니다.
- 사다리 모양만으로는 결과 배치마다 확률이 조금씩 다릅니다. 그래서 사다리를 만들 때마다 적어 둔 결과를 Fisher–Yates 셔플로 무작위로 섞어 아래 칸에 배치합니다. 균등하게 섞은 배치를 어떤 사다리와 합쳐도 결과는 균등하므로, 참가자 누구나 각 결과를 정확히 1/인원 확률로 받습니다. 3명·5명·12명 사다리를 각각 3만 번 만들어 확인했을 때도 참가자별 결과 비율이 1/인원에 가깝게 나왔습니다.

## 주의사항

- 결과를 아래 칸에 섞어 배치하기 때문에 결과 칸 순서는 입력한 순서와 다릅니다. "결과 가리기"를 끄면 섞인 결과가 처음부터 보입니다.
- 기기 설정에서 "동작 줄이기(prefers-reduced-motion)"를 켜 두었다면 사다리 길과 돌림판 회전 애니메이션 없이 결과를 바로 보여 줍니다.
- 결과는 서버에 기록되지 않으므로, 공식 추첨이라면 화면을 녹화하거나 여러 사람 앞에서 진행하세요.

## 자주 묻는 질문

**로또 번호 뽑기로 써도 되나요?**
번호 모드에서 N = 45, 뽑을 개수 6, 중복 허용 끔으로 두면 1~45 중 서로 다른 6개를 뽑습니다. 당첨 확률을 바꿔 주는 기능은 없습니다.

**돌림판 가중치는 어떻게 정하나요?**
가중치는 비율입니다. 세 항목의 가중치가 1, 1, 2이면 확률은 25%, 25%, 50%입니다. 0으로 두면 돌림판에서 빠집니다.
