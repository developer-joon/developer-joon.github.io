---
title: 한글 타자 연습
subtitle: 자리 연습부터 짧은 글까지, 두벌식 타수와 정확도를 바로 확인
summary: 두벌식 자리·낱말·짧은 글 연습. 타수와 정확도, 최고 기록 저장
description: 두벌식 자판 그림을 보며 기본 자리, 윗줄, 아랫줄을 익히고 낱말과 짧은 글로 타수(타/분)와 정확도를 측정하는 한글 타자 연습. 설치 없이 브라우저에서 바로 쓸 수 있습니다.
category: game
order: 80
featured_image: 'https://picsum.photos/seed/tools-hangul-typing/1600/900'
scripts:
  - /js/tools/hangul-typing.js
---

<link rel="stylesheet" href="/css/tools/fun.css">

<div class="tool-app ht" markdown="0">
<div class="tool-row fun-tabs" role="group" aria-label="연습 종류">
<button type="button" class="tool-btn tool-btn--ghost" data-ht-mode="drill" aria-pressed="true">자리 연습</button>
<button type="button" class="tool-btn tool-btn--ghost" data-ht-mode="word" aria-pressed="false">낱말 연습</button>
<button type="button" class="tool-btn tool-btn--ghost" data-ht-mode="sentence" aria-pressed="false">짧은 글 연습</button>
</div>
<p class="tool-muted fun-mobile-note">휴대폰 화상 키보드는 자판 위치가 달라 정확한 측정이 어렵습니다. 물리 키보드 사용을 권장하며, 자리 연습은 물리 키보드에서만 동작합니다.</p>
<div id="ht-drill">
<label for="ht-stage">단계</label>
<select id="ht-stage">
<option value="home">1단계: 기본 자리 (ㅁㄴㅇㄹㅎ ㅗㅓㅏㅣ)</option>
<option value="top">2단계: 윗줄 (ㅂㅈㄷㄱㅅ ㅛㅕㅑㅐㅔ)</option>
<option value="bottom">3단계: 아랫줄 (ㅋㅌㅊㅍ ㅠㅜㅡ)</option>
<option value="all">4단계: 전체 + 쌍자음 (Shift)</option>
</select>
<div id="ht-pad" class="ht-pad" tabindex="0" role="application" aria-label="자리 연습 입력 영역. 여기를 누른 뒤 표시된 자모의 키를 누르세요.">
<div id="ht-strip" class="ht-strip" aria-live="polite"></div>
<p class="tool-muted">이 상자를 클릭한 뒤 가운데 강조된 자모의 키를 누르세요. 한/영 상태와 관계없이 키 위치로 판정합니다.</p>
</div>
<div id="ht-keyboard" class="ht-kb" aria-hidden="true"></div>
</div>
<div id="ht-text" hidden>
<div id="ht-target" class="ht-target" aria-live="polite"></div>
<label for="ht-input">여기에 입력 (Enter로 다음 줄)</label>
<input type="text" id="ht-input" lang="ko" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
</div>
<div class="ht-stats">
<div><span class="tool-muted">진행</span><strong id="ht-progress">0 / 0</strong></div>
<div><span class="tool-muted">타수 (타/분)</span><strong id="ht-cpm">0</strong></div>
<div><span class="tool-muted">정확도</span><strong id="ht-acc">-</strong></div>
<div><button type="button" class="tool-btn" id="ht-restart">다시 시작</button></div>
</div>
<p id="ht-result" class="ht-result" role="status" hidden></p>
<details class="ht-best-wrap">
<summary>최고 기록 (이 브라우저에만 저장)</summary>
<table class="tool-table">
<thead><tr><th>연습</th><th>타수</th><th>정확도</th><th>날짜</th></tr></thead>
<tbody id="ht-best"></tbody>
</table>
</details>
</div>

## 사용법

1. **자리 연습**: 단계를 고르고 입력 상자를 클릭한 뒤, 가운데 강조된 자모의 키를 누릅니다. 아래 두벌식 자판 그림에서 눌러야 할 키(쌍자음이면 Shift도)가 파란색으로 표시됩니다. 틀린 키를 누르면 그 키가 잠깐 빨갛게 깜빡이고, 맞는 키를 누를 때까지 다음으로 넘어가지 않습니다. 한 판은 40타입니다.
2. **낱말 연습**: 낱말 10개가 차례로 나옵니다. 입력하고 Enter를 누르면 다음 낱말로 넘어갑니다. 마지막 글자까지 다 쳤다면 Enter 없이도 글자가 확정되는 순간 넘어갑니다.
3. **짧은 글 연습**: 속담과 일상 문장 5개를 칩니다. 맞게 친 글자는 초록색, 틀린 글자는 빨간 배경으로 표시되고, 조합 중인 글자는 회색 밑줄로 보입니다.
4. 한 판이 끝나면 타수와 정확도가 나오고, 정확도 90% 이상이면 연습 종류별 최고 기록으로 저장됩니다.

