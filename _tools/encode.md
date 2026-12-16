---
title: Base64·URL 인코더
subtitle: UTF-8 안전한 Base64, Base64URL, URL 인코딩·디코딩
summary: 한글도 깨지지 않는 Base64·Base64URL·URL 인코딩과 디코딩
description: 텍스트를 Base64, Base64URL, URL 퍼센트 인코딩으로 변환하고 다시 디코딩합니다. 한글과 이모지도 UTF-8로 처리해 깨지지 않고, 모든 처리는 브라우저 안에서만 이뤄집니다.
category: dev
order: 30
featured_image: 'https://picsum.photos/seed/tools-encode/1600/900'
scripts:
  - /js/tools/encode.js
---

<link rel="stylesheet" href="/css/tools/dev-common.css">

<div class="tool-app">
<div class="tool-row">
<select id="enc-format" aria-label="형식">
<option value="base64">Base64</option>
<option value="url">URL 인코딩</option>
</select>
<label class="tool-check"><input type="checkbox" id="enc-b64url"> Base64URL (-, _ 사용, 패딩 없음)</label>
<label class="tool-check" hidden><input type="checkbox" id="enc-plus"> 공백을 + 로 (폼 형식)</label>
</div>
<label for="enc-input">입력</label>
<textarea id="enc-input" rows="6" spellcheck="false" placeholder="변환할 텍스트"></textarea>
<div class="tool-row">
<button type="button" class="tool-btn" id="enc-encode">인코딩</button>
<button type="button" class="tool-btn" id="enc-decode">디코딩</button>
<button type="button" class="tool-btn tool-btn--ghost" id="enc-swap">결과를 입력으로</button>
<button type="button" class="tool-btn tool-btn--ghost" id="enc-copy">결과 복사</button>
</div>
<p id="enc-status" class="tool-muted" aria-live="polite"></p>
<label for="enc-output">결과</label>
<textarea id="enc-output" rows="6" spellcheck="false" readonly></textarea>
</div>

## 사용법

1. 형식을 **Base64** 또는 **URL 인코딩** 중에서 고릅니다.
2. 텍스트를 입력하고 **인코딩** 또는 **디코딩**을 누릅니다.
3. 결과를 다시 변환하고 싶으면 **결과를 입력으로**를 눌러 결과를 입력 칸으로 옮깁니다.

## 동작 방식

브라우저의 `btoa`/`atob`는 Latin-1 문자만 다루기 때문에 한글을 그대로 넣으면 오류가 납니다. 이 도구는 먼저 `TextEncoder`로 텍스트를 UTF-8 바이트로 바꾼 뒤 Base64로 인코딩하고, 디코딩할 때는 바이트를 `TextDecoder`로 다시 UTF-8 텍스트로 읽습니다. 디코딩한 바이트가 올바른 UTF-8이 아니면(이미지나 압축 파일 같은 바이너리) 깨진 글자 대신 16진수로 보여 줍니다.

**Base64URL**은 URL과 파일 이름에 안전하도록 `+`를 `-`로, `/`를 `_`로 바꾸고 끝의 `=` 패딩을 뺀 형식입니다. JWT가 이 형식을 씁니다. 디코딩할 때는 두 형식을 자동으로 구분하고, 줄바꿈과 공백은 무시합니다.

**URL 인코딩**은 `encodeURIComponent`/`decodeURIComponent`를 씁니다. 쿼리 파라미터 값 하나를 인코딩하는 용도라서 `/`, `?`, `&`, `=`도 모두 `%XX`로 바꿉니다. HTML 폼 전송(`application/x-www-form-urlencoded`)처럼 공백을 `+`로 쓰는 형식이 필요하면 **공백을 + 로** 옵션을 켭니다.

## 주의사항

- Base64는 암호화가 아닙니다. 누구나 디코딩할 수 있으니 비밀번호나 토큰을 숨기는 용도로 쓰면 안 됩니다.
- 입력한 텍스트는 서버로 전송되지 않습니다. 선택한 형식만 이 브라우저의 로컬 저장소에 저장합니다.

## 자주 묻는 질문

**다른 사이트에서 인코딩한 한글 Base64와 결과가 다릅니다.**
원본을 어떤 문자 인코딩으로 바꿨는지에 따라 달라집니다. 이 도구는 UTF-8 기준입니다. EUC-KR로 인코딩된 Base64를 디코딩하면 UTF-8로 읽을 수 없어서 16진수로 표시됩니다.

**URL 전체를 넣으면 어떻게 되나요?**
`https://`의 `:`와 `/`까지 모두 인코딩됩니다. 주소 전체가 아니라 쿼리 값처럼 일부분을 인코딩할 때 쓰는 기능입니다.
