---
title: 'SvelteKit을 Bun 단일 실행 파일로: 공식 adapter와 새 DevTools 도입 가이드'
date: 2026-12-08 02:45:00 +0900
categories: ["개발/프론트엔드"]
description: 'SvelteKit 3 앱을 공식 adapter-bun의 standalone 서버와 단일 실행 파일로 패키징하고 새 Svelte DevTools의 component·reactivity·routing·performance 패널을 평가하기 위한 도입 전 검증 절차를 정리한다.'
featured_image: 'https://picsum.photos/seed/sveltekit-bun-single-executable-devtools/1600/900'
tags: [sveltekit, svelte, bun, adapter-bun, devtools, cloudflare]
---

![짙은 안개가 내려앉은 해변과 바다](https://picsum.photos/seed/sveltekit-bun-single-executable-devtools/1600/900)

2026년 12월 Svelte 월간 정리는 여러 릴리스를 함께 다룬다. 글 자체가 11월 정리를 건너뛴 뒤 두 달 동안 나온 여러 릴리스를 묶었다고 밝힌다. 그 안에는 `@sveltejs/adapter-bun@1.0.0`, SvelteKit의 Vite DevTools dock 지원, `sv@1.7.0`의 공식 DevTools add-on, `@sveltejs/adapter-cloudflare@9.0.0`, 그리고 Svelte의 실험적 custom renderer와 Async mode 변경이 함께 들어 있다.[1] 따라서 “SvelteKit 3의 한 기능”처럼 뭉뚱그리기보다 배포 경로와 개발 진단 경로를 따로 검증하는 편이 정확하다.

이 글에서는 작은 SvelteKit 앱을 기준으로 두 가지 흐름을 설계한다. 첫째, 공식 Bun adapter로 `Bun.serve` 기반 standalone 서버를 만든다. 둘째, `sv add devtools`로 component·reactivity·routing·performance 패널을 열어 개발 중 상태와 이동 비용을 관찰한다. 마지막에는 단일 실행 파일과 Cloudflare adapter 9 마이그레이션을 별도 선택지로 정리한다. 아래 명령과 예상 결과는 재현 절차를 제안하기 위한 것이다. 이 글을 작성하면서 Bun 1.4 환경에서 실제 빌드나 단일 실행 파일 생성을 수행하지 않았으므로, 파일 크기·기동 시간·메모리 수치를 실측 결과처럼 제시하지 않는다.

## 네 가지 안정성 범주

월간 정리의 각 항목은 서로 다른 안정성 단계를 가진다.

| 표면 | 이 글에서의 분류 | 운영 판단 |
|---|---|---|
| `@sveltejs/adapter-bun@1.0.0` | 공식 1.0 adapter | Bun 배포 후보로 검증 가능 |
| `sv add devtools` | 공식 CLI add-on | 개발 의존성으로 도입 가능 |
| `@sveltejs/adapter-cloudflare@9.0.0` | 정식 major, breaking changes 포함 | 기존 설정을 그대로 올리면 안 됨 |
| custom renderer·Async Svelte | experimental | 별도 실험 브랜치에서만 평가 |

Custom renderer는 `experimental` 플래그 뒤에서 native app, terminal UI, PDF 같은 DOM 밖의 대상을 렌더링하는 API다. Async mode도 실험 상태이며, 해당 정리에는 여러 비동기 갱신이 진행될 때의 반응성 수정과 `getAbortSignal()`을 첫 `await` 전에 호출해야 한다는 breaking change가 적혀 있다.[1] 둘의 실험 상태는 Bun adapter 1.0과 SvelteKit 전체의 비동기 렌더링 안정성을 별도로 평가하게 한다. 이번 실습에서는 두 실험 기능을 켜지 않는다.

## 1단계: Node adapter를 Bun adapter로 바꾼다

공식 문서가 제시하는 가장 짧은 설치 경로는 다음과 같다.

```bash
npx sv add sveltekit-adapter="adapter:bun"
```

수동으로 설치하려면 `npm i -D @sveltejs/adapter-bun`을 사용하고 Vite 설정에 adapter를 넣는다. 여기서는 월간 정리에 명시된 최초 정식 버전을 검토한다는 뜻을 분명히 하기 위해 버전을 명시한다.

```bash
bun add -D @sveltejs/adapter-bun@1.0.0
```

SvelteKit 3의 Vite 설정 예시는 다음과 같다.

```js
// vite.config.js
import adapter from '@sveltejs/adapter-bun';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    sveltekit({
      adapter: adapter({
        out: 'build',
        precompress: true,
        serverOptions: {
          idleTimeout: 30
        }
      })
    })
  ]
});
```

공식 adapter는 standalone Bun 서버를 만들고, 생성된 서버는 요청 처리에 `Bun.serve`, client asset·prerendered output·`$app/server`의 `read`가 읽는 파일 응답에 `Bun.file`을 사용한다. 요구 런타임은 Bun 1.4 이상이다.[2] 단순히 “Node용 결과물을 Bun으로 실행해 본다”와 다르다. 정적 파일 처리와 요청 서버가 Bun용으로 구성되는 것이 이 adapter를 선택하는 이유다.

`precompress: true`는 client와 prerendered asset의 Brotli·gzip 변형을 빌드할 때 만들고, 요청의 `Accept-Encoding`에 따라 Brotli를 우선 협상한다. 다만 뒤에서 설명할 `compile`을 켜면 embedded asset이 identity path로 import되므로 이 옵션은 무시된다.[2] 컨테이너 배포용 디렉터리 빌드와 단일 바이너리 빌드를 같은 산출물로 생각하면 안 되는 첫 번째 지점이다.

## 2단계: standalone 서버 빌드 검증

adapter가 Bun build API를 호출하므로 production build 자체도 Bun에서 실행해야 한다. 문서는 Vite의 Node shebang을 덮기 위해 `--bun`을 명시한다.[2]

```bash
bun run --bun build
bun ./build
```

기본 출력은 `build` 디렉터리다. 이 모드의 실행에는 출력 디렉터리뿐 아니라 프로젝트의 `package.json`과 production dependency가 설치된 `node_modules`도 필요하다. production dependency는 externalise되고 development dependency는 앱에 bundle되는 것이 기본 경계다.[2] 그래서 컨테이너 이미지를 만들 때 `build/`만 복사하면 충분하다고 가정해서는 안 된다.

검증은 “프로세스가 뜬다”에서 끝내지 않는다. 다음과 같은 작은 표로 route별 기대를 문서화한다.

| 요청 | 기대 | 확인 이유 |
|---|---|---|
| `GET /` | HTML 200 | SSR 진입점 |
| `HEAD /` | body 없는 정상 응답 | Bun 1.4의 HEAD 처리 경계 |
| `GET /_app/immutable/...` | 장기 immutable cache | client asset 직통 처리 |
| 같은 asset + `If-None-Match` | 304, 빈 응답 | build-time ETag 재검증 |
| `POST /api/check` | SvelteKit endpoint 도달 | 정적 route와 method 분리 |
| 큰 request body | 설정한 제한에서 거절 | `BODY_SIZE_LIMIT` 운영값 |

공식 구현은 client asset과 prerendered output을 SvelteKit에 앞서 처리하고, 이 경로는 `GET`과 `HEAD`에만 적용한다. 모든 asset에는 build 시 계산한 ETag가 붙고, immutable 디렉터리에는 `Cache-Control: public,max-age=31536000,immutable`이 적용된다.[2] 이 특성 때문에 SSR 응답과 정적 응답의 latency를 한 통계로 합치면 병목을 잘못 찾을 수 있다.

프록시 뒤에서 운영한다면 origin과 client address도 별도 시험해야 한다. `ORIGIN`이나 `paths.origin`이 없을 때 adapter는 `Host`를 사용하고 production에서 TLS가 upstream에서 종료된다고 보고 기본 scheme을 `https`로 가정한다. `PROTOCOL_HEADER`, `HOST_HEADER`, `PORT_HEADER`, `ADDRESS_HEADER`를 설정할 수 있지만, 직접 접속 가능한 서버가 client가 보낸 forwarded header를 신뢰하면 host·scheme·주소를 위조할 수 있다.[2] 신뢰 프록시를 우회하는 네트워크 경로를 닫은 뒤 header를 활성화해야 한다.

```bash
ORIGIN=https://app.example.com \
HOST=0.0.0.0 \
PORT=3000 \
BODY_SIZE_LIMIT=1M \
SHUTDOWN_TIMEOUT=20 \
bun ./build
```

종료 동작도 배포 probe에 포함한다. 생성 서버는 `SIGINT`나 `SIGTERM`을 받으면 새 연결 수락을 중단하고 pending request를 기다린다. 기본 30초인 `SHUTDOWN_TIMEOUT`이 지나면 남은 연결을 강제로 닫고, 두 번째 종료 신호는 status 1로 즉시 종료한다.[2] Kubernetes의 `terminationGracePeriodSeconds`가 이 값보다 짧으면 adapter의 graceful shutdown 설계가 끝나기 전에 pod가 종료될 수 있다.

## 3단계: 단일 실행 파일은 별도 산출물로 제안한다

단일 실행 파일이 필요한 경우 adapter 설정에 `compile: true`를 추가한다.

```js
// vite.config.js 중 adapter 설정
adapter({
  out: 'build',
  buildOptions: {
    compile: true,
    minify: true,
    bytecode: true,
    sourcemap: 'linked'
  }
})
```

제안하는 빌드와 실행 명령은 다음과 같다.

```bash
bun run --bun build
./build/server
```

공식 문서에 따르면 이 모드의 `<out>/server`에는 server code, client asset, prerendered output, Bun runtime이 포함된다. target 문자열이나 `outfile`을 포함한 객체를 써서 이름 변경과 cross-compile도 지정할 수 있다.[2] 그러나 이것은 문서가 정의한 기능이지, 이 글에서 `./build/server`를 실제 생성하고 실행해 얻은 결과가 아니다. 따라서 “한 파일이 만들어졌다”, “몇 MB였다”, “Bun이 없는 Linux에서 실행됐다” 같은 문장은 검증 후에만 쓸 수 있다.

검증 계획은 최소한 다음 다섯 항목을 포함해야 한다.

1. build host와 target host의 OS·architecture를 기록한다.
2. target host에서 `bun`이 PATH에 없는 상태로 실행한다.
3. client asset과 prerendered route가 binary 내부에서 정상 제공되는지 확인한다.
4. native dependency, 동적 파일 읽기, source map 경로를 확인한다.
5. directory build와 동일한 route·header·shutdown 테스트를 반복한다.

Production dependency는 단일 실행 파일 모드에서 `node_modules`로 찾을 곳이 없으므로 기본적으로 bundle된다. 자신의 위치를 기준으로 파일을 읽는 `jsdom` 같은 package는 그대로 묶어서는 동작하지 않을 수 있다. 문서는 이런 package를 `external`에 넣고 `compile: { autoloadPackageJson: true }`를 함께 쓰는 경로를 제시한다.[2] “single executable”이라는 이름이 모든 native addon과 filesystem 상대 경로를 자동으로 이식한다는 뜻은 아니다.

## 4단계: `sv add devtools`로 개발 진단을 붙인다

배포 산출물을 만든 뒤에는 개발 서버로 돌아와 공식 add-on을 설치한다.

```bash
npx sv add devtools
```

이 명령은 `@vitejs/devtools`, `@sveltejs/vite-devtools-svelte`, 선택한 inspection tool을 development dependency로 추가하고 Vite config에 두 plugin을 필요한 순서로 넣는다. Svelte 패널은 in-page Vite DevTools dock과 `/.svelte-devtools/`에서 열 수 있으며, 개발 중 Svelte 진단을 위한 MCP endpoint도 추가된다.[3] 수동으로 plugin 순서를 추측하기보다 add-on이 만든 diff를 검토하는 편이 안전하다.

DevTools의 가치는 패널이 네 개 있다는 사실보다, 같은 사용자 동작을 서로 다른 관점에서 연결하는 데 있다.

### Component 패널

목록 페이지의 행, 필터, 상세 drawer처럼 반복되는 UI를 선택한다. 예상한 component instance가 생성됐는지, props가 어느 경계에서 바뀌는지, 조건부 UI가 사라질 때 instance도 정리되는지 본다. 월간 정리에 따르면 Svelte 5.58.0의 개발용 component metadata에는 snippet 이름과 element가 렌더링된 component instance 정보가 추가돼 DevTools 추적을 돕는다.[1]

검증 fixture는 “필터를 열고 닫기 20회”처럼 단순해야 한다. instance 수가 계속 늘어나면 즉시 memory leak이라고 단정하지 말고, component가 실제로 unmount됐는지와 DevTools sampling 시점을 함께 확인한다.

### Reactivity 패널

다음처럼 입력값, 파생 검색어, fetch 결과를 독립 상태로 둔 페이지를 준비한다.

```svelte
<script>
  let query = $state('');
  let normalized = $derived(query.trim().toLowerCase());
  let results = $state([]);

  async function search() {
    const response = await fetch(`/api/search?q=${encodeURIComponent(normalized)}`);
    results = await response.json();
  }
</script>

<input bind:value={query} aria-label="검색어" />
<button onclick={search}>검색</button>
<p>{normalized}</p>
<ul>{#each results as item}<li>{item.name}</li>{/each}</ul>
```

패널에서는 `query` 한 번의 변경이 어떤 derived value와 render update로 이어지는지 본다. “반응성이 보인다”는 관찰과 “불필요한 갱신이 성능 문제다”라는 판정은 다르다. 동일 fixture에서 update 횟수, main-thread 시간, network 호출 수를 함께 기록해야 한다.

### Routing 패널

`/items`에서 `/items/[id]`로 이동하고 뒤로 가기, query string 변경, 오류 route 진입을 반복한다. route tree와 navigation이 예상 경계를 따르는지, layout이 재사용되는지, load가 다시 실행되는 조건을 관찰한다. client-side navigation과 full reload를 섞으면 비교가 흐려지므로 링크 이동과 주소창 직접 이동을 각각 기록한다.

### Performance 패널

동일한 fixture를 cold navigation 5회, warm navigation 20회처럼 나눠 본다. DevTools 자체가 개발 환경에 추가된 진단 도구이므로 여기서 얻은 절대 시간을 production SLO로 쓰면 안 된다. 패널은 component update와 route 이동 중 어디에서 시간이 늘었는지 가설을 만드는 데 쓰고, 배포 build의 browser trace와 server trace로 다시 확인한다.

SvelteKit 3.3.0이 Vite DevTools dock을 지원하고 `sv@1.7.0`이 공식 add-on을 제공했다는 것은 서로 다른 릴리스 사건이다.[1] `sv add devtools`를 실행했다고 production bundle에 진단 UI가 포함돼야 하는 것도 아니다. 설치 후 production build의 dependency graph와 공개 route를 확인해 개발 전용 표면이 배포되지 않았는지 검증한다.

## 5단계: Cloudflare adapter 9는 별도 마이그레이션이다

Bun adapter와 Cloudflare adapter는 배포 target이 다르다. Bun 경로를 검증했다고 Cloudflare 설정도 호환된다고 볼 수 없다. `@sveltejs/adapter-cloudflare@9.0.0`은 major release이며 다음 breaking change를 포함한다.

- Cloudflare Pages 지원 제거
- Worker build 여부를 새 `worker` option으로 제어
- Wrangler의 `main` 값을 adapter가 자동 설정
- adapter의 `fallback` option 제거, Wrangler `assets.not_found_handling` 사용
- workerd preview에서 제공할 수 없는 `paths.assets` 거부
- unbundled deployment 지원

이 목록은 release tag의 major changes와 일치한다.[4] 특히 기존 Pages 프로젝트는 package version만 9로 올릴 일이 아니다. Workers로 target을 바꾸고 binding, asset fallback, preview, deploy command를 다시 검증해야 한다. `adapter-auto@9.0.0`도 Cloudflare에서는 Pages가 아니라 Workers용으로 build한다는 월간 정리의 경계를 함께 확인해야 한다.[1]

안전한 순서는 현재 adapter 8 build를 기준선으로 보관하고, 새 브랜치에서 Pages 전용 파일과 `fallback`, `paths.assets`, 수동 `main` 설정을 찾아낸 뒤, adapter 9 설정으로 한 항목씩 옮기는 것이다. `CLOUDFLARE_ENV`가 `.env`에서 선택한 Wrangler environment를 development platform binding에 반영하는 수정도 release에 포함돼 있으므로, dev·preview·배포가 같은 environment를 가리키는지 이름만 보지 말고 실제 binding으로 확인한다.[4]

## 팀에서 남길 검증 원장

이번 변경을 도구 설치로 끝내지 않으려면 다음 원장을 PR에 남기는 편이 좋다.

| 항목 | 기록할 증거 | 실패 시 되돌릴 곳 |
|---|---|---|
| Bun 요구 버전 | `bun --version`, lockfile | 기존 adapter와 runtime image |
| standalone build | build command, route smoke test | adapter 설정 |
| 정적 asset | ETag·304·cache header | CDN/adapter cache 설정 |
| proxy | origin·client IP fixture | forwarded header 설정 |
| shutdown | signal 시각·pending request 종료 | timeout·orchestrator grace |
| executable 제안 | target, checksum, clean-host 결과 | directory build |
| DevTools | 네 패널의 fixture별 관찰 | add-on diff |
| Cloudflare 9 | Pages→Workers, `worker`, asset fallback | adapter 8 기준선 |

단일 실행 파일에는 checksum을 붙이되, 같은 source에서도 byte-for-byte 차이가 날 수 있으므로 build toolchain, target, lockfile, environment를 함께 기록해야 비교 의미가 생긴다. DevTools screenshot만으로 성능 개선을 주장하지 말고, 재현 동작과 trace를 연결한다. Cloudflare migration은 Bun 배포의 fallback이 아니라 독립 target 전환으로 취급한다.

## 결론

이번 월간 정리에서 실무적으로 가장 유용한 조합은 “공식 Bun 배포 경로”와 “공식 개발 진단 경로”가 동시에 생겼다는 점이다. `adapter-bun@1.0.0`은 `Bun.serve`·`Bun.file`을 사용하는 standalone 서버를 만들며, 필요하면 Bun runtime과 asset까지 넣은 executable을 만들 수 있다.[2] `sv add devtools`는 component·reactivity·routing·performance 패널을 Vite DevTools dock에 연결한다.[3]

다만 각 요소의 채택 여부는 따로 판단해야 한다. directory 형태의 standalone 서버에서 route, asset, proxy, shutdown을 검증한 뒤 단일 실행 파일로 진행한다. 그다음 단일 실행 파일은 별도 산출물로 만들어 clean target host에서 시험한다. DevTools는 개발 fixture의 원인을 좁히는 도구로 쓰고 production 성능의 증명으로 과장하지 않는다. Cloudflare adapter 9는 Pages 제거를 포함한 별도 major migration이며, custom renderer와 Async Svelte는 여전히 experimental이다.[1][4] 이 경계를 지키면 두 달치 소식을 한꺼번에 읽고도 stable adapter, breaking migration, experimental runtime을 서로 바꿔 말하지 않을 수 있다.

## Sources

[1] https://svelte.dev/blog/whats-new-in-svelte-december-2026
[2] https://svelte.dev/docs/kit/adapter-bun
[3] https://svelte.dev/docs/cli/devtools
[4] https://github.com/sveltejs/kit/releases/tag/%40sveltejs/adapter-cloudflare%409.0.0
