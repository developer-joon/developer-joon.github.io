---
title: 마크다운 미리보기
subtitle: GFM 마크다운을 실시간으로 미리 보고 안전한 HTML로 복사
summary: 마크다운을 나란히 미리 보고, 정리된 HTML을 복사. 초안은 브라우저에 자동 저장
description: GitHub 스타일 마크다운(표, 할 일 목록, 취소선)을 입력하는 대로 미리 보여 주고, DOMPurify로 정리한 안전한 HTML을 복사할 수 있습니다. 작성 중인 초안은 이 브라우저에만 자동 저장됩니다.
category: dev
order: 150
featured_image: 'https://picsum.photos/seed/tools-markdown/1600/900'
scripts:
  - /js/tools/markdown.js
---

<link rel="stylesheet" href="/css/tools/devplus-common.css">
<link rel="stylesheet" href="/css/tools/markdown.css">

<div class="tool-app">
<div class="tool-row">
<label class="devplus-check"><input type="checkbox" id="md-breaks"> 줄바꿈을 그대로 &lt;br&gt;로</label>
<button type="button" class="tool-btn" id="md-copy-html">HTML 복사</button>
<button type="button" class="tool-btn tool-btn--ghost" id="md-copy-md">마크다운 복사</button>
<button type="button" class="tool-btn tool-btn--ghost" id="md-sample">예시 넣기</button>
<button type="button" class="tool-btn tool-btn--ghost" id="md-clear">지우기</button>
</div>
<div class="devplus-split md-split">
<div>
<label for="md-input">마크다운</label>
<textarea id="md-input" spellcheck="false"></textarea>
</div>
<div>
<p><strong>미리보기</strong></p>
<div id="md-preview" class="md-preview" aria-live="off"></div>
</div>
</div>
<p id="md-status" class="tool-muted" aria-live="polite">입력한 내용은 이 브라우저에 자동으로 임시 저장됩니다.</p>
</div>

## 사용법

1. 왼쪽에 마크다운을 쓰면 오른쪽에 바로 결과가 나옵니다. 화면이 좁으면 위아래로 배치됩니다.
2. **HTML 복사**는 미리보기와 똑같이 정리(sanitize)된 HTML을 클립보드에 복사합니다. 블로그 에디터나 메일 HTML에 붙여 넣을 때 씁니다.
3. 작성 중인 내용은 입력을 멈추고 잠시 뒤 이 브라우저의 로컬 저장소에 자동 저장되어, 탭을 닫았다 열어도 이어서 쓸 수 있습니다. **지우기**를 누르면 저장본도 함께 지웁니다.
4. **줄바꿈을 그대로 &lt;br&gt;로**를 켜면 GitHub 댓글처럼 엔터 한 번이 줄바꿈이 됩니다. 끄면 표준 마크다운처럼 빈 줄로 문단을 나눕니다.

## 지원하는 문법

제목(`#`), 굵게·기울임, 링크·이미지, 목록, 인용, 코드 블록 같은 기본 문법과 GitHub Flavored Markdown(GFM)의 표, 할 일 목록(`- [ ]`, `- [x]`), 취소선(`~~`), URL 자동 링크를 지원합니다. 코드 블록의 문법 강조(색칠)는 하지 않습니다.

## 동작 방식

마크다운 해석은 [marked](https://github.com/markedjs/marked) 18.4.2(MIT 라이선스)를, HTML 정리는 [DOMPurify](https://github.com/cure53/DOMPurify) 3.5.1(Apache-2.0 또는 MPL-2.0 중 선택 라이선스)을 씁니다. 두 라이브러리 모두 외부 CDN이 아니라 이 사이트에 고정 버전으로 올려 두었고, 라이선스 전문은 [marked](/js/tools/vendor/marked-18.4.2.LICENSE.txt), [DOMPurify (Apache-2.0)](/js/tools/vendor/purify-3.5.1.LICENSE.txt), [DOMPurify (MPL-2.0)](/js/tools/vendor/purify-3.5.1.LICENSE-MPL.txt)에 있습니다.

마크다운 안에는 HTML을 직접 쓸 수 있어서, marked가 만든 결과를 그대로 화면에 넣으면 `<script>`나 `onerror=` 같은 코드가 실행될 수 있습니다. 그래서 marked의 출력은 항상 DOMPurify를 거친 뒤에만 화면에 넣고, 복사하는 HTML도 같은 정리 결과를 씁니다. 브라우저가 DOMPurify를 지원하지 않으면 미리보기를 아예 표시하지 않습니다.

입력한 내용은 서버로 보내지 않습니다.

## 주의사항

- 미리보기의 모양은 이 페이지의 스타일을 따릅니다. 붙여 넣을 곳(블로그, GitHub 등)의 스타일에 따라 다르게 보일 수 있습니다.
- 마크다운에 외부 이미지 주소를 쓰면 미리보기에서 그 이미지를 불러오므로, 이미지가 있는 서버에 접속 기록이 남습니다.
- 임시 저장본은 이 브라우저에만 있습니다. 시크릿 모드에서는 저장되지 않거나 창을 닫을 때 사라지고, 다른 기기와 동기화되지 않습니다.
- GitHub 전용 확장(멘션, 이슈 번호 링크, 각주, 수식, 머메이드 다이어그램)은 지원하지 않습니다.

## 자주 묻는 질문

**`<script>`를 넣었는데 실행되지 않습니다.**
의도한 동작입니다. 스크립트, 이벤트 속성(`onclick` 등), `javascript:` 링크는 DOMPurify가 지웁니다. `<details>`, `<kbd>` 같은 무해한 HTML 태그는 남깁니다.

**작성한 글이 다른 사람에게 보이나요?**
아니요. 초안은 이 브라우저의 로컬 저장소에만 있고 서버로 보내지 않습니다.
