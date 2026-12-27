---
title: 스크린샷 정보 추출
subtitle: 스크린샷·영수증 사진의 글자를 브라우저 안에서 읽고 전화번호·금액·날짜를 뽑기
summary: 이미지 속 한글·영어 글자를 OCR로 읽고 전화번호, 이메일, 링크, 날짜, 금액, 합계를 정리. 이미지는 업로드하지 않는다
description: "스크린샷과 영수증 사진의 글자를 브라우저 안에서 읽어 전화번호·이메일·날짜·금액을 뽑습니다. 이미지는 업로드하지 않아요."
category: ai
order: 60
featured_image: 'https://picsum.photos/seed/tools-screenshot-ocr/1600/900'
scripts:
  - /js/tools/screenshot-ocr.js
---

<link rel="stylesheet" href="/css/tools/dev-common.css">
<link rel="stylesheet" href="/css/tools/ai-tools.css">
<link rel="stylesheet" href="/css/tools/screenshot-ocr.css">

<div class="tool-app" markdown="0">
<p id="so-status" class="ai-status">불러오는 중…</p>
<label class="so-drop" id="so-drop" for="so-file">
<strong>1. 스크린샷 고르기</strong>
<p>여기에 이미지를 끌어다 놓거나, 눌러서 고르거나, Ctrl+V(⌘+V)로 붙여 넣으세요.</p>
</label>
<input type="file" id="so-file" accept="image/*">
<p id="so-file-info" class="tool-muted"></p>
<img id="so-preview" alt="고른 이미지 미리보기" hidden>
<label for="so-lang">2. 인식할 언어</label>
<div class="tool-row">
<select id="so-lang"><option value="kor+eng" selected>한국어 + 영어</option><option value="eng">영어만</option></select>
<button type="button" id="so-run" class="tool-btn" disabled>글자 읽기</button>
</div>
<progress id="so-progress" class="ai-progress" max="100" value="0" hidden></progress>
<p id="so-progress-text" class="tool-muted ai-progress-text"></p>
<div id="so-output" hidden>
<h2>찾은 정보</h2>
<div id="so-info"></div>
<label for="so-text">전체 텍스트 (직접 고칠 수 있음)</label>
<textarea id="so-text" spellcheck="false"></textarea>
<div class="tool-row">
<button type="button" id="so-text-copy" class="tool-btn tool-btn--ghost">전체 복사</button>
<button type="button" id="so-download" class="tool-btn tool-btn--ghost">텍스트 파일 저장</button>
</div>
</div>
<p class="tool-muted">이미지는 업로드하지 않고 이 브라우저 안에서만 읽습니다. 처음 한 번 OCR 엔진(Tesseract.js)과 언어 데이터(한국어 약 1.5MB, 영어 약 3MB)를 jsDelivr CDN에서 내려받고, 이후에는 브라우저에 저장된 데이터를 씁니다.</p>
</div>

## 사용법

1. 스크린샷이나 영수증 사진을 고른다. 파일을 끌어다 놓아도 되고, 캡처한 직후라면 이 페이지에서 Ctrl+V(Mac은 ⌘+V)로 바로 붙여 넣을 수 있다.
2. 인식할 언어를 고르고 **글자 읽기**를 누른다. 처음에는 엔진과 언어 데이터를 내려받느라 시간이 조금 더 걸린다.
3. **찾은 정보**에 전화번호, 이메일, 링크, 날짜, 시간, 금액, 사업자등록번호가 종류별로 정리된다. 항목마다 **복사** 버튼이 있다.
4. 영수증이라면 "합계", "결제금액", "총액" 같은 줄에서 찾은 가장 큰 금액을 **합계로 보이는 금액**으로 따로 보여 준다.
5. 아래 **전체 텍스트**에서 잘못 읽힌 글자를 고친 뒤 복사하거나 텍스트 파일로 저장할 수 있다.

## 어떻게 동작하나

글자 인식은 오픈소스 OCR 엔진 [Tesseract](https://github.com/tesseract-ocr/tesseract)를 웹어셈블리로 옮긴 [Tesseract.js](https://github.com/naptha/tesseract.js)가 한다. 엔진이 브라우저 안의 웹 워커에서 돌기 때문에 이미지가 기기 밖으로 나가지 않는다. 너무 큰 이미지는 긴 변이 4,000픽셀이 되도록 줄인 뒤 읽는다.

정보 추출은 인식된 텍스트에 정해진 규칙(정규식)을 적용하는 방식이다.

| 항목 | 찾는 형식 |
|---|---|
| 전화번호 | 010-1234-5678, 02-123-4567, 1588-1234 같은 국내 번호 |
| 이메일 | name@example.com |
| 링크·도메인 | https://로 시작하는 주소, www. 주소, .com·.kr 등으로 끝나는 도메인 |
| 날짜 | 2026.12.27, 2026-12-27, 2026년 12월 27일, 12월 27일 |
| 시간 | 14:30, 14:30:15 |
| 금액 | 12,000원, ₩12,000 |
| 사업자등록번호 | 123-45-67890 |

AI가 문맥을 이해해서 고르는 방식이 아니라서, 형식이 같으면 원하지 않는 숫자도 함께 잡힐 수 있다. 결과를 쓰기 전에 원본 이미지와 한 번 비교하는 것이 좋다.

## 인식률을 높이는 법

- **원본 스크린샷을 쓴다.** 화면을 다시 사진으로 찍은 이미지보다 기기에서 바로 캡처한 이미지가 훨씬 잘 읽힌다.
- **필요한 부분만 자른다.** 광고, 아이콘, 배경 그림이 적을수록 잘못 읽는 글자가 줄어든다.
- **글자가 작으면 확대해서 캡처한다.** 글자 높이가 너무 작으면 숫자 0과 영어 O, 1과 l을 헷갈린다.
- **영수증 사진은 평평하게, 그림자 없이** 찍는다. 구겨지거나 기울어진 부분은 인식률이 크게 떨어진다.
- 영어만 있는 이미지라면 **영어만**을 고르는 편이 더 정확하다.

## 자주 묻는 질문

**이미지가 서버로 올라가나요?**
올라가지 않는다. 인식은 브라우저 안에서 끝난다. 처음에 내려받는 것은 OCR 엔진과 언어 데이터 파일뿐이고, 이미지와 인식 결과는 어디에도 보내지 않는다.

**손글씨도 읽나요?**
Tesseract는 인쇄된 글자에 맞춰 학습된 엔진이라 손글씨는 거의 읽지 못한다.

**표나 여러 단으로 된 화면은요?**
글자는 읽지만 줄 순서가 섞일 수 있다. 필요한 영역만 잘라서 따로 읽으면 순서가 덜 섞인다.

**인식 신뢰도는 무엇인가요?**
엔진이 글자를 얼마나 확신하는지를 평균 낸 값이다. 70% 아래로 나오면 잘못 읽은 글자가 많을 수 있으니 전체 텍스트를 꼭 확인하자.
