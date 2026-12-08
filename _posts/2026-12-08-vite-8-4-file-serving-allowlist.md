---
title: 'Vite 8.4의 allow-list 파일 서빙: 플러그인 자산까지 안전하게 제한하기'
date: 2026-12-08 02:30:00 +0900
categories: ["개발/도구"]
description: 'Vite 8.4의 opt-in 파일 allow-list를 적용하고 CSS url(), 동적 import, 플러그인 생성 자산, SSR을 실패 우선 테스트로 검증하는 방법을 정리한다.'
featured_image: 'https://picsum.photos/seed/vite-8-4-file-serving-allowlist/1600/900'
tags: [vite, frontend, dev-server, security, plugins, ssr, testing]
---

![흐린 하늘 아래 펼쳐진 해안과 마을](https://picsum.photos/seed/vite-8-4-file-serving-allowlist/1600/900)

Vite 8.4는 2026년 11월 26일 공개된 안정 릴리스다. 이번 릴리스에는 `server.fs.strict: 'extended'`, 플러그인용 `environment.addSafeModule`, 더 많은 참조를 안전한 모듈로 등록하는 변경, 환경별 안전 경로 분리 등이 함께 들어갔다.[1] 핵심은 개발 서버의 파일 접근 판단을 기존의 차단 목록 중심에서, 진입점으로부터 실제 참조된 파일만 통과시키는 허용 목록 중심으로 더 엄격하게 시험할 수 있게 했다는 점이다.

다만 첫 문장부터 경계를 분명히 해야 한다. 새 allow-list 모드는 Vite 8.4 설치와 별개로 사용자가 선택하는 **opt-in**이다. 공식 발표가 제시한 조합은 `server.fs.strict: 'extended'`와 빈 `server.fs.allow`다. Vite 팀은 다음 메이저에서 이 접근을 기본으로 바꿀 의도를 밝혔으며, 현재 기본값과 다음 메이저의 호환성 계약은 아직 그대로다.[2]

이 글은 해당 구성을 운영 표준 후보로 평가하는 도입 전 검증안을 제시한다. 작은 fixture에서 정상 참조와 비정상 직접 요청을 함께 만들어, CSS `url()`, 동적 `import()`, 플러그인이 만든 런타임 자산, SSR 환경이 어떤 경로를 통과시키는지 확인한다. 아래 명령과 기대 결과는 실행 전 설계이며, 실제 프로젝트에서 지정한 Vite 8.4 버전, 운영체제, 심볼릭 링크, 모노레포 구조, 플러그인 조합으로 다시 실행해야 한다.

## 빈 allow가 뜻하는 것부터 바로잡기

현재 공식 설정 문서에서 `server.fs.strict`의 타입은 `boolean | 'extended'`이고 기본값은 `true`다. `'extended'`를 선택하면 일반적인 파일 서빙뿐 아니라 플러그인의 `load` 훅으로 읽히는 모듈에도 접근 검사를 적용한다. 단, ID가 `\0`으로 시작하는 모듈은 이 설명의 예외다.[3]

`server.fs.allow`는 `/@fs/`를 통해 제공할 수 있는 디렉터리와 파일을 제한한다. 문서상 `strict`가 `true` 또는 `'extended'`일 때 목록 밖 파일이라도 허용된 파일에서 import된 파일은 접근할 수 있다. 그러므로 `allow: []`는 진입점에서 확인된 참조와 그 전이 참조만 좁게 통과시키고, 임의의 파일 경로를 목록에서 배제하는 출발점이다.[2][3]

최소 설정은 다음과 같다.

```ts
import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    fs: {
      strict: 'extended',
      allow: [],
    },
  },
})
```

이 구성의 보호 범위는 **Vite 개발 서버가 제공하는 파일**이다. 애플리케이션 자체 API의 파일 다운로드, 별도 Express 정적 미들웨어, reverse proxy, IDE 파일 서버에는 각각의 보안 경계가 필요하다. 개발 서버가 LAN이나 외부 네트워크에서 도달 가능하다면 `server.host`, `server.allowedHosts`, CORS, 프록시와 인증 경계도 별도로 검토해야 한다. 파일 allow-list 하나를 인터넷 노출에 대한 완전한 방어로 설명하면 안 된다.

`server.fs.deny`도 사라지지 않는다. 공식 문서는 deny가 allow보다 우선한다고 설명하고 기본 차단 패턴에 환경 파일, 인증서·키 파일, 패키지 매니저 설정과 `.git` 경로 등을 포함한다. 커스텀 deny를 지정하면 기본 목록에 추가되는 것이 아니라 대체되므로 필요한 기본 패턴을 다시 포함해야 한다. 또한 `public` 디렉터리는 필터링 없이 제공되고 빌드 출력에도 복사되므로, 비밀 파일을 `public`에 두고 allow-list가 막아 줄 것이라고 기대해서는 안 된다.[3]

## 왜 `extended`가 플러그인 프로젝트에서 중요할까

Vite 플러그인은 파일을 표준 ESM import와 다른 방식으로 찾아 읽을 수 있다. `resolveId`가 경로 기반 ID를 반환하고 `load`가 그 파일을 읽거나, `transform`이 브라우저가 나중에 요청할 URL 문자열을 소스에 삽입할 수도 있다. 기본 `strict: true`에서 잘 동작하던 플러그인이 `'extended'`에서 실패한다면 단순한 회귀일 수도 있지만, 그동안 접근 정책 밖에서 파일을 읽어 왔다는 신호일 수도 있다.

Vite 8.4의 공식 플러그인 문서는 이 간극을 위해 `this.environment.addSafeModule(id)`를 제공한다. 개발 중 플러그인이 import 분석으로는 발견할 수 없는 참조를 추가할 때, 같은 `transform` 훅에서 해석된 모듈 ID를 등록하는 방식이다. 파일시스템 모듈은 정규화된 절대 경로를 넘기며 Vite의 `normalizePath` 사용이 권장된다. query가 붙은 ID를 등록하면 전체 ID와 query·hash를 뺀 경로가 등록되지만, 다른 query 변형은 따로 등록해야 한다.[4]

예를 들어 플러그인이 토큰을 런타임 URL로 치환한다면 다음과 같이 구성할 수 있다.

```ts
import path from 'node:path'
import { defineConfig, normalizePath, type Plugin } from 'vite'

function runtimeAssetPlugin(): Plugin {
  const runtimeId = normalizePath(
    path.resolve(import.meta.dirname, 'plugin-assets/runtime.svg'),
  ) + '?plugin-runtime'
  const runtimeUrl = `/@plugin-runtime/${runtimeId}`

  return {
    name: 'runtime-asset-fixture',
    resolveId(id) {
      if (id === runtimeUrl) return runtimeId
    },
    load(id) {
      if (id === runtimeId) {
        return `export default ${JSON.stringify('<svg></svg>')}`
      }
    },
    transform(code) {
      if (!code.includes('__RUNTIME_ASSET_URL__')) return
      if (this.environment.mode === 'dev') {
        this.environment.addSafeModule(runtimeId)
      }
      return code.replaceAll(
        '__RUNTIME_ASSET_URL__',
        JSON.stringify(runtimeUrl),
      )
    },
  }
}

export default defineConfig({
  server: { fs: { strict: 'extended', allow: [] } },
  plugins: [runtimeAssetPlugin()],
})
```

이 코드는 구조를 설명하기 위한 fixture다. 실제 플러그인에서는 URL 생성 규칙과 `resolveId` 반환값이 일치해야 하고, 외부 입력을 그대로 절대 경로로 바꾸어 등록해서는 안 된다. `addSafeModule`은 “이 파일은 사용자 진입점의 의도된 참조”라는 플러그인의 판정을 접근 정책에 반영한다. 요청받은 임의 경로를 매번 등록하면 allow-list를 우회하는 자체 파일 서버가 된다.

또 하나의 중요한 경계는 환경 단위다. 8.4 changelog에는 `safeModulePaths`를 환경별로 관리하는 변경이 포함돼 있다.[1] SSR 환경에서 안전하다고 판단한 모듈이 곧바로 client 환경에서도 안전해진다고 가정하면 안 된다. 플러그인 상태도 `this.environment`를 기준으로 나누고, client와 SSR 각각에서 허용·거부를 확인해야 한다.

## 실패 우선 fixture를 만든다

도입 검증은 화면 표시 뒤 파일을 네 종류로 나눠 접근 결과까지 확인한다.

| 파일 | 참조 방식 | 기대 판정 |
|---|---|---|
| `src/main.ts` | HTML 진입점의 module script | 허용 |
| `outside/theme.png` | CSS `url()`의 전이 참조 | 허용 |
| `outside/lazy.ts` | 사용자 동작 뒤 `import()` | 허용 |
| `outside/secret.txt` | 어떤 진입점에서도 참조하지 않고 `/@fs/`로 직접 요청 | 거부 |
| `plugin-assets/runtime.svg` | 플러그인이 URL 문자열로 생성하고 `addSafeModule` 등록 | 허용 |
| `plugin-assets/unregistered.svg` | 같은 플러그인이 등록하지 않은 경로 | 거부 |

정상 파일만 두면 정책이 실제로 작동하는지 알 수 없다. `secret.txt`와 등록하지 않은 플러그인 자산처럼 반드시 실패해야 하는 대조군이 필요하다. 응답 본문만 비교하지 말고 HTTP 상태, Vite 서버 로그, 브라우저 콘솔, 네트워크 요청 URL을 함께 기록한다. 운영체제마다 경로 구분자와 대소문자 규칙이 다르므로 Linux와 Windows를 모두 지원한다면 두 환경의 CI를 독립 운영하는 편이 낫다.

테스트 서버는 특정 포트를 요구하기보다 프로세스가 실제로 선택한 URL을 받아 사용하는 방식이 안전하다. 직접 실행할 때는 테스트 종료 후 서버를 닫고, CI가 실패하더라도 정리 훅이 동작하도록 한다. 아래 검증 항목은 Vitest, Playwright, 또는 조직의 기존 E2E 도구로 옮길 수 있다.

1. 진입 HTML을 요청해 `main.ts`가 200인지 확인한다.
2. `secret.txt`의 `/@fs/` URL을 직접 요청해 200이 아님을 확인한다.
3. CSS를 로드하고 계산된 배경 이미지가 실제로 응답되는지 확인한다.
4. 클릭 전에는 `lazy.ts` 요청이 없고, 클릭 뒤에는 동적 모듈과 관련 CSS가 로드되는지 확인한다.
5. 등록된 플러그인 런타임 자산은 로드되지만 등록하지 않은 자산은 거부되는지 확인한다.
6. query를 바꾼 URL이 의도치 않게 같은 권한을 얻지 않는지 확인한다.
7. symlink가 허용 루트 밖의 비밀 파일을 가리킬 때 차단되는지 별도 negative test로 확인한다.

여기서 기대 상태를 `403` 하나로 한정하는 것은 피한다. Vite의 경로 종류, 플러그인 해석 단계, bundled dev 여부에 따라 “접근 거부”가 403 또는 해석 불가에 가까운 404로 드러날 수 있다. 중요한 판정은 보호 파일의 바이트가 응답되지 않고 플러그인의 `load` 훅도 실행되지 않는지다. 상태 코드는 버전을 지정한 Vite 8.4 fixture에서 관찰한 뒤 그 결과를 회귀 계약으로 삼는다.

## CSS `url()`은 화면과 직접 요청을 함께 본다

공식 발표는 8.4가 import뿐 아니라 CSS `url()` 같은 참조도 allow-list에 등록한다고 설명한다.[2] 따라서 다음 CSS가 진입 그래프에서 실제로 로드됐다면 `outside/theme.png`는 정상적으로 제공되어야 한다.

```css
.hero {
  min-height: 12rem;
  background-image: url('../../outside/theme.png');
}
```

검증은 CSS 파일의 200 응답에서 멈추면 안 된다. 브라우저가 최종 자산 URL을 요청했는지, 응답 MIME과 바이트가 예상 파일인지, `getComputedStyle(element).backgroundImage`가 실패 URL을 가리키지 않는지 확인한다. 반대로 HTML에서 로드하지 않은 `unused.css`가 같은 이미지를 참조한다고 해서 그 이미지를 먼저 직접 요청했을 때 통과해서는 안 된다.

CSS 전처리기와 플러그인이 URL을 다시 쓰는 프로젝트라면 원본 문자열과 브라우저가 요청한 최종 URL 사이의 변환도 기록한다. 8.4는 CSS `url()`의 package subpath import 지원도 추가했으며, 파일 allow-list와는 별도의 기능이다.[1] `#asset` 같은 subpath 해석 성공 여부와 해석된 파일의 서빙 허용 여부를 각각 테스트해야 원인을 가려낼 수 있다.

## 동적 import는 ‘나중에 발견되는 참조’를 검증한다

동적 import fixture는 초기 화면 로드만으로 검사하면 놓친다.

```ts
const button = document.querySelector<HTMLButtonElement>('#load-lazy')!

button.addEventListener('click', async () => {
  const { mountLazy } = await import('../outside/lazy.ts')
  mountLazy()
})
```

E2E에서는 페이지를 연 뒤 네트워크 기록을 비우고 버튼을 클릭한다. 그 다음 `lazy.ts`, 해당 모듈이 import한 CSS, CSS가 참조한 이미지까지 전이 그래프가 모두 로드되는지 확인한다. 동시에 사용자가 만들 수 있는 경로 문자열을 `import()`에 연결한 fixture도 별도로 두고, 허용되지 않은 파일이 노출되지 않는지 확인한다.

Vite 8.4에는 실패한 동적 import를 브라우저가 다시 시도할 때 관련 CSS preload도 다시 가져오도록 개선한 변경이 있다.[2] 이 동작은 allow-list 자체와 독립된 시험으로 다룬다. 첫 요청을 인위적으로 실패시키고 두 번째 사용자 동작에서 성공시키는 네트워크 복구 시험은 지원 브라우저에서만 의미가 있으며, “동적 import가 허용된다”는 접근 정책 시험을 대체하지 않는다.

## 플러그인 자산은 등록과 미등록을 한 쌍으로 본다

플러그인 검증에서는 세 가지를 assertion으로 둔다.

첫째, `addSafeModule`을 호출하기 전 같은 런타임 ID가 거부되는지 확인한다. 둘째, 진입 모듈의 `transform`이 실행되어 등록한 뒤에는 의도한 환경에서만 로드되는지 확인한다. 셋째, 같은 디렉터리의 다른 파일이나 다른 query가 덩달아 허용되지 않는지 확인한다. 디렉터리 전체를 `server.fs.allow`에 추가하는 방식은 문제를 숨기므로 비교군으로만 사용한다.

플러그인 작성자가 수정할 수 없는 경우에는 최소 경로를 명시적으로 allow에 넣는 임시 호환책을 고려할 수 있다. 하지만 `searchForWorkspaceRoot(process.cwd())`나 저장소 상위 전체를 곧바로 추가하면 빈 allow로 시작한 이유가 약해진다. 어떤 플러그인이 어떤 파일을 어떤 훅에서 읽는지 로그로 확인한 뒤, 가능하면 플러그인이 참조 시점에 `addSafeModule`을 호출하도록 수정하는 편이 경계를 좁게 유지한다.

`\0` 가상 모듈은 `'extended'` 검사 설명에서 예외지만, 가상 모듈이 반환한 코드가 실제 파일 URL을 노출하면 그 실파일 요청까지 자동으로 안전해진다고 단정할 수 없다.[3] 가상 ID, 해석된 파일 ID, 브라우저 URL을 각각 기록하고 최종 파일 바이트가 어느 단계에서 제공되는지 확인해야 한다.

## 모노레포 적용은 한 번에 켜지 않는다

`server.fs.allow`를 명시하면 자동 workspace root 탐지가 비활성화된다. 기존 모노레포가 루트 패키지, 공유 UI, 링크된 패키지를 암묵적으로 읽어 왔다면 `allow: []` 전환에서 정상적인 참조도 깨질 수 있다.[3] 이것을 모두 허용하는 큰 경로 하나로 덮기보다 다음 순서로 좁힌다.

1. Vite 8.4의 정확한 버전을 명시하고 현재 `strict: true` 기준의 회귀 테스트를 저장한다.
2. 별도 브랜치에서 `'extended'`와 빈 allow를 켠다.
3. 앱 진입점, 공유 패키지, CSS·폰트·이미지, worker, 플러그인 런타임 자산을 기능별로 실행한다.
4. 실패한 요청마다 importer, resolved ID, environment, query를 기록한다.
5. 표준 import로 표현할 수 있는 참조는 import로 바꾼다.
6. 플러그인만 아는 참조는 `addSafeModule`로 등록한다.
7. 그래도 필요한 외부 파일만 파일 또는 좁은 디렉터리 단위로 allow에 추가한다.
8. 직접 `/@fs/` 요청, symlink, 인코딩 변형과 query 변형을 negative test로 남긴다.

이 절차는 이 글에서 아직 실행하지 않은 제안이다. 실제 전환 성공 기준에는 개발 서버 시작, HMR, 전체 페이지 진입, 테스트 러너, Storybook류 도구, 프레임워크 어댑터처럼 같은 Vite 설정을 공유하는 모든 소비자를 포함해야 한다.

## SSR과 bundled dev mode를 같은 안정성으로 묶지 말 것

Vite 8.4 안정 릴리스에 SSR용 bundled dev mode 지원이 들어갔지만, 공식 발표는 이를 **highly experimental**이라고 명시한다. 메타프레임워크의 bundled dev 지원을 위한 기반이며 계속 작업할 영역으로 설명한다.[2] 따라서 “Vite 8.4 stable이므로 bundled SSR도 안정 기능”이라고 쓰면 릴리스 상태를 섞는 셈이다.

일반 개발 서버는 개별 모듈을 요청·변환하며 파일 접근 검사가 그 경로에 개입한다. bundled dev는 개발 중에도 묶인 출력을 제공하므로, 개별 프로젝트 모듈 URL을 직접 요청하는 시험의 상태와 서빙 방식이 달라질 수 있다. Vite 자체의 8.4 테스트도 bundled dev가 개별 프로젝트 모듈을 제공하지 않는 경우를 별도로 취급한다.[1] 그러므로 allow-list 테스트와 bundled SSR 테스트를 하나의 매트릭스 행으로 합치지 않는다.

권장 매트릭스는 다음과 같다.

| 모드 | 상태 해석 | 우선 검증 |
|---|---|---|
| 일반 client dev + `strict: 'extended'` | 8.4의 opt-in 파일 정책 | HTML, CSS `url()`, 동적 import, 플러그인 자산, 직접 `/@fs/` 거부 |
| 일반 SSR dev + `strict: 'extended'` | 환경별 안전 경로 확인 | server entry, SSR 전용 import, client로의 권한 누출 여부 |
| bundled client dev | 실험 기능 | bundle 출력, HMR, plugin 호환성, 직접 모듈 URL 가정 제거 |
| bundled SSR dev | highly experimental | server render, lazy chunk, asset URL, source map, reload·HMR, 오류 복구 |

bundled SSR을 평가하려면 일반 SSR fixture를 기준선으로 보존하고 별도 작업에서 `experimental.bundledDev`를 켠다. 같은 요청 fixture로 HTML, server render 결과, lazy route, client hydration, 자산 URL, 오류 stack, 파일 변경 뒤 갱신을 비교한다. 플러그인 훅 호출 순서와 개별 모듈 서빙을 전제로 한 플러그인은 특히 주의한다. 결과가 좋더라도 production SSR 빌드의 안전성이나 다음 Vite 버전의 호환성을 보장하는 근거로 확대하지 않는다.

## 도입 판정표

전환을 승인할 때는 성공 케이스보다 실패 경계가 문서화됐는지를 본다.

- `strict: 'extended'`와 `allow: []`가 최종 effective config에 실제 반영됐는가.
- 참조된 CSS 이미지와 동적 모듈은 정상 로드되고, 참조되지 않은 파일은 직접 요청으로 읽히지 않는가.
- 플러그인은 필요한 파일 ID만 등록하며, 사용자 입력 경로를 무조건 `addSafeModule`에 넘기지 않는가.
- client, SSR, custom environment의 안전 경로가 섞이지 않는가.
- `public`에 비밀이나 내부 전용 fixture가 남아 있지 않은가.
- 커스텀 `server.fs.deny`가 기본 민감 파일 패턴을 실수로 제거하지 않았는가.
- 모노레포 호환을 이유로 저장소 상위 디렉터리 전체를 허용하지 않았는가.
- Linux·Windows 지원 범위에서 경로 정규화, 대소문자, symlink negative test가 있는가.
- bundled SSR 결과를 안정 기능의 보안 보증으로 표현하지 않았는가.

Vite 8.4의 변화는 “빈 배열 하나로 보안이 끝났다”는 기능이 아니다. 더 좁은 기본 후보를 선택하고, 진입점에서 실제로 발견되는 참조와 플러그인이 명시적으로 승인한 참조를 테스트 가능한 계약으로 만드는 도구다. 현재는 opt-in이고, 다음 메이저의 기본 전환은 의도이지 확정된 결과가 아니다. 이 두 경계를 지키면서 정상·거부 fixture를 함께 운영해야 allow-list가 호환성 장애를 숨기는 설정이 아니라 개발 서버의 파일 노출을 줄이는 회귀 게이트가 된다.

## Sources

[1] https://github.com/vitejs/vite/blob/v8.4.0/packages/vite/CHANGELOG.md
[2] https://vite.dev/blog/announcing-vite8-4
[3] https://vite.dev/config/server-options
[4] https://vite.dev/guide/api-environment-plugins
