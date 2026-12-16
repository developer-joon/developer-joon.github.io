---
title: UUID 생성기
subtitle: UUID v4와 시간순 정렬되는 v7을 한 번에 여러 개
summary: 랜덤 UUID v4와 시간순 정렬되는 UUID v7을 최대 1,000개까지 생성
description: 브라우저 암호학적 난수로 UUID v4를 만들고, RFC 9562 규격의 시간순 정렬 UUID v7도 생성합니다. 최대 1,000개까지 한 번에 만들고 대문자, 하이픈 제거 옵션과 복사를 지원합니다.
category: dev
order: 90
featured_image: 'https://picsum.photos/seed/tools-uuid/1600/900'
scripts:
  - /js/tools/uuid.js
---

<link rel="stylesheet" href="/css/tools/dev-common.css">

<div class="tool-app">
<div class="tool-row">
<select id="uuid-version" aria-label="버전">
<option value="v4">v4 (랜덤)</option>
<option value="v7">v7 (시간순)</option>
</select>
<input type="number" id="uuid-count" min="1" max="1000" value="5" aria-label="개수">
<button type="button" class="tool-btn" id="uuid-generate">생성</button>
<button type="button" class="tool-btn tool-btn--ghost" id="uuid-copy">전체 복사</button>
</div>
<div class="tool-row">
<label class="tool-check"><input type="checkbox" id="uuid-upper"> 대문자</label>
<label class="tool-check"><input type="checkbox" id="uuid-hyphens" checked> 하이픈 포함</label>
</div>
<p id="uuid-status" class="tool-muted" aria-live="polite"></p>
<textarea id="uuid-output" rows="8" spellcheck="false" readonly></textarea>
</div>

## 사용법

버전과 개수(1~1,000)를 고르고 **생성**을 누릅니다. 결과는 한 줄에 하나씩 나오고, **전체 복사**로 한 번에 복사할 수 있습니다. 대문자로 바꾸거나 하이픈을 뺀 32자리 형식으로도 만들 수 있습니다.

## v4와 v7의 차이

**UUID v4**는 122비트가 전부 난수입니다. 브라우저의 `crypto.randomUUID()`로 만들고, 내부적으로 암호학적으로 안전한 난수 생성기를 씁니다. 순서와 의미가 없어 추측하기 어렵다는 점이 장점입니다.

**UUID v7**은 2024년에 나온 RFC 9562에서 정의한 형식입니다. 앞 48비트에 Unix 밀리초 타임스탬프를 넣기 때문에 생성 순서대로 정렬됩니다. 데이터베이스 기본 키로 쓰면 새 행이 인덱스 끝에 쌓여서, 무작위 v4보다 B-tree 인덱스 페이지 분할이 적습니다. 브라우저에는 v7을 만드는 내장 함수가 없어서 직접 구현했습니다.

- 48비트: Unix 타임스탬프(밀리초)
- 4비트: 버전 `7`
- 12비트: 같은 밀리초 안에서 1씩 늘어나는 카운터(시작값은 난수)
- 2비트: 변형(variant) `10`
- 62비트: `crypto.getRandomValues` 난수

같은 밀리초에 여러 개를 만들면 카운터가 증가해서 한 번에 1,000개를 만들어도 생성 순서대로 정렬됩니다. 이는 RFC 9562 6.2절에서 허용하는 방식입니다.

## 주의사항

- v7에는 생성 시각이 그대로 들어 있습니다. 앞 12자리 16진수만 보면 언제 만들었는지 알 수 있으니, 생성 시각이 드러나면 안 되는 곳에는 v4를 쓰세요.
- 생성은 모두 브라우저 안에서 이뤄지고, 만든 UUID는 저장하거나 전송하지 않습니다. 선택한 버전만 로컬 저장소에 저장합니다.

## 자주 묻는 질문

**UUID가 겹칠 가능성은 없나요?**
v4는 122비트 난수라서, 수십억 개를 만들어도 충돌할 확률은 무시할 수 있을 만큼 작습니다. v7은 같은 밀리초 안에서도 62비트 난수가 들어가고, 이 페이지에서 한 번에 만든 값끼리는 카운터로도 구분됩니다.

**GUID와 UUID는 다른 건가요?**
GUID는 Microsoft가 UUID를 부르던 이름으로, 형식은 같습니다.
