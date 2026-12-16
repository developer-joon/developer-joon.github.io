---
title: YAML ↔ JSON 변환
subtitle: YAML과 JSON을 서로 바꾸고 문법 오류 위치를 표시
summary: YAML을 JSON으로, JSON을 YAML로 변환하고 오류가 난 행·열을 알려 줌
description: YAML을 JSON으로, JSON을 YAML로 변환합니다. 여러 문서가 든 YAML, 앵커와 병합 키(<<)를 지원하고, 문법 오류가 있으면 행과 열을 표시합니다. 변환은 브라우저 안에서만 합니다.
category: dev
order: 120
featured_image: 'https://picsum.photos/seed/tools-yaml-json/1600/900'
scripts:
  - /js/tools/yaml-json.js
---

<link rel="stylesheet" href="/css/tools/devplus-common.css">

<div class="tool-app">
<label for="yj-input">입력 (YAML 또는 JSON)</label>
<textarea id="yj-input" rows="12" spellcheck="false" placeholder="name: bread-lab&#10;tools:&#10;  - diff&#10;  - yaml-json"></textarea>
<div class="tool-row">
<label class="devplus-inline">들여쓰기
<select id="yj-indent">
<option value="2">공백 2칸</option>
<option value="4">공백 4칸</option>
</select>
</label>
<button type="button" class="tool-btn" id="yj-to-json">YAML → JSON</button>
<button type="button" class="tool-btn" id="yj-to-yaml">JSON → YAML</button>
<button type="button" class="tool-btn tool-btn--ghost" id="yj-swap">결과를 입력으로</button>
<button type="button" class="tool-btn tool-btn--ghost" id="yj-copy">결과 복사</button>
</div>
<p id="yj-status" class="tool-muted" aria-live="polite">텍스트를 넣고 변환 방향을 고르세요.</p>
<pre class="tool-output" id="yj-output"></pre>
</div>

## 사용법

1. 입력 칸에 YAML이나 JSON을 붙여 넣습니다.
2. **YAML → JSON** 또는 **JSON → YAML**을 누릅니다. 들여쓰기는 공백 2칸과 4칸 중에서 고릅니다.
3. 문법 오류가 있으면 몇 번째 행, 몇 번째 열인지와 해당 부분을 `^`로 짚어 보여 줍니다.
4. **결과를 입력으로**는 변환 결과를 입력 칸으로 옮겨서, 다시 반대 방향으로 변환해 볼 수 있게 합니다.

## 동작 방식

YAML 해석과 출력은 오픈소스 라이브러리 [js-yaml](https://github.com/nodeca/js-yaml) 5.6.0(MIT 라이선스)을 이 사이트에 그대로 올려 두고 씁니다. 외부 CDN에서 불러오지 않고, 라이선스 전문은 [js-yaml-5.6.0.LICENSE.txt](/js/tools/vendor/js-yaml-5.6.0.LICENSE.txt)에 있습니다. JSON 쪽은 브라우저 내장 `JSON.parse`와 `JSON.stringify`를 씁니다.

YAML은 1.2 Core 스키마로 읽습니다. 그래서 `yes`, `no`, `on`, `off`는 불리언이 아니라 문자열로 남고, `2024-01-01` 같은 날짜도 문자열 그대로 둡니다. 여기에 docker-compose나 CI 설정에서 자주 쓰는 병합 키(`<<: *anchor`)를 켜 두었습니다. 앵커(`&`)와 별칭(`*`)은 실제 값으로 펼쳐서 JSON에 넣습니다.

`---`로 나뉜 YAML 문서가 여러 개면 각 문서를 원소로 하는 JSON 배열을 만듭니다. JSON을 YAML로 바꿀 때는 줄을 자동으로 접지 않고, 숫자나 불리언처럼 보이는 문자열(`'123'`, `'yes'`)에는 따옴표를 붙여 다시 읽어도 같은 타입이 되게 합니다.

입력한 내용은 서버로 보내지 않습니다. 들여쓰기 설정만 이 브라우저의 로컬 저장소에 저장합니다.

## 주의사항

- YAML의 주석은 JSON에 담을 수 없어서 변환하면 사라집니다. JSON → YAML → JSON 왕복은 값이 같지만, 원래 YAML의 주석과 따옴표 스타일은 복원되지 않습니다.
- 같은 키가 한 맵 안에 두 번 나오면 오류로 처리합니다.
- `!!binary`나 사용자 정의 태그(`!Ref`, `!Sub` 같은 CloudFormation 태그)는 지원하지 않아 오류가 납니다.
- YAML의 `.inf`, `.nan`은 JSON에 해당하는 값이 없어서 `null`이 됩니다.
- JavaScript 숫자는 2^53보다 큰 정수를 정확히 담지 못합니다. 큰 ID는 따옴표로 감싸 문자열로 두는 편이 안전합니다.
- JSON 오류의 행·열은 브라우저가 주는 메시지에서 뽑기 때문에, Safari에서는 위치가 표시되지 않을 수 있습니다.

## 자주 묻는 질문

**Kubernetes 매니페스트처럼 `---`로 나뉜 파일도 되나요?**
네. 문서마다 JSON 배열의 원소 하나가 됩니다. 빈 문서는 `null`로 들어갑니다.

**YAML 1.1로 작성된 파일인데 `yes`가 문자열로 나옵니다.**
YAML 1.2 Core 스키마 기준이라 그렇습니다. 오래된 파서(YAML 1.1)는 `yes`를 `true`로 읽기 때문에, 불리언이 필요하면 `true`/`false`로 쓰는 것이 어느 파서에서나 안전합니다.

**입력한 설정 파일이 저장되나요?**
아니요. 새로고침하면 사라지고, 서버로 전송되지도 않습니다.
