---
title: 티켓팅 서버시간
subtitle: 예매 사이트의 서버 시계를 밀리초 단위로 추정하고, 오픈 시각까지 카운트다운합니다
summary: 예매 사이트·임의 도메인의 서버시간을 ms 단위로 추정하고 도메인별 공유 메시지까지
description: NOL 티켓(인터파크), 멜론티켓, YES24 티켓, 티켓링크, 코레일, SRT는 물론 직접 입력한 도메인의 서버시간을 Date 헤더와 왕복 지연 보정으로 밀리초 단위까지 추정하고, 오픈 시각 카운트다운과 도메인별 공유 메시지를 제공합니다.
category: ticket
order: 10
featured_image: 'https://picsum.photos/seed/tools-server-time/1600/900'
scripts:
  - /js/tools/server-time.js
---

<link rel="stylesheet" href="/css/tools/server-time.css">

<div class="tool-app">
<label for="st-site">예매 사이트</label>
<div class="tool-row">
<select id="st-site"></select>
<button type="button" class="tool-btn" id="st-sync">다시 맞추기</button>
</div>
<div class="tool-row" id="st-host-row" hidden>
<input type="text" id="st-host" placeholder="예: ticket.example.com 또는 https://ticket.example.com/..." autocomplete="off" spellcheck="false" aria-label="도메인 또는 주소">
<button type="button" class="tool-btn" id="st-host-go">맞추기</button>
</div>
<div class="st-clock" id="st-clock">
<div class="st-clock__site" id="st-site-label"></div>
<div class="st-clock__time" id="st-time">--:--:--.---</div>
<div class="st-clock__date tool-muted" id="st-date"></div>
</div>
<p id="st-status" class="tool-muted" role="status"></p>
<table class="tool-table st-stats">
<tr><th>이 기기 시계 (KST)</th><td id="st-device">-</td></tr>
<tr><th>이 기기와의 차이</th><td id="st-offset">-</td></tr>
<tr><th>추정 오차</th><td id="st-error">-</td></tr>
<tr><th>왕복 지연</th><td id="st-rtt">-</td></tr>
<tr><th>참고: 기기 시계 vs Supabase 서버</th><td id="st-fn">-</td></tr>
</table>
<label for="st-target">오픈 시각 (KST, 초 단위까지)</label>
<div class="tool-row">
<input type="time" id="st-target" step="1">
<label class="st-check"><input type="checkbox" id="st-beep"> 소리</label>
<label class="st-check"><input type="checkbox" id="st-flash"> 화면 깜빡임</label>
<button type="button" class="tool-btn tool-btn--ghost" id="st-beep-test">소리 테스트</button>
</div>
<div class="st-countdown" id="st-countdown" aria-live="off"></div>
<p class="tool-muted">오픈 10초 전과 정각에 알립니다. 소리는 브라우저 정책상 페이지를 한 번 클릭하거나 '소리 테스트'를 누른 뒤부터 납니다. 탭이 가려져 있으면 알림이 늦거나 울리지 않을 수 있습니다.</p>
<div class="st-board">
<p><strong id="st-board-title">공유 메시지</strong></p>
<form id="st-board-form" class="tool-row">
<input type="text" id="st-nick" maxlength="12" placeholder="닉네임 (선택, 12자)" aria-label="닉네임" autocomplete="off">
<input type="text" id="st-msg" maxlength="100" placeholder="한마디 (100자, 링크 불가)" aria-label="메시지" autocomplete="off" required>
<button type="submit" class="tool-btn">남기기</button>
</form>
<p id="st-board-status" class="tool-muted" role="status"></p>
<ul id="st-board-list" class="st-board__list"></ul>
<p class="tool-muted">같은 도메인을 보고 있는 사람끼리 남기는 익명 메시지입니다. 7일이 지나면 보이지 않고, 운영자가 부적절하다고 판단한 메시지는 예고 없이 삭제할 수 있습니다.</p>
</div>
</div>

## 사용법

