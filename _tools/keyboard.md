---
title: 키보드 테스트
subtitle: 키가 제대로 눌리는지, 채터링·동시 입력(롤오버)까지 브라우저에서 확인
summary: 화면 키보드로 키 입력 확인, 채터링 감지, N키 롤오버 측정
description: 키보드의 모든 키가 눌리는지 화면 배열로 확인하는 키보드 테스트. 한국어 106키·ANSI 104키·Mac 배열을 지원하고 key·code·keyCode, 오토리피트, 채터링, N키 롤오버 동시 입력 개수를 보여 줍니다.
category: device
order: 20
featured_image: 'https://picsum.photos/seed/tools-keyboard/1600/900'
scripts:
  - /js/tools/keyboard.js
---

<link rel="stylesheet" href="/css/tools/keyboard.css">

<div class="tool-app kb-app">
<div class="tool-row kb-controls">
<label class="kb-inline" for="kb-layout">배열
<select id="kb-layout">
<option value="ko">한국어 106키</option>
<option value="ansi">ANSI 104키 (US)</option>
</select>
</label>
<label class="kb-inline"><input type="checkbox" id="kb-mac"> Mac 배열</label>
<label class="kb-inline" for="kb-chatter-ms">채터링 기준
<input type="number" id="kb-chatter-ms" min="5" max="500" step="5" value="50"> ms
</label>
<button type="button" class="tool-btn tool-btn--ghost" id="kb-reset">초기화</button>
</div>
<div id="kb-area" class="kb-area" tabindex="0" role="application" aria-label="키보드 테스트 영역. 여기를 누른 뒤 키를 입력하세요.">
<p class="kb-focus-hint" id="kb-focus-hint">여기를 클릭(또는 Tab으로 이동)한 뒤 키를 눌러 보세요</p>
<div id="kb-board" class="kb-board" aria-hidden="true"></div>
</div>
<div class="kb-stats">
<div class="kb-stat"><span>테스트한 키</span><strong id="kb-tested">0 / 0</strong></div>
<div class="kb-stat"><span>지금 누른 키</span><strong id="kb-now">0</strong></div>
<div class="kb-stat"><span>최대 동시 입력</span><strong id="kb-max">0</strong></div>
<div class="kb-stat"><span>오토리피트</span><strong id="kb-repeat">0</strong></div>
<div class="kb-stat"><span>채터링 의심</span><strong id="kb-chatter">0</strong></div>
</div>
<table class="tool-table kb-last">
<tbody>
<tr><th>key</th><td id="kb-key">-</td><th>code</th><td id="kb-code">-</td></tr>
<tr><th>keyCode</th><td id="kb-keycode">-</td><th>location</th><td id="kb-location">-</td></tr>
<tr><th>modifiers</th><td id="kb-mods">-</td><th>repeat</th><td id="kb-isrepeat">-</td></tr>
<tr><th>지금 눌린 키</th><td colspan="3" id="kb-held">-</td></tr>
</tbody>
</table>
<p class="tool-muted">채터링 기록 (같은 키가 기준 시간 안에 다시 눌린 경우)</p>
<ul id="kb-chatter-log" class="kb-log"><li class="tool-muted">아직 없음</li></ul>
<p class="tool-muted">키 입력은 이 페이지 안에서만 처리하고 어디에도 저장하거나 보내지 않습니다.</p>
</div>

## 사용법

1. 회색 테스트 영역을 클릭해 포커스를 줍니다. 테두리가 파랗게 바뀌면 입력을 받을 준비가 된 것입니다.
2. 키를 하나씩 눌러 봅니다. 누르고 있는 동안은 진한 색, 한 번이라도 눌린 키는 초록색으로 남습니다. 끝까지 회색으로 남는 키가 있다면 그 키의 신호가 브라우저까지 오지 않는 것입니다.
3. **동시 입력(롤오버)**: 여러 키를 한꺼번에 누르고 "최대 동시 입력" 숫자를 봅니다. 게임에서 자주 쓰는 조합(W+A+Shift+Space 등)을 눌러 보면 키보드가 몇 개까지 인식하는지 알 수 있습니다.
4. **채터링**: 한 번만 눌렀는데 기준 시간(기본 50ms) 안에 같은 키가 다시 눌린 것으로 잡히면 "채터링 의심"으로 기록합니다. 의심 키는 빨간 테두리로 표시됩니다.

