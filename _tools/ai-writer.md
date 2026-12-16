---
title: AI 글 다듬기
subtitle: 맞춤법 교정, 말투 바꾸기, 번역, 3줄 요약을 내 브라우저 안에서
summary: 작은 언어 모델을 브라우저에서 돌려 글을 다듬는다. 입력한 글은 서버로 가지 않는다
description: 맞춤법·문장 다듬기, 공손하게, 짧게, 친근하게, 영어·한국어 번역, 3줄 요약을 브라우저 안의 작은 언어 모델(Qwen2.5)로 처리하는 도구. WebGPU로 기기에서 직접 실행하고 입력한 글은 서버로 보내지 않는다.
category: ai
order: 20
featured_image: 'https://picsum.photos/seed/tools-ai-writer/1600/900'
scripts:
  - /js/tools/ai-writer.js
---

<link rel="stylesheet" href="/css/tools/ai-tools.css">

<div class="tool-app">
<label>1. 모델 불러오기</label>
<div id="aw-llm"></div>
<label>2. 다듬을 방식</label>
<div id="aw-modes" class="aw-modes"></div>
<label for="aw-input">3. 글 입력</label>
<textarea id="aw-input" class="aw-input" placeholder="다듬을 글을 붙여 넣으세요. 이 글은 이 기기 안에서만 처리됩니다."></textarea>
<div class="tool-row">
<button type="button" id="aw-run" class="tool-btn" disabled>실행</button>
<button type="button" id="aw-stop" class="tool-btn tool-btn--ghost" disabled>중지</button>
<button type="button" id="aw-copy" class="tool-btn tool-btn--ghost" disabled>결과 복사</button>
<span id="aw-count" class="tool-muted"></span>
</div>
<div id="aw-output" class="ai-text-output" aria-live="polite"></div>
<p id="aw-stats" class="tool-muted"></p>
<p id="aw-error" class="tool-error" hidden></p>
</div>

## 사용법

1. 페이지를 열면 브라우저가 WebGPU를 쓸 수 있는지 먼저 확인한다. 초록색 안내가 뜨면 사용할 수 있다.
2. 모델을 고르고 **모델 불러오기**를 누른다. 처음에는 모델 파일을 내려받으므로 진행률 막대가 찬다. 한 번 받은 모델에는 **캐시됨** 표시가 붙고 다음부터는 바로 불러온다.
3. 다듬을 방식을 고른다.
   - **맞춤법·문장 다듬기**: 맞춤법, 띄어쓰기, 문법을 고치고 어색한 문장을 다듬는다. 말투와 내용은 그대로 둔다.
   - **공손하게 / 친근하게**: 업무용 존댓말 또는 편한 말투로 바꾼다.
   - **짧게**: 반복과 군더더기를 빼고 핵심만 남긴다.
   - **영어로 번역 / 한국어로 번역**: 한국어를 영어로, 영어 등 외국어를 한국어로 옮긴다.
   - **3줄 요약**: 핵심을 "- "로 시작하는 세 줄로 줄인다.
4. 글을 붙여 넣고 **실행**을 누른다. 결과가 생성되는 대로 나타나고, **중지**로 언제든 멈출 수 있다. 다 되면 **결과 복사**로 클립보드에 담는다.

한 번에 넣을 수 있는 글은 1,500자까지다. 그보다 긴 글은 문단 단위로 나눠서 넣는다.

## 동작 방식