## 타수는 이렇게 셉니다

타수는 **1분 동안 맞게 친 자모 키 입력 수**입니다. 글자 수가 아니라 두벌식 자판에서 실제로 누른 키 수로 셉니다.

- 기본 자음과 홑모음은 1타입니다. 예: `가` = ㄱ+ㅏ = 2타
- 받침도 한 타씩 셉니다. 예: `닭` = ㄷ+ㅏ+ㄹ+ㄱ = 4타 (겹받침 ㄺ은 ㄹ, ㄱ 두 키)
- 쌍자음 ㄲ ㄸ ㅃ ㅆ ㅉ와 ㅒ ㅖ는 Shift를 누른 채 키 하나를 누르므로 **1타**로 셉니다. Shift 자체는 세지 않습니다. 예: `까` = 2타, `있` = ㅇ+ㅣ+ㅆ = 3타
- 두 키를 이어 쳐야 하는 겹모음(ㅘ ㅙ ㅚ ㅝ ㅞ ㅟ ㅢ)은 2타입니다. 예: `왜` = ㅇ+ㅗ+ㅐ = 3타
- 띄어쓰기, 문장부호, 숫자는 1타입니다.

틀린 글자의 타수는 더하지 않습니다. 시간은 첫 입력을 한 순간부터 마지막 줄을 끝낼 때까지 잽니다. 정확도는 `맞게 친 글자 수 ÷ (목표 글자 수와 입력한 글자 수 중 큰 값)`으로, 빠뜨린 글자와 더 친 글자 모두 오타로 들어갑니다. 자리 연습의 정확도는 `맞은 키 ÷ 전체 누른 키`입니다.

다른 타자 연습 프로그램은 계산 방식(Shift를 1타로 세는지, 오타를 빼는지 등)이 달라서 숫자를 그대로 비교하기는 어렵습니다.

## 한글 입력기(IME)와 함께 동작하는 방식

낱말·짧은 글 연습은 운영체제의 한글 입력기를 그대로 씁니다. 한글은 `ㄷ → 다 → 달 → 닭`처럼 글자가 조합되는 동안 계속 바뀌기 때문에, 브라우저의 `compositionstart`, `compositionupdate`, `compositionend` 이벤트로 지금 조합 중인지를 추적합니다.

- 조합이 끝난 글자는 목표 글자와 음절 단위로 비교합니다.
- 조합 중인 마지막 글자는 아직 틀렸다고 보지 않습니다. 예를 들어 `다리`를 치는 중에 화면에 `달`이 보이는 건 다음에 `ㅣ`를 치면 `다리`가 되기 때문에 정상입니다. 그래서 조합 중인 글자의 키 순서가 목표 문장의 키 순서와 앞부분이 일치하면 회색(조합 중)으로, 이미 어긋났다면 빨간색으로 표시합니다.
- Enter를 조합 도중에 누르면 브라우저마다 이벤트 순서가 다릅니다(Chrome은 Enter가 먼저, Safari는 조합 종료가 먼저). 조합이 확정된 뒤에 다음 줄로 넘어가도록 두 경우를 모두 처리합니다.

자리 연습은 입력기를 거치지 않고 키보드의 **물리 키 위치**(`KeyboardEvent.code`)로 판정합니다. 그래서 한/영 전환 상태와 상관없이 `F` 위치를 누르면 ㄹ로 인식합니다.

## 주의사항

- 휴대폰과 태블릿의 화상 키보드는 자판 배열과 자동 완성 동작이 제각각이라 타수가 정확하지 않을 수 있습니다. 자리 연습은 물리 키 정보를 쓰기 때문에 화상 키보드에서는 동작하지 않습니다.
- 붙여 넣기는 막아 두었습니다.
- 최고 기록은 이 브라우저의 로컬 저장소에만 남고, 서버로 전송하지 않습니다.
- 연습 문장은 속담과 직접 쓴 일상 문장입니다.

## 자주 묻는 질문

**세벌식 자판도 되나요?**
낱말·짧은 글 연습은 완성된 글자를 비교하므로 세벌식으로 쳐도 판정은 됩니다. 다만 타수는 두벌식 기준으로 세고, 자리 연습과 자판 그림은 두벌식 전용입니다.

**맞게 친 것 같은데 빨간색으로 나와요.**
조합 중인 글자가 목표와 어긋나는 순간 빨간색으로 바뀝니다. 예를 들어 `닭`을 치려는데 `닥`이 되면 받침 순서가 달라 빨간색이 됩니다. 지우고 다시 치면 됩니다.

**최고 기록을 지우고 싶어요.**
브라우저 설정에서 이 사이트의 저장 데이터를 삭제하면 지워집니다.
