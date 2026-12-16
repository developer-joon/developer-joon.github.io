---
title: JWT 디코더
subtitle: 헤더·페이로드 확인과 만료 시각 계산 (서명 검증 없음)
summary: JWT 헤더와 페이로드를 펼쳐 보고 exp·iat·nbf를 사람이 읽는 시간으로
description: JWT의 헤더와 페이로드를 디코딩하고 exp, iat, nbf를 한국 시간으로 바꿔 만료 여부를 보여 줍니다. 서명은 검증하지 않으며, 토큰은 브라우저 밖으로 전송되지 않습니다.
category: dev
order: 40
featured_image: 'https://picsum.photos/seed/tools-jwt/1600/900'
scripts:
  - /js/tools/jwt.js
---

<link rel="stylesheet" href="/css/tools/dev-common.css">

<div class="tool-app">
<p class="tool-muted"><strong>서명은 검증하지 않습니다.</strong> 토큰은 이 페이지 안에서만 디코딩하고, 어떤 서버로도 전송하지 않습니다.</p>
<label for="jwt-input">JWT</label>
<textarea id="jwt-input" rows="5" spellcheck="false" placeholder="eyJhbGciOi..."></textarea>
<p id="jwt-status" class="tool-muted" aria-live="polite"></p>
<label>헤더</label>
<pre class="tool-output" id="jwt-header"></pre>
<label>페이로드</label>
<pre class="tool-output" id="jwt-payload"></pre>
<label>시간 클레임</label>
<div class="tool-table-wrap"><table class="tool-table"><tbody id="jwt-claims"></tbody></table></div>
</div>

## 사용법

JWT를 입력 칸에 붙여 넣으면 바로 디코딩합니다. `Bearer `로 시작하는 Authorization 헤더 값을 그대로 붙여 넣어도 접두어를 떼고 처리합니다. 헤더와 페이로드는 들여쓴 JSON으로 보여 주고, `exp`(만료), `nbf`(사용 시작), `iat`(발급) 클레임이 있으면 한국 시간(KST)과 UTC로 바꿔서 지금 기준으로 만료됐는지 함께 표시합니다.

## 동작 방식

JWT(JWS 형식)는 `헤더.페이로드.서명` 세 부분을 점으로 이은 문자열이고, 앞의 두 부분은 JSON을 Base64URL로 인코딩한 것입니다. 이 도구는 각 부분을 Base64URL 디코딩한 다음 UTF-8 텍스트로 읽어서 `JSON.parse`로 해석합니다. 시간 클레임은 1970-01-01 UTC부터 지난 초(NumericDate)라서 1000을 곱해 JavaScript `Date`로 바꿉니다. 만료 여부는 이 컴퓨터의 시계를 기준으로 계산합니다.

## 서명을 검증하지 않는다는 것

서명 검증에는 발급자의 비밀 키(HS256 등)나 공개 키(RS256, ES256 등)가 필요합니다. 이 도구는 키를 받지 않고 내용만 보여 주기 때문에, **여기서 읽은 내용이 위조되지 않았다는 보장은 없습니다.** 누구나 페이로드를 바꿔 새 토큰을 만들 수 있으니, 서버에서는 반드시 라이브러리로 서명과 `exp`를 검증해야 합니다.

## 주의사항

- 페이로드는 암호화되지 않습니다. 디코딩만 하면 누구나 읽을 수 있으니 JWT 안에 비밀번호나 개인정보를 넣으면 안 됩니다.
- 이 페이지는 토큰을 저장하거나 전송하지 않지만, 운영 환경의 유효한 토큰을 아무 사이트에나 붙여 넣는 습관은 피하는 편이 좋습니다. 확인이 끝나면 입력 칸을 비우세요.
- 점이 다섯 개로 나뉜 JWE(암호화된 JWT)는 키 없이 내용을 볼 수 없어서 지원하지 않습니다.

## 자주 묻는 질문

**만료 시간이 실제와 몇 분 다르게 나옵니다.**
만료 여부는 이 컴퓨터의 시계 기준입니다. 시스템 시간이 틀어져 있으면 결과도 달라집니다. 서버들도 시계 차이 때문에 보통 몇십 초에서 몇 분의 허용 오차(leeway)를 둡니다.

**alg가 none인 토큰도 디코딩되나요?**
네, 내용은 보여 줍니다. 하지만 서명이 없는 토큰이므로 서버에서 받아들이면 안 됩니다.
