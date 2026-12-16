---
title: 카메라·마이크 테스트
subtitle: 웹캠 화질과 마이크 입력, 스피커 좌우 출력을 브라우저에서 바로 확인
summary: 웹캠 해상도·프레임, 마이크 레벨, 5초 녹음 재생, 스피커 좌우 테스트
description: 화상회의 전에 웹캠과 마이크가 잘 되는지 확인하는 테스트 도구. 실제 해상도와 프레임, 마이크 입력 레벨, 5초 녹음 후 재생, 스피커 좌우 출력을 확인하고 녹음·영상은 서버로 보내지 않습니다.
category: device
order: 10
featured_image: 'https://picsum.photos/seed/tools-camera-mic/1600/900'
scripts:
  - /js/tools/camera-mic.js
---

<link rel="stylesheet" href="/css/tools/camera-mic.css">

<div class="tool-app cm-app">
<p class="tool-muted">영상과 소리는 이 브라우저 안에서만 처리합니다. 녹화·녹음 파일을 서버로 보내지 않고, 5초 녹음도 메모리에만 두었다가 페이지를 벗어나면 사라집니다. 탭을 숨기거나 페이지를 떠나면 카메라와 마이크를 자동으로 끕니다.</p>
<p id="cm-error" class="tool-error" role="alert" hidden></p>
<div class="cm-grid">
<section class="cm-panel" aria-labelledby="cm-cam-title">
<h3 id="cm-cam-title">카메라</h3>
<div class="tool-row">
<button type="button" class="tool-btn" id="cm-cam-start">카메라 켜기</button>
<button type="button" class="tool-btn tool-btn--ghost" id="cm-cam-stop" disabled>끄기</button>
</div>
<label for="cm-cam-select">카메라 장치</label>
<select id="cm-cam-select" disabled><option value="">권한을 허용하면 목록이 나옵니다</option></select>
<label for="cm-cam-res">요청 해상도</label>
<select id="cm-cam-res">
<option value="">브라우저 기본값</option>
<option value="640x480">640 × 480</option>
<option value="1280x720">1280 × 720 (HD)</option>
<option value="1920x1080">1920 × 1080 (FHD)</option>
<option value="3840x2160">3840 × 2160 (4K)</option>
</select>
<div class="cm-video-wrap">
<video id="cm-video" autoplay muted playsinline></video>
<p class="cm-placeholder" id="cm-video-placeholder">카메라가 꺼져 있습니다</p>
</div>
<div class="tool-row">
<label class="cm-inline"><input type="checkbox" id="cm-mirror" checked> 좌우 반전(거울 모드)</label>
<button type="button" class="tool-btn tool-btn--ghost" id="cm-snapshot" disabled>사진 저장</button>
</div>
<table class="tool-table cm-info">
<tbody>
<tr><th>실제 해상도</th><td id="cm-cam-res-out">-</td></tr>
<tr><th>프레임레이트(설정값)</th><td id="cm-cam-fps-out">-</td></tr>
<tr><th>측정 프레임레이트</th><td id="cm-cam-fps-measured">-</td></tr>
<tr><th>장치 이름</th><td id="cm-cam-label">-</td></tr>
</tbody>
</table>
</section>
<section class="cm-panel" aria-labelledby="cm-mic-title">
<h3 id="cm-mic-title">마이크</h3>
<div class="tool-row">
<button type="button" class="tool-btn" id="cm-mic-start">마이크 켜기</button>
<button type="button" class="tool-btn tool-btn--ghost" id="cm-mic-stop" disabled>끄기</button>
</div>
<label for="cm-mic-select">마이크 장치</label>
<select id="cm-mic-select" disabled><option value="">권한을 허용하면 목록이 나옵니다</option></select>
<label>입력 레벨</label>
<div class="cm-meter" aria-hidden="true"><div class="cm-meter__bar" id="cm-meter-bar"></div><div class="cm-meter__peak" id="cm-meter-peak"></div></div>
<p class="tool-muted"><span id="cm-meter-db">-</span> · 말을 하면 막대가 움직여야 합니다. 막대가 끝까지 자주 닿으면 입력 음량이 너무 큰 것입니다.</p>
<table class="tool-table cm-info">
<tbody>
<tr><th>샘플레이트 / 채널</th><td id="cm-mic-format">-</td></tr>
<tr><th>에코 제거 · 잡음 억제 · 자동 음량</th><td id="cm-mic-processing">-</td></tr>
<tr><th>장치 이름</th><td id="cm-mic-label">-</td></tr>
</tbody>
</table>
<h4>5초 녹음 후 재생</h4>
<div class="tool-row">
<button type="button" class="tool-btn" id="cm-rec" disabled>5초 녹음</button>
<span class="tool-muted" id="cm-rec-status">마이크를 켜면 쓸 수 있습니다</span>
</div>
<audio id="cm-rec-audio" controls hidden></audio>
<h4>스피커 좌우 테스트</h4>
<p class="tool-muted">440Hz 신호음을 1초 동안 냅니다. 마이크 권한은 필요 없습니다. 이어폰이라면 볼륨을 먼저 줄이세요.</p>
<div class="tool-row">
<button type="button" class="tool-btn tool-btn--ghost" data-pan="-1">왼쪽</button>
<button type="button" class="tool-btn tool-btn--ghost" data-pan="0">가운데</button>
<button type="button" class="tool-btn tool-btn--ghost" data-pan="1">오른쪽</button>
</div>
</section>
</div>
<div class="tool-row"><button type="button" class="tool-btn tool-btn--ghost" id="cm-stop-all">카메라·마이크 모두 끄기</button></div>
<details id="cm-help">
<summary>권한이 거부됐을 때</summary>
<ul>
<li><strong>Chrome·Edge (PC)</strong>: 주소창 왼쪽의 사이트 정보 아이콘 → 카메라·마이크를 "허용"으로 바꾸고 새로고침. 또는 설정 → 개인정보 보호 및 보안 → 사이트 설정 → 카메라/마이크.</li>
<li><strong>Safari (Mac)</strong>: 메뉴 Safari → 설정 → 웹사이트 → 카메라/마이크에서 이 사이트를 "허용"으로.</li>
<li><strong>macOS</strong>: 시스템 설정 → 개인정보 보호 및 보안 → 카메라/마이크에서 사용하는 브라우저를 켭니다. 켠 뒤 브라우저를 다시 시작해야 할 수 있습니다.</li>
<li><strong>Windows</strong>: 설정 → 개인 정보 및 보안 → 카메라/마이크에서 앱 접근과 "데스크톱 앱이 접근하도록 허용"을 켭니다.</li>
<li><strong>iPhone·iPad (Safari)</strong>: 설정 앱 → Safari(최근 iOS는 설정 → 앱 → Safari) → 카메라/마이크를 "묻기" 또는 "허용"으로. 주소창의 페이지 설정 메뉴 → 웹사이트 설정에서도 바꿀 수 있습니다.</li>
<li><strong>Android (Chrome)</strong>: 주소창 왼쪽 아이콘 → 권한, 또는 휴대폰 설정 → 애플리케이션 → Chrome → 권한.</li>
</ul>
<p class="tool-muted">메뉴 이름은 브라우저·OS 버전에 따라 조금씩 다를 수 있습니다.</p>
</details>
</div>

