---
title: 'Node.js 26.14 LTS 도입 가이드: `mkstemp()`, `subprocess.timedOut`, 테스트 mock 헬퍼'
date: 2026-12-08 02:35:00 +0900
categories: ["개발/백엔드"]
description: 'Node.js 26.14.0 Lithium LTS의 임시 파일, 자식 프로세스 timeout 판별, node:test mock 헬퍼를 작은 작업 실행 CLI의 제안 코드와 테스트 설계로 정리하고 실험 기능과 성능 해석의 경계를 짚는다.'
featured_image: 'https://picsum.photos/seed/nodejs-26-14-lts-practical-apis/1600/900'
tags: [nodejs, lithium-lts, child-process, node-test, temporary-file, abortsignal]
---

![짙은 안개에 윗부분이 가려진 산봉우리](https://picsum.photos/seed/nodejs-26-14-lts-practical-apis/1600/900)

Node.js 26.14.0은 `Lithium` LTS 라인의 semver-minor 릴리스다. 눈에 띄는 변화는 거대한 프레임워크보다 작은 운영 불확실성을 줄이는 API들이다. `fsPromises.mkstemp()`는 이름 충돌 없이 임시 파일을 만들고 연다. `subprocess.timedOut`은 자식 프로세스가 timeout 때문에 종료 신호를 받았는지 알려 준다. 기본 테스트 러너에는 `mockReturnValue()`, `mockResolvedValue()`, `mockRejectedValue()`, `mockThrownValue()`가 추가됐다. 같은 릴리스에는 `AbortSignal` 내부 경로 최적화와 `--experimental-strip-private-modules`도 포함됐다.[1]

이 글은 이 기능들을 “작업 결과를 임시 파일에 쓰고, 제한 시간 안에 검사 프로세스를 실행한 뒤, JSON으로 결과를 내보내는 CLI”에 연결한다. 예제의 범위는 실제 서비스 배포 전 단계의 설계안이다. 작성 환경의 Node.js는 24.15.0이어서 26.14 전용 API의 동작 시험은 하지 않았고, 코드 블록은 별도 파일로 추출해 `node --check`로 구문만 확인한다. 따라서 아래의 예상 출력도 실행 기록이 아니라 인터페이스 설명이다.

## 세 기능이 해결하는 서로 다른 실패

세 API를 하나의 “편의 기능 묶음”으로 보면 설계가 흐려진다. 각각 막는 실패가 다르다.

| 기능 | 줄이는 불확실성 | 대신 보장하지 않는 것 |
|---|---|---|
| `mkstemp()` | 임시 경로 선택과 파일 생성을 한 동작으로 묶어 이름 경쟁을 줄임 | 자동 삭제, 디스크 암호화, 내용의 비밀성 |
| `subprocess.timedOut` | 종료 신호의 원인이 `timeout` 옵션 만료인지 구분 | 자식이 이미 완전히 종료됐다는 보장 |
| mock return/promise 헬퍼 | 테스트에서 고정 반환·resolve·reject·throw 의도를 짧게 표현 | 실제 파일시스템·프로세스 통합 동작 검증 |

`mkstemp()`는 26.14.0에서 추가됐지만 현재 문서상 **Stability 1, Experimental**이다. Promise API는 `{ path, handle }`을 돌려주며, 파일은 생성과 열기가 한 동작으로 이뤄진다. POSIX에서는 소유자만 읽고 쓸 수 있게 만들어진다. 그러나 파일은 자동으로 지워지지 않는다. 호출자가 `FileHandle`을 닫고 더 이상 필요 없을 때 경로를 삭제해야 한다.[2] LTS 릴리스에 들어갔다는 사실과 개별 API가 stable이라는 판단은 별개다.

`subprocess.timedOut`은 `spawn()`, `exec()`, `execFile()`, `fork()`에 준 `timeout`이 만료돼 `killSignal`이 전송됐을 때 `true`가 된다. 중요한 단서가 있다. 기존 `subprocess.killed`와 마찬가지로 이 값만으로 자식 프로세스가 이미 종료됐다고 판단할 수 없다.[3] 결과 파일을 읽거나 다음 작업을 시작하려면 `exit` 또는 `close`를 기다려야 한다. 파이프의 출력까지 모두 닫힌 시점을 원한다면 여기서는 `close`를 사용한다.

새 mock 메서드는 `node:test`의 `MockFunctionContext`, 즉 `fn.mock`에 붙는다. `mockReturnValue(value)`는 `() => value`, `mockResolvedValue(value)`는 `() => Promise.resolve(value)`, `mockRejectedValue(reason)`은 `() => Promise.reject(reason)`, `mockThrownValue(value)`는 값을 던지는 구현의 축약형이다.[4] Jest식 이름에 익숙하더라도 호출 위치를 `fn.mock.mockResolvedValue(...)`처럼 정확히 써야 한다.

## 작은 CLI의 계약부터 정한다

CLI 이름을 `job-probe`라고 하자. 입력은 실행할 JavaScript 파일과 제한 시간이다. 결과는 다음 상태 중 하나다.

- `ok`: 프로세스가 제한 시간 안에 종료 코드 0으로 끝남
- `failed`: 프로세스가 끝났지만 종료 코드가 0이 아님
- `timed_out`: Node.js의 `timeout` 옵션 만료로 종료 신호가 전송됨
- `spawn_error`: 실행 파일을 시작하지 못함

결과의 임시 파일에는 표준 출력과 표준 오류를 함께 저장한다. 임시 파일은 일반 진단 데이터용이며 비밀 저장소 역할은 맡지 않는다. 토큰이나 개인정보가 출력될 가능성이 있으면 애초에 로그를 필터링하고, 저장 기간과 디렉터리 정책을 별도로 정해야 한다. 또한 timeout은 예외 메시지 문자열이 아니라 독립된 운영 결과로 기록한다.

다음은 **Node.js 26.14.0을 대상으로 한 제안 코드**다. 이 환경에서는 실행하지 않았으며 구문 검사만 수행한다.

```js
// job-probe.mjs — 제안 예제, Node.js 26.14.0 대상
import { spawn } from 'node:child_process';
import { mkstemp, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

export async function runJob(script, { timeout = 1_000 } = {}) {
  const { path, handle } = await mkstemp(join(tmpdir(), 'job-probe-'));

  try {
    const child = spawn(process.execPath, [script], {
      timeout,
      stdio: ['ignore', handle.fd, handle.fd],
    });

    const outcome = await new Promise((resolve) => {
      child.once('error', (error) => resolve({ error }));
      child.once('close', (code, signal) => resolve({ code, signal }));
    });

    if (outcome.error) {
      return { status: 'spawn_error', code: null, signal: null, path };
    }
    const { code, signal } = outcome;
    if (child.timedOut) {
      return { status: 'timed_out', code, signal, path };
    }
    return {
      status: code === 0 ? 'ok' : 'failed',
      code,
      signal,
      path,
    };
  } finally {
    await handle.close();
  }
}

export async function main(argv, run = runJob) {
  const [script, timeoutText = '1000'] = argv;
  const timeout = Number(timeoutText);

  if (!script || !Number.isSafeInteger(timeout) || timeout <= 0) {
    throw new TypeError('usage: job-probe <script> <positive-timeout-ms>');
  }

  const result = await run(script, { timeout });
  process.stdout.write(`${JSON.stringify(result)}\n`);
  return result.status === 'ok' ? 0 : result.status === 'timed_out' ? 124 : 1;
}

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}

export async function removeResult(path) {
  await unlink(path);
}
```

이 구조에서 눈여겨볼 점은 네 가지다.

첫째, `mkstemp(join(tmpdir(), 'job-probe-'))`의 난수 문자는 prefix 바로 뒤에 붙는다. 이 API는 임시 디렉터리 대신 해당 prefix를 가진 파일을 만든다. 문서가 반환하는 `path`와 열린 `handle`을 함께 사용해야 한다.[2]

둘째, `stdio`에 열린 파일 descriptor를 넘겨 자식의 stdout과 stderr를 같은 파일로 보낸다. 출력 순서를 엄밀히 보존하는 감사 로그가 필요하다면 두 스트림을 따로 받고 각 레코드에 시각과 채널을 붙여야 한다. 이 간단한 예제는 작은 진단 도구의 경계를 택했다.

셋째, `child.timedOut`은 반드시 `close`를 기다린 뒤 읽는다. timeout 직후 속성을 보고 파일을 곧바로 읽는 식으로 바꾸면, 자식이 종료 신호를 처리하는 동안 남긴 출력이나 파이프 종료를 놓칠 수 있다. 또 POSIX의 `SIGTERM`과 Windows 종료 동작이 같다고 가정하지 않는다. 제한 시간 이후에도 정리 시간이 중요한 프로그램이라면 별도의 grace period와 강제 종료 정책을 설계해야 한다.

넷째, `runJob()`은 임시 파일을 닫지만 자동 삭제하지 않는다. 반환 직후 지우면 호출자가 진단 내용을 읽을 수 없기 때문이다. 실제 CLI는 성공 결과는 즉시 삭제하고 실패 결과는 짧게 보존하거나, `--keep-output` 옵션을 두는 식으로 수명 정책을 명시해야 한다. `removeResult()`를 따로 둔 이유다.

## 제어 흐름부터 단위 테스트로 잠근다

프로세스를 매 테스트마다 실제로 띄우면 timeout 테스트가 느리고 플랫폼 차이에도 민감해진다. `main()`에 주입된 `run` 함수를 mock해 exit-code 매핑과 입력 검증을 단위 테스트한다. 그 다음 별도 통합 테스트에서 실제 `runJob()`과 fixture를 검증하는 2층 구조가 낫다.

다음 역시 **26.14.0 대상 제안 테스트이며 실행하지 않았다**. 구문 검사만 수행한다.

```js
// job-probe.test.mjs — 제안 예제, Node.js 26.14.0 대상
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { main } from './job-probe.mjs';

test('성공 결과는 exit code 0으로 바꾼다', async (t) => {
  const run = t.mock.fn();
  run.mock.mockResolvedValue({
    status: 'ok', code: 0, signal: null, path: '/tmp/example',
  });

  assert.equal(await main(['fixture.mjs', '250'], run), 0);
  assert.equal(run.mock.callCount(), 1);
  assert.deepEqual(run.mock.calls[0].arguments, [
    'fixture.mjs', { timeout: 250 },
  ]);
});

test('timeout 결과는 exit code 124로 바꾼다', async (t) => {
  const run = t.mock.fn();
  run.mock.mockResolvedValue({
    status: 'timed_out', code: null, signal: 'SIGTERM', path: '/tmp/example',
  });

  assert.equal(await main(['slow.mjs', '10'], run), 124);
});

test('동기 설정 조회는 mockReturnValue로 고정한다', (t) => {
  const readDefaults = t.mock.fn();
  readDefaults.mock.mockReturnValue({ timeout: 500 });

  assert.deepEqual(readDefaults(), { timeout: 500 });
});

test('실행기 장애를 promise rejection으로 표현한다', async (t) => {
  const run = t.mock.fn();
  run.mock.mockRejectedValue(new Error('runner unavailable'));

  await assert.rejects(
    main(['fixture.mjs', '250'], run),
    { message: 'runner unavailable' },
  );
});

test('잘못된 timeout은 실행기를 부르기 전에 거부한다', async (t) => {
  const run = t.mock.fn();
  run.mock.mockThrownValue(new Error('must not run'));

  await assert.rejects(
    main(['fixture.mjs', '0'], run),
    { name: 'TypeError' },
  );
  assert.equal(run.mock.callCount(), 0);
});
```

`mockReturnValue()`와 promise 헬퍼의 장점은 단순히 글자 수가 줄어드는 데 있지 않다. 동기 반환인지, 이행되는 Promise인지, 거부되는 Promise인지 테스트 의도가 API 이름에 드러난다. 반대로 실제 프로세스 timeout과 파일 권한은 mock으로 증명할 수 없다. 통합 테스트에서는 최소한 다음을 별도로 확인해야 한다.

1. 즉시 종료하는 fixture가 `ok`와 코드 0을 만든다.
2. 1초 이상 대기하는 fixture에 10ms timeout을 주면 `timed_out`이 된다.
3. 존재하지 않는 실행 경로나 권한 문제는 `spawn_error`로 기록된다.
4. 생성된 경로가 서로 다르고, handle을 닫은 뒤 명시적으로 삭제할 수 있다.
5. POSIX 환경에서는 생성 직후 mode가 소유자 읽기·쓰기 범위인지 확인한다.
6. 테스트가 실패해도 임시 파일을 정리하는 teardown이 작동한다.

문서 예제처럼 `mkstemp()`의 파일은 자동 제거되지 않으므로 테스트의 `t.after()`에서 정리해야 한다.[2] 실제 통합 테스트를 추가할 때는 fixture가 자식 프로세스나 임시 파일을 남기지 않았는지도 CI 종료 단계에서 확인한다.

## `AbortSignal` 최적화는 어디까지 말할 수 있나

릴리스 노트에는 “speed up `AbortSignal`”이라는 한 줄이 있다.[1] 이는 Node.js 내부 구현의 특정 경로가 빨라졌다는 신호다. 그러나 이 문장만으로 HTTP 처리량, CLI 실행 시간, 메모리 사용량, 애플리케이션 전체 지연이 개선됐다고 결론 내릴 수는 없다. 애플리케이션이 signal 생성·구독·전파를 얼마나 자주 하는지, 실제 병목이 네트워크인지 파싱인지 자식 프로세스인지에 따라 관측 결과가 달라진다.

따라서 업그레이드 검증은 두 층으로 구성한다. 첫째, 동일한 AbortController 생성·listener 등록·abort 전파 작업을 24.x와 26.14.0에서 충분히 반복해 해당 미시 경로를 비교한다. 둘째, 실제 서비스의 대표 요청이나 작업 큐를 같은 부하로 재생해 p50·p95·p99 지연, CPU, allocation, event-loop delay를 본다. 첫 번째가 개선돼도 두 번째가 그대로일 수 있으며, 두 결과는 서로 다른 측정 범위를 반영한다. 공식 릴리스 노트가 앱 전체 성능 향상을 보장한 적이 없기 때문이다.

CLI에서도 `AbortSignal.timeout()`을 `spawn()`의 `signal`에 넣는 방법과 `timeout` 옵션은 의미가 다르다. 26.14 문서는 `signal`이 외부 취소와 timeout에는 적절하지만 장기 프로세스의 일반적인 자원 해제 수단으로 사용하는 것은 deprecated라고 설명한다.[3] 이 글의 목적은 timeout 원인을 `subprocess.timedOut`으로 분류하는 것이므로 `spawn(..., { timeout })`을 택했다. 사용자 취소까지 합치려면 `timed_out`, `aborted`, 일반 실패를 별도 상태로 모델링해야 한다.

## 실험 플래그는 격리된 평가 경로에 둔다

26.14.0 릴리스에는 `--experimental-strip-private-modules` 플래그도 추가됐다.[1] 이름에 `experimental`이 들어간 기능을 stable 모듈 로딩 계약처럼 문서화해서는 안 된다. 기본 활성화 여부, 지원 문법, 오류 형태, 이후 릴리스의 변경 가능성은 버전별 관측값으로 관리해야 한다.

특히 “Node.js 26 LTS이므로 이 플래그도 LTS 기간 내내 호환된다”는 추론은 성립하지 않는다. LTS는 릴리스 라인의 유지 정책이고, 개별 실험 기능의 안정성 표시는 별도 계약이다. 프로덕션 CLI의 핵심 경로는 이 플래그 없이 동작하게 두고, 실험 브랜치에서만 명시적으로 켜며, 정확한 Node.js patch 버전을 명시한 CI를 두는 편이 안전하다. 이 글의 CLI와 테스트도 해당 플래그에 의존하지 않는다.

## 업그레이드 체크리스트

Node.js 26.14.0으로 옮길 때는 “새 메서드가 존재한다”에서 끝내지 말고 다음 순서로 검토한다.

- 런타임을 `26.14.0`으로 지정하고 `process.version`을 CI 산출물에 기록한다.
- `mkstemp()` 사용 지점마다 close와 unlink 소유자를 정한다. 실험 API를 허용하지 않는 조직이면 기존 `open(..., 'wx')` 반복 또는 검증된 라이브러리를 유지한다.
- 자식 프로세스 결과 모델에 `timed_out`을 추가하되, `timedOut === true`를 “이미 종료됨”으로 해석하지 않는다.
- timeout 테스트는 단위 mock과 실제 느린 fixture 통합 테스트를 각각 운영한다.
- mock 헬퍼를 쓸 때 `fn.mock.mockResolvedValue()` 호출 형태와 최소 런타임 버전을 패키지의 `engines`에 반영한다.
- `AbortSignal` 최적화는 signal-heavy 미시 벤치마크와 대표 워크로드를 모두 측정한 뒤 조직의 결과로만 보고한다.
- `--experimental-strip-private-modules`는 실험 기능으로 표시하고 핵심 배포 경로의 요구사항에서 제외한다.

26.14.0의 실무 가치는 화려한 숫자보다 상태를 더 정확하게 표현하는 데 있다. 임시 파일은 “경로를 골랐다”가 아니라 “충돌 없이 만들고 열었다”가 된다. 프로세스 실패는 “signal을 받았다”가 아니라 “timeout 옵션 만료가 원인이었다”까지 구분된다. 테스트는 동기 반환과 Promise 이행·거부를 구현 함수 대신 의도 중심 헬퍼로 읽을 수 있다. 다만 그 편의성을 안전성 보증이나 전역 성능 향상으로 확대하지 않는 것이 LTS API를 제대로 쓰는 출발점이다.

## Sources

[1] https://github.com/nodejs/node/releases/tag/v26.14.0
[2] https://nodejs.org/docs/latest-v26.x/api/fs.html#fspromisesmkstempprefix-options
[3] https://nodejs.org/docs/latest-v26.x/api/child_process.html#subprocesstimedout
[4] https://nodejs.org/docs/latest-v26.x/api/test.html#class-mockfunctioncontext