- [WebLLM](https://github.com/mlc-ai/web-llm) 0.2.89를 CDN(jsDelivr)에서 고정 버전으로 불러오고, 미리 컴파일된 Qwen2.5 모델을 **WebGPU**로 실행한다. 추론은 Web Worker 안에서 돌려 생성 중에도 페이지가 멈추지 않게 했다.
- **입력한 글과 결과는 어떤 서버로도 보내지 않는다.** 네트워크는 라이브러리(jsDelivr)와 모델 파일(Hugging Face)을 받을 때만 쓴다. 글은 저장하지도 않아서 탭을 닫으면 사라진다.
- 방식마다 짧은 한국어 시스템 프롬프트를 붙여 모델에 보낸다. 매번 새 요청으로 보내기 때문에 앞에서 다듬은 글이 다음 결과에 섞이지 않는다. 온도(temperature)는 결과가 들쭉날쭉하지 않도록 0.3으로 낮게 고정했다.
- GPU가 16비트 셰이더(`shader-f16`)를 지원하면 q4f16 변형을, 아니면 q4f32 변형을 쓴다. 둘 다 가중치를 4비트로 양자화한 모델이다.
- **모델 캐시**: 모델 파일은 브라우저 Cache Storage(`webllm/model`, `webllm/config`, `webllm/wasm`)에 저장된다. [브라우저 로컬 LLM](/tools/local-llm/)과 같은 WebLLM 버전, 같은 모델 ID를 쓰므로 두 페이지 중 한 곳에서 받은 모델은 다른 곳에서 다시 받지 않는다.

## 요구 사양

- **WebGPU가 꼭 필요하다.** 데스크톱의 최신 Chrome 또는 Edge를 권장한다. Safari와 Firefox는 버전과 운영체제에 따라 지원 여부가 다르다. WebGPU가 없으면 이 도구는 실행되지 않는다.
- **GPU 메모리**: WebLLM 모델 목록 기준으로 Qwen2.5 1.5B는 약 1.6GB가 필요하고, 0.5B는 그보다 적다. 내장 그래픽이나 Apple Silicon처럼 메모리를 공유하는 기기는 시스템 메모리에서 이만큼을 쓴다.
- **저장 공간**: 0.5B 약 280MB, 1.5B 약 870MB.

## 모델과 라이선스

| 모델 | 다운로드 | 라이선스 |
|---|---|---|
| Qwen2.5 0.5B Instruct | 약 280MB | Apache 2.0 |
| Qwen2.5 1.5B Instruct | 약 870MB | Apache 2.0 |

모델 파일은 Hugging Face의 `mlc-ai` 저장소(MLC 형식으로 변환된 Qwen2.5)에서 받는다. 원본 모델은 Alibaba Qwen 팀이 공개했다.

## 저장 공간 삭제 방법

- 모델 목록에서 **캐시됨** 표시가 붙은 모델 옆의 **모델 캐시 삭제** 버튼을 누르면 그 모델 파일만 지운다. [브라우저 로컬 LLM](/tools/local-llm/)과 같은 캐시를 쓰므로 거기서도 다시 받아야 한다.
- 직접 지우려면 Chrome 개발자 도구(F12) → **Application** → **Cache storage**에서 `webllm/`로 시작하는 항목을 지운다. 사이트 데이터 전체를 지우려면 주소창 왼쪽 아이콘 → 사이트 설정 → **데이터 삭제**를 쓴다.

## 한계

- 0.5B·1.5B는 아주 작은 모델이다. 고친 문장이 원문 뜻과 달라지거나, 지시를 무시하고 글에 답을 하거나, 번역에서 내용을 빼먹는 일이 있다. 결과는 꼭 읽어 보고 쓴다.
- 맞춤법 검사기처럼 규칙을 하나하나 확인하는 방식이 아니다. 고친 위치를 표시하지 않고 다듬은 전체 글을 다시 써서 보여 준다.
- 컨텍스트 창이 4,096토큰이라 긴 글은 넣을 수 없다. 입력이 길면 결과가 중간에 끊길 수도 있다.
- 처음 모델을 받을 때는 네트워크가 필요하다. 받은 뒤에도 페이지와 라이브러리는 온라인에서 불러온다.

## 자주 묻는 질문

**Q. 내가 넣은 글이 어디로 전송되나요?**
어디로도 전송되지 않는다. 모델이 이 브라우저 안에서 돌고, 글과 결과는 기기의 메모리에서만 처리된다. 브라우저 개발자 도구의 Network 탭을 열어 두고 실행해 보면 실행 버튼을 누른 뒤에 글을 담아 보내는 요청이 없는 것을 확인할 수 있다.

**Q. 모델을 불러오다 실패해요.**
GPU 메모리가 부족한 경우가 가장 흔하다. 0.5B 모델로 바꾸거나, GPU를 많이 쓰는 다른 탭을 닫고 다시 시도한다. 휴대폰과 태블릿은 WebGPU가 되더라도 메모리 부족으로 실패하는 경우가 많다.

**Q. ChatGPT 같은 서비스보다 결과가 못한데요?**
그렇다. 클라우드에서 돌아가는 대형 모델과 비교하면 훨씬 작은 모델이다. 대신 글이 기기 밖으로 나가지 않고, 한 번 받아 두면 계정이나 요금 없이 쓸 수 있다.

**Q. 대화하듯 이어서 고쳐 달라고 할 수 있나요?**
이 도구는 한 번에 한 작업만 한다. 자유롭게 대화하며 고치고 싶다면 같은 모델을 쓰는 [브라우저 로컬 LLM](/tools/local-llm/)을 쓰면 된다. 이미 받은 모델을 그대로 쓴다.
