---
title: 이미지 압축·변환
subtitle: 업로드 없이 브라우저 안에서 사진 용량 줄이기, 크기 조절, JPG·PNG·WebP 변환
summary: 여러 장을 한 번에 압축하고 크기·포맷을 바꿉니다. 파일은 서버로 가지 않습니다.
description: 사진을 서버에 올리지 않고 브라우저에서 바로 압축하고 크기를 줄이고 JPG, PNG, WebP, AVIF로 변환합니다. 여러 장을 한 번에 처리하고 ZIP으로 받을 수 있습니다.
category: file
order: 10
featured_image: 'https://picsum.photos/seed/tools-image/1600/900'
scripts:
  - /js/tools/image.js
---

<link rel="stylesheet" href="/css/tools/file-tools.css">

<div class="tool-app" id="image-app">
<p class="ft-privacy"><strong>파일은 업로드되지 않습니다.</strong> 압축과 변환은 모두 이 브라우저 안에서 일어나고, 이 도구의 코드는 이미지를 어떤 서버로도 보내지 않습니다. 페이지를 연 뒤 인터넷을 끊어도 그대로 동작합니다.</p>
<div class="ft-drop" id="image-drop">
<p><strong>이미지를 여기로 끌어다 놓거나</strong> 붙여넣기(Ctrl/⌘+V) 하세요.</p>
<p><button type="button" class="tool-btn" id="image-pick">이미지 선택</button></p>
<p class="tool-muted">JPG, PNG, WebP, GIF(첫 프레임), AVIF 등 브라우저가 열 수 있는 이미지. 여러 장 가능.</p>
<input type="file" id="image-input" class="ft-hidden-input" accept="image/*" multiple>
</div>
<div class="ft-options">
<div><label for="image-format">출력 포맷</label><select id="image-format"><option value="image/jpeg">JPG</option><option value="image/png">PNG</option><option value="image/webp">WebP</option><option value="image/avif">AVIF</option></select></div>
<div><label for="image-quality">품질 <span id="image-quality-value">80</span></label><input type="range" id="image-quality" min="10" max="100" step="1" value="80"></div>
<div><label for="image-max-w">최대 가로(px)</label><input type="number" id="image-max-w" min="1" placeholder="제한 없음"></div>
<div><label for="image-max-h">최대 세로(px)</label><input type="number" id="image-max-h" min="1" placeholder="제한 없음"></div>
</div>
<p class="tool-muted" id="image-format-note"></p>
<div class="tool-row">
<button type="button" class="tool-btn" id="image-run" disabled>변환하기</button>
<button type="button" class="tool-btn tool-btn--ghost" id="image-zip" disabled>모두 ZIP으로 받기</button>
<button type="button" class="tool-btn tool-btn--ghost" id="image-clear" disabled>목록 비우기</button>
</div>
<p class="tool-muted" id="image-status" aria-live="polite"></p>
<ul class="ft-list" id="image-list"></ul>
</div>

## 사용법

1. 이미지를 선택하거나 끌어다 놓습니다. 클립보드에 복사한 스크린샷은 페이지에서 붙여넣기만 하면 추가됩니다.
2. 출력 포맷과 품질을 고릅니다. 크기를 줄이려면 최대 가로/세로를 입력합니다. 둘 다 입력하면 비율을 유지한 채 둘 중 더 많이 줄여야 하는 쪽에 맞춥니다.
3. **변환하기**를 누르면 한 장씩 차례로 처리하고, 원본 대비 용량이 얼마나 줄었는지 보여 줍니다.
4. 결과를 한 장씩 받거나 **모두 ZIP으로 받기**로 한 번에 받습니다.

## 동작 방식

브라우저의 `createImageBitmap()`으로 이미지를 디코딩하고, `<canvas>`에 원하는 크기로 그린 뒤 `canvas.toBlob()`으로 선택한 포맷과 품질로 다시 인코딩합니다. 스마트폰 사진에 들어 있는 EXIF 회전 정보(Orientation)는 디코딩 단계에서 `imageOrientation: 'from-image'` 옵션으로 반영하므로, 결과물이 옆으로 눕지 않습니다.

ZIP 파일은 이 페이지의 스크립트가 직접 만듭니다. 이미지는 이미 압축된 데이터라 다시 압축해도 거의 줄지 않기 때문에, 압축 없이 묶기만 하는 방식(store)으로 빠르게 만듭니다.

AVIF와 WebP 인코딩은 브라우저마다 지원 여부가 다릅니다. 페이지를 열 때 브라우저가 실제로 그 포맷을 만들 수 있는지 확인하고, 못 만드는 포맷은 선택지에서 비활성화합니다.

## 주의사항

- canvas로 다시 인코딩하면 **EXIF, GPS 같은 메타데이터와 ICC 색상 프로파일이 빠집니다.** 위치 정보를 지우는 효과는 있지만, 넓은 색역(Display P3 등)으로 찍은 사진은 색이 조금 달라 보일 수 있습니다.
- JPG는 투명도를 지원하지 않아서 투명한 부분은 흰색으로 채웁니다.
- 원본보다 커지는 경우도 있습니다. 이미 잘 압축된 JPG를 높은 품질로 다시 저장하거나, 사진을 PNG로 바꾸면 흔히 커집니다. 결과 목록에 커진 경우를 따로 표시합니다.
- 애니메이션 GIF는 첫 프레임만 변환합니다. HEIC는 대부분의 브라우저가 열지 못합니다(Safari 제외).
- 아주 큰 이미지는 메모리를 많이 씁니다. 그래서 여러 장이어도 동시에 처리하지 않고 한 장씩 처리합니다.

## 자주 묻는 질문

**정말 서버로 안 올라가나요?**
이 도구의 스크립트에는 이미지를 네트워크로 보내는 코드가 없습니다. 개발자 도구의 Network 탭을 열어 두고 변환해 보거나, 페이지를 연 뒤 인터넷 연결을 끊고 써 보면 확인할 수 있습니다. 사이트 공통으로 들어간 방문 통계·광고 스크립트는 페이지 방문 정보를 수집하지만, 이 도구는 그 스크립트에 파일 내용을 넘기지 않습니다.

**품질은 얼마로 하면 되나요?**
JPG와 WebP는 75~85 정도면 눈으로 차이를 느끼기 어려운 경우가 많습니다. 결과 미리보기를 확인하고 필요하면 품질을 바꿔 다시 변환하세요. PNG는 무손실 포맷이라 품질 값이 적용되지 않습니다.

**크기를 키울 수도 있나요?**
아니요. 최대 가로/세로는 줄이는 용도로만 쓰고, 원본보다 작은 값이 아니면 원래 크기를 유지합니다.
