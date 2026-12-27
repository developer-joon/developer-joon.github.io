---
title: 구독료 계산기
subtitle: 매달 나가는 구독료를 모아 월·연 합계와 해지하면 아끼는 금액을 계산
summary: 월·연·주 결제와 공유 인원을 1인 월 부담액으로 환산하고, 분류별 합계와 안 쓰는 구독을 정리
description: "OTT·음악·AI·쇼핑 멤버십 구독료를 모아 월·연 합계를 계산합니다. 공유 인원 나누기와 안 쓰는 구독 정리도 됩니다."
category: calc
order: 100
featured_image: 'https://picsum.photos/seed/tools-subscription/1600/900'
scripts:
  - /js/tools/subscription.js
---

<link rel="stylesheet" href="/css/tools/labor-calc.css">
<link rel="stylesheet" href="/css/tools/subscription.css">

<div class="tool-app labor-calc sub-calc" markdown="0">
<form id="sub-form" autocomplete="off">
<fieldset>
<legend>구독 추가</legend>
<div class="labor-grid">
<div><label for="sub-name">서비스 이름</label><input type="text" id="sub-name" maxlength="40" list="sub-names" placeholder="예: 넷플릭스"></div>
<div><label for="sub-price">결제 금액 (원)</label><input type="number" id="sub-price" min="0" step="10" inputmode="numeric" placeholder="예: 13500"></div>
<div><label for="sub-cycle">결제 주기</label><select id="sub-cycle"></select></div>
<div><label for="sub-people">나눠 내는 인원 (명)</label><input type="number" id="sub-people" min="1" step="1" value="1" inputmode="numeric"></div>
<div><label for="sub-category">분류</label><select id="sub-category"></select></div>
<div><label for="sub-usage">얼마나 쓰나</label><select id="sub-usage"></select></div>
</div>
<datalist id="sub-names">
<option value="넷플릭스"><option value="유튜브 프리미엄"><option value="티빙"><option value="쿠팡플레이"><option value="디즈니+"><option value="웨이브"><option value="왓챠"><option value="멜론"><option value="지니뮤직"><option value="스포티파이"><option value="애플 뮤직"><option value="쿠팡 와우"><option value="네이버플러스 멤버십"><option value="배민클럽"><option value="ChatGPT Plus"><option value="Claude Pro"><option value="iCloud+"><option value="Google One"><option value="밀리의 서재"><option value="리디셀렉트">
</datalist>
<div class="tool-row">
<button type="submit" class="tool-btn">추가</button>
<button type="button" class="tool-btn tool-btn--ghost" id="sub-clear">모두 지우기</button>
</div>
<p class="tool-error" id="sub-error" aria-live="polite"></p>
</fieldset>
</form>
<div id="sub-list"></div>
<div class="labor-result" id="sub-result" aria-live="polite"></div>
<p class="tool-muted">입력한 구독 목록은 이 브라우저(localStorage)에만 저장되고 어디에도 보내지 않습니다. 다른 기기나 브라우저에서는 보이지 않습니다.</p>
</div>

## 사용법

1. 서비스 이름, 결제 금액, 결제 주기를 넣고 **추가**를 누른다. 이름 칸에서 자주 쓰는 서비스 이름을 고를 수 있지만, 금액은 직접 넣어야 한다. 요금제와 가격이 자주 바뀌기 때문에 이 도구는 가격을 미리 넣어 두지 않는다.
2. 가족이나 친구와 계정을 나눠 내면 **나눠 내는 인원**에 사람 수를 넣는다. 내가 실제로 부담하는 금액만 계산된다.
3. **얼마나 쓰나**를 솔직하게 고른다. "거의 안 씀"으로 표시한 구독은 해지하면 1년에 얼마를 아끼는지 따로 보여 준다.
4. 목록은 브라우저에 저장되므로 다음에 와도 그대로 남아 있다. 지우려면 줄마다 **삭제**를 누르거나 **모두 지우기**를 누른다.

## 계산 방식

모든 구독을 **1인 월 부담액**으로 바꿔서 더한다.

| 결제 주기 | 월 부담액 |
|---|---|
| 월 결제 | 결제 금액 ÷ 인원 |
| 연 결제 | 결제 금액 ÷ 12 ÷ 인원 |
| 주 결제 | 결제 금액 × (365 ÷ 7 ÷ 12) ÷ 인원 |

주 결제는 한 달을 365 ÷ 7 ÷ 12 ≈ 4.345주로 본다. 1년 합계는 월 합계 × 12, 하루 금액은 1년 합계 ÷ 365다. 원 단위 아래는 버리고 표시한다.

예를 들어 월 17,000원짜리 요금제를 4명이 나눠 내고, 연 99,000원짜리 구독을 혼자 쓰면 월 부담액은 4,250원 + 8,250원 = 12,500원, 1년이면 150,000원이다.

## 내 구독 찾는 법

구독은 결제 수단이 여러 곳에 흩어져 있어서 빠뜨리기 쉽다. 다음 순서로 보면 대부분 찾을 수 있다.

- **iPhone**: 설정 → 맨 위 내 이름 → 구독. App Store로 결제한 구독이 모두 나온다.
- **Android**: Google Play 스토어 → 프로필 → 결제 및 정기 결제 → 정기 결제.
- **카드·계좌 내역**: 최근 두세 달 카드 명세서에서 매달 같은 금액이 빠져나가는 항목을 찾는다. 연 결제는 1년치 명세서를 봐야 보인다.
- **쇼핑·배달 멤버십**: 쇼핑몰, 배달 앱, 통신사 부가서비스는 앱 스토어 목록에 나오지 않는 경우가 많다. 각 앱의 멤버십 메뉴에서 따로 확인한다.

## 자주 묻는 질문

**연 결제로 바꾸면 얼마나 아끼나요?**
서비스마다 연 결제 할인율이 다르다. 같은 서비스를 월 결제와 연 결제로 하나씩 추가해 보면 월 부담액 차이를 바로 비교할 수 있다. 다만 연 결제는 중간에 해지해도 환불 규정이 서비스마다 다르니 먼저 확인하는 것이 좋다.

**무료 체험 중인 구독도 넣어야 하나요?**
무료 체험이 끝나면 자동으로 결제되는 경우가 많다. 체험 종료 후 금액으로 넣어 두면 실제로 나갈 돈을 미리 볼 수 있다.

**입력한 목록은 어디에 저장되나요?**
이 브라우저의 localStorage에만 저장된다. 서버로 보내지 않으며, 브라우저 데이터를 지우거나 시크릿 모드를 닫으면 사라진다.

**계정 공유는 괜찮나요?**
가족 요금제처럼 공유를 허용하는 요금제가 있고, 같은 가구 밖 공유를 제한하는 서비스도 있다. 나눠 내기 전에 각 서비스의 이용약관을 확인해야 한다.
