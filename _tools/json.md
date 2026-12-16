---
title: JSON 포맷터·검증기
subtitle: 정렬, 압축, 키 정렬, 오류 위치 표시
summary: JSON을 보기 좋게 정렬하거나 한 줄로 압축하고, 오류 위치를 찾아줌
description: JSON을 들여쓰기로 정렬하거나 한 줄로 압축하고, 키를 알파벳 순으로 정렬합니다. 문법 오류가 있으면 행과 열 위치를 표시합니다. 입력은 브라우저 밖으로 나가지 않습니다.
category: dev
order: 20
featured_image: 'https://picsum.photos/seed/tools-json/1600/900'
scripts:
  - /js/tools/json.js
---

<link rel="stylesheet" href="/css/tools/dev-common.css">

<div class="tool-app">
<label for="json-input">JSON 입력</label>
<textarea id="json-input" rows="10" spellcheck="false" placeholder='{"name": "Bread Lab", "tools": ["dns", "json"]}'></textarea>
<div class="tool-row">
<select id="json-indent" aria-label="들여쓰기">
<option value="2">공백 2칸</option>
<option value="4">공백 4칸</option>
<option value="tab">탭</option>
</select>
<label class="tool-check"><input type="checkbox" id="json-sort"> 키 정렬</label>
<button type="button" class="tool-btn" id="json-pretty">정렬</button>
<button type="button" class="tool-btn tool-btn--ghost" id="json-minify">압축</button>
<button type="button" class="tool-btn tool-btn--ghost" id="json-copy">결과 복사</button>
</div>
<p id="json-status" class="tool-muted" aria-live="polite">JSON을 입력하고 정렬 또는 압축을 누르세요.</p>
<pre class="tool-output" id="json-output"></pre>
</div>

## 사용법

1. JSON 텍스트를 입력 칸에 붙여 넣습니다.
2. **정렬**은 선택한 들여쓰기(공백 2칸, 4칸, 탭)로 줄을 나눠 보여 주고, **압축**은 공백과 줄바꿈을 모두 없앤 한 줄 JSON을 만듭니다.
3. **키 정렬**을 켜면 모든 객체의 키를 알파벳 순으로 다시 배열합니다. 두 JSON을 diff로 비교하기 전에 쓰면 키 순서 차이가 사라집니다. 배열 안 요소의 순서는 바꾸지 않습니다.
4. 문법 오류가 있으면 오류가 난 행과 열, 해당 줄, 위치 표시(`^`)를 보여 줍니다.

## 동작 방식

브라우저 내장 `JSON.parse`로 검증하고 `JSON.stringify`로 다시 출력합니다. 입력한 데이터는 서버로 보내지 않고 이 페이지 안에서만 처리합니다. 들여쓰기와 키 정렬 설정만 이 브라우저의 로컬 저장소에 저장합니다.

오류 위치는 브라우저가 주는 오류 메시지에서 뽑습니다. Chrome과 Firefox는 위치 정보를 주지만, Safari는 오류 종류만 알려 주기 때문에 Safari에서는 행·열이 표시되지 않을 수 있습니다.

## 주의사항

- 표준 JSON만 받습니다. 주석(`//`), 끝에 붙은 쉼표, 작은따옴표 문자열은 오류로 처리합니다.
- JavaScript 숫자는 2^53보다 큰 정수를 정확히 표현하지 못합니다. `9007199254740993` 같은 큰 ID는 정렬 후 값이 바뀔 수 있으니, 큰 정수는 문자열로 다루는 편이 안전합니다.
- 같은 키가 여러 번 나오면 마지막 값만 남습니다.

## 자주 묻는 질문

**압축한 JSON의 크기는 어떻게 계산하나요?**
결과 문자열을 UTF-8로 인코딩한 바이트 수입니다. 한글 한 글자는 보통 3바이트로 계산됩니다.

**입력한 JSON이 어딘가에 저장되나요?**
아니요. 텍스트는 페이지 메모리에만 있고, 새로고침하면 사라집니다.
