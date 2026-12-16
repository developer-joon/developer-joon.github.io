---
title: 텍스트 비교 (Diff)
subtitle: 두 텍스트의 차이를 줄 단위와 글자 단위로 비교
summary: 두 텍스트를 나란히 또는 unified 형식으로 비교하고, 바뀐 글자를 강조
description: 두 텍스트의 차이를 Myers 알고리즘으로 줄 단위 비교하고, 바뀐 줄 안의 글자까지 강조합니다. 나란히 보기와 unified diff 보기, 공백·대소문자 무시를 지원하며 입력은 브라우저 밖으로 나가지 않습니다.
category: dev
order: 110
featured_image: 'https://picsum.photos/seed/tools-diff/1600/900'
scripts:
  - /js/tools/diff.js
---

<link rel="stylesheet" href="/css/tools/devplus-common.css">
<link rel="stylesheet" href="/css/tools/diff.css">

<div class="tool-app">
<div class="devplus-split diff-inputs">
<div>
<label for="diff-a">원본</label>
<textarea id="diff-a" spellcheck="false" placeholder="비교할 원래 텍스트"></textarea>
</div>
<div>
<label for="diff-b">변경본</label>
<textarea id="diff-b" spellcheck="false" placeholder="바뀐 텍스트"></textarea>
</div>
</div>
<div class="tool-row">
<label class="devplus-check"><input type="checkbox" id="diff-ignore-ws"> 공백 차이 무시</label>
<label class="devplus-check"><input type="checkbox" id="diff-ignore-case"> 대소문자 무시</label>
<label class="devplus-check"><input type="checkbox" id="diff-full"> 같은 줄도 모두 표시</label>
<label class="devplus-inline">보기
<select id="diff-view">
<option value="split">나란히</option>
<option value="unified">통합(unified)</option>
</select>
</label>
</div>
<div class="tool-row">
<button type="button" class="tool-btn" id="diff-run">비교</button>
<button type="button" class="tool-btn tool-btn--ghost" id="diff-swap">좌우 바꾸기</button>
<button type="button" class="tool-btn tool-btn--ghost" id="diff-copy">unified diff 복사</button>
</div>
<p id="diff-status" class="tool-muted" aria-live="polite">두 텍스트를 넣고 비교를 누르세요. 입력 칸에서 Ctrl+Enter(⌘+Enter)로도 비교합니다.</p>
<div id="diff-output" class="diff-output"></div>
</div>

## 사용법

1. 왼쪽에 원본, 오른쪽에 변경본을 붙여 넣고 **비교**를 누릅니다.
2. **나란히** 보기는 원본과 변경본을 좌우로 맞춰 보여 주고, **통합(unified)** 보기는 `git diff`처럼 `-`(삭제)와 `+`(추가) 줄을 한 열에 보여 줍니다.
3. 기본으로는 바뀐 곳 앞뒤 3줄만 보여 주고, 사이의 같은 줄은 `@@ -시작,줄수 +시작,줄수 @@` 헤더로 접습니다. **같은 줄도 모두 표시**를 켜면 파일 전체를 보여 줍니다.
4. 바뀐 줄은 줄 안에서 달라진 글자만 진하게 강조합니다.
5. **unified diff 복사**는 결과를 표준 unified diff 텍스트로 클립보드에 복사합니다. 코드 리뷰 코멘트나 이슈에 붙여 넣기 좋습니다.

## 동작 방식

줄 비교는 Eugene Myers의 O(ND) 차분 알고리즘을 직접 구현해 씁니다. 두 텍스트를 줄 단위로 나눈 뒤, 원본을 변경본으로 바꾸는 가장 짧은 삽입·삭제 순서(최소 편집 스크립트)를 찾습니다. 결과는 최장 공통 부분 수열(LCS)과 같은 길이를 보장합니다. 속도를 위해 앞뒤의 같은 줄을 먼저 잘라 내고, 각 줄을 정수 ID로 바꿔서 비교합니다.

삭제 줄과 추가 줄이 붙어 있으면 같은 순서끼리 짝을 지어 "바뀐 줄"로 보고, 그 두 줄을 다시 글자 단위로 Myers 비교해서 달라진 글자를 강조합니다. 이모지처럼 두 개의 UTF-16 코드 단위로 된 글자도 한 글자로 다룹니다.

**공백 차이 무시**는 연속된 공백·탭을 공백 하나로 바꾸고 줄 앞뒤 공백을 지운 뒤 비교합니다. **대소문자 무시**는 소문자로 바꿔 비교합니다. 이 옵션은 "같은 줄인지" 판단에만 쓰고, 화면에는 원래 텍스트를 그대로 보여 줍니다.

모든 계산은 이 페이지 안에서 하고, 입력한 텍스트는 서버로 보내지 않습니다. 보기 옵션만 이 브라우저의 로컬 저장소에 저장합니다.

## 주의사항

- 너무 큰 입력은 브라우저가 멈추지 않도록 막습니다. 한쪽당 200만 자, 5만 줄까지 받고, 앞뒤 공통 부분을 빼고도 서로 다른 줄이 3,000개를 넘으면 비교를 중단합니다. 이럴 때는 파일을 나눠서 비교하세요.
- 화면에는 최대 5,000줄까지만 그립니다. 그보다 긴 결과는 unified diff 복사로 받을 수 있습니다.
- 한 줄이 1,000자를 넘거나 줄 안의 차이가 너무 많으면 글자 단위 강조를 생략하고 줄 전체만 표시합니다.
- 줄바꿈 문자(`\r\n`, `\n`, `\r`)는 구분하지 않고, 마지막 줄 끝의 줄바꿈 유무도 차이로 보지 않습니다.
- 줄이 다른 위치로 옮겨진 경우는 "이동"이 아니라 삭제와 추가로 표시합니다.

## 자주 묻는 질문

**git diff와 결과가 조금 다를 수 있나요?**
네. git도 기본은 Myers 알고리즘이지만, 같은 길이의 최소 편집이 여러 개일 때 어느 쪽을 고르는지와 후처리(heuristic)가 다를 수 있습니다. 추가·삭제된 줄 수는 같고, 줄을 어떻게 묶어 보여 주는지만 달라질 수 있습니다.

**비교한 텍스트가 저장되나요?**
아니요. 입력한 텍스트는 페이지 메모리에만 있고 새로고침하면 사라집니다.

**JSON 두 개를 비교하려면 어떻게 하나요?**
키 순서나 들여쓰기가 다르면 모든 줄이 다르게 나옵니다. 먼저 JSON 포맷터에서 같은 들여쓰기와 키 정렬로 맞춘 다음 비교하면 실제 값 차이만 보입니다.
