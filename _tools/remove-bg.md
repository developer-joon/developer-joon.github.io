---
title: 이미지 배경 지우기
subtitle: 사진 배경을 브라우저 안에서 지우고 투명 PNG로 저장
summary: 배경 제거 모델을 브라우저에서 돌려 투명 PNG를 만든다. 사진은 업로드하지 않는다
description: 인물 사진의 배경을 브라우저 안의 배경 제거 모델(MODNet, ormbg)로 지우고 투명 PNG로 저장하는 도구. 단색이나 다른 이미지로 배경을 바꿀 수 있고, 사진은 서버로 업로드하지 않는다.
category: ai
order: 40
featured_image: 'https://picsum.photos/seed/tools-remove-bg/1600/900'
scripts:
  - /js/tools/remove-bg.js
---

<link rel="stylesheet" href="/css/tools/ai-tools.css">

<div class="tool-app">
<p id="rb-status" class="ai-status">WebGPU 지원 여부를 확인하는 중…</p>
<label>1. 모델 고르기 (처음 한 번 내려받음)</label>
<div id="rb-models" class="ai-models"></div>
<label for="rb-file">2. 이미지 고르기</label>
<input type="file" id="rb-file" accept="image/*">
<p id="rb-image-info" class="tool-muted"></p>
<div class="tool-row">
<button type="button" id="rb-run" class="tool-btn" disabled>배경 지우기</button>
</div>
<progress id="rb-progress" class="ai-progress" max="100" value="0" hidden></progress>
<p id="rb-progress-text" class="tool-muted ai-progress-text"></p>
<div id="rb-compare" class="rb-compare" hidden>
<img id="rb-before" alt="원본 이미지">
<canvas id="rb-after" aria-label="배경을 지운 결과"></canvas>
</div>
<input type="range" id="rb-slider" class="rb-slider" min="0" max="100" value="50" hidden aria-label="왼쪽 결과, 오른쪽 원본 비교 위치">
<label for="rb-bg-mode">3. 배경</label>
<div class="tool-row">
<select id="rb-bg-mode">
<option value="transparent" selected>투명</option>
<option value="color">단색</option>
<option value="image">다른 이미지</option>
</select>
<input type="color" id="rb-bg-color" value="#ffffff" aria-label="배경 색" hidden>
<input type="file" id="rb-bg-image" accept="image/*" aria-label="배경으로 쓸 이미지" hidden>
</div>
<div class="tool-row">
<button type="button" id="rb-download" class="tool-btn" disabled>PNG 저장</button>
<button type="button" id="rb-clear-cache" class="tool-btn tool-btn--ghost">모델 캐시 삭제</button>
</div>
<p id="rb-storage" class="tool-muted"></p>
<p id="rb-error" class="tool-error" hidden></p>
</div>

## 사용법

1. 모델을 고른다. 모델마다 내려받을 크기가 표시된다.
2. 이미지를 고르고 **배경 지우기**를 누른다. 처음에는 모델을 내려받은 뒤 처리한다.
3. 결과가 나오면 슬라이더를 움직여 원본과 비교한다. 슬라이더 왼쪽이 결과, 오른쪽이 원본이다. 지워진 부분은 체크무늬로 보인다.
4. 배경을 **투명**, **단색**, **다른 이미지** 중에서 고른다. 다른 이미지를 고르면 결과 크기에 맞게 가운데를 기준으로 채운다.
5. **PNG 저장**을 누르면 지금 보이는 결과를 PNG로 내려받는다. 투명을 고르면 배경이 투명한 PNG가 된다.

## 동작 방식