테스트 영역에 포커스가 있을 때만 Tab, Space, 방향키, Backspace, F1~F10 같은 키의 기본 동작(스크롤, 포커스 이동, 새로고침 등)을 막습니다. 영역 밖을 클릭하면 평소처럼 동작합니다. F11·F12와 Ctrl/⌘ 조합 단축키는 막지 않습니다.

## 표시되는 값

- **key**: 그 키로 입력된 문자나 키 이름입니다. 한글 입력기가 켜져 있으면 `Process`로 나올 수 있습니다.
- **code**: 배열과 상관없는 물리적인 키 위치 이름(`KeyA`, `ShiftLeft` 등)입니다. 화면 키보드는 이 값으로 키를 찾아 불을 켭니다.
- **keyCode**: 오래된 숫자 코드입니다. 표준에서는 더 이상 권장하지 않지만 예전 코드와 비교할 때 참고용으로 보여 줍니다. 한글 조합 중에는 229가 나옵니다.
- **location**: 같은 키가 둘 이상일 때 왼쪽(1)·오른쪽(2)·숫자패드(3)를 구분합니다.
- **repeat**: 키를 누르고 있어서 OS가 자동으로 반복 입력을 보낸 경우 `true`입니다. 오토리피트는 채터링으로 세지 않습니다.

## 브라우저 지원

`KeyboardEvent.code`를 지원하는 최신 Chrome, Edge, Firefox, Safari에서 동작합니다. 다만 몇 가지 키는 브라우저까지 신호가 오지 않습니다.

- Fn 키, 일부 미디어 키, 키보드 자체 기능 키는 키보드 안에서 처리되어 이벤트가 생기지 않습니다.
- Windows의 Win 키 조합, Mac의 ⌘+Tab 같은 OS 단축키는 OS가 먼저 가져갑니다.
- 한/영·한자 키는 키보드와 OS 설정에 따라 `Lang1`/`Lang2`로 오기도 하고 오른쪽 Alt/Ctrl(`AltRight`/`ControlRight`)로 오기도 합니다. 한국어 배열에는 네 키를 모두 그려 두었으니 실제로 불이 켜지는 쪽을 보면 됩니다.
- Mac에서는 ⌘ 키를 누르고 있는 동안 다른 키의 keyup 이벤트가 오지 않는 브라우저 동작이 있어, ⌘를 뗄 때 눌린 키 목록을 비웁니다.

## 개인정보

입력한 키는 화면 표시와 개수 세기에만 쓰고 저장하거나 전송하지 않습니다. 비밀번호처럼 민감한 내용을 굳이 입력할 필요는 없습니다.

## 자주 묻는 질문

**최대 동시 입력이 6에서 멈춥니다.**
USB 키보드의 기본 전송 방식(Boot 프로토콜)은 일반 키를 한 번에 6개까지만 보내는 경우가 많습니다. "NKRO"를 지원하는 키보드는 키보드 설정에서 켜야 6개 이상 인식하기도 합니다. 일부 저가형 키보드는 특정 조합에서 3~4개만 인식하는데(고스팅), 이때는 키 조합을 바꿔 보면 차이가 드러납니다.

**키를 한 번 눌렀는데 두 번 입력됩니다.**
"채터링 의심" 기록에 같은 키가 반복해서 나온다면 스위치 접점 불량일 수 있습니다. 기준 시간을 30ms 정도로 낮춰도 계속 잡히는지 확인해 보세요. 빠르게 연타하면 정상 키도 잡힐 수 있으므로 한 번씩 천천히 눌러 보는 것이 좋습니다.

**특정 키만 반응하지 않습니다.**
다른 키보드나 다른 컴퓨터에서도 같은 결과인지 확인하세요. 키보드 매핑 프로그램(Karabiner, PowerToys 등)이 키를 바꾸고 있으면 다른 code로 들어올 수 있습니다.
