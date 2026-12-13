---
title: 'GitHub Copilot Evals로 스킬·MCP 회귀 테스트 만들기'
date: 2026-12-02 04:00:00 +0900
categories: ["AI 에이전트"]
description: 'GitHub Copilot Evals의 승인·저장·비교 흐름과 Vally CLI 직접 실행, 비용·텔레메트리·로컬 권한 경계를 정리한다.'
featured_image: 'https://picsum.photos/seed/github-copilot-evals-regression-test/1600/900'
tags: [github-copilot, copilot-evals, vally, mcp, ai-agent, regression-test]
---

![천에 얼굴을 가린 채 바다를 바라보는 사람](https://picsum.photos/seed/github-copilot-evals-regression-test/1600/900)

스킬 설명 한 줄을 고쳤거나 MCP 도구의 응답 schema를 바꿨는데, Copilot이 전보다 나아졌는지 어떻게 확인할까. 데모 한 번이 성공했다고 결론 내리면 모델의 비결정성, 우연히 쉬운 입력, 이미 존재하던 파일이 만든 거짓 양성을 놓친다. 필요한 것은 “좋아 보이는 답”이 아니라 같은 과제와 같은 합격 조건을 변경 전후에 반복하는 작은 회귀 테스트다.

GitHub는 2026년 11월 17일 GitHub Copilot Evals를 공개 프리뷰로 발표했다.[1]
현실적인 과제와 성공 조건을 정의하고 스킬, 커스텀 에이전트, MCP 도구를 실행한 뒤, 변경 전후의 저장된 결과를 비교하는 제품이다.[1]
실행 전에는 사용자가 각 run을 승인한다.[1]
대상 플랜은 Copilot Individual, Business, Enterprise이며, 정식 제공(GA)으로 표현할 단계는 아니다.[1]

공식 제품 흐름과 평가 엔진인 Vally를 직접 다루는 경로를 분리한다. 아래 명령과 YAML은 도입 전에 검토할 예시다.

## 공개 프리뷰와 제한 라이선스

Copilot Evals의 공개 저장소는 제품을 `Preview`로 표시한다.[2] Copilot CLI에서는 marketplace와 plugin을 설치하고, VS Code에서는 GitHub가 배포한 확장을 설치한다.[2] 제품이 공개 저장소에 있다는 사실만으로 오픈소스라고 부르면 안 된다. 저장소는 GitHub Limited Use Source License를 적용한다. 이 라이선스가 명시한 Authorized Tooling은 Visual Studio Code, Visual Studio, GitHub Copilot CLI, GitHub Copilot App, GitHub가 제공하거나 승인한 다른 Copilot 제품·확장·개발 환경·평가 harness다.[3] 이 범위 안의 내부 평가·개발·테스트에는 코드를 살펴보고 수정할 수 있지만, 수익화하거나 제3자에게 제품·서비스로 제공할 수는 없다.[3]

따라서 도입 검토는 두 줄로 나뉜다. 첫째, 현재 사용 중인 Copilot 플랜과 host에서 프리뷰 기능을 쓸 수 있는지 확인한다. 둘째, 목록에 없는 도구·서비스·환경과 결합하거나 사내 플랫폼에 재배포하고 별도 평가 서비스로 제공하려면 라이선스 원문과 조직의 사용 방식을 법무와 함께 검토하고, 필요하면 GitHub가 해당 도구를 Authorized Tooling으로 지정한 별도 서면 허가를 받아야 한다.[3] `source available`은 “코드를 볼 수 있다”는 뜻이지 임의 재배포 권한을 뜻하지 않는다.

Preview 상태도 운영 계약에 반영해야 한다. Plugin, CLI, MCP protocol revision, 최소 Node.js와 Vally 버전을 lock file이나 run receipt에 남긴다. 프리뷰 중 command, schema, 저장 형식이 바뀔 수 있으므로 예전 결과를 새 버전 결과와 자동으로 같은 series에 합치지 않는다. Upgrade 후에는 smoke eval부터 다시 실행하고, 정의 파일 validation과 grader 결과가 동일한지 확인한다.

## 제품 경험은 생성·승인·검토·비교의 짧은 루프다

Copilot Evals의 장점은 평가 작업을 평소 Copilot을 쓰는 자리로 가져온다는 데 있다. 다만 host마다 진입점이 다르다.
모든 Plugin host에서는 자연어로 여섯 가지 Evals skill을 요청할 수 있다. `/eval create`·`/eval review`·`/eval compare` 같은 명령은 Copilot CLI와 GitHub Copilot App의 대화형 경로이고, VS Code 확장은 Evals sidebar·Canvas·native tool을 제공한다.[2] Copilot CLI에서 `/eval` 명령과 Canvas를 쓰려면 현재 experimental mode를 켜야 하며, 이를 켜지 않아도 자연어 skill 요청은 가능하다.[2]
어느 host를 쓰든 저장과 실행은 별도 단계다.[2]
Run 전에 실행 효과와 token·credit 비용을 확인하고 승인한 뒤, 해당 host가 제공하는 `/eval review` 또는 Canvas의 Results 화면에서 합격한 check, 출력, 대화 trace를 읽는다.[2]
Customization을 수정한 다음 같은 eval을 다시 실행하고, Copilot CLI·App의 `/eval compare` 또는 Canvas의 비교 흐름으로 이전 저장 결과와 비교한다.[2]

승인 화면에서는 에이전트가 만든 평가 정의, 실행 효과, 예상 token·credit 비용을 확인한다.[2] 대상 customization과 무관한 case가 섞였거나 필요한 case가 빠졌다면 실행 전에 수정한다. 저장 후에는 `/eval review`나 Canvas에서 실제 출력과 trace를 읽고, customization을 바꾼 뒤 같은 평가를 다시 선택해 비교한다.

팀에서는 eval 정의와 결과의 역할도 나눈다. 정의 파일은 code review 대상이고, 저장 결과는 특정 commit·runtime·model·비용 조건의 관찰값이다. 결과 한 건을 “이 스킬은 안정적이다”라는 보증으로 승격하지 않는다. 최소한 여러 반복에서 동일한 결정적 check가 유지되는지 보고, model judge 점수는 보조 신호로 둔다.

## Vally CLI 직접 사용은 제품 UI와 다른 운영 경로다

Copilot Evals는 Microsoft의 로컬 평가 도구 Vally를 실행 엔진으로 쓴다.[1] 하지만 제품 plugin을 쓰는 경험과 Vally CLI를 직접 설치해 spec, output directory, CI 연결을 관리하는 경험은 같지 않다. Vally 공식 설치 문서는 Node.js 22.15.0 이상과 기본 runtime에 사용할 활성 Copilot 구독을 전제로 `@microsoft/vally-cli`를 전역 설치한다.[4] Library 통합이 필요하면 `@microsoft/vally` core package를 별도로 설치할 수 있다.[4]

다음은 격리된 test repository에서 수행할 설치·첫 실행 예시다. Version을 실제 도입 시점의 승인 버전으로 고정하고, production credential이 없는 계정과 workspace에서 시작해야 한다.

```bash
npm install -g @microsoft/vally-cli
vally --version
vally init
vally eval \
  --eval-spec evals/hello/eval.yaml \
  --output-dir ./results \
  --verbose
```

공식 quickstart에서 `vally init`은 `evals/hello/eval.yaml`을 만들고, 예제 agent가 `hello.json`을 생성하도록 한 뒤 file 존재와 내용 pattern을 결정적 grader로 검사한다.[5] `vally eval`은 spec을 실행하고 trajectory를 수집해 결과를 채점한다.[5] 실무에서는 이 starter를 그대로 품질 증거로 쓰지 말고 stimulus, timeout, grader, scoring threshold를 업무 fixture로 교체한다.

Vally CLI 경로에서는 eval spec과 output directory를 팀이 직접 관리한다. 제품의 `/eval compare` 경험과 동일한 저장·비교 UI가 자동으로 따라오는 것이 아니므로, CI에 연결할 때는 실행 승인 범위와 결과 보관 위치를 별도로 정해야 한다.

## 비용은 실행 횟수·judge·재시도로 따로 예산화한다

Eval 정의 저장, 파일 validation, 저장 결과 읽기와 비교는 model call을 만들지 않지만, 각 eval run과 grader test는 token이나 credit 비용을 일으킬 수 있다.[2] Setup script, tool, custom grader, AI judge도 별도 비용과 실행 효과를 가질 수 있으며 제품은 실행 전에 이를 검토하도록 안내한다.[2] “case 10개”만으로 비용을 예측하면 반복 횟수, agent turn, judge 호출, 실패 재시도를 놓친다.

예산표는 `case 수 × attempt 수 × agent 최대 turn`과 judge 호출 수를 분리한다. Smoke suite는 작게 유지하고, 전체 suite는 야간 또는 release 후보에서만 실행한다. 비용 상한을 넘긴 run은 낮은 점수로 처리하지 말고 `budget_exhausted`로 구분한다.

## 텔레메트리와 저장 결과의 공유 범위를 분리한다

Standalone plugin telemetry는 released version에서 기본 활성화되며 component activation, workflow 요청, 승인 여부, operation 결과, 오류 범주, duration과 관찰된 trial 수, 환경·version 정보, 선택적 pseudonymous device ID와 hashed session ID를 기록한다.[2] 공식 설명상 source code, prompt, model output, project path, repository 이름, raw error message는 telemetry event에 포함되지 않고 저장된 평가 결과도 product analytics로 내보내지 않는다.[2]

그래도 pseudonymous는 anonymous와 같지 않다.[2] 조직 정책이 telemetry 전송을 허용하는지 확인하고, 필요하면 host 시작 전에 `COPILOT_EVALS_TELEMETRY=off`, `DO_NOT_TRACK=1`, `OTEL_SDK_DISABLED=true` 중 정책에 맞는 값을 적용한다.[2] VS Code extension의 별도 telemetry는 VS Code의 `telemetry.telemetryLevel`을 따른다.[2]

한편 local에 남는 결과는 별도 문제다. `.copilot/evals/results`에는 출력과 conversation trace가 저장될 수 있으므로 secret, 고객 데이터, 비공개 source가 들어갔는지 확인한 뒤 공유한다. Telemetry를 껐다고 local result가 삭제되는 것도 아니고, analytics에 source가 없다고 저장 report까지 안전한 것도 아니다. Retention, 접근 권한, redaction, repository 포함 여부를 별도 정책으로 정한다.

## 로컬 코드 실행 위험을 막고 승격 게이트를 세운다

Eval setup script, 도구, custom grader, AI judge는 현재 사용자의 로컬 권한으로 code를 실행할 수 있다.[2] 승인 화면은 sandbox 보증이 아니다. 신뢰하지 않는 eval repository에서 실행하면 file 수정, credential 접근, network 호출이 일어날 수 있다. 전용 container나 제한된 CI runner를 사용하고 production token, SSH agent, cloud credential을 제거한다. Network egress와 writable path를 최소화하고, 실행 전 script와 grader dependency를 review한다.

승격 판정은 Evals가 선택한 case를 모두 실행했는지, 저장 결과와 conversation trace가 남았는지부터 확인한다. Telemetry 활성화 여부는 제품 분석 설정일 뿐 평가 증거의 필수조건으로 삼지 않는다. 그다음 `/eval compare`나 Canvas에서 동일 평가 정의의 case별 pass rate, token, latency, judge score를 비교한다.

Copilot Evals는 스킬과 MCP 변경을 Copilot CLI·App·VS Code 안에서 생성하고 승인한 뒤 저장 결과로 비교하게 한다. Vally CLI를 직접 쓰면 spec과 output directory, CI 연결을 팀이 관리한다. 도입 판단에서는 이 두 경로의 운영 책임과 함께 Preview 상태, 제한 라이선스, 실행 비용, telemetry와 로컬 코드 권한을 확인해야 한다.

## Sources

[1] https://github.blog/changelog/2026-11-17-github-copilot-evals-is-now-in-public-preview/
[2] https://github.com/github/evals/blob/7b856c3993145ed78ccb29d9f43091e056a2f419/README.md
[3] https://github.com/github/evals/blob/7b856c3993145ed78ccb29d9f43091e056a2f419/LICENSE
[4] https://microsoft.github.io/vally/get-started/install/
[5] https://microsoft.github.io/vally/get-started/run-your-first-eval/
