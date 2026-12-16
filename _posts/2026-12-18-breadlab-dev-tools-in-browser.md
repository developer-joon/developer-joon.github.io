---
title: '브라우저에서 바로 쓰는 개발 도구 10종을 Bread Lab에 만들었다'
date: 2026-12-18 09:00:00 +0900
categories: ["개발/인프라"]
description: 'DNS 조회, JSON 포맷터, Base64·URL 인코더, JWT 디코더, 해시, 타임스탬프, CIDR 계산기, 정규식 테스터, UUID, 내 IP 확인까지. 서버 없이 브라우저에서만 동작하는 개발 도구 모음을 소개한다.'
tags: [개발도구, DNS, DoH, JWT, 정규식, UUID, 브라우저]
featured_image: 'https://picsum.photos/seed/2026-12-18-breadlab-dev-tools-in-browser/1600/900'
---

![브라우저에서 바로 쓰는 개발 도구 10종을 Bread Lab에 만들었다](https://picsum.photos/seed/2026-12-18-breadlab-dev-tools-in-browser/1600/900)

개발하다 보면 JSON을 정렬하거나, JWT 만료 시각을 확인하거나, 서브넷 범위를 계산할 일이 자주 생긴다. 그때마다 검색해서 처음 보는 사이트에 값을 붙여 넣곤 했는데, 토큰이나 설정값을 어디로 보내는지 모르는 페이지에 넣는 게 늘 찜찜했다. 그래서 블로그에 [Tools](/tools/) 메뉴를 만들고, 자주 쓰는 개발 도구 10개를 모두 브라우저 안에서만 동작하게 만들었다.

## 만든 도구

- [DNS 조회](/tools/dns/): A, AAAA, CNAME, MX, TXT, NS, SOA, CAA, SRV 등 레코드를 조회한다. Cloudflare와 Google 결과를 나란히 놓고 같은지 비교할 수 있고, **전체 조회**로 주요 타입 여덟 개를 한 번에 볼 수 있다.
- [JSON 포맷터·검증기](/tools/json/): 정렬, 압축, 키 알파벳 정렬을 하고 오류가 나면 행과 열을 짚어 준다.
- [Base64·URL 인코더](/tools/encode/): 한글이 깨지지 않는 UTF-8 기준 Base64, Base64URL, URL 퍼센트 인코딩을 지원한다.
- [JWT 디코더](/tools/jwt/): 헤더와 페이로드를 펼치고 `exp`, `iat`, `nbf`를 한국 시간으로 바꿔 만료 여부를 보여 준다.
- [해시 생성기](/tools/hash/): 텍스트와 파일의 SHA-1, SHA-256, SHA-384, SHA-512를 계산한다.
- [Unix 타임스탬프 변환](/tools/timestamp/): 초와 밀리초를 자릿수로 자동 구분하고, KST와 UTC를 함께 보여 준다.
- [CIDR·서브넷 계산기](/tools/cidr/): IPv4 네트워크, 브로드캐스트, 마스크, 와일드카드, 호스트 범위와 개수를 계산한다.
- [정규식 테스터](/tools/regex/): 매치를 하이라이트하고 캡처 그룹을 표로 보여 준다.
- [UUID 생성기](/tools/uuid/): v4와 시간순으로 정렬되는 v7을 최대 1,000개까지 만든다.
- [내 IP 확인](/tools/my-ip/): 공인 IPv4·IPv6와 User-Agent, 언어, 시간대, 화면 정보를 보여 준다.

## 서버 없이 만든 이유

이 블로그는 GitHub Pages에서 돌아가는 정적 사이트라 백엔드가 없다. 그런데 이 제약이 개발 도구에는 오히려 장점이 된다. 입력한 JSON이나 토큰을 받을 서버가 처음부터 없으니, 값이 밖으로 나가지 않는다는 걸 코드로 보장할 수 있다. 모든 도구는 빌드 도구나 외부 라이브러리 없이 바닐라 JavaScript 모듈로 짰다.

브라우저 기본 기능만으로도 꽤 많은 걸 할 수 있었다. 해시는 Web Crypto API의 `crypto.subtle.digest`, UUID v4는 `crypto.randomUUID()`를 쓴다. 한글 Base64는 `btoa`가 Latin-1만 받기 때문에 `TextEncoder`로 UTF-8 바이트를 만든 뒤 인코딩한다. UUID v7은 내장 함수가 없어서 RFC 9562 규격대로 직접 구현했다. 앞 48비트에 밀리초 타임스탬프를 넣고, 같은 밀리초 안에서는 12비트 카운터를 올려서 한꺼번에 만들어도 순서가 유지되게 했다.

정규식 테스터는 `(a+)+$` 같은 패턴에서 백트래킹이 폭발하면 페이지 전체가 멈춘다. 이를 막으려고 정규식을 Web Worker에서 실행하고, 1초 안에 끝나지 않으면 워커를 강제로 종료하게 했다.

## DNS 조회는 DoH로

브라우저는 UDP 53번 포트로 DNS 패킷을 직접 보낼 수 없다. 대신 DNS-over-HTTPS(DoH)의 JSON API를 쓴다. Cloudflare는 `cloudflare-dns.com/dns-query`에 `accept: application/dns-json` 헤더를 붙여 요청하고, Google은 `dns.google/resolve`를 호출한다. 두 API 모두 `access-control-allow-origin: *`를 돌려주기 때문에 프록시 서버 없이 페이지에서 바로 결과를 받는다. 응답에는 RCODE(`NOERROR`, `NXDOMAIN` 등), TTL, DNSSEC 검증 여부(AD 플래그)가 들어 있어 그대로 표에 옮겼다.

다만 공용 리졸버가 본 결과라서, 사내 DNS나 VPN 안에서만 보이는 레코드는 나오지 않는다. 터미널의 `dig`가 시스템 DNS에 묻는 것과는 다르다는 점을 도구 페이지에도 적어 두었다.

## 외부로 나가는 요청은 두 가지뿐

브라우저 밖으로 요청을 보내는 도구는 두 개다. DNS 조회는 입력한 도메인을 Cloudflare나 Google 리졸버로 보낸다. 내 IP 확인은 공인 IP를 알아내려면 외부 서버가 접속 주소를 봐야 하므로 [ipify](https://www.ipify.org/) API를 호출한다. `api.ipify.org`는 IPv4로만, `api6.ipify.org`는 IPv6로만 접속하는 주소라 두 버전을 따로 확인할 수 있다. 이 요청은 페이지를 열 때가 아니라 버튼을 눌렀을 때만 보낸다. 두 도구 모두 어떤 제3자 서비스로 요청이 가는지 페이지에 밝혀 두었다.

나머지 여덟 개는 네트워크 요청 없이 동작한다. 들여쓰기 설정이나 마지막 입력처럼 다시 열 때 편하라고 남기는 값은 이 브라우저의 로컬 저장소에만 둔다.

## 한계

JWT 디코더는 서명을 검증하지 않는다. 키를 받지 않고 내용만 보여 주므로, 여기서 읽은 값이 위조되지 않았다는 보장은 없다. CIDR 계산기는 아직 IPv4만 지원하고, 해시 생성기는 파일을 메모리에 한 번에 읽기 때문에 아주 큰 파일은 처리하지 못할 수 있다. Web Crypto가 MD5를 지원하지 않아서 MD5도 넣지 않았다. 필요한 기능이 생기면 계속 추가할 생각이다.
