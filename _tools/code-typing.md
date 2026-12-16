---
title: 코드 타자
subtitle: 진짜 코드처럼 생긴 짧은 스니펫을 따라 치며 손을 푸는 개발자용 타자 게임
summary: JS·Python·SQL·Shell·Go 등 짧은 코드를 들여쓰기까지 그대로 따라 치기. WPM과 정확도 측정.
description: JavaScript, Python, SQL, Shell, Go, Rust 등 짧은 코드 스니펫을 들여쓰기와 기호까지 정확히 따라 치는 개발자용 타자 게임. WPM, 정확도, 오타 하이라이트, 최고 기록 저장.
category: game
order: 10
featured_image: 'https://picsum.photos/seed/tools-code-typing/1600/900'
scripts:
  - /js/tools/code-typing.js
---

<link rel="stylesheet" href="/css/tools/games.css">

<div class="tool-app game" id="ct-app">
<div class="game-options" id="ct-langs" aria-label="언어 선택"></div>
<div class="game-bar">
<div class="game-stat"><span>WPM</span><strong id="ct-wpm">0</strong></div>
<div class="game-stat"><span>정확도</span><strong id="ct-acc">100%</strong></div>
<div class="game-stat"><span>시간</span><strong id="ct-time">0.0초</strong></div>
<div class="game-stat"><span>최고 WPM</span><strong id="ct-best">0</strong></div>
</div>
<div class="ct-lang" id="ct-lang"></div>
<div class="ct-wrap">
<pre class="game-code" id="ct-code" aria-hidden="true"></pre>
<textarea class="ct-input" id="ct-input" aria-label="여기에 코드를 입력하세요" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></textarea>
</div>
<p class="game-msg" id="ct-msg" aria-live="polite"></p>
<div class="tool-row">
<button type="button" class="tool-btn" id="ct-next">다른 코드</button>
<button type="button" class="tool-btn tool-btn--ghost" id="ct-restart">처음부터 다시</button>
</div>
<div class="game-records" id="ct-records"></div>
<div class="game-paused" id="ct-paused" hidden><p>탭을 벗어나 일시정지했습니다.</p><p class="tool-muted">눌러서 돌아온 뒤 이어서 입력하면 시간이 다시 흐릅니다.</p></div>
</div>

## 규칙

- 화면의 코드를 **글자 하나, 공백 하나까지 그대로** 입력합니다. 줄바꿈(↵)은 Enter로 칩니다.
- 들여쓰기 공백도 입력해야 합니다. 줄 앞에서 **Tab** 키를 누르면 그 위치에 필요한 공백만큼 한 번에 채워 줍니다.
- 첫 글자를 치는 순간 시간이 시작되고, 마지막 글자까지 치면 끝납니다.
- 틀린 글자는 빨간색으로 표시됩니다. Backspace로 고칠 수 있지만, 한 번 틀린 타수는 정확도에 그대로 남습니다.
- 붙여넣기와 커서 이동은 막아 두었습니다.

## 점수 계산 방식

- **WPM**: 끝났을 때 맞게 입력된 글자 수를 5로 나눈 값(관례상 단어 1개 = 5글자)을 걸린 분으로 나눕니다. 틀린 채로 남은 글자는 빼고 계산합니다.
- **정확도**: 입력한 전체 타수 중 그 순간 맞게 친 타수의 비율입니다. 지운 글자도 타수에 포함됩니다.
- 최고 WPM과 최근 5개 기록은 이 브라우저의 localStorage에만 저장됩니다. 서버로 보내지 않습니다.

## 이렇게 만들었습니다

스니펫 30여 개는 이 게임을 위해 직접 쓴 짧은 코드입니다. JavaScript, TypeScript, Python, SQL, Shell, Go, Rust, Java, CSS, HTML, YAML이 섞여 있고, 위쪽 버튼으로 한 언어만 골라 연습할 수 있습니다. 실행되는 코드는 아니고, 실제로 자주 치게 되는 괄호·화살표·따옴표·템플릿 문자열 같은 기호를 손에 익히는 데 초점을 맞췄습니다.

입력은 코드 위에 투명하게 겹쳐 둔 textarea가 받습니다. 그래서 휴대폰에서도 코드 영역을 누르면 키보드가 올라옵니다. 다만 모바일 키보드는 자동 수정과 기호 입력이 번거로워서, 데스크톱 키보드에서 하는 편이 훨씬 자연스럽습니다.

## FAQ

**탭 문자로 들여쓰면 안 되나요?**
스니펫은 모두 공백으로 들여쓰기되어 있습니다. Tab 키는 탭 문자를 넣는 대신 필요한 공백 수만큼 채워 주는 단축키로 동작합니다.

**다른 창을 보고 오면 기록이 손해인가요?**
탭이 숨겨지면 시간이 멈추고, 돌아와서 다시 입력하면 이어서 흐릅니다.

**기록을 지우려면?**
브라우저의 사이트 데이터(로컬 저장소)를 지우면 초기화됩니다.
