---
title: 화면 녹화
subtitle: 설치 없이 브라우저에서 화면·탭·창을 녹화하고 파일로 저장
summary: 화면·창·탭 녹화, 탭 오디오·마이크 함께 녹음, 일시정지, 파일 저장
description: 프로그램 설치 없이 브라우저에서 바로 쓰는 화면 녹화 도구. 전체 화면·창·탭을 녹화하고 탭 오디오와 마이크를 섞어 녹음하며, 일시정지와 WebM·MP4 저장을 지원합니다. 녹화 영상은 서버로 보내지 않습니다.
category: device
order: 40
featured_image: 'https://picsum.photos/seed/tools-screen-record/1600/900'
scripts:
  - /js/tools/screen-record.js
---

<link rel="stylesheet" href="/css/tools/screen-record.css">

<div class="tool-app sr-app">
<p class="tool-muted">녹화는 이 브라우저 안에서만 이루어집니다. 영상은 메모리에 모았다가 저장 버튼을 누르면 내 기기에 파일로 내려받으며, 서버로는 아무것도 보내지 않습니다.</p>
<p id="sr-error" class="tool-error" role="alert" hidden></p>
<div id="sr-options">
<div class="tool-row">
<label class="sr-inline"><input type="checkbox" id="sr-sys-audio" checked> 화면·탭 오디오 포함 (지원 브라우저만)</label>
<label class="sr-inline"><input type="checkbox" id="sr-mic"> 마이크 함께 녹음</label>
</div>
<div class="tool-row">
<label class="sr-inline" for="sr-format">형식
<select id="sr-format"></select>
</label>
<label class="sr-inline" for="sr-quality">화질
<select id="sr-quality">
<option value="">자동</option>
<option value="2500000">보통 (2.5Mbps)</option>
<option value="5000000" selected>높음 (5Mbps)</option>
<option value="8000000">매우 높음 (8Mbps)</option>
</select>
</label>
<label class="sr-inline" for="sr-fps">프레임
<select id="sr-fps">
<option value="30" selected>30fps</option>
<option value="60">60fps</option>
<option value="15">15fps</option>
</select>
</label>
</div>
</div>
<div class="tool-row sr-controls">
<button type="button" class="tool-btn" id="sr-start">녹화 시작</button>
<button type="button" class="tool-btn tool-btn--ghost" id="sr-pause" disabled>일시정지</button>
<button type="button" class="tool-btn tool-btn--ghost" id="sr-stop" disabled>녹화 종료</button>
<span class="sr-timer" id="sr-timer" aria-live="off">00:00</span>
<span class="sr-badge" id="sr-badge" hidden>REC</span>
</div>
<p class="tool-muted" id="sr-status">녹화 시작을 누르면 브라우저가 공유할 화면·창·탭을 묻습니다.</p>
<video id="sr-preview" class="sr-preview" muted playsinline hidden></video>
<div id="sr-result" hidden>
<h3>녹화 결과</h3>
<video id="sr-playback" class="sr-preview" controls playsinline></video>
<div class="tool-row">
<button type="button" class="tool-btn" id="sr-download">파일 저장</button>
<button type="button" class="tool-btn tool-btn--ghost" id="sr-discard">지우기</button>
<span class="tool-muted" id="sr-result-info"></span>
</div>
</div>
</div>

## 사용법

1. 녹음할 오디오를 고릅니다. **화면·탭 오디오**는 공유하는 화면에서 나는 소리, **마이크**는 내 목소리입니다. 둘 다 켜면 한 트랙으로 섞어서 녹음합니다.
2. **녹화 시작**을 누르면 브라우저 창이 뜹니다. 전체 화면, 특정 창, 브라우저 탭 중 하나를 고릅니다. 탭 오디오를 녹음하려면 이 창에서 "탭 오디오도 공유"를 켜야 합니다.
3. 녹화 중에는 **일시정지**와 **재개**를 쓸 수 있고, 타이머는 실제 녹화된 시간만 셉니다.
4. **녹화 종료**를 누르거나 브라우저의 "공유 중지"를 누르면 녹화가 끝나고 미리보기가 나옵니다. **파일 저장**으로 내려받습니다.

## 녹화 형식

브라우저마다 `MediaRecorder`가 만들 수 있는 형식이 달라서, 이 페이지는 `MediaRecorder.isTypeSupported()`로 확인한 형식만 목록에 보여 줍니다.

- **WebM (VP9)**: 같은 화질에서 파일이 작은 편입니다. Chrome·Edge·Firefox에서 주로 지원합니다.
- **WebM (VP8)**: 호환성이 넓지만 파일이 조금 더 큽니다.
- **MP4 (H.264)**: Safari, 그리고 지원하는 Chrome 버전에서 나옵니다. 다른 프로그램에서 바로 열기 편합니다.

WebM 파일은 일부 플레이어에서 전체 길이가 표시되지 않거나 탐색이 잘 안 될 수 있습니다. `MediaRecorder`가 녹화하면서 파일을 이어 붙이는 방식이라 길이 정보가 비어 있는 경우가 있기 때문입니다. 편집 프로그램에서 열거나 다시 인코딩하면 정상적으로 다룰 수 있습니다.

## 브라우저 지원

- PC의 최신 Chrome, Edge, Firefox, Safari에서 화면 녹화(`getDisplayMedia`)를 지원합니다.
- **휴대폰·태블릿 브라우저는 대부분 화면 공유 API를 지원하지 않습니다.** iPhone은 제어 센터의 화면 기록, Android는 빠른 설정의 화면 녹화 기능을 쓰는 것이 좋습니다.
- 화면·탭 오디오는 Chrome·Edge 계열에서 탭을 공유할 때 주로 지원하고, 전체 화면 오디오는 OS(예: Windows)에 따라 지원 여부가 다릅니다. 지원하지 않으면 오디오 없이 영상만 녹화됩니다.
- 마이크를 함께 쓰면 마이크 권한을 따로 묻습니다. 거부해도 화면 녹화는 계속됩니다.

## 권한과 개인정보

- 화면 공유와 마이크 권한은 녹화를 시작할 때만 요청하고, 녹화가 끝나면 모든 트랙을 멈춰 공유 표시가 사라집니다.
- 녹화 데이터는 브라우저 메모리에만 있습니다. 저장하지 않고 페이지를 닫거나 **지우기**를 누르면 사라집니다. 녹화 중에 페이지를 닫으려 하면 브라우저가 확인을 묻도록 했습니다.
- 녹화 파일을 어떤 서버로도 업로드하지 않습니다.

## 자주 묻는 질문

**오래 녹화해도 되나요?**
녹화 데이터를 메모리에 모으기 때문에 길게 녹화할수록 메모리를 많이 씁니다. 수십 분 이상 길게 녹화한다면 화질을 "보통"으로 낮추거나 중간에 끊어서 저장하는 것을 권합니다.

**소리가 녹음되지 않았습니다.**
공유 창에서 탭 오디오 공유를 켰는지 확인하세요. 창이나 전체 화면을 공유할 때는 브라우저와 OS에 따라 오디오를 가져올 수 없습니다. 녹화 종료 후 결과 옆의 정보에 오디오 트랙 포함 여부가 표시됩니다.

**MP4가 목록에 없습니다.**
현재 브라우저의 `MediaRecorder`가 MP4를 지원하지 않는 것입니다. WebM으로 녹화한 뒤 필요하면 변환 프로그램으로 바꾸세요.
