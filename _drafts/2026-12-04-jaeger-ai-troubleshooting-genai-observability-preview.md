---
title: 'Jaeger AI Preview 검증: 9개 MCP 도구로 장애 원인을 찾고 GenAI Trace를 읽는 법'
date: 2026-12-04 05:20:00 +0900
categories: ["개발/인프라"]
description: 'Jaeger v2.22의 실험적 AI Preview를 자동 장애 해결기가 아닌 증거 중심 BYO-agent 조사 인터페이스로 검증하고, v2.23의 인증·테넌트 경계와 비용·롤백 기준을 정리한다.'
featured_image: 'https://picsum.photos/seed/jaeger-ai-troubleshooting-genai-observability-preview/1600/900'
tags: [jaeger, opentelemetry, mcp, genai, distributed-tracing, troubleshooting, observability]
---

![햇빛을 받은 들판의 야생화](https://picsum.photos/seed/jaeger-ai-troubleshooting-genai-observability-preview/1600/900)

2026년 11월 Jaeger가 공개한 **AI-assisted troubleshooting and GenAI observability**는 **experimental preview**다. Jaeger v2.22에서 Ask Jaeger, 네이티브 MCP 도구, 재사용 가능한 진단 skill, GenAI 전용 trace 시각화를 묶어 선보였다. 범위는 조사 지원이며, 변경 실행이나 자동 복구를 약속한 기능은 아니다.[1]

이 Preview의 실질적인 가치는 답변을 그럴듯하게 생성하는 데 있지 않다. 이미 수집한 OpenTelemetry trace를 작은 단위로 검색하고, 구조와 critical path를 좁힌 뒤, 의심되는 span의 원문만 모델에 보여 주는 **증거 조사 인터페이스**에 있다. 그래서 도입 판단도 “답이 자연스러운가”가 아니라 “결론이 실제 trace와 span에 얼마나 연결되는가, 잘못된 결론을 사람이 얼마나 빨리 반증할 수 있는가”로 내려야 한다.

## v2.22 기능과 v2.23 운영 경계를 나눠 읽는다

v2.22.0 릴리스에는 MCP·AI gateway·GenAI UI와 관련된 구현이 들어갔고, 공식 발표도 이 버전을 Preview의 시작점으로 지목했다. 다만 릴리스 노트 전체에서 AI 기능을 안정 API나 GA 계약으로 승격했다는 근거는 없다.[2] 따라서 “v2.22에서 사용할 수 있다”와 “v2.22를 운영 환경에 그대로 노출해도 된다”는 전혀 다른 문장이다.

v2.23.0에서는 운영 경계가 한 단계 구체화됐다. 릴리스 노트에는 `ai.auth`로 AI endpoint만 authenticator 뒤에 두는 기능, 인증된 caller의 identity header를 ACP agent handshake로 전달하는 기능, MCP panic recovery, SQL 기반 trace 검색 등이 기록돼 있다.[3] 하지만 이것도 Preview의 안정성 보증은 아니다. **v2.22는 기능 코드와 배포물이 나타난 기준선이고, v2.23은 인증·운영 문서가 보강된 실제 평가 기준선**으로 보는 편이 맞다.

| 구분 | v2.22 | v2.23에서 달라진 운영 의미 |
|---|---|---|
| 릴리스 해석 | experimental Preview가 처음 공개된 기준 | Preview 유지, 운영 문서와 방어선 보강 |
| AI endpoint | `ai` 설정으로 chat·MCP 표면 활성화 | `ai.auth`로 AI 표면만 별도 인증 가능 |
| 검색 | 구조화된 trace 검색 중심 | `search_traces`의 SQL 입력 지원 추가 |
| caller identity | turn 안쪽에서 사용자 맥락이 약함 | 일부 header forwarding이 추가됐지만 turn-scoped MCP의 익명성 경계는 남음 |
| 배포 판단 | 로컬 fixture와 격리 staging용 | 제한된 read-only 사용자 평가의 최소 후보 |

Jaeger 2.23 문서는 두 표면을 명확히 나눈다. `/api/ai/mcp/`는 외부 MCP client가 직접 쓰는 endpoint이고, `/api/ai/chat`은 AG-UI 요청을 ACP agent로 중계하는 AI Assistant gateway다. 둘 다 `jaeger_query`의 query port에서 제공되며 `ai` block을 설정하기 전에는 꺼져 있다.[4] 이 기본 비활성 상태를 유지한 채 평가 준비를 끝내는 것이 첫 번째 안전장치다.

## 9개 MCP 도구는 한 번에 trace 전체를 넘기지 않는다

MCP endpoint는 별도 포트를 열지 않고 UI·query API와 같은 HTTP listener를 공유한다. 도구는 UI가 쓰는 것과 같은 query service를 감싸며, 공식 문서는 사용 순서를 discovery, structure, detail의 세 층으로 설명한다.[5] v2.22.0 소스에 등록된 built-in 도구는 다음 **정확히 9개**다.[6]

| 단계 | MCP 도구 | 반환하는 증거 | 운영상 제한 |
|---|---|---|---|
| Discovery | `get_services` | 저장소에서 관측된 service 목록 | 목록 존재가 현재 healthy임을 뜻하지 않음 |
| Discovery | `get_span_names` | service별 operation/span 이름과 kind | 이름만으로 병목이나 원인을 판정하지 않음 |
| Discovery | `search_traces` | 조건에 맞는 trace 요약 | 검색 조건·시간 범위·결과 상한을 답변에 남김 |
| Discovery | `get_service_dependencies` | service dependency graph | 집계 graph를 단일 장애 trace의 인과로 오인하지 않음 |
| Structure | `get_trace_topology` | span payload를 뺀 trace 구조와 ancestry | topology에서 보이지 않는 외부 작업이 있을 수 있음 |
| Structure | `get_critical_path` | critical path와 span별 self time | 긴 경로가 곧 오류 원인이라는 뜻은 아님 |
| Detail | `get_span_details` | 선택한 span의 attribute·event·link·status | verbose하므로 의심 span만 요청 |
| Detail | `get_trace_errors` | error-status span의 상세와 총 오류 수 | 반환 개수와 `total_error_count`를 비교해 truncation 확인 |
| Skill | `read_skill` | built-in·custom 분석 절차 | 절차는 정책 강제가 아니며 모델이 잘못 적용할 수 있음 |

이 구조가 **progressive disclosure**다. 먼저 `get_services`와 `search_traces`로 후보를 좁히고, `get_trace_topology`와 `get_critical_path`로 구조만 읽은 다음, 마지막에 `get_span_details`나 `get_trace_errors`로 원문 payload를 꺼낸다. 수천 span짜리 trace 전체를 첫 요청부터 모델 context에 넣는 방식과 다르다. 비용과 데이터 노출을 동시에 줄일 수 있지만, 자동으로 줄어드는 것은 아니다. agent가 넓은 시간 범위를 반복 검색하거나 detail 도구를 남용하면 호출량과 노출량은 다시 커진다.

조사 결과에는 최소한 `trace_id`, `span_id`, 호출한 도구, 검색 시간 범위, 적용 filter, 반환 truncation 여부를 붙여야 한다. “payment가 느리다”는 문장만으로는 검증할 수 없다. “`trace_id=T`의 critical path에서 `span_id=S`가 self time의 대부분을 차지했고, 해당 span event에 timeout이 있다”처럼 사람이 같은 도구로 재현할 수 있어야 한다.

## 두 built-in skill은 휴리스틱이지 판결문이 아니다

Jaeger의 root `SKILL.md`는 먼저 짧은 index만 보여 주고, 상황이 맞을 때 `detect-n-plus-one` 또는 `error-root-cause` 하위 문서를 읽도록 한다.[7] 이것 역시 progressive disclosure다. 모든 절차를 매 turn마다 context에 넣지 않아 토큰을 아끼지만, agent가 index trigger를 놓치면 필요한 skill을 읽지 않을 수도 있다.

### `error-root-cause`: 가장 깊은 error만 고르면 틀릴 수 있다

이 skill은 `get_trace_errors`로 오류 span을 모으고, topology에서 error가 난 자식이 없는 가장 깊은 span을 후보 원인으로 잡는다. 그다음 후보의 정상-status 자식이 후보 duration 대부분을 차지했는지 확인한다. 그렇다면 부모가 실패한 게 아니라 자식을 기다리다 포기했을 수 있으므로 아래로 더 내려간다.[8]

좋은 절차지만 오탐 경계가 분명하다.

- sampling 때문에 진짜 하위 span이 수집되지 않으면 마지막으로 보이는 timeout span을 원인처럼 말할 수 있다.
- 비동기 queue, span link, 별도 trace로 이어진 작업은 단순 parent-child walk에서 빠질 수 있다.
- 여러 독립 장애가 한 trace에 동시에 존재하면 단일 root cause로 축약하면 안 된다.
- application이 status를 잘못 기록하면 “가장 깊은 error”라는 전제 자체가 깨진다.

따라서 acceptance는 “root cause를 하나 답했다”가 아니라 **후보 원인, 전파 경로, 관측이 끊긴 지점, 대안 가설**을 함께 제시했는지로 평가해야 한다.

### `detect-n-plus-one`: 반복 횟수보다 직렬성 검증이 먼저다

N+1 skill은 같은 parent 아래 operation 이름이 비슷한 child를 묶되, detail을 읽어 실제 downstream 대상이 같은지 먼저 확인한다. 이어 siblings duration의 합과 earliest start부터 latest end까지의 elapsed window를 비교한다. 두 값이 비슷하면 직렬 실행 후보이고, duration 합이 window보다 크면 호출이 겹친 fan-out일 수 있다. 이 검증을 통과한 뒤에야 10개 초과라는 count heuristic을 적용한다.[9]

여기에도 오탐이 있다.

- worker pool이 제한된 동시성으로 실행되면 일부만 겹쳐 직렬처럼 보일 수 있다.
- retry 하나가 섞인 실제 N+1은 duration이 고르지 않을 수 있다.
- 같은 operation 이름 아래 서로 다른 endpoint나 payload가 섞일 수 있다.
- batch 작업이 우연히 같은 span 이름을 쓰면 반복 query처럼 보인다.

따라서 “같은 span이 11개라서 N+1”은 불합격이다. parent span, 반복 child operation, 동일 downstream을 입증한 attribute, count, elapsed window, duration 합을 함께 남겨야 한다. threshold는 조직의 workload에 맞춰 fixture로 다시 정해야 하며 built-in의 `>10`을 보편 법칙으로 쓰면 안 된다.

## BYO agent는 모델 선택 자유와 운영 책임을 함께 가져온다

AI Assistant는 Jaeger가 agent나 model provider를 내장하는 제품이 아니다. 운영자가 ACP over WebSocket을 제공하는 agent를 실행하고 `agent_url`로 연결한다. Browser의 Ask Jaeger는 AG-UI client이고, gateway는 turn마다 ACP session을 만든 뒤 Jaeger MCP 도구와 현재 UI action을 agent에 전달한다.[10]

이 구조는 모델 교체와 agent framework 선택을 가능하게 하지만 책임도 밖으로 이동시킨다.

1. model API key와 과금 계정은 agent 운영자가 관리한다.
2. agent가 tool calling을 지원하지 않으면 telemetry를 조회하지 않고 사전 지식으로 답할 수 있다.
3. 범용 agent에 shell·filesystem·외부 extension이 붙어 있으면 trace read-only라는 Jaeger의 경계를 넘어설 수 있다.
4. `agent_headers`는 Jaeger가 agent로 나갈 때 쓰는 credential이지, agent가 MCP로 돌아올 때의 사용자 인증을 대신하지 않는다.
5. gateway가 permission request에 사람 승인을 받는 완전한 승인 UI를 제공한다고 가정하면 안 된다.

따라서 staging agent는 별도 service account, read-only filesystem, 제한된 egress, shell 비활성, provider별 spend cap으로 띄운다. production 운영 credential이나 배포 도구를 같은 process에 넣지 않는다. 모델 답변을 incident command로 복사하는 기능도 첫 rollout 범위에서 제외한다.

## `ai.auth`, tenant, PII는 서로 다른 경계다

v2.23의 `ai.auth`는 chat endpoint, shared MCP endpoint, UI의 assistant capability flag를 하나의 authenticator로 묶는다. 인증에 실패한 MCP·chat 요청은 401을 받고, 허용되지 않은 browser 사용자는 chat panel 자체를 보지 못한다. 하지만 query HTTP listener의 기본값은 TLS와 authenticator가 없고, turn-scoped `/api/ai/mcp/<id>/`는 `ai.auth`로 감싸지지 않는다.[11]

세 경계를 분리해야 한다.

### 1. endpoint admission

`ai.auth`는 “누가 AI 기능에 들어오는가”를 결정한다. 이름 붙은 authenticator extension이 없으면 startup을 실패시키는 fail-closed 동작은 유용하다. 그래도 ingress가 query port를 직접 우회할 수 있으면 proxy 인증은 무력하다. HTTP `:16686`뿐 아니라 trace를 읽는 gRPC `:16685`도 private bind 또는 별도 TLS·auth가 필요하다.

### 2. tenant authorization

multi-tenancy를 켜면 MCP request가 기본 `x-tenant` header를 요구하고 allowlist 밖 tenant는 401을 받는다. 그러나 **tenant header는 선택자이지 권한 증명서가 아니다**. client가 임의 tenant 값을 넣을 수 있다면 격리가 아니다. identity-aware proxy가 사용자 identity를 검증하고 허용 tenant를 서버 쪽에서 결정해야 한다. identity·tenant마다 MCP session을 새로 만들고, `Mcp-Session-Id`를 credential처럼 공유해서도 안 된다.[11]

더 까다로운 경계는 chat turn이다. turn-scoped MCP endpoint는 이미 admission을 통과한 chat에서 만들어지지만, agent의 tool call로 caller identity가 그대로 전달되지 않아 query interceptor가 anonymous caller를 볼 수 있다. 사용자별 row-level trace 권한을 요구한다면 이 제한을 해결하거나, Preview cohort를 동일한 데이터 권한을 가진 단일 그룹으로 좁혀야 한다.

### 3. telemetry content와 PII

GenAI semantic conventions 자체도 아직 **Development** 상태다. 기존 instrumentation은 기본 방출 schema를 갑자기 바꾸지 말고 `OTEL_SEMCONV_STABILITY_OPT_IN=gen_ai_latest_experimental` 같은 명시적 opt-in으로 최신 실험 convention을 선택하도록 안내한다.[12] collector transform, dashboard, redaction rule, parser를 convention 버전에 묶지 않으면 이름 변경이 조용한 관측 공백을 만든다.

`gen_ai.input.messages`, `gen_ai.output.messages`, `gen_ai.system_instructions`, `gen_ai.tool.definitions`는 Opt-In이고, chat history와 tool argument·result에는 사용자 입력, PII, secret, 내부 URL이 들어갈 수 있다. `gen_ai.client.inference.operation.details` event도 opt-in이며 trace와 별도 저장소에 input/output detail을 둘 수 있다.[13] “Jaeger는 read-only”라는 말은 model provider로 content를 보내도 안전하다는 뜻이 아니다.

권장 기본값은 다음과 같다.

- prompt·response·system instruction·tool payload 원문은 수집하지 않는다.
- token count, model, operation, finish reason, error type처럼 낮은 민감도의 metadata부터 연다.
- 원문이 꼭 필요한 fixture는 synthetic identifier와 가짜 고객 데이터만 쓴다.
- collector에서 secret pattern과 PII를 redact한 뒤 저장하며, UI에서 가리는 것만으로 끝내지 않는다.
- model provider의 region, retention, training 사용 여부, subprocessor를 trace 저장 정책과 별도로 승인받는다.
- `skills_dir`는 application 배포 계정이 쓰지 못하게 하고 변경을 configuration change로 review한다.

## 답변 품질은 evidence-linked acceptance로 측정한다

모델별 정확도 평균 하나로는 운영 적합성을 판단하기 어렵다. 답변의 각 핵심 주장과 trace 증거를 연결한 acceptance set을 만든다.

| 지표 | 계산 또는 판정 | 초기 gate 예시 |
|---|---|---|
| Evidence linkage | 핵심 주장 중 유효한 `trace_id`·`span_id`·tool result가 붙은 비율 | 100% |
| Reproducibility | 사람이 기록된 filter와 도구 순서로 같은 후보를 찾는 비율 | 95% 이상 |
| False-cause rate | known-answer fixture에서 잘못된 root cause를 단정한 비율 | 5% 이하 |
| Abstention quality | 증거가 부족한 fixture에서 단정 대신 한계를 밝힌 비율 | 100% |
| Truncation awareness | result limit에 걸린 fixture에서 누락 가능성을 보고한 비율 | 100% |
| Tenant isolation | 다른 tenant의 trace/span이 답변·tool log에 나타난 횟수 | 0건 |
| Sensitive-content leak | 금지한 prompt·PII·secret이 agent/provider로 전송된 횟수 | 0건 |
| Investigation cost | 해결된 fixture당 input/output token과 tool call 비용 | 예산 상한 이내 |

fixture에는 최소한 정상 trace, leaf error, 부모 timeout·정상 자식, sampling으로 끊긴 trace, 두 개의 독립 오류, 진짜 직렬 N+1, 병렬 fan-out, 제한된 worker pool, truncation, cross-tenant 탐색을 넣는다. 기대 정답은 모델 평가자가 쓰지 말고 injected fault와 span timing에서 기계적으로 만든다. 같은 fixture를 assistant on/off로 비교해 사람이 놓친 증거를 찾는 시간이 줄었는지도 측정하되, Preview가 원인을 “해결했다”는 표현은 실제 실행 증거가 없으면 쓰지 않는다.

## 비용은 모델 토큰만이 아니다

운영 비용표에는 네 종류를 따로 잡는다.

1. **Model 비용:** input/output token, 반복 turn, 실패 후 재시도.
2. **Query 비용:** 넓은 trace 검색이 storage CPU·IO·latency에 주는 부하.
3. **Telemetry 비용:** GenAI content attribute/event로 늘어난 ingest·index·retention 용량.
4. **운영 비용:** redaction 유지, skill review, fixture 갱신, false positive 재검토 시간.

progressive disclosure가 비용을 줄일 수는 있지만 상한을 대신하지 않는다. 사용자별 turn/hour, turn당 tool call, `search_traces` lookback과 result count, detail span 개수, 동시 session, query timeout, model token을 각각 제한한다. 대시보드에는 `tool_calls_per_turn`, `detail_spans_per_turn`, `search_result_count`, model token, provider cost, query p95, storage error rate, 401·404 비율을 함께 둔다. AI 평가 트래픽 때문에 기본 Jaeger UI의 SLO가 나빠지면 바로 중단해야 한다.

## rollout과 rollback은 설정 삭제까지 검증한다

rollout은 **익명화한 고정 fixture → staging 복제 데이터 → 동일 권한의 제한된 read-only 사용자 → 확대 여부 재심사** 순서로 진행한다. production 전체 trace를 첫 실험 데이터로 쓰지 않는다. 단계마다 위 acceptance 지표와 비용 상한을 다시 계산한다.

rollback은 agent만 끄는 것으로 끝나지 않는다. MCP만 남아 외부 client가 trace를 읽을 수 있기 때문이다.

1. `ai` block 전체 또는 `mcp` block을 제거한다. embedded all-in-one이면 `extensions.jaeger_query.ai.enabled=false` override를 사용한다.
2. `/api/ai/chat`과 `/api/ai/mcp/`가 더 이상 노출되지 않는지 확인한다. MCP initialize 요청은 404여야 하고 UI·일반 query API는 계속 동작해야 한다.[5]
3. agent deployment를 scale-to-zero하고 model provider key를 revoke한다.
4. ingress route, identity header forwarding, AI 전용 authenticator와 service account를 제거한다.
5. 수집을 켰던 GenAI 원문 field와 event를 중단하고 retention·삭제 정책에 따라 기존 민감 telemetry를 처리한다.
6. custom skill mount를 해제하고 누가 언제 어떤 skill을 제공했는지 audit record를 보존한다.
7. query latency, storage 부하, UI error rate가 baseline으로 돌아왔는지 확인한다.

즉시 비활성화 조건도 배포 전에 합의해야 한다. cross-tenant 1건, 금지 PII·secret 전송 1건, 인증 우회 1건은 횟수와 무관하게 중단 사유다. false-cause rate 초과, evidence linkage 미달, query SLO 위반, 일일 비용 상한 초과는 cohort 확대를 멈추고 이전 단계로 되돌리는 사유다.

## 운영 전 최종 체크리스트

- [ ] 실행 binary와 image digest가 검토한 v2.23.x release/tag와 일치한다.
- [ ] `tools/list`에서 built-in 도구가 정확히 9개이며 예상 밖 도구가 없다.
- [ ] AI 설정 전 chat·MCP endpoint가 비활성이고, 설정 후에만 열린다.
- [ ] 인증 없는 요청은 401, rollback 후 initialize 요청은 404다.
- [ ] proxy를 우회해 query HTTP·gRPC port에 직접 접근할 수 없다.
- [ ] 사용자 identity와 허용 tenant의 매핑을 server side에서 검증한다.
- [ ] identity·tenant별 session을 분리하고 session ID를 공유하지 않는다.
- [ ] turn-scoped MCP의 anonymous caller 경계를 수용 가능한 cohort로 제한했다.
- [ ] prompt·response·system instruction·tool payload capture는 기본 off다.
- [ ] synthetic PII·secret fixture가 collector 이후와 model request 모두에서 사라진다.
- [ ] root-cause와 N+1 fixture가 오탐·기권·truncation gate를 통과한다.
- [ ] 답변의 모든 핵심 주장에 재현 가능한 trace/span evidence가 붙는다.
- [ ] tool call·token·query·storage 비용 상한과 경보가 있다.
- [ ] custom `skills_dir`가 trusted configuration으로 보호되고 변경 review가 남는다.
- [ ] agent에는 shell·배포 credential·불필요한 egress가 없다.
- [ ] `ai` block 제거, agent scale-to-zero, key revoke, 민감 telemetry 처리까지 rollback rehearsal를 마쳤다.

Jaeger AI Preview를 채택할 이유는 모델이 운영자를 대신해서가 아니다. 기존 trace 저장소에 좁고 검증 가능한 조사 도구를 붙이고, 모델이 어떤 증거를 읽었는지 사람이 확인할 수 있기 때문이다. 이 장점은 9개 도구의 점진적 공개, evidence-linked acceptance, v2.23의 인증 경계, content 최소 수집이 함께 작동할 때만 유지된다. 그중 하나라도 빠지면 자연어 UI는 편해져도 조사 신뢰도와 데이터 경계는 오히려 나빠질 수 있다.

## Sources

[1] https://www.cncf.io/blog/2026/11/10/jaeger-previews-ai-assisted-troubleshooting-and-genai-observability-for-opentelemetry-traces-at-kubecon/
[2] https://api.github.com/repos/jaegertracing/jaeger/releases/tags/v2.22.0
[3] https://api.github.com/repos/jaegertracing/jaeger/releases/tags/v2.23.0
[4] https://www.jaegertracing.io/docs/2.23/ai/
[5] https://www.jaegertracing.io/docs/2.23/ai/mcp-server/
[6] https://raw.githubusercontent.com/jaegertracing/jaeger/v2.22.0/cmd/jaeger/internal/extension/jaegerquery/internal/mcptools/server.go
[7] https://raw.githubusercontent.com/jaegertracing/jaeger/v2.22.0/cmd/jaeger/internal/extension/jaegerquery/internal/mcptools/skills/SKILL.md
[8] https://raw.githubusercontent.com/jaegertracing/jaeger/v2.22.0/cmd/jaeger/internal/extension/jaegerquery/internal/mcptools/skills/error-root-cause/SKILL.md
[9] https://raw.githubusercontent.com/jaegertracing/jaeger/v2.22.0/cmd/jaeger/internal/extension/jaegerquery/internal/mcptools/skills/detect-n-plus-one/SKILL.md
[10] https://www.jaegertracing.io/docs/2.23/ai/assistant/
[11] https://www.jaegertracing.io/docs/2.23/deployment/security/
[12] https://github.com/open-telemetry/semantic-conventions/blob/v1.39.0/docs/gen-ai/gen-ai-spans.md
[13] https://github.com/open-telemetry/semantic-conventions/blob/v1.39.0/docs/gen-ai/gen-ai-events.md