1. 예매 사이트를 고릅니다. 목록에 없으면 **직접 입력…**을 고르고 도메인(`ticket.example.com`)이나 주소를 붙여 넣은 뒤 **맞추기**를 누릅니다. 고르는 즉시 몇 초 동안 측정해서 그 사이트의 서버 시각을 맞춥니다.
2. 큰 시계가 추정한 서버 시각입니다. 표에서 이 기기 시계와 몇 초 차이가 나는지, 추정 오차가 얼마인지 확인합니다.
3. 오픈 시각(예: `20:00:00`)을 입력하면 서버 시각 기준으로 남은 시간을 보여 줍니다. 소리나 화면 깜빡임을 켜 두면 10초 전과 정각에 알려 줍니다.
4. 오래 켜 두었거나 노트북을 잠자기에서 깨웠다면 오픈 몇 분 전에 **다시 맞추기**를 한 번 누릅니다.
5. 아래 **공유 메시지**에는 같은 도메인을 보고 있는 사람끼리 짧은 한마디를 남길 수 있습니다. 목록은 탭이 보일 때 20초마다 새로 고칩니다.

고른 사이트, 직접 입력한 도메인, 오픈 시각, 알림 설정, 닉네임은 이 브라우저의 로컬 저장소에만 저장됩니다. 공유 메시지는 서버에 저장됩니다.

## 동작 원리

### 왜 서버를 거치나

웹 서버는 응답마다 `Date` 헤더에 자기 시계 기준 현재 시각을 적어 보냅니다. 서버시간 확인은 결국 이 헤더를 읽는 일입니다. 그런데 브라우저는 다른 사이트 응답의 헤더를 자바스크립트에 보여 주지 않습니다(CORS). 그래서 이 페이지는 Bread Lab의 Supabase Edge Function을 통해 요청합니다. 함수가 예매 사이트에 `HEAD` 요청을 한 번 보내고, 받은 `Date` 헤더와 함께 **자기가 요청을 시작한 시각과 응답을 받은 시각**을 돌려줍니다.

목록에 있는 사이트는 확인을 마친 주소로 요청합니다. 직접 입력한 도메인은 `https://도메인/` 한 곳에만 요청하고, 응답에서 `Date` 헤더 하나만 돌려줍니다. 본문이나 다른 헤더는 돌려주지 않고, 리다이렉트도 따라가지 않습니다. 함수가 남의 내부망을 들여다보는 통로가 되지 않도록 다음은 막습니다.

- IP 주소를 직접 쓴 경우(`127.0.0.1`, `2130706433`, `0x7f.1` 같은 변형 표기, IPv6 포함)
- `localhost`, `.local`, `.internal` 같은 내부용 이름과 점이 없는 한 단어 이름
- 기본 포트(443)가 아닌 주소, 아이디·비밀번호가 들어간 주소
- DNS로 조회한 주소가 사설망·루프백·링크 로컬·CGNAT·클라우드 메타데이터 대역인 도메인

요청 수도 제한합니다. 한 사람(IP 기준)은 1분에 60번, 한 사이트에는 모든 사용자를 합쳐 1분에 300번까지만 요청합니다. IP 주소는 저장하지 않고, 비밀 값을 섞은 해시로만 셉니다.

### 1초 해상도를 넘어서는 방법

`Date` 헤더는 `Wed, 16 Dec 2026 10:58:30 GMT`처럼 초 단위까지만 적힙니다. 한 번만 보면 실제 서버 시각이 30.000초인지 30.999초인지 알 수 없어서 오차가 최대 1초입니다. 그래서 요청을 여러 번 보내고, 헤더의 초가 바뀌는 순간을 찾아 범위를 좁힙니다.

- 요청 하나마다 "서버가 헤더를 찍은 순간은 이 기기 시계로 대략 언제였나"를 계산합니다. 브라우저에서 잰 왕복 시간에서 함수가 일한 시간을 빼면 순수 네트워크 시간이 남습니다. 가는 길과 오는 길이 같다고 보고 그 절반을 더해 함수가 요청을 받은 시각을 이 기기 시계로 환산하고, 함수가 요청 제한과 DNS를 확인하느라 쓴 시간을 더해 사이트에 요청을 보낸 시각을 구합니다. 거기에 함수가 잰 사이트 응답 시간(요청 시작~응답 도착)을 더하면, 서버가 헤더를 찍은 시각이 들어 있는 작은 구간이 나옵니다.
- 헤더의 초 값은 서버 시각을 내림한 값이므로, 요청 하나가 "서버 시계와 이 기기 시계의 차이는 이 범위 안"이라는 조건 하나를 줍니다. 요청을 거듭할수록 조건들의 교집합이 좁아집니다.
- 다음 요청은 아무 때나 보내지 않습니다. 지금 추정이 맞다면 서버에서 **딱 초가 바뀌는 순간**에 헤더가 찍히도록 시각을 맞춰 보냅니다. 결과가 이전 초로 나오든 다음 초로 나오든 범위가 대략 절반으로 줄어듭니다(이분 탐색).
- 범위의 절반 폭이 15ms 이하가 되거나 10번을 채우면 멈추고, 범위 가운데 값을 추정치로 씁니다.

