---
title: 사진 위치정보(EXIF) 확인·제거
subtitle: 사진에 GPS 좌표와 촬영 정보가 남아 있는지 확인하고, 업로드 없이 지웁니다
summary: 사진 속 GPS·카메라 정보를 보고 지웁니다. JPEG는 화질 손실 없이 제거 가능.
description: 사진 파일에 숨어 있는 GPS 위치, 촬영 날짜, 기기 정보(EXIF)를 브라우저에서 바로 확인하고 제거합니다. JPEG는 재압축 없이 무손실로 지울 수 있고 파일은 서버로 가지 않습니다.
category: file
order: 20
featured_image: 'https://picsum.photos/seed/tools-exif/1600/900'
scripts:
  - /js/tools/exif.js
---

<link rel="stylesheet" href="/css/tools/file-tools.css">

<div class="tool-app" id="exif-app">
<p class="ft-privacy"><strong>사진은 업로드되지 않습니다.</strong> 메타데이터를 읽고 지우는 작업은 모두 이 브라우저 안에서 일어나고, 이 도구의 코드는 사진을 어떤 서버로도 보내지 않습니다.</p>
<div class="ft-drop" id="exif-drop">
<p><strong>사진을 여기로 끌어다 놓거나</strong> 붙여넣기(Ctrl/⌘+V) 하세요.</p>
<p><button type="button" class="tool-btn" id="exif-pick">사진 선택</button></p>
<p class="tool-muted">JPEG, PNG, WebP의 메타데이터를 읽습니다. HEIC는 아래 안내를 참고하세요.</p>
<input type="file" id="exif-input" class="ft-hidden-input" accept="image/*,.heic,.heif">
</div>
<div id="exif-result" aria-live="polite"></div>
<div id="exif-actions" hidden>
<h3>메타데이터 제거</h3>
<div class="tool-row" id="exif-lossless-row">
<button type="button" class="tool-btn" id="exif-lossless">무손실로 제거</button>
<span class="tool-muted" id="exif-lossless-note"></span>
</div>
<div class="tool-row">
<button type="button" class="tool-btn tool-btn--ghost" id="exif-reencode">다시 인코딩해서 제거</button>
<label class="ft-check" for="exif-quality">품질 <input type="range" id="exif-quality" min="50" max="100" value="92"> <span id="exif-quality-value">92</span></label>
</div>
<p class="tool-muted" id="exif-reencode-note">픽셀만 새로 그려 저장하므로 모든 메타데이터가 확실히 빠지지만, JPEG·WebP는 한 번 더 압축되면서 화질이 조금 떨어지고 ICC 색상 프로파일도 빠집니다.</p>
<div id="exif-output" aria-live="polite"></div>
</div>
</div>

## 사용법

1. 사진을 선택하거나 끌어다 놓으면 들어 있는 메타데이터 종류와 주요 항목(기기, 촬영 시각, 렌즈, GPS 좌표 등)을 보여 줍니다.
2. GPS 좌표가 있으면 경고가 뜹니다. 그 사진을 그대로 올리면 찍은 장소가 함께 공개될 수 있습니다.
3. **무손실로 제거**(JPEG, PNG) 또는 **다시 인코딩해서 제거**를 누르고, 결과 파일을 받습니다. 결과 파일을 다시 검사해서 무엇이 남았는지도 보여 줍니다.

## 동작 방식

JPEG 파일은 `FFD8`로 시작해서 여러 개의 세그먼트가 이어진 구조입니다. EXIF는 `APP1` 세그먼트에 TIFF 형식으로 들어 있고, 그 안의 IFD0(기본 정보), Exif IFD(촬영 정보), GPS IFD(위치)를 따라가며 태그를 읽습니다. 이 파서는 이 페이지에 직접 작성한 작은 코드이고 외부 라이브러리를 쓰지 않습니다. PNG의 `eXIf` 청크와 WebP의 `EXIF` 청크도 같은 방식으로 읽습니다.

**무손실 제거**는 이미지 데이터는 한 바이트도 건드리지 않고 메타데이터 세그먼트만 빼고 다시 이어 붙입니다.

- JPEG: `APP1`(EXIF·XMP), `APP13`(IPTC/Photoshop), `COM`(주석), `APP2`의 MPF(보조 이미지 목록)를 지우고, 기본 이미지 뒤에 붙어 있는 보조 이미지(일부 휴대폰의 HDR 게인맵 등)도 잘라냅니다. 색상 프로파일(ICC)은 남깁니다.
- 회전 정보: 세로로 찍은 사진은 EXIF의 Orientation 값으로 돌려서 보여 주기 때문에, 이것까지 지우면 사진이 옆으로 누워 보입니다. 그래서 Orientation이 1이 아니면 **회전 정보 하나만 담은 아주 작은 EXIF를 새로 넣습니다.** 위치나 기기 정보는 들어가지 않습니다.
- PNG: `eXIf`, `tEXt`, `zTXt`, `iTXt`, `tIME` 청크를 지웁니다.

**다시 인코딩해서 제거**는 사진을 `createImageBitmap()`으로 디코딩(회전 반영)하고 `<canvas>`에 그린 뒤 같은 포맷으로 다시 저장합니다. canvas에서 나온 파일에는 메타데이터가 아예 없습니다.

## 주의사항

- **HEIC(아이폰 기본 포맷)**: 대부분의 브라우저는 HEIC를 열지 못하고, 이 도구도 HEIC 안의 메타데이터는 읽지 못합니다. Safari처럼 HEIC를 열 수 있는 브라우저에서는 다시 인코딩해서 JPEG로 저장하는 방법은 쓸 수 있습니다. 아이폰에서는 사진 앱의 공유 화면 위쪽 '옵션'에서 위치 정보를 끄고 공유하는 방법도 있습니다.
- 메타데이터를 지운다고 사진 내용 자체에 담긴 정보(간판, 창밖 풍경 등)까지 사라지지는 않습니다.
- 많은 SNS와 메신저가 업로드할 때 EXIF를 지우지만, 원본 파일 전송, 이메일 첨부, 클라우드 공유 링크, 일부 커뮤니티 게시판은 그대로 남기는 경우가 있습니다.
- 카메라 제조사 전용 영역(MakerNote)은 해석하지 않고, APP1과 함께 통째로 지웁니다.

## 자주 묻는 질문

**무손실과 다시 인코딩 중 무엇을 써야 하나요?**
JPEG라면 무손실을 먼저 권합니다. 화질과 용량이 그대로이고 색상 프로파일도 유지됩니다. 파일 구조가 특이해서 무손실 제거가 실패하거나, WebP처럼 무손실 제거를 지원하지 않는 포맷이면 다시 인코딩을 쓰세요.

**GPS 정보가 안 보이면 안전한가요?**
이 도구가 읽는 EXIF GPS 태그에는 좌표가 없다는 뜻입니다. XMP 같은 다른 블록에 위치가 들어 있을 수도 있는데, 이 도구는 XMP 내용을 해석하지 않고 존재 여부만 표시합니다. 무손실 제거는 XMP도 함께 지웁니다.

**지운 파일이 원본과 같은 사진인가요?**
무손실 제거는 이미지 데이터를 그대로 복사하므로 픽셀이 원본과 똑같습니다. 파일 크기는 지운 메타데이터만큼 줄어듭니다.