## 사용법

1. **카메라 켜기**를 누르고 브라우저가 묻는 권한을 허용합니다. 미리보기가 나오면 장치 목록에서 다른 카메라를 고를 수 있습니다.
2. **요청 해상도**를 바꾸면 그 해상도로 다시 요청합니다. 브라우저와 카메라가 맞춰 줄 수 있는 값만 적용되므로, 표의 **실제 해상도**가 실제로 받고 있는 값입니다.
3. **마이크 켜기**를 누르고 말을 해 보면 입력 레벨 막대가 움직입니다. **5초 녹음**으로 내 목소리가 어떻게 들리는지 바로 재생해 볼 수 있습니다.
4. **스피커 좌우 테스트**는 왼쪽·오른쪽 채널에서 각각 소리가 나는지 확인합니다. 왼쪽 버튼을 눌렀는데 오른쪽에서 들리면 이어폰을 반대로 꼈거나 출력 설정이 바뀐 것입니다.

## 표시되는 값의 의미

- **실제 해상도 / 프레임레이트(설정값)**: 카메라 트랙의 `getSettings()`가 돌려주는 값입니다. 요청한 값이 아니라 브라우저가 실제로 적용한 값입니다.
- **측정 프레임레이트**: 미리보기 영상에 새 프레임이 그려지는 횟수를 1초 단위로 센 값입니다(`requestVideoFrameCallback` 지원 브라우저). 어두운 곳에서는 카메라가 노출 시간을 늘리느라 설정값보다 낮게 나올 수 있습니다.
- **입력 레벨**: Web Audio의 `AnalyserNode`로 읽은 파형의 RMS 값을 dBFS로 표시합니다. 0dB에 가까울수록 크고, 조용한 방에서는 보통 큰 음수 값이 나옵니다.
- **에코 제거·잡음 억제·자동 음량**: 브라우저가 마이크 신호에 적용하는 처리입니다. 화상회의 서비스도 대부분 이 설정을 켠 상태로 씁니다.

