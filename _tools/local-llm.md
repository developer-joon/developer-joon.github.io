---
title: 브라우저 로컬 LLM
subtitle: 모델을 브라우저에 내려받아 내 기기 안에서만 대화한다
summary: WebGPU로 작은 언어 모델을 브라우저에서 직접 실행. 대화는 서버로 가지 않는다
description: Qwen2.5, Llama 3.2, Gemma 2, Phi-3.5 같은 작은 언어 모델을 WebLLM과 WebGPU로 브라우저 안에서 실행하는 도구. 설치 없이 모델을 내려받아 대화하고, 대화 내용은 서버로 전송되지 않는다.
category: ai
order: 10
featured_image: 'https://picsum.photos/seed/tools-local-llm/1600/900'
scripts:
  - /js/tools/local-llm.js
---

<link rel="stylesheet" href="/css/tools/local-llm.css">

<div class="tool-app">
<div class="tool-row llm-top">
<p id="llm-gpu" class="llm-gpu">WebGPU 지원 여부를 확인하는 중…</p>
<button type="button" id="llm-popup-open" class="tool-btn tool-btn--ghost">작은 창으로 열기</button>
</div>
<label>1. 모델 고르기</label>
<div id="llm-models" class="llm-models"></div>
<div class="tool-row">
<button type="button" id="llm-load" class="tool-btn" disabled>모델 불러오기</button>
<span id="llm-loaded" class="tool-muted">불러온 모델 없음</span>
</div>
<progress id="llm-progress" class="llm-progress" max="100" value="0" hidden></progress>
<p id="llm-progress-text" class="llm-progress-text"></p>
<p id="llm-storage" class="tool-muted"></p>
<div class="llm-settings">
<label for="llm-system">2. 시스템 프롬프트 (선택)</label>
<textarea id="llm-system" rows="2" placeholder="예: 너는 친절한 한국어 비서야. 짧고 정확하게 답해.">너는 도움이 되는 비서다. 사용자가 한국어로 물으면 한국어로 답한다.</textarea>
<label for="llm-temp">온도(temperature): <span id="llm-temp-value">0.7</span></label>
<div class="tool-row llm-temp-row">
<input type="range" id="llm-temp" min="0" max="1.5" step="0.1" value="0.7">
<span class="tool-muted">낮을수록 일관되고, 높을수록 다양하게 답한다</span>
</div>
</div>
<label for="llm-input">3. 대화</label>
<div id="llm-log" class="llm-log" aria-live="polite"></div>
<textarea id="llm-input" class="llm-input" rows="3" placeholder="메시지를 입력하고 Enter (줄바꿈은 Shift+Enter)"></textarea>
<div class="tool-row">
<button type="button" id="llm-send" class="tool-btn" disabled>보내기</button>
<button type="button" id="llm-stop" class="tool-btn tool-btn--ghost" disabled>중지</button>
<button type="button" id="llm-clear" class="tool-btn tool-btn--ghost">대화 지우기</button>
<span id="llm-stats" class="tool-muted"></span>
</div>
<p id="llm-error" class="tool-error" hidden></p>
</div>

## 사용법

1. 페이지를 열면 브라우저가 WebGPU를 쓸 수 있는지 먼저 확인한다. 초록색 안내가 뜨면 사용할 수 있다.
2. 모델을 고르고 **모델 불러오기**를 누른다. 처음에는 모델 파일을 내려받으므로 진행률 막대가 찬다. 한 번 받은 모델에는 **캐시됨** 표시가 붙고, 다음부터는 다시 받지 않고 바로 불러온다.
3. 필요하면 시스템 프롬프트와 온도를 바꾼 뒤 메시지를 입력한다. 답은 생성되는 대로 한 글자씩 나타나고, **중지**로 언제든 멈출 수 있다.
4. 답이 끝나면 아래에 생성 토큰 수와 초당 토큰 수(tok/s)가 표시된다.

대화 기록은 이 탭의 sessionStorage에만 남는다. 탭을 닫으면 사라지고, **대화 지우기**로 바로 지울 수도 있다.

## 다른 사이트를 보면서 쓰기

