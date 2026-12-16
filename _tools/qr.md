---
title: QR 코드 생성기
subtitle: URL, 와이파이, 연락처, 이메일, 전화 QR을 만들고 PNG·SVG로 받습니다
summary: URL·Wi-Fi·연락처(vCard)·이메일·전화 QR 생성, PNG·SVG 저장, 이미지 속 QR 읽기.
description: URL, 텍스트, 와이파이 접속, 연락처(vCard), 이메일, 전화번호 QR 코드를 브라우저에서 바로 만들고 PNG나 SVG로 저장합니다. 오류 정정 수준, 크기, 색을 고를 수 있고 입력값은 서버로 가지 않습니다.
category: file
order: 40
featured_image: 'https://picsum.photos/seed/tools-qr/1600/900'
scripts:
  - /js/tools/qr.js
---

<link rel="stylesheet" href="/css/tools/file-tools.css">

<div class="tool-app" id="qr-app">
<p class="ft-privacy"><strong>입력한 내용은 서버로 보내지 않습니다.</strong> 와이파이 비밀번호나 연락처도 이 브라우저 안에서만 QR 코드로 바뀝니다. QR 읽기에 쓰는 이미지도 업로드하지 않습니다.</p>
<div class="ft-tabs" role="tablist">
<button type="button" class="tool-btn" id="qr-tab-make" role="tab" aria-selected="true">QR 만들기</button>
<button type="button" class="tool-btn tool-btn--ghost" id="qr-tab-read" role="tab" aria-selected="false">QR 읽기</button>
</div>
<div class="ft-section" id="qr-make">
<label for="qr-type">종류</label>
<select id="qr-type"><option value="url">URL</option><option value="text">텍스트</option><option value="wifi">Wi-Fi</option><option value="vcard">연락처 (vCard)</option><option value="email">이메일</option><option value="tel">전화</option></select>
<div class="ft-section" data-type="url"><label for="qr-url">URL</label><input type="text" id="qr-url" inputmode="url" placeholder="https://www.breadlab.ai/"></div>
<div class="ft-section" data-type="text" hidden><label for="qr-text">텍스트</label><textarea id="qr-text" placeholder="QR에 넣을 내용"></textarea></div>
<div class="ft-section" data-type="wifi" hidden>
<div class="ft-options">
<div><label for="qr-wifi-ssid">네트워크 이름 (SSID)</label><input type="text" id="qr-wifi-ssid" autocomplete="off"></div>
<div><label for="qr-wifi-pass">비밀번호</label><input type="text" id="qr-wifi-pass" autocomplete="off"></div>
<div><label for="qr-wifi-auth">보안</label><select id="qr-wifi-auth"><option value="WPA">WPA/WPA2/WPA3</option><option value="WEP">WEP</option><option value="nopass">없음 (개방형)</option></select></div>
</div>
<label class="ft-check" for="qr-wifi-hidden"><input type="checkbox" id="qr-wifi-hidden"> 숨겨진 네트워크</label>
</div>
<div class="ft-section" data-type="vcard" hidden>
<div class="ft-options">
<div><label for="qr-vc-last">성</label><input type="text" id="qr-vc-last"></div>
<div><label for="qr-vc-first">이름</label><input type="text" id="qr-vc-first"></div>
<div><label for="qr-vc-phone">휴대전화</label><input type="text" id="qr-vc-phone" inputmode="tel"></div>
<div><label for="qr-vc-email">이메일</label><input type="text" id="qr-vc-email" inputmode="email"></div>
<div><label for="qr-vc-org">회사</label><input type="text" id="qr-vc-org"></div>
<div><label for="qr-vc-title">직함</label><input type="text" id="qr-vc-title"></div>
<div><label for="qr-vc-url">웹사이트</label><input type="text" id="qr-vc-url" inputmode="url"></div>
</div>
</div>
<div class="ft-section" data-type="email" hidden>
<label for="qr-mail-to">받는 주소</label><input type="text" id="qr-mail-to" inputmode="email">
<label for="qr-mail-subject">제목 (선택)</label><input type="text" id="qr-mail-subject">
<label for="qr-mail-body">본문 (선택)</label><textarea id="qr-mail-body"></textarea>
</div>
<div class="ft-section" data-type="tel" hidden><label for="qr-tel">전화번호</label><input type="text" id="qr-tel" inputmode="tel" placeholder="010-1234-5678"></div>
<div class="ft-options">
<div><label for="qr-ec">오류 정정</label><select id="qr-ec"><option value="L">L (약 7% 복구)</option><option value="M" selected>M (약 15%)</option><option value="Q">Q (약 25%)</option><option value="H">H (약 30%)</option></select></div>
<div><label for="qr-size">PNG 크기 (px)</label><input type="number" id="qr-size" min="64" max="4096" step="16" value="512"></div>
<div><label for="qr-fg">전경색</label><input type="color" id="qr-fg" value="#000000"></div>
<div><label for="qr-bg">배경색</label><input type="color" id="qr-bg" value="#ffffff"></div>
</div>
<p class="tool-muted" id="qr-info" aria-live="polite"></p>
<div class="ft-qr-preview"><canvas id="qr-canvas" width="256" height="256" aria-label="QR 코드 미리보기"></canvas></div>
<div class="tool-row">
<button type="button" class="tool-btn" id="qr-png" disabled>PNG 받기</button>
<button type="button" class="tool-btn tool-btn--ghost" id="qr-svg" disabled>SVG 받기</button>
</div>
</div>
<div class="ft-section" id="qr-read" hidden>
<p class="tool-muted" id="qr-read-support"></p>
<div class="ft-drop" id="qr-drop">
<p><strong>QR 코드가 찍힌 이미지를 끌어다 놓거나</strong> 붙여넣기 하세요.</p>
<p><button type="button" class="tool-btn" id="qr-pick">이미지 선택</button></p>
<input type="file" id="qr-input" class="ft-hidden-input" accept="image/*">
</div>
<div id="qr-read-result" aria-live="polite"></div>
</div>
</div>

