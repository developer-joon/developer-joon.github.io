---
title: 오늘 뭐 먹지?
subtitle: 조건 몇 개만 고르면 점심 메뉴를 대신 뽑아 드립니다
summary: 종류·가격·매운맛 필터로 점심 메뉴 뽑기, 팀 투표용 후보 3개 복사
description: 한식, 중식, 일식, 분식 등 80여 가지 메뉴에서 국물·면·밥, 가격대, 매운맛, 혼밥 가능 여부로 걸러 점심 메뉴를 랜덤으로 뽑습니다. 최근 먹은 메뉴 제외와 팀 투표용 후보 복사도 지원합니다.
category: game
order: 90
featured_image: 'https://picsum.photos/seed/tools-lunch-picker/1600/900'
scripts:
  - /js/tools/lunch-picker.js
---

<link rel="stylesheet" href="/css/tools/fun.css">

<div class="tool-app lp" markdown="0">
<fieldset class="lp-fieldset">
<legend>종류</legend>
<div id="lp-kinds" class="lp-checks"></div>
</fieldset>
<fieldset class="lp-fieldset">
<legend>형태</legend>
<div id="lp-bases" class="lp-checks"></div>
</fieldset>
<div class="lp-grid">
<div>
<label for="lp-price">가격대</label>
<select id="lp-price">
<option value="3">상관없음</option>
<option value="2">1만5천 원 미만</option>
<option value="1">1만 원 미만</option>
</select>
</div>
<div>
<label for="lp-spicy">매운맛</label>
<select id="lp-spicy">
<option value="any">상관없음</option>
<option value="mild">안 매운 것만</option>
<option value="hot">매운 것만</option>
</select>
</div>
</div>
<div class="lp-checks">
<label class="lp-check"><input type="checkbox" id="lp-solo"> 혼밥 가능한 메뉴만</label>
<label class="lp-check"><input type="checkbox" id="lp-norecent" checked> 최근 5일 동안 결정한 메뉴 제외</label>
</div>
<p id="lp-count" class="tool-muted"></p>
<div id="lp-reel" class="lp-reel" aria-live="polite">
<div id="lp-reel-name" class="lp-reel__name">?</div>
<div id="lp-reel-info" class="lp-reel__info">버튼을 눌러 메뉴를 뽑아 보세요</div>
</div>
<div class="tool-row lp-actions">
<button type="button" class="tool-btn" id="lp-pick">메뉴 뽑기</button>
<button type="button" class="tool-btn tool-btn--ghost" id="lp-decide" disabled>이걸로 결정</button>
<button type="button" class="tool-btn tool-btn--ghost" id="lp-vote">팀 투표용 후보 3개</button>
</div>
<p id="lp-status" class="lp-status" role="status"></p>
<div id="lp-vote-box" class="lp-vote" hidden>
<h3>팀 투표 후보</h3>
<ol id="lp-vote-list"></ol>
<label for="lp-vote-text">공유할 문구</label>
<textarea id="lp-vote-text" readonly rows="6"></textarea>
<div class="tool-row"><button type="button" class="tool-btn" id="lp-copy">문구 복사</button></div>
</div>
<details class="lp-more">
<summary>최근 결정한 메뉴</summary>
<ul id="lp-recent" class="lp-list"></ul>
<button type="button" class="tool-btn tool-btn--ghost" id="lp-clear-recent">기록 지우기</button>
</details>
<details class="lp-more">
<summary>내 메뉴 추가</summary>
<form id="lp-form" class="lp-form">
<label for="lp-c-name">메뉴 이름</label>
<input type="text" id="lp-c-name" maxlength="30" placeholder="예: 회사 앞 국수집" required>
<div class="lp-grid">
<div><label for="lp-c-kind">종류</label><select id="lp-c-kind"></select></div>
<div><label for="lp-c-base">형태</label><select id="lp-c-base"></select></div>
<div><label for="lp-c-price">가격대</label><select id="lp-c-price"></select></div>
<div><label for="lp-c-spicy">매운맛</label><select id="lp-c-spicy"></select></div>
</div>
<label class="lp-check"><input type="checkbox" id="lp-c-solo" checked> 혼밥 가능</label>
<div class="tool-row"><button type="submit" class="tool-btn">추가</button></div>
</form>
<ul id="lp-custom" class="lp-list"></ul>
</details>
</div>

