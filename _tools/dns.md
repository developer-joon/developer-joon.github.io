---
title: DNS 조회
subtitle: Cloudflare·Google DNS-over-HTTPS로 레코드를 바로 확인
summary: A, AAAA, MX, TXT 등 DNS 레코드를 조회하고 두 리졸버 결과를 비교
description: 도메인의 A, AAAA, CNAME, MX, TXT, NS, SOA, CAA, SRV 레코드를 Cloudflare와 Google DNS-over-HTTPS로 조회하고, 두 리졸버 결과를 나란히 비교하는 브라우저 도구입니다.
category: dev
order: 10
featured_image: 'https://picsum.photos/seed/tools-dns/1600/900'
scripts:
  - /js/tools/dns.js
---

<link rel="stylesheet" href="/css/tools/dev-common.css">
<link rel="stylesheet" href="/css/tools/dns.css">

<div class="tool-app">
<form id="dns-form">
<label for="dns-name">도메인</label>
<input type="text" id="dns-name" placeholder="example.com" autocomplete="off" autocapitalize="off" spellcheck="false">
<div class="tool-row">
<select id="dns-type" aria-label="레코드 타입">
<option>A</option><option>AAAA</option><option>CNAME</option><option>MX</option><option>TXT</option><option>NS</option><option>SOA</option><option>CAA</option><option>SRV</option><option>PTR</option><option>HTTPS</option><option>DS</option><option>DNSKEY</option>
</select>
<select id="dns-resolver" aria-label="리졸버">
<option value="cloudflare">Cloudflare</option>
<option value="google">Google</option>
<option value="both">둘 다 비교</option>
</select>
<button type="submit" class="tool-btn">조회</button>
<button type="button" class="tool-btn tool-btn--ghost" id="dns-all">전체 조회</button>
</div>
</form>
<p class="tool-muted">조회 요청은 브라우저에서 선택한 DNS-over-HTTPS 리졸버(Cloudflare 또는 Google)로 바로 갑니다. Bread Lab 서버는 거치지 않습니다.</p>
<div id="dns-result" aria-live="polite"></div>
</div>

## 사용법

1. 조회할 도메인을 입력합니다. `https://example.com/path`처럼 URL을 붙여 넣어도 호스트 이름만 뽑아서 씁니다.
2. 레코드 타입과 리졸버를 고르고 **조회**를 누릅니다. **둘 다 비교**를 고르면 Cloudflare와 Google 결과를 나란히 보여 주고, 값이 같은지도 표시합니다.
3. **전체 조회**는 A, AAAA, CNAME, MX, TXT, NS, SOA, CAA 여덟 가지 타입을 한 번에 조회합니다.
4. SRV 레코드는 `_sip._tcp.example.com`처럼 서비스·프로토콜 접두어를 붙인 이름으로 조회해야 합니다. PTR(역방향) 조회는 `4.3.2.1.in-addr.arpa` 형식의 이름을 넣습니다.

## 동작 방식

브라우저는 일반적인 DNS 패킷(UDP 53번 포트)을 직접 보낼 수 없습니다. 그래서 이 도구는 DNS-over-HTTPS(DoH)의 JSON API를 씁니다. Cloudflare는 `cloudflare-dns.com/dns-query`에 `accept: application/dns-json` 헤더를 붙여 요청하고, Google은 `dns.google/resolve`를 호출합니다. 두 API 모두 CORS를 허용하기 때문에 별도 서버 없이 페이지에서 바로 결과를 받을 수 있습니다.

결과 표의 **상태**는 DNS 응답 코드(RCODE)입니다. `NOERROR`는 정상 응답, `NXDOMAIN`은 그 이름이 존재하지 않는다는 뜻, `SERVFAIL`은 권한 서버 응답 실패나 DNSSEC 검증 실패 같은 리졸버 쪽 문제입니다. 이름은 있지만 해당 타입 레코드가 없으면 `NOERROR`에 응답 레코드가 비어 있고, 이때는 Authority 섹션의 SOA를 대신 보여 줍니다. **TTL**은 리졸버 캐시에 남은 시간(초)이라 조회할 때마다 줄어들 수 있습니다.

## 주의사항

- 결과는 공용 리졸버가 본 값입니다. 사내 DNS, `/etc/hosts`, VPN 전용 도메인처럼 내 컴퓨터나 회사 네트워크에서만 보이는 레코드는 나오지 않습니다.
- 리졸버마다 캐시 시점이 달라서, DNS를 바꾼 직후에는 Cloudflare와 Google 결과가 다를 수 있습니다. 비교 기능은 이런 전파 상태를 확인할 때 쓰면 됩니다.
- 입력한 도메인은 선택한 리졸버 운영사(Cloudflare, Google)로 전송됩니다. 각 사의 개인정보 처리 방침이 적용됩니다.

## 자주 묻는 질문

**nslookup이나 dig 결과와 다른 이유는 무엇인가요?**
터미널 도구는 보통 운영체제에 설정된 DNS 서버(통신사나 사내 DNS)에 묻습니다. 이 도구는 Cloudflare·Google 공용 리졸버에 묻기 때문에 캐시 상태나 내부 전용 레코드 유무에 따라 결과가 달라질 수 있습니다.

**A 레코드를 조회했는데 CNAME이 같이 나옵니다.**
그 이름이 CNAME으로 다른 이름을 가리키고 있다는 뜻입니다. 리졸버가 CNAME 체인을 따라가서 최종 A 레코드까지 함께 돌려줍니다.

**"DNSSEC 검증됨(AD)"은 무슨 뜻인가요?**
리졸버가 DNSSEC 서명을 검증했고 유효하다고 판단했다는 표시입니다. 도메인에 DNSSEC가 설정되지 않았다면 이 표시는 나오지 않습니다.