## 사용법

1. 종류를 고르고 내용을 입력하면 아래에 QR 코드가 바로 그려집니다.
2. 오류 정정 수준, 크기, 색을 조정합니다.
3. **PNG 받기**는 지정한 크기의 이미지로, **SVG 받기**는 확대해도 깨지지 않는 벡터 파일로 저장합니다. 인쇄물에는 SVG가 좋습니다.
4. **QR 읽기** 탭에서는 이미지 속 QR 코드의 내용을 텍스트로 보여 줍니다.

## 각 종류에 들어가는 내용

- **URL**: 주소 그대로. `https://` 같은 스킴이 없으면 `https://`를 붙입니다.
- **Wi-Fi**: `WIFI:T:WPA;S:네트워크이름;P:비밀번호;;` 형식입니다. 이름이나 비밀번호에 `\ ; , : "`가 있으면 앞에 `\`를 붙여 이스케이프합니다. Android와 iPhone 기본 카메라 모두 이 형식을 읽어 바로 접속을 제안합니다.
- **연락처**: vCard 3.0 형식(`BEGIN:VCARD` … `END:VCARD`). 쉼표, 세미콜론, 줄바꿈은 규격대로 이스케이프합니다.
- **이메일**: `mailto:주소?subject=…&body=…`. 제목과 본문은 URL 인코딩합니다.
- **전화**: `tel:01012345678`. 숫자와 `+` 외의 문자는 뺍니다.

## 동작 방식

QR 코드 인코딩은 오픈소스 라이브러리 [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)(MIT 라이선스, 2.0.4)를 이 사이트에 함께 올려서 씁니다. 한글이 깨지지 않도록 문자열을 UTF-8 바이트로 바꿔서 넣고, 버전(크기)은 내용 길이에 맞춰 자동으로 고릅니다. 미리보기와 PNG는 `<canvas>`에 직접 그리고, SVG는 어두운 칸들을 하나의 `<path>`로 만들어 저장합니다. 가장자리에는 규격 권장대로 4칸의 여백(quiet zone)을 둡니다.

QR 읽기는 브라우저 내장 [BarcodeDetector API](https://developer.mozilla.org/en-US/docs/Web/API/BarcodeDetector)를 씁니다. 이 API는 Android의 Chrome 등 일부 Chromium 계열 브라우저에서만 동작하고, 지원하지 않는 브라우저에서는 읽기 탭에 안내가 표시됩니다.

## 주의사항

- 오류 정정 수준을 높이면 일부가 가려지거나 더러워져도 읽히지만, 같은 내용이라도 칸이 더 촘촘해집니다. 작은 크기로 인쇄할 때는 L이나 M이 낫습니다.
- 전경색이 배경색보다 밝으면(반전) 읽지 못하는 스캐너가 많습니다. 대비가 낮을 때도 마찬가지입니다. 이런 경우 경고를 표시합니다.
- Wi-Fi QR에는 비밀번호가 그대로 들어갑니다. QR 이미지를 가진 사람은 누구나 비밀번호를 알 수 있다는 점을 염두에 두세요.
- QR 읽기 결과는 텍스트로만 보여 주고 링크를 자동으로 열지 않습니다. 출처를 모르는 QR의 주소는 확인한 뒤 여세요.

## 자주 묻는 질문

**만든 QR 코드에 유효기간이 있나요?**
없습니다. 이 도구는 내용을 그대로 QR에 담는 정적 QR만 만들고, 중간에 거치는 단축 주소나 추적 서버가 없습니다. 대신 만든 뒤에는 내용을 바꿀 수 없습니다.

**얼마나 긴 내용까지 들어가나요?**
QR 코드 규격상 최대 크기(버전 40)에 오류 정정 L 기준으로 약 2,900바이트입니다. 한글은 UTF-8에서 한 글자가 3바이트라 1,000자 정도가 한계이고, 실제로는 짧을수록 잘 읽힙니다.
