---
title: 'TypeScript 7.1 RC 도입 가이드: CSS·텍스트·Wasm import를 타입으로 검증하기'
date: 2026-12-08 03:10:00 +0900
categories: ["개발/도구"]
description: 'stable이 아닌 TypeScript 7.1 RC에서 import attributes ambient module, source phase import, es2026, 새 API를 검토하고 브라우저·Node·bundler 차이를 분리하기 위한 도입 전 검증안을 제시한다.'
featured_image: 'https://picsum.photos/seed/typescript-7-1-rc-import-attributes-wasm/1600/900'
tags: [typescript, typescript-7-1, release-candidate, import-attributes, webassembly, source-phase-imports, es2026, vite]
---

![푸른 하늘 아래 피어난 파란 꽃송이](https://picsum.photos/seed/typescript-7-1-rc-import-attributes-wasm/1600/900)

TypeScript 7.1 RC는 여러 문법·라이브러리·API 변화를 함께 묶었다. CSS·텍스트·바이너리 import에 붙는 속성을 ambient module 선언의 일부로 만들고, `import source`를 파싱·타입 검사하며, `es2026` 라이브러리와 새 컴파일러 API를 한 릴리스 후보에 묶었다. 동시에 브라우저와 WASI에서 TypeScript 자체를 실행하기 위한 WebAssembly 패키지도 공개했다. 다만 2026년 12월 4일 발표된 단계는 **RC**이며 stable은 후속 릴리스다. TypeScript 팀도 feature-complete 단계라고 설명하면서 stable 전에는 중대한 버그 수정이 남을 수 있다고 선을 그었다.[1]

이 구분은 실습 설계에 직접 영향을 준다. TypeScript의 타입 지원, TC39 제안 단계, Node·브라우저의 실제 로딩, Vite 같은 bundler의 변환은 서로 다른 계약이다. `tsc --noEmit` 통과는 브라우저 배포를 검증하지 않으며, bundler의 CSS 처리도 표준 import attributes 구현을 증명하지 않는다.

이 글은 **도입 전 검증안**이다. 아래 명령과 코드는 실행 전 설계로 제공한다. RC를 격리된 브랜치와 지정한 런타임 조합에서 평가할 때 무엇을 성공·실패로 기록할지 제안한다.

## 네 층의 검증 경로

TypeScript 7.1 RC를 평가할 때는 한 개의 “지원 여부” 대신 네 층을 따로 적는 편이 안전하다.

| 층 | 확인 대상 | 통과가 증명하는 것 | 증명하지 못하는 것 |
|---|---|---|---|
| 타입 검사기 | `typescript@rc`, `.d.ts`, `tsconfig.json` | 구문을 파싱하고 선언에 따라 타입을 계산함 | 파일 존재, MIME, 런타임 로딩 성공 |
| ECMAScript 제안 | import attributes, source phase imports | 제안된 의미와 문법의 기준 | 모든 엔진의 기본 활성화 |
| 호스트 런타임 | Chrome·Firefox·Safari·Node | 해당 버전에서 실제 로딩·인스턴스화 | bundler의 변환·개발 서버 동작 |
| 빌드 도구 | Vite·Rollup·플러그인 | 개발·빌드 파이프라인이 자산을 처리함 | 원본 표준 구문을 그대로 지원함 |

Source Phase Imports는 TC39 Stage 3 제안이다. 정적 형태는 기본 binding 하나만 허용하는 `import source x from "…"`이고, 동적 형태는 `import.source("…")`다.[2] Stage 3는 설계가 구현 후보로 충분히 성숙했다는 신호이며 브라우저와 도구별 배포 상태는 호환성 표에서 확인한다. MDN도 이 기능을 experimental로 표시하고 현재 실용적인 source 객체를 제공하는 모듈 종류를 WebAssembly로 한정한다.[3]

Node의 경계도 따로 봐야 한다. Node 26 문서는 Wasm source phase import를 지원한다고 적지만 안정성 표시는 `1.2 - Release candidate`다. 또한 Node의 import attributes는 `type: "json"`과 `type: "text"`를 지원한다고 명시한다.[4] CSS의 `type: "css"`까지 Node에서 동일하게 동작한다고 일반화하면 안 된다. 브라우저, Node, bundler를 한 행의 “지원”으로 합치지 말아야 하는 이유다.

## 1단계: RC를 격리하고 타입 검사 계약부터 만든다

기존 stable 의존성은 유지하고 RC 평가용 작업 공간을 따로 둔다. 잠금 파일에는 실제 설치된 RC의 정확한 버전을 남기고, CI 로그에는 `tsc --version`을 보존한다.

```bash
set -euo pipefail
npm install --save-dev typescript@rc
npx tsc --version
npx tsc -p tsconfig.typecheck.json --noEmit
```

제안하는 타입 검사 설정은 다음과 같다.

```json
{
  "compilerOptions": {
    "target": "es2026",
    "lib": ["es2026", "dom"],
    "module": "esnext",
    "moduleResolution": "bundler",
    "strict": true,
    "noEmit": true,
    "verbatimModuleSyntax": true,
    "skipLibCheck": false
  },
  "include": ["src", "types", "type-tests"]
}
```

`moduleResolution: "bundler"`는 실제 제품이 bundler를 통과한다는 전제에서 타입 해석을 맞추기 위한 선택이다. Node에서 원본 ESM을 직접 실행하는 별도 산출물이 있다면 같은 설정 하나로 덮지 말고 `module: "nodenext"`용 검사를 추가해야 한다. TypeScript 발표에 따르면 source import를 사용하려면 `module`이 `esnext`, `nodenext`, `preserve` 중 하나여야 하고 `lib` 또는 `target`에 적절한 `esnext`가 필요하다.[1] 따라서 `target: "es2026"`만으로 source phase의 모든 전역 타입을 얻는다고 가정하지 말고 실제 RC 진단을 보고 `lib` 조합을 조정해야 한다.

여기서 `target: "es2026"`의 의미도 제한적이다. TypeScript 7.1은 `es2026`을 stable한 `target`·`lib` 옵션으로 제공하며 `Math.sumPrecise`, `Iterator.concat`, `JSON.rawJSON`, `Error.isError`, `Map.prototype.getOrInsert`, `Uint8Array`의 Base64·hex 계열 선언 등을 포함한다.[1] 그러나 라이브러리 선언과 배포 대상 엔진의 메서드 지원은 서로 다른 계약이다. 타입 검사와 런타임 지원 표를 각각 관리하거나 필요한 경우 polyfill을 검토해야 한다.

## 2단계: 속성별 ambient module로 CSS·텍스트·bytes를 구분한다

기존 프로젝트는 흔히 확장자만으로 자산 타입을 선언한다.

```ts
// 기존 방식: types/assets.d.ts
declare module "*.css" {
  const classes: Record<string, string>;
  export default classes;
}
```

이 선언은 CSS Modules를 쓰는 bundler에는 맞을 수 있지만, 브라우저식 `with { type: "css" }`가 돌려주는 `CSSStyleSheet`와는 다른 계약이다. TypeScript 7.1 RC에서는 import attributes를 ambient module 선언에 넣어 두 의미를 구별할 수 있다.[1]

```ts
// types/import-attributes.d.ts
// 이 파일은 top-level import/export가 없는 global .d.ts로 유지한다.

declare module "*" with { type: "css" } {
  const sheet: CSSStyleSheet;
  export default sheet;
}

declare module "*" with { type: "text" } {
  const text: string;
  export default text;
}

declare module "*" with { type: "bytes" } {
  const bytes: Uint8Array;
  export default bytes;
}
```

긍정 테스트는 속성과 기대 타입을 함께 명시한다.

```ts
// type-tests/assets-positive.ts
import theme from "../src/theme.css" with { type: "css" };
import license from "../LICENSE" with { type: "text" };
import icon from "../src/icon.bin" with { type: "bytes" };

theme satisfies CSSStyleSheet;
license satisfies string;
icon satisfies Uint8Array;
```

부정 테스트는 “컴파일되면 실패”하는 케이스를 남긴다. `@ts-expect-error`는 바로 다음 줄에 오류가 사라지면 자체적으로 진단을 내므로, RC 변경이나 선언 충돌을 포착하는 회귀 장치로 쓸 수 있다.

```ts
// type-tests/assets-negative.ts
// @ts-expect-error text 속성이 빠지면 이 프로젝트의 text 선언과 맞지 않아야 한다.
import noAttribute from "../LICENSE";

import text from "../LICENSE" with { type: "text" };
// @ts-expect-error text import는 Uint8Array가 아니다.
const bytes: Uint8Array = text;

import sheet from "../src/theme.css" with { type: "css" };
// @ts-expect-error CSSStyleSheet를 CSS Modules class map으로 오인하면 안 된다.
const classes: Record<string, string> = sheet;
```

다만 이 테스트가 검증하는 것은 선언 선택과 타입뿐이다. 공식 발표는 ambient module과 일치한 import가 디스크의 실제 파일 존재 여부를 검사하지 않는다고 명시한다. 존재하지 않는 파일도 이 선언에 맞을 수 있고, 실패는 bundler build나 런타임에서 나타난다.[1] 그래서 다음 세 가지를 별도 gate로 둔다.

1. `tsc --noEmit`: 속성 누락과 반환 타입 혼동을 잡는다.
2. production build: bundler가 해당 속성·자산을 실제로 처리하는지 확인한다.
3. runtime smoke test: 반환값이 `CSSStyleSheet`, `string`, `Uint8Array`인지 대상별로 확인한다.

ambient 선언을 라이브러리 패키지에 무조건 포함하는 것도 피해야 한다. TypeScript 팀은 이 선언을 기본 lib에 넣지 않았고, 라이브러리보다는 최종 사용자가 자신의 `lib.dom`·`@types/node`·호스트 조합에 맞춰 선언하도록 권고한다.[1] 라이브러리가 전역 wildcard 선언을 배포하면 소비자의 loader 의미를 덮거나 미래 내장 선언과 충돌할 수 있다.

## Vite와 브라우저 import를 같은 기능으로 부르지 않는다

Vite 프로젝트에서 `import "./theme.css"`는 개발 서버와 build pipeline이 이해하는 자산 import일 수 있다. CSS Modules라면 기본 export가 class-name map처럼 취급될 수도 있다. 반면 `with { type: "css" }`는 호스트가 CSS module script를 읽어 `CSSStyleSheet`를 제공한다는 별도 의미다. TypeScript 7.1의 새 ambient 선언은 이 둘을 타입 수준에서 구별하며, Vite loader 설치는 bundler 설정이 담당한다.

따라서 Vite 8.4와 함께 평가하더라도 다음을 실제 build matrix로 확인해야 한다.

| 케이스 | 타입 기대값 | build에서 확인할 것 | 브라우저에서 확인할 것 |
|---|---|---|---|
| 기존 CSS Modules import | `Record<string, string>` 등 프로젝트 계약 | class 변환·파일명·source map | 클래스가 실제 DOM에 적용됨 |
| `type: "css"` import | `CSSStyleSheet` | 구문 보존 또는 명시적 변환 | `adoptedStyleSheets` 적용 가능 |
| `type: "text"` import | `string` | raw text 처리와 인코딩 | 내용·줄바꿈·MIME 처리 |
| `type: "bytes"` import | `Uint8Array` | binary 보존·asset URL 오인 방지 | byte length·magic bytes |
| `import source` Wasm | `AbstractModuleSource`/실제 `WebAssembly.Module` | parser와 asset graph 지원 | 대상 엔진에서 인스턴스화 |

Vite의 제안 문법 지원 여부는 실제 build 결과로 판정한다. build가 구문을 그대로 남기는지, loader가 다른 형태로 낮추는지, 아예 parser 오류를 내는지 결과를 기록해야 한다. 개발 서버 성공만으로 production build 성공을 대신하지 말고 두 경로를 모두 본다.

## 3단계: Wasm은 source 획득과 exports 타입을 나눠 검증한다

`import source`는 WebAssembly 모듈을 즉시 실행한 namespace가 아니라, 호스트가 가져오고 컴파일했지만 아직 링크·평가하지 않은 source 객체로 받는 문법이다. WebAssembly에서는 실제 객체가 `WebAssembly.Module`이고, 이를 여러 import object로 인스턴스화할 수 있다.[2][3]

```ts
// src/wasm/counter.ts
import source counterModule from "./counter.wasm";

interface CounterExports {
  increment(): number;
}

export async function createCounter(initial: number): Promise<CounterExports> {
  if (!(counterModule instanceof WebAssembly.Module)) {
    throw new TypeError("counter.wasm did not load as WebAssembly.Module");
  }

  const instance = await WebAssembly.instantiate(counterModule, {
    env: { initial: new WebAssembly.Global({ value: "i32", mutable: false }, initial) }
  });

  const candidate = instance.exports as Partial<CounterExports>;
  if (typeof candidate.increment !== "function") {
    throw new TypeError("counter.wasm is missing increment export");
  }
  return candidate as CounterExports;
}
```

이 예제의 interface는 애플리케이션이 추가한 계약이며 Wasm 바이너리에서 자동 추론되지 않는다. TypeScript가 `import source`를 받아들인다고 `increment`의 이름·매개변수·반환형까지 바이너리에서 검증해 주는 것은 아니다. 생산 파이프라인에서는 WIT 또는 Wasm toolchain이 생성한 binding을 사용하거나, 위처럼 런타임 shape check를 둬야 한다.

또한 static source import와 dynamic `import.source()`를 각각 테스트한다. 정적 import는 module graph 분석에 유리하고, 동적 형태는 선택적 기능을 지연 로드하는 데 맞는다. 두 호출이 같은 module request를 가리킬 때 source 객체 identity가 유지되는지도 제안의 확인 항목이다.[1][2]

```ts
import source staticModule from "./counter.wasm";

const dynamicModule = await import.source("./counter.wasm");
if (staticModule !== dynamicModule) {
  throw new Error("source module identity contract failed");
}
```

하지만 이 코드는 **실행한 결과가 아니라 제안 fixture**다. Node 검증은 Node 26의 정확한 patch 버전, `package.json`의 ESM 설정, Wasm 파일 hash와 명령을 함께 기록해야 한다. Node 문서상 source phase import는 RC 안정성이고, Node의 Wasm ESM 로더가 적용하는 compile-time builtins가 직접 `WebAssembly.compile()`한 결과와 완전히 같다고 가정해서도 안 된다.[4]

브라우저 검증은 더 보수적으로 설계한다. MDN의 experimental 표시와 호환성 표를 기준으로 지원 대상 브라우저의 실제 버전을 명시하고, 미지원 브라우저에는 기존 경로를 남긴다.[3]

```ts
// 폭넓은 브라우저를 위한 별도 fallback 후보
export async function compileCounterFallback(url: URL) {
  const response = await fetch(url);
  return WebAssembly.compileStreaming(response);
}
```

fallback과 source import의 동등성은 다음 항목으로 확인한다. 서버의 `Content-Type`, CSP, URL 해석, cache key, loader의 compile option이 source import와 수동 fetch 경로에서 같은지 확인해야 한다. feature detection도 `WebAssembly` 전역만 검사해서는 부족하다. 전역이 있어도 parser가 `import source`를 거부할 수 있으므로, 진입점이나 build 산출물로 지원 cohort를 나누는 편이 안전하다.

## 4단계: 새 TypeScript API와 실험 Wasm 패키지를 혼동하지 않는다

TypeScript 7.1은 API를 `typescript/sync`, `typescript/async`, `typescript/fs`, `typescript/ast`, `typescript/ast/is`, `typescript/ast/factory` 같은 목적별 entry point로 나눴다. `typescript/sync`의 `API`와 `Program`은 Go와 JavaScript 런타임 사이의 자원을 잡으므로 `using` 또는 명시적 `close`·`dispose`가 필요하다. snapshot과 layered filesystem은 편집 전후 상태나 메모리 안의 가상 파일을 모델링할 수 있다.[1]

```ts
import { API } from "typescript/sync";

using api = new API();
const parsed = api.parseCommandLine(["--strict", "--noEmit", "src/index.ts"]);
using program = api.createProgram(parsed.fileNames, parsed.options);
const diagnostics = [
  ...program.getSyntacticDiagnostics(),
  ...program.getSemanticDiagnostics()
];
```

이 API 검증은 CLI와 같은 결과가 나오는지 비교하는 방식으로 시작할 수 있다. 단, 공식 예제의 API 호출은 `tsconfig.json`을 자동 발견하지 않고 `--project`도 지원하지 않는다고 설명한다.[1] 기존 `tsc -p`를 몇 줄의 API 코드로 바꾸고 결과가 같을 것이라고 가정하면 옵션·root file·filesystem 차이를 놓친다.

여기서 **실험 WebAssembly 패키지**는 애플리케이션의 `.wasm` 파일을 import하는 기능과 별개다. 발표에 나온 `typescript/wasm`은 `@typescript/typescript-wasip1/wasm`을 설치했을 때 쓰는 experimental entry point다. 목적은 TypeScript 7.1 컴파일러/API 자체를 브라우저나 WASI 환경에서 더 쉽게 실행하는 것이다.[1] 이를 stable `typescript` 패키지의 정식 기본 컴파일러 경로처럼 취급하면 안 된다.

검증 표도 별도로 둔다.

| 대상 | 패키지/entry point | 상태 | 제안하는 판정 |
|---|---|---|---|
| Node 기반 RC 컴파일러 API | `typescript/sync`, `typescript/async` | 7.1 RC 기능 | 기존 CLI 진단과 fixture별 비교 |
| 브라우저·WASI용 컴파일러 | `@typescript/typescript-wasip1/wasm`, `typescript/wasm` | **experimental** | 별도 prototype, bundle 크기·초기화·dispose 측정 |
| 앱의 Wasm source import | `import source x from "./x.wasm"` | Stage 3/호스트별 지원 차이 | Node·브라우저·bundler matrix |

experimental 패키지의 성공 기준에는 “브라우저에서 뜬다”만 넣지 않는다. 초기 download 크기, cold initialization, 동일 소스의 diagnostics parity, snapshot 갱신, 메모리 해제, worker 격리, CSP, WASI 권한과 오류 전달을 측정해야 한다. 이 수치들은 이 글에서 측정하지 않았으므로 성능 향상이나 운영 적합성을 주장하지 않는다.

## 제안하는 CI matrix와 승격 기준

RC는 격리된 평가 범위에서 다음 관측 대상을 기록한다.

```text
A. typecheck
   - stable TypeScript 기준선
   - typescript@rc
   - positive/negative import-attribute fixtures

B. build
   - Vite 8.4 development build
   - Vite 8.4 production build
   - source import parser/asset 처리 결과

C. runtime
   - 지원 Node patch 버전
   - Chrome/Firefox/Safari의 조직 지원 최저 버전
   - CSSStyleSheet/text/bytes 실제 반환 shape
   - Wasm source identity, imports, exports, 실패 경로

D. compiler API prototype
   - sync/async diagnostics parity
   - dispose 이후 접근 실패
   - experimental wasip1 package는 별도 job
```

승격 조건은 다음처럼 보수적으로 잡을 수 있다.

1. stable 대비 새 진단을 모두 분류하고, 무시하는 진단은 소유자와 만료일을 둔다.
2. import attributes의 속성 누락 부정 테스트가 계속 실패한다.
3. 파일 부재·잘못된 MIME·지원하지 않는 attribute·손상된 Wasm이 build 또는 runtime gate에서 확실히 실패한다.
4. 지원 대상 브라우저 중 원본 `import source`를 처리하지 못하는 cohort에는 별도 산출물 또는 fallback이 있다.
5. Node 결과를 브라우저 지원 근거로, Vite 결과를 표준 호스트 지원 근거로 대체하지 않는다.
6. `@typescript/typescript-wasip1/wasm`은 experimental track에 남기고 기본 빌드의 단일 실패점으로 만들지 않는다.
7. TypeScript 7.1 stable이 나온 뒤 RC 지정 버전을 제거하기 전에 전체 matrix를 다시 실행한다.

## 결론: 타입 선언 이후의 gate

TypeScript 7.1 RC의 import-attribute ambient module은 자산 import를 확장자 관습이 아니라 `type` 속성의 계약으로 표현할 수 있게 한다. 덕분에 CSS Modules의 class map, 브라우저식 `CSSStyleSheet`, text의 `string`, bytes의 `Uint8Array`를 한 프로젝트 안에서도 구분할 여지가 생긴다. `import source` 지원은 Wasm의 fetch·compile과 인스턴스화를 독립 단계로 만들어 여러 import object를 주입하는 설계를 타입 검사 대상으로 끌어온다.

그러나 RC 컴파일 성공은 파일 존재나 브라우저 실행을 보증하지 않는다. Stage 3 제안의 전 브라우저 배포 여부는 별도 호환성 표에서 확인하고, Node의 지원 상태와 브라우저의 상태도 같지 않다. bundler가 자산을 처리하는 방식은 호스트 표준 import와 별개이며, `typescript/wasm`과 `@typescript/typescript-wasip1/wasm`은 여전히 **experimental**이다. 따라서 지금의 적절한 결론은 “stable 전환 완료”가 아니라 “타입·build·runtime·experimental compiler를 각각 다루는 RC 검증을 시작할 수 있다”이다.

## Sources

[1] https://devblogs.microsoft.com/typescript/announcing-typescript-7-1-rc/
[2] https://github.com/tc39/proposal-source-phase-imports
[3] https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/import/source
[4] https://nodejs.org/docs/latest-v26.x/api/esm.html
