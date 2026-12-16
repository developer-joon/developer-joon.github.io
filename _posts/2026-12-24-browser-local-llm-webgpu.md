---
title: '서버 없이 브라우저에서 LLM 돌리기: WebLLM과 WebGPU로 만든 로컬 채팅 도구'
date: 2026-12-24 09:00:00 +0900
categories: ["개발/인프라"]
description: 'WebLLM과 WebGPU로 Qwen2.5, Llama 3.2 같은 작은 언어 모델을 브라우저 안에서 실행하는 도구를 만들었다. 동작 방식, 모델 선택 기준, 한계를 정리한다.'
tags: [WebLLM, WebGPU, 로컬LLM, 온디바이스AI, Qwen, 브라우저]
featured_image: 'https://picsum.photos/seed/2026-12-24-browser-local-llm-webgpu/1600/900'
---

![서버 없이 브라우저에서 LLM 돌리기: WebLLM과 WebGPU로 만든 로컬 채팅 도구](https://picsum.photos/seed/2026-12-24-browser-local-llm-webgpu/1600/900)

Bread Lab Tools에 [브라우저 로컬 LLM](/tools/local-llm/)을 추가했다. 작은 언어 모델을 브라우저에 내려받고, 그 모델과 내 기기 안에서만 대화하는 도구다. 설치할 프로그램도, API 키도, 서버도 없다. 이 글에서는 어떻게 동작하는지, 어떤 모델을 골랐는지, 무엇이 안 되는지를 정리한다.

## 왜 온디바이스인가

ChatGPT 같은 서비스는 입력한 문장이 서비스 회사 서버로 간다. 대부분은 상관없지만, 회사 문서나 개인적인 메모처럼 밖으로 내보내기 꺼려지는 내용도 있다. 로컬 LLM은 모델이 내 기기에서 돌기 때문에 대화가 기기 밖으로 나가지 않는다.

지금까지 로컬 LLM은 Ollama나 LM Studio 같은 프로그램을 설치해야 했다. 브라우저만으로 같은 일을 할 수 있으면 링크 하나로 바로 써 볼 수 있다. 그게 이 도구를 만든 이유다.

## WebGPU와 WebLLM

핵심은 **WebGPU**다. 웹 페이지가 GPU 연산을 직접 쓸 수 있게 해 주는 브라우저 API로, WebGL보다 범용 계산에 맞게 설계됐다. 언어 모델 추론은 결국 큰 행렬 곱셈의 반복이라 GPU에서 돌려야 쓸 만한 속도가 나온다.

그 위에서 모델을 실제로 돌리는 건 MLC 프로젝트의 **WebLLM**이다. 모델을 WebGPU용으로 미리 컴파일해 두고, OpenAI API와 비슷한 `engine.chat.completions.create()` 형태로 호출할 수 있게 해 준다. 스트리밍 응답, 생성 중단(`interruptGenerate`), 토큰 사용량과 초당 토큰 수 같은 통계도 제공한다.

도구는 빌드 과정 없이 만들었다. WebLLM을 jsDelivr CDN에서 ES 모듈로 불러오되, 버전을 0.2.89로 고정했다. 라이브러리가 업데이트되면서 모델 목록이나 API가 바뀌어도 이 페이지는 영향을 받지 않게 하려는 것이다.

## 동작 구조

1. 페이지를 열면 `navigator.gpu`와 `requestAdapter()`로 WebGPU를 쓸 수 있는지 확인한다. 안 되면 라이브러리도 불러오지 않고 안내 문구만 띄운다.
2. GPU가 `shader-f16` 기능을 지원하면 q4f16 변형 모델을, 아니면 q4f32 변형을 고른다. 둘 다 가중치를 4비트로 양자화한 버전이다.
3. 모델 가중치는 Hugging Face에서 받아 브라우저 Cache Storage에 저장한다. `hasModelInCache()`로 이미 받은 모델에 "캐시됨" 표시를 붙이고, `deleteModelAllInfoInCache()`로 모델별로 지울 수 있게 했다.
4. 추론은 Web Worker 안에서 돌린다. 워커 스크립트가 CDN의 WebLLM을 import하고 `WebWorkerMLCEngineHandler`를 띄우면, 메인 페이지는 `WebWorkerMLCEngine`으로 메시지를 주고받는다. 생성이 오래 걸려도 스크롤이나 입력이 굳지 않는다.
5. 모델의 답은 `textContent`로만 화면에 넣는다. 모델이 HTML처럼 보이는 문자열을 내놓아도 그대로 글자로 표시된다.

대화 기록은 sessionStorage에만 두어서 탭을 닫으면 사라진다. 네트워크는 라이브러리와 모델 파일을 받을 때만 쓰이고, 대화 내용은 어디로도 전송되지 않는다.

## 모델 고르기

노트북에서 돌릴 수 있는 크기만 골랐다. 모두 WebLLM 0.2.89의 기본 모델 목록에 있는 ID인지 확인했다.

- **Qwen2.5 0.5B / 1.5B / 3B Instruct**: 한국어를 포함한 다국어로 학습됐다. 한국어로 쓸 거라면 이 계열이 가장 낫다. 기본 선택은 1.5B로 했다.
- **Llama 3.2 1B / 3B Instruct**: 영어 대화용으로 무난하지만 공식 지원 언어에 한국어가 없다.
- **Gemma 2 2B IT**, **Phi-3.5 mini Instruct**: 영어 중심이다. Phi-3.5 mini는 목록에서 메모리를 가장 많이 쓴다.

화면에는 가중치 파일 기준 다운로드 크기(약 280MB~2.2GB)와 WebLLM이 모델별로 적어 둔 필요 GPU 메모리(`vram_required_MB`)를 같이 보여 준다. 라이선스도 모델마다 다르다. Qwen2.5 0.5B·1.5B는 Apache 2.0, 3B는 비상업 연구용 라이선스, Llama는 Llama 3.2 Community License, Gemma는 Gemma 이용 약관, Phi-3.5는 MIT다.

## 한계

- **작은 모델은 자주 틀린다.** 0.5B~3B 모델은 대형 모델보다 지식과 추론이 약하다. 사실관계나 숫자는 지어낼 수 있다.
- **첫 다운로드가 크다.** 수백 MB에서 2GB 넘게 받아야 하고, 저장 공간도 그만큼 쓴다.
- **속도는 GPU에 달렸다.** 같은 모델이어도 기기마다 크게 다르다. 그래서 속도 수치를 따로 적지 않고, 답이 끝날 때마다 WebLLM이 알려 주는 tok/s를 화면에 표시하게 했다.
- **브라우저 지원이 제한적이다.** 데스크톱의 최신 Chrome·Edge가 가장 확실하고, Safari와 Firefox는 버전과 운영체제에 따라 다르다. 휴대폰은 메모리 부족으로 실패하기 쉽다.
- **컨텍스트가 짧다.** 이 모델들은 4,096토큰 창으로 설정돼 있어서 대화가 길어지면 처음부터 다시 시작해야 한다.

대형 모델을 대신할 도구는 아니다. 그래도 설치 없이 링크 하나로, 대화가 밖으로 나가지 않는 LLM을 써 볼 수 있다는 점은 브라우저에서만 가능한 장점이다. [브라우저 로컬 LLM](/tools/local-llm/)에서 직접 써 볼 수 있다.
