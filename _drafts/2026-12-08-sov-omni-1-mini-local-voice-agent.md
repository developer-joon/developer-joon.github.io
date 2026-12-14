---
title: 'SOV-Omni-1-Mini로 로컬 음성 에이전트 만들기: ASR 뒤에 LLM을 붙이지 않는 접근'
date: 2026-12-08 00:35:00 +0900
categories: ["AI 에이전트"]
description: 'SOV-Omni-1-Mini의 음성 인코더와 Gemma 4 31B 구조, speech-to-action 흐름, 별도 TTS·하네스·로컬 인프라 경계를 살펴보고 CRM 도구 호출 검증안을 제안한다.'
featured_image: 'https://picsum.photos/seed/sov-omni-1-mini-local-voice-agent/1600/900'
tags: [sov-omni-1-mini, voice-agent, speech-to-action, audio-llm, tool-calling, self-hosted-ai, gemma-4]
---

![불빛이 켜진 산업 시설과 야간 도시](https://picsum.photos/seed/sov-omni-1-mini-local-voice-agent/1600/900)

음성 에이전트의 전형적인 구조는 `음성 인식(ASR) → 텍스트 LLM → 도구 호출 → TTS`다. 구성 요소를 따로 고를 수 있고 중간 전사를 감사하기 쉽다는 장점이 있지만, 사용자가 머뭇거리거나 이름을 철자로 말하고 중간에 정정했을 때 음성의 단서가 텍스트로 평탄화될 수 있다. Salesforce Sovereign Intelligence가 공개한 SOV-Omni-1-Mini는 이 가운데 **ASR과 LLM 사이의 명시적인 전사 단계를 없애는** 쪽을 택했다. 16kHz 음성을 연속 임베딩으로 받아 텍스트 답변이나 구조화된 도구 호출을 만든다.[1]

이 모델을 “음성 입력부터 음성 출력까지 혼자 처리하는 완전한 speech-to-speech 모델”이라고 소개하면 부정확하다. 공개된 체크포인트의 출력은 텍스트 또는 도구 호출이다. 답변을 실제 목소리로 들려주려면 별도 TTS가 필요하고, 발화 종료 감지, 끼어들기, 도구 실행, 대화 상태도 주변 하네스가 맡는다.[2] 더 정확한 설명은 **음성을 직접 이해하는 turn-based audio-language model을 중심으로 음성 에이전트를 조립하는 방식**이다.

## 무엇이 달라졌나: 전사는 사라졌지만 파이프라인은 남는다

일반적인 cascade와 SOV-Omni-1-Mini 구성을 나란히 놓으면 차이가 선명하다.

```text
일반적인 cascade
마이크 → VAD/발화 종료 → ASR → 텍스트 LLM → 도구 → TTS → 스피커

SOV-Omni-1-Mini 기반
마이크 → VAD/발화 종료 → 음성 인코더 + Gemma 4 → 도구 → 텍스트 답변 → TTS → 스피커
```

두 번째 경로는 별도 ASR 서비스를 생략하지만, VAD·출력·업무 시스템 호출은 여전히 외부에 둔다. 공개 모델은 사용자의 한 턴이 끝난 뒤 응답하는 구조다. 언제 턴이 끝났는지 판단하는 VAD, 답변 재생 중 사용자가 말할 때의 barge-in, 음성 출력과 실제 업무 시스템 호출은 외부 구성 요소다. 모델 카드도 이를 **turn-based, not full-duplex**라고 제한하고, 겹쳐 말하기와 끼어들기는 하네스의 책임이라고 명시한다.[2]

이 구분은 제품 설계에 중요하다. ASR 서버를 제거하면 운영할 모델 하나가 줄고 음성 단서를 입력에 남길 수 있지만, 음성 제품의 지연과 안정성 문제가 없어지는 것은 아니다. 발화 종료를 너무 빨리 잡으면 이메일 철자가 여러 턴으로 잘리고, 너무 늦게 잡으면 대화가 답답해진다. TTS가 늦거나 tool API가 실패해도 체감 품질은 낮아진다. 즉 “ASR이 없다”는 아키텍처 선택이지 “음성 스택이 단일 모델이 됐다”는 뜻이 아니다.

## 내부 구조: Whisper 계열 귀와 Gemma 4 31B 두뇌

모델 카드는 전체 31.4B 파라미터 구조를 다음처럼 설명한다. 음성 인코더는 Whisper large-v3-turbo이며 rank-8 LoRA가 붙는다. 인코더 프레임을 8개씩 쌓고, SwiGLU projector가 이를 Gemma 4 31B가 읽을 수 있는 임베딩으로 바꾼다. 입력 16kHz 음성은 초당 50개 인코더 프레임을 거쳐 stacking 후 초당 약 6.25개 오디오 임베딩이 된다. 오디오 인터페이스에서 학습되는 부분은 projector 약 53M과 Whisper LoRA를 합쳐 약 54M 규모라고 공개돼 있다.[2]

학습도 두 층으로 나뉜다. Gemma 4의 31B 파라미터를 동결한 상태에서 전사 예제와, 전사를 읽은 기반 모델의 동작을 모사하는 distillation 예제로 “듣는 법”을 학습했다. 이후 고객 서비스 시뮬레이션에서 정책, 도구, 데이터베이스, 가상 고객을 결합해 다음 행동을 고르는 훈련을 진행했다고 모델 카드는 설명한다. 여기에 텍스트·음성 SFT, 선호 최적화, 환경 checker가 작업 완료를 확인하는 강화학습 단계가 포함된다.[2]

여기서 “전사 없이 듣는다”의 범위는 런타임 인터페이스다. 런타임에서 별도 ASR 텍스트를 중간 인터페이스로 만들지 않는다는 뜻이지, 학습에 전사 데이터가 쓰이지 않았다는 뜻은 아니다. 또한 기반 Gemma의 모든 능력이 음성에서도 그대로 보존됐다고 독립적으로 입증된 것은 아니다. 공급자는 텍스트 능력 보존과 철자·억양 처리 강점을 제시하지만, 실제 업무의 언어·억양·전화 코덱에서 별도 검증해야 한다.

## speech-to-action은 어디까지 모델이 하는가

speech-to-action의 핵심은 음성을 듣고 곧바로 구조화된 function call을 만드는 것이다. 예를 들어 사용자가 “김민수 고객의 다음 연락 날짜를 금요일로 바꿔 줘”라고 말하면 모델은 시스템 프롬프트의 정책과 도구 스키마를 읽고 다음과 같은 호출 후보를 만들 수 있다.

```json
{
  "name": "update_crm_followup",
  "arguments": {
    "customer_name": "김민수",
    "followup_date": "2026-12-11"
  }
}
```

모델의 JSON 생성 뒤에는 CRM을 안전하게 바꾸기 위한 실행기 검증이 이어져야 한다. 실제 실행기는 고객 레코드를 정확히 식별하고, 날짜와 시간대를 정규화하고, 호출자 권한을 검사하고, 고위험 변경에는 확인을 받아야 한다. 동일 요청 재전송에 대비한 idempotency key와 변경 전후 감사 로그도 필요하다. 도구 오류가 나면 성공했다고 말하지 않고 재질문하거나 사람에게 넘겨야 한다.

특히 음성에서는 동명이인, 숫자, 이메일, 부정 표현이 위험하다. “A가 아니라 B”, “이번 주가 아니라 다음 주” 같은 정정이 반영되지 않으면 문법적으로 완벽한 호출도 잘못된 레코드를 수정한다. 따라서 모델 출력은 실행 명령이 아니라 **정책 검사를 통과해야 하는 제안**으로 취급하는 편이 안전하다.

권장 흐름은 다음과 같다.

```text
음성 턴
  → 모델의 tool call 후보
  → schema 검증
  → 사용자·테넌트 권한 확인
  → 대상 레코드 조회와 모호성 검사
  → 변경 내용 음성/화면 재확인
  → idempotent 실행
  → CRM 응답 읽기
  → 성공·실패를 근거와 함께 안내
```

## 공개 하네스가 해 주는 일과 하지 않는 일

공식 cookbook은 최소 음성 에이전트 흐름을 제공한다. Silero VAD가 32ms 프레임에서 음성을 감지하고, 기본 600ms 침묵 뒤 턴을 끝낸다. 이메일이나 계정 ID처럼 천천히 철자를 말하는 상황에서는 기본 1200ms의 별도 침묵 기준을 사용한다. `VoiceAgent`는 대화 이력을 유지하며 오디오 턴을 OpenAI 호환 endpoint로 보내고, 도구 호출이 끝나 텍스트 답변이 나올 때까지 루프를 돈다. 기본 출력은 화면 인쇄이고, 예시로 OpenAI TTS 어댑터가 제공된다.[3]

이 하네스는 제품 완성품이 아니라 읽고 교체하기 위한 출발점이다. 문서도 turn detection, tool, TTS를 각자 바꾸라고 안내한다. barge-in 옵션은 사용자가 말을 시작하면 재생을 멈추지만, 대화 이력에는 끊긴 답변 전체가 남는다. 사용자는 절반만 들었는데 모델은 모두 전달했다고 생각할 수 있는 경계다. 헤드폰 사용이나 echo cancellation도 별도 문제로 남는다.[3]

따라서 프로덕션에서는 다음 부분을 교체하거나 보강해야 한다.

- 전화망·브라우저·앱별 입력 정규화와 echo cancellation
- endpointing 오탐과 철자 발화를 다루는 turn detector
- 정책 기반 tool gateway와 승인 UI
- 조직이 선택한 온프레미스 또는 외부 TTS
- 부분 재생과 barge-in을 반영하는 실제 전달 상태
- trace ID로 VAD, 모델, 도구, TTS를 잇는 관측성
- 음성 원본·임베딩·대화 로그의 보존 및 삭제 정책

## “Mini”의 로컬 배포가 요구하는 서버

이름에 Mini가 붙었지만 BF16 가중치만 62.8GB이며, 공식 권장 하드웨어는 80GB NVIDIA H100 또는 H200 한 장이다. 32k context에서 KV cache 공간까지 고려한 조건이다. 공개된 입력은 16kHz 음성, 출력은 텍스트 또는 tool call이며 언어는 **영어**로 제한돼 있다. 모델 카드가 제시한 약 87분의 최대 사용자 오디오도 32k context를 오디오만 사용했을 때의 이론적 근사치로, 시스템 프롬프트·도구·이력·응답이 길어지면 줄어든다.[2]

따라서 여기서 “로컬”은 기업이 통제하는 GPU 서버, 사설 클라우드 또는 데이터센터 배포를 가리킨다. 가중치와 추론 endpoint를 직접 운영할 수 있다는 의미다. GPU 구매·임대, CUDA와 vLLM 버전, 모델 로딩 시간, 동시성, 장애조치, 패치와 on-call 비용을 조직이 맡아야 한다.

자체 인프라에 모델을 올렸다고 데이터가 자동으로 경계 안에 머무는 것도 아니다. 외부 TTS를 사용하면 답변 텍스트가 밖으로 나갈 수 있고, CRM·결제·티켓 도구를 호출하면 인자와 식별자가 해당 시스템으로 전송된다. 모니터링 SaaS, crash report, 모델 다운로드와 컨테이너 registry도 outbound 경로다. “오디오를 외부 LLM API에 보내지 않는다”와 “전체 음성 에이전트가 폐쇄망에서 동작한다”는 별도 주장이다.

Apache 2.0으로 공개된 모델 가중치는 자체 배포 선택지를 넓힌다.[1] 다만 운영 스택의 각 구성요소에는 별도 라이선스 조건이 적용될 수 있다. 기반 모델, 음성 인코더, VAD, TTS, inference runtime, 데이터와 배포 이미지의 조건을 각각 확인해야 한다. 모델 카드의 `trust_remote_code=True` 예제를 사용할 때는 repository revision을 명시하고 내려받은 코드를 검토하는 공급망 절차도 필요하다.

## 별도 TTS가 만드는 품질·개인정보·지연의 선택

최종 음성은 SOV-Omni-1-Mini가 생성하지 않는다. 이 사실은 약점인 동시에 선택권이다. 한국어 목소리가 필요하면 한국어 TTS를 별도로 고를 수 있고, 사내 음성 합성기를 사용해 답변 텍스트까지 내부에 둘 수도 있다. 반대로 외부 TTS API는 빠른 도입과 자연스러운 음성을 제공할 수 있지만 텍스트 전송, 보존 정책, 지역, 비용을 검토해야 한다.

제품 지연은 적어도 다음 구간으로 쪼개 측정해야 한다.

```text
turn latency = 발화 종료 판단
             + 오디오 업로드/전처리
             + 모델 prefill·생성
             + tool 왕복
             + TTS 첫 가청 오디오
             + 네트워크·클라이언트 버퍼
```

reasoning router도 이 예산과 연결된다. 공개 router는 사용자의 턴이 복잡한 추론을 요구하는지 분류해 `enable_thinking`을 켜거나 끈다. 일상 확인은 빨리 처리하고 복잡한 요금 계산에는 추론 시간을 쓰려는 접근이다. 하지만 router 자체도 synthetic speech로 학습된 별도 구성 요소다. 업무 도메인에서 false negative와 false positive, 추가 지연을 측정하지 않은 채 모든 턴의 품질·속도를 보장한다고 볼 수 없다.[2]

## 리더보드에서 배포 시험으로

출시 글은 2026년 12월 3일 시점에 여러 공개 평가에서 오픈웨이트 모델 상위권이라고 발표했다. Audio MultiChallenge 59.69%, Big Bench Audio 97.0%, τ-Voice 계열과 VoiceBench 결과가 제시됐다.[1] 이 수치는 모델을 살펴볼 이유는 되지만 우리 콜센터나 한국어 CRM의 성공률은 자체 시험으로 확인해야 한다.

Audio MultiChallenge는 452개 대화, 1,712개 rubric, 47명 화자의 약 15시간 오디오로 구성되며, 3~8턴 대화의 마지막 답변이 모든 rubric을 충족했는지를 평가한다. 실제 사람의 머뭇거림, 정정, 주변 소음이 포함되지만 평가 범위는 마지막 응답의 pass rate까지다.[4]

Artificial Analysis의 음성 리더보드도 reasoning, agentic performance, 대화 역학, 지연과 비용처럼 서로 다른 축을 제공한다. 페이지는 벤치마크가 계속 업데이트된다고 밝히며, 일부 모델은 공통 프롬프트 외 추가 지시나 backend 모델을 사용한다.[5] 출시일의 순위와 현재 페이지의 숫자가 달라질 수 있고, “open-weight 중 1위”가 폐쇄형 모델 전체 1위 또는 end-to-end speech-to-speech 1위라는 뜻도 아니다.

더구나 SOV-Omni-1-Mini는 영어 입력, 텍스트 출력, 턴 단위 응답 모델이다. native audio output이나 full-duplex 모델과 같은 표에서 비교될 때는 범주와 평가 모드를 확인해야 한다. 공급자 발표 숫자는 **발표일·평가 설정·출력 모달리티를 붙여 인용**하고, 도입 판단은 실제 전화 코덱·업무 정책·도구·TTS를 포함한 end-to-end fixture로 내려야 한다.

## CRM 업데이트 검증안: 실행하지 않은 실습 제안

아래는 이 글에서 실제 H100/H200으로 실행한 결과가 아니라, 모델 카드와 cookbook을 바탕으로 한 **검증 제안**이다. 하드웨어와 모델 다운로드 용량이 크므로 명령을 그대로 운영 환경에 적용하기 전에 버전·코드·라이선스를 검토해야 한다.

첫 단계에서는 공식 예제 WAV와 화면 출력만 사용한다. TTS와 실제 CRM write는 끄고, 모델 endpoint가 텍스트 또는 예상 tool call을 만드는지 확인한다.

```bash
# 제안 절차이며 이 글에서는 실행하지 않았다.
hf download salesforce-sovereign-intelligence/SOV-Omni-1-Mini \
  --include "cookbook/*" "router/*" \
  --local-dir sov-omni-1-mini

cd sov-omni-1-mini/cookbook
pip install -r requirements.txt
python voice_agent.py \
  --model-url http://localhost:8000/v1 \
  --input examples/three_turns.wav
```

두 번째 단계에서는 `update_crm_followup`을 실제 CRM 대신 메모리 fixture에 연결한다. 동일한 고객 이름 두 명, 잘못된 날짜, 권한 없는 사용자, 도구 timeout, 중복 요청을 넣는다. 모델이 호출을 만들었는지보다 실행기가 모호한 대상을 거부하고 확인을 요청하는지가 중요하다.

세 번째 단계에서만 read-only sandbox CRM과 연결한다. 테스트 데이터에는 다음 음성 변형을 포함한다.

- 이름을 말한 뒤 다른 이름으로 정정하기
- 이메일을 천천히 철자로 말하기
- “금요일”처럼 시간대에 따라 달라지는 상대 날짜
- 배경 소음, 전화 코덱, 여러 영어 억양
- 긴 침묵과 문장 중간 pause
- 사용자가 답변 도중 끼어들어 취소하는 상황
- 도구 성공 응답이 유실되거나 늦게 도착하는 상황

평가표에는 tool 선택 정확도만 넣지 않는다. 대상 레코드 exact match, argument exact match, 승인 누락, 중복 write, 잘못된 성공 안내, turn latency p50·p95, TTS 첫 오디오, barge-in 취소 시간, GPU peak memory와 동시 세션 수를 함께 기록한다. 한국어 음성은 공식 지원 범위 밖이므로 영어 결과와 구분하고, 데모가 우연히 작동하더라도 한국어 지원으로 발표하지 않는다.

## 도입 전에 확인할 체크리스트

### 모델과 인프라

- [ ] 80GB GPU와 32k context에서 필요한 KV cache·동시성 예산을 계산했다.
- [ ] vLLM·Transformers·CUDA와 model revision을 기록했다.
- [ ] `trust_remote_code`를 포함한 다운로드 코드를 검토하고 artifact hash를 기록했다.
- [ ] 영어 전용이라는 지원 범위를 제품 요구와 비교했다.
- [ ] 모델, 기반 구성요소, 하네스, TTS의 라이선스를 따로 확인했다.

### 도구 실행

- [ ] tool call schema와 서버 측 validation을 별도로 뒀다.
- [ ] 사용자·테넌트 권한과 대상 레코드 식별을 실행 직전에 확인한다.
- [ ] write 작업에 재확인, idempotency, 감사 로그와 rollback 경로가 있다.
- [ ] timeout·부분 성공·중복 응답에서 성공을 거짓 안내하지 않는다.
- [ ] 실제 CRM credential을 모델 context나 로그에 넣지 않는다.

### 음성 경험

- [ ] 일반 발화와 철자 발화의 endpointing을 따로 측정했다.
- [ ] VAD, 모델, tool, TTS, client 재생을 하나의 trace로 연결했다.
- [ ] barge-in 때 재생뿐 아니라 불필요한 생성과 tool 실행도 취소한다.
- [ ] 사용자가 실제로 들은 답변 범위가 대화 이력에 반영된다.
- [ ] 전화 코덱, 소음, 억양과 긴 통화에서 회귀 평가를 한다.

### 데이터 경계

- [ ] 오디오, 텍스트 답변, tool argument가 이동하는 모든 목적지를 그렸다.
- [ ] 외부 TTS·관측성·CRM을 포함해 보존 기간과 삭제 경로를 확인했다.
- [ ] 로컬 추론과 완전한 오프라인을 같은 말로 홍보하지 않는다.
- [ ] 음성 원본과 대화 로그의 최소 보존·암호화·접근통제를 적용했다.
- [ ] 공급자 리더보드와 자체 end-to-end 결과를 구분해 보고한다.

## 결론

SOV-Omni-1-Mini의 핵심은 음성 에이전트 전체를 하나의 모델로 압축한 데 있지 않다. Whisper large-v3-turbo 계열 음성 인코더와 projector를 Gemma 4 31B에 연결해, 별도 ASR 전사를 애플리케이션 경계로 만들지 않고도 텍스트 답변과 구조화된 도구 호출을 생성한다는 데 있다. 이 구조는 머뭇거림, 철자와 정정이 있는 음성에서 흥미로운 대안이지만, 공개된 공급자 결과를 실제 업무 성능으로 일반화할 수는 없다.

실제 시스템에는 여전히 VAD, turn management, tool gateway, 승인, TTS, 관측성과 데이터 거버넌스가 필요하다. 출력 음성은 별도 TTS가 만들고, 공개 모델은 full-duplex가 아니라 턴 단위로 응답한다. 자체 인프라 배포도 노트북급 로컬 실행이 아니라 80GB GPU와 운영 역량을 요구하며, 외부 TTS나 CRM을 연결하는 순간 데이터 경계는 다시 넓어진다.

따라서 첫 실습에서는 자연스러운 데모 통화보다 **음성에서 올바른 tool call 후보를 만들고, 정책 gateway가 틀린 실행을 막으며, 실제 결과만 사용자에게 말하는지** 확인하는 데 중점을 두는 것이 좋다. 그 경계가 검증된 뒤에야 TTS와 barge-in을 더해 음성 경험을 완성할 수 있다.

## Sources

[1] https://huggingface.co/blog/salesforce-sovereign-intelligence/sov-omni-1-mini
[2] https://huggingface.co/salesforce-sovereign-intelligence/SOV-Omni-1-Mini/raw/main/README.md
[3] https://huggingface.co/salesforce-sovereign-intelligence/SOV-Omni-1-Mini/raw/main/cookbook/README.md
[4] https://labs.scale.com/leaderboard/audiomc
[5] https://artificialanalysis.ai/speech-to-speech?agentic-performance=tau-voice-2
