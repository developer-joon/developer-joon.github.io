---
title: '2027년 2월 전에 고칠 GitHub OAuth 콜백의 #fragment'
date: 2026-12-02 04:00:00 +0900
categories: ["개발/보안"]
description: '2027년 2월 1일 GitHub의 fragment 포함 redirect URI 거부 범위를 구분하고, 해시 라우터를 유지하면서 state·PKCE·BFF 경계를 지키는 이전 절차를 정리한다.'
featured_image: 'https://picsum.photos/seed/github-oauth-redirect-fragment-migration/1600/900'
tags: [GitHub, OAuth, GitHubApp, RedirectURI, PKCE, SPA, BFF]
---

![산맥 사이 넓게 펼쳐진 푸른 호수](https://picsum.photos/seed/github-oauth-redirect-fragment-migration/1600/900)

GitHub OAuth App이나 GitHub App의 콜백을 `https://app.example.com/#/oauth/callback`처럼 등록했다면 마이그레이션 기한은 **2027년 2월 1일**이다. GitHub는 그날부터 URL fragment, 즉 `#` 뒤 부분을 포함한 redirect URI를 사용하는 OAuth authorization request를 거부하고, fragment가 든 콜백 URL의 신규 등록과 사용도 허용하지 않겠다고 발표했다. 시행 전에는 앱 설정과 로그인 화면에 경고가 표시된다.[1]

이 변경은 “SPA에서 해시 라우터를 없애라”는 요구가 아니다. OAuth 왕복에 쓰는 **redirect URI**에서 fragment를 제거하라는 요구다. 앱 내부 화면 전환은 계속 `/#/dashboard` 같은 경로를 써도 된다. 핵심은 GitHub가 authorization code를 돌려보낼 깨끗한 콜백 경로와, 인증이 끝난 뒤 클라이언트 라우터가 이동할 화면을 분리하는 것이다.

## 2027년 2월 1일에 달라지는 범위

적용 대상은 github.com의 Free, Team, Enterprise Cloud에서 동작하는 OAuth App과 GitHub App이다. GitHub Enterprise Server에는 이번 공지가 적용되지 않는다.[1] 따라서 자체 운영 GHES의 동작까지 같은 날짜에 바뀐다고 단정하면 안 된다. 반대로 GitHub Enterprise Cloud 조직에서 쓰는 앱은 엔터프라이즈 고객용이라는 이유로 예외가 되지 않는다.

문제가 되는 값은 등록된 callback URL과 authorization request의 `redirect_uri`다. 예를 들어 다음 값은 제거 대상이다.

```text
https://app.example.com/#/oauth/callback
https://app.example.com/oauth/callback#github
```

교체 후보는 fragment가 없는 절대 URI다.

```text
https://app.example.com/oauth/callback
```

이번 공지는 기존 access token을 2027년 2월 1일에 일괄 폐기한다는 내용이 아니다. GitHub 전체에서 fragment URL이 금지된다는 뜻도 아니다. 제품의 일반 링크와 SPA 내부 라우팅은 그대로 둘 수 있다. 영향 판단은 앱 설정의 callback URL, 로그인 시작 코드가 만드는 `redirect_uri`, 토큰 교환 시 다시 보내는 `redirect_uri`를 각각 검색해 확인해야 한다.

## RFC §3.1.2와 §3.1.2.3은 같은 규칙이 아니다

RFC 6749 §3.1.2는 redirection endpoint 자체의 형태를 규정한다. endpoint URI는 절대 URI여야 하고 query component는 포함할 수 있지만 fragment component는 포함하면 안 된다고 명시한다.[2] 즉 `https://app.example.com/oauth/callback?tenant=a`는 구조상 가능하지만 `https://app.example.com/oauth/callback#done`은 redirection endpoint로 부적합하다.

§3.1.2.3은 별도의 **동적 구성과 매칭** 규칙이다. 여러 redirect URI가 등록됐거나 일부만 등록됐거나 등록값이 없을 때 클라이언트가 authorization request에 `redirect_uri`를 포함해야 한다. 전체 URI를 등록했다면 authorization server는 요청값과 등록값을 단순 문자열 비교로 맞춰야 한다.[2]

따라서 두 조항을 “fragment 금지 규칙” 하나로 합쳐 설명하면 검토 포인트를 놓친다. §3.1.2는 fragment 없는 endpoint라는 형식 경계이고, §3.1.2.3은 **등록값과 authorization request의 `redirect_uri`**가 어떻게 일치해야 하는지에 관한 경계다. 한편 authorization request에 `redirect_uri`가 포함됐다면 token request도 같은 값을 보내야 한다는 규칙은 §4.1.3에 있다.[2] 콜백에서 `#`만 지웠더라도 GitHub 앱 설정, authorize 요청, code 교환 요청에 서로 다른 `redirect_uri`를 남겨두면 mismatch가 날 수 있다.

## 해시 라우터는 유지하고 OAuth 콜백만 분리한다

가장 작은 변경은 전용 콜백을 실제 path로 만드는 것이다. GitHub 앱 설정에는 `https://app.example.com/oauth/callback`을 등록하고, authorize 요청에도 같은 값을 사용한다. 서버나 정적 호스팅은 이 경로를 SPA 엔트리 HTML로 돌려줘야 한다. 콜백 화면은 query의 `code`와 `state`를 처리한 다음에만 `/#/원래화면`으로 이동한다.

원래 목적지는 `redirect_uri`의 fragment에 싣지 않는다. 로그인 시작 시 추측하기 어려운 일회성 `state`를 만들고, 그 값을 **로그인을 시작한 user-agent의 서버 세션**에 묶는다. 브라우저에는 세션 식별자만 `Secure; HttpOnly; SameSite=Lax` 쿠키로 주고, `state`, 내부 목적지, PKCE `code_verifier`, 만료 시각은 서버에 둔다. 콜백에서는 같은 세션에 속한 `state` 레코드를 원자적으로 한 번만 소비한다. 값이 없거나, 다르거나, 만료됐거나, 이미 소비됐다면 code 교환 전에 중단한다. 목적지는 `/settings/profile`처럼 허용된 내부 경로만 받아야 한다. 외부 URL이나 `//evil.example`을 그대로 이동 대상으로 쓰면 OAuth 수정 과정에서 open redirect를 만들 수 있다.

아래 코드는 저장과 교환의 경계를 보여주는 **실행하지 않은 의사코드**다. `consume`은 같은 세션과 `state`에 해당하는 레코드를 단 한 요청에만 반환하고 즉시 삭제하는 원자 연산이어야 한다. 실제 구현에는 저장소 장애, GitHub 오류 응답, 타임아웃 정책을 더해야 한다.

```js
// 서버/BFF 의사코드 — 실행하지 않은 예시
// loginSession.id는 Secure; HttpOnly; SameSite=Lax 쿠키로 식별한다.
const redirectUri = "https://app.example.com/oauth/callback";
const state = randomBase64url(32);
const codeVerifier = randomBase64url(32);
const codeChallenge = base64url(sha256(codeVerifier));

await loginStateStore.put({
  sessionId: loginSession.id,
  state,
  returnTo: "/#/projects/42",
  redirectUri,
  codeVerifier,
  expiresAt: Date.now() + 10 * 60 * 1000
});

const authorize = new URL("https://github.com/login/oauth/authorize");
authorize.searchParams.set("client_id", process.env.GITHUB_CLIENT_ID);
authorize.searchParams.set("redirect_uri", redirectUri);
authorize.searchParams.set("state", state);
authorize.searchParams.set("code_challenge", codeChallenge);
authorize.searchParams.set("code_challenge_method", "S256");
redirect(authorize.toString());

// GET /oauth/callback?code=...&state=...
const pending = await loginStateStore.consume({
  sessionId: loginSession.id,
  state: request.query.state
}); // 일치·미소비·미만료 레코드 하나를 원자적으로 반환하고 삭제
if (!pending || !request.query.code) failClosed();

const tokenResponse = await postForm(
  "https://github.com/login/oauth/access_token",
  {
    client_id: process.env.GITHUB_CLIENT_ID,
    client_secret: process.env.GITHUB_CLIENT_SECRET,
    code: request.query.code,
    redirect_uri: pending.redirectUri,
    code_verifier: pending.codeVerifier
  },
  { Accept: "application/json" }
);
const tokenPayload = await tokenResponse.json();
if (!tokenResponse.ok || !tokenPayload.access_token) failClosed();
createApplicationSession(tokenPayload); // GitHub token은 서버 세션에만 보관
redirect(validateInternalPath(pending.returnTo));
```

콜백 처리 뒤에는 서버가 검증된 내부 목적지로 302를 보내거나, 브라우저가 `location.replace("/#/projects/42")`를 호출할 수 있다. 이때 주소창의 `code`와 `state`가 브라우저 기록에 오래 남지 않도록 callback URL을 즉시 치우고, 분석 로그·오류 보고·Referer에 query가 섞이지 않는지 확인한다.

## state, PKCE, client secret은 서로 대체하지 않는다

GitHub OAuth 문서는 `state`를 추측할 수 없는 난수로 만들 것을 강하게 권고하고, 돌아온 값이 다르면 흐름을 중단하라고 안내한다. 같은 문서는 authorization code flow에서 PKCE의 `code_challenge`와 `code_verifier`를 강하게 권고하며 `S256`만 지원한다고 설명한다.[3] RFC 9700도 authorization server가 PKCE를 지원해야 하며, 클라이언트는 CSRF를 막기 위해 PKCE나 user-agent 세션에 바인딩된 일회성 `state` 같은 수단을 사용해야 한다고 규정한다.[4] `state`는 로그인 요청과 콜백의 연결 및 CSRF 방어에 쓰이고, PKCE는 탈취된 authorization code가 원래 요청자 밖에서 교환되는 위험을 줄인다. 둘은 역할이 다르므로 하나를 넣었다고 다른 하나를 빼면 안 된다.

더 중요한 경계는 client secret이다. GitHub OAuth App의 web application flow 문서에서 code를 access token으로 교환할 때 `client_secret`은 필수다. GitHub App의 user access token web flow도 `client_secret`을 필수로 명시한다.[3][5] PKCE를 추가했다고 GitHub의 현재 token exchange에서 secret 요구가 사라지는 것은 아니다.

그러므로 빌드된 JavaScript, 브라우저 저장소, 모바일 웹뷰에 client secret을 넣어서는 안 된다. 순수 SPA가 직접 `https://github.com/login/oauth/access_token`을 호출하는 구조라면 fragment만 고쳐서는 충분하지 않다. GitHub가 현재 문서화한 이 secret 기반 flow에서는 비밀을 보관하고 code 교환을 수행할 서버 경계가 필요하다. BFF는 그 경계를 구현하는 한 가지 선택지이며 모든 브라우저 OAuth 클라이언트에 유일한 해법은 아니다. RFC 10017은 BFF, token-mediating backend, browser-only client를 서로 다른 아키텍처로 구분한다.[6] BFF를 선택하면 브라우저에는 애플리케이션 세션 쿠키만 주고 GitHub access token과 refresh token은 서버 쪽에 보관할 수 있다. GitHub 문서도 OAuth endpoint의 CORS preflight를 지원하지 않는다고 밝히므로 브라우저 직접 교환을 기본 전제로 삼기 어렵다.[3]

## OAuth App과 GitHub App에서 확인할 차이

두 앱 유형 모두 authorization endpoint로 `https://github.com/login/oauth/authorize`를 사용하고, fragment 없는 callback URL과 `state`, PKCE를 점검해야 한다. 그러나 권한과 토큰 모델은 같지 않다. OAuth App은 scope를 요청한다. GitHub App user access token은 앱에 설정된 세분화 권한과 사용자가 실제로 가진 권한의 교집합으로 제한된다.[3][5]

이번 변경 때문에 OAuth App을 GitHub App으로 반드시 전환해야 하는 것은 아니다. GitHub는 새 설계에서 GitHub App을 고려하라고 안내하지만, fragment 제거는 두 앱 유형 모두에 적용된다.[1][3] 앱 유형 전환은 권한 모델, 설치 단위, 토큰 수명, webhook과 운영 절차를 함께 바꾸는 별도 프로젝트로 잡는 편이 안전하다.

GitHub App은 callback URL이 설정값 중 하나와 일치해야 하고, web flow의 code 교환에도 `client_secret`과 필요 시 `code_verifier`를 보낸다.[5] 설치 직후 사용자 authorization을 자동 요청하는 옵션을 쓴다면 첫 callback URL로 돌아오는 경로도 검사한다. 로그인 버튼만 테스트하고 설치 경로를 빼먹으면 fragment URL이 남을 수 있다.

## 단계별 마이그레이션과 롤백

먼저 운영 로그와 코드에서 `redirect_uri`, callback URL 설정, `/#/oauth`, `#github`를 찾고 OAuth App과 GitHub App을 분리해 목록화한다. 그다음 `/oauth/callback` 같은 clean path를 배포하되, 기존 hash router의 일반 화면 경로는 바꾸지 않는다. 호스팅 rewrite, CDN 캐시, WAF, 애플리케이션 라우터가 callback query를 보존하는지 확인한다.

다음 배포에서 GitHub 앱 설정에 clean callback을 추가하고 authorize 요청과 token exchange 요청을 같은 값으로 맞춘다. 여러 callback을 지원하는 기간에는 신규 경로로 보낸 트래픽의 성공률을 먼저 확인한다. 검증되지 않은 임의 `redirect_uri`를 허용하는 wildcard를 임시 해결책으로 넓히지 않는다. GitHub 문서는 wildcard matching이 authorization code를 공격자가 통제하는 하위 도메인이나 경로로 보낼 위험을 키울 수 있다고 경고한다.[3]

롤백은 fragment URL로 되돌리는 계획이 아니라, 새 callback handler의 이전 안정 버전으로 되돌리는 계획이어야 한다. 2027년 2월 1일 이후에는 fragment 콜백 자체가 안전한 복구 경로가 아니다. 배포 플래그로 새 handler와 BFF 교환 로직을 독립적으로 끌 수 있게 하고, 실패 시 로그인 시작을 잠시 차단해 반복 리다이렉트와 code 재사용을 막는다.

## 2027년 2월 1일 전 E2E 체크리스트

- 앱 설정의 모든 callback URL에 `#`가 없는지 확인한다.
- authorize 요청의 `redirect_uri`와 등록값이 의도대로 일치하는지 확인한다.
- token exchange에서 같은 `redirect_uri`를 보내고 mismatch 응답을 수집한다.
- 정상 승인, 사용자 취소, 만료된 code, code 재사용을 각각 시험한다.
- 누락·변조·재사용·만료된 `state`가 모두 실패하고 세션이 생성되지 않는지 확인한다.
- PKCE가 `S256`으로 시작되고 원래 `code_verifier` 없이는 교환되지 않는지 확인한다.
- client secret과 GitHub token이 HTML, JavaScript 번들, 브라우저 저장소, 로그에 나타나지 않는지 확인한다.
- `/oauth/callback?code=...&state=...`가 SPA 엔트리로 도달하고 query가 유실되지 않는지 확인한다.
- 인증 후 기존 `/#/...` 목적지로 복귀하되 외부 URL과 프로토콜 상대 URL은 거부하는지 확인한다.
- OAuth App의 일반 로그인, GitHub App 로그인, GitHub App 설치 직후 authorization 경로를 따로 시험한다.
- 데스크톱·모바일 브라우저, 새 탭, 쿠키 제한 환경에서 실패 화면과 재시도 동작을 확인한다.
- 운영 모니터링에서 callback 4xx, `redirect_uri_mismatch`, state 불일치, token exchange 실패율을 분리한다.

기한 대응의 목표는 `#` 문자 하나를 지우는 데 그치지 않는다. OAuth redirection endpoint와 SPA 라우터를 분리하고, 등록값 매칭, 일회성 `state`, PKCE, secret을 보관하는 서버 경계를 함께 검증해야 한다. 그렇게 하면 해시 라우터를 전면 교체하지 않고도 2027년 2월 1일 변경에 대비할 수 있다.

## Sources

[1] https://github.blog/changelog/2026-11-30-deprecating-redirect-uri-fragments-for-oauth-and-github-apps/
[2] https://www.rfc-editor.org/rfc/rfc6749.html
[3] https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps
[4] https://www.rfc-editor.org/rfc/rfc9700.html
[5] https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app
[6] https://www.rfc-editor.org/rfc/rfc10017.html
