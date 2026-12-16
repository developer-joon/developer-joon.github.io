---
title: 비밀번호·패스프레이즈 생성기
subtitle: 브라우저 암호 난수로 만드는 비밀번호와 외우기 쉬운 패스프레이즈
summary: 편향 없는 암호 난수로 비밀번호와 패스프레이즈를 만들고 엔트로피를 보여 줌. 아무것도 저장하지 않음
description: crypto.getRandomValues와 거부 샘플링으로 편향 없는 비밀번호를 만듭니다. 길이, 문자 종류, 헷갈리는 문자 제외를 고를 수 있고, EFF 단어 목록으로 패스프레이즈도 만듭니다. 엔트로피를 표시하며 아무것도 저장하지 않습니다.
category: dev
order: 170
featured_image: 'https://picsum.photos/seed/tools-password/1600/900'
scripts:
  - /js/tools/password.js
---

<link rel="stylesheet" href="/css/tools/devplus-common.css">
<link rel="stylesheet" href="/css/tools/password.css">

<div class="tool-app" id="pw-form">
<div class="pw-modes" role="radiogroup" aria-label="생성 방식">
<label><input type="radio" name="pw-mode" id="pw-mode-password" checked> 비밀번호</label>
<label><input type="radio" name="pw-mode" id="pw-mode-phrase"> 패스프레이즈(단어 조합)</label>
</div>
<div id="pw-password-options">
<label for="pw-length">길이: <span id="pw-length-out">20</span>자</label>
<div class="tool-row"><input type="range" id="pw-length" min="4" max="128" value="20"></div>
<div class="tool-row">
<label class="devplus-check"><input type="checkbox" id="pw-lower" checked> 소문자 a-z</label>
<label class="devplus-check"><input type="checkbox" id="pw-upper" checked> 대문자 A-Z</label>
<label class="devplus-check"><input type="checkbox" id="pw-digits" checked> 숫자 0-9</label>
<label class="devplus-check"><input type="checkbox" id="pw-symbols" checked> 특수문자</label>
</div>
<div class="tool-row">
<label class="devplus-check"><input type="checkbox" id="pw-ambiguous"> 헷갈리는 문자 제외 (I l 1 | O 0 o ` ' ")</label>
<label class="devplus-check"><input type="checkbox" id="pw-require" checked> 고른 종류를 하나씩은 꼭 포함</label>
</div>
</div>
<div id="pw-phrase-options" hidden>
<label for="pw-words">단어 수: <span id="pw-words-out">6</span>개</label>
<div class="tool-row"><input type="range" id="pw-words" min="3" max="12" value="6"></div>
<div class="tool-row">
<label class="devplus-inline">구분자
<select id="pw-separator">
<option value="-">하이픈 (-)</option>
<option value=" ">공백</option>
<option value=".">마침표 (.)</option>
<option value="_">밑줄 (_)</option>
<option value="">없음</option>
</select>
</label>
<label class="devplus-check"><input type="checkbox" id="pw-capitalize"> 단어 첫 글자 대문자</label>
</div>
</div>
<div class="tool-row">
<label class="devplus-inline">개수 <input type="number" id="pw-count" min="1" max="50" value="5"></label>
<button type="button" class="tool-btn" id="pw-generate">새로 만들기</button>
<button type="button" class="tool-btn tool-btn--ghost" id="pw-copy-all">전체 복사</button>
</div>
<p class="pw-entropy" id="pw-entropy" aria-live="polite"></p>
<p id="pw-status" class="tool-muted"></p>
<ul class="pw-list" id="pw-list"></ul>
</div>

## 사용법

1. **비밀번호**와 **패스프레이즈** 중 하나를 고릅니다. 옵션을 바꾸면 바로 새로 만듭니다.
2. 비밀번호는 길이(4~128자)와 문자 종류를 고릅니다. 손으로 옮겨 적어야 한다면 **헷갈리는 문자 제외**를 켜세요.
3. 패스프레이즈는 영어 단어 3~12개를 무작위로 이어 붙입니다. 외워야 하는 마스터 비밀번호에 알맞습니다.
4. **개수**로 한 번에 최대 50개까지 만들 수 있고, 각 줄의 **복사**나 **전체 복사**로 가져갑니다.

## 동작 방식

난수는 브라우저의 암호학적 난수 생성기 `crypto.getRandomValues`에서 받습니다. `Math.random`은 쓰지 않습니다.

32비트 난수를 문자 개수로 나눈 나머지를 그냥 쓰면, 2^32가 문자 개수로 나누어떨어지지 않아 앞쪽 문자가 아주 조금 더 자주 나옵니다(모듈로 편향). 그래서 **거부 샘플링**을 씁니다. 2^32 이하에서 문자 개수의 배수가 되는 가장 큰 값을 경계로 잡고, 그 이상인 난수는 버리고 다시 뽑습니다. 남은 범위는 문자 개수로 정확히 나누어떨어지므로 모든 문자가 정확히 같은 확률로 나옵니다.

**고른 종류를 하나씩은 꼭 포함**을 켜면, 조건을 만족하지 않는 결과는 통째로 버리고 다시 만듭니다. 앞자리에 대문자를 끼워 넣는 식의 방법과 달리, 조건을 만족하는 모든 비밀번호가 같은 확률로 나옵니다.

**엔트로피**는 가능한 결과의 개수를 log2로 나타낸 값입니다. 비밀번호는 `길이 × log2(문자 수)`이고, "하나씩 포함" 조건을 켜면 포함배제 원리로 조건을 만족하는 경우의 수만 세서 조금 더 정확하게 계산합니다. 패스프레이즈는 `단어 수 × log2(1,296)`, 단어 하나에 약 10.3비트입니다. 예를 들어 6단어는 약 62비트, 94종 문자 16자는 약 105비트입니다. 이 값은 공격자가 생성 방식과 단어 목록을 모두 안다고 가정한 값입니다.

이 페이지는 만든 비밀번호와 옵션을 어디에도 저장하지 않고, 네트워크로 보내지도 않습니다. 새로고침하면 모두 사라집니다.

## 단어 목록 출처

패스프레이즈 단어는 Electronic Frontier Foundation(EFF)의 [EFF Short Wordlist 1](https://www.eff.org/dice)(1,296단어)을 그대로 씁니다. 이 목록은 [CC BY 3.0 US](https://creativecommons.org/licenses/by/3.0/us/) 라이선스로 배포되며, 원본의 주사위 번호만 빼고 JavaScript 배열로 옮겼습니다. 짧고 철자가 쉬운 단어로 골라 둔 목록이라 입력할 때 오타가 적습니다.

## 주의사항

- 강한 비밀번호도 여러 사이트에 재사용하면 한 곳이 털릴 때 함께 위험해집니다. 사이트마다 다른 비밀번호를 쓰고 비밀번호 관리자에 보관하세요.
- 클립보드에 복사한 값은 다른 앱이 읽을 수 있습니다. 붙여 넣은 뒤에는 다른 텍스트를 복사해 덮어 두는 편이 좋습니다.
- 일부 사이트는 특정 특수문자나 길이를 허용하지 않습니다. 가입이 안 되면 특수문자를 끄고 길이를 늘리세요. 엔트로피는 길이를 늘리는 쪽이 더 크게 늘어납니다.
- 엔트로피 강도 표시(매우 약함~매우 강함)는 대략적인 구분입니다. 40/60/80/100비트를 경계로 나눴습니다.

## 자주 묻는 질문

**몇 비트면 충분한가요?**
온라인 로그인처럼 시도 횟수가 제한되는 곳은 60비트 정도도 현실적으로 충분하다고 보는 경우가 많고, 유출된 해시를 오프라인으로 대입하는 공격까지 생각하면 80비트 이상을 권합니다. 마스터 비밀번호라면 패스프레이즈 7~8단어(약 72~83비트)도 선택지입니다.

**만든 비밀번호를 서버가 알 수 있나요?**
아니요. 모든 계산은 이 브라우저 안에서 하고, 결과를 어디에도 보내거나 저장하지 않습니다.

**한글 단어 패스프레이즈는 안 되나요?**
지금은 EFF 영어 단어 목록만 지원합니다. 한글 단어는 키보드 배열 전환, 사이트별 허용 문자 문제가 있어 넣지 않았습니다.
