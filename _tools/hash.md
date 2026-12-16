---
title: 해시 생성기
subtitle: 텍스트와 파일의 SHA-1·SHA-256·SHA-384·SHA-512
summary: 텍스트나 파일의 SHA 해시를 브라우저에서 계산
description: 텍스트나 파일의 SHA-1, SHA-256, SHA-384, SHA-512 해시를 브라우저 Web Crypto API로 계산합니다. 파일은 업로드되지 않고 내 컴퓨터 안에서만 읽습니다. 다운로드 파일 체크섬 확인에 쓸 수 있습니다.
category: dev
order: 50
featured_image: 'https://picsum.photos/seed/tools-hash/1600/900'
scripts:
  - /js/tools/hash.js
---

<link rel="stylesheet" href="/css/tools/dev-common.css">

<div class="tool-app">
<label for="hash-text">텍스트</label>
<textarea id="hash-text" rows="5" spellcheck="false" placeholder="해시를 계산할 텍스트"></textarea>
<label for="hash-file">또는 파일 선택</label>
<input type="file" id="hash-file">
<div class="tool-row">
<label class="tool-check"><input type="checkbox" id="hash-upper"> 대문자로 표시</label>
</div>
<p id="hash-status" class="tool-muted" aria-live="polite"></p>
<div class="tool-table-wrap"><table class="tool-table"><tbody id="hash-result"></tbody></table></div>
</div>

## 사용법

텍스트를 입력하면 입력할 때마다 네 가지 해시를 한 번에 다시 계산합니다. 파일의 해시가 필요하면 **파일 선택**으로 파일을 고르면 됩니다. 다운로드 페이지에 적힌 SHA-256 체크섬과 결과를 비교하면 파일이 중간에 손상되거나 바뀌지 않았는지 확인할 수 있습니다. 각 결과 옆의 **복사** 버튼으로 값을 복사합니다.

## 동작 방식

브라우저 내장 Web Crypto API의 `crypto.subtle.digest`로 계산합니다. 텍스트는 `TextEncoder`로 UTF-8 바이트로 바꾼 다음 해시하고, 파일은 `File.arrayBuffer()`로 내용을 읽어 해시합니다. 파일은 서버로 업로드되지 않고 이 컴퓨터 안에서만 처리됩니다.

같은 글자라도 인코딩이 다르면 해시가 달라집니다. 이 도구는 항상 UTF-8 기준이고, 줄바꿈도 입력한 그대로(`\n`) 포함됩니다. 터미널의 `echo "abc" | sha256sum`은 끝에 줄바꿈을 붙이기 때문에, 비교하려면 `printf "abc" | sha256sum`처럼 줄바꿈 없이 계산해야 같은 값이 나옵니다.

## 주의사항

- 파일 전체를 메모리에 한 번에 읽습니다. 수 GB 단위의 큰 파일은 브라우저가 메모리 부족으로 읽지 못하거나 느려질 수 있습니다.
- SHA-1은 충돌 공격이 실제로 시연된 알고리즘입니다. 호환성 확인 용도로만 쓰고, 새로 만드는 시스템에는 SHA-256 이상을 쓰세요.
- 비밀번호 저장에는 이런 단순 해시가 아니라 bcrypt, scrypt, Argon2처럼 일부러 느리게 만든 함수를 써야 합니다.

## 자주 묻는 질문

**MD5는 왜 없나요?**
브라우저 Web Crypto API가 MD5를 지원하지 않습니다. 외부 라이브러리 없이 브라우저 기능만 쓰려고 지원되는 SHA 계열만 넣었습니다.

**빈 입력인데도 해시가 나옵니다.**
길이 0인 데이터도 정해진 해시 값이 있습니다. 예를 들어 빈 문자열의 SHA-256은 `e3b0c442…b855`로 시작하고 끝납니다.
