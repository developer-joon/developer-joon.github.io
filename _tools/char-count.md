---
title: 글자수 세기
subtitle: 공백 포함·제외 글자수, 바이트, 원고지 매수까지 한 번에
summary: 자소서용 목표 글자수 진행 바, 공백 포함/제외, 바이트, 원고지 매수
description: 자기소개서와 리포트용 글자수 세기. 공백 포함·제외 글자수, 줄 수, 단어 수, UTF-8 바이트와 한글 2바이트 기준 바이트, 200자 원고지 매수, 목표 글자수 진행 바를 브라우저에서 바로 계산합니다.
category: calc
order: 20
featured_image: 'https://picsum.photos/seed/tools-char-count/1600/900'
scripts:
  - /js/tools/char-count.js
---

<link rel="stylesheet" href="/css/tools/life.css">

<div class="tool-app" id="cc-app">
<label for="cc-text">글을 붙여 넣거나 입력하세요</label>
<textarea id="cc-text" class="cc-text" placeholder="여기에 자기소개서나 글을 입력하면 바로 세어 줍니다."></textarea>
<div class="tool-row"><span class="tool-muted" id="cc-saved" aria-live="polite"></span><button type="button" class="tool-btn tool-btn--ghost" id="cc-clear">지우기</button></div>
<div class="life-grid">
<div class="life-stat"><span>공백 포함</span><strong id="cc-with">0</strong><small>자</small></div>
<div class="life-stat"><span>공백 제외</span><strong id="cc-without">0</strong><small>자 (띄어쓰기·줄바꿈 제외)</small></div>
<div class="life-stat"><span>줄 수</span><strong id="cc-lines">0</strong><small>줄</small></div>
<div class="life-stat"><span>단어 수</span><strong id="cc-words">0</strong><small>공백 기준</small></div>
<div class="life-stat"><span>UTF-8 바이트</span><strong id="cc-utf8">0</strong><small>한글 1자 = 3바이트</small></div>
<div class="life-stat"><span>한글 2바이트 기준</span><strong id="cc-legacy">0</strong><small>EUC-KR 방식, 영문·숫자 1바이트</small></div>
<div class="life-stat"><span>200자 원고지</span><strong id="cc-pages">0</strong><small>매 (근사치)</small></div>
</div>
<fieldset>
<legend>목표 글자수</legend>
<div class="tool-row">
<button type="button" class="tool-btn tool-btn--ghost" data-goal="500">500자</button>
<button type="button" class="tool-btn tool-btn--ghost" data-goal="1000">1,000자</button>
<button type="button" class="tool-btn tool-btn--ghost" data-goal="1500">1,500자</button>
<button type="button" class="tool-btn tool-btn--ghost" data-goal="2000">2,000자</button>
</div>
<div class="tool-row">
<label class="life-inline" for="cc-target">직접 입력 <input type="number" id="cc-target" min="0" step="50" value="1000"></label>
<label class="life-inline" for="cc-basis">기준 <select id="cc-basis"><option value="with">공백 포함</option><option value="without">공백 제외</option></select></label>
</div>
<div class="cc-progress" id="cc-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="목표 글자수 진행률"><div></div></div>
<p class="tool-muted" id="cc-goal" aria-live="polite"></p>
</fieldset>
</div>

## 사용법

1. 입력 칸에 글을 붙여 넣거나 직접 쓰면 숫자가 바로 바뀝니다. 버튼을 누를 필요가 없습니다.
2. 자기소개서 문항에 글자수 제한이 있으면 **목표 글자수**에서 500·1,000·1,500·2,000자 중 하나를 누르거나 직접 입력합니다. 회사가 공백 포함인지 제외인지 안내했다면 **기준**도 맞춰 둡니다.
3. 쓰던 글은 이 브라우저의 로컬 저장소에 자동 저장됩니다. 탭을 닫았다 다시 열어도 이어서 쓸 수 있고, **지우기**를 누르면 입력 내용과 저장본이 함께 지워집니다.

## 어떻게 세나요

- **공백 포함**은 띄어쓰기와 줄바꿈까지 모두 1자로 셉니다. 이모지나 결합 문자는 화면에 보이는 한 글자를 1자로 세도록 브라우저의 `Intl.Segmenter`를 사용합니다.
- **공백 제외**는 띄어쓰기, 탭, 줄바꿈을 뺀 글자수입니다.
- **UTF-8 바이트**는 웹과 대부분의 데이터베이스가 쓰는 방식으로, 한글 한 글자가 3바이트, 영문·숫자가 1바이트입니다.
- **한글 2바이트 기준**은 예전 EUC-KR 인코딩처럼 한글과 특수문자를 2바이트, 영문·숫자·기본 기호를 1바이트로 계산합니다. 일부 채용 사이트나 문자 메시지(SMS 90바이트) 제한이 이 방식을 씁니다. 줄바꿈은 1바이트로 계산합니다.
- **200자 원고지 매수**는 한 줄 20칸, 10줄을 1매로 보고, 줄바꿈이 있으면 다음 줄에서 새로 시작한다고 가정한 근사치입니다. 실제 원고지 작성법(문단 첫 칸 비우기, 문장부호 칸 처리)은 반영하지 않습니다.

## 주의사항

채용 사이트마다 줄바꿈을 1자로 셀지 2자로 셀지, 특수문자를 몇 바이트로 볼지가 다릅니다. 제출 직전에는 지원하는 사이트의 입력 칸에 붙여 넣어 최종 글자수를 한 번 더 확인하세요. 입력한 글은 서버로 전송되지 않습니다.

## 자주 묻는 질문

**자소서 1,000자는 보통 공백 포함인가요?**
대부분 채용 사이트는 공백 포함으로 세지만, 공고에 "공백 제외"라고 적힌 경우도 있습니다. 공고 문구를 먼저 확인하고 기준을 바꿔 보세요.

**줄바꿈도 글자수에 들어가나요?**
이 도구에서는 공백 포함 글자수에 줄바꿈을 1자로 넣습니다. 일부 사이트는 줄바꿈을 2자(`\r\n`)로 세기 때문에 몇 글자 차이가 날 수 있습니다.

**자동 저장된 글은 어디에 있나요?**
이 브라우저의 localStorage에만 있습니다. 다른 기기나 다른 브라우저에서는 보이지 않고, 시크릿 모드에서는 저장되지 않을 수 있습니다.
