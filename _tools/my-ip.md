---
title: 내 IP 확인
subtitle: 공인 IPv4·IPv6 주소와 브라우저 환경 정보
summary: 내 공인 IP(IPv4·IPv6)와 User-Agent, 언어, 시간대, 화면 정보를 확인
description: 버튼을 누르면 ipify API로 내 공인 IPv4, IPv6 주소를 확인합니다. User-Agent, 언어, 시간대, 화면 해상도 같은 브라우저 정보는 외부 요청 없이 페이지에서 바로 보여 줍니다.
category: dev
order: 100
featured_image: 'https://picsum.photos/seed/tools-my-ip/1600/900'
scripts:
  - /js/tools/my-ip.js
---

<link rel="stylesheet" href="/css/tools/dev-common.css">

<div class="tool-app">
<p class="tool-muted">공인 IP를 알려면 외부 서버가 내 접속 주소를 봐야 합니다. 아래 버튼을 누르면 제3자 서비스인 <a href="https://www.ipify.org/" rel="noopener" target="_blank">ipify</a>(<code>api.ipify.org</code>, <code>api6.ipify.org</code>)로 요청을 보냅니다. Bread Lab 서버는 거치지 않습니다.</p>
<div class="tool-row">
<button type="button" class="tool-btn" id="myip-check">공인 IP 확인</button>
</div>
<div class="tool-table-wrap"><table class="tool-table"><tbody id="myip-ip"></tbody></table></div>
<label>브라우저 정보 (외부 요청 없음)</label>
<div class="tool-table-wrap"><table class="tool-table"><tbody id="myip-info"></tbody></table></div>
<div class="tool-row" id="myip-copy-all"></div>
</div>

## 사용법

**공인 IP 확인**을 누르면 IPv4와 IPv6 주소를 동시에 조회합니다. 네트워크에 IPv6 연결이 없으면 IPv6 칸은 "없음"으로 나옵니다. 아래 브라우저 정보는 페이지를 열자마자 표시되고, 버그 신고나 고객 문의에 붙여 넣을 수 있도록 전체 복사 버튼을 두었습니다.

## 동작 방식

내 컴퓨터는 자신의 공인 IP를 모릅니다. 집이나 회사 네트워크에서는 공유기(NAT)가 사설 IP를 공인 IP로 바꿔서 내보내기 때문입니다. 그래서 외부 서버에 요청을 보내고, 서버가 본 접속 주소를 돌려받는 방법을 씁니다. 이 도구는 CORS를 허용하는 ipify API를 쓰고, `api.ipify.org`는 IPv4로만, `api6.ipify.org`는 IPv6로만 접속하기 때문에 두 주소를 따로 확인할 수 있습니다. 페이지가 자동으로 요청하지 않고, 버튼을 눌렀을 때만 요청합니다.

브라우저 정보는 `navigator.userAgent`, `navigator.languages`, `Intl.DateTimeFormat`, `screen` 같은 브라우저 API에서 읽습니다. Chromium 계열 브라우저는 User-Agent Client Hints(`navigator.userAgentData`)로 브랜드와 플랫폼 정보도 따로 제공해서 함께 표시합니다.

## 주의사항

- 공인 IP 조회 요청에는 당연히 내 IP 주소가 포함되어 ipify 운영사로 전달됩니다. 해당 서비스의 개인정보 정책이 적용됩니다.
- VPN이나 프록시를 쓰고 있으면 VPN 서버의 IP가 표시됩니다.
- 광고·추적 차단 확장 프로그램이 ipify 요청을 막으면 조회에 실패할 수 있습니다.
- 브라우저 정보는 이 페이지에서만 표시하며 어디에도 전송하지 않습니다.

## 자주 묻는 질문

**공유기 설정 화면에 나오는 IP와 다릅니다.**
공유기 관리 화면의 `192.168.x.x` 같은 주소는 내부 네트워크에서만 쓰는 사설 IP입니다. 이 도구는 인터넷 쪽에서 보이는 공인 IP를 보여 줍니다. 통신사가 CGNAT을 쓰면 공유기의 WAN 주소와 여기 나온 주소가 다를 수도 있습니다.

**User-Agent에 적힌 브라우저 버전이 실제와 다릅니다.**
최근 브라우저는 개인정보 보호를 위해 User-Agent 문자열의 운영체제 버전 같은 일부 값을 고정해서 보냅니다. 더 정확한 값은 Client Hints 항목을 참고하세요.
