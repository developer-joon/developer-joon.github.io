---
title: 음성 받아쓰기
subtitle: Whisper로 녹음·영상 속 말을 글로, 파일은 업로드하지 않는다
summary: 브라우저 안에서 Whisper를 돌려 음성을 텍스트와 SRT 자막으로 만든다
description: 오디오·영상 파일이나 마이크 녹음을 브라우저 안의 Whisper 모델(Transformers.js)로 받아써 타임스탬프가 붙은 텍스트와 SRT 자막으로 저장하는 도구. 파일은 서버로 업로드하지 않고 기기에서만 처리한다.
category: ai
order: 30
featured_image: 'https://picsum.photos/seed/tools-transcribe/1600/900'
scripts:
  - /js/tools/transcribe.js
---

<link rel="stylesheet" href="/css/tools/ai-tools.css">

<div class="tool-app">
<p id="tr-status" class="ai-status">WebGPU 지원 여부를 확인하는 중…</p>
<label>1. 모델 고르기 (처음 한 번 내려받음)</label>
<div id="tr-models" class="ai-models"></div>
<label for="tr-language">2. 언어</label>
<select id="tr-language">
<option value="korean" selected>한국어</option>
<option value="">자동 감지</option>
<option value="english">영어</option>
<option value="japanese">일본어</option>
<option value="chinese">중국어</option>
</select>
<label for="tr-file">3. 오디오 넣기</label>
<div class="tool-row">
<input type="file" id="tr-file" accept="audio/*,video/*">
<button type="button" id="tr-record" class="tool-btn tool-btn--ghost">마이크로 녹음</button>
<span id="tr-record-time" class="tool-muted"></span>
</div>
<p id="tr-audio-info" class="tool-muted"></p>
<div class="tool-row">
<button type="button" id="tr-run" class="tool-btn" disabled>받아쓰기 시작</button>
<button type="button" id="tr-stop" class="tool-btn tool-btn--ghost" disabled>중지</button>
</div>
<progress id="tr-progress" class="ai-progress" max="100" value="0" hidden></progress>
<p id="tr-progress-text" class="tool-muted ai-progress-text"></p>
<div id="tr-output" class="ai-text-output tr-output" aria-live="polite"></div>
<div class="tool-row">
<button type="button" id="tr-copy" class="tool-btn tool-btn--ghost" disabled>복사</button>
<button type="button" id="tr-txt" class="tool-btn tool-btn--ghost" disabled>.txt 저장</button>
<button type="button" id="tr-srt" class="tool-btn tool-btn--ghost" disabled>.srt 저장</button>
<button type="button" id="tr-clear-cache" class="tool-btn tool-btn--ghost">모델 캐시 삭제</button>
</div>
<p id="tr-storage" class="tool-muted"></p>
<p id="tr-error" class="tool-error" hidden></p>
</div>

## 사용법

1. 모델을 고른다. 모델마다 내려받을 크기가 표시된다. WebGPU를 쓸 수 있으면 GPU용 파일을, 아니면 CPU(WASM)용 파일을 받으므로 크기가 다르다.
2. 언어를 고른다. 기본값은 한국어다. 언어를 정해 주면 자동 감지보다 결과가 안정적이다.
3. 오디오나 영상 파일을 고르거나 **마이크로 녹음**을 눌러 녹음한다. 녹음을 끝내면 바로 길이가 표시된다.
4. **받아쓰기 시작**을 누른다. 처음에는 모델을 내려받고, 그다음 받아쓰기를 시작한다. 인식된 글은 처리되는 대로 화면에 나타나고, 끝나면 `[00:00:01 → 00:00:05]` 형식의 타임스탬프가 붙은 결과로 바뀐다.
5. **.txt 저장**은 타임스탬프가 붙은 텍스트를, **.srt 저장**은 동영상 플레이어나 편집 프로그램에서 쓸 수 있는 SRT 자막 파일을 내려받는다.

## 동작 방식

