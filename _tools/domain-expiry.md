---
title: 도메인 만료일 조회
subtitle: RDAP로 도메인 만료일·등록기관·상태를 조회하고 갱신 알림을 캘린더에 추가
summary: 여러 도메인의 만료일과 남은 일수를 한 번에 확인하고, 갱신 알림 일정(.ics)을 받기
description: "도메인 만료일과 남은 일수, 등록기관, 네임서버를 RDAP로 조회합니다. 여러 개를 한 번에 보고 갱신 알림도 받으세요."
category: dev
order: 190
featured_image: 'https://picsum.photos/seed/tools-domain-expiry/1600/900'
scripts:
  - /js/tools/domain-expiry.js
---

<link rel="stylesheet" href="/css/tools/dev-common.css">
<link rel="stylesheet" href="/css/tools/domain-expiry.css">

<div class="tool-app" markdown="0">
<form id="de-form">
<label for="de-input">도메인 (한 줄에 하나, 최대 20개)</label>
<textarea id="de-input" placeholder="example.com&#10;example.co.kr" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
<div class="tool-row">
<button type="submit" class="tool-btn" id="de-submit">조회</button>
</div>
<p class="tool-muted" id="de-status" aria-live="polite"></p>
</form>
<div id="de-result" aria-live="polite"></div>
<div id="de-ics" hidden>
<label for="de-remind">갱신 알림을 캘린더에 추가</label>
<div class="tool-row">
<select id="de-remind" aria-label="알림 시점"><option value="7">만료 7일 전</option><option value="30" selected>만료 30일 전</option><option value="60">만료 60일 전</option><option value="90">만료 90일 전</option></select>
<button type="button" class="tool-btn tool-btn--ghost" id="de-ics-btn">캘린더 파일(.ics) 받기</button>
</div>
</div>
<p class="tool-muted">조회 요청은 브라우저에서 IANA와 각 도메인 레지스트리의 RDAP 서버로 바로 갑니다. Bread Lab 서버는 거치지 않습니다. 마지막으로 조회한 도메인 목록만 이 브라우저(localStorage)에 남습니다.</p>
</div>

## 사용법

1. 확인할 도메인을 한 줄에 하나씩 넣는다. `https://www.example.com/path`처럼 주소를 통째로 붙여 넣어도 도메인만 뽑아서 쓰고, 맨 앞의 `www.`는 뗀다. 한글 도메인도 된다.
2. **조회**를 누르면 도메인마다 만료일, 남은 일수, 등록일, 등록기관, 상태, 네임서버가 나온다. 결과는 만료가 가까운 순서로 정렬된다.
3. 남은 일수가 30일 이하이면 빨간색, 90일 이하이면 주황색으로 표시된다.
4. **캘린더 파일(.ics) 받기**를 누르면 만료 N일 전에 "도메인 갱신" 일정이 들어간 파일이 내려받아진다. 아이폰 캘린더, Google 캘린더, Outlook에서 열면 일정으로 추가된다. 서버에 알림을 등록하는 방식이 아니어서 가입이 필요 없다.

## 어떻게 조회하나

**RDAP**(Registration Data Access Protocol)는 WHOIS를 대신하는 도메인 등록 정보 조회 표준이다. 결과가 JSON 형식으로 정해져 있어서 레지스트리마다 제각각이던 WHOIS 텍스트보다 읽기 쉽고, ICANN은 gTLD 레지스트리와 등록기관에 RDAP 제공을 요구하고 있다.

이 도구는 다음 순서로 조회한다.

1. IANA가 공개하는 [RDAP 부트스트랩 목록](https://data.iana.org/rdap/dns.json)에서 도메인의 최상위 도메인(.com, .kr, .ai 등)을 담당하는 RDAP 서버를 찾는다.
2. 그 서버에 `/domain/도메인` 요청을 보내고, 응답의 `events`에서 `expiration`(만료), `registration`(등록), `last changed`(최근 변경) 날짜를 꺼낸다.
3. `blog.example.com`처럼 하위 도메인을 넣으면 먼저 그대로 조회하고, 없으면 `example.com`으로 한 단계 줄여서 다시 조회한다.

날짜는 한국 시간 기준으로 표시하고, 남은 일수는 지금 시각부터 만료 시각까지를 24시간 단위로 내림한 값이다.

## 조회가 안 되는 경우

- **최상위 도메인이 RDAP를 지원하지 않을 때**: IANA 목록에 RDAP 서버가 없는 국가 도메인이 있다. 이때는 해당 국가 레지스트리의 WHOIS 페이지에서 확인해야 한다.
- **등록되지 않은 도메인**: 레지스트리가 "없음"으로 응답하면 등록 정보를 찾지 못했다고 표시한다. 누구나 등록할 수 있는 상태일 수도 있지만, 등록 가능 여부는 등록기관에서 다시 확인해야 한다.
- **레지스트리 서버 오류**: 일부 레지스트리는 짧은 시간에 요청이 많으면 잠시 막는다. 조금 뒤에 다시 시도하면 된다.

## 자주 묻는 질문

**만료일이 지나면 바로 도메인을 잃나요?**
대부분의 gTLD는 만료 후에도 등록기관에 따라 일정 기간 갱신할 수 있는 유예 기간이 있고, 그 뒤 복구 기간을 거쳐 삭제된다. 기간과 복구 비용은 등록기관과 도메인 종류마다 다르므로, 만료가 가까우면 기다리지 말고 등록기관에서 바로 갱신하는 것이 안전하다.

**자동 갱신을 켜 뒀는데도 확인해야 하나요?**
등록된 카드가 만료됐거나 결제가 실패하면 자동 갱신이 되지 않는다. 만료 30~60일 전에 한 번 확인해 두면 사고를 막을 수 있다.

**만료일이 등록기관 화면과 다르게 나와요.**
이 도구는 레지스트리 RDAP 응답을 보여 준다. 갱신 직후에는 반영이 늦을 수 있고, 일부 등록기관은 화면에 자체 기준 날짜를 표시하기도 한다. 갱신 여부는 등록기관 계정에서 최종 확인한다.

**등록자 이름이나 연락처는 왜 안 나오나요?**
개인정보 보호 정책에 따라 대부분의 레지스트리가 RDAP 응답에서 등록자 정보를 가린다. 이 도구도 등록자 정보는 표시하지 않는다.