- **작은 창으로 열기**: 도구 위쪽의 **작은 창으로 열기** 버튼을 누르면 채팅 부분만 있는 작은 팝업 창이 뜬다. 이 창을 다른 사이트 옆에 두고 쓰면 된다. 같은 사이트(같은 출처)라서 이미 받은 모델 캐시를 그대로 쓰고 다시 내려받지 않는다. 다만 팝업 창은 모델을 새로 불러오므로 **모델 불러오기**는 한 번 더 눌러야 하고, 원래 탭과 팝업에서 동시에 모델을 불러 두면 GPU 메모리를 두 배로 쓴다.
- **Chrome 확장 프로그램**: 브라우저 옆 사이드 패널에서 쓰고, 선택한 글을 우클릭해 요약·번역·설명하거나 보고 있는 페이지를 요약할 수 있다. 입력 칸의 글을 다듬거나 말투를 바꿔 제자리에 넣고, 에러 메시지를 해석하고, 보고 있는 페이지에 질문할 수도 있다. 지금 사이트에서 배포하는 zip은 미리보기 버전이고 Chrome 웹 스토어 버전을 준비할 계획이다. 그 전까지는 직접 설치해야 하며, 설치 방법은 [로컬 LLM Chrome 확장 프로그램](/tools/local-llm-extension/) 페이지에 정리했다.

## 어떻게 동작하나