### 오차를 읽는 법

표의 **추정 오차**는 위에서 좁힌 범위의 절반 폭입니다. 네트워크의 가는 길과 오는 길이 같다는 가정을 깔고 있어서, 실제로는 이 값보다 조금 더 틀릴 수 있습니다. 괄호 안의 값은 그 가정 없이 계산한 최악의 범위입니다. 응답 시간이 짧고 일정할수록 두 값 모두 작아집니다. 첫 요청은 함수가 잠에서 깨어나는 시간이 섞일 수 있어서 가정 없는 범위에만 반영합니다.

**참고: 기기 시계 vs Supabase 서버**는 예매 사이트와 상관없이 이 기기 시계가 얼마나 맞는지 보는 기준값입니다. Supabase 서버 시계는 보통 표준 시각에 동기화되어 있으므로, 여기서 큰 차이가 나면 이 기기 시계 자체가 틀린 것입니다.

## 주의사항

- **매크로가 아닙니다.** 이 도구는 시각을 보여 주고 알려 줄 뿐, 예매 사이트에 로그인하거나 버튼을 누르는 등 어떤 자동 조작도 하지 않습니다. 각 예매 사이트의 이용약관을 지켜 주세요.
- **오차가 있습니다.** 표시된 오차 범위는 추정치이며 정확한 시각을 보장하지 않습니다. 사이트가 여러 대의 서버로 운영되면 서버마다 시계가 조금씩 다를 수 있고, 예매 버튼이 열리는 기준이 웹 서버의 `Date` 헤더와 같은 시계라는 보장도 없습니다.
- 대상 사이트에 부담을 주지 않도록 한 번 맞출 때 최대 10번, 브라우저에서 1분에 최대 30번까지만 요청합니다. 서버에서도 IP당 1분 60번, 사이트당 1분 300번으로 제한합니다. 탭이 가려지면 측정을 멈춥니다.
- 직접 입력한 도메인은 첫 페이지(`/`) 응답 헤더로 시각을 잽니다. 실제 예매 페이지가 다른 서버에서 열린다면 그 서버의 시계와는 다를 수 있습니다.
- 공유 메시지는 익명이지만 남긴 내용은 누구나 볼 수 있습니다. 링크와 도메인 주소, 욕설은 남길 수 없고, 1분에 3개, 하루 20개까지 남길 수 있습니다.
- CDN이 예전 응답을 캐시해서 돌려주면 `Date` 헤더가 몇 시간 전 시각일 수 있습니다. 함수는 `Age` 헤더가 붙은 캐시 응답을 버립니다.
- 사이트 주소나 구조가 바뀌면 일부 사이트가 동작하지 않을 수 있습니다.

## 자주 묻는 질문

**다른 서버시간 사이트와 몇 백 ms씩 다르게 나와요.**
초 단위 `Date` 헤더 하나만 보고 표시하는 방식은 원래 최대 1초까지 차이가 날 수 있습니다. 이 도구는 여러 번 요청해서 초가 바뀌는 순간을 찾기 때문에 결과가 다를 수 있고, 표에 나온 추정 오차 범위가 판단 기준입니다.

**왜 여러 번 요청하나요? 한 번이면 되지 않나요?**
한 번으로는 초 단위까지만 알 수 있습니다. 밀리초 단위로 좁히려면 초가 바뀌는 경계를 여러 번 두드려 봐야 합니다. 대신 요청 수에 상한을 두었습니다.

**목록에 없는 사이트도 쓸 수 있나요?**
네. **직접 입력…**을 고르고 도메인을 넣으면 됩니다. 다만 내부망이나 IP 주소로 연결되는 주소는 막혀 있고, 응답에 `Date` 헤더가 없거나 CDN 캐시 응답만 돌려주는 사이트는 잴 수 없습니다.

**공유 메시지는 어디에 저장되나요?**
Bread Lab의 Supabase 데이터베이스에 도메인, 닉네임, 내용, 작성 시각, 그리고 도배 방지를 위한 IP 해시가 저장됩니다. 화면에는 IP 해시를 보여 주지 않고, 7일이 지난 메시지는 보이지 않습니다.

**휴대폰에서도 되나요?**
됩니다. 다만 모바일 네트워크는 지연이 들쭉날쭉해서 오차 범위가 넓게 나올 수 있습니다. 표의 추정 오차를 보고 판단해 주세요.