- [Transformers.js](https://github.com/huggingface/transformers.js) 4.3.2의 `background-removal` 파이프라인으로 배경 제거 모델을 실행한다. 모델은 사진에서 전경(사람)일 확률을 픽셀마다 계산한 마스크를 내고, 이 마스크를 원본 이미지의 알파 채널로 넣어 배경을 투명하게 만든다.
- **사진은 업로드하지 않는다.** 이미지는 Web Worker로 넘겨 그 안에서만 처리하고, 결과 픽셀을 다시 받아 캔버스에 그린다. 네트워크는 라이브러리와 모델 파일을 받을 때만 쓴다.
- **WebGPU / WASM**: WebGPU를 쓸 수 있으면 GPU로, 없거나 WebGPU로 모델을 열지 못하면 ONNX Runtime의 WASM(CPU) 백엔드로 돌린다. GitHub Pages에서는 교차 출처 격리 헤더를 걸 수 없어 WASM은 단일 스레드로 동작한다.
- 긴 변이 4096px를 넘는 이미지는 메모리를 아끼려고 4096px로 줄여서 처리한다. 결과 PNG도 줄인 크기로 저장된다.
- **모델 캐시**: 받은 모델과 ONNX Runtime WASM 파일은 브라우저 Cache Storage의 `transformers-cache`에 저장되어 다음부터는 다시 받지 않는다.

## 요구 사양

- **브라우저**: 최신 Chrome, Edge 권장. WebGPU가 없어도 WASM으로 동작한다. 워커 안에서 이미지를 읽으려고 `OffscreenCanvas`를 쓰므로 이를 지원하지 않는 오래된 브라우저에서는 동작하지 않는다.
- **저장 공간**: 아래 표의 모델 크기에 ONNX Runtime WASM 파일 약 27MB가 더해진다.
- **메모리**: 큰 사진일수록 많이 쓴다. 실패하면 사진을 줄이거나 MODNet을 고른다.

## 모델과 라이선스

| 모델 | WebGPU용 다운로드 | WASM용 다운로드 | 라이선스 | 저장소 |
|---|---|---|---|---|
| MODNet | 약 26MB | 약 26MB | Apache 2.0 | `Xenova/modnet` |
| ormbg | 약 176MB | 약 44MB | Apache 2.0 | `onnx-community/ormbg-ONNX` |

- **MODNet**은 인물 사진(포트레이트)의 배경을 분리하도록 만든 모델이다. 파일이 작고 빠르다.
- **ormbg**(Open Remove Background)는 원저자(`schirrmacher/ormbg`) 설명상 사람이 있는 이미지에 맞춰 학습한 모델이다. WASM에서는 8비트로 양자화한 파일을 받는다.
- 많이 쓰이는 `briaai/RMBG-1.4`는 비상업 라이선스라 넣지 않았다. 여기 넣은 두 모델은 모두 Apache 2.0으로 공개되어 있다. 사진 자체의 저작권과 초상권은 따로 확인해야 한다.

## 저장 공간 삭제 방법

- 도구 아래의 **모델 캐시 삭제** 버튼을 누르면 Cache Storage의 `transformers-cache`를 통째로 지운다. 이 캐시는 같은 사이트의 [음성 받아쓰기](/tools/transcribe/)와 함께 쓰므로, 거기서 받은 Whisper 모델도 같이 지워진다.
- 직접 지우려면 Chrome 개발자 도구(F12) → **Application** → **Cache storage** → `transformers-cache`를 지운다. 사이트 데이터 전체를 지우려면 주소창 왼쪽 아이콘 → 사이트 설정 → **데이터 삭제**를 쓴다.

## 한계

- 두 모델 모두 사람에 맞춰져 있다. 물건, 음식, 동물, 풍경 사진은 배경이 덜 지워지거나 피사체가 함께 지워질 수 있다.
- 머리카락, 털, 반투명한 물체, 배경과 색이 비슷한 경계는 깔끔하지 않을 수 있다. 손으로 마스크를 고치는 기능은 없다.
- 결과는 원본 픽셀에 마스크만 씌운 것이라 가장자리에 원래 배경색이 조금 남을 수 있다.
- 한 번에 이미지 한 장씩 처리한다.

## 자주 묻는 질문

**Q. 사진이 서버로 올라가나요?**
아니다. 이미지를 고르면 이 브라우저 안의 워커에서 모델이 처리하고, 결과도 브라우저 안에서 만든다. 브라우저 개발자 도구의 Network 탭으로 처리 중에 이미지를 보내는 요청이 없는 것을 확인할 수 있다.

**Q. 어떤 모델이 더 나은가요?**
먼저 MODNet으로 해 보고, 경계가 아쉬우면 ormbg로 바꿔 본다. 사진마다 결과가 달라서 어느 쪽이 항상 낫다고 말하기는 어렵다.

**Q. 저장한 PNG 배경이 흰색으로 보여요.**
투명 PNG를 투명을 표시하지 않는 뷰어로 열면 흰색이나 검은색으로 보인다. 배경 옵션이 **투명**인 상태로 저장했다면 실제 파일은 투명하다.

**Q. 저장되는 이미지 크기는요?**
원본 크기 그대로다. 긴 변이 4096px를 넘으면 4096px로 줄여서 처리하고 그 크기로 저장한다.