이 페이지는 [WebLLM](https://github.com/mlc-ai/web-llm)(MLC 프로젝트의 브라우저용 LLM 엔진)을 CDN에서 고정 버전(0.2.89)으로 불러온다. WebLLM은 미리 컴파일된 모델을 **WebGPU**로 실행한다. WebGPU는 웹 페이지가 GPU 연산을 직접 쓸 수 있게 해 주는 브라우저 API이고, 언어 모델의 행렬 연산을 GPU에서 돌리는 데 쓰인다.

- **모델 가중치**는 Hugging Face의 `mlc-ai` 저장소에서 내려받아 브라우저의 Cache Storage에 저장한다. 다음 방문 때는 네트워크 대신 캐시에서 읽는다.
- **추론**은 Web Worker 안에서 돌린다. 계산이 오래 걸려도 페이지 스크롤이나 입력이 멈추지 않게 하려는 것이다. 모듈 워커를 만들 수 없는 브라우저에서는 메인 스레드에서 실행하며, 이때는 생성 중 화면이 잠깐씩 굳을 수 있다.
- **대화 내용은 어떤 서버로도 전송되지 않는다.** 네트워크는 라이브러리와 모델 파일을 받을 때만 쓰고, 입력한 문장과 모델의 답은 모두 이 기기의 GPU와 메모리 안에서만 처리된다.
- GPU가 16비트 부동소수 셰이더(`shader-f16`)를 지원하면 q4f16 변형을, 아니면 q4f32 변형을 자동으로 고른다. 둘 다 가중치를 4비트로 양자화한 버전이다.

## 요구 사양

- **브라우저**: WebGPU를 지원하는 데스크톱 브라우저. 데스크톱의 최신 Chrome 또는 Edge를 권장한다. Safari와 Firefox는 버전과 운영체제에 따라 WebGPU 지원 여부가 다르다.
- **GPU 메모리**: 모델마다 다르다. 목록에 표시된 "GPU 메모리"는 WebLLM이 모델별로 적어 둔 필요량(`vram_required_MB`)이다. 내장 그래픽이나 Apple Silicon처럼 메모리를 공유하는 기기는 시스템 메모리에서 이만큼을 쓴다.
- **저장 공간**: 모델 하나당 수백 MB에서 2GB 남짓. 브라우저가 허용한 저장 한도를 넘으면 다운로드가 실패한다.
- 휴대폰과 태블릿은 WebGPU가 되더라도 메모리가 부족해 실패하는 경우가 많다.

## 모델 선택 가이드

| 모델 | 다운로드 | 한국어 | 라이선스 |
| --- | --- | --- | --- |
| Qwen2.5 0.5B Instruct | 약 280MB | 가능(단순한 답) | Apache 2.0 |
| Qwen2.5 1.5B Instruct | 약 870MB | 양호 · 추천 | Apache 2.0 |
| Qwen2.5 3B Instruct | 약 1.7GB | 가장 나음 | Qwen Research License |
| Llama 3.2 1B Instruct | 약 700MB | 약함 | Llama 3.2 Community License |
| Llama 3.2 3B Instruct | 약 1.8GB | 보통 | Llama 3.2 Community License |
| Gemma 2 2B IT | 약 1.5GB | 보통 | Gemma Terms of Use |
| Phi-3.5 mini Instruct | 약 2.2GB | 약함 | MIT |
{: .tool-table}

- **한국어로 쓸 거라면 Qwen2.5부터** 고르는 게 좋다. Qwen2.5는 한국어를 포함한 다국어로 학습된 모델이고, Llama 3.2는 공식 지원 언어에 한국어가 없다.
- 처음이라면 **Qwen2.5 1.5B**로 시작하고, 느리거나 메모리가 부족하면 0.5B로, 여유가 있으면 3B로 바꿔 본다.
- 다운로드 용량은 가중치 파일 합계를 반올림한 값이다. 실행 코드(wasm)와 토크나이저 파일이 조금 더 붙는다.
- 모델마다 라이선스가 다르다. 특히 Qwen2.5 3B는 비상업 연구용 라이선스이고, Llama와 Gemma는 각자의 이용 정책이 있다. 결과물을 상업적으로 쓸 계획이라면 해당 모델의 라이선스를 직접 확인해야 한다.

## 저장 공간과 삭제

내려받은 모델은 브라우저의 사이트 데이터(Cache Storage)에 남는다. 도구 안의 "이 사이트가 쓰는 저장 공간"은 `navigator.storage.estimate()`가 알려 주는 추정치로, 이 사이트 전체가 쓰는 양이다.

- **하나씩 지우기**: 캐시된 모델 옆의 **캐시 삭제** 버튼을 누르면 그 모델의 가중치, 설정, 실행 코드를 함께 지운다.
- **전부 지우기**: 브라우저 설정에서 이 사이트의 데이터(쿠키 및 사이트 데이터)를 삭제하면 모든 모델이 지워진다.
- 저장 공간이 부족하면 브라우저가 알아서 사이트 데이터를 정리할 수 있다. 이때는 모델을 다시 받아야 한다.

## 한계

- **작은 모델은 틀린다.** 0.5B~3B 모델은 ChatGPT 같은 대형 모델보다 지식과 추론이 훨씬 약하다. 사실관계, 숫자, 최신 정보는 그럴듯하게 지어낼 수 있으니 그대로 믿으면 안 된다.
- **첫 다운로드가 크다.** 모델에 따라 수백 MB에서 2GB 넘게 받아야 한다. 모바일 데이터로는 받지 않는 게 좋다.
- **속도는 GPU에 달렸다.** 같은 모델도 기기에 따라 체감 속도가 크게 다르다. 답 아래의 tok/s 수치로 직접 확인할 수 있다.
- **대화 길이 제한이 있다.** 이 모델들은 컨텍스트 창이 4,096토큰으로 설정돼 있어서 대화가 길어지면 오류가 날 수 있다. 그때는 대화를 지우고 다시 시작한다.
- 이미지 입력, 웹 검색, 파일 업로드는 지원하지 않는다. 텍스트 대화만 한다.

## FAQ

**정말 서버로 아무것도 안 보내나요?**
대화 내용은 보내지 않는다. 나가는 요청은 WebLLM 라이브러리(jsDelivr CDN)와 모델 파일(Hugging Face)을 내려받는 것뿐이다. 모델을 불러온 뒤 답을 생성하는 과정에는 네트워크가 쓰이지 않는다. 브라우저 개발자 도구의 네트워크 탭을 열어 두고 대화해 보면 직접 확인할 수 있다.

**"WebGPU를 지원하지 않습니다"라고 나와요.**
데스크톱의 최신 Chrome이나 Edge로 열어 본다. 이미 Chrome인데도 안 되면 브라우저 설정에서 하드웨어 가속이 켜져 있는지, `chrome://gpu`에서 WebGPU가 활성화돼 있는지 확인한다. 일부 오래된 GPU는 차단 목록에 올라 있어 쓸 수 없다.

**모델을 불러오다 실패하거나 탭이 멈춰요.**
대부분 GPU 메모리 부족이다. 더 작은 모델(Qwen2.5 0.5B, Llama 3.2 1B)을 고르고, GPU를 많이 쓰는 다른 탭이나 프로그램을 닫은 뒤 다시 시도한다.

**한국어 답이 어색해요.**
작은 모델의 한계다. Qwen2.5 계열이 그나마 한국어를 잘하고, 크기가 클수록 낫다. 시스템 프롬프트에 "한국어로만 답하라"고 적어 두면 영어로 새는 일이 줄어든다.
