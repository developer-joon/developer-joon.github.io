---
title: PDF 합치기·나누기·페이지 정리
subtitle: 여러 PDF를 하나로 합치고, 범위로 나누고, 페이지를 회전·삭제합니다. 업로드 없이.
summary: PDF 합치기, 페이지 범위로 나누기, 회전·삭제·순서 변경. 파일은 서버로 가지 않습니다.
description: 여러 PDF를 하나로 합치고, 1-3,5 같은 페이지 범위로 나누고, 페이지를 회전·삭제·순서 변경합니다. 서버 업로드 없이 브라우저 안에서 pdf-lib로 처리합니다.
category: file
order: 30
featured_image: 'https://picsum.photos/seed/tools-pdf/1600/900'
scripts:
  - /js/tools/pdf.js
---

<link rel="stylesheet" href="/css/tools/file-tools.css">

<div class="tool-app" id="pdf-app">
<p class="ft-privacy"><strong>PDF는 업로드되지 않습니다.</strong> 합치기와 나누기는 모두 이 브라우저 안에서 일어나고, 이 도구의 코드는 문서를 어떤 서버로도 보내지 않습니다. 계약서나 신분증 사본처럼 민감한 문서도 기기 밖으로 나가지 않습니다.</p>
<div class="ft-drop" id="pdf-drop">
<p><strong>PDF 파일을 여기로 끌어다 놓으세요.</strong> 여러 개를 넣으면 넣은 순서대로 이어 붙입니다.</p>
<p><button type="button" class="tool-btn" id="pdf-pick">PDF 선택</button></p>
<input type="file" id="pdf-input" class="ft-hidden-input" accept="application/pdf,.pdf" multiple>
</div>
<p class="tool-muted" id="pdf-status" aria-live="polite"></p>
<ul class="ft-list" id="pdf-files"></ul>
<div id="pdf-tools" hidden>
<h3>저장</h3>
<div class="tool-row">
<button type="button" class="tool-btn" id="pdf-save">전체를 PDF 하나로 저장</button>
</div>
<label for="pdf-ranges">페이지 범위로 나누기</label>
<div class="tool-row">
<input type="text" id="pdf-ranges" placeholder="예: 1-3, 5, 8-">
</div>
<div class="tool-row">
<button type="button" class="tool-btn tool-btn--ghost" id="pdf-split">범위마다 따로 저장 (ZIP)</button>
<button type="button" class="tool-btn tool-btn--ghost" id="pdf-extract">범위만 PDF 하나로 추출</button>
<button type="button" class="tool-btn tool-btn--ghost" id="pdf-each">한 페이지씩 나누기 (ZIP)</button>
</div>
<p class="tool-muted">페이지 번호는 위 목록에서 회전·삭제·순서 변경을 반영한 <strong>최종 순서</strong> 기준입니다. <code>8-</code>는 8쪽부터 끝까지입니다.</p>
</div>
</div>

## 사용법

1. PDF를 하나 이상 넣습니다. 파일마다 페이지 목록이 나타납니다.
2. 파일 순서는 파일 옆의 ▲▼로 바꿉니다. 각 페이지 아래 버튼으로 페이지를 앞뒤로 옮기거나(◀ ▶), 90°씩 회전하거나(↻), 지울 수 있습니다(✕).
3. **전체를 PDF 하나로 저장**을 누르면 목록 그대로 합친 PDF를 받습니다.
4. 일부만 필요하면 범위를 입력합니다. `1-3, 5`를 넣고 **범위마다 따로 저장**을 누르면 1~3쪽 PDF와 5쪽 PDF가 ZIP으로 묶여 나오고, **범위만 PDF 하나로 추출**을 누르면 1, 2, 3, 5쪽이 든 PDF 하나가 나옵니다.

## 동작 방식

PDF 처리는 오픈소스 라이브러리 [pdf-lib](https://github.com/Hopding/pdf-lib)(MIT 라이선스, 1.17.1)를 씁니다. CDN에서 불러오지 않고 이 사이트에 함께 올려 둔 파일을 읽습니다.

- 파일을 넣으면 `PDFDocument.load()`로 문서 구조를 읽고 페이지 수를 셉니다.
- 저장할 때는 빈 문서를 `PDFDocument.create()`로 만들고, `copyPages()`로 원본 문서의 페이지를 필요한 순서대로 복사한 뒤 `setRotation()`으로 회전을 적용하고 `save()`로 내보냅니다.
- 페이지 내용을 다시 그리지 않고 PDF 객체를 그대로 옮기기 때문에 글자와 이미지 화질이 바뀌지 않습니다.
- 여러 파일로 나눌 때는 이미지 도구와 같은 작은 ZIP 작성 코드로 묶습니다.

페이지 미리보기(썸네일)는 넣지 않았습니다. PDF를 그림으로 그리려면 pdf.js 같은 렌더링 엔진이 필요한데, 용량이 크고 이 도구의 목적(구조 편집)에는 꼭 필요하지 않아서 페이지 번호와 회전 방향만 보여 줍니다.

## 주의사항

- **암호가 걸린 PDF는 열지 않습니다.** 열람 암호뿐 아니라 편집 제한용 암호가 걸린 문서도 pdf-lib가 처리하지 못합니다. 먼저 PDF 뷰어에서 암호를 해제한 사본을 만들어 주세요.
- 대화형 양식(입력란), 책갈피(목차), 문서 내부 링크는 합치는 과정에서 빠지거나 동작하지 않을 수 있습니다.
- 수백 MB짜리 PDF는 브라우저 메모리를 많이 씁니다. 휴대폰에서는 큰 파일을 나눠서 작업하는 편이 안전합니다.
- 저장한 PDF의 제작 프로그램(Producer) 정보에는 pdf-lib가 기록됩니다.

## 자주 묻는 질문

**스캔한 PDF도 되나요?**
됩니다. 스캔 PDF는 페이지마다 이미지가 들어 있는 PDF라서 합치기·나누기·회전에 문제가 없습니다. 다만 글자 인식(OCR)은 하지 않습니다.

**합친 파일이 원본들의 합보다 큰데요?**
여러 문서가 같은 글꼴을 각자 가지고 있으면 합친 뒤에도 그대로 중복해서 들어갑니다. 이 도구는 글꼴이나 이미지를 다시 압축하지 않습니다.

**회전한 페이지가 다른 뷰어에서도 돌아가 있나요?**
네. 페이지의 `/Rotate` 값을 바꾸는 표준 방식이라 대부분의 PDF 뷰어에서 같은 방향으로 보입니다.
