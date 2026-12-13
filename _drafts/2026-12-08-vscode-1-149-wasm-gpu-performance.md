---
title: 'VS Code 1.149 성능 평가안: Wasm 구문 강조와 GPU 편집기 렌더러'
date: 2026-12-08 02:55:00 +0900
categories: ["개발/도구"]
description: '대형 소스 파일과 긴 줄 fixture에서 VS Code 1.149의 WebAssembly TextMate 토크나이저와 실험적 GPU 렌더러를 분리 비교하기 위한 재현 절차와 성능 평가안.'
featured_image: 'https://picsum.photos/seed/vscode-1-149-wasm-gpu-performance/1600/900'
tags: [vscode, performance, webassembly, gpu, textmate, benchmark, editor]
---

![파란 하늘과 수평선 아래 잔잔한 바다](https://picsum.photos/seed/vscode-1-149-wasm-gpu-performance/1600/900)

VS Code 1.149는 2026년 12월 2일 공개된 Stable 릴리스다. 이 버전에는 편집기 성능을 겨냥한 두 선택지가 들어왔다. `editor.textMateWebAssembly`는 TextMate 구문 강조 엔진의 Rust 포트를 WebAssembly로 실행하고, `editor.experimentalGpuAcceleration`은 편집기 본문을 DOM 대신 GPU 경로로 그린다. 둘 다 기본값은 꺼져 있으며 **experimental**이다.[1]

Microsoft가 공개한 측정은 눈길을 끈다. WebAssembly 경로는 대부분의 언어에서 구문 강조가 2~3배 빨랐고 줄마다 유지하는 토크나이저 상태 메모리는 약 절반이었다. GPU 렌더러는 일반 파일 스크롤에서 CPU 시간을 27%, 긴 줄에 줄 바꿈을 끈 조건에서 57% 줄였으며, 매우 조밀한 5K 화면에서는 스크롤 CPU 시간이 절반으로 내려갔다고 한다. 그러나 이 수치는 Microsoft가 특정 파일, 언어, MacBook Pro M5 Pro와 120Hz 화면에서 얻은 **공급자 측정**이다. 적용 범위는 해당 언어, 테마, 확장, GPU, 운영체제 조합의 공급자 측정까지다.[1]

따라서 도입 질문은 “2배 빨라지는가?”가 아니라 “우리의 느린 파일에서 어느 단계가 병목이며, 두 실험 기능 중 무엇이 그 병목을 줄이는가?”여야 한다. 이 글은 대형 소스 파일과 긴 줄 fixture를 만들고, 토큰화와 렌더링을 독립 측정한 뒤, 기본 DOM 경로를 기준선으로 네 설정 조합을 비교하는 실험안을 제시한다. 아래 숫자 중 Microsoft 발표를 인용한 값 외에는 실측 결과가 아니다.

## 두 기능의 병목 지도

`editor.textMateWebAssembly`는 화면 그리기 대신 텍스트 토큰화 경로를 바꾼다. TextMate grammar와 정규식을 이용해 각 줄을 토큰으로 나누고, 다음 줄을 해석하는 데 필요한 line state를 유지하는 경로를 바꾼다. 파일을 열었을 때 전체 구문 강조가 끝나는 시간과 토큰화 상태의 메모리가 주 측정 대상이다. 같은 색이 빨리 완성되는지가 핵심이며 스크롤 FPS만 보면 효과를 놓친다.

Rust 포트의 원 PR은 238개 비교 파일에서 토큰 차이가 없었다고 보고했고, WebAssembly 빌드는 9개 파일 묶음에서 기존 9.3.2 조합보다 2.11배 빨랐다고 기록한다. VS Code 통합 PR에서는 Apple M5 Pro의 패키징된 macOS arm64 Insiders 빌드, 확장 없는 새 프로필, 8개 언어·8개 파일 조건에서 토큰화 worker가 마지막 줄에 도달하기까지 35.7초에서 18.8초로 줄었다. 이 역시 구현자 측정이며, grammar가 정규식 검색에 쓰는 시간과 파일 구조에 따라 이득이 달라진다.[2]

반면 `editor.experimentalGpuAcceleration`은 보이는 편집기 면을 그리는 경로를 바꾼다. 1.149에서는 값을 `on`으로 두면 `@vscode/editor-view` 렌더러를 사용하고, 렌더러 패키지가 없거나 초기화에 실패하거나 복구할 수 없는 GPU device loss가 발생하면 해당 창에서 DOM으로 돌아간다. 설정 파일의 값은 그대로 남기 때문에 “설정이 on이었다”만으로 실제 측정 구간이 GPU 렌더러였다고 증명할 수 없다.[3]

이 구분 때문에 실험도 둘로 나눠야 한다.

| 질문 | 주 fixture | 주 지표 | 고정할 항목 |
|---|---|---|---|
| Wasm TextMate가 빨라지는가 | 여러 언어의 대형 소스 파일 | 전체 토큰화 완료 시간, editor process 메모리, 색상 동등성 | GPU 렌더러 off |
| GPU 렌더러가 부하를 줄이는가 | 긴 줄, wrap off, 조밀한 장식 | 스크롤 CPU, frame time, dropped frame, 시각 동등성 | TextMate 경로 고정 |
| 함께 켰을 때 체감이 좋아지는가 | 실제 저장소 대표 파일 | 첫 강조 완료, 스크롤 응답, 입력 지연 | 같은 하드웨어·확장·창 크기 |

한 번에 둘 다 켜면 토큰화 개선과 렌더링 개선의 기여도를 가려내기 어렵다. 각 기능을 단독 비교하고 마지막에 결합 조합을 확인한다.

## 네 개의 격리 프로필을 만든다

비교군은 2×2 행렬로 구성한다.

| 프로필 | `editor.textMateWebAssembly` | `editor.experimentalGpuAcceleration` | 용도 |
|---|---:|---|---|
| A | `false` | `off` | 기존 TextMate + DOM 기준선 |
| B | `true` | `off` | Wasm 토큰화의 순효과 |
| C | `false` | `on` | GPU 렌더링의 순효과 |
| D | `true` | `on` | 결합 시 상호작용 확인 |

각 조건은 독립된 `--user-data-dir`와 `--extensions-dir`를 사용한다. 공식 CLI 문서는 `--user-data-dir`가 설정과 환경을 분리한 인스턴스를 만들고, `--extensions-dir`가 확장 저장 위치를 지정한다고 설명한다.[4] 설치된 확장의 token provider, semantic highlighting, decoration, formatter가 결과에 섞이지 않도록 초기 시험은 `--disable-extensions`로 수행한다. 그다음 실제 업무 확장을 되돌린 별도 시험을 한다.

프로필별 `User/settings.json`은 다음처럼 최소화한다.

```json
{
  "editor.textMateWebAssembly": false,
  "editor.experimentalGpuAcceleration": "off",
  "editor.wordWrap": "off",
  "editor.minimap.enabled": false,
  "editor.semanticHighlighting.enabled": false,
  "editor.renderWhitespace": "none",
  "editor.guides.bracketPairs": false,
  "workbench.startupEditor": "none",
  "telemetry.telemetryLevel": "off"
}
```

B는 첫 값을 `true`로, C는 두 번째 값을 `on`으로, D는 둘 다 바꾼다. `editor.textMateWebAssembly`는 창 시작 시 읽히므로 값만 바꾸고 같은 창에서 연속 측정하지 않는다. 매 반복마다 창을 완전히 닫고 같은 fixture를 새 격리 프로필로 연다. GPU 설정은 열린 편집기에 즉시 적용될 수 있지만, 비교 대칭성을 위해 이 조건도 새 프로세스로 시작한다.[1]

CLI 실행 형태는 운영체제별 실행 파일 이름만 바꿔 쓸 수 있다.

```bash
set -euo pipefail

ROOT="$PWD/vscode-149-bench"
PROFILE="$ROOT/profiles/A"
EXTENSIONS="$ROOT/extensions/empty"
FIXTURE="$ROOT/fixtures/large-typescript.ts"

code --new-window \
  --disable-extensions \
  --user-data-dir "$PROFILE" \
  --extensions-dir "$EXTENSIONS" \
  "$FIXTURE"
```

버전 혼입도 막아야 한다. 각 실행 전 `code --version`의 버전, commit ID, 아키텍처를 기록하고 1.149.0이 아니면 그 반복을 무효로 처리한다. 자동 업데이트가 중간에 적용되거나 Stable과 Insiders가 다른 반복에 섞이면 같은 설정 이름이라도 구현이 달라질 수 있다.

## fixture 1: 전체 토큰화를 압박하는 대형 소스 파일

첫 fixture는 줄 수가 많고 여러 TextMate state를 오가는 파일이어야 한다. 단순히 같은 짧은 줄을 복제하면 grammar의 현실적인 backtracking과 상태 전이를 충분히 만들지 못한다. 반대로 실제 회사 코드를 그대로 공개하면 재현성과 보안 문제가 생긴다. 결정적 seed 생성기로 주석, 문자열, template literal, 정규식, 중첩 객체, 함수와 타입 선언을 반복하되 각 블록의 숫자만 결정적으로 바꾼다.

예를 들어 `large-typescript.ts`는 20만 줄을 목표로 하며 다음 패턴을 섞는다.

```ts
export interface Row04217 {
  id: `item-${number}`
  tags: readonly string[]
  payload: { ok: boolean; note: string }
}

export function parse04217(input: string): Row04217 | undefined {
  const match = /item-(\d+):([A-Z_]+)/u.exec(input)
  if (!match) return undefined
  const note = `group:${match[2]} value:${match[1]}`
  return { id: `item-${Number(match[1])}`, tags: [match[2]], payload: { ok: true, note } }
}
```

TypeScript 하나만으로 “대부분 언어”를 판정하지 않는다. 저장소가 실제로 쓰는 언어 가운데 grammar 특성이 다른 JSON, Markdown, Python, Shell, C++ 등 최소 세 종류를 추가한다. 파일별 byte 크기, 줄 수, 최대 줄 길이, SHA-256을 manifest에 저장한다. 생성기가 바뀐 결과를 같은 fixture라고 비교하지 않기 위해서다.

측정 시점은 파일 열기 시작, 첫 화면에 색이 보인 시점, 백그라운드 토큰화가 마지막 줄에 도달한 시점으로 나눈다. 후자는 VS Code의 Window 로그 또는 동일한 개발자 진단 경로에서 TextMate 관련 완료 이벤트를 확인해 기록한다. 로그에서 실제 WebAssembly build 사용 표시가 없는 B와 D 반복은 제외한다. 시간은 파일별 최소 7회 측정하고 첫 1회는 warm-up으로 따로 표시한다. 중앙값과 p95, 최소·최대를 함께 보며, 평균 하나로 긴 꼬리를 감추지 않는다.

메모리는 운영체제 전체 사용량이 아니라 같은 시점의 VS Code editor process를 대상으로 한다. 시작 직후, 첫 화면 토큰화 후, 마지막 줄 토큰화 후, 파일을 닫은 뒤를 각각 기록한다. release note의 “line state 메모리 약 절반”은 특정 구성요소의 측정이다. 실험에서 전체 프로세스 RSS가 절반이 되지 않았다고 기능이 실패한 것도 아니고, RSS가 절반이 됐다고 모든 메모리 구조가 절반으로 줄었다고 해석할 수도 없다.[1]

성능을 비교하기 전에 색상 동등성을 통과 조건으로 둬야 한다. 각 언어에서 파일 앞·중간·끝의 같은 줄을 캡처하거나 token scope를 기록하고 A와 B를 비교한다. 1.149 안내는 다른 highlighting이 보이면 이슈를 제출하라고 명시한다. 색이나 scope가 달라진 반복은 속도와 관계없이 호환성 실패다.[1]

## fixture 2: 긴 줄과 조밀한 화면으로 렌더러를 압박한다

GPU 경로는 전체 파일 크기만 키운다고 잘 드러나지 않는다. release note도 평범한 파일에서는 DOM과 GPU가 모두 120fps였다고 설명한다. 차이가 커진 조건은 줄 바꿈을 끈 긴 줄, 화면을 채운 작은 글꼴, 공백 표시, bracket pair guide, inlay hint, 수천 개의 find match처럼 한 프레임에 그릴 요소가 많은 경우였다.[1]

따라서 `long-lines.ts`는 두 가지 구간으로 만든다.

- 5,000줄 × 줄당 약 8KB: 수평 스크롤과 wrap-off 렌더링을 압박한다.
- 100,000개의 보통 길이 줄: scrollbar thumb drag로 매 프레임 새 화면을 보여 준다.

긴 줄에는 단순 문자 하나만 반복하지 말고 문자열, 주석, 숫자, 괄호, 탭을 결정적 순서로 섞는다. 모든 실험에서 같은 내용을 사용한다. `editor.wordWrap: "off"`를 유지하고, A와 C의 창 크기·배율·폰트·폰트 크기·DPI·테마를 동일하게 둔다.

GPU 비교는 세 단계로 진행한다.

1. **일반 세로 스크롤**: 동일 시작 줄에서 10초 동안 같은 wheel delta를 재생한다.
2. **scrollbar drag**: 파일 처음과 끝 사이를 같은 시간·경로로 왕복해 매 프레임 새 코드가 나타나게 한다.
3. **수평 스크롤**: 8KB 줄 구간에서 같은 거리와 속도로 왕복한다.

각 단계에서 renderer/main thread CPU time, 평균·p95 frame time, dropped frame, 실제 FPS, GPU time을 가능한 범위에서 기록한다. CPU 사용률 하나만 보면 120fps를 유지했는지 알 수 없고, FPS 하나만 보면 같은 120fps를 만들기 위해 CPU를 얼마나 썼는지 알 수 없다. Microsoft 결과처럼 화면이 이미 refresh-rate 한계에 닿으면 사용자가 보는 FPS는 같아도 프레임당 CPU 비용은 달라질 수 있다.[1]

GPU 렌더러가 실제로 선택됐는지도 확인한다. 개발자 도구에서 editor root의 `editor-view-gpu` class와 canvas 존재를 관찰하고, Window 로그에 초기화 실패나 DOM fallback이 없는지 저장한다. 1.149 구현 문서는 package import·초기화 실패와 복구 불가능한 device loss에서 DOM으로 되돌아간다고 설명한다.[3] fallback 반복을 C 결과에 넣으면 사실상 A를 두 번 센다.

시각 정확성 gate도 둔다. caret와 glyph 정렬, selection 범위, 한글·이모지·결합 문자, ligature, diff editor, folded region, bracket guide, inlay hint, find match, view zone을 같은 좌표에서 비교한다. GPU가 CPU를 덜 쓰더라도 글자가 흐리거나 커서와 어긋나거나 장식이 사라지면 업무 프로필에서는 채택하지 않는다. 실험 기능의 목적은 benchmark 수치만 낮추는 것이 아니라 편집기 동작을 보존하면서 비용을 줄이는 것이다.

## 장식 밀도는 별도 단계로 올린다

최소 설정만 비교한 뒤 release note의 stress 조건을 재현하는 두 번째 단계에서 장식을 켠다.

```json
{
  "editor.fontSize": 10,
  "editor.renderWhitespace": "all",
  "editor.guides.bracketPairs": true,
  "editor.inlayHints.enabled": "on",
  "editor.find.autoFindInSelection": "multiline",
  "editor.wordWrap": "off",
  "editor.minimap.enabled": true
}
```

inlay hint는 언어 서버 또는 확장이 필요하므로 확장 시험 단계에서 다룬다. 같은 버전의 확장 묶음을 네 프로필에 설치하고, language server가 준비됐음을 확인한 후 측정한다. find query와 match 수, visible line 범위도 기록한다. 장식 수가 한 반복에서는 500개이고 다른 반복에서는 5,000개라면 renderer 비교 조건이 성립하지 않는다.

5K 화면이 없다고 해상도를 임의로 보간해 Microsoft 수치와 직접 비교해서도 안 된다. 보유 장비의 실제 해상도와 device scale factor를 보고서에 남기고 “이 장비·이 viewport에서의 결과”로만 제시한다. 노트북 패널, 외부 모니터, 원격 데스크톱은 GPU 경로와 refresh rate가 달라질 수 있으므로 필요하면 별도 cohort로 나눈다.

## 기록 양식과 판정 기준

한 실행의 원장은 다음 필드를 빠뜨리지 않는다.

```text
run_id, vscode_version, commit, os, cpu, gpu, driver
profile, renderer_observed, textmate_wasm_observed
fixture_sha256, bytes, lines, max_line_length, language
window_px, device_scale_factor, refresh_hz, font, font_size
extensions, theme, word_wrap, decorations, find_match_count
open_to_first_color_ms, tokenize_last_line_ms
editor_rss_before_mb, editor_rss_after_mb
scroll_scenario, cpu_time_ms, gpu_time_ms, fps, p95_frame_ms, dropped_frames
visual_gate, token_color_gate, fallback_detected, notes
```

원장은 성공한 실행만 모으지 않는다. renderer fallback, grammar 오류, 화면 캡처 불일치, 다른 버전 실행도 행으로 남기고 `excluded_reason`을 붙인다. 제외 규칙은 실험 전에 사전 등록한다.

채택 기준도 절대적인 “2배”가 아니라 조직의 병목에 맞춰 정한다. 예시는 다음과 같다.

- Wasm: 대표 대형 파일의 토큰 색상 gate가 모두 통과하고, 토큰화 중앙값 또는 메모리 peak가 사전 기준 이상 개선되며, 언어별 회귀가 허용 범위를 넘지 않는다.
- GPU: fallback 없이 시각 gate가 통과하고, 대표 스크롤에서 p95 frame time 또는 CPU time이 개선되며, 입력·선택·접근성 동작에 회귀가 없다.
- 결합: B와 C의 단독 이득이 D에서도 유지되고, 동시에 켰을 때 새 오류나 메모리 증가가 없다.
- 실패 시: 해당 설정을 `false` 또는 `off`로 되돌리고 문제 fixture, 버전, GPU·driver, 로그를 첨부해 보고한다.

팀 전체 기본값으로 배포하기 전에 소규모 opt-in cohort를 둔다. 특히 GPU 경로는 장비와 driver에 민감할 수 있으므로 운영체제·GPU별 결과를 합쳐 하나의 평균으로 만들지 않는다. WebAssembly 토큰화도 언어별 grammar와 파일 형태가 다르므로 JavaScript의 이득을 C++·CSS·Markdown에 그대로 적용하지 않는다.

## 결과를 읽을 때 피해야 할 네 가지 결론

첫째, “1.149 Stable이므로 두 기능도 안정 기능”이라는 결론은 틀리다. 릴리스 채널은 Stable이지만 두 설정은 실험 기능이고 기본값이 꺼져 있다.[1]

둘째, “Wasm이 2~3배 빠르므로 파일 열기가 2~3배 빨라진다”는 결론도 성립하지 않는다. 발표 수치는 주로 TextMate 토큰화 단계다. 디스크 읽기, extension activation, semantic token, language server indexing, Git 상태 수집은 다른 비용이다.

셋째, “GPU를 켜면 FPS가 항상 오른다”로 일반화하면 안 된다. 평범한 파일에서는 두 renderer가 이미 120fps에 도달했다. 이 경우 기대 이득은 FPS보다 CPU work 감소일 수 있다. 반대로 scrollbar를 빠르게 끌어 매 프레임 새 화면을 그릴 때는 GPU time이 더 늘 수 있다고 공식 글도 명시한다.[1]

넷째, 설정값만으로 실제 경로를 판정하면 안 된다. TextMate는 창 시작 시 설정을 읽고, GPU renderer는 실패하면 DOM으로 돌아갈 수 있다. 로그와 DOM/canvas 표식을 관찰하지 않은 실행은 어느 구현을 측정했는지 증명하지 못한다.[1][3]

VS Code 1.149의 두 실험 기능은 서로 다른 병목을 겨냥한다. WebAssembly TextMate는 대형 파일의 구문 토큰화 시간과 line state 메모리를, GPU renderer는 조밀하거나 긴 줄이 많은 화면의 프레임당 CPU 작업을 줄이려 한다. 가장 신뢰할 수 있는 평가는 네 설정 조합, 기록된 fixture hash, 새 프로필, 실제 renderer 확인, 성능과 정확성의 이중 gate를 갖춘 비교다. Microsoft의 2~3배·절반·특정 스크롤 CPU 감소는 좋은 가설이지만, 채택 근거는 결국 자기 언어·파일·장비에서 남긴 연속 원장이어야 한다.

## Sources

[1] https://code.visualstudio.com/updates/v1_149
[2] https://github.com/microsoft/vscode-textmate/pull/315
[3] https://github.com/microsoft/vscode/blob/1.149.0/src/vs/editor/browser/viewParts/editorViewGpu/README.md
[4] https://code.visualstudio.com/docs/configure/command-line
