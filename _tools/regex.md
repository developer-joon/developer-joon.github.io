---
title: 정규식 테스터
subtitle: JavaScript 정규식 매치 하이라이트와 그룹 표
summary: 정규식을 실시간으로 테스트하고 매치와 캡처 그룹을 표로 확인
description: JavaScript 정규식을 입력하면 테스트 문자열에서 매치된 부분을 하이라이트하고 캡처 그룹과 이름 있는 그룹을 표로 보여 줍니다. 백트래킹이 폭발하는 패턴은 1초 후 자동으로 중단합니다.
category: dev
order: 80
featured_image: 'https://picsum.photos/seed/tools-regex/1600/900'
scripts:
  - /js/tools/regex.js
---

<link rel="stylesheet" href="/css/tools/dev-common.css">
<link rel="stylesheet" href="/css/tools/regex.css">

<div class="tool-app">
<label for="re-pattern">정규식</label>
<div class="re-pattern-row"><span>/</span><input type="text" id="re-pattern" autocomplete="off" autocapitalize="off" spellcheck="false"><span>/</span></div>
<div class="tool-row">
<label class="tool-check"><input type="checkbox" class="re-flag" value="g"> g 전체</label>
<label class="tool-check"><input type="checkbox" class="re-flag" value="i"> i 대소문자 무시</label>
<label class="tool-check"><input type="checkbox" class="re-flag" value="m"> m 여러 줄</label>
<label class="tool-check"><input type="checkbox" class="re-flag" value="s"> s 점이 줄바꿈 포함</label>
<label class="tool-check"><input type="checkbox" class="re-flag" value="u"> u 유니코드</label>
<label class="tool-check"><input type="checkbox" class="re-flag" value="y"> y 고정 위치</label>
</div>
<label for="re-text">테스트 문자열</label>
<textarea id="re-text" rows="6" spellcheck="false"></textarea>
<p id="re-status" class="tool-muted" aria-live="polite"></p>
<div class="re-preview" id="re-preview"></div>
<div class="tool-table-wrap"><table class="tool-table" id="re-matches"></table></div>
</div>

## 사용법

1. 슬래시 사이에 정규식 본문을 입력합니다. `/`로 감쌀 필요는 없습니다.
2. 플래그를 고릅니다. `g`를 끄면 첫 번째 매치만 찾습니다.
3. 테스트 문자열을 입력하면 매치된 부분이 노란색으로 표시되고, 아래 표에 각 매치의 위치(0부터 시작하는 문자 인덱스), 캡처 그룹, `(?<name>…)` 이름 있는 그룹 값이 나옵니다. 빈 문자열에 매치되면 주황색 세로선으로 표시합니다.

패턴, 플래그, 테스트 문자열(앞 5,000자)은 다음에 다시 열 때를 위해 이 브라우저의 로컬 저장소에 저장합니다.

## 동작 방식

브라우저의 JavaScript 정규식 엔진(`RegExp`)을 그대로 씁니다. 그래서 결과는 Chrome, Firefox, Safari의 JavaScript 코드에서 쓸 때와 같습니다. PCRE(PHP), Python `re`, Java와는 문법과 동작이 조금씩 다를 수 있습니다.

`(a+)+$` 같은 패턴은 특정 입력에서 백트래킹 횟수가 기하급수적으로 늘어나 페이지가 멈출 수 있습니다(ReDoS). 이를 막으려고 정규식은 Web Worker라는 별도 스레드에서 실행하고, 1초 안에 끝나지 않으면 워커를 강제로 종료합니다. 매치가 1,000개를 넘으면 그 뒤는 찾지 않습니다.

## 주의사항

- 위치 인덱스는 UTF-16 코드 유닛 기준입니다. 이모지 같은 일부 문자는 2칸으로 계산됩니다.
- 1초 제한에 걸린 패턴은 실제 서비스에서도 위험할 수 있습니다. 중첩된 수량자를 풀거나 입력 길이를 제한하는 쪽으로 고치는 것이 좋습니다.
- 입력한 내용은 서버로 전송되지 않습니다.

## 자주 묻는 질문

**lookbehind `(?<=…)`도 되나요?**
최신 Chrome, Firefox, Safari는 모두 지원합니다. 지원 여부는 이 페이지를 연 브라우저에 따라 달라집니다.

**`y` 플래그는 언제 쓰나요?**
고정(sticky) 모드는 `lastIndex` 위치에서만 매치를 시도합니다. 문자열 맨 앞부터 연속으로 이어지는 토큰만 찾으므로, 중간에 매치되지 않는 문자가 나오면 거기서 멈춥니다. 간단한 토크나이저를 만들 때 씁니다.