## 브라우저 지원

최신 Chrome, Edge, Firefox, Safari(Mac·iPhone)에서 동작합니다. 카메라와 마이크는 HTTPS 페이지에서만 쓸 수 있습니다. 녹음은 `MediaRecorder`를 쓰며, 브라우저마다 녹음 형식(WebM, MP4 등)이 다릅니다. 측정 프레임레이트는 지원하지 않는 브라우저에서 "-"로 표시됩니다. iPhone에서는 카메라를 여러 개 동시에 쓸 수 없어 장치를 바꿀 때 잠깐 화면이 끊길 수 있습니다.

## 권한과 개인정보

- 카메라 영상과 마이크 소리는 이 브라우저 안에서만 처리합니다. 서버로 전송하거나 저장하지 않습니다.
- 5초 녹음은 메모리에만 있다가 다시 녹음하거나 페이지를 떠나면 사라집니다. 사진 저장은 사용자가 버튼을 누를 때만 내 기기에 파일로 내려받습니다.
- 탭을 다른 곳으로 옮기거나 페이지를 닫으면 모든 트랙을 멈춰 카메라 표시등이 꺼집니다.
- 장치 이름은 권한을 허용한 뒤에만 브라우저가 알려 주며, 이 페이지는 그 값을 화면에 보여 주기만 합니다.

## 자주 묻는 질문

**카메라가 1080p를 지원하는데 720p로 나옵니다.**
브라우저는 요청한 값을 "가능하면" 맞추는 방식이라, 카메라·USB 대역폭·다른 앱 사용 여부에 따라 낮은 해상도를 고를 수 있습니다. 요청 해상도를 1920 × 1080으로 바꿔 다시 확인해 보세요.

**마이크 레벨은 움직이는데 화상회의에서는 상대가 못 듣는다고 합니다.**
화상회의 앱이 다른 마이크를 고르고 있을 가능성이 큽니다. 여기서 막대가 움직인 장치 이름을 확인하고, 회의 앱의 오디오 설정에서 같은 장치를 선택하세요.

**스피커 테스트 소리가 안 납니다.**
OS 출력 장치가 다른 곳(모니터 스피커, 블루투스 장치 등)으로 잡혀 있거나 탭이 음소거되어 있을 수 있습니다. iPhone은 무음 모드 스위치가 켜져 있으면 웹페이지 소리가 나지 않을 수 있습니다.

**"다른 앱이 사용 중"이라는 오류가 나옵니다.**
Windows에서는 카메라를 한 번에 한 앱만 쓸 수 있는 경우가 많습니다. Zoom, Teams, 카메라 앱 등을 종료한 뒤 다시 시도하세요.