## 사용법

1. 종류(한식·중식·일식·양식·분식·아시안·패스트푸드)와 형태(국물·면·밥·기타)에서 먹고 싶지 않은 것의 체크를 풉니다.
2. 가격대, 매운맛, 혼밥 가능 여부를 고르면 조건에 맞는 메뉴 수가 바로 바뀝니다.
3. **메뉴 뽑기**를 누르면 슬롯머신처럼 메뉴 이름이 돌다가 하나에 멈춥니다. 마음에 안 들면 **다시 뽑기**를 누르세요. 방금 나온 메뉴는 바로 다음 뽑기에서 다시 나오지 않습니다.
4. 정했다면 **이걸로 결정**을 누릅니다. 결정한 메뉴는 기록에 남고, "최근 5일 동안 결정한 메뉴 제외"가 켜져 있으면 5일 동안 뽑기 후보에서 빠집니다.
5. 여럿이 먹을 때는 **팀 투표용 후보 3개**를 누르고 **문구 복사**로 번호가 붙은 후보 목록을 메신저에 붙여 넣으면 됩니다.
6. 단골 가게나 목록에 없는 메뉴는 **내 메뉴 추가**에서 종류·형태·가격대·매운맛을 지정해 넣을 수 있습니다.

## 동작 방식

- 메뉴 목록은 페이지에 내장된 82가지 메뉴입니다. 메뉴마다 종류, 형태, 가격대(3단계), 매운맛(3단계), 혼밥 가능 여부 태그가 붙어 있고, 고른 조건을 모두 만족하는 메뉴만 후보가 됩니다.
- 뽑기는 후보 중 하나를 `Math.random()`으로 고르는 균등 랜덤입니다. 슬롯 애니메이션은 보여 주기용이고, 결과는 애니메이션이 시작하기 전에 이미 정해져 있습니다.
- 운영체제에서 "동작 줄이기(prefers-reduced-motion)"를 켜 두었다면 애니메이션 없이 결과만 바로 보여 줍니다.
- "최근 5일"은 오늘을 포함해 5일입니다. 예를 들어 1월 8일에는 1월 4일부터 8일까지 결정한 메뉴가 빠집니다. 조건에 맞는 메뉴가 전부 최근에 먹은 것뿐이라면 아무것도 안 나오는 대신 제외 없이 뽑고, 그렇다고 안내합니다.
- 결정 기록과 직접 추가한 메뉴는 이 브라우저의 로컬 저장소에만 저장합니다. 지도, 주변 식당 검색 같은 외부 API는 쓰지 않습니다.

## 주의사항

- 가격대와 매운맛, 혼밥 가능 여부는 일반적인 경우를 기준으로 붙인 대략적인 분류입니다. 가게와 지역에 따라 실제 가격과 맛은 다릅니다.
- 다른 브라우저나 기기와는 기록이 공유되지 않습니다.
- 팀 투표는 후보 목록을 복사해 주는 기능까지만 합니다. 투표 집계는 메신저에서 해 주세요.

## 자주 묻는 질문

**같은 메뉴가 계속 나와요.**
조건을 좁히면 후보가 몇 개 안 남아 겹칠 수 있습니다. 조건 아래의 메뉴 수를 확인하고, 자주 먹는 메뉴는 "이걸로 결정"을 눌러 두면 5일 동안 빠집니다.

**추가한 메뉴를 지우고 싶어요.**
"내 메뉴 추가"를 펼치면 추가한 메뉴 옆에 삭제 버튼이 있습니다.

**그냥 아무거나 정해 주는 돌림판은 없나요?**
메뉴가 아니라 이름이나 항목을 직접 넣어 돌리고 싶다면 Tools의 랜덤 뽑기 도구를 쓰면 됩니다.