- [Transformers.js](https://github.com/huggingface/transformers.js) 4.3.2를 jsDelivr에서 고정 버전으로 불러와 `automatic-speech-recognition` 파이프라인으로 OpenAI Whisper 모델(ONNX 변환본)을 실행한다. 모델 실행은 Web Worker 안에서 하므로 처리 중에도 페이지가 멈추지 않는다.
- **오디오는 업로드하지 않는다.** 파일과 녹음은 브라우저의 Web Audio API(`AudioContext.decodeAudioData`)로 16kHz 모노 PCM으로 바꾼 뒤 워커로 넘기고, 워커 안에서만 처리한다. 네트워크는 라이브러리와 모델 파일을 받을 때만 쓴다.
- **WebGPU / WASM**: WebGPU를 쓸 수 있으면 GPU로 돌리고(인코더 fp32, 디코더 4비트), 없거나 WebGPU로 모델을 열지 못하면 ONNX Runtime의 WASM(CPU) 백엔드로 돌린다(인코더·디코더 8비트). 이 사이트는 GitHub Pages라 교차 출처 격리(COOP/COEP) 헤더를 걸 수 없어서 WASM은 단일 스레드로 동작한다.
- **긴 오디오**: Whisper는 한 번에 30초까지 듣는다. 그래서 30초 단위로 자르되 앞뒤 5초씩 겹치게 잘라 처리하고(`chunk_length_s: 30`, `stride_length_s: 5`), 겹친 부분을 맞춰 하나의 결과로 잇는다. 타임스탬프는 `return_timestamps: true`로 문장 조각 단위로 받는다.
- **모델 캐시**: 받은 모델 파일과 ONNX Runtime WASM 파일은 브라우저 Cache Storage의 `transformers-cache`에 저장된다. 다음부터는 다시 받지 않고 캐시에서 읽는다.

## 요구 사양

- **브라우저**: 최신 Chrome, Edge 권장. WebGPU가 없어도 WASM으로 동작하지만 훨씬 느리다. Safari와 Firefox는 버전에 따라 WebGPU 지원 여부가 다르다.
- **메모리**: 오디오 1분은 16kHz 모노 기준 약 3.8MB의 메모리를 쓴다(1시간이면 약 230MB). 여기에 모델 크기만큼이 더 든다. Whisper small은 메모리가 적은 기기에서 실패할 수 있다.
- **저장 공간**: 아래 표의 모델 크기에 ONNX Runtime WASM 파일 약 27MB가 더해진다.
- **녹음**: 마이크 권한이 필요하다. 녹음도 이 기기 안에서만 처리한다.

## 모델과 라이선스

| 모델 | WebGPU용 다운로드 | WASM용 다운로드 | 저장소 |
|---|---|---|---|
| Whisper tiny | 약 125MB | 약 45MB | `onnx-community/whisper-tiny` |
| Whisper base | 약 210MB | 약 80MB | `onnx-community/whisper-base` |
| Whisper small | 약 590MB | 약 250MB | `onnx-community/whisper-small` |

크기는 Hugging Face 저장소의 인코더·디코더 ONNX 파일 크기를 더한 값(반올림)에 토크나이저 등 약 3MB를 더한 것이다. 원본은 OpenAI의 Whisper이며 Hugging Face의 `openai/whisper-*` 모델 카드 기준 라이선스는 Apache 2.0이다.

## 저장 공간 삭제 방법

- 도구 아래의 **모델 캐시 삭제** 버튼을 누르면 Cache Storage의 `transformers-cache`를 통째로 지운다. 이 캐시는 같은 사이트의 [이미지 배경 지우기](/tools/remove-bg/)와 함께 쓰므로, 거기서 받은 모델도 같이 지워진다.
- 직접 지우려면 Chrome 개발자 도구(F12) → **Application** → **Cache storage** → `transformers-cache`를 지운다. 사이트 데이터 전체를 지우려면 주소창 왼쪽 아이콘 → 사이트 설정 → **데이터 삭제**를 쓴다.

## 한계

- tiny·base는 한국어 정확도가 높지 않다. 고유명사, 전문 용어, 빠른 말, 여러 사람이 겹쳐 말하는 부분은 자주 틀린다. 결과는 반드시 검토한다.
- 말이 없는 구간이나 음악에서 Whisper가 있지도 않은 문장을 만들어 내는 경우가 있다(환각).
- 화자 구분은 하지 않는다. 타임스탬프는 문장 조각 단위이고 단어 단위가 아니다.
- 브라우저가 디코딩할 수 없는 형식(일부 코덱의 영상 등)은 읽지 못한다. 그럴 때는 mp3, m4a, wav로 바꿔서 넣는다.
- WASM으로 돌리면 오디오 길이보다 처리 시간이 더 걸릴 수 있다.

## 자주 묻는 질문

**Q. 회의 녹음처럼 민감한 파일을 넣어도 되나요?**
파일은 서버로 업로드되지 않는다. 오디오를 읽고 받아쓰는 과정이 모두 이 브라우저 안에서 일어난다. 브라우저 개발자 도구의 Network 탭으로 받아쓰기 중에 오디오를 보내는 요청이 없는 것을 확인할 수 있다.

**Q. 어떤 모델을 골라야 하나요?**
처음에는 base로 시작하고, 결과가 아쉬우면 small을 써 본다. small은 한국어가 가장 낫지만 내려받는 양이 크고 느리다. tiny는 빠르게 대략적인 내용을 볼 때 쓴다.

**Q. 처리 도중에 멈추고 싶어요.**
**중지**를 누르면 작업 중인 워커를 종료한다. 다시 시작하면 모델을 캐시에서 다시 불러오므로 새로 내려받지는 않는다.

**Q. 영어 음성을 한국어로 번역해 주나요?**
아니다. 이 도구는 말한 언어 그대로 받아쓴다. 번역이 필요하면 받아쓴 결과를 [AI 글 다듬기](/tools/ai-writer/)의 번역 모드에 넣으면 된다.
