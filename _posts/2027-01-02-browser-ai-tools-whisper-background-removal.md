---
title: '업로드 없이 브라우저에서 돌리는 AI 도구 3가지: 글 다듬기, 음성 받아쓰기, 배경 지우기'
date: 2027-01-02 09:00:00 +0900
categories: ["개발/도구"]
description: 'WebLLM과 Transformers.js로 글 다듬기, Whisper 음성 받아쓰기, 이미지 배경 지우기를 브라우저 안에서만 처리하는 도구를 만들었다. 동작 방식과 모델 선택, 한계를 정리한다.'
tags: [WebGPU, WebLLM, TransformersJS, Whisper, 배경제거, 온디바이스AI, 브라우저]
featured_image: 'https://picsum.photos/seed/2027-01-02-browser-ai-tools-whisper-background-removal/1600/900'
---

![업로드 없이 브라우저에서 돌리는 AI 도구 3가지](https://picsum.photos/seed/2027-01-02-browser-ai-tools-whisper-background-removal/1600/900)

Bread Lab Tools에 브라우저 AI 도구 세 개를 추가했다. [AI 글 다듬기](/tools/ai-writer/), [음성 받아쓰기](/tools/transcribe/), [이미지 배경 지우기](/tools/remove-bg/)다. 셋 다 모델을 브라우저에 내려받아 기기 안에서 실행하고, 입력한 글이나 오디오, 사진을 서버로 보내지 않는다.

## 왜 브라우저 안에서 돌리나

글 교정, 회의 녹음 받아쓰기, 사진 배경 지우기는 흔히 쓰는 작업이지만 대부분의 서비스는 파일을 서버에 올려야 한다. 업무 메일 초안이나 회의 녹음처럼 밖으로 내보내기 꺼려지는 내용도 많다. 작은 모델이라면 요즘 브라우저에서도 충분히 돌릴 수 있어서, 처리 과정 전체를 기기 안에 두는 쪽으로 만들었다. 네트워크는 라이브러리와 모델 파일을 처음 받을 때만 쓴다.

## AI 글 다듬기: WebLLM과 Qwen2.5

글 다듬기는 [WebLLM](https://github.com/mlc-ai/web-llm) 0.2.89로 Qwen2.5 0.5B 또는 1.5B Instruct를 WebGPU에서 돌린다. 모드는 맞춤법·문장 다듬기, 공손하게, 짧게, 친근하게, 영어로 번역, 한국어로 번역, 3줄 요약 일곱 가지다. 모드마다 짧은 한국어 시스템 프롬프트를 따로 두고, 사용자 글은 `<글>` 태그로 감싸 지시문과 구분했다. 작은 모델은 글 속 질문에 대답해 버리는 일이 잦아서, 어디까지가 다듬을 글인지 분명하게 해 주는 편이 낫다.

이 도구는 먼저 만든 [브라우저 로컬 LLM](/tools/local-llm/)과 같은 WebLLM 버전, 같은 모델 ID를 쓴다. 같은 사이트(출처)에서 같은 URL로 모델을 받기 때문에 Cache Storage를 함께 쓰고, 한쪽에서 받은 모델은 다른 쪽에서 다시 받지 않는다. 모델 선택, WebGPU 확인, 진행률 표시는 공용 모듈로 따로 뺐다.

## 음성 받아쓰기: Transformers.js와 Whisper

받아쓰기는 [Transformers.js](https://github.com/huggingface/transformers.js) 4.3.2의 `automatic-speech-recognition` 파이프라인으로 OpenAI Whisper의 ONNX 변환본(tiny, base, small)을 실행한다. 오디오 파일이나 영상 파일을 넣거나 마이크로 바로 녹음할 수 있다.

흐름은 이렇다.

1. 파일이나 MediaRecorder로 녹음한 데이터를 `AudioContext.decodeAudioData`로 디코딩한다. 컨텍스트를 16kHz로 만들어 두면 디코딩하면서 리샘플링까지 된다. 채널은 평균을 내 모노로 합친다.
2. 16kHz 모노 Float32Array를 Web Worker로 넘긴다. 모델은 워커 안에서만 돈다.
3. Whisper는 한 번에 30초까지 듣기 때문에 30초 단위로 앞뒤 5초씩 겹치게 잘라 처리하고, 겹친 부분을 맞춰 하나로 잇는다.
4. 문장 조각별 타임스탬프를 받아 화면에 보여 주고, .txt와 .srt로 저장할 수 있게 했다.

WebGPU가 있으면 GPU로(인코더 fp32, 디코더 4비트), 없거나 WebGPU로 모델을 열지 못하면 WASM(CPU)으로(8비트) 돌린다. 장치에 따라 받는 파일이 달라서 모델 목록에 장치별 다운로드 크기를 미리 보여 준다. base 기준으로 WebGPU용은 약 210MB, WASM용은 약 80MB다.

## 이미지 배경 지우기: 라이선스부터 골랐다

배경 지우기에서 가장 많이 알려진 모델은 `briaai/RMBG-1.4`인데 비상업 라이선스다. 그래서 Apache 2.0으로 공개된 MODNet(`Xenova/modnet`)과 ormbg(`onnx-community/ormbg-ONNX`)를 넣었다. 둘 다 Transformers.js의 `background-removal` 파이프라인으로 돌아가고, 모델이 낸 전경 마스크를 원본 이미지의 알파 채널로 넣어 투명 PNG를 만든다.

결과는 배경을 투명, 단색, 다른 이미지 중에서 골라 합성할 수 있고, 슬라이더로 원본과 겹쳐 비교할 수 있다. 두 모델 모두 사람 사진에 맞춰진 모델이라 물건이나 동물 사진은 결과가 좋지 않을 수 있다는 점을 페이지에 적어 두었다.

## 모델 캐시와 삭제

모델 파일은 크기가 수십 MB에서 수백 MB라 매번 받을 수는 없다. 두 라이브러리 모두 브라우저의 Cache Storage에 저장한다. WebLLM은 `webllm/model` 같은 이름의 캐시를, Transformers.js는 `transformers-cache`를 쓴다. 각 페이지에 **모델 캐시 삭제** 버튼을 두었다. 글 다듬기는 모델 하나씩 지우고, 받아쓰기와 배경 지우기는 `transformers-cache`를 통째로 지운다. 두 도구가 같은 캐시를 쓰기 때문에 한쪽에서 지우면 다른 쪽 모델도 함께 지워진다는 점은 확인 창과 본문에 적었다.

## 한계

- 글 다듬기는 WebGPU가 꼭 있어야 한다. 받아쓰기와 배경 지우기는 WASM으로도 돌지만 느리다.
- 이 블로그는 GitHub Pages라 COOP/COEP 헤더를 걸 수 없다. 그래서 WASM 백엔드는 멀티스레드 없이 단일 스레드로 돈다.
- 0.5B·1.5B 언어 모델과 Whisper tiny·base는 작은 모델이다. 교정 결과가 원문 뜻을 바꾸거나 받아쓰기가 틀리는 일이 있어서 결과를 꼭 검토해야 한다.
- 처음 쓸 때는 모델을 내려받는 시간이 든다.

세 도구 모두 [Tools](/tools/) 페이지의 브라우저 AI 항목에서 열 수 있다.
